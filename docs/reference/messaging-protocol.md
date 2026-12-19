# 消息协议

milimili 使用同一条可靠链路承载文本、富文本、结构化界面和交互。Backend 处理路由和授权，组件和输入值只在客户端解密。加密沿用部署级共享密钥，服务端管理和分发密钥，不提供严格端到端加密。

## Upgrade

启用[文件资源](resource-protocol.md)的实例使用 Socket Protocol 4，新增 Envelope 4 绑定资源引用。以下 Protocol 3 说明适用于未启用资源的实例。两个版本不在同一进程并行接受。

使用[客户端认证](authentication.md)完成密码登录或恢复后，以签名 POST /auth/chat-key 取得 user_id、key_id、标准 Base64 编码的 32 字节共享密钥 key、整数 socket_protocol 和可选 resource_limits。核对账号与版本后使用 Socket.IO 默认命名空间，在 auth 中提交 token、整数 protocol_version（与 socket_protocol 一致）及新 proof。不要把握手版本当作每条信封的版本。

- Envelope 1 仅用于已有加密文本及原信封重试，AAD 为 `[1,key_id,conversation_id,client_message_id,sender_id]`。
- 新客户端使用未压缩的 Envelope 2 或 gzip 压缩的 Envelope 3。旧设备在原代次、成员资格及 30 天有效期内升级后可补收兼容消息。升级不会延长期限。旧记录没有可信来源设备时不允许追加操作。
- 旧明文客户端必须先升级。历史记录保留在原设备，旧版未确认且没有加密信封的发送记录保留供用户判断，不自动重发。启用新操作后不要直接回退到只理解旧协议的客户端或服务端。

旧 Session 未绑定客户端公钥时须重新登录。迁移见[升级指南](../guides/operations.md#版本升级)，交接和重试过程见[可靠消息投递](../architecture/messaging.md)。

## 事件与确认

| 方向 | 接口 | 处理 |
| --- | --- | --- |
| 客户端发送 | `conversation:send` | Socket.IO 回调成功包含 ok、duplicate、message_id、sequence、created_at、expires_at。失败检查 error。服务端接受不代表设备已保存。 |
| 设备接收 | `conversation:event` | 使用事件中的 sender_id、路由字段和 envelope 解密，按服务端消息 ID 去重。 |
| 设备确认 | `message:ack` | 本地事务提交后发送 message_id 和 outcome。回调返回 ok 和 duplicate。重复投递复用已保存的处理结果。 |
| 发送端回执 | `message:delivered` | 表示目标账号有设备成功保存，不表示已读、所有设备已同步或文件下载完毕。 |
| 断线补查 | `POST /messages/receipts` | 签名 HTTP 请求，正文为最多 100 个服务端消息 UUID 的 JSON 数组。 |

消息确认与[文件确认](resource-protocol.md#http-api)相互独立。字段约束见[路由模型](../../backend/app/messaging/models.py)和[事件处理](../../backend/app/realtime/server.py)。

## Envelope

`conversation:send` 携带 `conversation_id`、`client_message_id`、`envelope` 及下表中的路由字段。账号和设备来自服务端认证 Session。`envelope` 含 `protocol_version`、`key_id`、`nonce`、`ciphertext`。每次新发送用 Web Crypto 生成随机 12 字节 nonce，AES-256-GCM 认证标签为 128 位，nonce 和附带标签的密文使用标准 Base64。

以下数组以不带空格的 JSON 序列化并编码为 UTF-8，作为 Envelope 2 和 3 的 AAD。UUID 使用标准小写连字符形式。

```text
[protocol_version,key_id,conversation_id,client_message_id,sender_id,operation,target_message_id,revision,source_action_id,closed]
```

缺省操作为 `message.create`，未使用的 ID 为 `null`，初始版本为 `0`，`closed` 默认为 `false`。同一发送重试必须复用原 UUIDv7、路由和加密信封。会话锁串行化资格、版本、Sequence 与 Outbox 入账。容量不足或结果不确定时保留原待发记录，`pending` 不代表永久失败。

| operation | target_message_id | revision | 接收范围 |
| --- | --- | --- | --- |
| `message.create` | 空 | 0 | 当前成员及生产账号其他有效设备 |
| `message.update` | 原消息 ID | 上一公共版本加一 | 原有资格仍有效的接收者和生产账号其他原设备 |
| `message.action` | 原消息 ID | 操作所见的当前公共版本 | 原生产账号的原设备，含创建设备 |
| `message.feedback` | 原消息 ID | 从 1 开始，按 `source_action_id` 独立递增 | 仅原动作发起账号具备原投递资格的设备 |

每次操作都有独立的服务端 ID、会话 Sequence 和投递账本。操作不产生独立聊天气泡，不改变原消息 Sequence。私人操作可能让其他客户端看到不连续的 Sequence。只有公共 Revision 用于判断公共更新缺口。

服务端根据原消息、Session、成员资格标识和设备代次校验路由。只有原生产账号可更新或反馈。动作发起设备必须已获原投递，生产账号不能以接收人身份操作自己的卡片。私人反馈必须引用本消息下的动作服务端 ID，生产方不可指定目标账号。用户层交接尚未完成时，后续分发等待原计划确定。新加入成员、离开后重入的成员和替换的设备代次不继承旧计划。

## Compression

客户端检查 `/auth/chat-key` 响应中的整数 `socket_protocol` 与构建指定的 3 或 4 一致，并测试本机 gzip 解码器能拒绝尾随数据和串联成员。不兼容时停止连接并提示升级。服务端独立拒绝不匹配的握手，返回 `protocol_upgrade_required`，不启动消费。此版本要求适用于所有设备。

先将 Content 1 编码成 UTF-8 JSON，检查原文不超过 30720 字节。满 512 字节时用原生 CompressionStream 尝试 gzip。将 3 字节头计入压缩长度，至少省 64 字节且至少省原长的 10%，并检查含 GCM 标签和 Base64 补齐的密文字段收益。两版外层 JSON 字段等长。无收益、压缩不可用或失败时直接加密原文为 Envelope 2。

Envelope 3 的 AES-GCM 明文依次是算法字节 `0x01`、原文长度（无符号 16 位大端）及单个 gzip 成员。头和载荷一起加密认证。AAD 首项为实际整数信封版本。每条独立压缩，不得向正文注入认证凭据、密钥或与外部输入混合的秘密。密文长度仍可观察。

先验证 GCM，再按认证后的长度有界读取，拒绝未知算法、错误长度、损坏、截断、额外成员和尾随数据。认证失败不确认。认证通过但内容非法时沿用持久化拒绝流程，不产生成功回执。重试直接使用已保存的原信封。压缩不改变本地历史格式。

## Content

还原后的正文为 UTF-8 JSON，包含 `version: 1`、与 AAD 一致的 `operation`、`type` 和非空 `content`。`content` 最多 4096 个 JavaScript 字符单元，用于文本、Markdown 或结构化内容的预览、通知、复制、搜索与降级摘要。表单值不应写入摘要。

| 类型或操作 | 加密正文的其余字段 |
| --- | --- |
| `text` | 无 |
| `rich_text` | 用受限 Markdown 展示 `content` |
| `a2ui` 创建 | `ui` 含 `version: "1.0"` 和 `messages`，参见[组件目录](a2ui.md) |
| 公共更新 | `type: "a2ui"`，`mode` 为 `delta` 或 `snapshot`，`ui` 携带增量或全部 Surface 的完整替换 |
| 交互动作 | `type: "a2ui"`，`action` 含 `surface`、`component`、`name`、`values` |
| 私人反馈 | `type: "a2ui"`，`feedback` 含 `status` 和非空 `text`，状态为 `pending`、`accepted` 或 `rejected` |

`submit`、`confirm`、`select`、`cancel` 只产生加密请求。提交时校验上下文类型、大小及 submit 的非空字符串和数组。每台设备对同一条消息同时等待一项操作，收到终态后可以重新操作。网络重试沿用原身份。不同设备独立提交可能产生不同动作 ID。业务方须按动作 ID 幂等处理，并自行校验动作、参数及业务上的一次性约束。客户端不会替生产方执行动作。信箱接受不代表业务方已处理。

## Persistence

`conversation:event` 附带服务端 ID、发送人、Sequence、创建时间与原消息到期时间。Dexie v4 按 Server 和账号隔离。客户端在同一事务保存最新状态、必要的待处理事件、去重结果和未读变化。成功提交后发送 `message:ack`，Backend 保存设备结果后再确认 Broker。只有创建消息的有效接收设备确认保存会产生用户级送达回执。

- 创建消息无法渲染时保留可用摘要。认证通过但正文非法时记录 `rejected_invalid_content`。本机屏蔽及历史清理对应 `discarded_by_local_policy` 和 `discarded_by_history_policy`。解密、运行模块加载或本地事务失败时不提前确认。
- 每条消息独立使用 MessageProcessor。客户端从公开组件模型、数据模型和 Surface ID 生成可重建的完整快照。快照保留协议和 Catalog 版本，公共版本保存在消息记录。离屏时卸载运行态，返回后从本地重建。
- 增量按连续版本应用，过早到达的操作进入 `pendingUpdates`。遇到缺口或不能应用的增量时保留最后有效状态。生产方可发送下一公共版本的完整替换；接收方可以越过缺口，不需要服务端快照。反馈按动作 ID 保存最新版本，旧反馈不覆盖新反馈。
- `surfaceDrafts` 仅属于本设备。按消息、Surface、组件 ID、类型和绑定路径恢复兼容输入。生产方修改同一路径时提示并优先保留本机草稿。成功反馈只清理本次动作上下文直接绑定、提交值匹配且未再次编辑的字段。未提交的字段继续保留。清除历史同时删除相关待处理更新和表单草稿，附件草稿及未发布传输另行管理，保留有限期去重标识。
- 所有操作共用原消息开始的 30 天期限，生产方可通过公共更新的 `closed: true` 提前结束。到期或关闭后保留本地历史和最后快照，停止交互。投递账本沿用现有清理周期，默认 37 天。

完整加密前正文及规范化快照各限 30 KiB，动作和单 Surface 草稿各限 8 KiB。待补齐操作每条消息最多 32 条、每个本地库最多 256 条，满额时不确认无法保存的事件。密文含标签最多 32 KiB，Socket.IO 请求和 Stream 单消息上限均为 64 KiB。沿用原 Outbox 与信箱容量背压。

## A2UI 文件引用

启用 Protocol 4 后，message.create 的 Envelope 4 可携带 type 为 a2ui 的 Content 1，正文同时包含非空 content、ui 及 attachments，外层 resource_ids 按[资源协议](resource-protocol.md)逐项绑定。普通无附件消息继续使用已有版本。message.update 仍不能附带新资源。客户端在增量更新或完整快照生成后检查每个媒体组件的 resourceId，拒绝超出根消息集合的引用。新文件需要创建新的根消息。旧客户端可能拒绝新的 A2UI 媒体正文，发布前请先升级接收端。
