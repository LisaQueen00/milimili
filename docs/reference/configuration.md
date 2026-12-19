# 配置参考

基础设施由 Docker Compose 读取 [infrastructure/.env](../../infrastructure/.env.example) 的本地副本。Backend 从 [backend/.env](../../backend/.env.example) 加载配置。两个进程分别读取各自目录里的 `.env`，已导出的同名环境变量优先。下表列出未设置变量时的默认值，模板中的示例和占位符不等于默认值。

## Infrastructure

依据 [compose.yaml](../../infrastructure/compose.yaml)。两个服务只向宿主机回环地址映射端口。端口字段填写可用的宿主机端口。

| 变量 | 默认值 | 必填 | 用途与约束 |
| --- | --- | --- | --- |
| `POSTGRES_PASSWORD` | 无 | 是 | 首次初始化数据库用户 milimili 的密码。不要保留模板占位符。已有卷不会随此变量自动改密 |
| `POSTGRES_PORT` | 5432 | 否 | 映射容器 5432，与 DATABASE_URL 对应 |
| `NATS_TOKEN` | 无 | 是 | NATS 内部认证令牌，须非空，与 Backend 一致 |
| `NATS_PORT` | 4222 | 否 | 映射容器 4222，与 NATS_URL 对应 |

## Backend

依据 [配置模型](../../backend/app/core/config.py) 与 [启动逻辑](../../backend/main.py)。改动后重启 Backend。模板中的连接地址以同机运行的 Compose 为例。

| 变量 | 默认值 | 必填 | 用途与约束 |
| --- | --- | --- | --- |
| `DATABASE_URL` | 无 | 是 | SQLAlchemy 连接串，使用 postgresql+psycopg，密码内特殊字符需 URL 编码 |
| `ALLOWED_ORIGINS` | 无 | 是 | 逗号分隔的可信来源，至少一项。指定协议、主机和必要的端口，避免路径和通配符 |
| `CHAT_KEY_FILE` | 空 | 初始化密钥和启动时 | 部署聊天密钥的绝对文件路径。私有父目录 700，32 字节普通文件 600。首次用初始化脚本创建 |
| `NATS_URL` | `nats://127.0.0.1:4222` | 否 | JetStream 连接地址 |
| `NATS_TOKEN` | 无 | 启动时 | 与基础设施同名变量值一致 |
| `ALLOW_LOCAL_HTTP` | 关闭 | 否 | 仅字符串 `1` 开启本机回环 HTTP 例外。远程仍需 HTTPS/WSS |

### 消息与容量

下列参数均可选，必须是正整数。字节数按十进制整数填写。已有 Stream 的限制不会随配置自动重建。

| 变量 | 默认值 | 用途与约束 |
| --- | ---: | --- |
| `STREAM_COUNT` | 500000 | 用户和设备信箱共用的消息数上限 |
| `STREAM_BYTES` | 1073741824 | Stream 字节上限，独立于 NATS 文件存储限额 |
| `INBOUND_PERCENT` | 70 | 入站数量与字节水位百分比，1 至 99，为设备分发预留容量 |
| `OUTBOX_COUNT` | 50000 | 待交接记录数上限 |
| `OUTBOX_BYTES` | 268435456 | 待交接序列化消息总字节上限 |
| `TARGET_LIMIT` | 2000000 | 用户和设备目标记录总数上限，含等待清理的记录 |
| `METADATA_DAYS` | 37 | 投递与幂等元数据清理阈值，至少 37 天 |
| `ACK_WAIT` | 60 | Consumer 确认等待秒数 |
| `DEDUP_WINDOW` | 600 | Stream 发布去重窗口秒数 |

### 文件资源

以下均可选。数值项必须是正整数，即使未启用资源也会解析。目录要求见[部署指南](../guides/deployment.md#文件资源)。

| 变量 | 默认值 | 用途与约束 |
| --- | ---: | --- |
| `RESOURCE_ROOT` | 空 | 空值采用 Protocol 3，填写独占的绝对路径启用 Protocol 4、文件和头像 |
| `RESOURCE_DAYS` | 7 | 发布后最长保留天数，不超过 7 |
| `RESOURCE_IDLE_HOURS` | 24 | 上传空闲超时小时数 |
| `RESOURCE_READY_HOURS` | 24 | 上传完成但尚未发布的保留小时数 |
| `RESOURCE_MAX_BYTES` | 104857600 | 单文件原始字节上限 |
| `RESOURCE_USER_BYTES` | 536870912 | 每账号未发布密文字节额度 |
| `RESOURCE_UPLOADS` | 3 | 每账号同时上传任务数上限 |
| `RESOURCE_TOTAL_BYTES` | 10737418240 | 资源密文总额度 |
| `RESOURCE_FREE_BYTES` | 5368709120 | 磁盘保留的空闲字节数 |
| `RESOURCE_CHUNK_BYTES` | 1048576 | 原始块大小，最多 16777216 字节。代理还须容纳每块额外的 28 字节 |

### 桌面构建与管理工具

这些可选变量在执行相应命令的终端设置，不由 Backend 配置模型读取。

| 变量 | 默认值 | 用途与约束 |
| --- | --- | --- |
| `VITE_RESOURCES` | 未设置 | 构建时仅 `1` 选择 Protocol 4，其他值选择 Protocol 3 |
| `VITE_API_BASE_URL` | `http://localhost:8000` | 桌面端默认根地址，用户已保存的地址优先。Vite 变量可能随应用分发，不放凭据 |
| `MILIMILI_BASE_URL` | `http://127.0.0.1:8000` | 创建成员脚本的服务端根地址，HTTP 仅限 localhost、127.0.0.1、[::1]，远程使用 HTTPS |
