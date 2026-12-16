# 架构说明

magic file box 是采用 Electron、Vue 3、TypeScript 和 Vite 的 Windows 桌面应用。本文记录当前实现的模块职责、状态流转、接口和实现边界，作为定位功能与设计变更的架构参考；开发规则见 [DEVELOPMENT](DEVELOPMENT.md)，验证方法见 [TESTING](TESTING.md)，功能范围见 [README](../README.md)，未实施方向见 [BACKLOG](BACKLOG.md)。

项目保持单应用、单 package.json 和 npm 构建。组件入口与职责归属借鉴了 [Element Plus 的组件目录](https://github.com/element-plus/element-plus/tree/dev/packages/components/button)，未引入多包发布机制。源码与运行产物分离，文件类型继续通过注册表接入。

## 运行分层与入口

```mermaid
flowchart LR
  R[Vue 渲染窗口] <-->|localPreview| P[preload 桥接]
  P <-->|IPC| M[Electron 主进程]
  M --> F[本地文件与主动保存]
  M --> W[窗口、托盘与系统打印]
  M --> U[独立更新会话]
  R --> K[PDF、代码语法与表格解析 Worker]
```

| 入口 | 实际职责 |
| --- | --- |
| [electron/main.ts](../electron/main.ts) | 初始化应用、协议和服务，处理文件打开、窗口创建、托盘、第二实例及退出 |
| [electron/preload.ts](../electron/preload.ts) | 通过 contextBridge 暴露 localPreview，将受控操作与事件映射到 IPC |
| [src/main.ts](../src/main.ts) | 加载全局基础样式并按窗口查询参数直接挂载对应界面，界面加载失败时显示错误 |
| [src/App.vue](../src/App.vue) | 组装首页、标签栏、文件预览、设置、错误提示和更新通知 |
| [useExclusive](../src/composables/useExclusive.ts) | 读取启动时专属状态，按已识别的方案加载对应组件 |
| [shared/bridge.ts](../shared/bridge.ts) | DesktopBridge 的跨进程接口类型 |

窗口共用 `preview://local/index.html`：无参数为首页，`?preview=1` 为文件预览，`?print-panel=1` 为打印设置，`?print=1` 为隐藏打印渲染。主进程负责创建窗口；src/main.ts 负责选择渲染界面。

预览窗口不能直接访问 Node 文件系统。主进程保留来源路径与所有权，渲染端通过文件 ID 和桥接请求操作。打印、导出和更新各自经过对应的主进程服务。

## 目录职责

```text
magic-file-box/
├─ electron/                 主进程与 preload
│  ├─ files/                 文件读取、所有权、移交、另存与资源协调
│  ├─ windows/               全屏等窗口能力
│  ├─ settings/              应用设置存储
│  ├─ security/              本地协议、session 与调用来源检查
│  ├─ printing/              打印队列、设置窗口和系统提交
│  └─ updates/               更新状态机、驱动和重启协调
├─ shared/                   跨进程契约与无界面的校验逻辑
├─ src/
│  ├─ components/            app、ui、preview、settings、updates、printing
│  ├─ composables/           Vue 状态、订阅与交互生命周期
│  ├─ services/              文件缓存、待提交编辑等有状态服务
│  ├─ utils/                 纯计算、格式化及 DOM 工具
│  ├─ types/                 渲染端全局声明与接口
│  ├─ styles/                主题、基础、应用和组件样式
│  └─ modules/               word、text、excel、ppt、pdf、image
├─ scripts/                  构建、资源生成、产物校验和分支同步
├─ tests/                    公共执行器、窗口及跨模块测试
├─ assets/                   应用与安装器图标
├─ public/                   Vite 直接复制的静态资源
└─ docs/                     开发规则、架构、测试、计划与历史
```

electron/main.ts 仍持有应用和窗口的总调度，并非所有窗口逻辑都位于 windows/。composables 包含 Vue 交互；utils 也包含表格拖动和安全 ResizeObserver 等 DOM 工具。目录名称表达职责，不表示其中所有函数都无副作用。

### 应用组件与公共状态

| 位置 | 主要内容与调用关系 |
| --- | --- |
| [components/app](../src/components/app) | HomeView、TabStrip 及其入口；首页提供右上角悬浮主题切换与设置入口、拖放区及 `Ctrl+O`/`Ctrl+,` 快捷键；标签栏负责几何测量、真实滚动和事件转发 |
| [components/ui](../src/components/ui) | ToolButton、ToolbarIcon 等基础控件，供各格式复用 |
| [components/preview](../src/components/preview) | PreviewTab、缩放/适配/页码和 PreviewPanel 浮窗；PreviewTab 负责模块选择与加载 |
| [components/settings](../src/components/settings) | 设置界面，通过文本模块公开入口懒加载代码外观编辑器 |
| [components/updates](../src/components/updates) | 更新中心和通知界面 |
| [components/printing](../src/components/printing) | 通用打印面板、参数、队列状态、错误提示和打印宿主 |
| [useApplication](../src/composables/useApplication.ts) | 当前文件会话、活动标签、键盘、拖放、打开/关闭和窗口移交订阅 |
| [useAppSettings](../src/composables/useAppSettings.ts) | 设置加载/保存、系统主题监听与跨窗口设置同步 |
| [services](../src/services) | 文件字节 LRU 缓存；编辑完成前的等待协调 |
| [types](../src/types) | desktop.d.ts 声明 Window.localPreview，printing.ts 定义渲染器生命周期 |

共用契约按 [files.ts](../shared/files.ts)、[settings.ts](../shared/settings.ts)、[formats.ts](../shared/formats.ts)、[bridge.ts](../shared/bridge.ts) 拆分。[contracts.ts](../shared/contracts.ts) 保留公开聚合入口；打印、更新、Excel 草稿和代码外观有各自的契约文件。shared 不包含 Vue 组件，也不承担格式解析。

## 依赖关系与路径解析

当前依赖关系按职责区分，而不是把整个 components 目录当成同一层：

- 应用组件调用公共 composable、预览容器、设置和更新界面。
- PreviewTab 调用格式注册表；各格式组件复用 ui 控件、页码/浮窗等基础预览组件及公共工具。
- 通用打印宿主调用 PDF、Word、图片各自的 printing 入口；格式渲染器使用公共打印样式和接口。
- 设置界面调用 [text/settings.ts](../src/modules/text/settings.ts) 的懒加载入口。
- 主进程和渲染端共享数据契约，通过 preload/IPC 交互；格式解析仍留在各模块。

`@/` 对应 src/，`@shared/` 对应 shared/。[tsconfig.base.json](../tsconfig.base.json) 是 TypeScript/tsx/esbuild 的路径映射基础；[vite.config.ts](../vite.config.ts) 提供相同目录映射。主进程和测试入口的 esbuild 显式读取继承该配置的 tsconfig.electron.json。

模块内部通常使用短相对路径；跨目录可通过别名定位。PDF 搜索和语法 Worker 使用 `new URL(..., import.meta.url)`，由 Vite 生成 Worker 资源。别名是源码解析能力，产物中的 Node 入口不依赖直接执行带别名的 TypeScript。

公开入口按用途设置：模块 index.ts 用于预览注册；printing/index.ts 用于打印能力；text/settings.ts 用于外观设置。没有为每个目录强制建立聚合入口，以免将懒加载界面提前引入。

## 格式模块与注册

[modules/index.ts](../src/modules/index.ts) 汇总六个模块并按小写扩展名选择实现。[modules/types.ts](../src/modules/types.ts) 定义注册与界面契约：

| 字段或接口 | 用途 |
| --- | --- |
| id、extensions、component | 模块标识、扩展名及预览组件 |
| sourceComponent | 文件采用按需读取时的可选模块入口；PDF 复用既有组件与导航 |
| pageFit、toolbar | 可选的页面适配能力与格式工具入口 |
| closeFile(id) | 文件标签关闭时释放模块缓存；区别于闲置时卸载 DOM |
| PreviewProps | 文件、倍率和适配模式 |
| PreviewEmit | ready、error、update:zoom 等组件事件；模块通过 usePreviewTask 报告加载阶段 |

每个模块保留 index.ts 和 index.vue。较大模块将实现分到 components、composables、core、styles、workers、printing、tests；较小模块只设置当前需要的目录。

| 模块 | 内部划分与关键实现 |
| --- | --- |
| [Excel](../src/modules/excel) | core/editing 管理输入、选区、格式/查找/排序模型；core/formula 管理公式与引用；core/workbook 管理载荷、读写和布局。useEditor 协调草稿、事务、撤销和另存 |
| [PDF](../src/modules/pdf) | core 管理文档、尺寸、画布、队列和搜索索引；composables 组织预览/查询/批注；workers 执行模式搜索；printing 承担专用打印渲染与纸张示意 |
| [文本](../src/modules/text) | core 管理语法、安全标记、Markdown、公式和图表，usePreview 处理编码与预览；workers 执行语法分析；components 提供 Markdown 阅读和代码外观设置 |
| [Word](../src/modules/word) | usePreview 组织解析、分页、表格列宽与生命周期；core/outline 标记 DOCX 标题，useDocxNavigation 管理搜索与目录；printing 提供 DOCX 打印 |
| [PPT](../src/modules/ppt) | core/renderer 与 snapshot 组织幻灯片渲染及快照；index.vue 管理视口与分页 |
| [图片](../src/modules/image) | usePreview 管理解码、旋转、适配和视口；printing 提供图片输出 |

### PDF：阅读、搜索与会话批注

- **主要功能与职责。** PDF 入口组织连续阅读、自动单双页、目录、缩略图、旋转、演示和批注。core 持有文档缓存、页面索引、画布池与渲染队列，composables 分别管理视口、搜索和批注。页码定位与批注共用物理页坐标，显示布局由视口独立计算。
- **状态流转。** 文件载荷进入阅读文档租约，遇到加密文件先等待密码，解锁后建立页面索引并按可见行调度渲染。查询另开搜索会话，分批发布命中，取消或换词后按代次丢弃旧结果；异常保留已经取得的命中。阅读位置和批注随文件会话保留，标签关闭时释放文档租约及缓存。
- **实现边界。** 批注在会话内维护，用户可主动导出带批注的 PNG。阅读、搜索与打印使用各自的解析或渲染资源，按需读取和画布预算见下文。

### Excel：工作簿预览、编辑与副本

- **主要功能与职责。** 普通入口负责工作表、虚拟网格和公式栏，useGridInteraction 处理选区与剪贴板，useFind 管理查找替换。useEditor 统一处理单元格、格式、行列和工作表结构、排序筛选、撤销重做及另存。core/formula 处理受支持的公式计算与引用，core/workbook 处理工作簿布局和序列化。
- **状态流转。** 解析后的原始载荷作为基线，选区、修订和撤销记录写入文件会话的 excelDraft。区域或结构操作先验证完整结果，再提交并记录撤销项。草稿变化同步主进程的未保存标记；另存成功后按输出范围推进保存检查点，取消或失败保留草稿。标签卸载或窗口移交后从会话恢复。
- **实现边界。** XLSX 在 ZIP/XML 层修补，尽量保留未编辑的对象；XLS 使用旧格式读写和兼容性检查。CSV/TSV 副本只包含指定工作表或可见行，可见行导出保留完整草稿的未保存状态。大型 XLSX 入口按工作表、行段和列组读取主要数据，编辑与完整布局属于普通工作簿路径。

### Word：文档排版、目录与搜索

- **主要功能与职责。** usePreview 组织 DOC/DOCX 的渲染、适配、分页和表格列宽。DOCX 标题识别在 core/outline，useDocxNavigation 负责目录、搜索命中及正文定位。打印由 Word 的独立 DOCX 渲染器处理。
- **状态流转。** 读取后把文档渲染到 Shadow DOM，依据实际页面节点建立页码和定位关系。滚动同步当前页和目录项，目录或查询结果可反向定位正文。表格列宽随会话保存，卸载时清理滚动、尺寸观察及列宽交互。
- **实现边界。** 完整目录和全文搜索面向普通 DOCX 路径；旧 DOC 的解析保真与导航能力有限。大型 DOCX 入口按段落读取正文，标题级别用于内容组织，分页和完整页眉页脚属于普通排版路径。

### PowerPoint：幻灯片预览

- **主要功能与职责。** PPT/PPTX 入口组织连续幻灯片、页码跳转、缩放和适配，core/renderer 与快照逻辑负责各页内容。
- **状态流转。** 载荷解析后在隔离内容区建立幻灯片与页位，观察视口按需生成快照；跳页优先请求目标页，滚动同步页码。卸载时停止观察并清理渲染宿主。
- **实现边界。** 渲染能力随输入格式和对象类型而异。大型 PPTX 按演示文稿关系顺序抽取当前幻灯片的主要内容，复杂图形、母版与完整对象布局存在保真差异。

### 文本与代码：解码、阅读与定位

- **主要功能与职责。** usePreview 管理解码和编码选择。模块提供纯文本、JSON、代码和 Markdown 阅读，core 负责源码搜索、折叠、语法标记与 Markdown 清洗，语法 Worker 执行本地高亮。
- **状态流转。** 文件字节经选定编码转换为源码，界面按当前模式建立展示。切换编码重新解码；查询分批计算，跳行和选择命中可展开被折叠的目标行。语法分析结果与原始字符分离，标签关闭通过 closeFile 释放语法缓存。
- **实现边界。** 高亮超限可回退为纯文本。Markdown 在清洗后渲染，公式、图表及本地图片分别受预算与来源限制。大文本使用记录预览和稀疏索引，CSV/TSV 的格式归属仍为 Excel 模块。

### 图片：解码、视口与输出

- **主要功能与职责。** usePreview 管理解码后的尺寸、适配、倍率和旋转，模块界面提供 EXIF 查看和颜色取样。打印渲染器独立处理图片输出。
- **状态流转。** 浏览器解码时处理 EXIF 方向，加载完成后按实际尺寸计算适配；手动旋转基于已校正的图像，取样随旋转映射坐标。旋转与原始像素模式随文件会话保存，卸载时清理对象 URL 和窗口订阅。
- **实现边界。** 大图先探测尺寸，再通过受控来源解码并缩小画布，取样对应预览像素。解码与画布预算见文件范围一节。


Excel 的剪切引用检查先将两个端点归成几何边界，只有完整包含的引用才能随剪切移动；实际输出仍从原始端点坐标平移，以保留反向顺序与 `$` 标记。结构编辑按归一化的编辑轴调整范围后恢复原顺序，并对两个端点共同检查行列上限。useSourceRecords 切换工作表时同时重置起始行与列组，避免较窄新表继承无效列偏移；已完成读取的位置仍保留在文件会话中供卸载与移交恢复。

文本源码搜索由 [sourceSearch.ts](../src/modules/text/core/sourceSearch.ts) 按匹配行保存累计计数，选中结果时才展开该行的字符范围。JSON 按格式化后的显示文本搜索；[highlight.ts](../src/modules/text/core/highlight.ts) 在原字符范围上合并语法标记、普通命中和当前命中，不改写源码。[index.vue](../src/modules/text/index.vue) 在跳转远处结果前挂载对应虚拟窗口，再按命中文字的实际位置定位，支持长换行行；新查询、关闭与卸载使旧导航失效。Markdown 排版查询继续使用渲染正文的搜索流程。

`.log` 的 [LogFindAll.vue](../src/modules/text/components/LogFindAll.vue) 复用于普通与大型日志的可拖动查找浮窗，通过工具栏按钮或 `Ctrl+F` 打开；[logSearch.ts](../src/modules/text/core/logSearch.ts) 按记录页扫描，跨显示分段保留短尾串，按原行聚合匹配次数与首个命中位置，不跨物理换行。普通日志使用当前解码后的行，大日志另开只读来源会话、每次读取最多 100 条记录，沿用来源所有权和修改检测，不占用阅读会话的游标。全文计数与列表存储分别处理：最多保留 10000 个匹配行及每行约 240 字符的片段，界面每页挂载 50 项。查询、编码变化、关闭浮窗与卸载通过 AbortController 和代次取消旧扫描；完成、失败、取消后关闭搜索来源并释放预览任务保留。公共 RecordPreview 只提供搜索插槽、可选大小写匹配及记录定位，日志算法和结果组件留在文本模块。

DOCX 通过 docx-preview 的 parseAsync/renderDocument 流程渲染。[core/outline.ts](../src/modules/word/core/outline.ts) 在解析后的内存模型中标记段落大纲级别和继承的标题样式，显式正文级别覆盖标题样式，样式循环被截断；标题标签不覆盖原书签。目录按标记映射到 Shadow DOM，长目录按可见行挂载。[useDocxNavigation.ts](../src/modules/word/composables/useDocxNavigation.ts) 管理查找浮窗、定位与活动章节，目录开关存于 PreviewFile.view.word，和临时列宽一起随会话卸载/移交；查询与命中节点仅属于当前组件。卸载清理计时器、滚动/键盘监听和动画帧。

[utils/renderedSearch.ts](../src/utils/renderedSearch.ts) 提供字面匹配及跨文字节点的搜索标记，Word 与 Markdown 各自传入段落边界、排除区域和标记类。每个逻辑匹配保留全部显示片段，DOCX 当前高亮覆盖所有片段；清理仅合并原文字节点。打印仍从原始文件字节独立渲染，不复用预览搜索标记。

PDF 的 [PdfNav.vue](../src/modules/pdf/components/PdfNav.vue) 独立管理目录和缩略图。目录搜索栏位于独立条目滚动区域之外，自动章节定位以该区域为可见边界。展开控件使用无边框的右向/下向三角箭头及 aria-expanded；有无子级均预留相同宽度，避免通用图标按钮尺寸造成同级标题错位。目录项固定单行，标题在可收缩的独立文字区域显示省略号，页码不收缩；按钮 title 保留完整标题用于悬停提示，筛选和跳页仍使用原始标题与目的地。缩略图虚拟偏移包含画布高度、卡片装饰/页码与项间距，并计入顶部页数说明；画布不参与 Flex 压缩。列表关闭浏览器滚动锚定，避免占位高度变化反向移动视口。异步取页后再次检查节点是否仍挂载，任务结束时释放未成功交付当前节点的画布，防止失效绘制占用共享像素预算。

缩略图宽度改变前记录视口顶部所在页与卡片内相对位置，按缓存的原始宽高比同步重算全部高度及虚拟占位，nextTick 后恢复锚点并重新绘制。拖动过程中逐步应用同一入口，异步取得页面尺寸时也保留锚点；尺寸重置只释放位图，不丢失已取得的宽高比。卸载或离开缩略图页签后不再恢复滚动。

## 文件与状态生命周期

首页和文件预览窗口在导航前显示，使用设置中的主题背景。preload 在文档首帧前应用主题，并为首页启用 [index.html](../index.html) 中的静态卡片。首页完成配置初始化和事件订阅后，直接撤下卡片并显示可操作的界面。系统要求减少动态效果时停止转圈。

普通预览的窗口加载与文件准备并行，预览端通过 consume 等待该窗口的准备结果。App 持有一个 [预览加载卡片](../src/components/preview/PreviewLoadingCard.vue)，文件交付后沿用同一 DOM 节点和计时起点，卡片移到活动预览主体中并保持在窗口中央。耗时达到 3 秒时显示，达到 10 秒且活动请求可重试时提供重新加载。切换标签读取对应任务的起点，重试使用新的起点，卡片卸载时清理计时器。

窗口提前关闭时释放未交付文件。预览在首屏就绪前保留布局尺寸并隐藏正文，首屏就绪、需要密码或发生错误时撤下卡片。启动和就绪交接由渲染界面完成，构建与打包去除了原生辅助程序。


### 精确导航与阅读工具

PDF 的 `core/destination.ts` 保留并解析命名目标及 XYZ、FitH/FitV、FitR 等目的地，通过实际页面视口转换裁切框、固有旋转和临时旋转坐标，不采用目标中的倍率覆盖用户选择。usePreview 在提交目标后定位虚拟行与页内坐标；导航代次防止尺寸更新或旧刷新恢复覆盖新跳转。目录打开时才采集当前页面的视口阅读坐标，同页章节按位置选中；明确点击的选中项保持至用户滚轮或指针操作，避免滚动边界处无法顶齐目标导致误选。

目录比较坐标时将页面起点之前的阅读位置归到页首，避免短尾页或双页右侧无法顶齐视口时回退到上一页章节。内部目的地解析失败时返回空目标，保留当前页面；损坏引用或页面释放不向界面抛出未处理的 Promise 拒绝。

PDF 显式网页链接经 preload 的 external:open IPC 交给主进程，security/index.ts 校验可信主框架、URL 长度、控制字符与 HTTP/HTTPS 协议后调用 shell；沙箱 preload 不直接使用 shell。该入口不改变预览会话的网络请求拦截。

`core/outlineTitle.ts` 为目录书签补充标题校正：仅提取当前阅读页或点击目标页，复用有界 pageTextContent 缓存，按文字片段位置组成行，并对完整标题做 NFKC 与空白规范化。唯一匹配一至三行相邻水平标题时，按字体 ascent 得到标题顶部并换回 PDF 坐标；正文子串、多处同名、扫描页和不支持的文本方向保留原目的地。单页超过 20000 个文字项或 200000 字符时不做校正，标题限制 512 字符。目录保存当前会话的校正坐标用于滚动选中；导航与页内提取均可取消，后发点击、手动滚动及卸载使旧跳转失效，不覆盖用户倍率。

文本 `core/folding.ts` 使用本地语法标记屏蔽字符串、正则和注释中的结构字符，生成折叠区间；显示行映射保留源码行号，LineHeights 按可见行索引。折叠列表保存在 PreviewFile.view.text 中，仅属于内存会话。跳行与命中导航先展开目标祖先再挂载虚拟窗口。源码搜索延迟合并输入，按时间片统计匹配并在长行内部让出事件循环；每个查询与选中项都有取消信号，旧结果不能覆盖新查询。高亮每行最多保留 512 个普通匹配及独立当前命中，计数和定位保留全量结果。

Markdown 围栏折叠同时记录标记字符和长度，仅由同字符、长度不短于起始标记且无尾随内容的围栏关闭；块内不创建标题折叠，未闭合块延伸至 EOF。折叠语义通过现有 Markdown 解析器的代码块结果交叉验证。图片曝光时间仅将接近整数倒数的值显示为 1/n，其余保留有效小数秒，避免把 3/4 秒错误取整。

图片 `components/ImageTools.vue` 复用公共浮窗，`core/exif.ts` 在最多 1 MiB 的 JPEG/PNG/WebP 图片头中检查 TIFF 大小端、偏移、目录深度及条目预算。大图复用 source:open 已读取的头部，返回后不在主进程来源表额外保留；不开放图片任意字节范围读取。取色反向换算手动旋转和 CSS 尺寸，普通图片从已解码图像取一个像素，大图从现有预览画布取色；仅分配 1×1 取样画布，卸载清理指针、键盘监听及画布。

### 打开、加载与释放

1. [electron/files/index.ts](../electron/files/index.ts) 准备元数据、文件 ID 与来源路径，主进程维护窗口和任务引用。
2. useApplication 接收文件列表，选择活动标签；[PreviewTab](../src/components/preview/PreviewTab.vue) 在实际需要预览时请求字节，同一来源读取合并。
3. PreviewTab 通过注册表创建格式组件，组件报告 ready/error；原文件路径不作为应用历史持久化。内容区域由 preview-body 单独承载，加载提示以转圈图标与“正在加载资源…”居中覆盖，超过 3 秒显示耗时，达到 10 秒才显示重新加载入口；重新加载中止旧尝试并从零计时。加载及密码等待均不提供取消按钮，用户可直接关闭标签；内部阶段仅供任务管理，密码等待仍提示用户输入。位置随工具栏换行和沉浸模式自适应，不参与文档排版。首屏完成后移除提示，减少动态效果偏好下停止转圈动画。RecordPreview 切换分段、定位或查找后续记录时显示“正在加载资源…”，保留当前内容并显示耗时。关闭提示会取消当前读取并隔离迟到结果，保留当前分段和对应图片来源。后续读取失败只显示错误，用户可再次发起原操作。结束或卸载时释放计时器。
4. 切换标签保留已经开始的读取、解析和预览；未访问标签仍延迟加载。已完成后台预览由 previewResidency 按内存压力和最近使用顺序释放，不再固定两秒卸载；当前标签、首次加载及持有异步工作租约的分段/图片请求不淘汰。在途编辑事务完成后再次检查活动状态，重新激活则保留。淘汰同时释放预览 DOM、该文件字节和模块缓存，当前视图与 Excel 草稿仍保存在 PreviewFile.view。
5. 标签关闭触发模块 closeFile、字节缓存和主进程引用释放；最后使用者退出后清理路径、密码与未完成读取。

[usePreviewLoad](../src/composables/usePreviewLoad.ts) 统一读取、排队、解析、渲染、等待密码、就绪与失败状态。每次加载使用独立 token 和 AbortController；模块通过 [usePreviewTask](../src/composables/usePreviewTask.ts) 捕获当前任务，报告阶段且不能更新后续重试。缓存命中也等待模块 ready，不再把已有字节等同于已完成解析。ready 后等待两帧再结束加载；切换时保留任务和计时，重载、关闭及移交确认后的来源卸载中止旧任务。后台完成后在重新激活时恢复滚动位置；淘汰期间的缓存释放结束后才允许同文件重新加载，避免旧清理删除新缓存。分段/图片请求用 PreviewTask.hold 租约保护自身，旧任务归还租约不能影响新任务。加载阶段与计时不写入视图或偏好。

[previewResidency](../src/services/previewResidency.ts) 每个渲染窗口独立登记预览，以最近激活顺序淘汰后台已完成内容。每窗口软预算 256 MiB，包含 2 MiB 基础估算、文件字节乘以模型系数、最多 20000 个 DOM/Shadow DOM 元素和图片/画布 RGBA 像素成本；按需来源只计已挂载片段，不按磁盘文件总大小收费。每 5 秒、活动切换、加载/租约完成及窗口聚焦时检查；Chromium JS 堆超过其上限的 85%（且超过 64 MiB）时主动释放可淘汰预览。预算与堆读数不覆盖全部原生解码、Worker、共享缓存或进程内存；当前或在途工作可暂时超预算。最后一个标签注销后停止监测，不跨窗口清理其他预览。

[previewTasks](../electron/files/previewTasks.ts) 校验窗口的来源文件引用与任务 token，提供读取取消和应用级表格解析队列（一个活动任务，最多 256 个登记任务）。读取继续复用 files/index.ts 的同文件在途任务，每个消费者独立取消；最后消费者退出才中止实际读取，取消后的重试不会复用旧读取。已声明的标签移交目标在确认前可使用受控来源引用；移交失败仍保留来源。窗口关闭、主框架重新导航/重载或渲染进程退出会清理读取与队列登记。

Excel 模块的 [workbookClient](../src/modules/excel/core/workbook/workbookClient.ts) 先申请解析名额，再启动独立 [workbook.worker](../src/modules/excel/workers/workbook.worker.ts)，调用原有数据/样式解析。Worker 只接收缓存字节的独立副本，避免转移缓存或编辑源缓冲区。结果包含基础工作簿和 [previewModel](../src/modules/excel/core/workbook/previewModel.ts) 的可克隆显示数据（样式、富文本、行列尺寸、图片与锚点），界面不重建 ExcelJS 工作簿。完成、失败或取消后终止 Worker 并释放名额，编辑后的工作簿重新安装沿用同一入口；其他编辑计算与输出尚未整体后台化。旧 XLS 与 TSV 同样沿用已有解析逻辑走该通道。

单元格与样式结果按每批最多 2048 项传递，界面接收后让出事件循环并确认，Worker 收到确认才发送下一批，避免一次性克隆完整工作簿阻塞界面或堆积消息。解析器内部 ZIP/共享字符串表不传回界面；显示所需值已在单元格中，导出仍从受保护的源字节重建。图片字节转移独立显示缓冲区，取消时丢弃未完成的结果并清理确认计时器。

PDF 待加载文档增加独立取消订阅，最后一个使用者关闭时销毁在途文档任务，其他使用者不受影响。密码等待使用侧边小提示，避免中央卡片挡住输入；关闭标签可结束等待。Word/PPT 等现有解析器在异步边界检查取消、卸载后释放宿主；其不支持中断的同步内部调用仍不能被强制打断，不代表所有格式已经后台化。

视图状态包括倍率、适配、滚动、编码、临时列宽、工作表、PDF 阅读位置和批注。Excel 草稿及撤销快照同样保存在内存中，组件卸载不等同于丢弃草稿。

### 跨窗口移交

[transfers.ts](../electron/files/transfers.ts) 使用导出、插入/接受、移除来源的限时事务。导出前等待 [pendingEdits](../src/services/pendingEdits.ts) 中的操作完成；目标确认前保留来源引用。失败、取消或目标关闭不会提前删除源标签。

后台标签导出采用已保存滚动状态，避免 display:none 的零尺寸/零滚动覆盖阅读位置。跨渲染进程不搬迁 Worker、DOM 或已打开的来源 token：目标创建自己的任务，确认移交后来源卸载并中止旧任务，继续沿用应用级解析并发限制和窗口所有权校验。该过程会重新解析在途文件，与同窗口切换保留原任务不同。

### 主动另存与导出

Excel 副本通过 [excelCopy.ts](../electron/files/excelCopy.ts)，批注 PNG 通过 [pdfExport.ts](../electron/files/pdfExport.ts) 校验并写入；来源路径和别名受到保护。[activeOutputs.ts](../electron/files/activeOutputs.ts) 跟踪在途输出，[modifiedFiles.ts](../electron/files/modifiedFiles.ts) 协调未保存状态。应用关闭和更新重启使用这些状态防止中断编辑或输出。

### 资源管理

资源预算分布在文件字节缓存、PDF 文档/画布/文字缓存、语法 Worker 和 Excel 草稿中。它们不是整个应用进程内存的硬上限，活动任务和解码后的资源可能存在额外占用。

### 文件范围与记录预览

[shared/fileSource.ts](../shared/fileSource.ts) 定义来源种类、记录页契约和路由阈值。files/index.ts 在元数据与实际加载阶段重查大小、图片头，超过对应阈值返回 `PreviewFile.source`，不读取完整字节。支持按需的格式取消原先 5/100 MiB 准入门槛；完整缓冲区读取仍有 128 MiB 分配预算，打印的字节入口与源文件预览入口明确区分。source 元数据和逻辑位置只存在内存中，不进入设置。

[electron/files/sources.ts](../electron/files/sources.ts) 持有只读文件句柄，校验窗口所有权、在途移交与随机会话 token。读前/读后校验文件大小、时间戳、设备与 inode；记录请求即使命中内部读取缓冲也重新验证来源。range 接口单次最多 1 MiB，全应用最多 8 个实际读取，等待队列最多 256；记录扫描全局依次执行，最多 128 个来源会话且每窗最多 16 个。记录解析每次只消费小块数据并在异步 I/O 处让出主进程事件循环。关闭、取消、重载或渲染进程退出释放句柄、流与会话。

格式算法保留在所属模块：文本 `core/fileRecords.ts` 解码 UTF-8/UTF-16/GB18030，识别 CSV 引号与跨行记录，超长文本按约 32 KiB 分段，维护最多 32768 个稀疏定位点；Excel `core/workbook/fileSource.ts` 逐工作表读取 XML，只保留当前列组和所需共享字符串；Word `core/fileSource.ts` 提取正文段落与继承标题级别；PPT `core/fileSource.ts` 按演示文稿关系顺序选择幻灯片。跨格式 XML 与关系工具在 shared，段落抽取在 src/utils，公共 UI 位于 RecordPreview/useSourceRecords；App 不包含格式解析分支。

[sourceArchive.ts](../electron/files/sourceArchive.ts) 通过 yauzl 的随机访问接口读取 ZIP 目录与选中条目，避免整个压缩包或无关附件进入内存。完成读取的条目校验实际长度与 CRC；未完整扫描的条目不宣称已完成完整性校验。每次记录请求累计解压 256 MiB，PPTX 单条目 32 MiB；目录最多 20000 项（PPTX 4000），名称 4 MiB；元数据 4 MiB、内嵌图片 16 MiB。XML 拒绝 DTD，深度最多 256、单文字/标签最多 1 MiB；单元格/共享字符串、单行与缓存也有实际拒绝和释放预算。按需模式省略的样式、布局、编辑与输出能力在模块界面说明。

PDF 搜索由 core/searchSession.ts 创建独立 Worker、PDFDocumentLoadingTask 与范围来源，不复用 docCache 的阅读文档或错误回调。每 16 页或累计读取达到 32 MiB 时销毁当前批次，下一页在新会话继续；原有单对象 16 MiB 和每会话 128 MiB/动态份额限制保留。每个渲染窗口最多一个搜索解析器，替换查询先等待旧会话释放。正常销毁等待 PDF.js 结束，异常范围请求导致其终止确认无法返回时，最多等待 1500 ms 后销毁 PDFWorker 包装并 terminate 明确持有的原生 Worker，关闭只读来源；加载和提取也响应取消信号。密码只读取当前文件内存中的解锁状态，不落盘。

usePdfSearch 继续按页缓存规范化文字，但不让搜索内容进入阅读文档的文字缓存；字符串按页数/字节 LRU 淘汰，单页超过缓存预算时不驻留。命中页码与字符位置使用一个列表发布，保留既有 50000 命中上限；异常和完成时均提交尚未发布的结果。查询代次阻止取消或换词后的迟到结果回填；错误只写搜索浮窗，不发送预览 error。命中高亮与定位分离：只有主动选择新命中时请求自动滚动，正文重绘只更新标记；翻页、目录、滚轮或指针阅读取消未完成的搜索定位，不清空结果。

PDF 的 [fileRange.ts](../src/modules/pdf/core/fileRange.ts) 适配 PDFDataRangeTransport，关闭自动预取与流式全量下载，单对象最多 16 MiB、分批读取最多 1 MiB；唯一读取范围按 64 KiB 块计费，服从 128 MiB 与动态跨窗口字节预算的较小值。范围来源跟随文档缓存租约释放，读取失败进入正常错误/重试状态。原有页面/文字/画布预算继续生效；范围字节计费不是 PDF.js 全部内部对象的内存上限。

图片头探测在 image/core/dimensions.ts；大图经受控 `preview://local/__source/` URL 读取，协议请求还核验发起窗口与来源引用。源内容不映射任意磁盘路径、不缓存落盘；Office 图片必须先出现在当前记录页的资源列表中。SourceAsset 靠近视口时解码，离开视口释放画布；大图缩小到 600 万、内嵌图到 100 万像素，窗口总画布 2400 万，解码前拒绝超过 6400 万像素或无法识别尺寸的图片。解码与表格解析共用主进程重任务名额。浏览器原始解码面仍可能高于缩小画布占用，尚非分块图像解码器。

代表性实现入口包括 [fileContentCache](../src/services/fileContentCache.ts)、[PDF canvasPool](../src/modules/pdf/core/canvasPool.ts)、[PDF workQueue](../src/modules/pdf/core/workQueue.ts)、[pdfResources](../electron/files/pdfResources.ts)、[syntaxClient](../src/modules/text/core/syntaxClient.ts) 与 [useEditor](../src/modules/excel/composables/useEditor.ts)。

## 通用打印链路

1. FilePrintButton 或格式工具调用主进程打开独立 PrintPanel。
2. [printing/window.ts](../electron/printing/window.ts) 管理文件汇入和预览联动；[usePrintQueue](../src/components/printing/usePrintQueue.ts) 管理当前窗口的参数、勾选、顺序、进度和失败状态。提交时冻结批次快照。
3. [printing/index.ts](../electron/printing/index.ts) 保留任务与来源引用，创建或复用隐藏渲染窗口，分配任务 token。
4. [PrintView](../src/components/printing/PrintView.vue) 消费任务，按格式加载渲染器。PDF、DOCX 和图片各自实现 [PrintRenderer](../src/types/printing.ts) 的 render/dispose。
5. 渲染完成后带 token 报告 ready，主进程校验任务身份。Windows 下默认走 [nativeWinPrint.ts](../electron/printing/nativeWinPrint.ts) + [winSpooler.ts](../electron/printing/winSpooler.ts) 原生提交：先以 `printToPDF` 生成精确版面 PDF，经 IPC `print:rasterize` / `print:raster-page` / `print:raster-done` 在隐藏渲染窗口中用 pdfjs-dist 光栅化为临时 PNG（存放在系统临时目录 `mfb-print-v2-<配置目录摘要>/job-*`，与 job.json 共用任务目录），再通过内置 .NET `PrintDocument` 携带精确 Win32 `PaperSize.RawKind`、`PaperSource.RawKind`、`Copies`、`Duplex`、`Color` 和 `Landscape` 提交。勾选“使用系统打印对话框”或非 Windows 平台时回退至 `webContents.print({ silent })`。
6. 打印机能力与纸盒由 [capabilities.ts](../electron/printing/capabilities.ts)（有效结果会话级缓存、错误短缓存 10 秒、默认跳过常见虚拟打印机并保留手动刷新）通过 `winSpooler.queryWindowsPrinterRaw`（`-EncodedCommand` 调用内置 .NET）读取 `PrinterSettings` 与可选 `PrintCapabilities` XML，并经 [parseCapabilities.ts](../electron/printing/parseCapabilities.ts)（`saxes` 解析）合并纸盒、已装纸张（`MediaSizeLoaded`）、支持纸张、彩色与双面能力。IPC 通道 `print:capabilities` 通过 `trusted(event)` 校验。
7. 窗口卸载调用 dispose 并清空宿主；PDF 取消渲染并释放文档/画布，图片释放对象 URL。失败、超时和来源关闭中止原生提交并进入对应清理路径。

[printTemp.ts](../electron/printing/printTemp.ts) 按配置目录隔离任务，单页 PNG 至多 32 MiB，累计 254 MiB，另预留 2 MiB 给 UTF-8 任务 JSON，写入前计费并拒绝重复页。任务结束和退出时清理，删除失败会在下次任务前重试，仍被占用则拒绝新任务。启动时只回收本配置专用目录中符合命名约定的任务文件，不递归删除其他内容。该上限仅针对每项任务的临时文件。

打印面板按设备切换同步清除旧纸盒和能力，屏蔽过期响应并锁定提交。同一设备的在途检测共享请求。静默提交前重新查询实体设备，自动模式仅在唯一匹配时绑定纸盒，多匹配或无充分信息时交给驱动。手选失效、已知冲突时拒绝静默提交。原生脚本只按明确的 ID 或无 ID 时的唯一同名纸盒匹配，失败时终止，系统对话框由用户自行确认。

打印面板按 WebContents 保存 5 秒的打印机名称快照，能力查询未命中、过期或手动刷新时重新枚举。提交时的实时枚举和原生驱动复查独立执行。文件列表、主题和设备枚举并行，首批文件尚未返回时不显示空队列。检测期间仅锁纸盒和提交，颜色与双面仅在驱动明确否定后回落，逐文件记录提示。

[PaperPreview.vue](../src/components/printing/PaperPreview.vue) 在连续两次动画帧回调后按格式加载示意。PDF 直接动态导入格式组件，使用带取消令牌的读取和文档租约，大 PDF 沿用范围来源与预算，切换文件时取消任务并释放文档。图片使用对象 URL 或受控来源，DOCX 只显示纸张示意。关闭窗口继续释放文件引用和渲染资源。

公共打印界面不负责格式解析。打印面板采用单文件/批量 Master-Detail 自适应布局：视口高度严格锁定在 `100vh` 内，多文件时左侧队列仅文件列表内部滚动并按 40 条分页懒加载，右侧仅渲染当前选中文件的单个预览；打印机栏用单行摘要展示检测结果，正常态不占提示条，仅异常（`warn`）时显示带快捷修复动作的告警条；[PrintOptions.vue](../src/components/printing/PrintOptions.vue) 将高频 6 项（纸张、纸盒、份数、方向、颜色、单双面）直显，页码按需展开，低频项（缩放、页序、系统打印对话框）收纳进「更多选项」。PDF 的 [printing 入口](../src/modules/pdf/printing/index.ts) 还提供栅格计划与纸张预览；[Word](../src/modules/word/printing/index.ts)与[图片](../src/modules/image/printing/index.ts)提供各自的输出实现。打印设置不再为只读尺寸清单额外扫描前 40 页，所选纸张、方向和缩放仍通过设置及排版示意显示。PDF 输出使用打印专用分辨率和裁切预算，与阅读倍率和画布布局分开。

打印状态区分取消、失败与已提交系统队列；系统接受任务不等于已实际出纸。

打印控件复用公共输入状态变量，明暗主题分别区分可编辑与禁用状态；局部聚焦阴影继续保留。文件阅读内容区使用 stage 主题变量，浅色值为 #DCE2EA，不由输入配色覆盖。

打印列表跟随当前预览窗口，在未被阻止的 close 事件中立即清除引用，closed 再作身份核对；不能将“尚未销毁但正在关闭”的窗口继续用作文件预览目标。关闭取消时保留原目标。并排布局等待全屏/最大化结束后也核对两侧窗口身份，避免迟到操作恢复旧窗口引用。

## 专属服务

[electron/exclusive](../electron/exclusive) 在主进程验证 MFB1 格式的 Ed25519 签名 KEY，仅接受已登记的产品、方案和功能字段。输入长度上限为 4096 字符，不执行输入中的代码或地址。激活信息由 Windows safeStorage 加密保存于应用设置目录，并在首次查询、激活或清除时惰性读取并单次验签；当前进程的服务状态固定，更改或清除 KEY 在重启后生效。首页在可交互后异步查询专属状态，预览窗口不额外查询欢迎动效。

客户端只包含 shared/exclusiveKey.ts 中的公钥。npm run exclusive:key -- init 为签发工具初始化本机 Windows 保护的私钥，默认存放于当前账户 AppData 的 MagicFileBoxIssuer 目录，不在仓库内；issue --subject user-id --out file.txt 签发 KEY。私钥不进入 Git 或安装包，Windows 保护的私钥文件依赖当前账户和机器，迁移或重装前需要保留可恢复的签发环境。当前方案离线、不绑定设备，KEY 可以转发，没有在线撤销机制；它用于确认签发来源，不能保证客户端无法被修改。

## 设置、更新与安全

托盘右键“设置”恢复并聚焦主页（必要时创建），发送 settings:open 单向事件。preload 的 onOpenSettings 提供订阅与解绑，useApplication 在初始化偏好前登记监听，卸载时释放；沿用原设置组件和保存流程，不恢复其他隐藏/最小化的预览窗口。

[settings/index.ts](../electron/settings/index.ts) 持久化白名单设置，[shared/settings.ts](../shared/settings.ts) 提供默认值和归一化。主进程广播设置变化，渲染端订阅应用；文件路径、密码、查询和编辑草稿不在设置中。

[SettingsPanel.vue](../src/components/settings/SettingsPanel.vue) 将外观、窗口与文件、打印、软件更新、专属服务连续排列在右侧内容滚动区，左侧导航只定位对应组首。弹窗外层不滚动，标题和底部说明固定；末组保留足够高度以支持组首定位。滚动与 ResizeObserver 同步当前分组，卸载时断开观察；导航位置仅保留在当前弹窗会话中，重新打开从外观组开始。代码外观编辑器仍通过文本模块入口懒加载，打开时禁用父弹窗，关闭后恢复入口焦点。

[windows/homeOnOpen.ts](../electron/windows/homeOnOpen.ts) 管理打开文件后的主页行为：openHomeAction 为 ask（默认）、tray 或 keep，与 closeAction 独立。主进程在预览窗口加载完成、预览添加文件或 Markdown 本地链接交付后调用；整批一次决策，并发调用共用在途询问。直接带文件参数启动时，主进程先注册轻量 IPC 服务并立即通过 `servicesReady` 与 `enqueue(args)` 创建并加载预览窗口（不等待主页 `loadURL`）：在 `tray` 模式下若存在可打开文件则仅创建托盘图标而延迟创建主页，直至用户通过托盘“显示窗口”/“设置”或空参数第二实例唤醒；若全部启动文件打开失败或取消多文件选择，则回退创建可见主页；在 `keep`/`ask` 模式下在预览创建后以后台非抢占焦点方式补建主页。`second-instance` 与 `open-file` 携带文件时仅等待 `servicesReady` 并串行排入 `openQueue`，不阻塞于主页加载。只对仍可见的主页隐藏或询问（`ask` 首次直开按需补建主页后询问），未勾选记忆不持久化，退出中或询问期间设置已变更时放弃旧决策。取消选文件、取消多文件模式和整批初始读取检查失败不触发；模块后续解析报错仍由预览显示，不作为隐藏决策的依据。

[updates](../electron/updates) 包含更新状态机、electron-updater 驱动和重启协调。更新使用独立网络 session；下载与校验后，RestartCoordinator 检查窗口、未保存修改、在途输出和打印等状态。取消或失败解除界面冻结，普通退出不自动安装。electron-updater 与 builder-util-runtime 只在首次检查或下载更新时读取，启动阶段仅保留轻量驱动包装；检查、下载、取消和安装仍转发到同一驱动实例。当前源码采用匿名 GitHub Release 源，没有私有仓库认证通道；更新可访问性取决于发布源，版本比较不执行降级。

UpdateCenter 通过 [releaseNotes.ts](../src/components/updates/releaseNotes.ts) 将更新源的 HTML 说明转换成纯文本：DOMPurify 仅保留分行所需的结构标签、移除全部属性及主动内容，再按段落和列表生成换行与条目标记。设置和更新通知复用同一转换，最终仍通过 Vue 文本插值显示，不插入远程 HTML 或加载其中的资源；普通文本和多版本说明同样适用。

构建与更新使用 Linn924/magic-file-box 的 GitHub 发布源，产物校验检查发布源配置。仍内置旧更新地址的安装可从当前发布页手动下载安装包以切换更新源。

[security/index.ts](../electron/security/index.ts) 提供非持久预览 session、本地协议映射与 IPC 来源检查。窗口启用 sandbox/contextIsolation，拒绝任意导航、webview 和新窗口。文档内容访问网络受限，明确点击的受控外链由系统浏览器打开。Markdown 链接、图片、导出、另存和打印仍各自复查来源与参数。

## 样式与交互组织

[styles/core.css](../src/styles/core.css) 是窗口首屏样式入口（reset → tokens → base → states/toolbar/popups），[styles/preview.css](../src/styles/preview.css) 随 [PreviewWorkspace.vue](../src/components/preview/PreviewWorkspace.vue) 仅在 `?preview=1` 窗口加载，首页与设置样式分别随 [HomeView.vue](../src/components/app/HomeView.vue)、[SettingsPanel.vue](../src/components/settings/SettingsPanel.vue) 按需引入，打印面板样式位于 [print-panel.css](../src/components/printing/print-panel.css)。格式样式由各模块异步组件（`index.vue` 与大文件组件）按需引入，不再在模块注册入口静态捆绑；[src/main.ts](../src/main.ts) 直接按窗口模式动态挂载对应界面（`?preview=1` 并行预加载 PreviewWorkspace），[UpdateNoticeHost.vue](../src/components/updates/UpdateNoticeHost.vue) 保留轻量更新状态与通知监听，收到通知后再懒加载完整更新组件。tokens 定义明暗主题变量，app 管理首页、标签及沉浸布局，components 管理公共操作栏、预览、状态与设置。

文件迁移保留了原级联顺序。Word/PPT 内容隔离于应用主题；表格已有样式和图片本身颜色不由全局暗色主题改写；`Settings.softDarkPaper`（默认开启）在黑夜模式下对预览区的 PDF/Word/PPT 纸面与 Excel 未着色单元格做轻度降亮柔化（打印/导出与已着色单元格保持原色）。全站按钮、标签、目录与列表项统一复用 `--hover-bg` / `--active-bg` / `--row-hover` 与柔和的 `--hit-bg` / `--paper-hit-bg` 搜索高亮语义变量。字体、CSS 和尺寸改变可能影响虚拟行高与阅读锚点，相关处理仍属于各模块。

base.css 为普通按钮提供居中的 Flex 内容区和一致行高；固定高度的操作按钮不再叠加挤压文字的上下内边距。导航及菜单显式保持左对齐，长工作表和打印文件按钮在内部文字容器省略。关闭和标签添加按钮复用 ToolbarIcon，避免字符图标的字体基线差异。tokens.css 定义明暗输入底色、边框与下拉箭头；原生 input/select/textarea 按自身可用、readonly 和 :disabled 状态计算 --field-bg/--field-border/--field-text，模块只引用状态变量，禁用 fieldset 的后代也采用相同状态。单行字段上下内边距对称，下拉箭头位于垂直中心；多行内容保持原编辑行高。

[PopupTransition](../src/components/ui/PopupTransition.vue) 包装实际 v-if 节点，设置、代码外观、公共 PreviewPanel 与 Excel 编辑/确认弹窗采用 240 ms 展开、180 ms 收拢。popups.css 用中心裁剪产生两像素细线，再展开/收拢到中心点，不改变实际布局测量与浮窗位置；离场节点在保留动画的同时设为 inert/aria-hidden，动画取消或结束时还原，现有关闭回调和资源释放仍按原生命周期执行。通知采用 220 ms 水平滑动与高度收拢，通知容器同步调整间隔，避免余下卡片突然跳位；横向裁剪防止临时水平滚动条。prefers-reduced-motion 简化动画，不保留不可见遮罩或动画计时器。

PreviewPanel 将浮窗挂到所属标签的 floating-tools 层，支持标题栏拖动与右/左/下/右下角拖拽缩放（受预览可视区域边界约束，且支持日志查找全部列表随高度自适应展开），位置与查询保留在会话中。TabStrip 测量固有标签宽度，分别处理未溢出和有横向滚动条的布局；沉浸与演示隐藏整条标签区域。

PDF 目录自动揭示选中项时只调整条目滚动区域，并在上下边缘保留 4 CSS px，避免非整数缩放的像素舍入裁掉选中行或连带滚动父区域；nextTick 后复核选中键，放弃过时定位。

缩略图主动选择通过 activateThumb 记录本次目标页，current 同步收到相同目标时不再滚动侧栏；下一次不同的正文导航仍按需揭示当前项，仅调整被遮挡的边缘，过高卡片对齐顶部。鼠标按下阻止默认聚焦滚动，激活时用 preventScroll 聚焦；Enter 和 Space 复用同一入口，不取消正文跳页或缩略图绘制。

[usePreviewNotice](../src/composables/usePreviewNotice.ts) 在 PreviewTab 提供按文件隔离的提示登记：格式模块只报告具名文本，模块卸载按所有者撤销，重复文字合并。当前且已就绪的文件通过 Teleport 将 [PreviewNotices](../src/components/preview/PreviewNotices.vue) 放到 App 的右下角 [NotificationStack](../src/components/ui/NotificationStack.vue)，不参与工具栏和正文排版。Word/Excel 版式警告、RecordPreview 大文件模式、缩小图片说明、JSON 降级/部分高亮和 PDF 打印限制使用该入口；操作错误、密码、查询反馈和 XLS 另存风险确认保留原位置。

手动关闭按提示键与文字记录在 PreviewFile.view.dismissedPreviewNotices 中，最多 64 项，只在内存会话保留；切换、压力淘汰与移交沿用，重新打开文件产生新会话。不同新提示可再次显示，条件消失后移除对应信息。关闭按钮获得过焦点时返回当前 preview-body，preventScroll 保持阅读位置。预览与更新通知共享排列容器，窄窗口可滚动，避免两个独立 fixed 卡片重叠；设置、沉浸、重启准备及 PDF 演示期间隐藏，不写偏好或路径历史。

Settings.notificationDuration 仅接受 always/5s，缺省与旧配置回退为 always，沿用设置白名单、磁盘保存和窗口广播。App 提供通知策略，[useNotificationTimeout](../src/composables/useNotificationTimeout.ts) 供预览及浮动更新通知复用；设置面板内的更新中心不定时关闭。5s 模式在通知可见且无悬停/键盘焦点时计时，设置/沉浸隐藏和页面不可见暂停，恢复后重新给予 5 秒；模式或消息内容变化重建计时，组件销毁清理计时器和可见性监听。关闭仅调用消息的关闭回调，不调用任务取消或更新安装接口。

两类通知复用 [NotificationCloseButton](../src/components/ui/NotificationCloseButton.vue)：28×28 按钮与居中 16×16 SVG，避免文字乘号的字体基线偏移。NotificationStack 与预览目标层显式透明，外围 16 px 内边距容纳卡片阴影，只有卡片接收指针，间距可点击到阅读内容。

PreviewTab 的 idbar 提供 badge 和 file-details 目标；格式组件通过既有 Teleport 机制报告语言、统计或尺寸，语言标签替代扩展名的可见回退。文本/图片原底部状态栏移除，Excel 行列数移至顶部，保留底部页码、工作表和分段导航。顶部信息保持单行，宽度受限时省略并保留悬停文字，不把格式分支放进 App。

PreviewTab 进入沉浸全屏时保存阅读状态，保持当前显示模式和倍率；退出时恢复进入前的模式、倍率及滚动位置。PDF 的自动单双页继续按可用宽度和页面尺寸判断，演示模式仍由 PDF 模块独立强制单页整页适配。

## 构建、产物与验证入口

| 源码或工具 | 产物与用途 |
| --- | --- |
| [build-electron.ts](../scripts/build-electron.ts) | esbuild 将 main/preload 及大文件按需解析入口打成带名称压缩的 electron-dist/main.cjs、preload.cjs 与按需加载的 sourceProviders.cjs，同时外置 electron、electron-updater 与 builder-util-runtime |
| [vite.config.ts](../vite.config.ts) | 编译 Vue、CSS、动态导入和 Worker，产物进入 dist/ |
| [copy-assets.ts](../scripts/copy-assets.ts) | 将 PDF 离线字体、CMap、WASM 资源与许可说明放入 dist/ |
| [icon.ts](../scripts/icon.ts)、[associations.ts](../scripts/associations.ts) | 图标与 NSIS Open With 注册资源 |
| [package.json](../package.json) | 脚本入口、版本与 electron-builder 配置；安装包在 outputs/release/ |
| [tests/run.ts](../tests/run.ts) | 基础/模块单测选择与 Electron 测试入口编译 |
| [release.yml](../.github/workflows/release.yml) | Windows 发布构建及已有发布附件的完整性检查 |

运行资源编译、安装包生成、发布和真实安装是不同阶段。命令、影响矩阵和产物校验方法集中在 TESTING，执行授权见 DEVELOPMENT；dist/、electron-dist/、.test-build/、work/、outputs/ 不属于产品源码。

## 扩展与定位入口

新增格式的接入点是模块 index.ts/index.vue、modules/index.ts 注册表和 shared/formats.ts 扩展名集合；可选工具栏与缓存释放通过 PreviewModule 接入。格式组件、核心逻辑、样式和断言分别跟随模块，公共测试注册位于 tests/electron.entry.ts 与 tests/run.ts。

打印能力另由 printing 入口提供，并在通用 PrintView 和主进程支持范围中接入；仅增加预览注册不会自动获得打印能力。新增桥接能力同时涉及 shared/bridge.ts、preload、主进程来源/参数校验与渲染调用。

查找界面问题从对应组件与 composable 开始，格式保真问题从模块 core 开始，窗口/文件所有权问题从 electron 开始。源码路径链接指向当前实现；既往迁移与验证结果只记录在 [CHANGELOG](CHANGELOG.md)。
