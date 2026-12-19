# 参与 milimili

从最新 main 建立工作分支，围绕一个问题提交变更。Pull Request 请说明动机、影响、验证步骤与结果，以及未验证的平台。安全问题按[安全政策](SECURITY.md)私下报告。

按[部署说明](docs/guides/deployment.md)使用独立开发环境，按[构建说明](docs/guides/client-build.md)准备桌面端。为行为变化补充针对性测试。前端可在 frontend 运行 `pnpm exec eslint src` 和 `pnpm build`，原生部分运行 `cargo check --locked --manifest-path src-tauri/Cargo.toml`。后端使用锁定依赖和隔离数据库。提交前检查 `git diff --check` 和实际提交清单。

请勿提交真实凭据、用户数据、个人部署配置、IDE 签名设置或未脱敏的调试记录。使用合成样例。引入第三方代码、图标或字体时说明来源、版本、授权及修改，保留适用的版权和许可文件并更新[第三方声明](THIRD_PARTY_NOTICES.md)。

请确认你有权提交贡献。除非明确另有说明，有意提交并纳入本项目的贡献按 [Apache License 2.0](LICENSE) 第 5 条处理。第三方材料保留其原许可。
