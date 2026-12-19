# 开发环境

只想首次登录可走[快速开始](../getting-started.md)。以下步骤用于需要反复修改代码的独立开发实例。

## 工具与目录

| 目录 | 职责 | 工具 |
| --- | --- | --- |
| [infrastructure](../../infrastructure/) | PostgreSQL、NATS JetStream | Docker 引擎、Compose v2 |
| [backend](../../backend/) | FastAPI、Socket.IO、迁移、后台投递及管理脚本 | Python 3.12、uv、POSIX 环境 |
| [frontend](../../frontend/) | React、TypeScript、Vite 和浏览器测试 | Node.js、pnpm，建议使用与锁文件兼容的版本 |
| [frontend/src-tauri](../../frontend/src-tauri/) | 桌面窗口、系统凭据、签名、实时连接及文件引擎 | Rust 1.92+、Cargo、[平台构建工具](../guides/client-build.md) |

从同一个源码版本准备前后端。在仓库根目录执行：

```bash
cd backend
uv sync --locked --group dev
cd ../frontend
pnpm install --frozen-lockfile
```

## 独立实例

1. 按[首次部署](../guides/deployment.md#首次部署)准备两份环境文件。手动修改本地副本，使用独立源码目录、Compose 项目名 `milimili-dev`、密码、NATS Token、聊天密钥和资源根目录。不要指向已有部署的数据卷。
2. 示例宿主机端口为 PostgreSQL 55464、NATS 44264。同步更新 DATABASE_URL 与 NATS_URL。ALLOWED_ORIGINS 包含 `http://localhost:5173`，仅回环开发设置 `ALLOW_LOCAL_HTTP=1`。核对终端中已有变量是否覆盖文件。见[配置参考](../reference/configuration.md)。
3. 从仓库根目录启动依赖。在 PostgreSQL 就绪后，仅对空实例执行[初始化步骤](../guides/deployment.md#3-初始化数据库和密钥)。开发工作副本将其中的 `--no-dev` 换为 `--group dev`，避免移除管理与测试依赖。

```bash
cd infrastructure
docker compose -p milimili-dev up -d postgres nats
docker compose -p milimili-dev ps
docker compose -p milimili-dev exec -T postgres pg_isready -U milimili -d milimili
```

## 启动开发进程

每个终端从仓库根目录开始。在第一个终端运行单 Worker。

```bash
cd backend
uv run --locked --group dev uvicorn main:socket_app --host 127.0.0.1 --port 8000 --workers 1
```

第二个终端运行桌面应用。以下示例对应配置了 RESOURCE_ROOT 的实例。若留空则将 `1` 改为 `0`。Windows PowerShell 的变量写法见[构建指南](../guides/client-build.md#windows)。

```bash
cd frontend
VITE_RESOURCES=1 pnpm tauri dev
```

Tauri 会启动端口 5173 上的 Vite，勿再单独启动同一端口。登录页连接 `http://127.0.0.1:8000`。仅启动 `pnpm dev` 不能调用原生签名、文件和凭据命令。

结束开发时停止两个前台进程，在 `infrastructure/` 执行 `docker compose -p milimili-dev stop`。继续阅读[测试指南](testing.md)。
