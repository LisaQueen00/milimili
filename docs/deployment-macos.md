# milimili Server macOS 常驻部署指南

## 1. 前置条件

已经按照 [Server 源码部署指南](server-deployment.md)
完成依赖安装、数据库初始化及本地启动验证。

本文使用 macOS 原生 launchd 管理 milimili Server，
使其能够脱离终端独立运行，并支持自动启动和异常恢复。

## 2. 创建日志目录

进入正式部署目录：

```bash
mkdir -p logs
```

日志目录应允许运行 Server 的用户写入。

## 3. 创建 LaunchDaemon

创建系统服务配置文件：

```bash
sudo vim /Library/LaunchDaemons/local.milimili.server.plist
```

写入以下内容：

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

必须手动替换以下配置：

- YOUR_USERNAME：实际运行 Server 的 macOS 用户。
- YOUR_DEPLOYMENT_DIR：正式部署目录的绝对路径。
- GroupName：运行用户所属的实际用户组。
- 8080：根据实际需要选择 Server 监听端口。

可以使用以下命令确认相关信息：

```bash
whoami
id -gn
pwd
```

不要使用 root 用户运行 milimili Server。

## 4. 注册并启动服务

如果此前通过终端手动启动了 Server，
先停止该前台进程，避免端口冲突。

设置配置文件权限：

```bash
sudo chown root:wheel \
    /Library/LaunchDaemons/local.milimili.server.plist

sudo chmod 644 \
    /Library/LaunchDaemons/local.milimili.server.plist

sudo plutil -lint \
    /Library/LaunchDaemons/local.milimili.server.plist
```

确认配置检查返回 OK 后，注册服务：

```bash
sudo launchctl bootstrap system \
    /Library/LaunchDaemons/local.milimili.server.plist
```

## 5. 验证服务

```bash
sudo launchctl list | grep local.milimili.server

curl http://127.0.0.1:8080/
```

预期返回：

```json
{"message":"Hello from milimili!"}
```

## 6. 日常服务管理

### 查看服务详情

```bash
sudo launchctl print system/local.milimili.server
```

### 重启服务

```bash
sudo launchctl kickstart -k system/local.milimili.server
```

### 停止并卸载服务

```bash
sudo launchctl bootout system/local.milimili.server
```

### 重新加载服务

```bash
sudo launchctl bootstrap system \
    /Library/LaunchDaemons/local.milimili.server.plist
```

### 查看日志

在正式部署目录执行：

```bash
tail -n 100 logs/server.log
tail -n 100 logs/server-error.log
```

持续查看错误日志：

```bash
tail -f logs/server-error.log
```

## 7. 数据库与信箱自动恢复

项目提供的 PostgreSQL 和 NATS Compose 配置使用：

```yaml
restart: unless-stopped
```

数据库容器的自动恢复依赖容器运行环境正常启动。

在已验证的 macOS + Kiri 环境中：

- milimili Server 通过 LaunchDaemon 自动启动。
- Kiri 通过用户级 LaunchAgent 自动启动。
- PostgreSQL 和 NATS 随容器运行环境恢复。

如果 Kiri 依赖用户登录，则系统重启后需要先登录 macOS，
才能恢复完整的数据库及 IM 业务能力。

当前版本未验证无需用户登录的无人值守冷启动。

## 8. 重启验收

重启设备并完成必要的用户登录后，检查：

- milimili Server 是否自动启动。
- 容器运行环境是否正常。
- PostgreSQL 和 NATS 是否自动恢复，原有两个卷是否仍在使用。
- HTTP API 是否正常。
- 用户登录及 Socket.IO 连接是否正常。

仅访问根路由不足以证明数据库及业务功能已恢复。

## 9. 注意事项

- 正式运行目录应独立于开发目录。
- 使用已安装的 Python 虚拟环境直接启动 Server。
- 当前版本使用单 Worker。
- 更新代码或配置后，根据需要重启服务。
- 当前日志配置尚未包含自动日志轮转，应定期检查日志大小。
- Server 重启后需重连，验证停机前积压的测试消息能继续送达且不重复显示。
- LaunchDaemon 运行用户必须有权限访问 CHAT_KEY_FILE 及其父目录。不要在 plist 中写入密钥或 Token。
- 启动前按 [Server 部署指南](server-deployment.md) 完成迁移及密钥备份。数据库不可用时启动校验可能失败，检查恢复日志及单 Worker 进程状态。