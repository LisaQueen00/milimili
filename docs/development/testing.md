# 测试指南

## 隔离要求

使用[独立开发环境](setup.md)、合成文件与测试账号。先确认当前终端没有遗留的生产变量，检查数据库、信箱、密钥和资源目录指向。不要在长期运行的实例上执行需要建表、迁移或清理数据的测试。日志和截图中不要包含聊天正文、密码、Token 或私钥。

## 自动化检查

### 后端集成

从仓库根目录执行，需 Bash、uv、Python 3、Docker Compose、uuidgen、openssl、realpath 等脚本工具和可用的回环端口。

```bash
bash backend/scripts/integration.sh client-auth
```

[集成脚本](../../backend/scripts/integration.sh)创建随机 Compose 项目、临时 PostgreSQL 和 NATS 卷，检查旧数据迁移，初始化角色与临时密钥，再运行[客户端认证测试](../../backend/tests/test_client_auth.py)。覆盖密码登录、密钥更换、HTTP 和 Socket.IO 证明、重放、设备与账户撤销、消息重试及资源上传。正常退出时清理测试项目。异常中断后只核对脚本打印的项目名，不要清理其他实例。

在已安装开发依赖的 `backend/` 中，可单独检查管理员工具的地址限制：

```bash
.venv/bin/python -B -m unittest tests.test_create_member_url
```

### 运行中开发实例的认证检查

[外部客户端脚本](../../backend/tests/verify_client_auth.py)固定访问 `127.0.0.1:8000`。先确认该端口属于测试 Backend。在 `backend/` 下运行：

```bash
.venv/bin/python tests/verify_client_auth.py --anonymous-only
.venv/bin/python tests/verify_client_auth.py --protocol 4
```

第一条只检查匿名请求。第二条需要交互输入开发超级管理员凭据，会实际创建临时用户并在结束时逻辑注销，留下正常注销记录。Protocol 3 实例将参数改成 `--protocol 3`。中断后检查临时账户是否仍有效。

### 桌面端与组件

在 `frontend/` 下按改动范围选择命令。浏览器测试需要 Playwright 可用的 Chromium，可通过脚本读取的 `M64_CHROME` 指定可执行文件。脚本使用本机 Vite 和模拟 IPC，不能证明系统对话框或真实客户端认证可用。

```bash
pnpm exec eslint src
pnpm build
cargo check --locked --manifest-path src-tauri/Cargo.toml
cargo test --offline --locked --manifest-path src-tauri/Cargo.toml client_proof_vector
node tests/attachments.mjs
node tests/media.mjs
node tests/profile-storage.mjs
```

首次离线运行 Cargo 测试前需已缓存依赖。三个浏览器入口分别使用端口 17382、17385 和 17386，检查组合附件、媒体预览与播放器、头像缓存及 A2UI 快照和共享资源保护。旧测试工具若仍使用纯 Bearer 登录或握手，不适合作为当前签名链路的通过依据。

## 原生客户端人工检查

### 双账号通信

沿用[快速开始](../getting-started.md)中的管理员和运行中的开发 Backend。在第二个终端从仓库根目录运行：

```bash
cd backend
curl -fsS http://127.0.0.1:8000/
MILIMILI_BASE_URL=http://127.0.0.1:8000 uv run --locked --group dev python -m scripts.create_member
```

按提示输入开发管理员凭据，为普通成员设置用户名、显示名与独立密码。出现 `MEMBER CREATED` 后，任选一种方式隔离两个登录环境。

- **同一台 Mac** 可把调试构建的 `milimili.app` 复制到两个系统用户都能读取和执行的位置，例如 `/Users/Shared/`。保留第一位用户和服务进程，快速切换到第二位系统用户。两边分别使用各自的钥匙串和应用数据，连接相同的回环地址。
- **两台设备** 使用共同可达且证书受信任的 HTTPS/WSS 入口。另一台设备的回环地址指向它自身。不要在同一系统用户中把两个共享凭据的窗口当作独立客户端。

分别登录管理员与新成员，在「联系人」进入私聊，发送文字并回复。核对双方会话列表、正文和回执。

### 多设备与离线补收

保留两个测试账号，另在独立设备登录同一账号。保持登录并断开其中一台设备的网络，其他设备继续发送。恢复网络后检查顺序、去重、发送者同步及回执。另测撤销，确认被撤销端断开连接，重新登记后不会恢复旧授权。

1. 使用两个测试账号互发含中文和 emoji 的私聊、群聊，核对预览、搜索、未读和送达回执。
2. 断网或挂起一端，另一端发送多条消息。恢复后检查排序和重复显示。屏蔽时确认该设备不产生送达回执。
3. 同账号登录另一设备，验证发送者同步、应用重启后的凭证恢复、撤销与切换 Server 后的数据隔离。故障记录中不要包含聊天正文、密钥或 Token。
4. 在隔离实例用兼容生产端发送[示例卡片](../reference/a2ui.md#surface)和测试表单，切换主题、会话并重启。核对快照和未提交输入。断网后由生产端发送连续更新，重连应恢复最新状态，未读不重复增加。
5. 群聊中提交表单，确认仅发起账号收到私人结果，其他成员能继续应用下一公共更新。检查弹窗键盘操作、焦点恢复、窄屏滚动和公式、图表展示。关闭交互后应保留最后状态。

在 macOS、Windows 分别记录系统和 WebView 版本、构建、启动及实际操作结果。启用资源时增加原生选择、拖放、剪贴板图片、另存为、音视频拖动播放和迁移后重启检查。使用隔离目录和可丢弃的附件。
