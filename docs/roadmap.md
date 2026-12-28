# simplify2md 功能完善与版本路线图

当前基线为 [v0.3.1 正式版](https://github.com/koucpy001/simplify2md/releases/tag/v0.3.1)。面向 Windows 和 Android，优先改善技术文档与科研论文阅读，保持轻量、离线可用。以下为建议排期，尚未承诺发布日期。

## 优先顺序

1. P0 先保护文档内容，补齐 Android 真机验收。
2. P1 完成沉浸阅读、图文公式交互、查找替换和离线导出。
3. P2 按余量完善设置、主题、文档打包与资源体积。

## v0.3.1　稳定性与阅读体验

| 进度 | 工作项 | 建议验收方式 |
| --- | --- | --- |
| ☑ | 图片缩放、拖动、原图查看 | Windows 滚轮缩放，Android 双指缩放、双击放大。放大后能拖到图像边缘，关闭后回到原文位置。已由 `test-v031.ts` 与 `test-editor-ui.mjs` 覆盖（滚轮 / 双指 / 双击 / 原图 100% / 拖动至边缘 / 关闭后预览滚动位置不变） |
| ☑ | 图片加载失败提示与重试 | 区分文件缺失、权限不足和格式不支持。恢复文件或权限后可原地重试。Go / Android 输出稳定令牌，预览显示分类占位与原地重试；`go test`、Android 单测与 `test-editor-ui.mjs` 覆盖 |
| ☑ | 按文档记忆阅读位置 | 交替阅读两份长文，关闭应用再打开，各自恢复到原段落。旋转或改变字号后仍能看到该段落。`test-v031.ts` + `test-editor-ui.mjs` 覆盖切换、重启、旋转、改字号 |
| ☑ | 字体、字号、行距、正文宽度 | 修改后立即预览，重启保留设置，可恢复默认值。窄屏下图片、表格、公式不撑宽页面。`test-v031.ts` + `test-editor-ui.mjs` 覆盖即时生效、持久化、恢复默认与 320 px 无横向溢出 |
| ☑ | 跟随系统主题 | 可在手动选色后切回跟随系统，切换时保留编辑内容和阅读位置。`test-v031.ts` + `test-editor-ui.mjs` 覆盖系统切换、手动覆盖、切回跟随及内容 / 滚动保持 |
| ☑ | 长文档性能 | 先复测打开和编辑延迟，再针对耗时最大的环节优化，记录前后数据。见[优化方案](optimization-plan.md)：1 MiB 分屏编辑中位 1133.8 → 268.5 ms，100 KiB 249.0 → 210.8 ms（20 次） |
| ☐ | Android 真机兼容性 | 按[设备清单](../android/README.md#验证)复测文件夹授权、中文输入、旋转、返回键和安装升级。开发环境未连接真机且无可启动系统镜像，本项及其 `[device]` 子项待真机复测后勾选 |
| ☑ | Android Lint | 逐项评估现有 9 条警告，优先验证 WebView 渲染进程退出后的草稿恢复，记录保留原因。已实现 `onRenderProcessGone` 重建与草稿恢复模拟测试；1 条 Kotlin 构造函数误报已注释抑制，保留 7 条原因见[优化方案](optimization-plan.md) |

复测记录：前端 13 个脚本、28 项界面及构建产物测试、Go 检查和 349 项 Android 单测通过。Windows WebView2 和从 APK 提取的前端资源均能显示 hybrid_auto 论文的 13 张图片和 62 个公式。Android 复测使用浏览器模拟文件访问，真机验收仍待完成。

## v0.4.0　专业阅读与导出

开发入口：[v0.4.0 任务、验收标准及 OpenCode CLI 指令](v0.4.0-plan.md)。以下为进度清单，按任务编号记录证据。P0、P1 为本版目标，P2 可顺延。

- [ ] P0-01　Android 14 模拟器调试版升级通过，真机与正式签名升级待验
- [x] P0-02　自动备份、草稿与异常恢复
- [x] P0-03　保存冲突检测与防覆盖
- [x] P1-01　双端沉浸式阅读与进度
- [x] P1-02　公式放大、复制与错误定位
- [x] P1-03　图片浏览、旋转与文件操作
- [x] P1-04　查找、替换与批量撤销
- [ ] P1-05　自包含 HTML 离线导出（Android 14 模拟器通过，真机待验）
- [ ] P1-06　PDF 预览、分页与导出（Android 14 模拟器通过，真机待验）
- [x] P2-01　统一设置中心
- [x] P2-02　阅读主题扩展
- [ ] P2-03　Markdown 与关联图片 ZIP 打包（Android 14 模拟器 SAF 通过，真机待验）
- [ ] P2-04　长文档性能及安装包体积优化（四项时间达标，待正式签名 APK 验收）

### v0.4.0 P0 验收记录

记录日期：2026-12-27；基线：`53db6c3`（工作区改动，尚未提交，未推送、未发布）。

**P0-01　Android 真机兼容性与覆盖升级（保留未勾选）**

- 平台及环境：Windows 开发环境；`adb devices` 无连接设备，无可用系统镜像/AVD。
- 命令或手测步骤：按 [android/README.md#验证](../android/README.md#验证) 逐条执行设备项。
- 预期与实测：需在真机复测 v0.3.1→候选包同包名同签名覆盖安装、目录授权、中文输入、旋转、返回键和渲染进程退出恢复；本环境无法执行，不将代码检查冒充真机通过。
- 通过、失败、跳过：设备验收项全部跳过（本轮 0 通过 / 0 失败 / 全部待测）。
- 证据位置：本记录；`android/README.md` 设备清单。
- 剩余问题：待连接真机并准备同签名更高版本 APK 后补测并勾选。

**P0-02　自动备份、草稿与异常恢复（已勾选）**

- 日期与提交：2026-12-27｜基线 `53db6c3`（未提交工作区）。
- 平台及环境：Windows x64（Go 1.25、Wails CLI v2.15.0、Node.js 24、Playwright Edge/Chromium）；Android JVM 单测/lint/assembleDebug（JDK 21、Android SDK 36）；Windows 构建通过 `wails build`，Android 产物为调试 APK。
- 命令或手测步骤：`npm.cmd run build`；全部 14 个 `test-*.ts`；`node --test test-editor-ui.mjs test-built-paper.mjs`；`npm.cmd run build -- --mode android` 后重跑 `test-built-paper.mjs`；`go vet ./... && go test ./...`；`gradlew :app:testDebugUnitTest :app:lintDebug`；`gradlew :app:assembleDebug`。
- 预期与实测：保存前自动备份原文（可关闭，每文档保留 5 份，页面说明触发时机与保留策略），GB18030/Big5 与 CRLF/LF 元数据在备份恢复后保持；多草稿列出名称与内容预览，可恢复/单份放弃/ClearDraft/暂不，恢复不修改原文件且不串稿；保存成功清理草稿；写失败或备份失败保留编辑并给出具体原因和另存/重试入口。均通过自动化验证。
- 通过、失败、跳过：前端纯逻辑脚本 14/14 通过；界面与构建产物 36+2 项全部通过；Go 42 个顶层测试（含子测试 47）通过；Android 362 项单测通过；lint 0 错误、保留 7 条既有警告（无新增）。Android 真机强制结束/权限撤销交互未实测（归 P0-01 真机复核），其余 0 失败。
- 证据位置：`mdview/app.go`、`mdview/app_filesafety_test.go`、`mdview/frontend/src/lib/file-safety.ts`、`mdview/frontend/test-file-safety.ts`、`mdview/frontend/test-editor-ui.mjs`（P0-02 用例）、`android/app/src/main/java/.../storage/BackupHistoryStore.kt`、`FileSafetyBindings.kt`、`BackupHistoryStoreTest.kt`、`FileSafetyBindingsTest.kt`。
- 剩余问题：Android 真机上的进程强杀与 SAF 权限撤销路径待 P0-01 设备复测；当前备份历史保存在应用私有目录。

**P0-03　保存冲突检测与防覆盖（已勾选）**

- 日期与提交：2026-12-27｜基线 `53db6c3`（未提交工作区）。
- 平台及环境：同 P0-02（Windows Go/Playwright 与 Android Kotlin 单测/构建）。
- 命令或手测步骤：除 P0-02 同一组命令外，重点运行 `test-file-safety.ts`、`test-editor-ui.mjs` 的 v0.4.0 冲突/权限/恢复用例、`app_filesafety_test.go`、`FileSafetyBindingsTest.kt`、`SafBindingsTest.kt`。
- 预期与实测：以内容 SHA-256 为基线检测外部同长度改写、删除和读取失败；冲突弹窗提供取消（保留编辑）、另存为（外部原件不变）、确认覆盖（开启自动备份时先备份当前磁盘字节）；未变化文件正常保存；覆盖后刷新基线；恢复旧草稿后保存仍能发现外部变更。均通过自动化验证。
- 通过、失败、跳过：同 P0-02 的命令结果（38 项界面/产物测试、14 个前端脚本、42 个 Go 顶层测试、362 项 Android 单测，0 失败）；跳过项仅为 P0-01 真机项。
- 证据位置：`mdview/app.go`（`GetFileState`、`OpenResult.Sha256`）、`mdview/frontend/src/App.vue` 保存流与冲突弹窗、`mdview/frontend/src/lib/file-safety.ts`、`mdview/frontend/test-editor-ui.mjs`（冲突/覆盖/另存/权限/草稿恢复）、`android/.../storage/FileSafetyBindings.kt`、`SafBindings.kt`。
- 剩余问题：Android 真机 provider 的权限撤销/删除时序以 JVM 单测和前端模拟覆盖，真机差异随 P0-01 复核。

### v0.4.0 P1 验收记录

记录日期：2026-12-27；基线：`53db6c3`（含 P0-02/P0-03 在内的未提交工作区，未推送、未发布）。以下各任务共享同一组全量回归命令：`npm.cmd run build`、全部 18 个 `test-*.ts`、`node --test test-editor-ui.mjs test-built-paper.mjs`、`npm.cmd run build -- --mode android` 后重跑 `test-built-paper.mjs`、`go vet ./... && go test ./...`、Android `:app:testDebugUnitTest :app:lintDebug :app:assembleDebug`、`wails build`、`wails build -nsis`。前端界面测试以 Playwright（Android 模式桥接模拟原生宿主）运行；Android 原生逻辑由 JVM 单测覆盖；无真机。

**P1-01　双端沉浸式阅读与进度（已勾选）**

- 日期与提交：2026-12-27｜基线 `53db6c3`（未提交工作区）。
- 平台及环境：Windows x64（Go 1.25、Wails v2.15.0、Edge Playwright）；Android Kotlin/JVM（JDK 21、Android SDK 36）与浏览器模拟；真实 Android 设备不可用。
- 命令或手测步骤：`test-immersive.ts`；`test-editor-ui.mjs` 的 P1 immersive 三项与 viewport 用例；`app_reading_test.go`（`TestSetImmersiveTogglesFullscreenAndDeduplicates`）；`ImmersiveControllerTest.kt`；真实论文脚本进入/退出沉浸、章节跳转与进度断言；`wails build`、`:app:assembleDebug`。
- 预期与实测：Windows F11 往返全屏、隐藏工具栏与侧栏、鼠标移至顶部显示工具栏、Esc 先关浮层再退出、退出恢复原视图/大纲/阅读位置；Android 轻触正文空白显隐工具栏（链接/公式/图片/选字拖拽不误触）、`SetImmersive` 隐藏系统栏并按偏好常亮、后台释放常亮、返回键先关菜单/浮层再退出沉浸、退出恢复布局。HUD 显示当前章节、百分比与预计剩余时间，进度条开关和常亮偏好持久化；空文 0%、短文 100%/已读完、长文到末尾 100%。均已自动化验证。
- 通过、失败、跳过：自动化通过（P1-01 相关前端 4 项 + 纯逻辑 1 脚本、Go 1 项、Android JVM 5 项）；真机系统栏/常亮/旋转/返回键交互跳过（归 P0-01）。
- 证据位置：`mdview/frontend/src/lib/reading-progress.ts`、`test-immersive.ts`、`mdview/frontend/src/App.vue`、`test-editor-ui.mjs`、`mdview/app.go`、`app_reading_test.go`、`android/.../binding/ImmersiveController.kt`、`ImmersiveControllerTest.kt`、`MainActivity.kt`。
- 剩余问题：真实 WebView2 的 F11 捕获/窗口恢复、Android 真机系统栏动画、状态栏/导航栏与刘海安全区、进程后台恢复需按 `android/README.md` 设备清单复核。

**P1-02　公式放大、复制与错误定位（已勾选）**

- 日期与提交：2026-12-27｜基线 `53db6c3`（未提交工作区）。
- 平台及环境：同 P1-01（Windows/Edge Playwright、Android 模式浏览器模拟与 JVM 构建）。
- 命令或手测步骤：`test-math-viewer.ts`；`test-editor-ui.mjs` 的 P1 formula 三项；`test-pipeline.ts`；真实论文脚本验证 62 个公式与 KaTeX 字体并打开/缩放/复制/关闭公式。
- 预期与实测：点击行内/独立公式打开查看器；Windows 滚轮、Android 双指与双击缩放；放大后拖动查看长公式、重置恢复默认比例；源码面板与一键复制返回渲染阶段保留的 LaTeX（反斜杠、换行、特殊字符逐字一致）；错误公式显示具体错误、其余公式不受影响，“定位源码”切到编辑模式选中对应源码；关闭后正文滚动位置不变；浅色/深色主题背景与公式颜色可读；320 px 窄屏宽公式不撑宽页面。均已自动化验证。
- 通过、失败、跳过：自动化通过（前端 3 项 + 纯逻辑 1 脚本、管线检查全部通过、真实论文验证通过）；Android 真机公式手势与真机长按选择跳过（归 P0-01）。
- 证据位置：`mdview/frontend/src/lib/markdown.ts`（`md-math` 包装、真实源码/行号/错误输出）、`src/lib/math-viewer.ts`、`src/components/MathViewer.vue`、`src/App.vue`、`test-math-viewer.ts`、`test-editor-ui.mjs`。
- 剩余问题：未引入 MathJax；不兼容的 KaTeX 样例仍按原约定记录，WebView 真机上的 KaTeX 字体/手势与文本选择待设备复核。

**P1-03　图片浏览、旋转与文件操作（已勾选）**

- 日期与提交：2026-12-27｜基线 `53db6c3`（未提交工作区）。
- 平台及环境：同 P1-01；Windows 路径校验由 Go 单测覆盖，Android SAF 文件操作由 Kotlin 单测覆盖。
- 命令或手测步骤：`test-image-viewer.ts`；`test-editor-ui.mjs` 的 P1 image gallery 两项与 viewport 用例；`app_reading_test.go`（图片大小、`SaveImageAs` 校验/复制/取消/故障、`RevealImage` 校验）；`ImageSaveStoreTest.kt`、`RelativeImageResolverTest.kt`、`SafBindingsTest.kt`；真实论文脚本切图/缩放/旋转/另存/打开目录。
- 预期与实测：保留 v0.3.1 缩放/拖动/原图/失败重试；按正文顺序显示序号与总数，Windows 方向键、Android 滑动切换，放大拖动或双指缩放不误切；切图重置缩放与旋转；显示分辨率与可获取的文件大小；旋转仅改变查看效果；复制图片、另存为、查看原始 1:1、Windows 打开所在目录；透明 PNG 棋盘背景随深浅主题变化；缺失图片显示可重试错误不崩溃；重复引用复用缓存；打开查看器不预取全文图片；另存取消/权限/写入失败有明确提示。Windows 相对图片要求文档已打开、绝对图片校验扩展名/存在性/普通文件/大小；Android 解析仍走既有 SAF/tree 授权并用 `ACTION_CREATE_DOCUMENT` 写目标；`RevealImage` 在 Android 明确返回不支持。均已自动化验证。
- 通过、失败、跳过：自动化通过（前端 2 项 + 纯逻辑 1 脚本、Go 新 3 项、Android 新增 8 项 JVM 单测、真实论文通过）；真机 SAF provider、系统剪贴板图片写入、真机手势与取消时序跳过（归 P0-01）。
- 证据位置：`src/lib/image-viewer.ts`、`src/components/ImageViewer.vue`、`src/App.vue`、`test-image-viewer.ts`、`test-editor-ui.mjs`、`mdview/app.go`、`app_reading_test.go`、`android/.../image/ImageResolver.kt`、`ImageBindings.kt`、`ImageSaveStore.kt`、`ImageFileBindings.kt`、`AndroidImageGlue.kt`、`ImageSaveStoreTest.kt`。
- 剩余问题：Windows 在真实资源管理器中 `explorer /select` 的观感与 Android 真机外部目录/provider 另存为需真机/真桌面复核；剪贴板图片复制依赖 WebView Clipboard API，失败时提示“复制失败”。

**P1-04　查找、替换与批量撤销（已勾选）**

- 日期与提交：2026-12-27｜基线 `53db6c3`（未提交工作区）。
- 平台及环境：同 P1-01（Windows/Edge Playwright 与 Android 模式浏览器模拟；Android JVM 无新增原生桥接）。
- 命令或手测步骤：`test-search.ts`；`test-editor-ui.mjs` 的 P1 find/replace 三项与 viewport 用例；真实论文脚本中英文关键词查找跳转及替换/撤销/保存重开。
- 预期与实测：Windows `Ctrl+F`/`Ctrl+H`/`Enter`/`Shift+Enter`/`Esc` 与 F3；Android 底部浮动搜索栏可展开替换区、按钮适配 320/360/412 与横屏、软键盘弹出/视口缩小时当前匹配不被底部栏遮挡；查找区分大小写、正则、匹配计数与全部当前高亮；预览模式搜索渲染正文（支持跨行内样式文本），替换禁用并提示仅作用于源码；编辑/分屏搜索 Markdown 源码，替换单处/全部替换，全部替换单事务一次撤销；非法正则显示错误，零长度匹配跳过不卡死；正则匹配在独立 Worker 执行并带 1.5s 超时，结果受序号保护；只读文档禁止替换并给出另存为提示；输入法组合输入期间不触发 Enter/Ctrl+H 等快捷键；替换触发未保存标记/草稿机制并保留 P0-03 冲突检测；切换文档关闭查找并清空撤销状态。均已自动化验证。
- 通过、失败、跳过：自动化通过（P1-04 相关前端 5 项 + 纯逻辑 1 脚本、真实论文通过）；Android 真机软键盘高度/输入法组合/触控搜索栏与长文档性能实机跳过（归 P0-01）。
- 证据位置：`src/lib/search.ts`、`src/lib/preview-search.ts`、`src/lib/search.worker.ts`、`src/lib/search-async.ts`、`src/lib/cm-editor.ts`（编辑器高亮 StateField）、`src/App.vue`、`test-search.ts`、`test-editor-ui.mjs`。
- 剩余问题：超大文档预览高亮上限 500 个 `<mark>`、计数/替换上限 10000 处（超出显示 `+`）；真机输入法/软键盘适配待设备复核。

**v0.4.0 P1 全量回归、真实论文与性能记录**

- 全量回归：前端构建通过；18 个 `test-*.ts` 脚本通过；`test-editor-ui.mjs` 50 项 + `test-built-paper.mjs` 2 项全部通过；Android 模式构建产物测试 2 项通过；Go `go vet` 与 `go test` 通过（46 个顶层测试，含子测试 51 项通过）；Android 375 项 JVM 单测通过、lint 0 错误 7 条既有警告、`:app:assembleDebug` 成功（调试 APK 5,746,689 字节）；`wails build` 与 `wails build -nsis` 均成功，产出 `simplify2md.exe`（18,216,448 字节）与 `simplify2md-amd64-installer.exe`（8,852,454 字节）。未做真实 WebView2/安装器手动启动验收。
- 真实论文：对 `hybrid_auto` 论文临时副本（原件哈希前后一致、未入库）验证 13 张图全部显示、62 个公式渲染且无错误、KaTeX 字体全部加载；图片切图/缩放/旋转/另存/所在目录；公式放大/复制/源码/关闭；沉浸进出与章节进度；中英文查找跳转（论文原文无中文，中文检索在临时副本追加的标注段落验证）；替换/撤销/保存/重开/自动备份/冲突取消；关闭查看器滚动位置不变；无 JS 异常与资源加载错误（仅预览服务器 `/favicon.ico` 404）。
- 性能（同环境 20 次、预热 3 次，中位/P95）：100 KiB 分屏编辑 210.7/215.8 ms（P1 前同环境 214.5/216.2 ms）；1 MiB 分屏编辑 269.4/294.2 ms（前 277.0/287.4 ms）；1 MiB 分屏打开 323.6/369.4 ms（前 326.4/368.1 ms）；1 MiB 编辑模式打开 18.0/24.4 ms（前 18.7/22.3 ms）。无新增退化；对照 P2-04 目标仅 1 MiB 编辑打开达标，其余差距留 P2-04 处理。
- 资源体积：主 JS `index-*.js` 桌面 1,644.49 kB（gzip 547.16 kB，Android 模式 1,645.28 kB），`markdown.worker` 951.10 kB，新增 `search.worker` 1.19 kB；未新增第三方依赖。桌面便携版 18,216,448 字节、安装包 8,852,454 字节；Android 调试 APK 5,746,689 字节（正式签名 release 未生成，≤5 MB 目标待发布实测）。
- 跳过/待办：P0-01 真机验收仍未完成；真实 Windows/Android 设备上的窗口全屏、系统栏、剪贴板图片、SAF 另存与输入法适配待设备复核。P1-05/P1-06 由第三轮完成，见下方记录；P2 未实施。

### v0.4.0 P1-05 / P1-06 验收记录（第三轮）

记录日期：2026-12-27；基线：`53db6c3`（含前两轮与 Codex 复核修复的未提交工作区，未推送、未发布）。全量回归命令按计划顺序在 Windows 开发环境执行；前端 Playwright/浏览器模拟与原生 Go/Kotlin 单测、无头 Edge 实际 PDF 分开记录；当前环境仍无 Android 真机。

**P1-05　自包含 HTML 离线导出（第三轮原始记录，设备验收待补）**

- 日期与提交：2026-12-27｜基线 `53db6c3`（未提交工作区）。
- 平台及环境：Windows x64（Go 1.25、Wails v2.15.0、Edge 153.0.4234.48、Node 24）；Android Kotlin/JVM（JDK 21、Android SDK 36）与浏览器模拟；无真机。
- 命令或手测步骤：`test-export.ts`；`test-editor-ui.mjs` 的 4 项 HTML 导出/缺图/活动内容/切文档用例；`test-built-paper.mjs` 的打包与真实论文离线 HTML 导出用例（桌面与 Android 模式）；`go test ./...` 的 `TestSaveHtmlExport*`；`ExportStoreTest`；真实 `hybrid_auto` 临时副本导出、移开源目录后在全新离线浏览器上下文打开。
- 预期与实测：导出使用点击时 `source`（含未保存修改与纯编辑模式），沿用 Markdown 渲染/DOMPurify 与 `LoadImageForSrc` 授权；未滚动图片、重复引用、中文路径均一次解析并内联为 `data:`；Android `/media/<token>` 经现有授权抓取一次后内联，导出件不含临时令牌；KaTeX woff2、代码高亮、表格与样式内联，CSP `default-src 'none'; script-src 'none'; img-src data:; font-src data:; connect-src 'none'`；活动 `<script>`/`<iframe>`/`<style>`/`onerror`/内联 `url()` 被剥离；缺图/无权限/远程图弹窗列原因，取消不导出，继续写入文字占位且无外部请求；Windows 本地保存对话框 + 原子写入并拒绝覆盖 Markdown 原件，Android SAF 创建文档 + 稳定错误令牌/清理，重叠请求 `export-busy`，取消返回空；后台准备期间切换文档会中止；导出不改变脏标记、草稿、备份、撤销历史、最近文件或保存基线。真实论文临时副本离线打开：13 张图全部解码、62 个公式且无错误、2 个表格、中文标注可读、KaTeX 字体加载、0 脚本、0 外链请求；原件哈希前后一致。
- 通过、失败、跳过：自动化通过（前端纯逻辑新增 1 脚本 + HTML 相关界面 4 项 + 打包/真实论文构建产物用例 2 项；Go 导出 3 项；Android 新增 10 项导出存储单测，覆盖 HTML/PDF）；真实论文离线 HTML 通过；Android 真机 SAF 创建文档、系统文件管理器重名/撤销授权/真实浏览器打开跳过（归 P0-01 设备清单），0 失败。
- 证据位置：`mdview/frontend/src/lib/export-doc.ts`、`src/App.vue`、`test-export.ts`、`test-editor-ui.mjs`、`test-built-paper.mjs`、`mdview/app_export.go`、`app_export_test.go`、`android/.../storage/ExportStore.kt`、`ExportBindings.kt`、`AndroidExportGlue.kt`、`ExportStoreTest.kt`。
- 剩余问题：Android 真机 SAF provider 的目标重名/取消/权限撤销与写入失败时序需实机复核；Windows 真实保存对话框未手动点击（经 Go seam + 原生 `runtime.SaveFileDialog` 路径检查）；远程图片按离线要求不下载而列为原因。

**P1-06　PDF 预览、分页与导出（第三轮原始记录，设备验收待补）**

- 日期与提交：2026-12-27｜基线 `53db6c3`（未提交工作区）。
- 平台及环境：同 P1-05（Windows Edge 153 无头生成真实 PDF；Android 以 WebView 打印适配器实现，JVM 单测与编译验证；无真机）。
- 命令或手测步骤：`test-export.ts`；`test-editor-ui.mjs` 的 PDF 预览/选项/取消/失败/连点/缺图/320–1280 视口/超长段落用例；`test-built-paper.mjs` 的真实论文与固定样例 PDF HTML；`go test ./...` 的 `TestSavePdfExport*` 与 `TestRenderPdfWithEdgeProducesRealPdf`；PyMuPDF 离线检查实际生成的 `paper.pdf`/`sample.pdf`；`measure-long-doc.mjs --runs=20 --warmup=3`。
- 预期与实测：复用 HTML 导出内容与资源；PDF 对话框提供 A4 预览、10/15/20mm 页边距、页眉/页脚开关及文字、页码开关，修改后预览异步重排；分页等待 `document.fonts.ready` 与图片解码，普通图片/公式/表格行按块保持，超大图与宽公式缩放适配纸张，宽表格固定布局不截列，长表格跨页重复表头，长代码按行保留高亮续页，超长单段按文本边界切分；Windows Go 调用本机 Edge 无头 `--print-to-pdf`（临时 profile，`--no-pdf-header-footer`、A4 `@page` 零边距），校验 `%PDF-` 后原子写入，取消不渲染，渲染/写入失败保持已有目标不变，源路径保护与 `export-busy` 同 HTML；Android 由隐藏 WebView（进程内 `WebViewAssetLoader` 提供自包含 HTML、CSP 禁脚本/外链）经 `createPrintDocumentAdapter` 输出到缓存临时文件后拷贝到 SAF，渲染失败清理新建空文档，不改已有文件；导出后原文/脏标记/草稿/撤销/冲突基线不变。
  - 实际文件验证（Edge 无头 + PyMuPDF）：`hybrid_auto` 临时副本含中文标注 → 13 页 A4（594.96×841.92 pt），13 张 JPEG 全部嵌入，10 个字体（含 MicrosoftYaHeiUI 与 6 个 KaTeX 字体），1,439 个 KaTeX 文本 span，所有页有“第 N 页 / 共 13 页”，中文标注可提取，无空白页、无正文/图片越界，页眉/页脚位于页边距；固定样例 5 页，70 行表格全部存在且表头跨页出现 2 次，10 列宽表全部列存在，45 行代码全部存在，SVG 大图绘制边界位于内容区内，无正文越界。预览页数与导出 HTML `.pdf-page` 数及实际 PDF 页数一致；预览每页 `scrollHeight <= clientHeight`。
- 通过、失败、跳过：自动化通过（前端纯逻辑新增 1 脚本 + PDF 预览/分页/异常/视口 5 项 + 打包/真实论文构建产物用例 2 项；Go 新增 4 项 PDF 用例含真实 Edge 输出；Android 10 项导出存储单测中的 4 项 PDF 用例）；实际 PDF 离线分析通过；Android 真机 WebView 打印文本清晰度/分页/系统返回与 Windows 安装版/便携版手动点击保存对话框跳过（归 P0-01 设备清单与发布前桌面复测），0 失败。
- 证据位置：`mdview/frontend/src/lib/pdf-paginate.ts`、`src/components/PdfExportDialog.vue`、`test-export.ts`、`test-editor-ui.mjs`、`test-built-paper.mjs`、`mdview/app_export.go`、`app_export_test.go`、`android/.../storage/ExportStore.kt`、`storage/AndroidExportGlue.kt`、`android/print/PrintDocumentCallbacks.java`、`ExportStoreTest.kt`。
- 剩余问题：Windows PDF 依赖本机存在的 Microsoft Edge（缺失时明确报错不改文件）；无真实 Android 设备验证 WebView 打印适配器实际输出（`PrintDocumentCallbacks` 通过 SDK stub 同包构造器桥接隐藏回调，真机兼容性待 P0-01）；SVG 在 PDF 中以矢量绘制保留，未测试超大位图的内存峰值。

**v0.4.0 P1-05/P1-06 全量回归、真实论文、构建与性能记录**

- 全量回归（2026-12-27，最终构建）：桌面前端 `npm.cmd run build` 通过；19 个 `test-*.ts` 脚本通过；`test-editor-ui.mjs` **64 项** + `test-built-paper.mjs` **4 项**全部通过；Android 模式构建后 `test-built-paper.mjs` **4 项**通过；Go `go vet ./...` 与 `go test ./...` 通过（**53 个顶层测试**，无失败）；Android `:app:testDebugUnitTest` **387 项通过**（新增 10 项）、`:app:lintDebug` **0 错误、7 条既有警告（无新增）**、`:app:assembleDebug` 成功（调试 APK 5,751,026 字节，约 5.48 MiB；正式签名 release 因无签名材料未生成）。`wails build` / `wails build -nsis` 成功，便携版 `simplify2md.exe` 18,302,464 字节（约 17.45 MiB）、NSIS 安装包 `simplify2md-amd64-installer.exe` 8,884,471 字节（约 8.47 MiB）；未手动启动安装器/便携版。
- 依赖与体积：**未新增任何 npm / Go / Gradle 第三方依赖**，未引入 `@codemirror/search`、PDF 库或外部 CDN。桌面主 JS `index-*.js` 1,654.21 kB（gzip 550.83 kB；P1 基线 1,644.49/547.16，增 9.72 kB/3.67 kB），主导出逻辑拆为按需加载的 `export-doc` 15.18 kB（gzip 5.50）与 `PdfExportDialog` 15.20 kB（gzip 5.58）+ CSS 2.92 kB（gzip 0.94）；主 CSS 48.88 kB（gzip 9.34；基线 48.38/9.27）；`markdown.worker` 951.10 kB、`search.worker` 1.19 kB；Android 模式主 JS 1,654.92 kB（gzip 551.38 kB）。
- 真实论文与固定样例导出（临时目录产物不入库）：`hybrid_auto` 临时副本（原件哈希未变）导出 HTML 约 1.09 MB、PDF HTML 约 1.10 MB；离线 HTML 13 图全部解码、62 公式无错、2 表、KaTeX 字体加载、中文标注、0 脚本/0 外链请求；Edge 无头生成 `paper.pdf` 418,653 字节/13 页，PyMuPDF 校验 13 图、10 字体（含 6 个 KaTeX 字体）、无越界/空白页、每页页码正确。固定样例 5 页 PDF 238,457 字节，70 行表格/10 列宽表/45 行代码完整、表头重复、图片与公式在页内。导出耗时（桌面、导出模块首次按需加载）：论文 HTML 约 0.3 s、PDF 预览生成约 0.5 s、保存 IPC 约 0.05 s、Edge 实际渲染约 1.2–1.4 s；固定样例约 0.2 s / 0.15 s / 0.03 s / 1.2 s。
- 性能复测（同脚本同环境 20 次、预热 3 次，中位/P95）：100 KiB 分屏编辑 215.3/216.3 ms（P1 记录 210.7/215.8）；1 MiB 分屏打开 347.5/385.4 ms（前 323.6/369.4）；1 MiB 分屏编辑 299.2/310.5 ms（前 269.4/294.2）；1 MiB 编辑模式打开 21.0/24.8 ms（前 18.0/24.4）。本轮导出代码已按需拆包，主包仅增约 10 kB（gzip 3.7 kB）；与上一轮记录相比本次中位约高 2–11%，同环境重跑两次接近，暂无法区分环境波动还是额外模板/样式开销，P2-04 目标未达，留后续专项复测与优化；导出交互不参与正常阅读/编辑热路径。
- 跳过/待办：P0-01 真机验收仍未完成（Android 导出 SAF/网页打印、系统授权撤销、真实输入法/手势等按 `android/README.md` 设备清单复核）；Windows 安装器/便携版手动启动与真实保存对话框点击待发布前复测；正式签名 APK 体积待发布构建；P2-01～P2-04 未实施。

### v0.4.0 第三轮专项修复与 P2 复核（2026-12-27）

下列结果更新第三轮原始记录。勾选设置与主题表示实现和自动化通过，P0-01 仍单独验收。

- P1-05/06 已修复图片、公式、长列表及 Unicode 混排分页。输出前复核溢出，单行表格高于可打印区域时提示并中止。Android 先生成并校验 PDF，再请求选择目标。拒绝原件、非空或长度未知的目标，写入失败不删除用户文件，可能残留空文件或部分内容。
- P2-01/02 在“更多 → 阅读设置”统一排版、六种主题、进度条、常亮和备份。覆盖 320 px 布局、偏好保留、跟随系统、恢复默认及未保存正文保护。
- P2-03 使用按需加载的 fflate 0.8.2。覆盖中文、空格、同名不同目录、重复引用、文件与目录冲突、未保存内容、缺图与越界拒绝。hybrid_auto 的 ZIP 解出 1 个 Markdown 和 13 张逐字节一致的图，仅用解压内容重开，62 个公式正常。
- 导出核验使用真实论文临时副本并追加中文标记。离线 HTML 通过图片、字体、公式与外部请求检查。Windows 实际调用 Go 端 Edge 打印，论文 13 页、13 图，混排 10 页保留 2000 组中文及末尾标记，宽表 10 页保留 70 行表格、45 行代码及列表末尾。三份 PDF 均与预览页数一致，无空白页。样本未入库。
- 桌面 20 个 TS 脚本、68 项界面与 6 项生产构建测试通过。首次全跑字体选择器歧义已修正，图片复制超时一次，单测和整套复跑均通过。Go vet 通过，54 个顶层测试通过。Wails 便携版 18,316,800 字节，NSIS 安装包 8,889,703 字节。沿用开发构建版本配置，未发布。
- Android 隔离副本离线构建 Debug、未签名 Release 成功，Debug 签名验证通过。JVM 393 项通过，lint 离线 0 错误、1 条 WebView JavaScript 警告，检查范围与联网运行不同。Android 模式生产页面 6 项通过。
- P2-04 四项时间目标中三项通过，1 MiB 分屏打开 323.9 ms 超过 300 ms。见[性能记录](optimization-plan.md)。待补正式签名包体积、Windows 安装与原生保存对话框、Android 实机 WebView 打印回调与取消、SAF 写入及解压迁移、P0-01 同签名升级等设备测试。

### v0.4.0 P2-04 开发与回归（2026-12-27）

- 长文档首次打开不再逐块提取行号与签名。默认正文调整中文字体顺序，PDF 使用固定字体，修正测量容器与预览字体不同造成的跨页溢出。旧基准的打开预热实际只有两次，修正后按三次预热、20 次测量复核。两轮四项中位数均达标。最终 1 MiB 分屏打开 293.3 ms，分屏编辑 246.3 ms，比前次慢 61.0 ms，距上限仅 3.7 ms，保留为回归关注项。 [完整数据及 P95](optimization-plan.md#p2-04-复核与共享渲染器2026-12-27)。
- 主页面与 Markdown Worker 共用渲染模块，桌面全部 JS 缩小 15.8%。两个 APK 内均核对共享模块和 Worker 字节。Windows 便携版、NSIS、Android Debug 和未签名 Release 构建成功，Debug 签名验证通过。开发构建未更改版本号。
- 20 个 TS 脚本、68 项编辑器界面、7 项桌面生产页面、7 项 Android 生产页面通过。Go vet 及 54 个顶层测试通过。Android JVM 393 项通过，离线 lint 0 错误、1 条既有 WebView JavaScript 警告。
- hybrid_auto 离线 HTML、ZIP 解压重开与公式检查通过。Edge 实际导出论文 13 页、13 图，混排与宽表各 10 页，三份 PDF 页数与预览一致，未发现空白页。宽表 70 行及代码 45 行齐全。
- 待验收项包括正式签名 APK 体积与同签名升级、P0-01 真机清单、Android WebView 打印与 SAF、Windows 安装和原生文件选择器。

### v0.4.0-rc1 本地验收（2026-12-27 至 28 日）

候选版本进入功能冻结。Android 使用 AOSP Android 14 API 34 x86_64、WebView 113.0.5672.136、1080 × 1920，测试文件位于模拟器 Documents 下。

- [x] 首次安装与升级。独立验证 RC1 冷启动。以 v0.3.1 标签 53db6c3 构建调试基线，使用同一调试证书和包名执行 adb install -r，版本码 30199 → 40001。首次安装时间一致。最终安装包 SHA-256 为 `2013499b2453932d78558381081f9a9180a57cec1745e2f3209f0f5d75bb442c`，与设备 base.apk 一致。
- [x] 数据保留。覆盖后重开中文及空格目录中的文档，正文、图片字节和阅读位置一致。最终复测第 7 节仍在屏幕 y=546，暗色偏好保留。正常保存后，备份哈希与保存前原件一致。模拟器冷启动后能读取已保存内容。同长度外部改写触发冲突，取消后保留外部版本。强制停止再启动可恢复编辑器草稿，磁盘仍为外部版本。
- [x] 原生导出。通过 Android 系统文件选择器写出 HTML、PDF、ZIP。首次授权目录后直接完成导出，取消选择保留原件。修复后的最终调试包用 28 节中文样例复测，PDF 3 页、28 节及图片完整，HTML 内嵌图片和公式，ZIP 解出 Markdown 和关联图片，正文按 LF 对齐、图片按字节比较均一致。
- [x] 论文复核。修复打印回调后，用 hybrid_auto 副本导出 PDF 13 页、13 图，页数与预览相同，各页均有文本。HTML 含 62 个公式与 13 张内嵌图，ZIP 含 14 个条目，图片字节一致。原始 Markdown 哈希一致。后续首次授权及保存修复使用上述中文样例复测。
- [x] 回归。允许 WebView 在写入 PDF 时确定页数。修正流式文件摘要被重复计算的问题，统一打开、冲突检测与恢复校验。返回前台遇到未变化的 SAF 文档时跳过重载，保留导出状态。JVM 395 项、前端界面 69 项、Android 生产页面 7 项通过，离线 lint 0 错误、1 条既有警告。
- [x] Windows 隔离验证。修正版本资源、NSIS 文件关联备份和含空格路径的打开命令。使用当前用户权限和临时注册表路径，验证官方旧版 EXE 与 RC1 EXE 的安装、覆盖、单实例打开论文、卸载恢复及保留用户另选的关联。
- [x] Windows 11 专业版 10.0.22631 管理员验收（2026-12-28）。UAC 提权后以 NSIS 静默模式完成 RC1 全新安装、卸载、GitHub v0.3.1 官方包安装、原路径覆盖升级及再次卸载。新旧版本安装后的 EXE 哈希均与对应便携版一致。官方旧包卸载项显示 0.2.2，已按发布包 SHA-256 确定其来源，升级后显示 0.4.0。
- [x] 桌面与开始菜单。实际启动公共桌面和所有用户开始菜单快捷方式，均指向 Program Files 下的安装文件。使用独立用户配置，覆盖升级后恢复旧版最近文档，原文哈希一致。经 Windows Shell 打开含中文及空格的 .md 和 .markdown 文件，冷启动及同窗口转交均通过。
- [x] 卸载恢复。隔离测试复现递归删除安装目录导致自存文档丢失。改为仅删除安装文件及空目录，复测文档保留。安装与卸载均通知 Shell 更新关联。管理员卸载后已核实程序目录、公共快捷方式、卸载项及两个 ProgID 均移除。测试前两种扩展名均无默认处理程序，验收脚本补回旧安装遗留的空字符串值并复核。非空默认程序恢复在隔离注册表中验证。
- [x] 本轮桌面生产页面 7 项、Go 测试和 vet 通过。RC1 安装器 SHA-256 为 `5739f63449fcd85f0a85702b0b1c1fb55ec5928ad8fb65555bc052be3edd8db0`。交互式向导各页和 Windows Authenticode 签名仍待验证。
- [ ] 发布时验证正式 APK 签名、体积及真机覆盖升级。v0.3.1 正式证书 SHA-256 为 `0f8202d5487992e60ed7dc23b879b1e70ed13066894c071bdd11c4bf151219a6`。继续按 [Android 设备清单](../android/README.md#验证) 核验输入法、旋转、权限撤销、不同文档提供程序与 WebView 版本。

## v0.4.1　兼容性与性能

根据 v0.4.0 实测处理导出兼容性、资源开销和真机反馈，复测顺延项。

## v0.5.0　文档工作区

- [ ] 保留默认单文档界面。Windows 提供可隐藏的左侧文件浏览器，正文居中，右侧保留大纲。
- [ ] 多标签页、快速切换、文件名与全文搜索、收藏、书签和工作区恢复。
- [ ] 大纲跟随当前章节，支持搜索标题和记忆折叠状态。
- [ ] 在 v0.4.0 文档保护基础上增加历史版本浏览与恢复。验证不同标签页之间的草稿、撤销与阅读位置相互独立。

## v0.6.0　科研阅读增强

- [ ] 段落批注、选中高亮、定位跳转和批注汇总导出。批注独立存储，核对原文未被修改。
- [ ] 公式编号与交叉引用、参考文献、自定义 LaTeX 宏，改善矩阵、分段函数及宽公式显示。
- [ ] 收集 KaTeX 无法渲染的真实样例，按兼容性收益、离线体积和速度评估可选 MathJax 模式。

## v0.7.0　文档迁移

评估跨设备文档迁移、导入导出和版本管理，优先支持离线工作流。

## v1.0.0　稳定版

- [ ] 集中验证双端交互一致性、无障碍、性能、文件兼容性、安装升级与自动化回归覆盖。
- [ ] 发布安装包校验文件，覆盖从旧版本升级并保留用户数据的场景。

## 尚未排期

- 编辑辅助包括粘贴或拖入图片自动写入 `images/` 并生成引用、快捷插入表格和公式及代码块、可视化表格编辑、智能列表续写、括号配对、自定义快捷键和移动编辑工具栏。
- 导出扩展优先考虑长图片，其次是 Word。
- 暂缓 AI 聊天、账号系统、自建云同步、插件市场、实时协作、完整 PDF 编辑器和知识图谱。

## 性能目标与技术选项

以下为通用参考值。v0.4.0 采用[版本计划](v0.4.0-plan.md)中 P2-04 的专项指标。复测时记录设备、构建版本、测试样本与运行次数，区分浏览器模拟和原生实测。历史数据与测量方法见[优化方案](optimization-plan.md)。

| 指标 | 建议目标 |
| --- | ---: |
| Windows 冷启动 | ≤ 1 秒 |
| 1 MB 文档打开 | ≤ 500 ms |
| 1 MB 文档编辑至预览更新 | ≤ 400 ms |
| Windows 便携版体积 | ≤ 25 MB |
| Android APK 体积 | ≤ 10 MB |

按测量结果评估 Web Worker 后台解析、分段渲染、可视区域优先加载和图片缓存动态预算。保留 Mermaid 按需加载，评估低频语言高亮延迟加载。随功能改动逐步拆分 `App.vue`。

## v0.4.0 第二轮独立复核

- P1-01 至 P1-04 补充修正：暂停后常亮、图片重复另存和复制时切图、重复公式定位、正则等待期间的旧匹配、后台搜索失败、连续 Enter 误写及第 501 处以后的预览定位。超过 10,000 处匹配时阻止部分批量替换，提示缩小范围。
- 本地复核：18 个 TypeScript 脚本、57 项界面及产物测试、Android 模式 2 项产物测试、Go vet 和 46 个顶层测试通过。隔离构建 Android 单测 377 项通过，离线 Lint 为 0 错误、1 条警告。与此前环境不同，不能据此认定其他警告已消除。
- Windows WebView2 测试宿主和 Debug APK 提取资源的浏览器模拟均显示论文 13 张图、62 个公式。WVD 源码匹配 15 处，预览含公式可见文本共 16 处。Windows 注入 F11 键盘事件验证了原生窗口全屏及还原。安装器交互、资源管理器定位、系统剪贴板与 Android 真机仍待验证，P0-01 保持未勾选。
- [第三轮 OpenCode CLI 指令](v0.4.0-round3.md)仅覆盖 P1-05 和 P1-06。

## 每轮回归

以[构建和测试说明](../README.md)为入口。运行编辑器与生产版图文测试，确认图片、公式、保存重开和跨文档撤销正常。使用本地 `hybrid_auto` 论文副本复核 13 张图、62 个公式和字体加载，记录实际运行或跳过的用例。完成一项后勾选对应条目，附上验证结果或关联提交。
