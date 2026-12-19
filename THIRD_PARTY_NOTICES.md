# 第三方材料与分发

[项目许可证](LICENSE)及 [NOTICE](NOTICE) 中的项目署名只涵盖 milimili 自有部分。随附许可原文中的权利声明归各自权利人。本文记录已核对的重点材料，不能代替针对具体发行包的审计。

## milimili Logo V1.0

LisaQueen 选定设计方向，使用 AI 生成视觉概念，并基于参考重新绘制矢量图形。设计包中的概念参考图不随仓库分发。[完整母版](assets/brand/logo.svg)和[小尺寸母版](assets/brand/logo-small.svg)用于界面与网页图标。Tauri CLI 使用[透明源图](assets/brand/logo-1024.png)生成平台图标，64 px 及以下使用简化图形。Apple 移动图标使用暖白背景，营销图源见 [Apple 源图](assets/brand/app-icon-apple-1024.png)。

允许合理引用和展示 milimili 名称与 Logo。第三方衍生项目应明确标示其发布者，不得使他人误认为该项目由 milimili 原项目维护者发布或认可。

以下历史模板声明仅针对曾随旧版本提供的材料。

## 源码和历史

- 本仓库提交 `c339794` 引入的应用图标可追溯至 [Tauri 官方仓库](https://github.com/tauri-apps/tauri/tree/acbafd457c499f61f1dab258b9c25838f2389164/crates/tauri-cli/templates)。`frontend/src-tauri/icons/` 下 16 个文件与 app 模板文件一致，`frontend/src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset/` 下 18 个 PNG 也在官方树中找到相同 Git Blob。保留 [Tauri MIT 原文](licenses/Tauri-MIT.txt)。上游项目许可和图标匹配本身不能证明可将相关标志作为 milimili 的品牌。**公开前仍须确认图标专项条款、商标使用及历史分发权限。**
- `27996d7` 中的 `frontend/public/{favicon.svg,icons.svg}`、`frontend/src/assets/{hero.png,react.svg,vite.svg}` 与 [create-vite React TypeScript 模板](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) 逐字节一致。本次准备公开的版本已移除这些文件，历史仍含副本。保留 [create-vite 上游 MIT 及附带声明](licenses/create-vite.txt)。历史版本对应的确切脚手架版本和标识单独使用权待核对。
- 以下包由包管理器安装。仓库附带重点声明，并不表示所有依赖源码或其完整功能都随源码分发。复核依据为 [pnpm](frontend/pnpm-lock.yaml)、[Cargo](frontend/src-tauri/Cargo.lock) 和 [uv](backend/uv.lock) 锁文件及本地安装包。

## 桌面端主要组件

| 组件 | 对应授权材料 |
| --- | --- |
| React 和 React DOM | [React MIT](licenses/React.txt)、[React DOM MIT](licenses/ReactDOM.txt) |
| lucide-react 1.91.0 | [Lucide ISC 和 Feather MIT](licenses/Lucide.txt)，保留图标清单及 Cole Bemis 的声明 |
| echarts 6.1.0 | [Apache-2.0 与子组件说明](licenses/ECharts.txt)、[ASF NOTICE](licenses/ECharts-NOTICE.txt)、[d3 BSD-3-Clause](licenses/d3.txt) |
| @a2ui/react 0.17.1、@a2ui/web_core 0.18.0 | [React 适配层](licenses/A2UI-React.txt)、[Web Core](licenses/A2UI-Web-Core.txt)。两份 Apache-2.0 原文附带 eval/bin/transcrypt 的 MIT 声明，不据此推断该工具进入安装包 |
| KaTeX 0.19.1 | [代码 MIT](licenses/KaTeX.txt) 与字体分别授权 |
| KaTeX 字体 | [20 个 TTF 的内嵌版权及保留字体名](licenses/KaTeX-fonts.txt)，包括 Design Science 和 Khan Academy。随字体提供 [SIL OFL 1.1](licenses/OFL-1.1.txt)。发行前比对实际打包的 WOFF、WOFF2 等格式与来源，若修改字体需核对保留字体名限制 |

## 发布构建产物前

1. 按 macOS、Windows 的实际构建目标和功能列出进入包内的 Web 资源、字体、Rust 库、系统运行时及安装器。保留适用许可、版权、NOTICE 和修改声明。把声明放入随包交付且用户可以访问的位置。仓库根目录的文件不会自动进入 Tauri 安装包。
2. 对两平台传递依赖和本机未缓存的 Cargo 包重新核验。检查 MPL-2.0 覆盖文件的源码提供要求、Unicode 数据许可及其他原生库条款。尚未完成逐平台二进制清单和授权核对。
3. 单独发布服务器镜像或离线环境时，核实 psycopg、psycopg-binary 的 LGPL-3.0-only 及附带原生库的许可、源码和替换要求。另查 cryptography、OpenSSL 以及实际再分发的 PostgreSQL、NATS 镜像。仅列出依赖和容器引用不代表已完成其再分发合规检查。
