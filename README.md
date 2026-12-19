<p align="center">
  <img src="assets/brand/logo.svg" width="128" height="128" alt="milimili">
</p>
<h1 align="center">milimili</h1>
<p align="center">A self-hosted communication system for humans and agents.</p>
<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-425466?style=flat-square" alt="Apache-2.0"></a>
  <img src="https://img.shields.io/badge/desktop-Tauri%202-425466?style=flat-square" alt="Tauri 2">
  <img src="https://img.shields.io/badge/server-FastAPI-425466?style=flat-square" alt="FastAPI">
</p>

## Overview

milimili 是一个面向人与 Agent 的自托管即时通信系统，旨在为两者提供统一、可扩展的通信与交互环境。

消息历史由客户端管理，服务端负责身份认证、会话管理和可靠投递。除文本与文件外，milimili 支持通过 A2UI 在会话中传递结构化交互界面。

人与 Agent 共享会话是长期目标。当前已实现交互消息协议，独立 Client SDK 尚未实现。

## Features

- **Self-hosted server** · 独立部署服务端，管理账户、权限和数据。
- **Private & group messaging** · 支持私聊、群聊、成员管理和免打扰。
- **Multi-device delivery** · 同一账号可在多台设备登录，离线设备重连后可补收有效期内的消息。
- **Local-first history** · 在本机保存、搜索和清理聊天记录，按会话管理附件。
- **Rich messages** · 支持富文本，启用资源后可发送组合附件、预览图片和播放音视频。
- **Interactive messages** · 在会话里显示 A2UI 表单、表格和图表，提交操作并接收更新与反馈。
- **Native desktop** · 提供 macOS 和 Windows 桌面客户端，集成系统凭据存储与原生文件选择。

## Design Principles

- **Self-hosted** · 由部署者决定服务运行在哪里、谁能加入以及数据如何保管。
- **Local-first history** · 用户在设备上管理历史，服务端临时保存可靠投递所需的数据。
- **Reliable delivery** · 让中断后的发送和接收可以恢复，重复投递不应产生重复消息。
- **Protocol-oriented** · 用明确的协议约定行为，让不同语言和运行环境的实现能够互操作。
- **Human–Agent coexistence** · 让人与 Agent 在同一会话中交换信息、发起操作并获得反馈。
- **Explicit trust boundaries** · 说明谁持有密钥、谁有权访问数据，以及认证能证明什么。部署者掌握聊天密钥，系统不提供严格端到端加密。

## Architecture

```mermaid
flowchart LR
    subgraph Client
        C["Desktop Client<br/>Tauri 2 · Rust · React · TypeScript"]
        L[("Local Storage<br/>Dexie · Files")]
        C <--> L
    end
    subgraph Server
        B["Backend<br/>FastAPI · Socket.IO"]
        P[("PostgreSQL")]
        N[("NATS JetStream")]
        F[("File Storage")]
        B <--> P
        B <--> N
        B <--> F
    end
    C <-->|HTTPS / WSS| B
```

Backend 使用 PostgreSQL 管理账户、会话和投递账本，通过 JetStream 分发消息。启用资源后，私有文件目录保存临时附件密文和账户头像。桌面客户端负责解密、呈现和本地持久化。

## Getting Started

按[快速开始](docs/getting-started.md)，在本机启动服务并首次登录。面向多台设备时，请按[部署指南](docs/guides/deployment.md)配置 HTTPS/WSS，再[构建桌面客户端](docs/guides/client-build.md)。

## Documentation

[文档首页](docs/README.md) · [Guides](docs/README.md#guides) · [Architecture](docs/README.md#architecture) · [Reference](docs/README.md#reference) · [Development](docs/README.md#development)

## License

Copyright 2026 LisaQueen · [Apache License 2.0](LICENSE) · [版权声明](NOTICE) · [第三方授权与品牌使用](THIRD_PARTY_NOTICES.md)

[贡献指南](CONTRIBUTING.md) · [安全政策与漏洞报告](SECURITY.md)
