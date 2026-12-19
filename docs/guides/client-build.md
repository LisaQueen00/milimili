# 客户端构建与安装

当前正式支持并持续维护 [Windows](#windows) 和 [macOS](#macos)。构建无需启动 Backend，登录和收发测试需要[兼容的 Server](deployment.md)。

## 通用准备

从仓库根目录进入 `frontend/`，以下命令均在该目录执行。使用兼容锁文件的 pnpm 和 Node.js。可选用 Node.js 26 和 pnpm 12。项目未固定这两个工具的精确版本。

```bash
cd frontend
pnpm install --frozen-lockfile
```

原生客户端还需要 Rust 1.92 或更高版本和 Cargo。`pnpm tauri` 调用项目依赖中的 Tauri 2 CLI。[Tauri 配置](../../frontend/src-tauri/tauri.conf.json)在开发时启动 Vite，构建时自动执行 `pnpm build` 并读取 `dist/`。

| 目标 | 方式 | 产物或行为 |
| --- | --- | --- |
| 开发运行 | 桌面端 `pnpm tauri dev`，仅调试页面时用 `pnpm dev` | 使用本地 Vite，固定端口 5173，二者不要同时启动 |
| Tauri 前端资源 | `pnpm build` | TypeScript 检查和 Vite 静态产物 |
| 原生 Debug 构建 | 下方带 `--debug` 的命令 | 本地调试、真机安装或独立可执行文件 |
| 原生 Release 构建 | 桌面端使用下方命令去掉 `--debug` | Tauri 的优化构建路径，本文未验证正式发行产物 |
| 打包与分发 | macOS 示例生成 `.app`，Windows 示例跳过安装包 | 正式签名、公证、安装器和应用商店发布不在本文验证范围内 |

## 选择服务端和协议

在构建或启动开发客户端前匹配目标实例。两种模式均需客户端签名。浏览器只用于界面与自动化夹具，无法调用系统签名命令。无需把 `dist/` 部署到服务器。

| 服务端配置 | 前端构建环境 | 握手 |
| --- | --- | --- |
| `RESOURCE_ROOT` 指向已准备的目录 | `VITE_RESOURCES=1` | Protocol 4，启用文件、头像和媒体 |
| `RESOURCE_ROOT` 留空 | 不设置 `VITE_RESOURCES` 或设为 `0` | Protocol 3 |

以下命令以完整功能为例。连接 Protocol 3 实例时将命令中的资源开关改为 `0`。切换模式需要重新构建。可在同一终端设 `VITE_API_BASE_URL` 指定默认服务端地址，客户端变量会被打包，不能存放凭据。登录页保存的地址优先。调试时设置好变量后运行 `pnpm tauri dev`。

## macOS

在 Mac 上安装 Xcode Command Line Tools 和 Rust 工具链。生成并打开 Debug 应用。

```bash
export VITE_RESOURCES=1
pnpm tauri build --debug --bundles app
open src-tauri/target/debug/bundle/macos/milimili.app
```

可将生成的 `milimili.app` 复制到本机应用目录。开发构建未提供面向其他用户的发行签名与公证保证。

## Windows

在 Windows 上安装 Rust MSVC 工具链、Microsoft C++ Build Tools 和 Microsoft Edge WebView2 Runtime。使用 PowerShell 构建并运行独立程序。

```powershell
$env:VITE_RESOURCES = '1'
pnpm tauri build --debug --no-bundle
.\src-tauri\target\debug\app.exe
```

将构建出的可执行文件复制到有运行权限的目录，保留 WebView2 Runtime。`app.exe` 来自 [Cargo 包名](../../frontend/src-tauri/Cargo.toml)。`--no-bundle` 不生成安装器。若设置了自定义 Cargo 输出目录或编译目标，以构建日志为准。

## 安装后检查

打开应用后应看到登录页或已恢复的会话。按[客户端使用指南](client-usage.md)连接服务，测试私聊和重启恢复。安装更新时保留应用标识、原安装 UUID 和数据目录。旧浏览器站点的本地历史不会自动迁入原生应用。

| 现象 | 处理 |
| --- | --- |
| 找不到 tauri 或前端模块 | 在 frontend 重新检查锁文件安装及 Node.js、pnpm 版本，使用项目的 pnpm tauri |
| 开发启动时报 5173 被占用 | 停止单独运行的 Vite，再启动 pnpm tauri dev |
| 链接失败或窗口无法显示 | macOS 核对 Xcode 命令行工具，Windows 核对 MSVC、C++ Build Tools 和 WebView2 |
| 握手版本不匹配 | 比对服务端 RESOURCE_ROOT 与编译时 VITE_RESOURCES，重建匹配的客户端。客户端不会自动降级 |
| WebView 报压缩格式不兼容 | 更新系统 WebView。接收端必须支持严格 gzip 解压，发送端缺少压缩能力时仍可发送 Envelope 2 |

Envelope 1 的兼容范围限于已有加密文本和原信封重试。服务端缺少版本声明时客户端会停止连接。详见[消息兼容性](../reference/messaging-protocol.md#upgrade)。
