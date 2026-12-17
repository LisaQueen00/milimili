# milimili

世界上可以有多个猫窝，猫猫决定自己在哪一个。

milimili 是一个支持独立部署的即时通信系统，
也是面向家庭 Agent 生态的通信与交互基础设施。

项目采用客户端与服务端独立的架构，
允许部署者建立并管理自己的通信空间，
不依赖中心化的官方服务器。

## 设计原则

- 自托管优先。
- 客户端与服务端独立。
- 各 Server 实例独立管理用户、权限及数据。
- IM 核心功能独立于 Agent 系统。
- 服务端不持久化聊天历史。
- 客户端自主选择 Server。
- 网络接入方式由部署者自主决定。

## 技术栈

- Frontend: React + TypeScript + Vite
- Backend: Python 3.12 + FastAPI
- Realtime: Socket.IO
- Database: PostgreSQL 18
- Mailbox: NATS JetStream 2.11.8
- Database Migration: Alembic
- Package Managers: pnpm / uv

## 项目结构

```text
milimili/
├── backend/          # IM Server
├── frontend/         # 客户端源代码
├── infrastructure/   # 基础设施配置
└── docs/             # 设计与部署文档
```

## Server 部署

如果你希望从源码部署自己的 milimili Server，
请参考以下文档：

- [Server 源码部署指南](docs/server-deployment.md)
- [macOS 常驻部署指南](docs/deployment-macos.md)
- [客户端构建指南](docs/client-build.md)

目前已完成 macOS / Apple Silicon 环境的实际部署验收。

其他平台尚未完成正式部署验证。

## 本地开发

### 1. 启动 PostgreSQL 和 NATS

进入 infrastructure 目录：

```bash
cd infrastructure
cp .env.example .env
```

为开发环境单独设置数据库密码、内部 NATS_TOKEN（随机 32 字节的十六进制表示）和未占用端口。

```bash
docker compose -p milimili-dev up -d
```

### 2. 初始化后端

进入 backend 目录：

```bash
cd ../backend
uv sync --locked
cp .env.example .env
```

必须手动修改 backend/.env，
使数据库连接信息与实际 PostgreSQL 配置一致，
并配置允许的客户端来源。NATS_URL 和 NATS_TOKEN 与开发容器对应。
仅在本地回环开发时设置 ALLOW_LOCAL_HTTP=1。浏览器与后端使用相同主机名。
在仓库外新建权限为 700 的私有目录，CHAT_KEY_FILE 指向其中的绝对文件路径。
共享密钥由服务器发放，授权客户端在本地加解密。同窝用户之间没有密码学隔离。

首次初始化数据库：

```bash
uv run alembic upgrade head
uv run python -m scripts.init_chat_key
uv run python -m scripts.seed_roles
uv run python -m scripts.bootstrap_admin
```

### 3. 启动后端

```bash
uv run uvicorn main:socket_app \
    --host 127.0.0.1 \
    --port 8000 \
    --reload
```

访问 http://127.0.0.1:8000/

### 4. 启动前端

进入 frontend 目录：

```bash
pnpm install --frozen-lockfile
pnpm dev
```

访问 http://localhost:5173/

## 可靠消息

客户端先保存加密信封。服务器将密文交给用户信箱后确认接受，再分发到各个已启用设备。
设备本地提交后确认自己的副本。收件用户任意设备确认即产生送达回执。
容量不足时允许等待和重复投递，原始待投递期限为 30 天。聊天历史和搜索留在客户端。

隔离验收需安装前端依赖、Python 3.12、uv、Node 和支持 !override 的 Docker Compose。
在仓库根目录执行以下命令。各套件独立创建并清理测试项目和卷。
浏览器测试可通过 M64_CHROME 指定 Chromium 可执行文件。

```bash
bash backend/scripts/integration.sh all
bash backend/scripts/integration.sh handoff
bash backend/scripts/integration.sh pressure
bash backend/scripts/integration.sh load
```

## 当前开发状态

- M0：工程基础 — 已完成
- M1：身份与访问控制 — 已完成
- M2：会话管理 — 已完成
- M3：实时连接系统 — 已完成
- M4：消息系统 — 已完成
- M5：Web 客户端 — 已完成
- M6：正式部署与客户端完善 — 进行中
- M7：Agent 接入 — 待开发
- M8：家庭 Agent 扩展 — 待开发

## 开发约定

- 采用模块化单体架构。
- 开发环境与正式运行环境相互隔离。
- 敏感配置使用环境变量管理，不提交到 Git。
- 优先实现具有实际使用价值的功能。