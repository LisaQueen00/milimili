# 系统概览

一个部署包含一个 Backend、PostgreSQL、NATS JetStream 和可选的私有文件目录。桌面应用只连接 Backend。数据库、信箱和文件目录不对客户端直接开放。

```mermaid
flowchart TB
    subgraph Desktop
        UI["React · TypeScript · A2UI"]
        DB[("Dexie / IndexedDB")]
        Native["Tauri · Rust"]
        Files[("本地对象与暂存文件")]
        UI <--> DB
        UI <-->|IPC| Native
        Native <--> Files
    end
    subgraph Backend
        HTTP["FastAPI"]
        RT["Socket.IO"]
        Workers["Outbox · Dispatcher · Consumer"]
        SQL[("PostgreSQL")]
        JS[("JetStream")]
        Store[("私有资源目录")]
        HTTP <--> SQL
        RT <--> SQL
        HTTP <--> Store
        Workers <--> SQL
        Workers <--> JS
        Workers --> RT
    end
    Native <-->|HTTPS| HTTP
    Native <-->|WSS| RT
```

## 从登录到通信

1. **建立身份。** 桌面端在系统凭据存储中管理密钥和 Token。密码登录登记公钥，受保护请求及每次实时握手使用独立证明。登录后获取部署聊天密钥和协议版本。见[安全边界](security.md)。
2. **建立会话。** HTTP 管理账户、设备、私聊和群组。PostgreSQL 通过 SQLAlchemy 保存用户、权限和成员关系。聊天会话决定消息的接收范围，认证 Session 标识发起请求的登录状态。
3. **交换消息。** 客户端用 Web Crypto 加密正文，经 Socket.IO 发布。服务端检查外层路由并持久化投递计划。JetStream 负责暂存和重投，接收端完成本地事务后确认。见[可靠投递](messaging.md)。
4. **传送文件。** 启用资源后，文件字节通过 HTTP 独立传输。Rust 处理分块加解密、摘要和文件操作，TypeScript 调度任务并将文件描述写进消息。服务端保存临时密文，账号头像单独持久保存。
5. **恢复界面。** React 从本机数据生成消息列表。A2UI 从最新有效快照恢复交互界面，普通聊天历史也由设备管理。见[客户端存储](client-storage.md)。

## 运行边界

[服务入口](../../backend/main.py)在同一进程中组合 FastAPI、Socket.IO 和消息后台任务。连接表和消费协调依赖进程内状态，按[部署指南](../guides/deployment.md)运行一个 Worker。服务端恢复需要配套的数据库、信箱、密钥和资源目录，本地历史的恢复另受设备数据是否保留的限制。
