# Android 发布签名与发布流水线 — 操作交接

> 本文是 **todo 21（签名）与 todo 22（`release.yml` 三 job 重构）的操作规格**，
> 供在 Windows 端完成签名链路（生成 keystore、上传 Secret、本地验签）后接手。
>
> 代码侧已完成的部分见 `android/app/build.gradle.kts` 的 "Release signing + version
> injection" 段：签名判别与版本派生**已实现并验证**，本文只描述**剩余的人工步骤**。

---

## 0. 为什么签名必须在本地做

release APK 必须用非 debug 证书签名，否则装不上、也无法覆盖更新。而 **keystore 是发布私钥，
不应落在共享/云端服务器上** —— 因此生成、备份、上传都应在自己的机器上完成，
仓库里只保留 Secret 的**名字**，值只存在于 GitHub Secrets。

---

## 1. 生成 keystore

已有 release keystore 可跳过本节。

**Windows（cmd / PowerShell）** —— 若装了 Android Studio，可直接用它自带的 keytool：

```bat
"C:\Program Files\Android\Android Studio\jbr\bin\keytool.exe" -genkeypair -v ^
  -keystore simplify2md-release.jks ^
  -alias simplify2md ^
  -keyalg RSA -keysize 2048 -validity 10000 ^
  -storetype PKCS12
```

**Linux / macOS**

```bash
keytool -genkeypair -v \
  -keystore simplify2md-release.jks \
  -alias simplify2md \
  -keyalg RSA -keysize 2048 -validity 10000 \
  -storetype PKCS12
```

要点：

- 别名 `simplify2md` 即后面 `ANDROID_KEY_ALIAS` 的值；
- **PKCS12 要求 store password 与 key password 相同**，就用同一个并存入密码管理器；
- `-validity 10000`（约 27 年），Google 要求至少 25 年；
- **keystore 必须离线备份** —— 丢失后无法再发布同包名更新，只能换包名。

---

## 2. base64 编码

**Linux / macOS**

```bash
base64 -w0 simplify2md-release.jks > keystore.b64
```

**Windows PowerShell**（系统没有 `base64` 命令）

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("simplify2md-release.jks")) | Set-Content -NoNewline keystore.b64
```

> 不要用 `certutil -encode`：它会插入换行与 `-----BEGIN/END-----` 头，需要额外清理。

---

## 3. 写入 4 个 GitHub Secret

| Secret 名称 | 值 |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | `keystore.b64` 的全部内容（**单行、无换行**） |
| `ANDROID_KEYSTORE_PASSWORD` | store password |
| `ANDROID_KEY_ALIAS` | `simplify2md`（必须与 keytool 的 `-alias` 一致） |
| `ANDROID_KEY_PASSWORD` | key password（PKCS12 下与 store password 相同） |

**方式一：`gh` CLI**

```bash
# Linux / macOS / cmd
gh secret set ANDROID_KEYSTORE_BASE64 -R <owner>/<repo> < keystore.b64

# 其余三个交互式输入（不回显、不进 shell 历史）
gh secret set ANDROID_KEYSTORE_PASSWORD -R <owner>/<repo>
gh secret set ANDROID_KEY_ALIAS          -R <owner>/<repo>
gh secret set ANDROID_KEY_PASSWORD       -R <owner>/<repo>
```

> **PowerShell 注意**：`<` 是保留操作符，`gh secret set X < file` 会报错。改用管道：
>
> ```powershell
> Get-Content -Raw keystore.b64 | gh secret set ANDROID_KEYSTORE_BASE64 -R <owner>/<repo>
> ```

**方式二：GitHub 网页**
`https://github.com/<owner>/<repo>/settings/secrets/actions` → **New repository secret** → 逐个添加。

**校验**（GitHub 只允许列出名字，值永远读不出来）：

```bash
gh api repos/<owner>/<repo>/actions/secrets --jq '.secrets[].name'
```

---

## 4. 本地签名构建与验签（todo 21 的真 Secret 验收）

`android/app/build.gradle.kts` 直接读取环境变量，因此无需 CI 即可本地验收。

**Windows PowerShell**

```powershell
$env:ANDROID_KEYSTORE_PATH     = "C:\path\to\simplify2md-release.jks"
$env:ANDROID_KEYSTORE_PASSWORD = "<store password>"
$env:ANDROID_KEY_ALIAS         = "simplify2md"
$env:ANDROID_KEY_PASSWORD      = "<key password>"

cd <repo>\android
.\gradlew :app:assembleRelease -PrequireSigning=true

# 验签（把 36.0.0 换成本机已装的 build-tools 版本）
& "$env:ANDROID_HOME\build-tools\36.0.0\apksigner.bat" verify --print-certs `
  app\build\outputs\apk\release\app-release.apk
```

**通过标准**

- 产物是 `app-release.apk`（**不是** `app-release-unsigned.apk`）；
- 证书 DN **不含 `CN=Android Debug`**。

**反向验证（证明门禁有效）**

```powershell
Remove-Item Env:ANDROID_KEYSTORE_PATH
.\gradlew :app:assembleRelease -PrequireSigning=true   # 期望 BUILD FAILED
```

设计上：缺少签名材料时，分支/PR 构建只打 warning 并产出 unsigned；
一旦显式传 `-PrequireSigning=true`，Gradle 在**配置期**即抛错，**绝不产出 unsigned**。

---

## 5. 清理与备份

- 删除 `keystore.b64`（已上传完毕）；
- **离线备份 `simplify2md-release.jks`**；
- 确认仓库内无签名材料：`git status --porcelain | grep -E '\.(jks|keystore|p12|b64)$'` 应为空。
  建议在 `.gitignore` 中加入 `*.jks`、`*.keystore`、`*.p12`、`*.b64`。

---

## 6. todo 22：`release.yml` 重构为三 job

### 目标结构

```
build-windows (windows-latest) ─┐
                                 ├─→ publish (ubuntu-latest)  ← 唯一创建 Release
build-android (ubuntu-latest)  ─┘
```

两个构建任务并行，只有 publish 任务创建 Release。

### 必须保留 / 不得改动

- `on: push: tags: ['v*']` 与 `permissions: contents: write` 原样保留；
- **Windows 产物的命名与内容不变**：`simplify2md.exe`、`simplify2md-amd64-installer.exe`，
  以及 `wails build -nsis -s -ldflags "-X main.appVersion=$GITHUB_REF_NAME"`；
- `release-notes.md` 的生成逻辑（含 `git describe` 取上一标签）不变，
  只是搬进 `build-windows` 并作为 artifact 上传（这样 `publish` 不需要完整 git 历史）；
- `gh release create` **只允许出现在 `publish` 中一次**；
- tag 构建**绝不产出 unsigned**。

### 关键步骤

- `build-android`：先预检 `ANDROID_KEYSTORE_BASE64` 非空（为空即 fail），
  再解码到临时文件，然后
  `./gradlew :app:assembleRelease -PrequireSigning=true -PappVersionName="$GITHUB_REF_NAME"`。
  前端构建由 todo 3 的 Gradle 任务 `stageFrontendAssets` 唯一负责
  （与 `android-ci.yml` 同一设计，不重复 `npm ci`）。
- `publish`：`needs: [build-windows, build-android]`，用 `actions/download-artifact`
  显式取回 `release-notes.md` 与各产物，再运行[发布脚本](../.github/scripts/publish.sh)。
  [工作流](../.github/workflows/release.yml)只在标签推送时触发。
- 同名版本或草稿已存在、查询失败时停止。检查现有版本及附件后再决定下一步，工作流不会自动删除已有发布。
- 仓库变量 `RELEASE_DRAFT_TAG` 仅在与标签完全相同时生效。RC 草稿同时保留预发布标记。

| 标签示例 | 直接发布 | 命中草稿变量 |
| --- | --- | --- |
| v0.4.1 | `--latest` | `--draft` |
| v0.4.1-rc3 | `--prerelease` | `--prerelease --draft` |

在仓库根目录运行 `bash .github/scripts/test-publish.sh`。该测试用模拟命令覆盖四种标记、已有版本及查询失败，不访问 GitHub。

### 验收

```bash
# 建议先用预发布 tag 试跑，避免误标 Latest
git tag v0.3.0-rc1 && git push origin v0.3.0-rc1

gh run list --workflow=release.yml --limit 1
gh release view v0.3.0-rc1 --json assets --jq '.assets[].name'
```

期望：3 个资产（两个 exe + `simplify2md-v0.3.0-rc1.apk`），
且该 Release 是 **Pre-release**（`-rc1` 不匹配 `^vX.Y.Z$`）。

```bash
gh run view <run-id> --log | grep release-notes.md
```

确认 `publish` 确实下载并使用了 `dist/release-notes.md`。

正式发版：`git tag v0.3.0 && git push origin v0.3.0` —— 此时才使用 `--latest`。

---

## 7. 版本派生规则（已在构建脚本中实现）

- `versionName` = tag 去掉 `v` 前缀，后缀保留（`v0.3.0-rc1` → `0.3.0-rc1`）；
- **先判 tag 性再解析**：仅当显式传 `-PappVersionName` **或** `GITHUB_REF_TYPE == 'tag'`
  才进入解析；分支/PR 构建在解析前回退占位值（`0.0.0` / `1`），
  因此分支名不会被当成版本解析、`android-ci` 不会因此变红；
- `versionCode = major*1000000 + minor*10000 + patch*100 + channel`，
  channel：正式版 `99`，预发布取后缀末尾整数（`-rc1` → 1、`-beta.2` → 2），
  须落在 1–98；无末尾整数（`-alpha`）、越界（`-rc0` / `-rc99`）、
  `major > 2099`、`minor/patch > 99` 一律显式失败；
- 由此同一版本的正式版 versionCode 严格大于其任何预发布
  （`v0.3.0` = 30099 > `v0.3.0-rc2` = 30002），可顺序覆盖安装。

---

## 8. 完成后需要回报的内容

1. `gh api repos/<owner>/<repo>/actions/secrets --jq '.secrets[].name'` 的输出（应 4 个名字）；
2. 本地 `apksigner verify --print-certs` 的输出（证书 DN，确认不含 `CN=Android Debug`）；
3. 反向验证结果（无签名材料 + `-PrequireSigning=true` → BUILD FAILED，且未产出 unsigned）；
4. 预发布 tag 试跑的 `gh release view ... --json assets` 输出；
5. APK 体积预算的确认数字（用于把 CI 的体积步骤由"记录 + 警告"改为硬门禁）。
