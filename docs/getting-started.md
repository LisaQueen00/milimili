# 快速开始

在一台 Mac 上启动全新实例，用桌面客户端连接并登录。示例使用回环地址和 Protocol 3，不需要域名。需要 Windows 客户端、跨机器连接或附件功能时，见[完整部署](guides/deployment.md)和[桌面构建](guides/client-build.md)。

## 准备环境

- macOS、Git、Python 3.12、uv、已启动的 Docker 引擎及 Compose v2。
- Xcode Command Line Tools、Rust 1.92 或更高版本、Cargo、Node.js 和 pnpm。可用 Node.js 26 和 pnpm 12。
- 确认端口 5432、4222、8000 空闲。

以下命令在同一终端执行。已有实例请改走[升级流程](guides/operations.md#版本升级)。

## 获取源码与启动基础设施

```bash
git clone https://github.com/LisaQueen00/milimili.git
cd milimili/infrastructure
umask 077
cp -n .env.example .env
chmod 600 .env
```

**先手动编辑 `infrastructure/.env`，再启动容器。** 用密码管理器生成两份不同的随机值，建议各 32 字节、十六进制表示。将 `POSTGRES_PASSWORD` 的占位符替换掉，填入 `NATS_TOKEN`，确认 `POSTGRES_PORT=5432` 和 `NATS_PORT=4222`。若更换端口，下一步也要更改对应连接地址。

```bash
docker compose -p milimili-quickstart up -d postgres nats
docker compose -p milimili-quickstart ps
docker compose -p milimili-quickstart exec -T postgres pg_isready -U milimili -d milimili
```

两个容器应保持运行。等 PostgreSQL 显示 `accepting connections` 再继续。

## 配置服务端

```bash
cd ../backend
uv sync --locked --no-dev
cp -n .env.example .env
chmod 600 .env
mkdir -p "$HOME/.milimili-quickstart/secrets"
chmod 700 "$HOME/.milimili-quickstart/secrets"
(cd "$HOME/.milimili-quickstart/secrets" && pwd -P)
```

**手动编辑 `backend/.env`。** 逐项检查下表，保留其他模板值。不要把两份 `.env` 提交到仓库。

| 配置 | 本机设置 |
| --- | --- |
| `DATABASE_URL` | 使用模板连接串，将密码占位符替换为上一步的数据库密码。特殊字符需 URL 编码。确认主机为 127.0.0.1、端口为 5432、库名为 milimili |
| `NATS_URL`、`NATS_TOKEN` | 使用 `nats://127.0.0.1:4222`，令牌与基础设施配置完全一致 |
| `CHAT_KEY_FILE` | 上一步打印的绝对路径后追加 `/chat.key`，目录中不要预建空文件 |
| `ALLOWED_ORIGINS` | 保留模板中的两个本机来源 |
| `ALLOW_LOCAL_HTTP` | 改为 `1`，仅供本机回环开发 |
| `RESOURCE_ROOT` | 留空，与下面的桌面构建配对 |

## 初始化并启动

确认当前 Shell 没有指向其他实例的同名环境变量。在 `backend/` 中执行以下命令，首次创建管理员时输入并确认至少 12 个字符的独立密码。

```bash
uv run --locked --no-dev alembic upgrade head
uv run --locked --no-dev python -m scripts.seed_roles
uv run --locked --no-dev python -m scripts.init_chat_key
uv run --locked --no-dev python -m scripts.bootstrap_admin
uv run --locked --no-dev uvicorn main:socket_app --host 127.0.0.1 --port 8000 --workers 1
```

保留此终端。初始账号为 `administrator`，密钥文件由脚本生成。后续启动已有实例时只需恢复容器并启动 Uvicorn。

## 构建并登录

另开终端，进入刚才克隆的仓库根目录。先确认 HTTP 服务有响应，再构建与本机实例配套的客户端。

```bash
curl -fsS http://127.0.0.1:8000/
cd frontend
pnpm install --frozen-lockfile
VITE_RESOURCES=0 pnpm tauri build --debug --bundles app
open src-tauri/target/debug/bundle/macos/milimili.app
```

在登录页填写 `http://127.0.0.1:8000`，输入 `administrator` 和初始化时设置的密码，允许客户端访问系统凭据存储。首次登录会自动登记公钥。

**进入会话列表且客户端显示已连接，即完成快速开始。** 新实例的列表可以为空。若 HTTP 正常但无法连接，检查[客户端协议选择](guides/client-build.md#选择服务端和协议)与[服务日志](guides/operations.md#服务与日志)。

继续使用可阅读[客户端指南](guides/client-usage.md)。要验证消息投递，请按[双账号通信](development/testing.md#双账号通信)创建第二个账号。

结束体验时，在服务端终端按 Ctrl+C，再从仓库的 `infrastructure/` 执行 `docker compose -p milimili-quickstart stop`。保留数据卷、两份配置文件及原聊天密钥。
