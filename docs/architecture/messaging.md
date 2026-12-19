# 可靠消息投递

发送端需要区分三个结果。服务端接受了发送请求，目标账号至少有一台设备保存了消息，某台设备保存了附件。三者可能发生在不同时间，都不能推断用户已经阅读。

## 从发送到确认

以下是向另一账号发送普通消息的成功路径。图中省略了请求认证和重试。

```mermaid
sequenceDiagram
    participant S as 发送端
    participant B as Backend
    participant P as PostgreSQL
    participant J as JetStream
    participant R as 接收端
    S->>S: 固定消息 ID 和信封，保存待发记录
    S->>B: conversation:send
    B->>P: 事务写入序号、目标与 Outbox
    B->>J: 发布至用户信箱
    B->>P: 记录交接结果
    B-->>S: 返回接受结果
    J-->>B: Dispatcher 读取用户信箱
    B->>P: 核对资格并固定设备目标
    B->>J: 发布至设备信箱
    J-->>B: Consumer 读取设备信箱
    B-->>R: conversation:event
    R->>R: 解密、去重、本地事务提交
    R->>B: message:ack
    B->>P: 记录处理结果
    B->>J: 确认设备信箱消息
    B-->>S: message:delivered
```

### 接受与交接

[发送事务](../../backend/app/messaging/service.py)锁定会话，检查权限、成员身份、客户端消息 ID 和容量。新操作取得会话内递增的 Sequence，服务端把目标、幂等指纹、待发信封和必要的附件绑定一起提交。此时即使进程退出，仍可从 PostgreSQL 找到尚未交接的工作。

[Outbox](../../backend/app/messaging/outbox.py)负责把待发数据交给 JetStream。发布结果不确定时先核对先前的发布记录。交接完成后释放待发正文，保留投递与幂等元数据。等待接受超时时可能返回 `pending`，客户端应使用原 ID、路由和信封重试。改写同一 ID 的内容会引发冲突。

### 用户信箱与设备信箱

[Dispatcher](../../backend/app/messaging/mailbox/dispatcher.py)从用户目标展开设备目标。接收账号的有效设备在分发时确定，发送账号的其他设备在接受时确定，排除发起设备。设备离线仍可保有资格。设备目标固定后，新增设备不会自动取得旧投递计划。

设备信箱以设备 ID 和代次区分。服务端在投递时检查成员资格、账号状态和设备代次。退群后重新加入、设备停用后重新登记都可能改变资格。重连只恢复仍有效的投递，服务端不提供按时间任意回放的历史库。

### 顺序与重试

Sequence 表示会话内接受顺序，网络到达次序可能不同。私人动作与反馈只发送给部分设备，因此 Sequence 出现间隔不表示一定丢失了消息。A2UI 公共更新按 Revision 判断缺口，缺失的增量可由后续完整快照补齐。

客户端按服务端消息 ID 持久化处理结果。若本地提交成功而 ACK 丢失，重复投递可重新确认，无须再生成气泡。未能解密或本地保存失败时不提前确认。策略丢弃和无效内容有独立结果，不能当作成功保存。发送者可在重连后补查回执。字段与重试语义见[消息协议](../reference/messaging-protocol.md)。

## 期限与附件

消息从根消息起算，最长有效期为 30 天。操作与重试不会延长期限。幂等元数据默认至少保留 37 天，已完成的消息可提前退出信箱。

发送附件时先完成全部上传，再发布引用这些资源的单条消息。接收端先保存消息、引用及下载任务，完成消息确认后才调度下载。文件解密、完整性校验及本地持久化完成后单独提交文件 ACK。已发布附件最多保留 7 天，可能先于消息过期，历史仍可展示描述。详见[资源交付与恢复](../reference/resource-protocol.md#delivery-and-recovery)。
