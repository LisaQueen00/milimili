# 服务端部署

Backend 在宿主机运行，PostgreSQL 和 NATS JetStream 使用 [Docker Compose](../../infrastructure/compose.yaml)。服务端无需构建前端。已有实例请直接阅读[版本升级](operations.md#版本升级)。

## 首次部署

准备 Git、Python 3.12、uv、已启动的 Docker 引擎和 Compose v2。Backend 依赖 POSIX 文件操作，请使用支持这些能力的宿主机和普通运行用户。以下示例用 POSIX Shell，从公开仓库获取源码。已检出源码时直接进入仓库根目录。

```bash
git clone https://github.com/LisaQueen00/milimili.git
cd milimili
git rev-parse --short HEAD
```

部署时选择同一版本的前后端、迁移和锁文件。已验证的宿主环境为 macOS / Apple Silicon，常驻运行见 [macOS 部署](deployment-macos.md)。

> [!IMPORTANT]
> 开发与正式实例分别使用独立的源码目录、Compose 项目、端口、数据库、NATS、数据卷、凭证和聊天密钥。下文使用示例项目名 `milimili-prod`。所有终端均应使用同一实例的项目名。

### 1. 启动持久化服务

```bash
cd infrastructure
umask 077
cp -n .env.example .env
chmod 600 .env
```

**必须手动编辑 `infrastructure/.env`**。核对数据库密码、NATS 令牌和两个宿主机端口，见[基础设施配置](../reference/configuration.md#infrastructure)。用密码管理器分别生成两个独立的随机值，例如各 32 字节的十六进制表示。替换全部占位值后再启动。

```dotenv
POSTGRES_PASSWORD=REPLACE_WITH_DATABASE_PASSWORD
POSTGRES_PORT=5432
NATS_TOKEN=REPLACE_WITH_NATS_TOKEN
NATS_PORT=4222
```

```bash
docker compose -p milimili-prod up -d postgres nats
docker compose -p milimili-prod ps
docker compose -p milimili-prod exec -T postgres pg_isready -U milimili -d milimili
```

两个容器应处于运行状态，PostgreSQL 返回 `accepting connections`。若 NATS 退出，检查 Token、配置挂载和卷权限。

| 服务 | 宿主机默认地址 | 项目内卷及挂载点 |
| --- | --- | --- |
| PostgreSQL 18 | `127.0.0.1:5432` | `postgres_data` → `/var/lib/postgresql` |
| NATS 2.11.8 | `127.0.0.1:4222` | `nats_data` → `/data` |

仅开放回环端口。Docker 管理员可读取容器环境，应限制管理权限。不要提交 `.env` 或公开展开后的 Compose 配置。

### 2. 配置 Backend

以实际运行用户执行。以下密钥目录应位于仓库、Web 根目录及数据卷之外。

```bash
cd ../backend
uv sync --locked --no-dev
cp -n .env.example .env
chmod 600 .env
mkdir -p "$HOME/.milimili-prod/secrets" "$HOME/.milimili-prod/resources"
chmod 700 "$HOME/.milimili-prod/secrets" "$HOME/.milimili-prod/resources"
(cd "$HOME/.milimili-prod" && pwd -P)
```

**必须手动编辑 `backend/.env`**。以下示例中的路径、密码、令牌及来源均需按实例核对。完整约束见[配置参考](../reference/configuration.md#backend)。保留[模板](../../backend/.env.example)中的容量参数。用上一步输出的真实绝对路径替换下例的 `/absolute/path/to`。密钥文件由初始化脚本创建，资源目录初次使用须为空。不要把密钥内容写进 `.env`。

```dotenv
DATABASE_URL=postgresql+psycopg://milimili:REPLACE_WITH_DATABASE_PASSWORD@127.0.0.1:5432/milimili
NATS_URL=nats://127.0.0.1:4222
NATS_TOKEN=REPLACE_WITH_NATS_TOKEN
CHAT_KEY_FILE=/absolute/path/to/secrets/chat.key
RESOURCE_ROOT=/absolute/path/to/resources
ALLOWED_ORIGINS=https://im.example.com
ALLOW_LOCAL_HTTP=0
```

- 本例启用文件、头像和媒体，须搭配 `VITE_RESOURCES=1` 的客户端。仅需 Protocol 3 时保留模板的空 `RESOURCE_ROOT`，客户端也不设置资源开关。详见[文件资源](#文件资源)。
- `DATABASE_URL` 使用对应的宿主机端口，密码中的特殊字符需 URL 编码。`NATS_URL` 与 `NATS_TOKEN` 必须匹配该实例。
- `ALLOWED_ORIGINS` 必填，使用明确的来源列表，以逗号分隔，不含路径或通配符。正式环境可填写受控的 Server HTTPS 来源，不需要单独部署网页。开发环境按需列出 Vite 和测试工具的回环来源。HTTP 和 Socket.IO 均关闭跨域凭据，保留 Origin 校验。
- 已导出的环境变量优先于 `.env`。迁移前核对目标地址，以下命令只输出数据库主机、端口和库名。

```bash
uv run --locked --no-dev python -c 'from app.core.config import DATABASE_URL; from sqlalchemy.engine import make_url; u=make_url(DATABASE_URL); print(u.host, u.port, u.database)'
```

### 3. 初始化数据库和密钥

在 `backend/` 执行，仅适用于新实例。

```bash
uv run --locked --no-dev alembic upgrade head
uv run --locked --no-dev python -m scripts.seed_roles
uv run --locked --no-dev python -m scripts.init_chat_key
uv run --locked --no-dev python -m scripts.bootstrap_admin
```

迁移完成后应看到 `Initial roles seeded successfully.` 和 `Deployment key verified`。首次初始化会生成 32 字节密钥文件（权限 `600`），数据库保存密钥标识。立即建立加密的异地备份。管理员账号为 `administrator`，交互输入并确认至少 12 个字符的密码。已有用户时脚本拒绝创建初始管理员。

### 4. 启动 Backend

```bash
uv run --locked --no-dev uvicorn main:socket_app \
  --host 127.0.0.1 --port 8080 --workers 1 \
  --proxy-headers --forwarded-allow-ips 127.0.0.1
```

保持一个 Worker，实时连接和消费协调依赖进程内状态。正式运行不使用 `--reload`。启动会校验部署密钥，后台任务连接 NATS 并创建或校验 Stream。

### 5. 配置网络入口

示例假设 TLS 代理和 Backend 同机，Server 地址为 `https://im.example.com`。

| 入口 | 代理行为 |
| --- | --- |
| HTTPS API | 转发到 `http://127.0.0.1:8080`，保留原始路径、查询串、正文、Host、Origin、Authorization、X-Client-Proof 和 Range |
| `/socket.io/` | 转发 Socket.IO 请求，支持 WebSocket Upgrade 和长连接，允许 WSS |
| 转发头 | 代理覆盖外部传入的协议头，设置 `X-Forwarded-Proto: https`。Uvicorn 只信任实际代理地址 |

客户端需要信任入口证书。确认 ASGI 识别到 `https` 和 `wss`，否则密钥接口或实时握手会拒绝请求。勿在代理或应用日志中记录请求正文、Cookie、Authorization、X-Client-Proof 或密钥响应。

### 6. 验证服务

另开终端检查 HTTP 和未登录访问。

```bash
curl -fsS http://127.0.0.1:8080/
curl -i http://127.0.0.1:8080/auth/me
```

根路由应返回 `{"message":"Hello from milimili!"}`，未认证的 `/auth/me` 应返回 `401`。这两项不能验证信箱。创建第二个账号时，可在独立管理工作副本的 `backend/` 下执行以下命令，按提示输入管理员凭证和成员信息。该脚本依赖开发依赖组中的异步 HTTP 客户端，不要在运行目录中切换依赖组。

```bash
MILIMILI_BASE_URL=https://im.example.com uv run --locked --group dev python -m scripts.create_member
```

使用[兼容客户端](client-build.md)按[连接指南](client-usage.md)登录和两个测试账号继续冒烟测试。

1. 从实际入口登录，确认密钥获取和实时连接成功。
2. 双向发送消息，核对正文和送达标志。
3. 让收件账号所有设备断网，保留登录状态。发送新消息，确认没有提前报告送达。
4. 恢复连接，检查离线补收、显示顺序、无重复气泡及发送端回执。检查 Backend 日志有无持续恢复告警。

## 本机开发

沿用首次部署步骤，**从第一步开始**将所有项目名改为 `milimili-dev`。使用独立目录和凭证，例如 PostgreSQL `55464`、NATS `44264`，同步更新 Backend 的两个连接地址。密钥目录改用 `$HOME/.milimili-dev/secrets`，配置中写实际绝对路径。

在 `backend/.env` 设置 `ALLOW_LOCAL_HTTP=1` 和 `ALLOWED_ORIGINS=http://localhost:5173`。完成初始化后改用以下命令启动，再按[客户端构建指南](client-build.md)启动 Tauri 开发客户端。

```bash
uv run --locked --no-dev uvicorn main:socket_app --host 127.0.0.1 --port 8000 --workers 1
```

桌面客户端填 `http://127.0.0.1:8000`。HTTP 例外仅限本机回环，远程设备仍需 HTTPS/WSS。

## 文件资源

服务端留空 `RESOURCE_ROOT` 时仅接受 Protocol 3。启用文件功能时给运行用户准备独占的空目录，权限 700，使用真实绝对路径，不经过符号链接。需支持 POSIX 目录描述符、硬链接、fsync 和 flock，staging 与 objects 必须同卷。首次使用写入 .milimili-resources 标识。该目录不得作为静态资源发布或与其他实例共用。

配置 `RESOURCE_ROOT` 后启动单 Worker，仅接受 Protocol 4。确认反向代理允许 GET、POST、PUT、PATCH、DELETE、Range 和至少一个完整密文块（默认 1048576 + 28 字节）。确认签名请求 `POST /auth/chat-key` 宣告版本 4 后再开放写入。产生 Envelope 4 积压后禁止清空配置回退到 Protocol 3。联合备份及恢复必须包含同一停写窗口的资源目录，避免孤立文件被清理。

代理需要允许头像接口 GET、PUT、DELETE 和条件请求，支持至少 147456 字节的头像上传以及[完整密文块](../reference/configuration.md#文件资源)。确认运行用户可在私有目录中创建 avatars。启用后按[附件使用指南](client-usage.md#附件与媒体)核对上传与下载。升级接收端后再启用 A2UI 媒体消息。日常维护见[存储管理](operations.md#存储管理)。
