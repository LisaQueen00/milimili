# macOS 常驻部署

在 macOS / Apple Silicon 上，系统级 LaunchDaemon 以普通用户身份运行原生 Python Backend。PostgreSQL 和 NATS 由容器运行环境管理。两者启动顺序相互独立。

## 部署前检查

先完成[服务端首次部署](server-deployment.md#首次部署)及前台验证，再停止前台 Backend，保留两个容器运行。以下命令从实际运行目录执行。每个实例都需要独立的目录、虚拟环境、日志、LaunchDaemon Label 和 plist 文件。

| 示例 | Compose 项目 | PostgreSQL / NATS / Backend 端口 | 密钥目录 |
| --- | --- | --- | --- |
| 正式 | `milimili-prod` | 5432 / 4222 / 8080 | `~/.milimili-prod/secrets` |
| 开发 | `milimili-dev` | 55464 / 44264 / 8000 | `~/.milimili-dev/secrets` |

每套实例使用不同的数据库密码、NATS Token、数据卷和密钥。已有实例保留原项目名。`CHAT_KEY_FILE` 使用展开后的绝对路径。以服务运行用户检查目录、用户组、Python 和日志写入权限。

```bash
pwd
whoami
id -gn
test -x backend/.venv/bin/python
mkdir -p logs
chmod 700 logs
test -w logs
```

## 配置 LaunchDaemon

首次创建 `/Library/LaunchDaemons/local.milimili.server.plist`。可用 `sudoedit /Library/LaunchDaemons/local.milimili.server.plist` 编辑。把 `YOUR_DEPLOYMENT_DIR` 全部替换为运行目录绝对路径，替换 `YOUR_USERNAME`、实际用户组及监听端口。不要使用 root 运行 Backend。

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
    "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>local.milimili.server</string>

    <key>UserName</key>
    <string>YOUR_USERNAME</string>

    <key>GroupName</key>
    <string>staff</string>

    <key>WorkingDirectory</key>
    <string>YOUR_DEPLOYMENT_DIR/backend</string>

    <key>ProgramArguments</key>
    <array>
        <string>YOUR_DEPLOYMENT_DIR/backend/.venv/bin/python</string>
        <string>-m</string>
        <string>uvicorn</string>
        <string>main:socket_app</string>
        <string>--host</string>
        <string>127.0.0.1</string>
        <string>--port</string>
        <string>8080</string>
        <string>--workers</string>
        <string>1</string>
    </array>

    <key>RunAtLoad</key>
    <true/>

    <key>KeepAlive</key>
    <true/>

    <key>ThrottleInterval</key>
    <integer>10</integer>

    <key>StandardOutPath</key>
    <string>YOUR_DEPLOYMENT_DIR/logs/server.log</string>

    <key>StandardErrorPath</key>
    <string>YOUR_DEPLOYMENT_DIR/logs/server-error.log</string>
</dict>
</plist>
```

launchd 直接执行虚拟环境的 Python，不依赖交互式 Shell 的 PATH。运行用户必须能访问源码、`backend/.env`、密钥文件和所有父目录。不要把 Token 或密钥写入 plist。

## 注册和验证

```bash
plist=/Library/LaunchDaemons/local.milimili.server.plist
sudo chown root:wheel "$plist"
sudo chmod 644 "$plist"
sudo plutil -lint "$plist"
```

仅在检查返回 `OK` 且同名服务尚未注册时加载。

```bash
sudo launchctl bootstrap system /Library/LaunchDaemons/local.milimili.server.plist
sudo launchctl print system/local.milimili.server
curl -fsS http://127.0.0.1:8080/
```

确认 `state = running` 且进程没有反复退出。继续完成[业务冒烟测试](server-deployment.md#6-验证服务)。

## 服务管理

以下操作按需单独执行。重启会中断现有连接。`KeepAlive` 会重新拉起退出的进程，维护时用 `bootout` 将服务从当前系统域卸载。

| 任务 | 命令 |
| --- | --- |
| 查看状态和上次退出信息 | `sudo launchctl print system/local.milimili.server` |
| 重启已加载的进程 | `sudo launchctl kickstart -k system/local.milimili.server` |
| 停止并卸载 | `sudo launchctl bootout system/local.milimili.server` |
| 重新加载并启动 | `sudo launchctl bootstrap system /Library/LaunchDaemons/local.milimili.server.plist` |
| 查看近期日志 | `tail -n 100 logs/server.log logs/server-error.log` |
| 跟踪错误 | `tail -f logs/server-error.log` |

修改 plist 后先校验，再卸载并重新加载。只重启进程不会重新读取 plist。示例未配置日志轮转，需监控日志大小和磁盘空间。

## 升级常驻实例

1. 记录当前版本、运行目录、Label 和卷名，检查[数据库预备份](server-deployment.md#备份与恢复)。通知停写后执行上表的停止并卸载命令，确认服务已卸载，端口不再监听。
2. 完成停写后的最终备份。已有信箱时协调保存 PostgreSQL、JetStream 和原密钥。维护期间避免重启主机，以免系统再次加载 plist。
3. 按[版本升级](server-deployment.md#版本升级)更新实际运行目录，核对原 Compose 项目和依赖服务。切回运行用户，在 `backend/` 同步锁定依赖并迁移数据库。M6.4 升级沿用原密钥，确认 plist 指向更新后的虚拟环境。不要并行启动前台 Backend。
4. 确认虚拟环境路径、密钥权限和日志目录仍有效，重新加载 LaunchDaemon。检查状态、日志及原有积压的补收，完成双向通信和回执测试后恢复写入。

## 主机重启与故障定位

Compose 设置 `restart: unless-stopped`。容器恢复依赖运行环境就绪，手动停止的容器可能需要单独启动。若容器运行环境由用户级 LaunchAgent 启动，重启后可能需要先登录 macOS。无人登录的完整冷启动尚未验证。

在运行目录核查容器和项目卷。

```bash
cd infrastructure
docker compose -p milimili-prod ps
docker volume ls --filter label=com.docker.compose.project=milimili-prod
docker compose -p milimili-prod exec -T postgres pg_isready -U milimili -d milimili
```

若 Backend 先于数据库启动，密钥校验可能失败。确认数据库就绪后检查 launchd 是否已重新拉起进程。HTTP 正常但消息滞留时检查 NATS、原卷和 Backend 恢复告警。重启验证应包含停机前测试消息的补收与去重。

## 可选公网入口

可使用 Cloudflare Tunnel 将专用 HTTPS 主机名转发到本机 `http://127.0.0.1:8080`，也可使用其他支持 WSS 的反向代理。遵循[网络入口要求](server-deployment.md#5-配置网络入口)，确认代理传递原始协议、Origin 和 WebSocket 升级请求。仅发布 Backend 入口，不发布数据库或 NATS。分别验证公网登录和实时收发。
