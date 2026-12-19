# 服务端部署与维护

Backend 在宿主机运行，PostgreSQL 和 NATS JetStream 使用 [Docker Compose](../infrastructure/compose.yaml)。服务端无需构建前端。已有实例请直接阅读[版本升级](#版本升级)。

## 首次部署

准备 Git、Python 3.12、uv、Docker Compose 和可写的独立运行目录。以下命令使用 POSIX Shell，从已检出的仓库根目录开始。已验证的宿主环境为 macOS / Apple Silicon，常驻运行见 [macOS 部署](deployment-macos.md)。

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
mkdir -p "$HOME/.milimili-prod/secrets"
chmod 700 "$HOME/.milimili-prod/secrets"
```

编辑 `backend/.env`。保留[模板](../backend/.env.example)中的容量参数。将 `CHAT_KEY_FILE` 替换为上一步目录下的绝对路径，不要在文件中填写密钥内容。

```dotenv
DATABASE_URL=postgresql+psycopg://milimili:REPLACE_WITH_DATABASE_PASSWORD@127.0.0.1:5432/milimili
NATS_URL=nats://127.0.0.1:4222
NATS_TOKEN=REPLACE_WITH_NATS_TOKEN
CHAT_KEY_FILE=/absolute/path/to/secrets/chat.key
ALLOWED_ORIGINS=https://im.example.com
ALLOW_LOCAL_HTTP=0
```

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
| HTTPS API | 转发到 `http://127.0.0.1:8080`，保留路径、Host 和 Origin |
| `/socket.io/` | 转发 Socket.IO 请求，支持 WebSocket Upgrade 和长连接，允许 WSS |
| 转发头 | 代理覆盖外部传入的协议头，设置 `X-Forwarded-Proto: https`。Uvicorn 只信任实际代理地址 |

客户端需要信任入口证书。确认 ASGI 识别到 `https` 和 `wss`，否则密钥接口或实时握手会拒绝请求。勿在代理或应用日志中记录请求正文、Cookie、Authorization 或密钥响应。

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

在 `backend/.env` 设置 `ALLOW_LOCAL_HTTP=1` 和 `ALLOWED_ORIGINS=http://localhost:5173`。完成初始化后改用以下命令启动，再按 [README](../README.md#开始使用)启动 UI 调试。

```bash
uv run --locked --no-dev uvicorn main:socket_app --host 127.0.0.1 --port 8000 --workers 1
```

浏览器使用 `http://localhost:5173` 和 `http://localhost:8000`。HTTP 例外仅限本机回环，远程设备仍需 HTTPS/WSS。

## 版本升级

**客户端认证** 所有业务 HTTP 请求及 Socket.IO 握手都需提供[单次签名证明](client-auth.md)。

**M6.4 → M6.5。** 迁移 [6a5400000001](../backend/migrations/versions/6a5400000001_message_operations.py) 从 `6a4600000001` 扩展投递账本和索引。沿用现有服务及环境变量。提前按[客户端构建](client-build.md)准备配套的 Windows 和 macOS 客户端，安排同一维护窗口切换。

**升级至 Socket Protocol 3。** 停写后退出所有旧 Backend 进程和旧连接，确认没有旧实例继续消费同一信箱。配套更新客户端及测试工具。新客户端要求服务端声明版本 3 和本地严格 gzip 解码支持；已发布的旧客户端可能只显示连接异常或反复重连。产生 Envelope 3 待发、Outbox 或信箱积压后，禁止直接回滚到仅支持 1、2 的版本。保留原信封并使用兼容版本恢复，不能通过清空信箱回滚。

旧握手在消费前被拒绝。保留原数据库、Stream、Durable Consumer、密钥及客户端身份，不清空积压或代替设备确认。在原设备代次、成员资格和原始有效期内，升级客户端可补收兼容的 Envelope 1 加密文本。详见[协议兼容性](message-protocol.md#upgrade)。

1. **核对实例。** 记录当前版本、Compose 项目名、实际卷、端口和密钥路径。准备目标版本并比较两个 `.env.example`，保留原有配置。可先做[数据库预备份](#备份与恢复)并检查归档。
2. **停写。** 通知客户端，尽量完成在线交付。停止旧 Backend，确认服务管理器不会自动拉起。停止后再做最终备份，已有信箱的实例同时保全 JetStream 数据和原密钥。
3. **更新实际运行目录。** 使用已审查的发布版本。若运行目录是干净的 Git 检出，可在根目录执行 `git fetch --tags` 和 `git switch --detach RELEASE_REF`，将 `RELEASE_REF` 换成已核对的提交或标签。遇到本地修改先核实，勿强制覆盖。按模板补齐新增配置。
4. **确认基础设施。** 在 `infrastructure/` 使用原项目名检查 `docker compose -p milimili-prod ps`。已有 PostgreSQL 首次增加 NATS 时只执行 `docker compose -p milimili-prod up -d --no-deps nats`。确认原数据库及卷仍在使用。
5. **升级依赖与数据库。** 在 `backend/` 核对目标库后执行以下命令。任何一步失败均停止切换。

```bash
uv sync --locked --no-dev
uv run --locked --no-dev alembic upgrade head
uv run --locked --no-dev alembic current
```

确认迁移到目标版本的 `head`。M6.4 实例保留原 `CHAT_KEY_FILE`，由 Backend 启动时校验。文件缺失或标识不符时停止升级，找回匹配的原密钥。仅从未启用加密的旧版本升级时，按[首次初始化](#3-初始化数据库和密钥)单独运行 `scripts.init_chat_key` 并备份。不要常规重跑 `seed_roles`，它会覆盖同名角色的权限。不要重建管理员。

**最后恢复服务。** 启动单 Worker，升级客户端，完成[冒烟测试](#6-验证服务)后再开放写入。

从 M6.3 跨版本升级前保留客户端本地数据。旧内存积压无法迁移，旧 Session 被撤销，旧明文协议被拒绝。升级客户端后重新登录，旧版未确认记录由用户决定是否重发。

## 文件资源

当前 Protocol 3 客户端使用空的 `RESOURCE_ROOT`。启用前按[文件协议](resource-protocol.md)准备配套 Protocol 4 客户端，停止所有旧连接和旧进程，备份原数据库、信箱和密钥，执行上述锁定依赖同步和 Alembic 迁移（资源版本 `6a6600000001`）。给运行用户准备独占的空目录，权限 700，使用真实绝对路径，不经过符号链接。需支持 POSIX 目录描述符、硬链接、fsync 和 flock，staging 与 objects 必须同卷。首次使用写入 .milimili-resources 标识。该目录不得作为静态资源发布或与其他实例共用。

配置 `RESOURCE_ROOT` 后启动单 Worker，仅接受 Protocol 4。确认反向代理允许 GET、POST、PUT、DELETE、Range 和至少一个完整密文块。确认 `/auth/chat-key` 宣告版本 4 后再开放写入。产生 Envelope 4 积压后禁止清空配置回退到 Protocol 3。联合备份及恢复必须包含同一停写窗口的资源目录，避免孤立文件被清理。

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
> PostgreSQL 保存投递进度和暂存密文，JetStream 保存信箱副本。停止 Backend 后，按同一维护窗口保全数据库、JetStream 卷和对应密钥。对文件卷做离线复制前先停止该实例的 NATS，完成后在启动 Backend 前恢复 NATS。密钥独立加密保存，本机副本不能代替异地备份。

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

## M6.5 直接升级至 M6.7

1. 在维护窗口停止旧 Backend 与管理工具，保留 PostgreSQL、NATS JetStream 数据卷及其正常运行配置。备份数据库、消息队列、原聊天密钥文件及配置。不要重新生成聊天密钥或清空信箱。
2. 按本文文件资源章节准备空的私有持久化目录及容量，设置 RESOURCE_ROOT 以启用 Protocol 4。核对反向代理透传 Authorization、X-Client-Proof、Range、原始路径与查询，允许 POST /auth/challenge。预留逐请求一次挑战的流量，关闭认证内容日志。
3. 在 backend 执行 `uv sync --locked` 和 `uv run --locked alembic upgrade head`，确认依次应用 6a6600000001 和 6a6700000001。后者增加 sessions.client_key 和 client_challenges。无需重新初始化用户、角色或消息数据。新依赖 cryptography 由锁文件安装。
4. 启动新 Backend，检查数据库版本、资源根目录和原 JetStream 积压。同步更新管理员脚本和两种桌面客户端。旧客户端无法继续使用 Bearer，旧会话缺少公钥，须使用原账号密码重新登录。保留原安装标识及本地历史，以便符合投递条件的设备继续补收。
5. 检查重启恢复、跨设备发送及补收、附件上传下载、撤销和管理员操作。出现异常应停止流量并保留现场。旧版本无法强制验签，禁止直接切回旧代码并沿用有效会话。恢复备份前核对新增消息与撤销记录，避免恢复旧授权。
