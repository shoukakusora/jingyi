# 内置 Whisper 离线 ASR 设计与验证（v1.5.0 起，v1.6.0 更新）

本文记录鲸译 `v1.5.0` 新增「内置 Whisper 本地语音识别（ASR）」的设计、离线保证、配置方式、验证结果与已知限制；`v1.6.0` 在字幕翻译引擎中新增 **DeepSeek API** 选项（直接复用顶部「模型 API」的 Base URL / API Key / 主模型，无独立 Key 输入框），相关校验、测试与计数已同步更新到本文。

## 1. 目标与范围

- **新增**：设置页「语音识别引擎（ASR）」可选择 **内置 Whisper Base**（多语言、量化 ONNX 模型，随扩展离线打包），在浏览器本地完成语音转写。
- **作用范围**：本地视频字幕工作台、网页视频音轨识别（任意网页 HTML5 `<video>`，含 YouTube）。
- **不改变**：字幕翻译引擎（AI / Google 官方 / Google 网页接口）继续独立选择；YouTube 双语字幕、网页、PDF、漫画/图片、邮件等翻译不受影响。
- **默认**：`asrEngine: 'api'`（DeepSeek `/v1/tools/asr`，与原版本一致）；升级不会改变已有行为。用户可在设置中切换到 `builtin`。
- **目标**：无需 API Key、无 API 费用、音频不上传；支持中文（普通话）、英语等常见语言与自动语言检测。

## 2. 运行时、模型与离线打包

| 文件 / 目录（`vendor/asr/`） | 大小 | 说明 / 来源 |
| --- | ---: | --- |
| `transformers.min.js` | 0.89 MB | `@huggingface/transformers@3.8.1` 浏览器 ESM 构建（含 `@huggingface/jinja`、`onnxruntime-web`）；Apache-2.0；SHA-256 前缀 `aa5002b70e789798` |
| `ort-wasm-simd-threaded.jsep.wasm` | 21.6 MB | ONNX Runtime Web WASM 后端（由 transformers.js 依赖带入）；MIT；SHA-256 前缀 `c46655e8a94afc45` |
| `ort-wasm-simd-threaded.jsep.mjs` | 44 KB | ONNX Runtime Web 加载胶水；SHA-256 前缀 `08fb86ec433c78bf` |
| `models/whisper-base/onnx/encoder_model_quantized.onnx` | 23.2 MB | Whisper Base 编码器（q8）；来源 `onnx-community/whisper-base`；SHA-256 前缀 `5862993336bf33ac` |
| `models/whisper-base/onnx/decoder_model_merged_quantized.onnx` | 53.7 MB | Whisper Base 合并解码器（q8）；同仓库；SHA-256 前缀 `fa3ef9902734ce5a` |
| `models/whisper-base/*.json`、`tokenizer.json`、`vocab.json` 等 | 约 4.1 MB | 模型配置、生成配置、预处理器、分词器 |
| `samples/sample-en.wav` / `sample-zh.wav` | 142 KB / 156 KB | 设置页「测试内置 ASR」与自动化测试音频（Windows SAPI 合成 16 kHz 单声道 16-bit PCM） |
| `licenses/`、`THIRD_PARTY.md` | 文本 | 上游许可与来源说明（见第 8 节） |

合计约 **103.6 MB（98.8 MiB）**。全部随扩展安装包与源码包分发，不需要首次运行时下载。

### 强制离线

`src/asr/offscreen.js` 在加载器初始化前固定设置：

```js
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = chrome.runtime.getURL('vendor/asr/models/');
env.useBrowserCache = false;                 // chrome-extension:// 不支持 Cache API
env.backends.onnx.wasm.wasmPaths = chrome.runtime.getURL('vendor/asr/');
env.backends.onnx.wasm.numThreads = 1;       // 不依赖 SharedArrayBuffer / COOP-COEP
env.backends.onnx.wasm.proxy = false;
```

- 模型名固定为 `whisper-base`，`dtype: 'q8'`，`device: 'wasm'`。
- 运行时只向 `chrome-extension://<id>/vendor/asr/...` 读取文件，不访问 Hugging Face、jsDelivr、npm 或模型 API。
- 离屏页没有 API Key 访问逻辑，也不会把音频写入存储或日志。
- `manifest.json` 增加：
  - `"permissions": ["offscreen"]`（创建本地推理离屏文档）
  - `"content_security_policy": { "extension_pages": "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'" }`（仅允许扩展自带的 WASM 与脚本；未放开 `unsafe-eval`）。

## 3. 架构与消息流

```
本地视频工作台 (src/pages/video.js)        网页内容脚本 (src/content/video-asr.js)
   │ 解码音轨 + VAD → 16k WAV 片段            │ captureStream → 6s WAV 片段
   └────────────── HY_ASR {audio, engine, sourceLang, session} ──────────────┐
                                                                             ▼
                                     Service Worker (src/background/service-worker.js)
                                     handleAsr()
                                       ├── engine === 'api'      → 原有 DeepSeek /v1/tools/asr 逻辑（不变）
                                       └── engine === 'builtin'  → handleBuiltinAsr()
                                                │ 校验 base64 / ≤8MB / RIFF 头
                                                │ ensureAsrOffscreen(): chrome.offscreen.createDocument(...reasons:['WORKERS'])
                                                │ HY_OFFSCREEN_PING 轮询就绪（20s 上限）
                                                └── HY_OFFSCREEN_ASR {audio, sourceLang, session} ──┐
                                                                                                     ▼
                                                    离屏文档 src/asr/offscreen.html + offscreen.js (ES module)
                                                      ├─ HY_ASR_WAV.decodeBase64() → 16kHz 单声道 Float32Array
                                                      ├─ 懒加载 pipeline('automatic-speech-recognition','whisper-base')
                                                      ├─ sourceLang === 'auto' ? detectLanguage() : 使用显式代码
                                                      ├─ pipeline(samples, {language, task:'transcribe'})
                                                      └─ 串行队列（enqueue）+ 按 session 缓存自动检测语言
                                                                                                     │
                                       Service Worker 规范化文本、错误映射后返回 {ok, engine:'builtin', text, language, ...}
                                                                                                     ▼
                                                                    调用方 → 立即走 HY_TRANSLATE（所选字幕翻译引擎）
```

### 3.1 离屏文档与通信细节

- Service Worker 通过 `chrome.offscreen.createDocument({ url: 'src/asr/offscreen.html', reasons: ['WORKERS'], justification })` 创建离屏页；创建后用 `HY_OFFSCREEN_PING` 轮询，确认 ES 模块与消息监听已加载（最多 20 秒）。
- 离屏页收到 `HY_OFFSCREEN_ASR` 后进入 `S.queue` 串行队列；同一时刻只运行一个模型推理任务，避免 ONNX Runtime 会话并发冲突。Service Worker 等待响应的超时为 180 秒（覆盖首次模型加载 + 推理）。
- 所有内置 ASR 失败统一映射为 `BUILTIN_ASR_ERROR`（音频格式问题映射为 `BAD_INPUT`）；网页音轨识别将其加入 `FATAL_ASR`，遇到即停止并提示，不会静默显示原文。
- 离屏文档常驻于本次浏览器会话，模型只加载一次并被后续片段/后续视频复用；扩展重载或重启浏览器后会重新加载。
- 本地视频工作台每个文件有独立 `asrSession`，网页音轨识别每次启动有独立 `asrSession`；停止后继续同一视频仍复用已检测语言。

### 3.2 自动语言检测

Whisper 的多语言识别需要指定 `language`。本实现：

1. `sourceLang` 为显式代码（`zh`、`en`、`ja`…）时直接传给 pipeline。
2. `sourceLang === 'auto'` 时，用 `pipe.processor(samples)` 提取 80×3000 log-mel 特征，`pipe.model.forward({ input_features, decoder_input_ids: [<|startoftranscript|>] })` 取最后一步 logits，在 `generation_config.lang_to_id` 的 99 个语言 token 中取 argmax，等价于 Whisper 官方 `detect_language`。
3. 检测结果写入 `S.sessionLang[session]`，同一视频/识别会话后续片段直接复用；不同会话重新检测。关闭 `session`（空字符串）时每段都会检测。

### 3.3 WAV 解码（`src/asr/wav-decode.js`）

- 纯 UMD 逻辑，供离屏页与 Node 单测使用。
- 解析 RIFF/WAVE chunk（`fmt `、`data`），仅接受未压缩 PCM（`audioFormat=1`）、16-bit、单/双声道，采样率 4k–192k。
- 双声道降混为单声道（平均）；非 16 kHz 用线性插值重采样到 16 kHz；返回 `Float32Array` 与时长。
- 拒绝过短数据、非 RIFF、缺少 `fmt`/`data`、不支持的位深/格式并给出中文错误。

## 4. 设置与界面

### 4.1 设置页

新增卡片「语音识别引擎（ASR）」：

- 下拉框 `#asrEngine`：`api`（DeepSeek `/v1/tools/asr`，按音频时长计费）/ `builtin`（内置 Whisper Base · 本地离线）。
- 选择 `builtin` 时显示：
- `#asrLangField` 源语言下拉（`auto` 自动检测 + 中文/English/日本語/한국어 等 20 个选项，见 `HY_ASR_LANGS`）。
  - `#builtinTestRow`：按钮 `#btnTestBuiltin`「测试内置 ASR」+ 结果区域 `#builtinTestResult`。点击时保存当前表单，**真实加载本地模型**识别内置 4.4 秒英文示例音频，显示 `✓ 内置 Whisper（推理 ms，加载 ms）：Hello, this is a test of the built-in speech recognition engine.`。
- `#asrEngineHint` 随引擎切换说明；选择 `api` 时隐藏语言与测试按钮。
- 设置字段：`asrEngine`（默认 `'api'`）、`asrLang`（默认 `'auto'`），保存在 `chrome.storage.local` 的 `settings` 中。

### 4.2 弹窗状态

- 新增状态行「语音识别」：`内置 Whisper（本地）` / `API 接入（/v1/tools/asr）`。
- 「视频音轨识别」按钮副标题随引擎切换：`实时双语 · 本地识别不计费` / `实时双语 · 按音频时长计费`。
- 弹窗的 Key 警告区分场景：内置 ASR + Google 字幕翻译时提示视频字幕可用但其他 AI 翻译不可用；默认接入 API 且无 Key 时提示可改用内置 Whisper。

### 4.3 工作台与网页内容脚本的校验逻辑

| 条件 | 行为 |
| --- | --- |
| ASR = `api`，provider = WorkBuddy | 阻止并提示改用内置 Whisper / DeepSeek 官方 API |
| ASR = `api`，无 API Key | 阻止并提示填写 Key 或改用内置 Whisper |
| ASR = `builtin` | 不检查 provider、不要求 API Key，不显示相关警告 |
| 字幕翻译 = `ai`，provider = DeepSeek，无 Key | 阻止并提示填 Key 或改用 Google 字幕翻译（与 ASR 引擎无关） |
| 字幕翻译 = `ai`，provider = WorkBuddy / 自定义 | 允许无 Key（沿用原翻译管线行为） |
| 字幕翻译 = `deepseek`，顶部 API Key 为空 | 阻止并提示在最上方「模型 API → API Key」填写（无需重复填写，字幕引擎直接复用；与 ASR 引擎无关） |
| 字幕翻译 = `deepseek`，顶部已填 Key | 直接使用顶部 Base URL / API Key / 主模型（按 DeepSeek Chat Completions 请求），不显示额外 Key 输入框 |
| 字幕翻译 = `google-official`，无 Google Key | 阻止并提示（与 ASR 引擎无关） |
| 字幕翻译 = `google-web` | 不需要 Key |

因此以下组合无需任何 API Key 即可完成视频字幕：**内置 Whisper + Google 网页接口字幕翻译**；或 **内置 Whisper + WorkBuddy 本机桥接/AI 模型（若桥接或模型无需 Key）**。

## 5. 验证

### 5.1 单元测试（`node scripts/test_worker.js`，184 / 184 通过）

新增覆盖：

- 默认设置 `asrEngine='api'`、`asrLang='auto'`。
- 内置 ASR 按设置/显式 `engine` 路由到离屏文档；不发起 `fetch` 网络请求；首次创建单个离屏文档（`src/asr/offscreen.html`、`WORKERS`、离线用途说明）；不重复创建。
- 离屏请求透传 `audio`、`sourceLang`（设置值/显式覆盖）、`session`；响应返回规范化文本、模型/设备、语言、`detected`、耗时。
- 离屏错误映射为 `BUILTIN_ASR_ERROR`；空音频、非 RIFF/WAV 在 Service Worker 层即返回 `BAD_INPUT` 且不发送到离屏；离屏文档创建失败给出可读错误。
- WAV 解码：16k 单声道 0.1s → 1600 采样；8k 双声道重采样/降混为 16k 单声道 1600 采样、均值 0.375；短数据/缺 `fmt` 被拒绝。
- 原有测试（DeepSeek ASR API、Google 翻译引擎、翻译管线、YouTube、PDF、内置 Whisper ASR 等）全部保持通过。
- v1.6.0 新增：`normalizeSubtitleEngine('deepseek')`；DeepSeek API 字幕引擎复用顶部 Base URL / API Key / 主模型与温度/兼容模式；顶部为 WorkBuddy 预设但填了 Key 时强制 DeepSeek 请求语义；顶部缺少 Key 时返回 `NO_API_KEY` 并提示去最上面填写且不发起请求；`engine=deepseek` 仅作用于 subtitle 场景，网页等其他翻译仍走顶部 AI 配置。

### 5.2 Edge 端到端测试（`node scripts/e2e.js`，137 / 137 通过）

在 Edge 149 headless（`--disable-gpu`，WASM 单线程）中**真实加载本地 q8 模型并推理**，非 Mock：

- 设置页：ASR 默认 `api`（语言/测试隐藏）→ 切换 `builtin` 显示源语言与测试按钮及说明 → 点击「测试内置 ASR」真实识别英文示例音频成功 → 设置已保存。
- 自动语言检测：向 `HY_ASR` 发送中文示例 WAV，`sourceLang:'auto'`，返回 `language:'zh'`、`detected:true`、`model:'whisper-base'`，文本包含「大家好」。
- 本地视频：浏览器内用示例语音生成带音轨 WebM 并上传；在 WorkBuddy 无 Key、AI 字幕翻译（Mock）配置下，设置显示无警告；内置 Whisper 成功识别真实语音，生成双语字幕轨与行列表、导出按钮启用；全程 `asrRequests`（DeepSeek `/v1/tools/asr`）数量不变，且 WorkBuddy Mock 收到翻译请求（无 Authorization）。
- 网页视频音轨识别：在 `/asr.html` 以循环英文语音流替换测试视频音轨；弹窗显示「内置 Whisper（本地）」与本地提示；点击「视频音轨识别」启动后由内置 Whisper 实时生成双语字幕（含原文关键词与 `译:` 前缀），不调用 DeepSeek ASR，可正常停止。
- 原有 E2E 全部保持通过（包括 PDF/YouTube/Google 引擎/内置 Whisper ASR 等，新增 CSP 未影响现有页面）。
- v1.6.0 新增：设置页字幕引擎下拉出现 DeepSeek API 选项、不显示额外 Key 输入且说明复用顶部填写；点击「测试字幕翻译」通过 DeepSeek API 引擎请求 Mock `/v1/chat/completions` 并携带顶部 `Bearer sk-e2e` 与主模型 `deepseek-flash`；不调用 Google 接口；弹窗显示 DeepSeek API；本地视频工作台切换 DeepSeek API 后重译复用已识别原文（不重复 ASR）并请求顶部配置。

### 5.3 开发机实测（同一台机器，Edge 149 headless，WASM 单线程）

| 测试 | 音频时长 | 模型加载 | 语言检测 | 转写耗时 | 输出 |
| --- | ---: | ---: | ---: | ---: | --- |
| 英文示例 | 4.43 s | ~2.5 s（首次） | 显式 `en` | ~3.3 s | `Hello, this is a test of the built-in speech recognition engine.` |
| 中文示例 | 4.87 s | 复用 | 显式 `zh` | ~3.3 s | `大家好,這是一個內置語音時別隱形的測試。`（含繁体/同音误识，见限制） |
| 中文示例 | 9.73 s | ~3.1 s（首次） | 自动检测 `zh` | ~4.4 s | 整句可读，个别词误识 |

（耗时为本地开发机的近似值，不同 CPU、浏览器版本与首次/缓存状态会有差异；`--disable-gpu` 下为纯 CPU WASM 单线程。）

## 6. 已知限制

- Whisper Base（约 74M 参数，q8 量化）准确率高于 Tiny 但仍低于云端大模型：专有名词、数字、背景音乐、多人重叠、重口音或嘈杂音频容易出错；中文可能出现繁体字与同音错字（例如将「语音识别引擎」识别为「語音時別隱形」）。
- 自动语言检测只对会话首个语音片段执行一次（约 2–3 秒）；片段太短/音乐前奏/混合语言可能误判，需手动指定源语言或拆分视频。
- 本地 WASM 单线程每段 4–10 秒语音约需 2–6 秒，加上首次加载与自动检测，网页实时音轨模式延迟明显高于云端 API；队列积压时仍按原有策略丢弃较早音频并提示。
- 模型常驻离屏文档会占用数百 MB 内存；首次加载约 99 MiB 本地资源。低内存设备建议使用接入 API。
- 不提供逐词时间戳或流式输出；时间轴仍由客户端 VAD 估算。不处理 DRM 视频。
- 仅支持扩展生成/提供的 16 kHz 16-bit PCM WAV（离屏解码支持 8k–192k 重采样与单/双声道降混，但其他编码需先转 WAV）。
- 未测试真实 GPU/WebGPU 加速：当前固定 `device:'wasm'`，保证 CPU 兼容性；未验证 WebGPU 路径不纳入此版本。

## 7. 与 WorkBuddy / Google 的配合

- WorkBuddy 本机桥接不提供 `/v1/tools/asr`：以前视频音轨识别必须切到 DeepSeek 官方 API；现在可选内置 Whisper，让 WorkBuddy 仅负责字幕翻译，无需任何 API Key。
- Google 字幕翻译与 ASR 独立：Google 官方 API 仍需 Google Cloud Key；免 Key 网页接口与内置 Whisper 组合可完全零 Key（但仍需网络访问 `translate.googleapis.com` 做翻译）。
- 切换 ASR 引擎后重新点击识别：已识别的原文（`seg.text`）沿用，不重复 ASR；需要重新转写时上传新文件或重新启动网页音轨识别。

## 8. 第三方许可

详见 [`vendor/asr/THIRD_PARTY.md`](../vendor/asr/THIRD_PARTY.md) 与 `vendor/asr/licenses/`：

- `@huggingface/transformers@3.8.1`：Apache-2.0（`licenses/LICENSE-transformers.js.txt`）
- ONNX Runtime Web（随 transformers.js 分发）：MIT（`licenses/LICENSE-onnxruntime.txt`，Copyright Microsoft Corporation）
- OpenAI Whisper：MIT（`licenses/LICENSE-openai-whisper.txt`）；`onnx-community/whisper-base` 转储仓库标注 Apache-2.0
- 示例音频：本项目自有测试素材

运行时不从网络获取上述组件；升级模型/运行时需同步更新 `vendor/asr/`、本文件与 `THIRD_PARTY.md`，并重新执行完整测试。

## 9. 修改文件清单

### v1.6.0（DeepSeek API 字幕翻译引擎）

- `src/shared/defaults.js`：`normalizeSubtitleEngine` 接受 `deepseek`。
- `src/background/service-worker.js`：`callLLM` 支持显式设置上下文；`translateChunk` 透传；`translateTexts` 为 `deepseek` 走 AI 分支并强制 `provider='deepseek'`，沿用顶部 `apiBase/apiKey/model`，独立缓存键 `deepseek|…`，缺少顶部 Key 返回 `NO_API_KEY` 并提示去顶部填写。
- `src/options/options.html` / `options.js`：字幕翻译引擎下拉新增 `DeepSeek API（直接复用顶部 API Key / Base URL / 模型）`；说明与校验；不新增 Key 输入框。
- `src/popup/popup.js`：状态显示 DeepSeek API；Key 警告与音轨识别启动前校验覆盖 `deepseek` 需要顶部 Key 的情况。
- `src/pages/video.js`、`src/content/video-asr.js`：引擎标签、配置警告与启动前校验；`deepseek` 需要顶部 Key。
- `scripts/test_worker.js`、`scripts/e2e.js`：新增 DeepSeek 字幕引擎单元/端到端用例（184 / 137）。
- `README.md`、`docs/google-translate-integration.md`、`docs/builtin-asr.md`：文档更新。

### v1.5.0（内置 Whisper 离线 ASR）

- `manifest.json`：版本 1.5.0、`offscreen` 权限、扩展页面 CSP `'wasm-unsafe-eval'`、描述。
- `src/shared/defaults.js`：`asrEngine` / `asrLang` 默认值、`ASR_LANGS`、`normalizeAsrEngine` / `normalizeAsrLang`。
- `src/asr/offscreen.html`、`src/asr/offscreen.js`、`src/asr/wav-decode.js`（新增）。
- `src/background/service-worker.js`：内置 ASR 离屏创建/就绪探测/消息超时、路由、校验、错误映射。
- `src/content/video-asr.js`：ASR 引擎/语言/会话传递、无 Key 放行与翻译引擎校验、致命错误码。
- `src/pages/video.js` / `video.html`：ASR 引擎与语言读取、校验与警告、按会话传参、状态文字与本地模式提示。
- `src/options/options.html` / `options.js`：ASR 设置卡片、源语言、内置 ASR 测试按钮与提示。
- `src/popup/popup.html` / `popup.js`：ASR 状态行、动态按钮说明、Key 警告与启动校验。
- `vendor/asr/`：运行时、模型、示例、许可与来源说明。
- `scripts/test_worker.js`、`scripts/e2e.js`：新增单元/端到端测试（176 / 129）。
- `README.md`、`docs/builtin-asr.md`、`docs/google-translate-integration.md`：文档更新。
