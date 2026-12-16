# milimili Server 源码部署指南

## 1. 概述

milimili Server 是一个支持独立部署的即时通信服务。

部署者可以自行选择服务器、运行环境及网络接入方式。
milimili 不依赖任何中心化的官方服务器。

本文介绍从源码安装、数据库初始化到启动 Server 的完整流程。

## 2. 环境要求

- Python 3.12（本项目已在此版本验证）
- uv
- PostgreSQL 18
- Git
- Docker 或兼容 Docker Compose 的容器运行环境
  （使用项目提供的数据库 Compose 配置时需要）

目前已验证的部署环境：

- macOS / Apple Silicon
- Kiri 容器运行环境
- PostgreSQL 18

其他平台尚未完成正式部署验收。

Server 无需安装 Node.js 或 pnpm，也无需构建前端。

## 3. 获取源码

获取 milimili 源码后，进入项目根目录。

建议将正式运行目录与开发目录分开，
避免开发活动影响正在运行的服务。

## 4. 部署 PostgreSQL

进入 infrastructure 目录：

```bash
cd infrastructure
cp .env.example .env
chmod 600 .env
```

必须手动修改 .env 文件：

- POSTGRES_PASSWORD：设置独立的随机数据库密码。
- POSTGRES_PORT：设置可用的宿主机端口，默认为 5432。

可以使用以下命令生成随机密码：

```bash
openssl rand -hex 16
```

启动数据库：

```bash
docker compose -p milimili-prod up -d
docker compose -p milimili-prod ps
```

检查数据库就绪状态：

```bash
docker compose -p milimili-prod exec postgres \
    pg_isready -U milimili -d milimili
```

预期返回 accepting connections。

数据库默认仅绑定 127.0.0.1，不应直接暴露到互联网。

不同部署实例应使用不同的 Compose 项目名称、
宿主机端口及独立数据卷。

## 5. 安装 Server 依赖

从 infrastructure 目录进入 backend：

```bash
cd ../backend
uv sync --locked --no-dev
```

正式部署不需要安装开发测试依赖。

## 6. 配置 Server

```bash
cp .env.example .env
chmod 600 .env
```

必须手动修改 backend/.env。

配置示例：

```dotenv
DATABASE_URL=postgresql+psycopg://milimili:YOUR_PASSWORD@127.0.0.1:5432/milimili
ALLOWED_ORIGINS=http://127.0.0.1:8080
```

注意：

- YOUR_PASSWORD 必须替换为实际数据库密码。
- 数据库端口必须与 POSTGRES_PORT 一致。
- 数据库密码中的 URL 特殊字符需要进行 URL 编码。
- ALLOWED_ORIGINS 应根据实际客户端来源配置。
- 多个允许来源使用逗号分隔。
- 不应将敏感配置提交到 Git。
- 已存在的系统环境变量可能覆盖 .env 中的配置。

可以通过以下命令确认实际加载的数据库地址，
输出会隐藏数据库密码：

```bash
uv run --no-dev python -c 'from app.core.config import DATABASE_URL; from sqlalchemy.engine import make_url; print(make_url(DATABASE_URL).render_as_string(hide_password=True))'
```

确认配置正确后再执行数据库迁移。

## 7. 初始化数据库

在 backend 目录执行：

```bash
uv run --no-dev alembic upgrade head
uv run --no-dev python -m scripts.seed_roles
```

预期完成全部数据库迁移，并输出：

```text
Initial roles seeded successfully.
```

## 8. 创建初始管理员

```bash
uv run --no-dev python -m scripts.bootstrap_admin
```

根据提示输入并确认管理员密码。

- 初始用户名：administrator
- 密码至少为 12 个字符。
- 不存在预设默认密码。
- 此脚本仅允许在没有用户的数据库中执行。

预期输出：

```text
Administrator account created successfully.
```

## 9. 启动 Server

```bash
uv run --no-dev uvicorn main:socket_app \
    --host 127.0.0.1 \
    --port 8080 \
    --workers 1
```

注意：

- 必须使用 main:socket_app 作为 ASGI 入口。
- 正式运行不使用 --reload。
- 当前版本仅支持单 Worker 运行。
- 多 Worker 会导致运行态消息及连接状态分散。
- Server 默认通过本机回环地址提供服务。

## 10. 验证 Server

在另一个终端执行：

```bash
curl http://127.0.0.1:8080/
```

预期返回：

```json
{"message":"Hello from milimili!"}
```

验证未认证访问：

```bash
curl -i http://127.0.0.1:8080/auth/me
```

预期返回 HTTP 401 Unauthorized。

根路由可用仅代表 HTTP 服务正常，
不能单独证明数据库、鉴权及实时消息功能正常。

## 11. 正式运行与网络接入

完成本地验证后，可以根据实际部署环境选择：

- 操作系统服务管理机制。
- HTTPS / WSS 安全网络接入方式。
- 固定域名及客户端访问地址。

参考：

- [macOS 常驻部署指南](deployment-macos.md)
- [Cloudflare Tunnel 接入指南](network-cloudflare.md)

Cloudflare Tunnel 是一种可选的部署方式，
不是 milimili Server 的强制依赖。

## 12. 数据与安全说明

- Server 不持久化聊天历史。
- PostgreSQL 保存用户、身份凭证、权限及会话关系等业务数据。
- 客户端独立管理本地聊天历史。
- 当前版本不提供消息端到端加密（E2EE）。
- 正式公网访问应使用 HTTPS / WSS。
- 不应向公网直接暴露 PostgreSQL。
- 不应在日志中记录聊天正文、密码或 Session Token。
- 运行态消息及投递状态可能随 Server 重启而丢失。

## 13. 常见问题

### 数据库认证失败

检查 backend/.env 中的数据库密码和端口，
确认没有误连接其他 PostgreSQL 实例。

### PostgreSQL 初始化失败

检查容器日志及数据卷挂载情况。

如果全新数据库初始化中断，可能出现数据目录不完整。

仅在确认对应数据卷没有任何需要保留的数据，
且与其他数据库完全隔离后，才可以删除该失败实例
的数据卷并重新初始化。

切勿直接删除已有业务数据的数据卷。

### Origin not allowed

检查客户端发送的 Origin 与 Server 的
ALLOWED_ORIGINS 是否匹配。

当前版本的 Origin Guard 会拒绝不符合要求的
状态修改请求，包括缺少 Origin 的请求。