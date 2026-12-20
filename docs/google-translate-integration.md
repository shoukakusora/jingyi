# Google 翻译扩展分析与字幕翻译接入说明

本文记录对 [Google Translate（Chrome Web Store）](https://chromewebstore.google.com/detail/google-translate/aapbdbdomjkkjkaonfhkkikfgjllcleb) 的代码/程序分析结论，以及鲸译 `v1.4.0` 将其翻译能力接入视频字幕翻译的设计与实现。

## 1. 分析对象与方法

- 扩展 ID：`aapbdbdomjkkjkaonfhkkikfgjllcleb`；分析版本：**2.0.18**（Manifest V3）。
- 来源：Chrome Web Store 官方 CRX + 本机 Chrome 用户目录中的已安装副本，两者版本一致。
- 方法：仅静态解包和分析，不执行其中的脚本；不修改、不复制其代码或凭据。
- 代码形态：Closure Compiler 编译后的压缩代码（含 jspb/protobuf 运行时），没有可维护的源码，也未找到官方开源仓库。包内主要文件：

| 文件 | 作用 |
| --- | --- |
| `manifest.json` | MV3 清单；权限 `activeTab / contextMenus / storage / offscreen / scripting`，无 `host_permissions` |
| `main_compiled.js` | Background service worker：语言检测、TTS 播放调度、右键菜单、打开设置 |
| `bubble_compiled.js` | 注入所有页面与 iframe 的 content script：划词气泡、翻译请求、TTS 按钮、Google 翻译跳转 |
| `popup_compiled.js` / `popup.html` | 工具栏弹窗：手动输入翻译、划词翻译入口 |
| `options_compiled.js` / `options.html` | 选项：目标语言、划词后气泡行为等 |
| `offscreen_compiled.js` / `offscreen.html` | 离屏文档，仅用于 `AUDIO_PLAYBACK` 播放 TTS 音频 |
| `_locales/*`、图标、CSS | 多语言文案与静态资源 |

## 2. 程序行为与能力边界

经静态搜索与代码阅读，该扩展的实际能力为：

1. **划词翻译气泡**：监听选区，调用 Google 翻译接口，弹出译文、词典/音译、语言切换、源/目标 TTS 朗读按钮、在 Google 翻译中打开等。
2. **弹窗手动翻译**：输入文本后翻译；弹窗还提供跳转到 Google 翻译首页/设置的入口。
3. **右键菜单**：对选中文本打开 Google 翻译；对图片打开图片翻译页面（跳转 URL，非本地 OCR）。
4. **语言检测**：通过 `chrome.tabs.detectLanguage` 与本地判断决定是否显示气泡。
5. **整页翻译**：由 Chrome 浏览器内置翻译提供（扩展文案明确写着“Page translation is built into Chrome”），不是该扩展自己实现的页面替换引擎。
6. **TTS 朗读**：通过 Google 文本转语音接口获取音频，在 offscreen 文档播放。

**没有发现的能力**：没有 `SpeechRecognition`、`MediaRecorder`、`captureStream`、`getUserMedia`、`tabCapture`、`transcrib`、字幕轨道或视频识别相关代码；没有 ASR、没有视频音轨、没有字幕生成/导出功能。它不能为“视频识别字幕”提供语音识别或字幕时间轴。

### 翻译接口与凭据

扩展的划词翻译使用 Google 的 one-platform 接口（`translate-pa.googleapis.com` 下的翻译/语言列表/TTS 端点），共享代码中还保留 `/translate_a/t`、`/translate_a/single` 等旧路径。其在代码中内置了一个 Google 自有 API Key，仅适用于 Google 自己的扩展。

**本项目的处理**：不读取、不复制、不复用该内置 Key，也不把其压缩代码拷贝进鲸译。鲸译按相同目标（使用 Google 翻译能力）重新实现了字幕翻译客户端。

## 3. 接入方案（按用户选择）

用户确认的范围：

- 接入方式：**同时支持 Google Cloud Translation 官方 API 与免 Key 网页接口**，在设置中切换。
- 应用范围：**本地视频工作台 + 网页视频音轨识别**的字幕翻译。
- 语音识别（ASR）与字幕翻译相互独立：ASR 由设置中的「语音识别引擎（ASR）」决定——默认接入 API（DeepSeek `/v1/tools/asr`），也可选 **内置 Whisper Base 本地离线识别**（无需 Key、不上传音频）；Google 引擎只负责字幕翻译。YouTube 双语字幕、网页、PDF、图片、邮件等其他翻译不受影响。

### 3.1 设置项

`src/shared/defaults.js` 新增：

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `subtitleEngine` | `ai` | `ai` 使用当前模型 API；`deepseek` 复用顶部「模型 API」的 Base URL / API Key / 主模型（v1.6.0 新增，无独立 Key 字段）；`google-official` 使用官方 Cloud Translation；`google-web` 使用免 Key 网页接口 |
| `googleApiKey` | 空 | 仅 `google-official` 需要，保存在本机 `chrome.storage.local` |

设置页新增「视频字幕翻译引擎」卡片：引擎下拉框、Google Key 输入与显隐切换、官方/实验性说明、「测试字幕翻译」按钮。选择 `google-official` 时若未填 Key，保存/测试会给出明确提示。

### 3.2 调用路由

- 本地视频工作台与网页视频音轨识别在 `HY_TRANSLATE` 消息中显式携带 `engine` 字段；其余调用方（YouTube、网页、PDF、图片、邮件）不携带该字段。
- Service Worker 中 `translateTexts()` 只在 `scene === 'subtitle'` 且显式传入 `engine` 时进入字幕引擎分派：`deepseek` 在 AI 分支内强制 `provider='deepseek'` 但直接使用顶部 `apiBase` / `apiKey` / `model`；`google-official` / `google-web` 进入 Google 路径；未传 `engine` 时仍走原有 AI 翻译管线。因此作用范围被限制在两类音轨识别字幕，不会改变其他翻译。
- 缓存键在非默认引擎前加入引擎前缀（`deepseek|...` / `google-official|...` / `google-web|...`），不同引擎及 AI 模型之间互不污染。
- 本地视频工作台内的翻译结果也按「引擎 + 目标语言」分别缓存：切换引擎后再次点击「识别并生成字幕」会复用已识别原文，只重新翻译；切回旧引擎时已有译文仍可复用。视频音轨识别在启动时固定当次运行的引擎。

### 3.3 Google 官方 API 模式

- 端点：`POST https://translation.googleapis.com/language/translate/v2?key=<用户填写的 Key>`。
- 请求体：`{ q: [...], target: <目标语言>, format: 'text', source?: <非 auto 时> }`；按批次去重后发送，≤32 条/批、≤12000 字符/批，2 路并发。
- 响应解析：读取 `data.translations[].translatedText`，解码 HTML 实体后返回；结果顺序与请求一致。
- 错误映射：Key 无效 → `GOOGLE_AUTH`；API 未启用/权限被拒 → `GOOGLE_FORBIDDEN`；限流/配额 → `GOOGLE_RATE_LIMIT`；5xx/网络错误自动退避重试。错误信息给出中文提示，不包含 Key。
- 未配置 Key → `GOOGLE_NO_KEY`；本地视频工作台和网页音轨识别在启动前都会校验并阻止继续。
- 官方 API 的启用、结算与配额由 Google Cloud 管理；需要用户自行创建 API Key。

### 3.4 免 Key 网页接口模式（实验性）

- 这是与 Chrome 扩展所使用内部接口不同的一条公开网页接口，不需要 API Key，也不复用其内置 Key。
- 批量：`GET https://translate.googleapis.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=<目标语言>&q=...&q=...`，按 URL 长度（≤2500）与条数（≤16）分组。
- 单条/兜底：`POST https://translate.googleapis.com/translate_a/single`，表单参数 `client=dict-chrome-ex&sl=auto&tl=...&dt=t&q=...`。批量请求遇到限流、验证码页面或异常时自动降级为逐条 POST。
- 错误处理：429/5xx/网络错误会重试；返回 HTML 验证码页面时提示 `GOOGLE_BLOCKED`。不发送 API Key。
- 该接口不是 Google 官方开放 API，可能因网络、地区、频率限制、验证码或接口变更而失效；界面与文档均标注为实验性，并建议高频/正式使用改用官方 API 或当前 AI 模型。

### 3.5 界面与提示

- 设置页：新增引擎卡片，显示当前模式说明、作用范围、「测试字幕翻译」结果。
- 本地视频工作台：顶栏新增「翻译：…」按钮，显示当前字幕引擎并可点击打开设置；切换引擎后状态提示「点击识别并生成字幕继续」。
- 网页视频音轨识别：弹窗在启动前检查 Google 官方 Key；内容脚本启动时再次校验；错误码加入致命翻译错误集合，遇到 Key 无效、限流、验证码等情况会停止并提示，而不是静默显示原文。
- 弹窗状态区新增「视频字幕」一行，显示当前字幕翻译引擎。
- README、设置页使用速查同步补充说明。

## 4. 变更位置

| 位置 | 变更 |
| --- | --- |
| `src/shared/defaults.js` | `subtitleEngine` / `googleApiKey` 默认值；引擎规范化函数 |
| `src/background/service-worker.js` | Google 官方/网页客户端、批处理、错误映射、缓存键与引擎路由 |
| `src/options/options.*` | 视频字幕翻译引擎卡片、Google Key、测试按钮与校验 |
| `src/pages/video.*` | 本地视频工作台的引擎选择感知、按引擎缓存、重译与引擎按钮 |
| `src/content/video-asr.js` | 网页音轨识别的引擎校验、传递与致命错误处理 |
| `src/popup/popup.*` | 弹窗状态显示字幕引擎；启动前检查 Google 官方 Key |
| `scripts/test_worker.js` | 官方/网页接口、批处理、错误、缓存与作用域单测 |
| `scripts/e2e.js` | 设置页、Google 官方/网页重译、导出内容、ASR 复用等端到端测试 |
| `README.md` | 使用与限制说明、测试数量 |

## 5. 验证

- 单元测试：**184 / 184 通过**（含 Google 官方端点、Key、批量去重、实体解码、缓存、错误映射；网页批量/单条/降级/验证码；未显式传 engine 时仍走 AI 模型；DeepSeek API 字幕引擎复用顶部 Base URL / API Key / 主模型、缺顶部 Key 提示与缓存隔离；以及内置 Whisper 离屏路由、无 Key、语言/会话透传、错误映射与 WAV 解码）。
- Edge 端到端测试：**137 / 137 通过**（含设置页引擎切换与缺 Key 校验、测试按钮、Google 官方/网页接口、DeepSeek API 选项的独立 Key 隐藏/复用顶部配置/测试/本地视频重译/弹窗状态、本地视频重译且不重复 ASR、导出 SRT 内容、网页音轨识别走 Google 官方、弹窗状态显示，以及内置 Whisper 真实本地识别、WorkBuddy 无 Key 翻译等）。
- 另外用真实 Google 网页接口对 `translate_a/t`、`translate_a/single` 的请求/响应格式与限流行为做过探测；并在 Edge 中加载本扩展、通过 Service Worker 的 `translateTexts` 以 `engine: 'google-web'` 实际翻译了两句英文（成功返回中文译文，约 0.8 秒），验证了扩展内真实网络链路。官方 API 用无效 Key 验证了错误响应结构；**没有使用真实 Google Cloud Key 做成功联调**，需用户在设置中填写自己的 Key 后通过「测试字幕翻译」确认。
- 测试中使用 SW 全局变量 `__HY_GOOGLE_OFFICIAL_BASE__` / `__HY_GOOGLE_WEB_BASE__` 将 Google 端点指向本地 Mock 服务器，保证 CI 不访问外部网络；生产环境默认真实 Google 端点。

## 6. 限制与合规说明

- Google 官方 API 需要 Google Cloud 项目、启用 Cloud Translation API、API Key 与计费/配额；官方未提供永久免费无限制额度。
- 免 Key 网页接口为实验性、非官方支持，可能触发限流或验证码；在 Google 服务不可达的网络环境中两种 Google 模式都会失败（ASR 仍可用 DeepSeek 或内置 Whisper，可切回当前 AI 模型翻译）。
- 不集成 Google 扩展的划词气泡、TTS、整页翻译、图片跳转等无关功能；如果需要“朗读字幕”，可采用浏览器 `speechSynthesis`，不使用 Google 内部凭据。
- 未复制 Google 扩展的任何代码或内置凭据；如需自行复核，请从 Chrome Web Store 下载其官方 CRX。分析仅用于理解接口能力与产品边界。

## 7. 参考

- [Google Translate — Chrome Web Store](https://chromewebstore.google.com/detail/google-translate/aapbdbdomjkkjkaonfhkkikfgjllcleb)
- [Google Cloud Translation 文档](https://cloud.google.com/translate/docs)
- [启用 Cloud Translation API](https://console.cloud.google.com/apis/library/translate.googleapis.com)
