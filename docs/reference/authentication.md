# 应用层客户端认证 v1

账户、设备和部署密钥的关系见[安全架构](../architecture/security.md)。本页定义客户端登录及逐请求证明。

## 登记与信任范围

仅通过 HTTPS 和 WSS 访问服务端，显式开启的本机回环开发环境除外。每个客户端安装按服务端规范来源隔离 Ed25519 密钥。桌面端使用系统安全存储，私钥不进入 JavaScript。公钥为原始 32 字节，本页涉及的公钥、挑战、摘要及签名使用小写十六进制，无前缀。登录 POST /auth/login 在原密码请求中增加 client_key。服务端锁定并复核有效账号后将公钥绑定到新 Session，关联用户 UUID、设备 ID 与代次。不同账号可共用同一台机器的客户端密钥，授权始终按会话独立判断。管理脚本使用进程内临时密钥、management=true，不登记聊天设备。

同一安装重新登录时复用密钥。更换公钥会撤销该设备绑定其他公钥的旧会话。遗失密钥须重新通过密码登录。无管理员审批，无客户端来源证明。已掌握密码的调用者可登记新客户端。不得把签名接口暴露给不可信网页，凭据与签名能力同时失守超出此机制的防护范围。

## 登录与恢复

普通客户端以 JSON 调用 `POST /auth/login`。必填 username、password、client_key 和 installation_id（安装时生成并持久保存的 UUIDv4）。auth_mode 为 bearer，桌面端使用 client_type=native，可选 device_name 最多 128 字符。不得将演示向量用作真实密钥。私钥与部署聊天密钥相互独立。

成功返回 id、username、display_name、role、token 和 token_type（Bearer）。Token 是不透明字符串。使用下节证明调用 GET /auth/me 验证恢复的 Session，再 POST /auth/chat-key 获取消息协议参数。Session 有效期为 90 天，活动续期受节流限制。无效凭据、过期或密钥丢失应重新登录，网络故障不能作为删除本地历史的理由。

管理工具使用具有 user:create 权限的 operator 或 super_admin，仅在登录请求中设置 management=true 并省略 installation_id。公钥和后续证明仍然必需。此会话只能申请挑战、POST /users 和 POST /auth/logout，不允许聊天连接。其他管理操作使用普通设备会话并校验账号权限。

## 请求与重连

1. 每次操作先发送 POST /auth/challenge，带 `Authorization: Bearer <token>`，正文为空。返回 JSON 字段 challenge（32 个随机字节编码为 64 字符）及 expires_in（60 秒）。最多同时保留每会话 128 个有效挑战，过期记录随新申请回收。挑战属于签发数据库中的唯一会话，不能在另一实例或其他会话消费。不同实例不得克隆活跃会话与未消费挑战。
2. 使用 Ed25519 直接签名下列七行 ASCII 数据。行间一个 LF，最后无换行。不使用 Ed25519ph。不得重新序列化发送的正文。所有 SHA-256 摘要均为小写十六进制。
3. HTTP 保留 `Authorization: Bearer <token>`，增加 X-Client-Proof，值为 challenge、英文句点、64 字节签名的十六进制。Socket.IO auth 发送 token、整数 protocol_version 和相同格式的 proof。每次重新连接重新申请和签名。
4. 只有有效签名和未过期的对应挑战可通过。PostgreSQL 原子删除并提交后继续检查实时权限。即使业务失败也应领取新挑战，重试消息沿用原幂等 ID 和信封。Socket.IO 认证仅限当前连接，事件及投递仍检查账号、会话和设备资格。

| 行 | HTTP | Socket.IO |
| --- | --- | --- |
| 1 | milimili-client-v1 | 同左 |
| 2 | challenge | 同左 |
| 3 | Token 原始 UTF-8 的 SHA-256 | 同左 |
| 4 | 大写 HTTP 方法 | SOCKET |
| 5 | 原始百分号编码路径及非空查询串（含问号，保留顺序） | 协议号十进制，如 4 |
| 6 | Range 原值，无则空行 | 空行 |
| 7 | 实际请求体字节 SHA-256 | 空字节串 SHA-256 |

签名原文不含主机名。服务端通过本实例挑战表及会话归属校验，桌面端按来源选择密钥，必须验证 TLS 和请求目标。签错、过期或业务重试时重新申请挑战，不要把凭据或证明转发给另一来源。

代理不得改写路径、查询、Range 或正文。不要记录密码、Token、签名或私钥。缺少公钥登录返回 400 client_upgrade_required，无绑定公钥的旧会话或缺少证明返回 401 client_upgrade_required。验签、过期和重放错误返回 401 client_proof_invalid，已撤销会话返回 401，权限不足返回 403，挑战限流返回 429。Socket.IO 拒绝无效连接，旧客户端缺失证明时返回 client_upgrade_required。

## 撤销

GET /auth/sessions 返回该账号有效的非管理会话。POST /auth/logout 撤销当前会话，若本代次再无有效会话则停用对应设备。DELETE /auth/sessions/{session_id} 撤销对应设备同一代次的全部会话。禁用账号撤销全部会话、停用设备并取消投递。超级管理员可通过 DELETE /users/{user_id} 注销非超级管理员账号，保留历史外键，释放用户名并将身份永久标记为 deleted。新建同名用户拥有不同 UUID。服务端不会远程擦除本地历史。

## 跨语言向量

仅供测试。私钥种子为顺序字节 00 至 1f（共 32 字节），Token 为 test-token，公钥为 `03a107bff3ce10be1d70dd18e74bc09967e4d6309ba50d5f1ddc8664125531b8`。GET 空正文的签名原文如下，第六行为空。

```text
milimili-client-v1
abababababababababababababababababababababababababababababababab
4c5dc9b7708905f77f5e5d16316b5dfb425e68cb326dcd55a860e90a7707031e
GET
/auth/me

e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
```

签名为 `5c653b7c6f072212ca2683ab9ea3f428b841e0a31e2f94ecb794506ebb6de33a53de81bc8674cc8c96f67f4aaccbdc4c108d33b56a28ccdf2a914e4f63fa1b02`。Rust 测试 client_proof_vector 复算并验签。
