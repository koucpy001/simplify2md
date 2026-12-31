# simplify2md

> 极简 Markdown 查看编辑器 —— 浏览为主、编辑为辅。Windows 单文件，秒开。
> A minimal Markdown viewer & editor for Windows. One file, instant start.

<p align="center">
  <img src="docs/screenshots/split.png" width="900" alt="simplify2md 分屏模式：左侧源码编辑，右侧实时预览，右侧大纲导航">
</p>

## 特性

- **完整渲染管线**（移植自 [soloMD](https://github.com/whichonefen/soloMD)）：markdown-it + KaTeX 公式 + highlight.js 代码高亮 + 表格 / 脚注 / 任务列表 / 标题锚点 / GitHub 风格 Callout（`[!NOTE]` 等）
- **mineru / PDF 转换文档兼容**：自动修复 `\\命令`、`\_ {下标}`、`\&`、`\left{` 等 LaTeX 转义污染，多行公式行距按内容分级修正——打开即正常显示，无需手工清理
- **CodeMirror 6 编辑器**：Markdown 语法高亮、行号、软换行、撤销历史；输入法组词期跳过同步，中文输入不吃字
- **三种视图**：编辑 / 分屏（双向滚动同步）/ 预览
- **文内查找与替换**：Ctrl+F 查找、Ctrl+H 展开替换；匹配计数与全部高亮、大小写 / 正则选项；阅读模式查找渲染正文，编辑 / 分屏模式在源码中单次替换或全部替换（一次撤销）；非法正则与零长度匹配安全处理
- **大纲导航**：标题抽取，点击直达，随阅读位置高亮当前标题
- **编码与换行保真**：自动识别 UTF-8 / GB18030 / Big5，CRLF / LF 按原样写回，不损坏老文件；保存采用临时文件 + 原子替换（该承诺仅适用于 Windows；Android 端为"写入失败回滚 + 启动对账恢复"，见下文 Android 章节），中途崩溃也不会写坏原文
- **文件关联与单实例**：双击 `.md` / `.markdown` 在已有窗口打开；应用外修改自动重载，有未保存改动时弹窗询问
- **暗色主题 · 字数统计 · 最近文件与启动恢复 · 未保存关闭守卫**
- **应用内更新检查**：启动自动检查 + 手动触发，区分"网络失败"与"已是最新"
- **mermaid 流程图**：` ```mermaid ` 围栏按需动态渲染，消毒后注入、主题跟随；渲染失败保留原文
- **代码块复制**：每个代码块悬浮"复制"按钮，一键复制源码
- **图片查看**：点击放大后支持滚轮 / 双指缩放、拖动、双击缩放和原图 1:1 查看；按正文顺序切换上一张 / 下一张（Windows 方向键、Android 滑动），显示序号、分辨率与可获取的文件大小，支持旋转、复制、另存为、Windows 打开所在目录；透明图棋盘背景适配深浅主题；加载失败区分文件缺失、权限不足和格式不支持，并可原地重试
- **公式查看**：点击行内或独立公式放大查看，支持滚轮 / 双指 / 双击缩放、拖动、重置与源码显示、一键复制原始 LaTeX；渲染失败显示错误并可定位到源码位置；不引入 MathJax
- **沉浸阅读**：Windows F11 / Android “更多 → 沉浸阅读”进入全屏阅读，隐藏工具栏与侧栏，鼠标移至顶部或轻触正文显隐工具栏；显示当前章节、阅读进度百分比和预计剩余时间，细线进度条与屏幕常亮偏好可关闭并持久化
- **阅读体验**：按文档记忆阅读位置（切换文档、重启、旋转和改字号后仍回到原段落）；字体、字号、行距、正文宽度可即时预览并保存
- **主题**：跟随系统主题，也可手动选择亮色 / 暗色并切回跟随系统
- **目录折叠与阅读进度**：大纲可折叠；预览与沉浸模式可显示阅读进度条
- **自动保存草稿**：编辑内容节流自动保存，重启可列出多份草稿预览、恢复或放弃；主动放弃后清理草稿
- **备份与保存冲突保护**：覆盖保存前自动备份原文（每文档保留最近 5 份，可关闭），外部修改 / 删除 / 读取失败时提示取消、另存为或确认覆盖；历史备份可在“更多 → 备份与恢复”载入编辑器
- **设置中心** 从“更多 → 阅读设置”调整字体、字号、行距、宽度、进度条、沉浸常亮与自动备份。主题可选经典白、暖纸、浅绿、深灰、纯黑或跟随系统。修改立即生效，重启保留，也可恢复默认。
- **打包 ZIP** 在“更多”中选择“打包 ZIP”，保存当前 Markdown（含未保存编辑，UTF-8）与关联本地图片。解压时保留相对目录。内嵌图片留在正文，重复引用只收录一次。缺图、远程地址、绝对路径、上级目录或文件名冲突会中止打包。仅打包时加载 fflate。
- **离线 HTML / PDF 导出**：更多 → 导出 HTML / 导出 PDF，始终导出当前编辑内容（含未保存修改与纯编辑模式）。HTML 为单文件自包含（全部图片、KaTeX woff2 字体、代码高亮、表格与样式内联，CSP 禁止脚本与外部请求）；PDF 提供 A4 预览、10/15/20 mm 页边距、页眉页脚文字与页码开关，图片与公式按块分页不截断、长表格跨页重复表头、宽表格适配纸张、代码块按行续页。缺失/无权限/远程图片会先列出原因由用户决定取消或继续（继续时写文字占位，不发起外部请求）。导出不改 Markdown 原件、脏标记、草稿、备份、撤销历史或保存基线；不新增第三方依赖
- **图片懒加载**：预览图片滚动入视口才加载，配合 64 项 / 256MB LRU 缓存
- **长文档性能**：纯编辑模式延迟预览渲染；分屏 / 预览编辑采用后台解析与局部 DOM 更新
- **最近文件**：Windows 点击“打开”旁的箭头，手机点“打开”即可重开文档或清空记录

## 下载安装

从 [Releases](../../releases) 页面下载（Windows 10/11 x64）：

| 文件 | 说明 |
|---|---|
| `simplify2md-amd64-installer.exe` | 安装版：开始菜单 / 桌面快捷方式、卸载器、注册 `.md` / `.markdown` 文件关联（卸载时自动还原） |
| `simplify2md.exe` | 便携版：单文件，拷贝即用 |

两个版本均无签名，首次运行如遇 SmartScreen 提示，选择"更多信息 → 仍要运行"即可。
WebView2 运行时 Windows 10/11 自带；缺失时安装版会自动补装。

## 文档工作区（v0.5.0）

[查看 v0.5.0 中文更新日志](docs/releases/v0.5.0.md)

默认仍可直接打开单份文档。从“更多 → 文档工作区”进入，选择文件夹后按需展开子目录。Windows 使用左侧文件树和标签栏；Android 点击“文档”打开抽屉。只读目录中的修改可另存为。快速打开按文件名或相对路径搜索已枚举的文件，不读取未展开目录的正文。

工作区内切换保留编辑、撤销和阅读位置。关闭有修改的标签可保存、放弃或取消。可在侧栏关闭“启动时恢复文档”，异常草稿仍可恢复。会话只恢复已打开的文件，文件树需重新选择目录。关闭其余标签后可返回单文档模式。大纲支持按标题筛选，可跳转至同名标题所在的不同段落。

- **全文搜索**　在工作区选择文件夹，输入关键词并点击“开始搜索”。只读扫描授权目录和子目录的 Markdown，按行显示路径及上下文，点击定位。已打开且有修改的文档使用当前编辑内容。最多显示 1,000 个命中行，列出已跳过的路径，单文件读取上限 16 MiB。可随时停止。Ctrl+F 仍查找当前文档。
- **收藏与书签**　保存文件后可收藏。预览模式标记可见区域顶部段落，编辑与分屏模式标记光标所在行。路径、书签原文行及下一行保存在本机，删除书签不修改 Markdown。内容变更或相同段落无法区分时提示重新定位。
- **备份对比**　在“更多 → 备份与恢复”中选择“对比”，查看备份与当前编辑内容的逐行差异。界面最多显示 300 行差异，长行截取变化附近的文字。确认后载入编辑器，保存前不改原件。

## 快捷键

| 按键 | 功能 |
|---|---|
| `Ctrl+O` / `Ctrl+S` | 打开 / 保存 |
| `Ctrl+Shift+S` | 另存为（无标题文档首次保存同此） |
| `Ctrl+P` | 快速打开文件 |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | 工作区内切换下一个 / 上一个文档 |
| `Ctrl+W` | 关闭工作区当前文档 |
| `Ctrl+F` | 查找（`Enter` 下一个、`Shift+Enter` 上一个） |
| `Ctrl+H` | 查找与替换（替换作用于可编辑源码） |
| `F3` / `Shift+F3` | 下一个 / 上一个匹配 |
| `F11` | 切换沉浸式全屏阅读（Windows） |
| `←` / `→` | 图片查看器上一张 / 下一张（Windows） |
| `Esc` | 关闭弹窗 / 查看器 / 查找，退出沉浸阅读 |

## Android 版

同一份 Vue 前端跑在原生 Kotlin + WebView 外壳里，渲染/编辑管线与 Windows 版一致。
系统要求：**Android 7.0（API 24）及以上**。
平台细节见 [android/README.md](android/README.md)。

<p align="center">
  <img src="docs/screenshots/android-light.png" width="300" alt="Android 浅色阅读界面">
  <img src="docs/screenshots/android-dark.png" width="300" alt="Android 暗色阅读界面">
</p>

手机默认进入预览。顶部保留文件名、编码和保存状态，“更多”菜单提供大纲、主题、统计、检查更新、沉浸阅读与导出 HTML / PDF。打开只读文件时，保存按钮显示为“另存为”，查找替换中禁止直接替换并提示另存为。有最近记录时，点“打开”后可从列表重开或选择“从设备选择”。轻触正文空白可显隐沉浸模式工具栏，系统返回键先关闭浮层再退出沉浸模式；图片另存为与 HTML/PDF/ZIP 导出遵循 SAF 系统选择器授权范围，沉浸阅读的屏幕常亮在退出或进入后台时释放。

### 安装

从 [Releases](../../releases) 页面下载 APK（如 `simplify2md-<tag>.apk`）直接安装。
APK 使用非调试证书签名（自签，`CN=simplify2md`，有效期至 2054 年），安装时如遇未知来源提示，允许即可。

### 权限

应用只申请两类权限，Manifest 中可逐条核对：

- `INTERNET`：仅用于启动时的更新检查（GitHub Releases API）；
- SAF 文档访问：打开 / 保存文件时由系统文件选择器按次授权，无存储权限、无安装应用权限、无"所有文件访问"。

### 与 Windows 版的差异（限制）

- **不提供原子替换**：SAF 文档 URI 无法做"临时文件 + rename 覆盖"，Android 只有"写入失败回滚 + 启动对账恢复"；上文特性区的原子替换承诺仅适用于 Windows。
- **无实时外部变更检测**：桌面用 fsnotify 监听文件，Android 在每次回到前台时重读一次；有未保存改动时弹窗询问，绝不自动覆盖。
- **`.md` 文件关联依赖 MIME**：部分第三方文件管理器（MIUI / ColorOS / EMUI 等）的"打开方式"列表可能不提供本应用，可改用系统文件选择器打开。
- **`Download/` 等目录无法整体授权**：相对图片依赖对所在文件夹的一次性树授权，且树内相对解析仅对本地存储类 provider 有效，云盘等 provider 显示占位图。
- **更新需手动下载安装**：应用内检查只提示并跳转下载页，不会自动下载或安装。
- **`http://` 远程图片不加载**：Android WebView 默认禁止明文（非 HTTPS）网络流量，文档里的 `http://` 图片会显示为加载失败；`https://` 远程图片与本地图片不受影响。桌面版无此限制。离线导出不会下载 `http://` / `https://` 远程图片，而是在导出前列为缺失原因，继续导出时写入文字占位。
- **PDF 导出运行环境**：Windows PDF 导出使用本机已安装的 Microsoft Edge（Windows 10/11 自带）无头打印，找不到 Edge 时提示无法生成 PDF 且不改动目标文件；Android 在应用内使用隐藏 WebView 的打印管线生成 PDF 字节后经 SAF 保存。Windows 便携版/安装包与 Android 真机上的系统文件选择器、省电/后台切换行为仍需按 [Android 设备清单](android/README.md#验证) 复核；无真机环境仅完成 JVM 单测与浏览器模拟。
- **超过 16 MB 的文档拒绝打开**：Android 端读取文档设有 16 MiB 上限，超出直接提示"文档过大"，防止超大文件把 WebView 进程撑爆（内存约束）；桌面版无此限制。
- **应用数据不参与系统备份**：`allowBackup=false`。草稿 / 最近记录依赖的 SAF 授权无法随备份恢复，恢复出的条目只会指向失效授权；草稿内容也不应未经同意进入云端备份。
- **编码差异**：字节保真回退在 Android 界面显示为 `iso-8859-1`（桌面显示 `utf-8`）；在字节保真文档中键入非 Latin-1 字符（中文 / emoji）时会提示"另存为 UTF-8"，桌面则直接写成 UTF-8 字节、不提示。

### 从源码构建

环境要求：JDK 21、Android SDK 36。

```bash
cd android
./gradlew :app:assembleRelease
```

### 签名 Secret 清单

Release APK 的签名材料只经 GitHub Secrets 注入（仓库零密钥），需配置以下 4 个名字，
值在仓库的 [Secrets 设置页](../../settings/secrets/actions) 配置，本文档不记录任何值：

- `ANDROID_KEYSTORE_BASE64`
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`

## 从源码构建

环境要求：Go 1.25+、Node.js 18+、[Wails CLI v2](https://wails.io/docs/gettingstarted/installation)；
打安装包另需 [NSIS](https://nsis.sourceforge.io)。

```bash
wails dev            # 开发模式（热重载）
wails build          # 便携版 → build/bin/simplify2md.exe
wails build -nsis    # NSIS 安装包 → build/bin/simplify2md-amd64-installer.exe
```

测试：

```bash
cd frontend
npm install
npm run build          # 含 vue-tsc 类型检查
npx tsx test-pipeline.ts   # 渲染管线测试（内置 testdata/fixture.md，开箱可跑）
npx tsx test-document-zip.ts # ZIP 路径、冲突与内容校验
npx tsx test-v031.ts       # v0.3.1 阅读设置 / 阅读位置 / 主题 / 图片查看纯逻辑
npx tsx test-immersive.ts  # v0.4.0 沉浸阅读指标与偏好纯逻辑
npx tsx test-math-viewer.ts # v0.4.0 公式查看器缩放/定位纯逻辑
npx tsx test-image-viewer.ts # v0.4.0 图片图库切换/旋转/命名纯逻辑
npx tsx test-search.ts     # v0.4.0 查找替换引擎（正则/零长度/替换展开）
npx tsx test-export.ts     # v0.4.0 导出命名 / 错误提示 / 单文件 HTML 与 A4 PDF 文档策略
node --test test-editor-ui.mjs test-built-paper.mjs
# 长文档延迟复测（可选，需先 npm run build）：node measure-long-doc.mjs --runs=20 --warmup=3
cd ..
go test ./...          # Go 嵌入前端构建产物，需先生成 frontend/dist
```

> Windows CI 使用 Edge 验证编辑器、图片加载、生产构建中的 KaTeX 字体与离线导出。仓库自带图文用例。
> 本地有 `hybrid_auto/` 中的 FMCW SAL 论文和配图时，额外检查 13 张图、62 个公式以及离线 HTML / PDF 导出的字体与分页。论文不入库。
> Windows PDF 导出依赖本机 Microsoft Edge（`msedge.exe`）的执行路径，需在目标 Windows 机器上确认存在。

## 技术栈

Wails v2 (Go + WebView2) · Vue 3 · CodeMirror 6 · markdown-it · KaTeX · highlight.js · fsnotify

## 目录结构

```
mdview/            应用主体（Go 后端 + Vue 前端）
  main.go          Wails 入口
  app.go           文件读写、编码/换行检测、外部监听、图片加载/另存/目录定位、全屏切换
  app_export.go    HTML/PDF 导出保存、原子写入与 Edge 无头 PDF 渲染
  frontend/src/
    App.vue        界面与交互
    components/    MathViewer.vue（公式查看器）、ImageViewer.vue（图片浏览/旋转/文件操作）、PdfExportDialog.vue（A4 预览与导出选项）
    lib/cm-editor.ts    CodeMirror 编辑器装配与查找高亮
    lib/markdown.ts     渲染管线（含 mineru 转义修复、公式行距修正与公式源码包装）
    lib/search*.ts      查找替换引擎与正则 Worker
    lib/export-doc.ts   离线 HTML/PDF 文档策略、样式收集与字体内联
    lib/pdf-paginate.ts A4 分页、表格/代码/超长段落拆分与页眉页脚页码
  build/           图标与安装器工程
hybrid_auto/       本地渲染测试样本（不入库）
```

## License

[MIT](LICENSE)
