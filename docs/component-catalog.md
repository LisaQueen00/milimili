# Component Catalog

客户端使用 A2UI 1.0 和 `urn:milimili:catalog:1`。协议包装见[消息协议](message-protocol.md)。[注册入口](../frontend/src/lib/a2ui/catalog.ts)导出的 `catalog.toJson()` 提供机器可读描述。生产方还应遵守下列输入限制。

## Surface

以下对象是加密正文内的 `ui`。同一消息内 Surface ID 独立，多个消息可以复用相同 ID。

```json
{
  "version": "1.0",
  "messages": [
    {
      "version": "1.0",
      "createSurface": {
        "surfaceId": "panel",
        "catalogId": "urn:milimili:catalog:1"
      }
    },
    {
      "version": "1.0",
      "updateDataModel": {
        "surfaceId": "panel",
        "path": "/",
        "value": { "progress": "等待处理" }
      }
    },
    {
      "version": "1.0",
      "updateComponents": {
        "surfaceId": "panel",
        "components": [
          { "id": "root", "component": "Column", "children": ["status", "confirm"] },
          { "id": "status", "component": "Text", "text": { "@path": "/progress" } },
          {
            "id": "confirm", "component": "Button", "child": "label",
            "action": { "event": { "name": "confirm", "context": { "ready": true } } }
          },
          { "id": "label", "component": "Text", "text": "确认" }
        ]
      }
    }
  ]
}
```

后续 `delta` 可单独发送 `updateDataModel` 改变 `/progress`，或使用 `updateComponents` 替换指定组件。`deleteSurface` 删除指定界面。完整替换必须带全部需保留的 Surface 和数据。组件树从 `root` 出发，禁止环、重复引用和缺失子节点。

## Operations

上例随 `message.create` 发送，正文类型为 `a2ui`，另提供可独立阅读的 `content` 摘要。以下示例只展示业务字段。路由字段、密文正文和重试规则见[消息协议](message-protocol.md#envelope)。

1. 创建时公共版本为 0。接收者点击确认，客户端用当前公共版本发送 `message.action`，目标为原消息的服务端 ID。解密后的 `action` 如下。

```json
{ "surface": "panel", "component": "confirm", "name": "confirm", "values": { "ready": true } }
```

2. 原生产账号用 `message.feedback` 回复。将 `target_message_id` 指向原消息，`source_action_id` 指向该动作的服务端 ID。每个动作从版本 1 独立递增。服务端按原动作身份和投递资格确定接收范围。以下为 `feedback` 字段。

```json
{ "status": "accepted", "text": "已确认" }
```

3. 原生产账号向原有合资格设备发送 `message.update`，公共版本仍从 0 增至 1。选择 `mode: "delta"`，以下为新的 `ui` 字段。未收到私人反馈的成员也能连续应用此更新。

```json
{
  "version": "1.0",
  "messages": [
    {
      "version": "1.0",
      "updateDataModel": { "surfaceId": "panel", "path": "/progress", "value": "处理完成" }
    }
  ]
}
```

公共版本由生产方连续提交。客户端暂存乱序操作，遇到缺口时暂停交互。恢复时使用下一公共版本和 `mode: "snapshot"`，重新提供创建示例中的全部指令及最新数据。客户端可用较新的完整快照跨过缺失的增量。服务端不维护长期界面快照。

所有操作共用创建时起算的 30 天期限。生产方可在最后一次公共更新的路由中设置 `closed: true`。关闭或到期后停止交互，本机保留历史和最后有效快照。

## Components

| 分类 | 组件 | 输入约束 |
| --- | --- | --- |
| 基础 | Text、Icon | `text` 按纯文本输出。Icon 的 `name` 使用官方枚举名或 `svgPath` 路径对象 |
| 布局 | Row、Column、List | `children` 为子节点 ID 数组，禁止动态子树 |
| 容器 | Card、Tabs、Modal、Divider | Card 指定 `child`。Tabs 的 `tabs` 数组逐项指定 `title` 和 `child`。Modal 的 `trigger` 引用 Text，`content` 引用弹窗内容，禁止嵌套。Divider 用于分隔 |
| 动作 | Button | `child` 引用按钮内容，`action.event` 指定 `name` 和可选的 `context` |
| 输入 | TextField、CheckBox | `label` 为标签，`value` 分别绑定字符串和布尔值，禁止密码输入 |
| 选择 | ChoicePicker | `options` 最多 64 个 `label`、`value` 对，选择值绑定字符串数组。用 `variant` 指定 `mutuallyExclusive` 或 `multipleSelection` |
| 数值与日期 | Slider、DateTimeInput | Slider 绑定数值，`max` 大于 `min`（默认 0），`steps` 最多 256。日期时间使用 `enableDate`、`enableTime`，绑定相应的 ISO 字符串或空字符串 |
| 文本 | Markdown、CodeBlock、Math | `text` 最多 8192 个字符单元，公式最多 1024。Markdown 禁止原始 HTML、远程图片及可点击链接。代码以纯文本显示，KaTeX 使用受限 MathML |
| 表格 | Table | `headers` 最多 12 列，`rows` 最多 100 行，每行等宽，单元格为字符串 |
| 图表 | Chart | `kind` 为 `bar` 或 `line`，等长的 `labels` 与 `values` 最多 128 项 |
| 图示 | Diagram | `nodes` 为最多 32 个标签，`edges` 为最多 64 对从 0 开始的节点索引。使用 ECharts 环形布局 |

每条消息最多 4 个 Surface、128 个组件、4 张图，组件树最多 12 层。单次最多 64 条指令。仅注册受控组件，禁止模板子树、动态函数、脚本、外部资源、任意图表配置和原生命令。表单使用绝对绑定路径，最多 8 段。不得要求用户提交凭证。

[可运行表单](../frontend/tests/catalog.mjs)展示组件组合和动作声明。自动化生产方用于隔离测试，人工验收工具也可连接专用开发账号。普通聊天输入框仍发送文本。

## Bindings and local state

输入控件的 `value` 可写为 `{"@path":"/note"}`，在同一 Surface 的数据模型中初始化相应类型。按钮通过 `context` 显式选择回传字段，例如 `{"note":{"@path":"/note"}}`。动作名限 `submit`、`select`、`confirm`、`cancel`。提交时空白字符串和空数组会阻止 `submit`。动作对象最多 8192 字节。反馈状态限 `pending`、`accepted`、`rejected`，文字去除首尾空白后长度为 1 至 512。

建议跨更新保留 Surface ID、组件 ID、组件类型和绑定路径。客户端按这些标识恢复兼容草稿，模型基值变化时提示冲突并保留本机输入。成功反馈只清理匹配提交的草稿。关闭交互或移除 Surface 时清理相应草稿。

离屏时客户端释放 Runtime 并保留高度占位。同一消息版本重新进入视口时可恢复 Tabs 选择。选中位置仅存于当前消息视图内存，不随动作同步，也不保证跨重启或版本变更恢复。手动切换分区时遵循系统减少动态效果设置。

## 组合与视觉层级

客户端从完整快照的组件结构选择布局。生产方无需指定像素、颜色或宽度。主题和消息字号由阅读者控制。

| 布局 | 适用结构 | 宽度行为 |
| --- | --- | --- |
| Compact | 短文本、操作、小表格等 | 随内容收缩，最多 23rem |
| Standard | 多 Surface、Tabs、文本输入、日期时间、选择器、滑块或三列表格 | 理想宽度 23rem |
| Expanded | Chart、Diagram 或至少四列的表格 | 理想宽度 32rem |

取整条消息中最宽的档位，包括未选中的标签页。可用空间不足时优先给头像和复制操作留出空间。仅更新绑定值不会重新分类，紧凑内容仍可随文本自然换行。表格、代码和公式可在自己的区域内滚动。

- 用 Column 排列区块，Row 放可换行的短项，List 表达同类记录。单个 Surface 的根 Card 与气泡共用外框。嵌套或并列 Card 保留边界，多 Surface 之间有分隔。避免仅为留白重复套 Card。
- Text 使用 `body` 或 `caption`。标题使用 Markdown 的 `##` 和 `###`，正文突出重点用粗体。`weight` 用于布局。Icon 在本地映射到 [Lucide 图标](../frontend/src/lib/a2ui/Icon.tsx)，请为重要操作同时提供文字。
- Button 的 `primary` 用于主操作，`default` 用于次要操作，`borderless` 用于轻量操作。为输入、选择、日期和滑块提供明确标签。用 Tabs 划分独立内容，给 Modal 使用描述目的的文字触发器。
- 表格列名注明单位。图表使用简短分类名，将关键数值和趋势同时写入正文或表格。窄屏会自动减少轴标签，关系图可能省略重叠标签。请用少量节点表达主要关系。

## Extension

在[扩展组件](../frontend/src/lib/a2ui/extensions.tsx)中使用 Zod 定义严格参数并注册 React 实现。下面用一个只显示标签的 Badge 演示扩展方式。该组件仅用于示例，未注册到当前目录。

```tsx
import { createComponentImplementation as implement } from '@a2ui/react'
import { z } from 'zod'

const badge = implement(
  { name: 'Badge', schema: z.object({ label: z.string().min(1).max(32) }).strict() },
  ({ props }) => <span className="rounded-lg bg-surface px-2 text-sm">{props.label}</span>,
)
```

将 `badge` 加入 `extensions`，沿用文件已有的导入。用 `catalog.toJson()` 检查组件名称和参数约束。不要重复注册同名组件。跨字段限制放在 [Runtime](../frontend/src/lib/a2ui/runtime.ts) 中。渲染库按需加载，使用已有主题变量，卸载时释放观察器与实例。新增测试覆盖正常参数、非法输入、降级、主题、窄屏和资源清理。无需修改 A2UI 源码。

## Verification

安装前端锁定依赖后，在仓库根目录执行 `bash backend/scripts/integration.sh a2ui`。浏览器需可通过 `M64_CHROME` 或脚本自动发现。单独验证界面时在 `frontend/` 执行 `M64_CHROME=/path/to/chromium node tests/a2ui.mjs --catalog`。后者使用合成数据和临时浏览器上下文，不连接业务服务器。

## Manual A2UI Producer

使用专用普通测试账号，提前与接收账号建立私聊或群聊。该工具作为一个真实设备登录，会接收并确认该账号的可投递消息。请勿使用个人账号或连接正式环境。

在开发 Mac 的终端中从仓库根目录运行。需要安装前端锁定依赖及 Playwright 可用的 Chromium。若已有兼容的浏览器，可通过 `M64_CHROME` 指定其可执行文件并省略安装步骤。

```bash
cd frontend
pnpm install --frozen-lockfile
pnpm exec playwright-core install chromium --only-shell
node tests/manual-a2ui.mjs
```

工具使用临时浏览器上下文和仅监听回环地址的 Vite 测试页面，默认来源为 `http://127.0.0.1:5174`。请在开发 Backend 的 `ALLOWED_ORIGINS` 中保留 Web 客户端来源并允许该来源。可用 `M64_WEB_PORT` 指定其他空闲端口，同步调整允许的来源。启动后输入开发 Server 根地址、账号和密码，密码不回显。不要使用终端录制或调试跟踪。

1. 输入会话编号。随时用 `C` 切换会话，`M` 切换本次运行在该会话创建的结构化消息。接收设备应先登录，再创建新样本。
2. 用 `08` 依次检查概览、填写和数据三个分区，打开说明弹窗并检查切换分区后的输入。用 `09` 选择单组件。用 `41` 至 `45` 分别发送服务器面板、相册备份、存储周报、采购清单或连续交互卡。只有备份任务初始显示进度。所有管理操作均为模拟。
3. 接收端操作后用 `21` 选择动作，再用 `22` 或 `23` 发送私人反馈。用 `11` 更新进度，`12` 更新组件结构，`13` 替换完整状态，`24` 发送公共状态。最后用 `14` 结束交互。
4. 接收端断网但不退出账号，用 `31` 连续发送 1 至 30 次更新。恢复网络、切换会话、重启客户端并核对最后快照。用 `32` 至 `34` 检查多 Surface、降级和混合历史。
5. 发送结果未确认时用 `R` 复用原信封。用 `00` 正常退出并注销工具会话。工具退出后不保留生产方设备、目标列表或重试上下文。需要继续操作旧卡片时请保持工具运行。

连续交互测量只在隔离环境执行。从仓库根目录运行 `bash backend/scripts/integration.sh producer 100`，可指定 1 至 200 轮。该命令使用新建的临时测试资源，结束后回收。记录大小按 JSON 的 UTF-8 字节数计算，持久化时间覆盖客户端接收事务，往返时间包含浏览器自动化及等待开销。

## 本地附件组件

| 组件 | 行为 |
| --- | --- |
| Image | 图片缩略图及大图预览 |
| Video | 原生视频控件 |
| AudioPlayer | 原生音频控件 |
| FileAttachment | 普通文件卡片 |

四种组件只接受静态 resourceId，值须为所属根消息 attachments 中的 UUID。禁止 URL、系统路径、动态数据绑定和附加属性。例如：

```json
{"id":"root","component":"Image","resourceId":"cdee1846-282c-481b-9f36-24313b46daac"}
```

文件未保存时显示任务状态及可用操作。文件头或平台不支持时回退到文件卡片。增量更新及完整快照只能使用同一根消息的已授权资源，组件移除不提前释放根消息引用。
