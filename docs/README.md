# milimili 文档

第一次使用请从[快速开始](getting-started.md)开始。已有实例请先阅读[版本升级](guides/operations.md#版本升级)。

## Guides

| 任务 | 阅读入口 |
| --- | --- |
| 启动 PostgreSQL、JetStream 和 Backend | [服务端部署](guides/deployment.md) · [macOS 常驻运行](guides/deployment-macos.md) |
| 选择资源模式并构建客户端 | [macOS](guides/client-build.md#macos) · [Windows](guides/client-build.md#windows) |
| 登录、通信与管理数据 | [客户端使用](guides/client-usage.md) · [附件与媒体](guides/client-usage.md#附件与媒体) · [头像及空间管理](guides/client-usage.md#头像及空间管理) |
| 维护已有实例 | [备份与恢复](guides/operations.md#备份与恢复) · [容量与排障](guides/operations.md#容量与排障) |

## Architecture

- [系统概览](architecture/overview.md) · 桌面端、Backend 与基础设施的职责
- [可靠消息投递](architecture/messaging.md) · 从 Outbox 到设备确认，离线和重试
- [安全边界](architecture/security.md) · 账户、设备、客户端证明与部署共享密钥
- [客户端存储](architecture/client-storage.md) · 消息、草稿、交互快照和附件回收

## Reference

| 主题 | 入口 |
| --- | --- |
| 配置 | [配置参考](reference/configuration.md) · [基础设施模板](../infrastructure/.env.example) · [服务端模板](../backend/.env.example) |
| 认证 | [登录、挑战和撤销](reference/authentication.md) · [Ed25519 测试向量](reference/authentication.md#跨语言向量) |
| 消息 | [事件与确认](reference/messaging-protocol.md#事件与确认) · [Envelope](reference/messaging-protocol.md#envelope) · [压缩](reference/messaging-protocol.md#compression) |
| 附件 | [资源绑定](reference/resource-protocol.md#message-binding) · [HTTP API](reference/resource-protocol.md#http-api) · [分块格式](reference/resource-protocol.md#chunk-format-1) |
| A2UI | [Surface 与操作](reference/a2ui.md) · [组件目录](reference/a2ui.md#components) · [本地附件组件](reference/a2ui.md#本地附件组件) |

## Development

[开发环境](development/setup.md) · [测试指南](development/testing.md) · [设计系统](development/design-system.md) · [前端工程](../frontend/README.md) · [贡献指南](../CONTRIBUTING.md)
