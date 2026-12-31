# 架构说明

magic file box 是采用 Electron、Vue 3、TypeScript 和 Vite 的 Windows 桌面只读预览与打印应用。本文记录当前模块职责、状态流转、接口与实现边界；开发规则见 [DEVELOPMENT](DEVELOPMENT.md)，验证方法见 [TESTING](TESTING.md)，功能说明见 [README](../README.md)，未实施方向见 [BACKLOG](BACKLOG.md)。

## 运行分层与入口

```mermaid
flowchart LR
  R[Vue 渲染窗口] <-->|localPreview| P[preload 桥接]
  P <-->|IPC| M[Electron 主进程]
  M --> F[只读文件读取与所有权]
  M --> W[窗口、托盘与系统打印]
  M --> U[独立更新会话]
  R --> K[PDF、代码语法与表格解析 Worker]
```

| 入口 | 实际职责 |
| --- | --- |
| [electron/main.ts](../electron/main.ts) | 初始化应用、协议、设置与各服务，处理文件打开、窗口创建、托盘、第二实例及退出 |
| [electron/preload.ts](../electron/preload.ts) | 通过 `contextBridge` 暴露 `localPreview`，将受控操作与事件映射到 IPC |
| [src/main.ts](../src/main.ts) | 按窗口参数直接挂载对应界面，安装全局无边框悬浮提示 [tooltip.ts](../src/services/tooltip.ts) |
| [src/App.vue](../src/App.vue) | 组装首页、标签栏、预览工作区、设置、语言映射弹窗与右下角通知栈 |
| [shared/bridge.ts](../shared/bridge.ts) | `DesktopBridge` 跨进程接口类型 |

窗口共用 `preview://local/index.html`：无参数为首页，`?preview=1` 为文件预览，`?print-panel=1` 为打印设置，`?print=1` 为隐藏打印渲染。渲染端无 Node 文件系统权限，所有本地读取通过文件 ID 和主进程所有权校验完成。

## 目录职责与公共状态

```text
magic-file-box/
├─ electron/                 主进程与 preload
│  ├─ files/                 只读校验、所有权、按需读取、跨窗口移交与队列协调
│  ├─ windows/               全屏等窗口能力
│  ├─ settings/              白名单设置持久化
│  ├─ security/              本地协议、非持久 session 与 IPC 来源校验
│  ├─ printing/              打印队列、设置窗口、能力查询与原生静默提交
│  └─ updates/               更新状态机、驱动与重启协调
├─ shared/                   跨进程契约、格式注册与语言映射校验
├─ src/
│  ├─ components/            app、ui、preview、settings、updates、printing
│  ├─ composables/           应用会话、设置同步、通知与加载状态机
│  ├─ services/              文件缓存、预览驻留与全局自定义悬浮提示
│  ├─ utils/                 纯计算、渲染搜索与安全 DOM 工具
│  ├─ styles/                主题变量、基础样式与按需加载模块样式
│  └─ modules/               word、text、excel、ppt、pdf、image
├─ scripts/                  构建、图标/关联生成与发布校验
├─ tests/                    公共执行器、后台窗口隔离与专项测试
└─ docs/                     开发规则、架构、测试、计划与更新记录
```

| 位置 | 核心组件与职责 |
| --- | --- |
| [electron/files](../electron/files) | 只读校验、所有权、按需读取、[navigation.ts](../electron/files/navigation.ts)（同目录枚举、无句柄外部变更检测与 `memoryFiles` 压缩包内存虚拟文件注入）、跨窗口移交与队列协调 |
| [components/app](../src/components/app) | [HomeView.vue](../src/components/app/HomeView.vue)（5 个核心格式大类悬停与总数入口）、[FormatsDialog.vue](../src/components/app/FormatsDialog.vue)（63 种格式检索弹窗）、[formatCatalog.ts](../src/components/app/formatCatalog.ts)、[TabStrip.vue](../src/components/app/TabStrip.vue)（含左右分屏开关与互换） |
| [components/settings](../src/components/settings) | [SettingsPanel.vue](../src/components/settings/SettingsPanel.vue)（外观、窗口与文件、软件更新连续滚动页）与 [LanguageMappingDialog.vue](../src/components/settings/LanguageMappingDialog.vue)（规则增删、搜索、优先级调整与升级清理） |
| [components/preview](../src/components/preview) | [PreviewTab.vue](../src/components/preview/PreviewTab.vue)、[PreviewWorkspace.vue](../src/components/preview/PreviewWorkspace.vue)（含同窗口左右分屏对照与拖拽分隔线）、[PreviewNotices.vue](../src/components/preview/PreviewNotices.vue)（支持可选操作按钮）、[PreviewPanel.vue](../src/components/preview/PreviewPanel.vue)、[RecordPreview.vue](../src/components/preview/RecordPreview.vue) |
| [components/printing](../src/components/printing) | [PrintPanel.vue](../src/components/printing/PrintPanel.vue)、[PrintOptions.vue](../src/components/printing/PrintOptions.vue)、[PaperPreview.vue](../src/components/printing/PaperPreview.vue)、[PrintView.vue](../src/components/printing/PrintView.vue)、[FilePrintButton.vue](../src/components/printing/FilePrintButton.vue) |
| [composables](../src/composables) | [useApplication.ts](../src/composables/useApplication.ts)、[useAppSettings.ts](../src/composables/useAppSettings.ts)、[appContext.ts](../src/composables/appContext.ts)、[usePreviewLoad.ts](../src/composables/usePreviewLoad.ts)、[usePreviewNotice.ts](../src/composables/usePreviewNotice.ts) |
| [shared](../shared) | [contracts.ts](../shared/contracts.ts)、[formats.ts](../shared/formats.ts)、[languageMapping.ts](../shared/languageMapping.ts)、[settings.ts](../shared/settings.ts)、[files.ts](../shared/files.ts)、[fileSource.ts](../shared/fileSource.ts) |

`@/` 对应 `src/`，`@shared/` 对应 `shared/`，配置于 [tsconfig.base.json](../tsconfig.base.json)、[tsconfig.electron.json](../tsconfig.electron.json) 与 [vite.config.ts](../vite.config.ts)。

## 格式模块与注册

| [src/modules/index.ts](../src/modules/index.ts) 注册 9 个格式模块；内置后缀未命中时，若文件名命中用户 `languageMappings` 规则，则路由到 `text` 模块。[src/modules/types.ts](../src/modules/types.ts) 定义 `PreviewModule` 接口（`id`、`extensions`、`component`、`sourceComponent`、`pageFit`、`toolbar`、`closeFile`）。

| 模块 | 主要能力与实现边界 |
| --- | --- |
| [PDF](../src/modules/pdf) | 连续阅读、自动双页、目录过滤与标题坐标校正（`core/outlineTitle.ts`）、缩放同步缩略图（`PdfNav.vue`）、`fileRange.ts` 分批按需读取与独立分批搜索（`core/searchSession.ts`）、密码会话解锁、旋转与原生打印 |
| [OFD](../src/modules/ofd) | 纯本地解析 GB/T 33190-2016 XML、模板与字体/图像资源（`core/parser.ts`），输出 SVG 矢量页与印章叠加（`core/svg.ts`），支持页码跳转、旋转、全文查找与 SVG 纯矢量打印 |
| [Word](../src/modules/word) | DOC/DOCX 渲染至 Shadow DOM、连续分页、临时表格列宽；DOCX 支持大纲目录（`core/outline.ts`）、全文搜索（`useDocxNavigation.ts`）、真实分页缩略图与打印；>24 MiB 按段落抽取正文（不含完整分页与打印） |
| [Excel](../src/modules/excel) | 后台 Worker 解析（`workbook.worker.ts`），仅读显示值与公式缓存（不重新计算）；支持工作表切换、临时列宽、多列临时筛选、选区纯文本复制、查找与当前工作表打印；>24 MiB XLSX / >8 MiB CSV·TSV 走分块记录浏览 |
| [PowerPoint](../src/modules/ppt) | 连续幻灯片、页码定位与按需快照，以及左侧懒渲染缩略图与全文检索（`core/meta.ts`）；>24 MiB PPTX 按幻灯片顺序抽取正文与按需图片；复杂图形与动画不保证完全还原 |
| [文本与代码](../src/modules/text) | 编码切换、虚拟行窗、本地语法 Worker 高亮、代码折叠（`core/folding.ts`）、JSON 格式化、Markdown 安全渲染/表格横向滚动/目录/KaTeX/Mermaid 与打印、`.log` 全文查找（`LogFindAll.vue`）；普通文本工具栏支持 [LanguagePopover.vue](../src/modules/text/components/LanguagePopover.vue) 单标签临时切换语言与二进制风险提示；>4 MiB 走分块记录浏览（不提供高亮、语言切换与打印） |
| [图片](../src/modules/image) | 适配/原始像素、旋转、EXIF 方向与拍摄信息查看、打印；大图探测尺寸（≤6400 万像素）后经 `preview://local/__source/` 缩小画布预览 |
| [TIFF](../src/modules/tiff) | 纯 TS 解析多页 `.tif`/`.tiff`（`core/decoder.ts`，支持 Uncompressed / PackBits / LZW / Deflate / CCITT G3·G4 / JPEG-in-TIFF），懒解码渲染画布、旋转与多页打印预览 |
| [ZIP](../src/modules/zip) | 基于 `JSZip` 内存树解析与目录过滤（`core/archive.ts`），支持直接打开包内可预览文件与直接打印，零磁盘解压残留 |

### 语言映射机制

- **规则与优先级**：[shared/languageMapping.ts](../shared/languageMapping.ts) 定义 `LanguageId`（`plain` + 28 种语言）、受保护非文本扩展名表（PDF/Office/图片）及内置文本表。匹配顺序：**受保护专用格式 > 精确文件名规则 > 通配符规则（按列表顺序） > 内置文本默认**。
- **升级清理提示**：规则记录 `overrodeBuiltinOnCreate` 标记。若非故意覆盖的历史规则在后续版本中已被原生支持，[PreviewTab.vue](../src/components/preview/PreviewTab.vue) 通过 `PreviewNotices` 在右下角弹出清理提示（单后缀精确规则提供一键删除，宽泛通配符引导打开规则管理避免误删）；[LanguageMappingDialog.vue](../src/components/settings/LanguageMappingDialog.vue) 也支持一键清理。
- **主进程联动**：[electron/files/index.ts](../electron/files/index.ts)、[sources.ts](../electron/files/sources.ts)、[markdownLinks.ts](../electron/files/markdownLinks.ts) 与 [main.ts](../electron/main.ts) 的文件选择器过滤器同步读取当前 `languageMappings`，超过 4 MiB 的映射文本自动走 `fileSourceKind(..., true)` 按需分块。

## 文件、内存与窗口生命周期

1. **打开与按需加载**：[electron/files/index.ts](../electron/files/index.ts) 元数据阶段不读取字节；[usePreviewLoad.ts](../src/composables/usePreviewLoad.ts) 在标签激活后按需读取，统一控制 3 秒耗时展示、10 秒重试与取消隔离；[previewTasks.ts](../electron/files/previewTasks.ts) 维护表格后台解析单任务队列。
2. **后台驻留与淘汰**：[previewResidency.ts](../src/services/previewResidency.ts) 按窗口 256 MiB 软预算与堆压力淘汰较久未用的后台已完成预览（保留当前标签、加载中及持有读取租约的任务）；视图状态（缩放、滚动、临时语言、筛选等）保留在内存 `PreviewFile.view`。
3. **跨窗口移交**：[transfers.ts](../electron/files/transfers.ts) 通过限时事务转移标签所有权与阅读状态，确认接收后才卸载来源标签。
4. **大文件按需来源**：[electron/files/sources.ts](../electron/files/sources.ts) 与 [sourceArchive.ts](../electron/files/sourceArchive.ts) 校验窗口所有权、修改签名与读写预算（单次范围 ≤1 MiB、并发 ≤8），关闭、重载或退出时释放全部句柄与会话。

## 通用打印链路

1. 支持 PDF（含 `> 16 MiB` 按需预览大文件与 ZIP 内 PDF 内存直打）、OFD（SVG 纯矢量）、DOCX、图片、多页 TIFF、Markdown 排版稿、Excel 当前工作表及文本/代码（含语言映射规则文本）打印，由 [printing/window.ts](../electron/printing/window.ts)、[usePrintQueue.ts](../src/components/printing/usePrintQueue.ts) 与 [PaperPreview.vue](../src/components/printing/PaperPreview.vue) 组织单文件左右分栏、多页纸张预览、DOCX/OFD/TIFF 真实缩略图或批量「左队列 + 右详情」界面，视口锁定在 `100vh` 内。
2. Windows 下默认走 [nativeWinPrint.ts](../electron/printing/nativeWinPrint.ts) + [winSpooler.ts](../electron/printing/winSpooler.ts) 原生矢量打印路径：PDF（含 `> 16 MiB` 大文件）直接携带只读源路径、页码、页序、缩放、每页版数（1 / 2 合 1 / 4 合 1）与密码（仅经管道传递），由内置 `win-vector-print.exe`（`pdfium.dll`）通过 `FPDF_LoadCustomDocument` 流式按块读取并以 EMF 纯矢量模式输出，不额外强制叠加外边距而是在打印机真实可打印区域内居中/分格对齐；DOCX / 图片 / Markdown / Excel / 文本先由 `printToPDF` 生成精确矢量 PDF（其中 DOCX 去除默认预览包装层与多余容器内边距以保留文档原页边距，并在目标纸张偏窄时等比缩放适配）并暂存于 [printTemp.ts](../electron/printing/printTemp.ts) 管理的 `256 MiB` 隔离任务目录，再由 `win-vector-print.exe` 携带页码/页序、每页版数及纸张、纸盒、彩色与双面 `DEVMODE` 参数并在显式归零 GDI 边距与坐标原点后提交给 Windows Print Spooler；勾选“使用系统打印对话框”时回退至 `webContents.print({ silent: false })`。
3. [capabilities.ts](../electron/printing/capabilities.ts)、[parseCapabilities.ts](../electron/printing/parseCapabilities.ts) 与 `win-vector-print.exe --capabilities` 直接调用 Windows 原生打印 API 查询并解析驱动能力（无需启动 PowerShell，会话级缓存并跳过常见虚拟打印机自动检测）。

## 设置、更新、安全与样式

- **设置与更新**：[electron/settings/index.ts](../electron/settings/index.ts) 仅持久化白名单配置（包含 `languageMappings`，不含文件路径或历史）。[electron/updates](../electron/updates) 管理匿名 GitHub Release 检查、下载与重启冻结协调，[releaseNotes.ts](../src/components/updates/releaseNotes.ts) 清洗更新说明为纯文本。
- **安全边界**：[electron/security/index.ts](../electron/security/index.ts) 启用 `sandbox` / `contextIsolation`、非持久预览 session、IPC 来源校验与受控外链跳转，拒绝任意导航与文档脚本执行。
- **样式与无边框交互**：[base.css](../src/styles/base.css) 与 [print-panel.css](../src/components/printing/print-panel.css) 统一移除交互控件与输入框的焦点 `outline`；[tooltip.css](../src/styles/components/tooltip.css) 配合 [tooltip.ts](../src/services/tooltip.ts) 接管原生 `title` 属性以显示无边框悬浮提示；`softDarkPaper` 在暗色主题下轻度柔化文档纸面。

## 构建、产物与扩展入口

| 工具 / 脚本 | 用途 |
| --- | --- |
| [scripts/build-electron.ts](../scripts/build-electron.ts) | 打包 `electron-dist/main.cjs`、`preload.cjs` 与按需 `sourceProviders.cjs` |
| [vite.config.ts](../vite.config.ts) | 编译 Vue 渲染端与 Worker 至 `dist/` |
| [scripts/copy-assets.ts](../scripts/copy-assets.ts) | 复制 PDF 离线资源与第三方许可声明 |
| [scripts/icon.ts](../scripts/icon.ts)、[scripts/associations.ts](../scripts/associations.ts) | 生成 Windows 图标与 NSIS Open With 注册脚本 |
| [tests/run.ts](../tests/run.ts)、[tests/backgroundWindow.ts](../tests/backgroundWindow.ts) | 编排单测与后台隐藏窗口 Electron 套件 |
| [release.yml](../.github/workflows/release.yml) | tag 触发 Windows 构建并生成可审阅草稿 Release |
