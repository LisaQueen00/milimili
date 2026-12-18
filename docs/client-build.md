# 客户端构建与安装

选择 [Web](#web)、[macOS](#macos)、[Windows](#windows) 或 [iOS](#ios)。构建无需启动 Backend，登录和收发测试需要[兼容的 Server](server-deployment.md)。

## 通用准备

从仓库根目录进入 `frontend/`，以下命令均在该目录执行。使用兼容锁文件的 pnpm 和 Node.js。可选用 Node.js 26 和 pnpm 12。项目未固定这两个工具的精确版本。

```bash
cd frontend
pnpm install --frozen-lockfile
```

原生客户端还需要 Rust 1.92 或更高版本和 Cargo。`pnpm tauri` 调用项目依赖中的 Tauri 2 CLI。[Tauri 配置](../frontend/src-tauri/tauri.conf.json)在开发时启动 Vite，构建时自动执行 `pnpm build` 并读取 `dist/`。

| 目标 | 方式 | 产物或行为 |
| --- | --- | --- |
| 开发运行 | `pnpm dev` 或桌面端 `pnpm tauri dev` | 使用本地 Vite，固定端口 5173，二者不要同时启动 |
| Web 生产构建 | `pnpm build` | TypeScript 检查和 Vite 静态产物 |
| 原生 Debug 构建 | 下方带 `--debug` 的命令 | 本地调试、真机安装或独立可执行文件 |
| 原生 Release 构建 | 桌面端使用下方命令去掉 `--debug` | Tauri 的优化构建路径，本文未验证正式发行产物 |
| 打包与分发 | macOS 示例生成 `.app`，Windows 示例跳过安装包 | 正式签名、公证、安装器和应用商店发布不在本文验证范围内 |

## Web

本机开发使用 `http://localhost:8000` 作为默认 Server。运行后打开 `http://localhost:5173`。

```bash
pnpm dev
```

默认使用 Cookie。需要使用 Bearer 时，可在启动前设置环境变量。浏览器中的 Bearer Token 仅保存在内存，刷新页面后需重新登录。两种模式都受浏览器跨域策略限制。

```bash
VITE_AUTH_MODE=bearer pnpm dev
```

PowerShell 等效命令如下。

```powershell
$env:VITE_AUTH_MODE = "bearer"
pnpm dev
```

构建并本地预览静态文件时，在新终端进入 `frontend/` 后执行以下命令。

```bash
pnpm build
pnpm preview
```

使用终端显示的预览地址。要测试登录，将该来源加入测试 Server 的 `ALLOWED_ORIGINS`。正式 Web 部署将 `dist/` 内容发布到 HTTPS 站点，另行配置 API 入口。`VITE_API_BASE_URL` 可在启动或构建前设置默认地址。`VITE_*` 值对客户端可见，禁止放入凭证。

## macOS

在 Mac 上安装 Xcode Command Line Tools 和 Rust 工具链。生成并打开 Debug 应用。

```bash
pnpm tauri build --debug --bundles app
open src-tauri/target/debug/bundle/macos/milimili.app
```

可将生成的 `milimili.app` 复制到本机应用目录。开发构建未提供面向其他用户的发行签名与公证保证。

## Windows

在 Windows 上安装 Rust MSVC 工具链、Microsoft C++ Build Tools 和 Microsoft Edge WebView2 Runtime。使用 PowerShell 构建并运行独立程序。

```powershell
pnpm tauri build --debug --no-bundle
.\src-tauri\target\debug\app.exe
```

`app.exe` 来自 [Cargo 包名](../frontend/src-tauri/Cargo.toml)。`--no-bundle` 不生成安装器。若设置了自定义 Cargo 输出目录或编译目标，以构建日志为准。

## iOS

在 Mac 上准备完整 Xcode、iOS SDK、CocoaPods、XcodeGen 和 Apple 开发签名账号。在 Xcode 中登录开发账号，连接并信任 iPhone，开启设备的开发者模式。

```bash
rustup target add aarch64-apple-ios
pnpm tauri ios build --debug --open
```

1. 在 Xcode 中选中应用 Target，在 Signing & Capabilities 选择本地 Team 并启用自动签名。若命令行构建需要先选择团队，可在本机 Shell 设置 `APPLE_DEVELOPMENT_TEAM` 后重试。
2. 选择已连接的 iPhone，执行 Run，确认应用安装并打开。Personal Team 签名可能需要定期续签。
3. 在手机上填写设备可访问且证书受信任的 HTTPS 地址。手机上的 `localhost` 指向手机自身。

个人签名设置、证书和私钥不应提交到仓库。iOS 挂起时实时连接可能中断，重新连接后可补收有效积压。目前没有 APNs 后台推送。

## 连接与升级

Web、macOS、Windows 和 iOS 应从与 Server 配套的版本构建。升级时发布完整的 Web `dist/`（含按需加载的渲染模块），重新构建并安装各原生客户端。更新 Web 站点不会替换已安装应用内的前端资源。

**通信与历史。** M6.5 实时连接要求 Socket Protocol 2。旧客户端无法连接新版信箱，新客户端也不提供旧握手降级。Envelope 1 兼容范围限于旧加密文本和原信封重试。保留原浏览器站点数据和原生应用数据，关闭旧标签页后再启动新版，避免阻塞 IndexedDB 升级。

- **地址。** 在登录页填写 Server 根地址，例如 `https://im.example.com`。不接受用户名、密码、子路径、查询参数或片段。已保存的地址优先于构建默认值。仅 `localhost` 和 `127.0.0.1` 支持 HTTP，且需开启[本机开发配置](server-deployment.md#本机开发)。
- **凭证。** 原生客户端使用 Bearer Session，按 Server 通过 Apple Keychain 或 Windows 凭据管理器保存 Token。客户端在安全上下文中获取部署共享密钥并导入 Web Crypto，聊天密钥仅驻留内存。
- **本地迁移。** 首次打开数据库时自动升级至 Dexie v3。保留原设备身份，补收条件见[消息协议](message-protocol.md#upgrade)。从旧明文版本升级后需重新登录，旧版未确认发送记录保留，不自动重发。
- **设备时间。** UUIDv7 首次请求须在生成后 30 天内且不能超前超过 5 分钟。
- **本地数据。** 历史按 Server 和账号保存在本地。隐藏会话保留记录，清除记录不会触发云端恢复。主动退出最后一个有效 Session 会停用当前设备代次，测试离线补收时应断网而非退出。

## 安装后检查

构建成功只说明生成了对应产物。逐平台连接目标 Server，检查实际 WebView 中的解密、离线补收、结构化消息显示、表单提交与反馈。iOS 还需在签名安装后的实体设备上验证网络入口、键盘和触控。

1. 使用两个测试账号互发含中文和 emoji 的私聊、群聊，核对预览、搜索、未读和送达回执。
2. 断网或挂起一端，另一端发送多条消息。恢复后检查排序和重复显示。屏蔽时确认该设备不产生送达回执。
3. 同账号登录另一设备，验证发送者同步、应用重启后的凭证恢复、撤销与切换 Server 后的数据隔离。故障记录中不要包含聊天正文、密钥或 Token。
4. 在隔离实例用兼容生产端发送[示例卡片](component-catalog.md#surface)和测试表单，切换主题、会话并重启。核对快照和未提交输入。断网后由生产端发送连续更新，重连应恢复最新状态，未读不重复增加。
5. 群聊中提交表单，确认仅发起账号收到私人结果，其他成员能继续应用下一公共更新。检查弹窗键盘操作、焦点恢复、窄屏滚动和公式、图表展示。关闭交互后应保留最后状态。

验收按平台记录，区分构建、启动和实际操作。

| 平台及系统版本 | 客户端版本与 WebView | 已构建 | 已启动 | 已操作场景 | 预期与实际差异 |
| --- | --- | --- | --- | --- | --- |
| Web | | | | | |
| macOS | | | | | |
| Windows | | | | | |
| iOS | | | | | |
