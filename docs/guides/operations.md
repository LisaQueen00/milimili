# 服务运维

适用于已有实例。操作前记录代码版本、Compose 项目名、卷名、端口和运行用户。示例项目名为 `milimili-prod`，所有命令都要使用实际项目名。新实例见[部署指南](deployment.md)。

## 服务与日志

在 `infrastructure/` 检查容器状态、最近日志和数据库就绪情况。

```bash
docker compose -p milimili-prod ps
docker compose -p milimili-prod logs --tail 100 postgres nats
docker compose -p milimili-prod exec -T postgres pg_isready -U milimili -d milimili
```

Backend 在宿主机运行。前台模式查看 Uvicorn 终端，按 Ctrl+C 停止，重启用[原启动命令](deployment.md#4-启动-backend)。使用 launchd 时遵循[常驻实例操作](deployment-macos.md#服务管理)，不要并行启动第二个进程。日志对外分享前移除凭据、请求正文和用户信息。

需要维护整套服务时，先停止 Backend，再在 `infrastructure/` 执行 `docker compose -p milimili-prod stop`。维护结束后用 `docker compose -p milimili-prod up -d postgres nats` 恢复原卷。确认数据库就绪、NATS 可用后再启动单个 Backend。按[服务验证](deployment.md#6-验证服务)检查登录、实时通信及离线补收。

## 备份与恢复

先停止 Backend 写入，保持 PostgreSQL 运行。在 `infrastructure/` 执行，项目名替换为实际值。备份目录应位于仓库外且仅备份用户可访问。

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

恢复时先在隔离环境准备空数据库和独立卷，保持 Backend 停止。将归档恢复至目标库，恢复同一备份点的 NATS 卷、资源目录和原密钥，检查运行用户权限和配置指向。核对 Alembic 版本，启动配套版本后验证登录、旧消息补收和附件下载。确认数据一致之前不要将流量切到恢复实例。

## 版本升级

### 从旧版消息服务升级到签名认证

从 M6.5 可直接升级到 M6.7，无需运行中间版本。先备好同版的桌面构建与管理工具。旧客户端只能用 Bearer，升级后无法访问业务接口。

1. **停写并备份。** 停止所有旧 Backend、管理脚本与写入任务，确认没有进程消费旧信箱。按[备份与恢复](#备份与恢复)保全 PostgreSQL、NATS 卷、原部署聊天密钥、两份环境文件及 Compose 项目标识。备份后先恢复原 PostgreSQL 与 NATS 服务，保持 Backend 停止。不要改项目名或换卷。
2. **核对运行目录。** 将运行代码更新到目标版本，保留已有配置、数据库连接、NATS Token、原 `CHAT_KEY_FILE` 和应用标识。逐项比较 [Backend 模板](../../backend/.env.example)，勿覆盖现用文件。若启用附件，按[文件资源](deployment.md#文件资源)创建独立目录并配套构建 Protocol 4 客户端。核对入口转发[签名请求](../reference/authentication.md)及 WebSocket。仅使用 Protocol 3 也必须迁移并更新客户端。
3. **迁移。** 在已核实目标实例的 `backend/` 下执行以下命令。M6.5 应从 `6a5400000001` 起步，依次应用[资源迁移](../../backend/migrations/versions/6a6600000001_resources.py)和[认证迁移](../../backend/migrations/versions/6a6700000001_client_proof.py)。最终确认 `6a6700000001 (head)`。版本不符时先核实数据库和代码。

```bash
uv sync --locked --no-dev
uv run --locked --no-dev alembic current
uv run --locked --no-dev alembic upgrade head
uv run --locked --no-dev alembic current
```

4. **启动与登记。** 不重跑角色播种、管理员初始化或聊天密钥生成。按[启动 Backend](deployment.md#4-启动-backend)恢复单 Worker，核对密钥、资源权限和 JetStream。旧 Session 无绑定公钥，须使用原账号密码在新客户端重新登录一次。保留原安装 UUID、系统凭据存储及客户端应用数据，不要为了升级先退出全部设备。
5. **验证后恢复业务。** 完成[基本验证](deployment.md#6-验证服务)，补测旧信封补收、重启免登录、管理员操作、设备撤销和文件上传下载。所有接收端升级后再发送 A2UI 媒体。新信封或签名会话产生后，旧代码无法承担同一安全边界。发生故障先停止写入，保全新增消息与撤销记录，在隔离环境核对恢复点。不要清空信箱、重新生成密钥或直接回退到仅 Bearer 的服务端。

## 存储管理

[配置参考](../reference/configuration.md)列出信箱、Outbox 和资源的容量限制。启用文件功能后同时监控 RESOURCE_ROOT 所在磁盘的剩余空间和未完成上传。分块配置调整只影响新建上传。头像长期保存，不计入临时附件额度。备份要包含头像目录。不要手动移除数据库仍引用的对象，也不要在存在 Envelope 4 积压时清空 RESOURCE_ROOT 回退至 Protocol 3。

## 容量与排障

[信箱实现](../../backend/app/messaging/mailbox/jetstream.py)使用单副本 `MILIMILI_MAILBOX`，File Storage、WorkQueue、DiscardNew 和显式 ACK。用户与设备分别使用 `user.*` 和 `device.*.*`。独立的 Durable Pull Consumer 按目标消费。[NATS 配置](../../infrastructure/nats.conf)的文件存储上限为 `2GB`，同步间隔 `2s`，与 Stream 限额分别生效。

单条 Stream 消息最多 65536 字节。高水位时优先推进已开始的分发。预留空间不保证所有设备副本立即入队。容量释放后自动重试，原始 30 天期限不延长。定期检查磁盘和日志，在授权数据库连接中可只读查看积压。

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
