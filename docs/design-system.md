# milimili 客户端设计系统

本文保留 V0.3 原型的视觉设计基准，原型示例不代表当前功能清单。产品行为见[客户端设计](client-design.md)。本文记录当前使用的视觉规则及组件实例，未定义的尺寸和状态不作为新增要求。

## 视觉原则

- 通过浅色表面的差异、分组留白和文字层级区分区域。列表保持紧凑，资料与设置使用有限宽度的分组表面。
- 导航、列表选中项使用主题浅色填充。主操作使用主色及配对前景色。键盘焦点与持续选中状态分开表达。
- 聊天区域横向铺满，限制单条气泡宽度，左右位置与底色共同区分收发方向。卡通头像和湖景插画保留自身配色。
- 五套浅色主题共享组件结构、排版和尺寸。布局与状态主要使用 Tailwind CSS v4 工具类，基础焦点、对话框和滚动条规则见 [base.css](../frontend/src/styles/base.css)。

## 主题与基础色

[themes.ts](../frontend/src/styles/themes.ts) 维护名称、标识和偏好读写。[tokens.css](../frontend/src/styles/tokens.css) 在 `:root` 提供默认清透蓝，通过 `data-theme` 覆盖基础色，使用 `@theme inline` 映射到 Tailwind 语义工具类。下表为验收代码中的实际 sRGB 色值。

| CSS 变量 | 清透蓝 `blue` | 樱雾粉 `pink` | 鸢尾紫 `iris` | 蓝紫花雾 `mist` | 蜜桃奶油 `peach` |
| --- | --- | --- | --- | --- | --- |
| `--primary` | #306FAF | #A34F78 | #7756A5 | #60609F | #995153 |
| `--container` | #D8EAFF | #F7DCE9 | #E9DFF9 | #E1E4FC | #F9E0D9 |
| `--nav` | #E7EFF9 | #F2E7EF | #EEE8F7 | #E9E9F6 | #F5EAE4 |
| `--background` | #EFF5FB | #FAF3F7 | #F6F3FB | #F3F4FA | #FCF6F2 |
| `--surface` | #FAFCFF | #FFFCFE | #FEFCFF | #FDFDFF | #FFFCFA |
| `--ink` | #253347 | #49323E | #393047 | #34364B | #493633 |
| `--muted` | #485D75 | #694E5E | #5D516E | #565972 | #6E5650 |
| `--border` | #D8E2ED | #EADCE4 | #E5DEF0 | #DFE1EE | #EDE0D9 |

设置中的「外观」即时切换应用根节点主题。偏好键为 `milimili.theme`。缺少有效值或读取失败时使用清透蓝，写入失败时保留当前内存选择。每个预览块使用自己的 `data-theme`，以 `background` 展示聊天底色，用 `incoming` 和 `outgoing` 展示气泡。当前选择用勾选图标及强调色外环标识。

## 语义颜色

表中角色对应同名 CSS 变量，使用时加 `--` 前缀。组件按背景和内容成对使用，例如 `bg-primary text-on-primary` 与 `bg-outgoing text-on-outgoing`。图标通常继承文字颜色。

| 背景或状态角色 | 实际来源 | 内容与用途 |
| --- | --- | --- |
| `primary` | 各主题主色 | `on-primary` 为白色，主按钮及发送操作 |
| `primary-container` | `container` | `on-primary-container` 为 `ink`，用于浅色选中项正文 |
| `surface` | 主题表面 | `on-surface` 为 `ink`，用于列表、标题栏、输入区及弹窗 |
| `surface-variant` | `nav` | `on-surface-variant` 为 `muted`，用于次要信息、图标与提示。卡片主要文字仍使用 `on-surface` |
| `background`、`navigation-surface` | 分别取 `background`、`nav` | 聊天背景和全局导航背景 |
| `incoming`、`outgoing` | 分别为白色、`container` | `on-incoming` 与 `on-outgoing` 都是 `ink` |
| `error` | #B02C45 | `on-error` 为白色，用于导航未读总数 |
| `highlight` | `primary` | `on-highlight` 为白色，用于搜索命中文字 |
| `disabled` | `border` | `on-disabled` 为 `muted`，用于禁用按钮 |
| `outline`、`border` | 分别为 `muted`、主题边界色 | 输入控件轮廓、细分隔线 |
| `accent` | 65% 主色和 35% `ink` | 焦点、强调标题、引用与当前匹配消息轮廓 |

混色使用 `color-mix(in srgb, …)`。主题的语义别名在根和嵌套主题节点均声明，使预览中的引用色随本地主题解析。

## 尺寸与排版

以下像素换算基于默认根字号 16px。项目使用 Tailwind 默认间距刻度和少量显式尺寸，没有单独定义完整的字号、间距或阴影变量表。

| 圆角 Token | 值 | 当前实例 |
| --- | --- | --- |
| `radius-sm` | 8px | 高亮片段、气泡靠近发送方的上角 |
| `radius-md` | 12px | 引用摘要、输入文本区 |
| `radius-lg` | 16px | 消息气泡主体、列表项、菜单、表情面板 |
| `radius-xl` | 20px | 资料及设置卡片、消息输入容器、桌面选择器 |
| `radius-full` | 9999px | 头像、胶囊按钮、导航选中底、搜索框、开关 |

- **间距**以 4px 刻度为主。导航图文间隔 4px，按钮图文 8px，列表项横向间隔 12px。列表项内边距水平 12px、垂直 10px，消息气泡水平 16px、垂直 10px。资料和设置的主要分组间距与卡片内边距通常为 20px。
- **字体**使用 `-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif`。应用正文和默认消息 15px，大号聊天文字 18px。导航、日期、时间 12px，会话摘要、发送者和引用 13px，说明 14px，标题栏 17px，列表页标题 20px。
- **字重与对齐**普通正文用常规字重，主操作用 medium，标题和重要名称用 semibold。消息正文使用 `leading-relaxed`，保留换行，长内容允许断行。时间和搜索计数使用等宽数字。Lucide 图标线宽 1.8，SVG 不参与 Flex 收缩。
- **描边与阴影**区域边界、输入区和分组分隔通常使用 1px `border` 色，引用左侧为 3px `accent`。气泡及输入容器使用 `shadow-xs`，浮动菜单、表情面板和覆盖式详情栏使用 `shadow-lg`。原生对话框背景为 `surface`，遮罩使用 42% `ink` 与透明色混合。

## 公共组件与交互

实现集中在 [components/ui/index.tsx](../frontend/src/components/ui/index.tsx)。图标按钮显式指定尺寸，带文字的操作交给内容决定宽度。普通字符串标签单行显示，空间不足时截断。自定义复合内容自行处理最小宽度和换行。

| 组件 | 使用方式及当前尺寸 |
| --- | --- |
| `Button` | 带文字的操作，默认 `primary`，可选 `ghost`。最小高度 44px，水平内边距 20px |
| `IconButton` | 纯图标操作，默认 `ghost`。`title` 同时提供可访问名称。常规 44px 见方，小号桌面 32px、移动 40px |
| `ListItem` | 会话、联系人、设置分类和操作菜单。占满可用宽度，`aria-current` 表示当前项 |
| `NavigationItem` | 图标与文字垂直排列，图标底为 52 × 36px 胶囊，当前项文字加重并使用 `accent` |
| `Input` | 单行输入，最小高度 44px，可带搜索图标和尾部操作。桌面文字 14px、移动 16px。聊天多行输入另用 textarea |
| `Header` | 横向对齐页面标题与操作。桌面最小高度 72px、水平内边距 20px，移动分别为 64px、8px |
| `SettingRow` | 整行标签包含标题、说明和右侧 44 × 24px 开关。用于设置及联系人管理，状态由调用方持有 |

### 状态反馈

| 状态 | 可见反馈 |
| --- | --- |
| Hover | 普通操作以 8% 主色混入 `surface`。主按钮以 10% 黑色混入主色。输入框显示 1px `outline` 环 |
| Active | 普通按下反馈取 `container`。主按钮以 20% 黑色混入主色 |
| Selected | 导航图标底和当前列表项取 `selected`，即 `container`。选中列表悬停时保留选中色。主题按钮用 `aria-pressed` 和 2px 强调环 |
| Focus-visible | 全局 2px `accent` 轮廓，偏移 −2px。主色按钮使用内收的白色轮廓，开关偏移 2px。搜索框用 `focus-within` 作用于整个容器，聊天编辑器由外层显示焦点 |
| Disabled | 公共操作按钮使用禁用色对和不可用光标，悬停及按下变体仅对可用按钮生效 |
| Checked | 设置开关由 `outline` 切换到 `primary`，白色滑块横移 20px |

## 响应式布局与滚动

- 应用占满动态视口高度，外层隐藏溢出，列表、消息流、资料和设置各自滚动。移动底部导航和输入区结合 8px 最小留白及安全区。
- `48rem` 以下按单页切换。桌面导航宽 68px，列表默认 308px，调整值限制在 252–440px，实际宽度再受 40vw 上限约束。分隔条命中宽度 8px，键盘步长 12px。
- 会话行默认高 74px，紧凑模式 64px。成员资料内容最大宽度 42rem，设置内容最大宽度 48rem。联系人选择器桌面宽 420px，移动全屏。详情栏桌面宽 288px，低于 `80rem` 时覆盖主区右侧，移动为独立页面。
- 桌面消息流水平留白及输入区外边距取 `clamp(24px, 2.4vw, 52px)`，气泡最大宽度取 `min(72%, 700px)`。移动端消息流水平留白 12px，气泡最大宽度 82%。输入文本区随内容增高，在 9rem 上限内隐藏多余滚动控件，超出后内部滚动。
- 桌面支持 WebKit 滚动条伪元素时，宽高 6px，滑块使用 35% `muted` 混合透明色，悬停滑块时提高到 70%。其他浏览器采用 `scrollbar-width: thin` 与 `scrollbar-color`，悬停滚动区域时增强。移动端保留浏览器滚动条行为。

## 资产复用建议

以下分类说明原型资产的来源。正式交互以 `frontend/src/features` 和 `frontend/src/components` 为准。

| 分类 | 资产与处理建议 |
| --- | --- |
| 可直接复用 | `src/styles/tokens.css`、`themes.ts`、`components/ui/index.tsx`。沿用 Tailwind 导入、语义颜色和主题作用域，保留配套的焦点、SVG 与滚动条规则 |
| 可复用的界面和交互 | `PrototypeApp.tsx` 的分栏与响应式切换，`Thread.tsx` 的消息流、输入框自适应和匹配导航，`SearchResults.tsx` 的高亮，`Contacts.tsx` 的选择器及资料布局，`Settings.tsx` 的主题预览。迁移时将视图交互与模拟数据来源分开 |
| 可选择使用的静态资产 | `Avatar.tsx` 的卡通 SVG 表现可沿用，人物编号和群头像映射依赖样例。`Lake.tsx` 是对话示例插画。归档保留 `src/assets/`、`public/` 和模板样式，不将未使用的 Vite 模板资源视作产品标识 |
| 原型专属 | `mock/data.ts`、硬编码签名与设备、本地会话数组、私聊 ID 等于成员编号的约定、数组下标定位、时间戳建群和自动问候、模拟双勾及开关。保留作对照样例，不作为正式业务规则 |

建议先复用主题、基础组件和布局，以归档原型对照视觉结果。随后迁移页面与交互，保留按会话隔离的草稿语义，使用正式数据提供的稳定标识替代样例编号和数组下标。此建议不规定接口、存储或同步协议。
