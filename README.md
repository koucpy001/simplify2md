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
- **文内查找**：Ctrl+F 匹配计数，编辑区选中定位 + 预览黄色高亮，F3 循环跳转
- **大纲导航**：标题抽取，点击直达，随阅读位置高亮当前标题
- **编码与换行保真**：自动识别 UTF-8 / GB18030 / Big5，CRLF / LF 按原样写回，不损坏老文件；保存采用临时文件 + 原子替换（该承诺仅适用于 Windows；Android 端为"写入失败回滚 + 启动对账恢复"，见下文 Android 章节），中途崩溃也不会写坏原文
- **文件关联与单实例**：双击 `.md` / `.markdown` 在已有窗口打开；应用外修改自动重载，有未保存改动时弹窗询问
- **暗色主题 · 字数统计 · 最近文件与启动恢复 · 未保存关闭守卫**
- **应用内更新检查**：启动自动检查 + 手动触发，区分"网络失败"与"已是最新"
- **mermaid 流程图**：` ```mermaid ` 围栏按需动态渲染，消毒后注入、主题跟随；渲染失败保留原文
- **代码块复制**：每个代码块悬浮"复制"按钮，一键复制源码
- **图片查看**：点击放大后支持滚轮 / 双指缩放、拖动、双击缩放和原图查看；加载失败区分文件缺失、权限不足和格式不支持，并可原地重试
- **阅读体验**：按文档记忆阅读位置（切换文档、重启、旋转和改字号后仍回到原段落）；字体、字号、行距、正文宽度可即时预览并保存
- **主题**：跟随系统主题，也可手动选择亮色 / 暗色并切回跟随系统
- **目录折叠与阅读进度**：大纲可折叠；预览模式可用阅读进度条
- **自动保存草稿**：编辑内容节流自动保存，重启可恢复；主动放弃后清理草稿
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

## 快捷键

| 按键 | 功能 |
|---|---|
| `Ctrl+O` / `Ctrl+S` | 打开 / 保存 |
| `Ctrl+Shift+S` | 另存为（无标题文档首次保存同此） |
| `Ctrl+F` | 查找（`Enter` 下一个、`Shift+Enter` 上一个） |
| `F3` / `Shift+F3` | 下一个 / 上一个匹配 |
| `Esc` | 关闭查找 / 取消弹窗 |

## Android 版

同一份 Vue 前端跑在原生 Kotlin + WebView 外壳里，渲染/编辑管线与 Windows 版一致。
系统要求：**Android 7.0（API 24）及以上**。
平台细节见 [android/README.md](android/README.md)。

<p align="center">
  <img src="docs/screenshots/android-light.png" width="300" alt="Android 浅色阅读界面">
  <img src="docs/screenshots/android-dark.png" width="300" alt="Android 暗色阅读界面">
</p>

手机默认进入预览。顶部保留文件名、编码和保存状态，“更多”菜单提供大纲、主题、统计和更新检查。打开只读文件时，保存按钮显示为“另存为”。有最近记录时，点“打开”后可从列表重开或选择“从设备选择”。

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
- **`http://` 远程图片不加载**：Android WebView 默认禁止明文（非 HTTPS）网络流量，文档里的 `http://` 图片会显示为加载失败；`https://` 远程图片与本地图片不受影响。桌面版无此限制。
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
npx tsx test-v031.ts       # v0.3.1 阅读设置 / 阅读位置 / 主题 / 图片查看纯逻辑
node --test test-editor-ui.mjs test-built-paper.mjs
# 长文档延迟复测（可选，需先 npm run build）：node measure-long-doc.mjs --runs=20 --warmup=3
cd ..
go test ./...          # Go 嵌入前端构建产物，需先生成 frontend/dist
```

> Windows CI 使用 Edge 验证编辑器、图片加载和生产构建中的 KaTeX 字体。仓库自带图文用例。
> 本地有 `hybrid_auto/` 中的 FMCW SAL 论文和配图时，额外检查 13 张图和 62 个公式。论文不入库。

## 技术栈

Wails v2 (Go + WebView2) · Vue 3 · CodeMirror 6 · markdown-it · KaTeX · highlight.js · fsnotify

## 目录结构

```
mdview/            应用主体（Go 后端 + Vue 前端）
  main.go          Wails 入口
  app.go           文件读写、编码/换行检测、外部监听、图片加载
  frontend/src/
    App.vue        界面与交互
    lib/cm-editor.ts    CodeMirror 编辑器装配
    lib/markdown.ts     渲染管线（含 mineru 转义修复、公式行距修正）
  build/           图标与安装器工程
hybrid_auto/       本地渲染测试样本（不入库）
```

## License

[MIT](LICENSE)
