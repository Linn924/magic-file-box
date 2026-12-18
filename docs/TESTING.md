# 测试指南

本文件说明当前测试入口、影响矩阵、样例与构建验收方法。执行范围遵守 [开发规范](DEVELOPMENT.md)，实现架构见 [架构说明](ARCHITECTURE.md)。命令示例与历史结果不构成额外的测试、打包、发布或安装授权。

## 环境与执行

运行环境为 Windows x64、Node.js 22.12+、npm。首次准备依赖和最小复现样例：

```powershell
npm ci
npm run test:fixtures
```

执行测试：

```powershell
npm test -- --suite <名称>
# 源码自最近构建后未变时可跳过重建（测试脚本每次仍会重编译）：
npm test -- --skip-build --suite <名称>
# 公共套件可用 --formats word,ppt,text,image 限定文件矩阵
```

- **后台隐藏与无干扰执行**：测试入口（`tests/electron.entry.ts`、`directOpen.entry.ts`、`exitResources.entry.ts`、`quit.entry.ts`）统一调用 [backgroundWindow.ts](../tests/backgroundWindow.ts) 隐藏测试窗口（`skipTaskbar`、透明窗口、鼠标穿透、拦截 `show`/`focus`/`moveTop`/`maximize` 前置抢焦，并关闭后台节流），不遮挡用户其他窗口，也不改变产品正常启动行为。
- **隔离与门禁**：测试使用独立 `work/test-profiles/<pid>/`，不修改真实用户配置；系统文件对话框、剪贴板、外链打开、打印机枚举和打印提交均在测试中模拟/拦截；测试前后自动核对 `work/fixtures/*` 原样例 SHA256；输出写入忽略目录 `outputs/verification` 与 `outputs/bench`。

### 独立编译运行资源

仅需编译运行产物（不生成安装包）时：

```powershell
node --import tsx scripts/build-electron.ts
npx vite build
node --import tsx scripts/copy-assets.ts
```

## 影响矩阵

按本次实际改动选择专项，不无依据全量回归：

| 修改位置 / 行为 | 对应测试套件 |
| --- | --- |
| `modules/text` / 语言映射 | `text`、`textsearch`、`syntax`、`appearance`、`languagemapping` |
| `modules/image` | `image`、`imagetools` |
| `modules/excel` | `excel`、`excelbackground`、`excelsources` |
| `modules/word` | `word`、`wordnav` |
| `modules/ppt` | `ppt` |
| `modules/pdf` | `pdf`、`pdfthumbs`、`pdfoutline`、`pdfdest`、`pdfsources`、`pdfsearchisolation`、`pdflinks`、`pdfspread`、`pdfenhancements`、`pdfchain` |
| 通用预览 / 标签 / 加载 / 主题 | `core`、`loading`、`tablifecycle`、`headerinfo`、`notices`、`notificationprefs`、`zoom`、`immersive`、`bulk`、`visual` + 受影响格式 |
| 设置弹窗布局 / 公共控件 | `settingslayout`、`controls`、`updates`、`appearance` |
| 打印队列 / 能力查询 / 原生提交 | `printing`、`nonpdfprinting` |
| 主进程直开 / 退出资源释放 | `directopen`、`exitresources` |
| 大文件按需来源 | `sources`、`sourcelifecycle` |

## 套件说明

### 基础单测（随 `npm test` 自动选择执行）

- [tests/unit.ts](../tests/unit.ts)：缩放边界（25–400%）、设置白名单与旧值回退、命令行路径过滤、文件读取合并/取消/所有权、NSIS `Open With` 关联校验与 PDF 打印裁切计算。
- [tests/languageMappingUnit.ts](../tests/languageMappingUnit.ts)：语言映射规则校验、规范化、优先级（受保护格式 > 精确 > 通配符 > 内置）、升级冗余判定与主进程大文件映射路由。
- 模块单测：`syntaxUnit`、`appearanceUnit`、`readingToolsUnit`、`logSearchUnit`、`fileRecordsUnit`、`toolsUnit`、`outlineUnit`、`loadWorkbookUnit`、`xlsStylesUnit`、`displayUnit`、`searchMemory`、`enhancementsUnit`、`optimization`、`rowsUnit`、`outlineTitleUnit`、`destinationUnit`、`printingCapabilitiesUnit`、`updateUnit`、`sourceArchiveUnit`、`previewResidencyUnit`。

### 公共、窗口与设置套件

- `core`：首页初始化/重载、59 种格式弹窗检索与无 `outline` 校验、主题与设置保存（不含路径历史）、多标签/多窗口模式、跨窗口标签拖拽移交、`openHomeAction` / `closeAction`、托盘菜单设置、外网请求拦截与标签栏溢出滚动。
- `languagemapping`：设置入口、规则弹窗（增删改、搜索过滤、非法拦截、`Escape` 隔离、无 `outline`）、`Dockerfile`/`.conf`/`.h` 映射预览、工具栏 `LanguagePopover` 临时切换与恢复、右下角原生支持清理提示（含宽泛通配符不误删）、二进制内容提示与 >4 MiB 映射大文件释放。
- `settingslayout`：外观 / 窗口与文件 / 软件更新三组连续滚动、导航高亮同步、多窗口尺寸/缩放/明暗主题下的固定页眉页脚校验。
- `controls`：设置与筛选按钮对齐、中心细线展开/收拢动画、`prefers-reduced-motion` 简化动画、焦点无 `outline`、全局无边框 `.app-tooltip` 悬浮提示与通知滑入滑出。
- `notices` & `notificationprefs`：右下角预览提示隔离与关闭/焦点恢复、操作不改变正文几何尺寸、5 秒闲置自动关闭与悬停/聚焦/遮挡暂停、与更新通知叠放不重叠。
- `headerinfo`：顶部 `idbar` 格式徽章、文本统计、图片尺寸与表格行列数展示及窄窗口不溢出。
- `loading` & `tablifecycle` & `bulk`：统一加载卡片（3 秒耗时 / 10 秒重试）、后台加载、内存压力淘汰与跨窗口任务移交、多标签/多窗口并发。
- `sources` & `sourcelifecycle` & `directopen` & `exitresources`：大文件范围读取预算（`outputs/verification/source-measurements.json`）、文件外部修改拒绝与句柄归零、文件参数直开懒建主页、退出后无残留进程与独占打开校验。
- `updates`、`visual`、`zoom`、`immersive`：测试更新驱动（不下载安装）、明暗主题 125% 缩放工具栏/浮窗拖拽缩放视觉矩阵、倍率输入边界、`F11` 全屏往返。

### 格式与打印套件

- **PDF**：`pdf`、`pdfspread`、`pdfenhancements`、`pdfchain`、`pdfoutline`、`pdfdest`、`pdfthumbs`、`pdfsources`、`pdfsearchisolation`、`pdflinks`、`pdfimmersive`。
- **Word / Excel / PPT / 文本 / 图片**：`word`、`wordnav`、`excel`、`excelbackground`、`excelsources`、`ppt`、`text`、`textsearch`、`texttools`、`logfindall`、`syntax`、`appearance`、`image`、`imagetools`。
- **打印（模拟出口，不连实体打印机）**：`printing` 与 `nonpdfprinting` 使用 `tests/printTestDriver.ts` 模拟 `winSpooler` 查询与原生提交，覆盖单文件/批量 Master-Detail 布局、纸盒检测与冲突修复、A5/A4 纸盒匹配、系统打印对话框回退、黑白单面禁用与临时目录清理。

## 最小样例与性能基准

- **最小样例**：`npm run test:fixtures` 在 `work/fixtures/` 生成无隐私最小复现样例（`complex-table.docx`、`wide-table.docx`、`styled.xlsx`、`long-mixed.pdf` 等）。
- **性能基准**：
  - `npm run bench`：库级基准测量。
  - `npm run bench:startup`：进程冷启、直开与二次实例打开耗时（输出 `outputs/bench/startup-*.json`，可通过 `--open-home-action keep|tray` 指定策略）。
  - `npm test -- --suite bench` / `pdfperf`：Electron 打开与 PDF 场景内存/耗时测量（每 50 ms 采样工作集，不计入 `all` 套件）。

## 构建与发布操作参考

以下操作仅在当前任务获得明确授权时执行，授权规则见 [开发规范](DEVELOPMENT.md)。

```powershell
npm run build:win       # 构建并校验 Windows x64 NSIS 安装包（verify:release + verify:update）
npm run build:win:zip   # 仅构建并校验免安装 ZIP
npm run build:win:all   # 同时构建并校验安装包与 ZIP
npm run test:package    # 真实安装包产物冒烟测试（支持 --skip-print、--updates、--text-search、--word-navigation）
```

### 手工验收要点（测试机）

1. 安装后确认桌面、开始菜单、托盘图标正常，资源管理器「打开方式」可正常打开 PDF / DOCX / XLSX / PPTX（含中文/空格路径），且不强制覆盖系统默认程序关联。
2. 验证首页隐藏/退出托盘策略、多标签/独立窗口切换与跨窗口拖拽合并，以及重启后仅保留应用偏好（不保留文件历史）。
3. 验证连续滚动、缩放、语言映射规则与临时切换、DOCX 列宽调整及真实打印机出纸（需实体打印授权时），确认源文件未被修改。
