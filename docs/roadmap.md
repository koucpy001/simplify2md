# simplify2md 功能完善与版本路线图

当前基线为 [v0.4.1 正式版](https://github.com/koucpy001/simplify2md/releases/tag/v0.4.1)。下一版见 [v0.5.0 文档工作区计划](v0.5.0-plan.md)。以下为建议排期，尚未承诺发布日期。

## 优先顺序

1. P0 先保证草稿及时写入、多文档状态隔离和授权边界。
2. P1 实现文件浏览、文档切换、会话恢复、快速打开和大纲导航。
3. P2 按实测结果安排全文搜索、书签与历史对比，优先解决已复现的内存问题。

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

- [ ] P0-01　Android 14 模拟器调试版及正式签名升级通过，真机待验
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
- [x] P2-04　发布前四项性能中位数达标，正式 APK 3.82 MB。发布后分屏打开波动转入 v0.4.1 跟踪。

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
- [x] [正式发布](https://github.com/koucpy001/simplify2md/actions/runs/52335640320)。APK 3,820,840 字节，签名证书 SHA-256 与 v0.3.1 一致，为 `0f8202d5487992e60ed7dc23b879b1e70ed13066894c071bdd11c4bf151219a6`。Android 14 独立模拟器正式版 30199 → 40099 覆盖成功，UID、首次安装时间和 SAF 持久授权保留，重开读到外部追加的正文。
- [ ] 真机覆盖升级及 [Android 设备清单](../android/README.md#验证) 待验。

## v0.4.1 兼容性与性能

按[专项复现与性能基线](v0.4.0-review.md)安排以下三轮。先把临时复现场景写入回归套件，确认旧版失败后再修复。第一轮及第二轮 P1-01 至 P1-03 已完成本地验收，P1-04 仍需真机和正式签名验证。

### 第一轮　保存与导出正确性

- [x] P0-01　双端返回保存字节摘要。验证保存后立即外部改写、状态回读失败后改写、冲突弹窗期间再次改写。三者都须重新提示，取消后外部内容与本地编辑分别保留。保存过程中继续输入，后续保存无自身写入误报，切换文档后旧回调不能污染新文档。
- [x] P0-02　统一普通另存为和编码失败后的 UTF-8 另存为。开启备份时，已有目标先备份，状态未知或备份失败时不写入。覆盖同路径仍检测冲突。覆盖新建、取消、只读、权限撤销和磁盘空间不足。
- [x] P0-03　PDF 保留跨页表格的标题、合计及全部正文。115 行样例在预览、Windows Edge PDF 和 Android 打印结果中各有 1 个标题、1 个合计、115 行有序正文。表头重复，末页无裁切，无法排版时明确指出原因。复测 hybrid_auto 的 13 图、62 公式。

#### 第一轮本地验收（2026-12-29）

- 双端 SaveFile 接收预期目标摘要，空串代表目标不存在。Go 返回实际编码及换行转换后的字节摘要，Android 返回 SaveStore 校验后的摘要。前端直接更新基线，独立判断文档会话和保存期间的新编辑。取消与备份失败时保留原编码。原生写前复核缩小了并发窗口，外部程序在最终检查与写入之间改写仍受操作系统和 SAF 提供程序能力限制。
- 五个旧版失败场景已加入 `mdview/frontend/test-editor-ui.mjs`。另覆盖二次确认及同路径另存为、UTF-8 补救取消及备份、切换文档后的延迟回调、UTF-8 目标备份失败，共 9 项新增。Go 和 Kotlin 覆盖摘要及旧目标拒写。权限撤销和空间不足使用模拟错误。
- Go vet、go test -count=1、20 个 TypeScript 脚本通过。Edge 曾出现图片复制提示及页面启动超时，最终 `node --test --test-concurrency=1 test-editor-ui.mjs test-built-paper.mjs` 85/85 通过，Android 模式生产产物 7/7 通过。Android JVM 396/396，Lint 0 错误、4 警告（3 条依赖版本、1 条 WebView 配置）。
- Android 14 独立模拟器安装调试包。SAF 连续保存两次生成两份历史备份，外部改写后触发冲突，确认时再次改写会再次提示，取消后外部内容保留。论文副本连续编辑保存后，强停冷启动恢复最新正文。快速输入与返回键连用的一次检查中，冲突弹窗背后仍显示“已保存”，需要在第二轮复核软键盘输入提交时序和未保存标记。
- 使用 hybrid_auto 原始论文的副本。双模式生产回归核对 13 图、62 公式、离线 HTML 及 ZIP 解压重开。原始 Markdown 的 SHA-256 前后均为 `28c7ac7d55b69265320fce784d71a381521e45088fbe2664428c2655a88ee808`。
- Windows 用生产前端生成打印 HTML，再经临时 Go 测试调用 renderPdfWithEdge。Android 由安装的调试包经系统选择器导出。PyMuPDF 逐页检查两端论文均为 13 页、13 图，无空白页。两端长表均为 4 页，每页有表头，首页 CAPTEST、末页 SUMTEST 各 1 次，ROW0 至 ROW114 顺序完整。另有超高单行拒绝导出、长段落、超长列表项、大图混排回归。
- 本地构建标识 `v0.4.1-rc1`，Android 版本码 40101。Windows 便携版及 NSIS、Android Debug 和未签名 Release、SHA256SUMS.txt、验证 PDF 位于忽略目录 `mdview/build/bin/v0.4.1-rc1/`。真机、Windows 安装升级和正式签名仍待验收。

### 第二轮　兼容性与性能

- [x] P1-01　草稿原子写入及文件监控。模拟中途失败、强杀与放弃，旧草稿完整且已放弃内容不复活。Windows 验证保存后 500 ms 内的外部写入、替换和删除。
- [x] P1-02　统一图片路径规则，验证 ZIP 解压重开及重复引用。对照 10、100、500 图测导出耗时与峰值内存。优先去除重复 DOM 扫描，随后按实测决定是否流式处理。超限或取消时原文可继续编辑。
- [x] P1-03　同机两轮各预热 3 次、测量 20 次并记录 P95。每轮中位数要求 100 KiB 分屏编辑 ≤ 200 ms，1 MiB 分屏编辑 ≤ 250 ms、分屏打开 ≤ 300 ms、纯编辑打开 ≤ 20 ms。另测查找开启、图文论文与纯文本，记录差异。
- [ ] P1-04　Android 真机记录机型、系统、WebView 和文件提供程序。验证正式版升级、权限撤销、中文输入、旋转、手势取消、强杀恢复和各格式导出。Windows 复测安装向导、原生另存为与卸载恢复。

#### 第二轮本地验收（2026-12-29，v0.4.1-rc2）

- **P1-01**　Windows 和 Android 复用同目录临时文件、同步和原子替换。覆盖写入失败、残留临时文件、保存后迟到的草稿回调及后台补存。Windows 合并 60 ms 内的文件事件后比对内容摘要，复测相同字节不误报、快速外部改写、替换和删除。保存前仍独立检查冲突。
- **P1-02**　图片路径先去查询串与片段，再解码文件名和图片根目录。覆盖空格、加号、编码井号、重复图片、非法路径、图片过大及取消。按来源分组处理导出节点，Android ZIP 复用读取的图片字节。真实论文 ZIP 解压重开通过。
- **P1-03**　长篇普通段落和标题分组布局，按原段落定位。实测长文末尾查找、滚动到底和查找栏打开时连续输入。测量口径为本机 Edge 1280×800、生产前端和模拟桌面桥接，运行 measure-long-doc.mjs，每轮预热 3 次、实测 20 次。单位为 ms，每格为中位数 / P95。

| 项目 | 第一轮测量 | 第二轮测量 | 中位数目标 |
| --- | ---: | ---: | ---: |
| 100 KiB 分屏编辑 | 132.5 / 133.4 | 132.1 / 133.5 | ≤ 200 |
| 1 MiB 分屏编辑 | 153.5 / 158.8 | 153.7 / 159.6 | ≤ 250 |
| 1 MiB 分屏打开 | 142.9 / 155.6 | 140.3 / 151.7 | ≤ 300 |
| 1 MiB 纯编辑打开 | 17.9 / 20.8 | 17.9 / 23.4 | ≤ 20 |

补测同口径分屏样例。1 MiB 纯文本打开 38.6 / 41.1、编辑 138.5 / 143.0。hybrid_auto 论文打开 87.9 / 92.6、编辑 203.6 / 209.8，打开计时到预览文本可用，图片加载单独验收。1 MiB 开启“章节 88”查找后编辑 244.0 / 392.1，并行运行其他测试时测到 254.4 / 425.6。查找开启时尾延迟仍偏高。

导出对照使用 45,993 字节的同一论文图片和不同引用路径，每档单次，计到模拟保存桥接收到结果。每格为耗时 ms / JS 堆与后备存储采样峰值 MiB，Edge CDP 约 8 ms 采样，可能漏掉同步峰值，不含原生进程和落盘。

| 图数 | HTML 改前 | HTML 改后 | ZIP 改前 | ZIP 改后 |
| ---: | ---: | ---: | ---: | ---: |
| 10 | 63 / 15.5 | 65 / 16.3 | 25 / 14.9 | 17 / 11.6 |
| 100 | 82 / 31.7 | 80 / 26.2 | 161 / 54.3 | 79 / 31.3 |
| 500 | 235 / 121.0 | 218 / 63.5 | 653 / 115.2 | 271 / 115.1 |

500 图 ZIP 峰值仍约 115 MiB。整包 Base64 桥接仍需完整缓冲，单独流式压缩无法消除这部分开销。后续先测低内存真机，再决定是否改为分块传输与原生写入。

**P1-04 本地证据和缺口**

- Android 14 x86_64 独立模拟器，WebView 113.0.5672.136，本地 ExternalStorageProvider。Debug 40101 覆盖到 40102，保留最近文档。系统 LatinIME 及临时测试输入法复现正文变化仍显示“已保存”。修复后编辑即时标脏，组合输入提交后首份草稿为中文。验证旋转、强停恢复、放弃后重启、只读另存和普通保存。后续编辑仍有 30 秒草稿节流，强停前未落盘的输入可能丢失。
- 通过测试 instrumentation 释放论文目录持久授权，重启重新授权后成功导出。HTML 内嵌 13 图、62 公式，ZIP 14 个条目逐字节核对，PDF 13 页、13 图、无空白页。原始论文 SHA-256 与第一轮一致。手势取消用浏览器合成事件复核。真机、日常中文输入法、第三方文件提供程序、正式签名升级留待验收。
- Windows 通过临时用户级 NSIS 副本运行向导、覆盖安装、检查两个快捷方式和卸载。文件关联、卸载项和快捷方式重定向至测试位置，卸载恢复 .md 和 .markdown 原关联并保留同目录文档。WebView2 原生另存为中文路径，哈希一致。未复测管理员范围安装。
- 双端原生安装和导出在本轮草稿时序补丁前执行，补丁后重测 Android 前台中文草稿、直接强停恢复及保存，重新完成双端构建与自动化。Go vet、go test、20 个 TypeScript 脚本、界面与桌面产物 89 项、Android 模式产物 7 项、Android JVM 397 项通过。Lint 0 错误、4 警告。Windows 便携版、NSIS、Android Debug、未签名 Release 和 SHA256SUMS.txt 位于本地忽略目录 mdview/build/bin/v0.4.1-rc2/。

### 第三轮　维护与发布验收

- [x] P2-01　按保存修复需要提取状态转换，保留桥接一致性测试。模拟导出模块加载失败，确认显示错误、可退出并可重试。统一查看器取消手势，取消不触发切图或缩放。
- [x] P2-02　用模拟命令验证正式版、RC 和各自草稿的发布标记，重跑不会删除公开版本。分批处理 Actions 与 Gradle 弃用告警。
- [x] 发布回归与签名检查见下方 RC5 和正式发布记录。实体设备及管理员安装验证顺延。

#### 第三轮本地验收（2026-12-30，v0.4.1-rc3）

- **保存**　将目标状态判断和保存结果处理提取到 `file-safety.ts`，区分另存目标、缺失摘要、确认删除和二次修改。状态不完整时阻止写入。保存回调区分旧文档、已保存和保存期间继续编辑，双端桥接接口保持不变。
- **导出**　原实现遇到模块加载失败后，错误处理会再次请求失败的模块。浏览器会缓存这次失败。现将 HTML、PDF 和 ZIP 放在同一按需加载模块，重试使用构建产物自身的地址和新的查询参数。PDF 弹窗样式随主界面加载。验证首次加载失败后原地重试、取消和未保存状态，以及生产包 HTML 重试后仍能打开样式正常的 PDF 弹窗。ZIP 在整包编码前释放输入图片引用，尚未复测 500 图峰值。
- **手势**　图片、公式查看器收到 pointercancel 后恢复本次拖动或双指缩放前的状态，忽略剩余触点的抬起事件。两端界面逻辑通过浏览器模拟，真机手势仍归 P1-04。
- **发布保护**　[发布脚本](../.github/scripts/publish.sh)在创建前分页查阅已有标签。同名 Release、草稿或查询失败均停止，去掉删除步骤。[模拟测试](../.github/scripts/test-publish.sh)覆盖正式、RC、两类草稿和重跑，已接入 CI。三份工作流 YAML 本地解析通过，未推送标签、未调用真实发布或签名流程。详见[签名及发布说明](../android/SIGNING.md)。
- **构建兼容**　更新三份工作流的 Actions 版本并统一 Node 24。Android CI 显示完整 Gradle 弃用警告。本地跟踪到两条多字符串依赖声明来自 AGP 8.13.1 内部的 LintFromMaven 和 Aapt2FromMaven。保留 Gradle 9.1.0，不屏蔽警告。升级 Gradle 10 前需先升级兼容的 AGP 并复核 Kotlin、Lint 和签名构建。
- **回归**　Go vet 和 go test、20 个 TypeScript 脚本、Edge 界面和桌面生产产物 93/93、Android 模式生产产物 8/8、Android JVM 397/397 通过，Lint 0 错误、4 条既有警告。hybrid_auto 论文 13 图、62 公式、离线 HTML、PDF 打印内容及 ZIP 解压重开通过。另测跨页长表、超大图片和 Unicode 混排。未重复执行系统安装、设备端打印及真机验收。
- **产物**　Windows 便携版及 NSIS、Android Debug 与未签名 Release（版本码 40103）、校验文件和测试日志位于本地忽略目录 `mdview/build/bin/v0.4.1-rc3/`。四项 SHA-256 与原始构建产物一致，两个 APK 都含 Android 桥接、导出模块及 KaTeX 字体。Debug 签名已核验。正式证书与同签名升级留待发布验收。

### v0.4.1 发布候选验收（2026-12-30，RC5）

暂停新增功能。RC5 取代 RC3 和 RC4，已完成本地回归。P1-04 和发布前验收保留未勾选，尚缺真机、管理员安装和正式签名升级证据。

#### 原生兼容性与数据保留

- [x] Windows 11（10.0.22631）WebView2。用 v0.4.0 正式版程序及 RC3、RC4、RC5 原始程序依次覆盖安装。NSIS 测试副本使用当前用户权限，将安装目录、文件关联、卸载项和快捷方式指向隔离位置。每次核对已安装程序与目标 EXE 哈希，升级前后分别比对 6、7、10 个测试文件，文档、最近文件配置、草稿与备份均未被升级改写。
- [x] Windows 强停后升级、恢复草稿、保存、单实例打开中文路径、原生另存、外部修改冲突取消和另存均通过。RC5 卸载移除程序和两个快捷方式，恢复 .md 原关联，保留安装后另选的 .markdown 关联。安装目录内测试文档及隔离配置、备份哈希未变。
- [x] Android 14 x86_64 模拟器，WebView 113.0.5672.136，DownloadsProvider。只读模拟器会话内使用临时用户。旧版 Debug 40001 分别覆盖到 RC3 和 RC4，再由 RC4 覆盖到 RC5（40105）。旧包为 v0.4.0-rc1，与 v0.4.0 标签之间仅发布工作流不同。升级前后首装时间和 SAF 读写授权保留，每次均核对 4 个配置、草稿或备份文件的哈希。
- [x] Android 验证暗色主题、最近文档、草稿恢复、旋转、保存清稿、强停重开。独立空白用户首次安装 RC5，无其他用户的最近记录或草稿。通过系统选择器保存后卸载，外部文档内容仍为 `CleanRC5`。

#### 验收中修复的问题

1. **RC4**　UTF-8 BOM 令首行标题变成普通文字，YAML 图片目录和大纲也会解析错误。仅解析时去掉文件开头的 BOM，保留源码及内部字符。5 个解析检查及生产包保存重开用例通过。Windows 原生另存前后字节一致。
2. **RC5**　PDF 预览样式污染主界面，关闭弹窗后 800 px 视口的应用高度缩至 224 px。将根元素样式限定在导出文档。自动化复测恢复到 800 px，Windows、Android 实际导出一页 PDF 后界面正常。
3. **RC5**　打包 ZIP 时编辑器的 LF 覆盖了原文 CRLF。按导出快照的换行设置写入 Markdown。双端原生 ZIP 解压后同一 UTF-8 BOM、CRLF 中文样例与原件 SHA-256 一致（`3728ce2abd768700eaa17512cde4e48a8c5d07979c0b66b506ae5b91f03b77f0`）。未扩展到其他编码或逐行保留混合换行。

#### 构建与待验收项

- [x] Go vet、go test、20 个 TypeScript 脚本通过。首轮 Edge 测试有一项在进入草稿用例前等待页面启动超时，完整串行复跑 94/94。Android 模式生产测试 9/9、JVM 397/397、Lint 0 错误和 4 条既有警告。两个生产前端均复测 hybrid_auto 论文 13 图、62 公式、字体、离线导出和 ZIP 重开。原生打印仅使用短样例。
- [x] Windows 便携版和 NSIS、Android Debug 和未签名 Release 的 SHA-256 与构建输出一致。日志、测试样例及校验文件位于本地忽略目录 `mdview/build/bin/v0.4.1-rc5/`。仅核验调试证书。
- [ ] 复测原始管理员 NSIS 安装、覆盖升级、系统范围快捷方式与卸载恢复。Android 真机按 P1-04 清单补测中文输入法、手势、文件提供程序和权限撤销。
- [x] [正式发布](https://github.com/koucpy001/simplify2md/actions/runs/52762738664)使用提交 `0c06759`。Android 14 模拟器同证书覆盖升级 40099 → 40199，首次安装时间、原文、授权、主题、历史备份及已写入草稿保留。首次强停未看到恢复提示，确认旧版草稿落盘后复测通过。三个附件 SHA-256 核对一致。上文临时构建与验收路径为历史记录，发布后已清理相关缓存。

## v0.5.0　文档工作区

以下为方向总览，任务拆分、优先级、验收样本和可顺延范围以[专项计划](v0.5.0-plan.md)为准。

### 第一轮 P0 本地验收（2026-12-30）

- [x] P0-01　草稿停输 1 秒、连续编辑 4 秒触发，失败可重试。Android 14 x86_64 模拟器连续 10 次强停后恢复并追加，逐次比对文件。首次人工确认，后 9 次从发出输入命令到读回新内容用时 1,141–1,207 ms。仅保证恢复最后一次成功写入的快照。
- [x] P0-02　隔离文档状态及异步结果。状态层 4 份文档交替 100 次，界面同名文档交替 100 次，另测迟到的打开、保存、预览和图片结果。
- [x] P0-03　Windows 目录边界与越界、循环联接测试通过。模拟器系统选择器授权包含论文副本的目录，首层识别 1 个 Markdown，重启后持久权限为只读（`0x1`）。授权失败和单文件回退见[专项记录](v0.5.0-plan.md)。
- 前端 21 个逻辑脚本、桌面生产与界面 102/102、Android 生产 9/9、Go vet 和全量测试通过。Android JVM 399/399，离线 Lint 0 错误、1 条 WebView JavaScript 警告。离线结果不代表以往依赖版本提示已修复。
- 双模式生产测试使用 hybrid_auto，核验图片、公式、离线 HTML/PDF 与 ZIP 重开，覆盖 BOM/CRLF、长表、超长段落、大图和混合 Unicode。Android 调试 APK 的原生 WebView 逐图滚动后 13 图宽度有效、62 公式、0 个公式错误、无页面横向溢出。Windows 隔离启动便携版打开副本并退出，核对标题与文件哈希，渲染数量由 Edge 生产测试确认。原文 SHA-256 保持 `28C7AC7D55B69265320FCE784D71A381521E45088FBE2664428C2655A88EE808`。
- 本地构建标识 `v0.5.0-rc1`（Android 50001），仅用于第一轮验证。Windows 便携版、NSIS、Android Debug、未签名 Release 及 SHA256SUMS.txt 位于忽略目录 `mdview/build/bin/v0.5.0-p0/`。未签名发布、未创建标签。
- [ ] 真机、第三方文件提供程序、Windows 原始安装器与正式签名升级留待发布候选验收。

### 第二轮 P1　文档工作区（2026-12-30）

- [x] P1-01　默认保留单文档模式。从“更多 → 文档工作区”开启可收起的 Windows 文件树或 Android 抽屉，按需展开子目录。
- [x] P1-02　桌面标签与移动文档列表，重复打开定位原文档，按文档隔离撤销、阅读位置和保存状态，保存失败保留标签。
- [x] P1-03　可关闭会话恢复。保留具名文档顺序、模式和当前位置，失效文档独立提示，草稿恢复独立于会话开关。
- [x] P1-04　Ctrl+P 或快速打开按名称及相对路径过滤已枚举文件，Ctrl+F 继续查找当前文档。
- [x] P1-05　大纲跟随、筛选、重复标题定位及按文档记忆折叠状态。

详细数据与设备范围见[第二轮实施记录](v0.5.0-plan.md#第二轮实施记录2026-12-30)。

### 第三轮 P2　工作区效率与性能（2026-12-31）

- [x] P2-01　工作区全文搜索。主动扫描授权目录，按路径、行号和上下文跳转，可停止并查看跳过项。模拟桥接 1,000 份约 50 MiB 文档，首条结果 105 ms。
- [x] P2-02　文件收藏、段落书签及重启恢复。增加前文后重新定位，失效或存在歧义时提示。
- [x] P2-03　近期 5 份备份与当前编辑内容逐行对比，显式确认恢复，保留未保存状态和外部修改检查。修正 Windows 短中文编码检测同分时结果不稳定的问题。
- [x] P2-04　1 MiB 分屏开启查找后编辑 P95 为 156.7 ms。500 图 ZIP 的 JS 堆及后备存储采样峰值为桌面 63.6 MiB、Android 模式 68.9 MiB。Android 模拟器导出后 501 项逐字节验证通过。

构建、样本和测量范围见[第三轮实施记录](v0.5.0-plan.md#第三轮实施记录2026-12-31)。

### 第四轮 RC　v0.5.0-rc4 本地部分通过，冻结功能（2026-12-31）

- [x] [代码审查与专项回归](v0.5.0-plan.md#rc4-本地记录)覆盖草稿隔离、冲突基线、异步切换、持久授权和资源释放。前端 22 个脚本、桌面 126 项、Android 模式 11 项、Go vet/test、Android JVM 403 项通过，Lint 0 错误、1 条既有警告。
- [x] Windows 原生启动和隔离 NSIS 验证通过，v0.4.1 升级、快捷方式、关联、卸载后原关联恢复及用户后改关联保留，34 个测试文件未被改写。
- [x] Android 14 模拟器完成 Debug 首装、升级、恢复、旋转、返回、系统撤权及重新授权，真实论文 HTML、PDF、ZIP 导出成功。
- [x] [最终原生验收](v0.5.0-plan.md#rc4-最终原生验收)使用原始 Windows NSIS 经 UAC 管理员安装正式版 v0.4.1，再覆盖到 RC4。公共快捷方式、机器级文件关联、卸载和测试文档保留通过。卸载后用验收脚本还原了两组原本为空的注册表值。
- [x] Windows 便携版打开论文静置 20 分钟，41 次响应检查通过。Android 模拟器 30 分钟完成 324 轮切换，测试前后两次模拟后台回收均恢复未保存文字。WebView 113 的直接内存采样会触发崩溃，改用系统本地采样并单独记录。
- [ ] 在 Android 真机复核输入法、权限撤销、低内存恢复和大图集导出。正式签名与 v0.4.1 同签名升级留到发布阶段。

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
