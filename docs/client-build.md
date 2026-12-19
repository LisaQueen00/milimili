# 客户端构建与安装

当前正式支持并持续维护 [Windows](#windows) 和 [macOS](#macos)。构建无需启动 Backend，登录和收发测试需要[兼容的 Server](server-deployment.md)。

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
| Tauri 前端资源 | `pnpm build` | TypeScript 检查和 Vite 静态产物 |
| 原生 Debug 构建 | 下方带 `--debug` 的命令 | 本地调试、真机安装或独立可执行文件 |
| 原生 Release 构建 | 桌面端使用下方命令去掉 `--debug` | Tauri 的优化构建路径，本文未验证正式发行产物 |
| 打包与分发 | macOS 示例生成 `.app`，Windows 示例跳过安装包 | 正式签名、公证、安装器和应用商店发布不在本文验证范围内 |

## 浏览器调试

浏览器仅用于 UI 和自动化夹具。完整认证需运行原生桌面客户端，普通浏览器没有系统签名命令。

`VITE_API_BASE_URL` 可指定默认 Server，不要在客户端环境变量中存放凭据。原生应用使用 Tauri HTTP 和 Rust Socket.IO。构建产生的 `dist/` 随应用打包，无需单独发布站点。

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

iOS 暂停主动维护，保留现有工程、平台适配和构建能力。以下步骤供按需构建时参考。当前里程碑不要求 iOS 构建或实机验收。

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

Windows 和 macOS 客户端应从与 Server 配套的版本构建，升级时重新安装相应应用。按需构建 iOS 时也应核对协议兼容性。

**通信与历史。** 默认构建使用 Socket Protocol 3，资源构建仅使用 Socket Protocol 4。WebView 必须支持严格 gzip 解压，缺少压缩能力时仍可发送 Envelope 2。旧服务器缺少版本声明时客户端停止连接并提示升级。旧客户端无法连接新版信箱，新客户端也不提供旧握手降级。Envelope 1 兼容范围限于旧加密文本和原信封重试。保留原生应用数据。旧浏览器历史保留在原站点的本地存储中，不会自动迁入应用。

- **地址。** 在登录页填写 Server 根地址，例如 `https://im.example.com`。不接受用户名、密码、子路径、查询参数或片段。已保存的地址优先于构建默认值。仅 `localhost` 和 `127.0.0.1` 支持 HTTP，且需开启[本机开发配置](server-deployment.md#本机开发)。
- **凭证。** 原生客户端按[客户端认证](client-auth.md)逐请求签名，按 Server 通过 Apple Keychain 或 Windows 凭据管理器保存 Token。客户端在安全上下文中获取部署共享密钥并导入 Web Crypto，聊天密钥仅驻留内存。
- **本地迁移。** 首次打开数据库时自动升级至 Dexie v4。保留原设备身份，补收条件见[消息协议](message-protocol.md#upgrade)。从旧明文版本升级后需重新登录，旧版未确认发送记录保留，不自动重发。
- **设备时间。** UUIDv7 首次请求须在生成后 30 天内且不能超前超过 5 分钟。
- **本地数据。** 历史按 Server 和账号保存在本地。隐藏会话保留记录，清除记录不会触发云端恢复。主动退出最后一个有效 Session 会停用当前设备代次，测试离线补收时应断网而非退出。

## 文件资源开发验收

在[启用资源](server-deployment.md#文件资源)的独立开发实例上使用两个普通测试账号。客户端默认构建为 Protocol 3。仅在配套实例使用下列命令，从 frontend 目录启动 Protocol 4。每个构建只发送一个握手版本。

macOS 终端：

```sh
VITE_RESOURCES=1 pnpm tauri dev
```

Windows PowerShell：

```powershell
$env:VITE_RESOURCES = '1'
pnpm tauri dev
```

在双方设备上打开同一测试会话。用附件按钮、拖放或粘贴截图添加合成附件，检查草稿缩略图、自动下载、组合消息、图片预览及音视频拖动播放。平台解码能力以 WKWebView 和 WebView2 为准，无法播放时可另存为。

在「设置 → 数据与存储 → 附件存储位置」选择可写目录，例如 Windows 的 D 盘。客户端在所选位置建立 milimili-attachments/resources，迁移此安装中所有账号的文件对象及传输暂存文件。消息数据库、登录凭据和 WebView 数据仍在原处。迁移时保持磁盘连接，等待完成后再退出。检查重启、恢复默认位置、原消息、草稿和未完成任务。

如果磁盘不可用，请重新连接原磁盘后重新检查。若迁移中断，先检查界面显示的当前位置，使用「清理迁移遗留文件」处理未完成的清理，再重试。不要手动更名或改动受管目录。附件以明文保存，请选择只有自己能访问的位置。

仓库根目录可执行 `bash backend/scripts/integration.sh resource-client`。该测试在独立实例使用 Chromium、测试 IPC 桥及 Rust 文件引擎，不涵盖系统凭据、窗口拖放与原生 WebView 实机验收。

## 安装后检查

构建成功只说明生成了对应产物。在 Windows 和 macOS 上分别连接目标 Server，检查实际 WebView 中的解密、离线补收、结构化消息显示、表单提交与反馈。如需验证 iOS，请在签名安装后的实体设备上检查网络入口、键盘和触控。

1. 使用两个测试账号互发含中文和 emoji 的私聊、群聊，核对预览、搜索、未读和送达回执。
2. 断网或挂起一端，另一端发送多条消息。恢复后检查排序和重复显示。屏蔽时确认该设备不产生送达回执。
3. 同账号登录另一设备，验证发送者同步、应用重启后的凭证恢复、撤销与切换 Server 后的数据隔离。故障记录中不要包含聊天正文、密钥或 Token。
4. 在隔离实例用兼容生产端发送[示例卡片](component-catalog.md#surface)和测试表单，切换主题、会话并重启。核对快照和未提交输入。断网后由生产端发送连续更新，重连应恢复最新状态，未读不重复增加。
5. 群聊中提交表单，确认仅发起账号收到私人结果，其他成员能继续应用下一公共更新。检查弹窗键盘操作、焦点恢复、窄屏滚动和公式、图表展示。关闭交互后应保留最后状态。

验收按平台记录，区分构建、启动和实际操作。

| 平台及系统版本 | 客户端版本与 WebView | 已构建 | 已启动 | 已操作场景 | 预期与实际差异 |
| --- | --- | --- | --- | --- | --- |
| macOS | | | | | |
| Windows | | | | | |
| iOS（可选） | | | | | |

## 头像及空间管理

启用资源的桌面构建在「设置 → 我的名片」支持更换和删除头像。选择不超过 5 MiB、宽高各不超过 4096 像素的 PNG、JPEG 或 WebP。客户端居中裁切为 192 像素正方形。

「数据与存储」按账号和会话统计。分类按文件名或 MIME 归类，按本地引用累计。附件总量按索引摘要去重，不含暂存密文、文件系统分配及 WebView 开销。清理选定类型保留消息描述，并在后续成功核对时回收不再受其他引用、草稿或任务保护的对象。清空历史会同时移除消息。远端过期后可能无法恢复。聊天数据为 JSON 字节估算，WebView 估算可能包含其他账号。

## 认证升级

保留原应用标识、安装 UUID、应用数据及系统安全存储。macOS 和 Windows 安装新构建后用原账号登录一次。允许访问系统凭据存储。重启后应直接恢复会话，断线重连会使用新挑战。密钥丢失时重新登录。不要删除本地数据库或资源目录。管理员工具也需要与服务端同步升级。
