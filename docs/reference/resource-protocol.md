# 文件资源协议

Backend 使用 PostgreSQL 记录元数据和交付状态，本地私有文件系统存放不透明字节。文件传输只走 HTTPS。资源 ID 不能单独授权。普通附件和 A2UI 根消息共用 attachment 用途。头像使用单独的账号接口。

## Message binding

部署启用资源时仅接受 Socket Protocol 4。旧版 Envelope 1、2、3 沿用[原协议](messaging-protocol.md)，不得附带 resource_ids，连空列表也不允许。Envelope 4 只允许 message.create，在外层发送请求中与 envelope 并列传入 resource_ids，含 1 至 16 个严格升序、不重复的标准小写带连字符 UUID 字符串。禁止接收时替发送者排序或去重。AAD 按紧凑 JSON 数组编码为 UTF-8。

```text
[4,key_id,conversation_id,client_message_id,sender_id,"message.create",null,0,null,false,resource_ids]
```

Envelope 4 的 GCM 明文为 uint8 算法（0 原始，1 单个 gzip 成员）、uint16 大端原始长度及数据。Content 1 原文仍受 30720 字节上限约束，gzip 沿用原有自适应规则及有界解压。客户端先认证再解析，必须核对正文与外部引用一致。服务端不能验证发送者是否正确构造密文。不得向 Protocol 3 客户端开放此路径。

正文使用 `type: "text"` 或 `type: "a2ui"`、非空摘要 `content` 和 `attachments` 数组。数组逐项对应外层引用，顺序、数量和 ID 必须完全一致。每项包含 `id`、`format_version: 1`、原始名称 `name`（最多 255 个字符单元，不含路径）、`mime`、原始字节数 `size`、原始块大小 `chunk_size`、64 个小写十六进制字符的 `sha256` 和同格式的随机文件密钥 `key`。名称不参与本地路径生成。普通导入文件可标记为 application/octet-stream，渲染时仍需识别实际文件格式。

认证接口 `POST /auth/chat-key` 在启用资源时返回 `resource_limits`，包含 `format_version`、`chunk_size`、`max_file_size` 和 `max_resources_per_message`。客户端按服务端、账号和会话保存在内存。创建时按公布值计算 length 并核对响应，规格不符时最多刷新一次。恢复已有任务只使用原信封记录的规格。关闭资源时省略此字段。

按原消息接受事务锁定全部 ready 资源，验证所有者、用途和期限，关联唯一消息并写入 Outbox。原消息重试复用完整请求，不延长有效期。转发需重新上传。文件字节、文件密钥、文件名、MIME、明文 SHA-256 均不进入外部路由。文件密钥、名称、MIME 及明文摘要在加密正文中分发，继承部署共享密钥的信任边界，不提供严格端到端加密。

## HTTP API

每次请求使用普通设备的 Bearer Token 及[单次签名证明](authentication.md)。上传按实际密文字节计算 HTTP 正文摘要，下载将 Range 原值纳入证明。每次重试都换用新证明，读取要求 chat:read，上传管理还要求 chat:send。仅隔离本机开发可按部署配置使用回环 HTTP。创建请求示例（默认分块）：

```json
{"purpose":"attachment","size":1048579,"length":1048635}
```

| 方法和路径 | 约定 |
| --- | --- |
| POST /resources/uploads | 201，size 为原始字节数，length 为含所有 nonce 和 tag 的密文字节数。每次创建新 ID |
| GET /resources/{id}/upload | 所有者查询未发布进度 |
| PUT /resources/{id}/chunks/{index} | 请求体为单块原始二进制密文。上传中原样重放已确认块返回相同进度，不延长超时 |
| POST /resources/{id}/complete | 完整覆盖后返回 ready，重复完成不延长有效期 |
| DELETE /resources/{id}/upload | 取消 uploading 或 ready，204，后台回收 |
| GET /resources/{id}/content | 200 或 206，application/octet-stream。支持 bytes=a-b、a-、-n，返回 Accept-Ranges、Content-Length 和部分响应的 Content-Range |
| POST /resources/{id}/ack | 授权设备声明已解密、验完整性并持久化。204，可重复。服务端无法验证实际持久化 |

进度响应字段为 id、state、size、length、chunk_size、confirmed（已提交密文字节）、expires_at。客户端须按部署公布的原始分块规格计算 length 并核对返回规格。上传断开后先查进度，未完成时下一序号为 confirmed 整除 (chunk_size + 28)。只重试原密文。完成响应丢失时重复 complete。发布后上传管理关闭。

越权或无授权返回 403/404，状态或重复块内容冲突 409，失效 410，超大块 413，非法单范围或多范围 416 并带 bytes */总长度，格式或长度错误 422，用户限额 429，总量或磁盘不足 507。代理也应限制请求体及并发，禁止公开映射资源目录。

## Chunk format 1

每个文件使用独立随机 AES-256 密钥，每个块使用唯一 96 位随机 nonce，禁止在同一密钥下复用。每块独立 AES-GCM。文件为按序拼接的 nonce[12]、ciphertext[N]、tag[16]，无其他文件头。AAD 不随块写入。以下数值均为无符号大端整数。

| AAD 偏移 | 长度 | 内容 |
| ---: | ---: | --- |
| 0 | 1 | 版本 1 |
| 1 | 16 | 资源 UUID 网络序原字节 |
| 17 | 4 | 块序号 i，从 0 开始 |
| 21 | 4 | 总块数 K |
| 25 | 8 | 原始长度 S |
| 33 | 4 | 原始块规格 C |
| 37 | 4 | 当前原始长度 N |

S > 0，K = ceil(S/C)，N = min(C, S − i×C)，总长度 L = S + 28×K。块起点 O = i×(C+28)。明文闭区间 [a,b] 对应首尾块 floor(a/C)、floor(b/C)。HTTP 请求从首块 O 到尾块 O+N+27（含），逐块认证后再裁剪。完整文件还须检查总长、完整覆盖及可信摘要。不能仅依赖独立块认证发现整块丢失。

### Synthetic vector

仅供互操作测试，禁止用于真实文件。S=3，C=1048576，K=1，i=0。所有字节串均用 hex，包含标签的输出已由 Node AES-256-GCM 生成。

```text
UUID   00112233-4455-4677-8899-aabbccddeeff
Key    1111111111111111111111111111111111111111111111111111111111111111
Nonce  000102030405060708090a0b
Plain  616263
AAD    0100112233445546778899aabbccddeeff000000000000000100000000000000030010000000000003
Block  000102030405060708090a0b7281d5d677ae46eb0560179510c1ff70e8d73b
Range  bytes=0-30
```

## Delivery and recovery

本机目录、媒体读取和引用回收见[客户端存储](../architecture/client-storage.md#本地授权与回收)。

上传使用完整密文暂存。每个资源独立生成随机文件密钥，每次构造暂存文件使用随机 8 字节前缀与大端 4 字节块序号构成 nonce。先校验源摘要并发布完整暂存文件，再按服务端确认偏移重传相同字节。已有远端进度但暂存缺失时停止上传。完成后才将原信封交给可靠发送队列。需要预留原件和密文的磁盘空间。

Dexie v4 的 localResources、resourceReferences、transferTasks 分别记录本地对象、消息引用和可恢复任务。任务仅用原加密消息信封恢复密钥，不把解密后的文件密钥写入历史或任务。原有部署密钥仍是信任边界。收到消息后先在同一事务保存记录与任务，再确认消息。下载按块认证，恢复时检查已保存的完整块；完整校验后发布本地对象。只有引用、索引和物理文件均通过检查时才确认文件。允许重试的本地附件可保留原加密信封，资源到期或删除记录后不保证恢复。退出停止调度，保留历史和可恢复任务，重新登录后按授权继续。无引用且无有效任务的文件由定期核对回收。

### 服务端交付与清理

发送者其他设备在消息接受时确定，接收用户由 Dispatcher 选定设备时生成文件交付行，两者均在设备消息发布前提交。授权复用原 Target 和 membership_id、设备 generation，读取和 ACK 时复查。消息 ACK 后仍可读。Target 元数据至少保留 37 天，覆盖文件期限。有效用户尚未分发或空设备计划禁止提前回收。各资源独立确认；已失效目标不再阻止其他有效设备完成。未下载文件最多保留至发布后 7 天，消息仍按 30 天规则交付。清除本地资源后不保证能重新下载。

文件路径仅来自服务器 UUID 的 32 位小写 hex。staging 在写入和同步后提交偏移，重试从已确认偏移覆盖未提交尾部。完整文件以同卷硬链接发布至 objects/前两位/ID，先同步目标目录再解除临时链接。完成事务失败可重试，双路径必须指向同一文件。下载打开文件并取得共享锁，deleting 提交后拒绝新下载，独占锁失败时保留文件至下轮。删除后保留 24 小时短期状态。每分钟检查到期及交付，启动和每小时对照文件与数据库清理孤立 UUID 文件。缺失或损坏文件不能由数据库恢复，需隔离核对同一时间点的备份，禁止自动伪造确认。

## 账号头像

启用资源的实例通过普通设备签名请求和既有聊天读取鉴权提供头像。PUT /resources/avatars/me 只接受 application/octet-stream，正文为 192 × 192 像素、从左到右逐行排列的 RGBA8，共 147456 字节。服务端编码 PNG 并原子替换登录用户的头像。DELETE /resources/avatars/me 删除本人头像。成功均返回 204。

GET /resources/avatars/{用户 UUID} 对有聊天读取权限的账号可见，不限于同一会话。200 返回 PNG 及内容 ETag，If-None-Match 命中返回 304，无头像为 204。头像属于服务端可读的个人资料，不使用消息加密或附件保留期。客户端只在内存缓存显示中的头像，定期复查版本。
