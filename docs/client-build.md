# milimili 客户端构建指南

milimili 使用 React、TypeScript 和 Tauri 2 构建跨平台客户端。客户端与 Server 独立部署，用户可以自行选择服务器。

## 1. 通用准备

- Git
- Node.js
- pnpm
- 已运行的 milimili Server

获取项目源码后，进入前端目录并安装依赖：

```bash
cd frontend
pnpm install --frozen-lockfile
```

远程 Server 地址应使用 HTTPS。本机开发环境允许通过 localhost 或 127.0.0.1 使用 HTTP。

## 2. Web 客户端

启动前端开发服务器：

```bash
pnpm dev
```

需要跨域访问独立 Server 时，可以使用 Bearer 鉴权模式：

```bash
VITE_AUTH_MODE=bearer pnpm dev
```

在 PowerShell 中：

```powershell
$env:VITE_AUTH_MODE = "bearer"
pnpm dev
```

Web 客户端仍受浏览器跨域策略限制，Server 需配置相应的允许来源。

## 3. macOS 客户端

### 环境依赖

- Xcode Command Line Tools
- Rust 和 Cargo

构建应用：

```bash
pnpm tauri build --debug --bundles app
```

启动应用：

```bash
open src-tauri/target/debug/bundle/macos/milimili.app
```

## 4. Windows 客户端

### 环境依赖

- Rust MSVC 工具链
- Microsoft C++ Build Tools
- Microsoft Edge WebView2 Runtime

构建独立程序：

```powershell
pnpm tauri build --debug --no-bundle
```

启动程序：

```powershell
.\src-tauri\target\debug\app.exe
```

实际输出路径以构建日志为准。

## 5. iOS 客户端

### 环境依赖

- macOS
- 完整 Xcode 和 iOS SDK
- Rust iOS 编译目标
- CocoaPods
- XcodeGen
- Apple 开发者签名账号

安装 Rust 真机编译目标：

```bash
rustup target add aarch64-apple-ios
```

在 Xcode 中登录 Apple Account，连接 iPhone，并在设备上开启开发者模式。

通过本地环境变量指定开发团队：

```bash
export APPLE_DEVELOPMENT_TEAM="YOUR_TEAM_ID"
```

构建并打开 Xcode：

```bash
pnpm tauri ios build --debug --open
```

在 Xcode 中选中对应的 iPhone，完成自动签名配置并运行应用。

使用免费 Personal Team 时，开发签名的有效期有限，需要定期重新签名安装。

个人签名配置、证书及私钥不得提交至项目仓库。

## 6. 客户端连接

启动客户端后，在登录界面配置 Server 地址并登录。

原生客户端采用 Bearer Session 鉴权，并使用操作系统提供的安全凭证存储机制。

聊天记录存储在客户端本地。

## 7. 当前能力边界

- 移动端进入后台后，实时连接可能因系统挂起而中断。
- M6.4 使用两级持久化信箱。待投递期限为服务端首次接受后 30 天，长期未活跃的设备在 90 天停用。
- 正常断线或挂起不退出设备。主动退出最后一个有效会话会取消本代次积压。新设备不下载已完成分发的历史。
- 旧 Session 升级后重新登录。保留原浏览器配置和本地存储，旧版不确定记录需用户确认后才能重发。
- Web 和 Tauri WebView 都要求安全上下文及 Web Crypto。登录后获取共享密钥到内存，失败时检查 HTTPS、系统时间和 Server 配置后重试。
- 客户端使用 UUIDv7 格式的 client_message_id。请校准设备时间，首次请求超过 30 天或超前 5 分钟将被拒绝。
- 等待容量时保留原始加密信封。已接受表示用户信箱交接完成，已送达表示收件用户至少一台设备可靠保存。
- 本地屏蔽只取消本设备副本，不产生送达回执。
- 原生系统通知基于客户端实际接收到的消息，不包含 APNs 等远程推送机制。
- 本文描述的是开发测试构建流程，暂不涵盖应用商店发布、正式发行签名及安装包分发流程。
## 8. 跨端验收

1. 使用隔离 HTTPS/WSS Server，在 Windows 和 iPhone 真机各登录测试账户。验证首次登录、关闭重开及凭证恢复。
2. 互发含中文和 emoji 的私聊及群聊。确认气泡、搜索、预览、未读和通知均正确。
3. 让一端断网或挂起，另一端发送多条消息。恢复后检查顺序、无重复显示及送达标志。
4. 同账户再登录另一设备，检查发送者同步、单设备退出、撤销和切换 Server 后的数据隔离。
5. 检查清除历史不会触发云端恢复。保留主题与通知偏好，禁止将密钥、Token 或聊天正文复制到调试报告。
