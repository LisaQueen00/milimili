
# milimili

milimili 是一个面向家庭使用的即时通信系统，也是未来家庭 Agent 生态的主要交互入口。

## 技术栈

- Frontend: React + TypeScript + Vite
- Backend: Python 3.12 + FastAPI
- Database: PostgreSQL 18
- Container Runtime: Kiri
- Package Managers: pnpm / uv

## 项目结构

```text
milimili/
├── backend/          # Python 后端
├── frontend/         # React 前端
├── infrastructure/   # 容器与基础设施
└── docs/             # 设计文档
```

## 本地开发

### 1. 启动 PostgreSQL

进入 `infrastructure/`，根据 `.env.example` 创建 `.env` 并填写数据库密码。

```bash
cd infrastructure
kiri compose up -d
kiri compose ps
```

### 2. 启动后端

进入 `backend/`，根据 `.env.example` 创建 `.env` 并填写数据库连接信息。

```bash
cd backend
uv sync
uv run uvicorn main:app --host 127.0.0.1 --port 8000
```

访问 http://127.0.0.1:8000/

### 3. 启动前端

```bash
cd frontend
pnpm install
pnpm dev
```

访问 http://localhost:5173/

## 开发原则

- 模块化单体架构，按 M0～M8 阶段推进。
- IM 核心功能独立于 Agent 系统。
- 服务端不持久化聊天内容。
- 敏感配置使用本地环境变量文件，不提交到 Git。
