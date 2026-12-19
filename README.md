# milimili

**A self-hosted messaging system for humans and their agents.**

![Python 3.12+](https://img.shields.io/badge/Python-3.12%2B-426582?style=flat-square)
![TypeScript 6.0.3](https://img.shields.io/badge/TypeScript-6.0.3-426582?style=flat-square)
![FastAPI 0.165.2](https://img.shields.io/badge/FastAPI-0.165.2-426582?style=flat-square)
![NATS JetStream 2.11.8](https://img.shields.io/badge/NATS%20JetStream-2.11.8-426582?style=flat-square)
![Tauri 2](https://img.shields.io/badge/Tauri-2-426582?style=flat-square)

milimili 是一个自托管即时通信系统。你可以在自己的服务器上建立独立的通信空间，使用 Windows 或 macOS 客户端进行私聊和群聊。设备离线时，信箱保留待投递消息，重连后继续接收。

[系统架构](#architecture) · [消息投递](#message-delivery) · [开始使用](#getting-started) · [工程文档](#documentation)

## Design principles

- **Self-hosted by design.** 每个部署独立管理账号、权限和网络入口，无需依赖统一的官方服务。
- **Client-owned conversation history.** 聊天历史和搜索留在客户端，由用户管理本地记录。
- **Mailbox-first message delivery.** 发送方将消息交给持久化信箱，无需等待接收设备上线。
- **Independent clients, configurable servers.** 客户端独立构建和安装，用户在登录时选择 Server。
- **Agent-oriented architecture.** 长期目标是让人与各自的 Agent 共享通信空间，现阶段即时通信功能独立运行。

## Architecture

```mermaid
flowchart TB
    subgraph Client["客户端"]
        App["Tauri · Windows · macOS"] <--> Local[("本地历史与待发队列")]
        App <--> UI["A2UI Runtime · Component Catalog"]
    end
    App <-->|HTTPS / WSS| Backend["Backend · FastAPI + Socket.IO"]
    Backend <-->|事务与投递进度| DB[("PostgreSQL 18<br/>Transactional Outbox")]
    subgraph Stream["NATS JetStream · MILIMILI_MAILBOX"]
        User["User mailbox · 用户信箱"]
        Device["Device mailbox · 设备信箱"]
    end
    Backend <-->|发布与拉取用户消息| User
    Backend <-->|分发与拉取设备副本| Device
```

两个信箱层级共用一个 Stream。**Backend 从用户信箱拉取消息，确定目标设备，再向设备信箱发布副本。** JetStream 负责持久化和重投，客户端只连接 Backend。

| 组件 | 职责 |
| --- | --- |
| [客户端](frontend/) | React、TypeScript 和 Vite 构建界面，Tauri 2 承载原生应用。客户端负责加解密、持久化和去重 |
| [Backend](backend/) | Python、FastAPI 和 Socket.IO 处理鉴权、会话、消息排序、分发与回执 |
| [持久化服务](infrastructure/) | PostgreSQL 保存业务状态、事务发件箱和投递账本。JetStream 按用户和设备分别保存待投递密文 |

## Message delivery

| 阶段 | 持久化与确认边界 |
| --- | --- |
| **1 · 发送** | 客户端先保存待发记录。Backend 在同一数据库事务中分配会话内序号、记录投递目标并将加密信封写入 Outbox。超时重试复用原 `client_message_id` 和信封 |
| **2 · 接受** | Backend 向各目标用户信箱发布密文。收到所有必要的发布确认（PubAck）后，才向发送方报告已接受，并清除 Outbox 密文 |
| **3 · 分发** | Backend 持久化设备分发计划和进度。完成必要的设备副本交接后，才确认用户信箱消息。发送者的其他有效设备也可收到同步副本 |
| **4 · 送达** | 每台设备在本地事务提交后独立确认。Backend 持久化确认结果后再向 JetStream 确认设备消息。收件人任一有效设备确认保存即可产生该用户的送达回执 |

**送达与已读。** 送达只说明至少一台接收设备已保存消息。设备因本地屏蔽取消自己的副本时，不产生送达回执，也不影响其他设备消费。

**重投与排序。** 在有效期和投递资格内，信箱采用至少一次投递。断线或确认丢失可能触发重投。客户端按消息 ID 幂等处理，按会话内业务序号排序。

**容量与背压。** 入站水位默认设为 Stream 容量的 70%，为设备分发留出空间。空间不足时，未完成的计划保留进度，容量释放后继续。Outbox 达到数量或字节上限时，客户端保留原待发记录并重试。

**结构化消息。** 客户端解密后渲染文本、受限 Markdown 或 A2UI 1.0 界面。[Component Catalog](docs/component-catalog.md) 提供 21 个组件，可组合表单、表格、图表和公式。普通聊天输入框仍发送文本。

界面创建、公共更新、用户操作与私人反馈共用两级信箱。公共增量和完整快照更新原气泡，私人反馈按动作独立计版。客户端在本机保存最新快照和表单草稿。

## Data and security boundaries

| 数据 | 生命周期 |
| --- | --- |
| 待投递消息 | 用户和设备信箱共用首次入账起的 30 天期限。重试、分发和重连均不延长有效期 |
| 投递元数据 | 幂等记录、投递目标和回执由后台定期清理，默认保留期为 37 天 |
| 设备与成员资格 | 同一安装实例保留设备身份，重新认证后可补收有效积压。设备连续 90 天不活跃会停用。设备代次和成员资格标识隔离旧投递 |
| 本地历史 | 隐藏会话只改变本地列表。清除历史会删除本地记录，无法从 Server 回填。新设备不能下载已完成分发的历史 |

客户端使用部署级共享密钥执行 **AES-256-GCM** 加解密。正常消息链路只处理密文。Server 管理密钥，通过经过鉴权的 HTTPS 接口向客户端发放。管理员和获授权客户端均可取得共享密钥，因此该模型不提供严格端到端加密（E2EE）或同一部署内用户之间的密钥隔离。

## Non-goals

- 永久保存服务端聊天历史，或为新设备提供完整历史回填。
- 在独立部署之间建立账号或消息联邦。

## Current limitations

- 当前正式支持并持续维护 Windows 和 macOS。后续移动端优先考虑 Android，Linux 保留未来支持的可能性。

- Backend 仅支持单 Worker，JetStream 使用单副本，尚不支持高可用集群部署。
- iOS 暂停主动维护，保留现有工程和[构建说明](docs/client-build.md#ios)。应用挂起时可能断开实时连接，尚未实现 APNs 后台推送。
- Agent 接入仍处于规划阶段，尚未实现。

<a id="开始使用"></a>

## Getting started

**已有 Server** — 安装 [Tauri 客户端](docs/client-build.md)，在登录页填写 Server 根地址，例如 `https://im.example.com`。

**首次自托管** — 按[首次部署](docs/server-deployment.md#首次部署)启动 PostgreSQL 和 NATS，配置 Backend，完成数据库迁移、密钥初始化和管理员创建。

**本机开发** — 使用独立 Compose 项目，按[本机开发配置](docs/server-deployment.md#本机开发)启动 Backend。在另一个终端从仓库根目录执行以下命令。

```bash
cd frontend
pnpm install --frozen-lockfile
pnpm dev
```

浏览器仅用于 UI 调试和自动化测试。打开 `http://localhost:5173`，确认登录页的 Server 地址为 `http://localhost:8000`。

## Documentation

| 指南 | 适用任务 |
| --- | --- |
| [Server deployment](docs/server-deployment.md) | 首次安装、网络入口、版本升级、备份恢复与容量排障 |
| [macOS deployment](docs/deployment-macos.md) | 配置 LaunchDaemon、隔离多个实例、管理常驻服务与检查重启恢复 |
| [Message protocol](docs/message-protocol.md) | 协议升级、加密信封、操作授权和快照恢复 |
| [Component catalog](docs/component-catalog.md) | 结构化内容示例、组件约束和扩展方式 |
| [Client build](docs/client-build.md) | 构建和安装 Windows、macOS 客户端，查阅 iOS 构建步骤 |

## Integration testing

[集成测试脚本](backend/scripts/integration.sh)为每次运行创建并清理独立的 Compose 项目和数据卷。需要 Python 3.12、uv、Node.js、已安装的前端依赖、Bash 和支持 `!override` 的 Docker Compose。浏览器测试可用 `M64_CHROME` 指定 Chromium 可执行文件。

从仓库根目录按需选择套件。

```bash
bash backend/scripts/integration.sh all       # 功能集成
bash backend/scripts/integration.sh a2ui      # 结构化消息与多设备交互，需 Chromium
bash backend/scripts/integration.sh handoff   # 发布确认与数据库故障恢复
bash backend/scripts/integration.sh pressure  # 容量与背压
bash backend/scripts/integration.sh load      # 消息负载
```
