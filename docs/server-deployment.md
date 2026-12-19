# 服务端部署与维护

Backend 在宿主机运行，PostgreSQL 和 NATS JetStream 使用 [Docker Compose](../infrastructure/compose.yaml)。服务端无需构建前端。已有实例请直接阅读[版本升级](#版本升级)。

## 首次部署

准备 Git、Python 3.12、uv、已启动的 Docker 引擎和 Compose v2。Backend 依赖 POSIX 文件操作，请使用支持这些能力的宿主机和普通运行用户。以下示例用 POSIX Shell，按提示输入项目的 clone 地址。已检出源码时直接进入仓库根目录。

```bash
printf 'Repository URL > '
read -r repo_url
git clone --branch main "$repo_url" milimili
cd milimili
git rev-parse --short HEAD
```

本文对应 M6.7（`19a0c72`），部署时选择同一版本的前后端、迁移和锁文件。已验证的宿主环境为 macOS / Apple Silicon，常驻运行见 [macOS 部署](deployment-macos.md)。

> [!IMPORTANT]
> 开发与正式实例分别使用独立的源码目录、Compose 项目、端口、数据库、NATS、数据卷、凭证和聊天密钥。下文使用示例项目名 `milimili-prod`。所有终端均应使用同一实例的项目名。

### 1. 启动持久化服务

```bash
cd infrastructure
umask 077
cp -n .env.example .env
chmod 600 .env
```

编辑 [`infrastructure/.env` 模板](../infrastructure/.env.example)的本地副本。用密码管理器分别生成两个独立的随机值，例如各 32 字节的十六进制表示。替换全部占位值后再启动。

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

编辑 `backend/.env`。保留[模板](../backend/.env.example)中的容量参数。用上一步输出的真实绝对路径替换下例的 `/absolute/path/to`。密钥文件由初始化脚本创建，资源目录初次使用须为空。不要把密钥内容写进 `.env`。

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

根路由应返回 `{"message":"Hello from milimili!"}`，未认证的 `/auth/me` 应返回 `401`。这两项不能验证信箱。若需要新账号，可在独立管理工作副本的 `backend/` 下执行以下命令，按提示输入管理员凭证和成员信息。该脚本依赖开发依赖组中的异步 HTTP 客户端，不要在运行目录中切换依赖组。

```bash
MILIMILI_BASE_URL=https://im.example.com uv run --locked --group dev python -m scripts.create_member
```

使用[兼容客户端](client-build.md)和两个测试账号继续冒烟测试。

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

## 版本升级

### M6.5 直接升级至 M6.7

本节适用于已运行 M6.5 的实例。无须先启动 M6.6。先备好同版的桌面构建与管理工具。旧客户端只能用 Bearer，升级后无法访问业务接口。

1. **停写并备份。** 停止所有旧 Backend、管理脚本与写入任务，确认没有进程消费旧信箱。按[备份与恢复](#备份与恢复)保全 PostgreSQL、NATS 卷、原部署聊天密钥、两份环境文件及 Compose 项目标识。备份后先恢复原 PostgreSQL 与 NATS 服务，保持 Backend 停止。不要改项目名或换卷。
2. **核对运行目录。** 将运行代码更新到目标版本，保留已有配置、数据库连接、NATS Token、原 `CHAT_KEY_FILE` 和应用标识。逐项比较 [Backend 模板](../backend/.env.example)，勿覆盖现用文件。若启用附件，按[文件资源](#文件资源)创建独立目录并配套构建 Protocol 4 客户端。核对入口转发[签名请求](client-auth.md)及 WebSocket。仅使用 Protocol 3 也必须迁移并更新客户端。
3. **迁移。** 在已核实目标实例的 `backend/` 下执行以下命令。M6.5 应从 `6a5400000001` 起步，依次应用[资源迁移](../backend/migrations/versions/6a6600000001_resources.py)和[认证迁移](../backend/migrations/versions/6a6700000001_client_proof.py)。最终确认 `6a6700000001 (head)`。版本不符时先核实数据库和代码。

```bash
uv sync --locked --no-dev
uv run --locked --no-dev alembic current
uv run --locked --no-dev alembic upgrade head
uv run --locked --no-dev alembic current
```

4. **启动与登记。** 不重跑角色播种、管理员初始化或聊天密钥生成。按[启动 Backend](#4-启动-backend)恢复单 Worker，核对密钥、资源权限和 JetStream。旧 Session 无绑定公钥，须使用原账号密码在新客户端重新登录一次。保留原安装 UUID、系统凭据存储及客户端应用数据，不要为了升级先退出全部设备。
5. **验证后恢复业务。** 完成[基本验证](#6-验证服务)，补测旧信封补收、重启免登录、管理员操作、设备撤销和文件上传下载。所有接收端升级后再发送 A2UI 媒体。新信封或签名会话产生后，旧代码无法承担同一安全边界。发生故障先停止写入，保全新增消息与撤销记录，在隔离环境核对恢复点。不要清空信箱、重新生成密钥或直接回退到仅 Bearer 的服务端。

## 文件资源

服务端留空 `RESOURCE_ROOT` 时仅接受 Protocol 3。启用文件功能时给运行用户准备独占的空目录，权限 700，使用真实绝对路径，不经过符号链接。需支持 POSIX 目录描述符、硬链接、fsync 和 flock，staging 与 objects 必须同卷。首次使用写入 .milimili-resources 标识。该目录不得作为静态资源发布或与其他实例共用。

配置 `RESOURCE_ROOT` 后启动单 Worker，仅接受 Protocol 4。确认反向代理允许 GET、POST、PUT、PATCH、DELETE、Range 和至少一个完整密文块（默认 1048576 + 28 字节）。确认 `/auth/chat-key` 宣告版本 4 后再开放写入。产生 Envelope 4 积压后禁止清空配置回退到 Protocol 3。联合备份及恢复必须包含同一停写窗口的资源目录，避免孤立文件被清理。

| Backend 变量 | 默认值 | 含义 |
| --- | ---: | --- |
| RESOURCE_DAYS | 7 | 发布后最多天数，上限 7 |
| RESOURCE_IDLE_HOURS / RESOURCE_READY_HOURS | 24 / 24 | 上传空闲和未发布超时 |
| RESOURCE_MAX_BYTES | 104857600 | 单文件原始上限 |
| RESOURCE_USER_BYTES / RESOURCE_UPLOADS | 536870912 / 3 | 每账号未发布密文额度与上传任务数 |
| RESOURCE_TOTAL_BYTES / RESOURCE_FREE_BYTES | 10737418240 / 5368709120 | 全部密文额度与磁盘保留量 |
| RESOURCE_CHUNK_BYTES | 1048576 | 原始分块字节数，最多 16 MiB，已有资源保留原规格 |

资源开发实例配套使用[Protocol 4 客户端](client-build.md#文件资源开发验收)。启用后 `/auth/chat-key` 同时返回只读资源参数。变更分块配置不影响已有上传的分块规格。勿将本接口响应写入日志。

## 备份与恢复

在 `infrastructure/` 执行，项目名替换为实际值。备份目录应位于仓库外且仅备份用户可访问。

```bash
umask 077
backup_dir=$(mktemp -d "$HOME/milimili-backup.XXXXXXXX") &&
docker compose -p milimili-prod exec -T postgres pg_dump -U milimili -d milimili -Fc > "$backup_dir/db.dump" &&
  docker compose -p milimili-prod exec -T postgres pg_restore --list < "$backup_dir/db.dump" > "$backup_dir/contents.txt" &&
  test -s "$backup_dir/contents.txt"
```

检查命令退出状态及归档目录中的业务表。列出目录只能确认归档目录可读，不能证明完整恢复成功。

> [!WARNING]
> PostgreSQL 保存投递进度和暂存密文，JetStream 保存信箱副本。停止 Backend 后，按同一维护窗口保全数据库、JetStream 卷和对应密钥。启用资源时同一时间点备份整个 `RESOURCE_ROOT`，包括隐藏标记、暂存文件、已发布文件和头像。对文件卷做离线复制前先停止该实例的 NATS，完成后在启动 Backend 前恢复 NATS。密钥独立加密保存，本机副本不能代替异地备份。

恢复时先在隔离实例配对恢复数据、原密钥及兼容版本，校验权限、积压、重投和回执。不同时间点的数据可能导致漏投或重复。完整联合恢复、突然断电、卷损坏及主机永久丢失尚未验证。旧明文版本不能接管加密积压。不要通过删卷、清空 Stream、重置数据库或换密钥回滚。

## 容量与排障

[信箱实现](../backend/app/messaging/mailbox/jetstream.py)使用单副本 `MILIMILI_MAILBOX`，File Storage、WorkQueue、DiscardNew 和显式 ACK。用户与设备分别使用 `user.*` 和 `device.*.*`。独立的 Durable Pull Consumer 按目标消费。[NATS 配置](../infrastructure/nats.conf)的文件存储上限为 `2GB`，同步间隔 `2s`，与 Stream 限额分别生效。

| Backend 参数 | 默认值 | 含义 |
| --- | --- | --- |
| `STREAM_COUNT` / `STREAM_BYTES` | 500000 / 1073741824 | 两级共用的消息数和字节上限，单条最多 65536 字节 |
| `INBOUND_PERCENT` | 70 | 入站水位，分别检查数量和字节，取值 1–99 |
| `OUTBOX_COUNT` / `OUTBOX_BYTES` | 50000 / 268435456 | 待交接记录数及序列化消息总字节上限 |
| `TARGET_LIMIT` | 2000000 | 用户和设备目标记录总数，含待清理记录 |
| `METADATA_DAYS` | 37 | 投递及幂等元数据清理阈值，至少 37 天 |
| `ACK_WAIT` / `DEDUP_WINDOW` | 60 / 600 | Consumer 确认等待和 Stream 发布去重窗口，单位为秒 |

高水位时优先推进已开始的分发。预留空间不保证所有设备副本立即入队。容量释放后自动重试，原始 30 天期限不延长。定期检查磁盘和日志，在授权数据库连接中可只读查看积压。

```sql
SELECT state, count(*) FROM message_targets GROUP BY state;
SELECT count(*), sum(octet_length(outbox)) FROM message_acceptances WHERE outbox IS NOT NULL;
```

| 现象 | 检查项 |
| --- | --- |
| 数据库认证失败或意外出现空库 | 立即停止迁移，核对环境覆盖、端口、项目名及原卷。修改初始化密码变量不会更新已有数据库密码 |
| `Origin not allowed` | 核对 Web 页面的实际 Origin。状态修改请求缺少 Origin 时，仅登录路径或带 Authorization 头的请求可通过 Origin 中间件，接口仍校验身份 |
| 密钥校验失败 | 检查绝对路径、运行用户、目录 `700`、普通文件 `600` 和原密钥备份。禁止用新密钥替换 |
| `Mailbox recovery` 持续出现 | 检查 NATS 容器、Token、磁盘和 Stream 参数。已有 Stream 配置不匹配时 Backend 不会自动覆盖，先恢复匹配配置 |
| 已接受但未送达 | 检查设备在线状态、有效成员资格及分发积压。消费、取消或到期可释放信箱容量，元数据另按保留期清理 |

## 头像与 A2UI 媒体上线

沿用已启用的 RESOURCE_ROOT 和 Protocol 4，无新增迁移或配置。部署更新后的服务端，确认资源进程能在私有根目录创建 avatars，并将此目录纳入持久化卷、备份和权限检查。禁止将资源目录直接映射为静态站点。反向代理须允许 /resources/avatars 下的 GET、PUT、DELETE、条件请求及至少 147456 字节的上传。头像明文长期保留，不计入临时文件配额，需预留磁盘空间。升级 macOS、Windows 客户端后再启用发送方的 A2UI 媒体组件。
