# milimili

milimili 是自托管的即时通信系统，支持 Web、macOS、Windows 和 iOS。每个 Server 独立管理账号、权限、私聊和群聊。客户端可在登录时选择 Server，无需连接统一的官方服务。

## 系统架构

```mermaid
flowchart LR
    H[(本地历史与待发队列)] <--> C[Web 或 Tauri 客户端]
    C <-->|HTTPS / WSS| B[Backend]
    B <-->|身份、会话、Outbox、投递进度| P[(PostgreSQL)]
    B <-->|发布、拉取、确认| J[(NATS JetStream)]
```

| 组件 | 技术与职责 |
| --- | --- |
| [客户端](frontend/) | React、TypeScript、Vite，原生应用使用 Tauri 2。负责加解密、本地历史、搜索和去重 |
| [Backend](backend/) | Python 3.12、FastAPI、Socket.IO。负责鉴权、会话管理、消息排序、分发和回执 |
| [持久化服务](infrastructure/) | PostgreSQL 18 保存业务状态及事务发件箱，NATS 2.11.8 的 JetStream 保存待投递密文 |

客户端只连接 Backend。PostgreSQL 和 NATS 无需对客户端开放。

## 消息如何送达

1. **发送。** 客户端保存待发记录。Backend 在同一数据库事务中分配会话内序号、记录投递目标并写入加密信封（Transactional Outbox）。超时重试复用原 `client_message_id` 和信封。
2. **接受。** Backend 将密文发布到各目标的用户信箱。必要的用户信箱交接完成后才报告已接受，并清除 Outbox 密文。收件人无需在线。
3. **分发。** Backend 持久化设备分发计划，向设备信箱交接副本。计划完成后才确认用户信箱消息。发送者的其他有效设备也可收到同步副本。
4. **送达。** 每台设备在本地事务提交后独立确认。Backend 持久化确认结果后再确认 Broker 消息。收件人任一有效设备确认保存即可产生该用户的送达回执。送达不代表已读，屏蔽产生的本地取消也不计送达。

在有效期和投递资格内，信箱采用至少一次投递。断线或确认丢失可能引发重投，客户端按消息 ID 幂等处理，按业务序号排序。容量不足时分发等待，发件箱满时客户端保留待发记录并重试。

## 数据与安全边界

| 场景 | 行为 |
| --- | --- |
| 离线与重连 | 同一安装实例保留设备身份。恢复认证后可补收有效积压。两级信箱共用首次入账起的 30 天期限 |
| 设备与成员变化 | 设备连续 90 天不活跃会停用。设备代次和成员资格标识隔离旧投递。新设备不能下载已完成分发的历史 |
| 聊天历史 | 服务端只为投递暂存密文并限期保留相关元数据。隐藏会话仅改变本地列表，清除历史删除本地记录，无法从 Server 回填 |
| 加密 | 客户端用部署级共享密钥执行 AES-256-GCM。Server 管理密钥并经鉴权接口发放。管理员和获授权客户端可取得密钥，不具备严格端到端加密（E2EE）的隔离性 |

**设计取舍**　各部署独立运行，不提供跨部署联邦或永久服务端聊天历史。

**当前限制**　单 Backend Worker、单副本 JetStream，未支持多 Worker 或高可用集群。iOS 挂起期间可能断开，恢复连接后补收，尚无 APNs 后台推送。

**后续规划**　Agent 接入尚未实现。

## 开始使用

- **已有 Server** — 按[客户端构建指南](docs/client-build.md)运行 Web 或安装原生客户端，在登录页填写 Server 根地址。
- **首次自托管** — 按[服务端部署指南](docs/server-deployment.md)准备数据库、信箱与密钥，再创建管理员。macOS 常驻运行参见[LaunchDaemon 配置](docs/deployment-macos.md)。
- **本机开发** — 使用独立 Compose 项目，按[本机开发配置](docs/server-deployment.md#本机开发)启动 Backend。在另一个终端从仓库根目录运行以下命令，访问 `http://localhost:5173`。

```bash
cd frontend
pnpm install --frozen-lockfile
pnpm dev
```

## 隔离集成测试

在仓库根目录按需选择套件。需要 Python 3.12、uv、Node.js、已安装的前端依赖、支持 `!override` 的 Docker Compose 和 Bash。浏览器测试可用 `M64_CHROME` 指定 Chromium 可执行文件。脚本为每次运行创建并清理独立项目和数据卷。

```bash
bash backend/scripts/integration.sh all
bash backend/scripts/integration.sh handoff
bash backend/scripts/integration.sh pressure
bash backend/scripts/integration.sh load
```
