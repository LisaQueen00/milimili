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
- 当前版本尚不保证离线期间的消息可靠投递。
- 原生系统通知基于客户端实际接收到的消息，不包含 APNs 等远程推送机制。
- 本文描述的是开发测试构建流程，暂不涵盖应用商店发布、正式发行签名及安装包分发流程。