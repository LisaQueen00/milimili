# milimili

[Apache License 2.0](LICENSE) · [版权声明](NOTICE) · [第三方授权](THIRD_PARTY_NOTICES.md) · [贡献指南](CONTRIBUTING.md) · [安全政策](SECURITY.md)

milimili 是面向用户与自动化客户端的自托管即时通信系统。每个部署独立管理账户、会话和数据。当前维护 **macOS 和 Windows 桌面客户端**。浏览器用于界面开发和测试，iOS 工程暂停维护。仓库提供协议和实现，尚未发布独立 SDK。

## 开始使用

- **新实例** 从[首次部署](docs/server-deployment.md#首次部署)开始，完成数据库、信箱、密钥和管理员初始化，再按[桌面构建指南](docs/client-build.md)连接。
- **现有 M6.5 实例** 直接按[版本升级](docs/server-deployment.md#版本升级)操作。保留原密钥、设备身份和积压，升级后重新登录登记客户端公钥。
- **选择功能** 完整部署设置服务端 `RESOURCE_ROOT`，桌面构建设置 `VITE_RESOURCES=1`，双方使用 Socket Protocol 4。两项都留空则使用 Protocol 3，不开放文件、头像及本地媒体。两种模式都要求客户端签名。

## 功能与架构

私聊和群聊支持多设备投递、本地搜索、未读与通知、文本、富文本和 A2UI 交互消息。启用资源后还可发送组合附件、预览图片、播放本地音视频、更换头像、迁移附件目录及按会话或类型清理本机数据。媒体解码能力由桌面 WebView 决定。

| 层次 | 实现与职责 |
| --- | --- |
| 账户与连接 | FastAPI、Python Socket.IO、SQLAlchemy 和 PostgreSQL 管理账户、权限、成员关系、设备代次及 Session。密码登录登记 Ed25519 公钥，每次受保护的 HTTP 请求和 Socket.IO 握手都需要单次签名证明。 |
| 可靠投递 | 服务端校验路由与权限，在 PostgreSQL 事务中记录序号、幂等信息和待发数据。Outbox 与 NATS JetStream 将消息送到符合条件的设备，客户端本地提交后确认。 |
| 本地历史 | Tauri 2、React、TypeScript、Tailwind CSS 和 Dexie。客户端解密、去重，保存消息、待发信封及 A2UI 快照。界面动作和更新共用消息投递链路。 |
| 文件 | Rust 负责文件读写、摘要、分块加密和传输。消息绑定附件描述，设备分别确认消息和文件。服务端按期清理密文，本地对象按服务端和账号隔离、按内容去重。 |

## 数据与安全边界

**服务端不提供永久聊天历史或任意设备的历史回放。** 可靠投递仍会临时保存加密信封、资源和投递状态。消息有效期为 30 天，已发布附件最多保留 7 天，均可能提前完成投递或清理。幂等和投递元数据有单独的清理周期。账户、成员关系和头像等资料会持久保存。清空本地记录或更换设备后，不能依靠服务端恢复全部历史。

消息使用部署共享密钥，文件密钥随加密消息分发。服务端持有并分发部署密钥，能看到路由和部分元数据，**不具备严格端到端加密的信任边界**。远程连接必须使用 HTTPS/WSS。签名证明客户端持有登记私钥，不证明程序来源。系统凭据存储保护私钥和登录令牌，本地聊天记录及明文附件仍需操作系统权限和磁盘保护。

## 仓库与文档

| 目录 | 入口 |
| --- | --- |
| [backend/](backend/) | Python 服务、Alembic 迁移、管理脚本与测试。见[服务端部署](docs/server-deployment.md)、[macOS 常驻运行](docs/deployment-macos.md)。 |
| [infrastructure/](infrastructure/) | [Compose](infrastructure/compose.yaml) 管理 PostgreSQL 和 NATS，Backend 在宿主机运行。 |
| [frontend/](frontend/) | [客户端源码导航](frontend/README.md)、[客户端设计](docs/client-design.md)、[设计系统](docs/design-system.md)。 |
| [docs/](docs/) | 实现互操作客户端时依次阅读[客户端认证](docs/client-auth.md)、[消息协议](docs/message-protocol.md)、[文件资源](docs/resource-protocol.md)及[A2UI 组件目录](docs/component-catalog.md)。 |

在具有 Docker Compose、uv 和脚本所需 Unix 工具的隔离开发机上，可从仓库根目录运行 `bash backend/scripts/integration.sh client-auth`。该入口创建临时数据库、信箱和密钥，检查迁移、挑战、撤销及投递。不要将测试指向生产服务。
