<p align="center">
  <img src="assets/logo.png" width="96" height="96" alt="magic file box 图标" />
</p>

<h1 align="center">魔法文件匣 · magic file box</h1>

<p align="center"><strong>文档、表格、代码与图片，一个窗口只读查看。</strong></p>

<p align="center">
  Windows 10 / 11 x64 · 无需 Office · 纯本机处理 · MIT 许可
</p>

<p align="center">
  <a href="https://github.com/Linn924/magic-file-box/releases/latest">下载最新版</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#支持的格式">支持的格式</a> ·
  <a href="#常用快捷键">常用快捷键</a> ·
  <a href="#隐私与边界">隐私与边界</a> ·
  <a href="docs/CHANGELOG.md">更新记录</a>
</p>

## 核心亮点

- **免装 Office 直接预览**：原生支持 PDF、OFD、Word、Excel、PPT、图片（含多页 TIFF）、ZIP 压缩包、Markdown 与 40+ 代码/文本格式。
- **压缩包免解压查看**：支持 `.zip` 目录树浏览、检索及内存直开包内可预览文件与直接打印，不向硬盘释放临时解压副本。
- **自定义语言映射与临时切换**：支持通过文件名或通配符（`*.conf`、`Dockerfile`）扩展文本预览格式，工具栏可单次临时切换高亮语言。
- **多标签、分屏对照与高效阅读**：支持标签拖拽排序与跨窗口合并、同窗口左右分屏对照（`Ctrl+\`）、同目录上一个/下一个文件切换（`Alt+←` / `Alt+→`）、外部文件更新提示刷新、`F11` 沉浸阅读、明暗主题（含黑夜柔化纸面）及大文件自动按需分块读取。
- **单文件与批量打印**：支持 PDF（含 `> 16 MiB` 大文件）、OFD（矢量输出）、DOCX、图片（含多页 TIFF）、Markdown、Excel 当前工作表及文本/代码的 Windows 原生静默打印，提供纸盒/彩色/双面驱动检测、2 合 1 / 4 合 1 拼版与多页纸张预览。
- **本地只读、不留痕迹**：不上传文档、不改写源文件、不记录文件路径或打开历史。

## 快速开始

1. **安装**：从 [Releases](https://github.com/Linn924/magic-file-box/releases/latest) 下载 Windows x64 安装包（安装包未签名，若触发 SmartScreen 提示请从官方 Releases 核验下载）。
2. **打开文件**：拖入文件、按 `Ctrl+O` 选择，或在资源管理器右键「打开方式」中选择 magic file box；首页悬停格式大类或点击「共 63 种 ▾」可检索全部内置支持格式。
3. **偏好与规则**：按 `Ctrl+,` 打开设置，可调整主题、多文件窗口模式、默认缩放及 **语言映射** 规则。

## 支持的格式

| 类型 | 支持格式 | 主要能力 |
| --- | --- | --- |
| **PDF / OFD** | `.pdf`、`.ofd` | PDF 连续阅读、自动双页、全文查询、目录过滤与定位、缩略图、密码解锁、旋转与打印；OFD 离线矢量解析、模板与电子印章叠加、全文搜索、旋转与矢量打印 |
| **Word** | `.docx`、`.doc` | 查看文字、图片、表格与分页，临时调整列宽；DOCX 支持全文搜索、标题目录与打印 |
| **Excel** | `.xlsx`、`.xls`、`.csv`、`.tsv` | 工作表切换、冻结表头、查找（显示值/公式/原值）、多列临时筛选、选区复制、临时列宽与当前工作表打印 |
| **PowerPoint** | `.pptx`、`.ppt` | 连续浏览幻灯片、左侧缩略图导航、全文查找、页码跳转与静态图文布局还原 |
| **文本与代码** | `.txt`、`.md`、`.json`、`.log` 及常见代码/配置 | 编码切换（UTF-8 / GBK / UTF-16）、语法高亮与代码折叠、定位行、JSON 格式化、Markdown 排版/公式/Mermaid 图表/目录、`.log` 全文查找与级别过滤、打印 |
| **图片** | `.png`、`.jpg`、`.jpeg`、`.webp`、`.gif`、`.bmp`、`.svg`、`.tif`、`.tiff` | 窗口适配、原始像素、旋转、EXIF 方向纠正与拍摄参数查看、多页 TIFF 扫描件解码与多页打印 |
| **压缩包** | `.zip` | 免解压目录树浏览、搜索过滤、纯内存直开包内支持文件并支持直接打印 |

> 💡 **扩展格式（语言映射）**：在「设置 → 窗口与文件 → 语言映射 → 管理规则」中添加精确文件名（如 `Dockerfile`、`.env`）或通配符（如 `*.conf`、`.env.*`、`*.log.*`）即可打开未内置后缀的文本文件；PDF / Office / 图片等专用格式始终受保护不被覆盖。普通文本预览工具栏（编码旁）支持搜索并单次临时切换当前标签页语言。

<details>
<summary>查看全部内置文本与代码扩展名（43 种）</summary>

| 分类 | 扩展名 |
| --- | --- |
| 文本与日志 | `.txt`、`.text`、`.log` |
| 文档与配置 | `.md`、`.json`、`.jsonc`、`.json5`、`.xml`、`.ini`、`.toml`、`.yaml`、`.yml` |
| JavaScript / TypeScript | `.js`、`.jsx`、`.mjs`、`.cjs`、`.ts`、`.tsx` |
| Python / SQL | `.py`、`.pyw`、`.sql` |
| PowerShell / Shell | `.ps1`、`.psm1`、`.psd1`、`.sh`、`.bash`、`.zsh` |
| C / C++ / C# | `.c`、`.h`、`.cpp`、`.hpp`、`.cc`、`.cxx`、`.cs` |
| 其他语言 | `.java`、`.go`、`.rs` |
| 页面与样式 | `.html`、`.htm`、`.vue`、`.css`、`.scss`、`.less` |

</details>

## 常用快捷键

| 快捷键 | 适用范围 | 操作 |
| --- | --- | --- |
| `Ctrl+O` | 全局 | 打开文件 |
| `Ctrl+W` | 预览窗口 | 关闭当前标签页 |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | 预览窗口 | 切换下一个 / 上一个标签页 |
| `Ctrl+\` | 预览窗口 | 开启 / 退出同窗口左右分屏对照（≥2 个标签时） |
| `Alt+←` / `Alt+→` | 预览窗口 | 切换同目录上一个 / 下一个可预览文件 |
| `Ctrl+,` | 全局 | 打开设置 |
| `F11` / `Esc` | 预览窗口 | 进入 / 退出沉浸阅读 |
| `Ctrl+F` | PDF、OFD、DOCX、PPT、Excel、文本 | 打开当前文件查找浮窗（`Enter` / `Shift+Enter` 定位） |
| `Ctrl+G` | 文本 / 源码、Excel | 打开定位浮窗（行号 / 单元格） |
| `Home` / `End` / `R` / `Shift+R` | PDF | 首页 / 末页 / 顺时针旋转 / 逆时针旋转 |
| `Ctrl+滚轮` / `Ctrl+=` / `Ctrl+-` / `Ctrl+0` | PDF | 缩放倍率（10% 步进 / 放大 / 缩小 / 重置） |
| `Shift+单击` / `Ctrl+C` | Excel | 矩形选区 / 复制可见单元格文本 |

## 隐私与边界

- **本地只读**：文件全部在本机内存或按需读取，不上传、不修改源文件，不保存最近打开路径、密码、筛选或搜索记录；设置仅持久化外观、窗口行为与语言映射规则本身。
- **可控联网**：仅在检查/下载 GitHub 更新或用户主动点击网页链接时联网；Markdown 不自动加载远程图片、不执行脚本。
- **能力边界**：不支持编辑文档或重新计算 Excel 公式；支持 PDF、OFD、DOCX、图片（含多页 TIFF）、Markdown 排版稿、Excel 当前工作表及普通文本打印（旧版 DOC、PPT 及压缩包外层列表本身不支持打印，压缩包内支持的条目可按需直接打印，超过按需大文件阈值的非 PDF 文件暂不提供打印）；复杂 Office 版式或专有加密印章 OFD 以核心内容只读还原为主。

<details>
<summary>查看大文件按需预览与资源限制</summary>

| 类型 / 范围 | 阈值与处理边界 |
| --- | --- |
| **文本 / 代码 / Markdown / JSON** | `> 4 MiB` 自动按块读取，支持编码切换、分段跳转与查找（`.log` 支持全文 Find All），不生成语法高亮、JSON 格式化、Markdown 排版或临时语言切换 |
| **CSV / TSV** | `> 8 MiB` 按记录与列组分页浏览与查找 |
| **XLSX / DOCX / PPTX** | `> 24 MiB` 按需解压读取正文/单元格（公式取缓存值），不还原复杂样式、图表与完整打印 |
| **PDF** | `> 16 MiB` 按字节范围按需读取与独立分批搜索，Windows 原生静默打印支持直读流式输出（仅系统打印对话框受 128 MiB 完整读取上限限制） |
| **图片** | `> 8 MiB` 或 `> 600 万像素` 缩小至最多 600 万像素预览；解码上限 6400 万像素 |
| **单次读取 / 缓冲限制** | 按需单次范围上限 1 MiB（并发最多 8 个读取）；完整缓冲区读取上限 128 MiB；静默打印单任务临时载荷上限 256 MiB |

</details>

## 文档与反馈

- [更新记录](docs/CHANGELOG.md) · [开发规范](docs/DEVELOPMENT.md) · [架构说明](docs/ARCHITECTURE.md) · [测试指南](docs/TESTING.md) · [后续计划](docs/BACKLOG.md) · [问题反馈](https://github.com/Linn924/magic-file-box/issues)
- 基于 Electron、Vue 3、TypeScript 与 PDF.js 构建，以 [MIT](LICENSE) 许可开源。
