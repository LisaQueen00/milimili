# File resources

Backend 使用 PostgreSQL 记录元数据和交付状态，本地私有文件系统存放不透明字节。文件传输只走 HTTPS。资源 ID 不能单独授权。仅开放 attachment，保留 a2ui、persistent 用途，尚未开放头像及 A2UI 媒体发布。

## Message binding

部署启用资源时仅接受 Socket Protocol 4。旧版 Envelope 1、2、3 沿用[原协议](message-protocol.md)，不得附带 resource_ids，连空列表也不允许。Envelope 4 只允许 message.create，在外层发送请求中与 envelope 并列传入 resource_ids，含 1 至 16 个严格升序、不重复的标准小写带连字符 UUID 字符串。禁止接收时替发送者排序或去重。AAD 按紧凑 JSON 数组编码为 UTF-8。

```text
[4,key_id,conversation_id,client_message_id,sender_id,"message.create",null,0,null,false,resource_ids]
```

Envelope 4 的 GCM 明文为 uint8 算法（0 原始，1 单个 gzip 成员）、uint16 大端原始长度及数据。Content 1 原文仍受 30720 字节上限约束，gzip 沿用原有自适应规则及有界解压。客户端先认证再解析，必须核对正文与外部引用一致。服务端不掌握正文中的文件密钥，不能验证发送者是否正确构造密文。正式客户端编解码、引用一致性和本地文件处理将在配套客户端中实现。不得向现有 Protocol 3 客户端开放此路径。

按原消息接受事务锁定全部 ready 资源，验证所有者、用途和期限，关联唯一消息并写入 Outbox。原消息重试复用完整请求，不延长有效期。转发需重新上传。文件字节、文件密钥、文件名、MIME、明文 SHA-256 均不进入外部路由。文件密钥、名称、MIME 及明文摘要在加密正文中分发，继承部署共享密钥的信任边界，不提供严格端到端加密。

## HTTP API

每次请求使用普通设备的 Authorization Bearer，读取要求 chat:read，上传管理还要求 chat:send。仅隔离本机开发可按部署配置使用回环 HTTP。创建请求示例（默认分块）：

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

发送者其他设备在消息接受时确定，接收用户由 Dispatcher 选定设备时生成文件交付行，两者均在设备消息发布前提交。授权复用原 Target 和 membership_id、设备 generation，读取和 ACK 时复查。消息 ACK 后仍可读。Target 元数据至少保留 37 天，覆盖文件期限。有效用户尚未分发或空设备计划禁止提前回收。各资源独立确认；已失效目标不再阻止其他有效设备完成。未下载文件最多保留至发布后 7 天，消息仍按 30 天规则交付。清除本地资源后不保证能重新下载。

文件路径仅来自服务器 UUID 的 32 位小写 hex。staging 在写入和同步后提交偏移，重试从已确认偏移覆盖未提交尾部。完整文件以同卷硬链接发布至 objects/前两位/ID，先同步目标目录再解除临时链接。完成事务失败可重试，双路径必须指向同一文件。下载打开文件并取得共享锁，deleting 提交后拒绝新下载，独占锁失败时保留文件至下轮。删除后保留 24 小时短期状态。每分钟检查到期及交付，启动和每小时对照文件与数据库清理孤立 UUID 文件。缺失或损坏文件不能由数据库恢复，需隔离核对同一时间点的备份，禁止自动伪造确认。
