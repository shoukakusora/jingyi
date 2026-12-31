# 鲸译 · DeepSeek / WorkBuddy / 自定义 OpenAI 兼容 API / Google 翻译 + 内置 Whisper 离线 ASR（浏览器扩展）

基于deepseek生成，支持 **DeepSeek 官方 API**、**WorkBuddy 本机桥接**、**自定义 OpenAI 兼容 API 提供商**，可选 **Google 翻译** 作为视频字幕翻译引擎，并内置 **Whisper Base 离线语音识别（ASR）** 的 Chrome / Edge 浏览器扩展（Manifest V3），一个插件覆盖八类翻译场景：

| 能力 | 使用方式 | 说明 |
| --- | --- | --- |
| **网页翻译** | 工具栏弹窗 / 右键菜单 / `Alt+Shift+T` / 选中文字「译」气泡 | 整页双语对照（边线 / 高亮 / 仅译文三种样式），动态内容自动续译，可一键恢复原文 |
| **PDF 翻译** | 弹窗「PDF 翻译」→ 工作台（本地文件 / 网址 / 拖拽） | pdf.js 渲染 + 文字按段聚合 + 译文原位半透明覆盖，悬停看原文，一键切回原版 |
| **漫画翻译** | 右键图片覆盖显示，或「图片 / 漫画翻译」工作台 | 视觉模型识别对话气泡 / 旁白 / 拟声词，口语化翻译并自动收缩字号塞进气泡 |
| **图片翻译** | 右键图片 / 工作台（上传、`Ctrl+V` 粘贴、网址、拖拽） | 识别界面、海报、菜单、路牌等全部文字并覆盖译文；工作台可**导出译文 PNG** |
| **YouTube 双语字幕下载** | 视频页弹窗 →「双语字幕面板」 | 读取人工/自动字幕轨 → 批量翻译 → 下载**双语 SRT / VTT** 或**仅译文 SRT**，并可开启**视频实时双语字幕** |
| **无字幕视频音轨识别** | 弹窗「视频音轨识别」（任意网页 HTML5 视频，含 YouTube） | 捕获视频音频 → 约 6 秒 WAV 分片 → ASR 转写（接入 API 或**内置 Whisper 本地**）→ 翻译（可选 Google 翻译）→ 原生双语字幕实时覆盖；约数秒延迟 |
| **本地视频字幕工作台** | 弹窗「本地视频」（独立工作台） | 上传本地视频 → 浏览器内解码音轨 → 按停顿切成 ≤12 秒片段 → ASR（接入 API 或**内置 Whisper 本地**）+ 翻译（可选 Google 翻译）→ 原生双语预览；导出**双语 SRT / VTT** 与**仅译文 SRT** |
| **电子邮件翻译** | Gmail / Outlook / QQ 邮箱 / 163 / 126 页面右下角「译邮件」 | 翻译邮件主题与正文为独立译文卡片，支持长文分块、复制与一键收起 |

---

## 一、模型接入、语音识别与字幕翻译引擎（DeepSeek / WorkBuddy / Google / 内置 Whisper）

### API 接入方式

设置页的「API 接入」提供内置的 DeepSeek 官方 API、WorkBuddy 本机桥接，以及可自行增删、切换的**自定义 OpenAI 兼容 API 提供商**：

| 接入方式 | API 地址 / Base URL | API 密钥 | 说明 |
| --- | --- | --- | --- |
| **DeepSeek 官方 API** | `https://api.deepseek.com` | 必填 | 默认方式；详见下方 DeepSeek 说明 |
| **WorkBuddy 本机桥接** | `http://127.0.0.1:8787/v1` | 可留空 | 通过本机 OpenAI 兼容桥接使用已登录的 WorkBuddy 账号；预设模型 `deepseek-v4.1-flash`，地址与模型仍可手动修改；API 语音识别（`/v1/tools/asr`）不支持，可改用内置 Whisper 本地 ASR |
| **自定义 OpenAI 兼容 API 提供商** | 自填（Provider ID、显示名称、API 协议、Base URL / API 地址、API 密钥） | 可留空（接入 API 做音轨识别时需 Key） | 可保存多个（例如中转站、自部署服务、Ollama `http://localhost:11434/v1`）；密钥留空时不发送 `Authorization`（接入 API 做音轨识别仍需 Key，且网关需支持 `/v1/tools/asr`；内置 Whisper 不需要 Key） |

#### 自定义模型 API 提供商（Provider ID / 显示名称 / API 协议 / Base URL / API 密钥）

设置页「模型 API」→「API 接入」中点击 **＋ 新建自定义提供商**，或从下拉列表选择已保存的自定义提供商。自定义提供商表单包含：

| 字段 | 说明 |
| --- | --- |
| **Provider ID** | **以小写字母开头的标识，在请求中唯一标识该提供商，并用于派生凭据名。** 仅允许小写字母、数字与短横线（正则 `^[a-z][a-z0-9-]*$`），例如 `my-gateway`、`ollama-local`；内置 ID `deepseek`、`workbuddy` 保留，且所有自定义提供商之间必须唯一 |
| **显示名称** | 用于在「API 接入」下拉框、状态展示中区分提供商，可随时修改，不影响请求标识；必填（例如「我的中转站」） |
| **API 协议** | 固定为 **OpenAI 兼容协议（OpenAI Chat Completions）**；请求自动补全 `/chat/completions` |
| **Base URL / API 地址** | 必填，需为 `http://` 或 `https://` 地址，例如 `https://gateway.example.com/v1`、`http://localhost:11434/v1`；可填完整端点 |
| **API 密钥** | 可留空；填写后按 `Authorization: Bearer <密钥>` 发送，留空则不发送该头。密钥仅保存在本机 `chrome.storage.local` |

- **请求中标识提供商**：后台解析当前 Provider ID 后，在模型（Chat Completions）、`/models` 列表与 ASR `/v1/tools/asr` 请求中携带请求头 `X-Jingyi-Provider-Id: <Provider ID>`；同时按 Provider ID 选择对应的 Base URL 与凭据。切换提供商后，网页、PDF、图片、YouTube、邮件、视频字幕（当前 AI 模型）与语音识别 API 都使用当前提供商的配置。
- **派生凭据名**：自定义提供商的 API 密钥不会写入 `customProviders` 配置，而是按派生凭据名 `jingyi.credential.<Provider ID>` 单独保存在本机存储中；例如 Provider ID 为 `my-gateway` 时，凭据名为 `jingyi.credential.my-gateway`。修改 Provider ID 会迁移旧凭据名，删除提供商会同时移除其配置与该凭据；其他提供商的凭据互不影响。
- **多提供商管理**：可保存多个自定义提供商并随时切换；已保存的显示名称、Provider ID、Base URL 与 API 密钥在切换时按各自提供商回填。旧版本 `provider: 'custom'` 的配置会自动回填为 Provider ID 为 `custom` 的自定义提供商，保存后完成迁移；`model`、`temperature`、`batchSize`、视觉模型等仍为全局设置。
- **API 协议语义**：自定义提供商按标准 OpenAI 兼容 Chat Completions 调用（`model`、`messages`、`stream:false` 等）；新建自定义提供商时默认勾选「兼容模式」（不发送 DeepSeek 特有的 `thinking` 字段），更适合中转站与自部署 OpenAI 兼容服务。可点击「测试连接」「读取模型列表」验证地址、密钥与模型；「测试连接」与「读取模型列表」都会先保存当前表单。
- **校验**：保存或测试时校验 Provider ID 格式、保留标识与唯一性、显示名称非空、Base URL 为 HTTP(S) 地址、模型 ID 非空；校验失败时在保存按钮旁给出中文错误提示，不会写入配置。

- 扩展**不负责 WorkBuddy 账号登录，也不会自动探测桥接端口**。需要先在本机运行 OpenAI 兼容桥接程序，例如 [workbuddy2api](https://pypi.org/project/workbuddy2api/)（默认监听 `8787`，Base URL 填 `http://127.0.0.1:8787/v1`）或 [workbuddy-bridge](https://github.com/hanhan1223/workbuddy-bridge)（默认端口 `8799`，国内版常见前缀 `/cn/v1`；其余路径按其项目文档填写）。
- 选择「WorkBuddy 本机桥接」会自动填入 Base URL、预设模型 `deepseek-v4.1-flash`，并勾选「兼容模式」（不发送 `thinking` 字段）；所有字段都可手动修改。
- 点击模型旁的「读取模型列表」会请求该服务的 `/models` 接口（自动补全为 `/v1/models`）并填充下拉框（常见模型如 `deepseek-v4.1-flash`、`deepseek-v4-pro`、`hy3`、`glm-5.2`、`auto`，具体以你的 WorkBuddy 账号和桥接返回为准）。
- WorkBuddy 请求不设置 `max_tokens` 上限，让桥接及其背后的模型使用默认输出预算，避免内置推理消耗把最终回复截断。
- WorkBuddy 本机桥接通常只提供 Chat Completions，**不支持** `POST /v1/tools/asr`；使用音轨识别时可在设置 →「语音识别引擎」改用 **内置 Whisper（本地）**，或切回 DeepSeek 官方 API（或可提供该接口的自定义网关）。内置 Whisper + WorkBuddy 翻译可实现全程无 API Key 的视频字幕。
- 桥接程序属于第三方项目，账号登录、额度与安全策略以其文档为准。

### DeepSeek 官方 API 说明

- 端点：`https://api.deepseek.com`（自动补全为 `/v1/chat/completions`，OpenAI 兼容格式）
- 模型：`deepseek-flash` —— DeepSeek 官方别名，当前即指向 **DeepSeek-V4.1-Flash-1214**（调用方式与价格不变；也可在设置里改填 `deepseek-v4-pro` 等）
- 视觉（图片 / 漫画识别）：V4.1 Flash 已支持图像理解，默认复用 `deepseek-flash`；设置中可单独指定「视觉模型」
- 语音识别（网页无字幕视频 + 本地视频工作台）：
  - **接入 API（默认）**：`POST /v1/tools/asr`，`multipart/form-data` 上传 16-bit PCM WAV（16 kHz 单声道，单次 ≤120 秒、≤8 MiB），返回整段文本与音频时长（无时间戳、非流式）；复用设置中的 API Key 与 Base URL。即使聊天接入可留空 Key，选择接入 API 做音轨识别也必须配置 API Key。
  - **内置 Whisper（可选）**：不调用该接口、不需要 Key，完全在浏览器本地运行；详见下方「语音识别引擎」。
- 请求体关键字段（默认值）：

```jsonc
{
  "model": "deepseek-flash",
  "messages": [ /* system + user(JSON 条目或 image_url) */ ],
  "stream": false,
  "temperature": 0.2,
  "max_tokens": 4096,
  "thinking": { "type": "disabled" }   // 翻译场景默认关闭深度思考，更快更省
}
```

- 设置页可开启「深度思考模式」（`thinking.type = enabled`），或开启「兼容模式」（完全不发送 `thinking` 字段，用于第三方 OpenAI 兼容网关）。
- 深度思考模式会自动省略 `max_tokens` 与 `temperature`：思维链 token 同样计入 `max_tokens`，若仍使用较小的输出上限，模型可能只输出 `reasoning_content`、最终 `content` 为空，导致「测试连接」失败或翻译失败。此模式下由 API 使用默认思考预算（`deepseek-flash` 默认 64K）。
- 发送 400 且错误信息提到 `thinking` 时，后台会自动去掉该字段重试一次，无需手工切换。
- API Key 仅保存在本机 `chrome.storage.local`，除模型 API 外不上传到任何服务器；仓库中不含任何密钥。

### 语音识别引擎（ASR：接入 API / 内置 Whisper 本地）

设置页的「语音识别引擎（ASR）」同时作用于 **本地视频字幕工作台** 与 **网页视频音轨识别**：

| ASR 引擎 | 是否需要 Key | 说明 |
| --- | --- | --- |
| **接入 API（默认）** | 需要 API Key（DeepSeek 官方或支持 `/v1/tools/asr` 的网关） | 上传 16 kHz WAV 音频分段到模型 API 地址；按音频时长计费；速度取决于网络与官方服务 |
| **内置 Whisper Base（本地离线）** | 不需要 | 扩展内置 Whisper Base 多语言模型（q8 量化 ONNX，约 77 MB；含运行时与 WASM 共约 104 MB / 99 MiB），在浏览器本地用 WASM 单线程推理；不上传音频、不使用 Key、不耗任何 API 额度，也不会在线下载模型 |

- **切换方式**：设置 →「语音识别引擎（ASR）」→ 选择「内置 Whisper Base · 本地离线识别」→ 按需选择「内置 ASR 源语言」→ 点击 **测试内置 ASR** 验证（使用扩展内置的英文示例音频）→ 保存。默认仍为「接入 API」，升级不会改变已有行为。
- **源语言**：默认为「自动检测」——解析首个语音片段时用 Whisper 语言 token 检测语言，并在同一视频/音轨识别会话内沿用（自动检测对中文、英文、日语等有效）；若视频为混合语言、片段过短或检测不准，可手动指定中文、English、日本語、한국어、Français、Deutsch 等。
- **配合无 Key 使用**：内置 ASR + 字幕翻译选择「Google 翻译 · 免 Key 网页接口（实验性）」可在没有任何 API Key 的情况下完成视频字幕识别与翻译；内置 ASR + WorkBuddy 本机桥接也可在无 DeepSeek Key 时完成视频字幕（WorkBuddy 仅负责翻译）。
- **性能与资源**：首次使用会从扩展本地资源加载约 104 MB（99 MiB）的运行时/模型（常见设备数秒，期间占用约数百 MB 内存）；每段 4–10 秒语音的本地识别约需 2–6 秒（取决于 CPU），支持与其他识别任务串行排队执行。相比云端 API 速度慢一些且准确率受模型大小限制，但可离线/免费用量、无网络延迟；重新加载扩展或重启浏览器后首次使用会重新加载模型。
- **准确率与限制**：内置为 Whisper Base（约 74M 参数），对清晰的中文/英文/日语等常见语种效果较好，但专有名词、背景音乐、口音较重或多人重叠时可能误识；中文可能输出繁体字或个别同音错字，可通过字幕翻译引擎校正译文。对时间戳不提供词级对齐，仍沿用 VAD 估算的时间轴。完全离线模式对首段语言检测会额外耗时约 2–3 秒。
- **技术实现**：`src/asr/offscreen.js` 在通过 `chrome.offscreen` 创建的离屏文档中加载本地 `vendor/asr/transformers.min.js`（`@huggingface/transformers@3.8.1`，内含 ONNX Runtime Web WASM）；`env.allowRemoteModels=false`、`env.localModelPath` 指向扩展内 `vendor/asr/models/whisper-base`；每段音频由 Service Worker 转发到离屏文档并串行推理。详见 [docs/builtin-asr.md](docs/builtin-asr.md) 与第三方许可说明 [vendor/asr/THIRD_PARTY.md](vendor/asr/THIRD_PARTY.md)。

### 视频字幕翻译引擎（DeepSeek API / 当前 AI 模型 / Google 翻译）

设置页的「视频字幕翻译引擎」只作用于 **本地视频工作台** 与 **网页视频音轨识别** 的字幕翻译；语音识别（ASR）由上方「语音识别引擎」决定（接入 API 或内置 Whisper 本地，二者独立配置），YouTube 双语字幕、网页、PDF、图片、邮件等其他翻译继续使用上方当前 AI 模型。

| 字幕翻译引擎 | 是否需要 Key | 说明 |
| --- | --- | --- |
| **当前 AI 模型（默认）** | 跟随「API 接入」 | 使用上方模型 API（DeepSeek / WorkBuddy / 自定义）翻译字幕 |
| **DeepSeek API** | 复用上方「模型 API」的 API Key | 直接使用上方填写的 **Base URL、API Key 与主模型**，按 DeepSeek Chat Completions 语义请求；**无需重复填写 Key**，不会出现额外的 Key 输入框，也不会另存第二份 Key。适合上方已配置 DeepSeek 官方 API（或 DeepSeek 兼容接口）的情况 |
| **Google 翻译 · 官方 Cloud Translation API** | 需要 Google Cloud Translation API Key | 调用 `translation.googleapis.com` 官方 v2 接口；稳定合规，按 Google Cloud 官方计费/免费额度 |
| **Google 翻译 · 免 Key 网页接口（实验性）** | 不需要 | 调用 `translate.googleapis.com` 网页接口；非 Google 官方开放 API，可能限流、出现验证码或失效 |

- **DeepSeek API 字幕引擎**：在「字幕翻译引擎」下拉框选择 `DeepSeek API` 即可；它读取的是最上方「模型 API」中已填写的 `Base URL`、`API Key`、`主模型`（以及温度 / 兼容模式 / 深度思考等上部配置），**不需要在字幕引擎卡片里再填一次 Key**。字幕翻译走 DeepSeek 官方 Chat Completions 请求格式（强制 `provider=deepseek` 语义：带 `Authorization`，按需发送 `thinking` 与 `max_tokens`）。如果上方「模型 API」未填 API Key、或上方仍为 WorkBuddy 本机桥接且无 Key，保存/测试/开始识别会给出明确提示并指向最上面的 API Key 输入框；此时可填写顶部 Key，或改用「当前 AI 模型」/ Google 字幕翻译。
- **官方 API 配置**：在 [Google Cloud Console](https://console.cloud.google.com/apis/library/translate.googleapis.com) 启用 **Cloud Translation API** → 创建 API Key（建议只限制该 API，不按网站 Referer 限制）→ 填到设置页并点击「测试字幕翻译」。未填 Key 时保存/测试会给出提示。
- **免 Key 网页接口**：零配置，但属于实验性；批量请求失败时会自动降级逐条请求，仍可能触发 429/验证码。两种 Google 模式都需要能访问 Google 服务的网络环境。
- **引擎切换**：本地视频工作台顶栏显示当前引擎（点击可打开设置）；切换后再次点击「识别并生成字幕」只重新翻译，已识别原文会复用。网页音轨识别在启动时读取并固定当次引擎，弹窗顶部状态区也会显示当前字幕引擎（DeepSeek API / 当前 AI 模型 / Google 官方 API / Google 网页接口）。
- **缓存与校验**：DeepSeek、当前 AI、Google 官方、Google 网页接口使用独立缓存键（`deepseek|…` / `google-official|…` / `google-web|…`），不会混用；DeepSeek 缺少顶部 Key、Google 官方缺少 Key / Key 无效 / API 未启用 / 限流等都有中文错误提示。网页音轨识别遇到这些致命错误会停止并提示，而不是静默显示原文。
- **分析与实现说明**：Google 翻译扩展（Chrome Web Store 2.0.18）本身没有 ASR/视频字幕代码，其内置的 Google 自有 API Key 不会也不应被复用；鲸译只接入 Google 翻译能力，未复制其压缩代码或凭据。详见 [docs/google-translate-integration.md](docs/google-translate-integration.md)。

---

## 二、安装（4 步）

1. 打开 `edge://extensions`（Edge）或 `chrome://extensions`（Chrome），打开右上角 **开发者模式**。
2. 点击 **加载已解压的扩展程序**，选择本目录（包含 `manifest.json` 的文件夹）。
3. 首次安装会自动打开设置页：选择「API 接入」——DeepSeek 官方需填写 **API Key**；WorkBuddy 本机桥接需先启动桥接程序（API Key 可留空）；使用自定义提供商则点击 **＋ 新建自定义提供商**，填写 **Provider ID、显示名称、API 协议（OpenAI 兼容协议）、Base URL / API 地址、API 密钥** 与模型 ID → 点击 **测试连接** → 显示「✓ 连接成功 · 模型 …」即完成。视频字幕默认使用当前 AI 模型；如要用 DeepSeek API 翻译字幕，在「视频字幕翻译引擎」选择 **DeepSeek API** 即可（直接复用这里最上方填写的 Base URL / API Key / 主模型，不用重复填）；也可选择 Google 官方 API（填 Google Key 后点「测试字幕翻译」）或免 Key 网页接口。
4. **可选——语音识别改用本地**：设置 →「语音识别引擎（ASR）」→ 选择「内置 Whisper Base」→ 点击 **测试内置 ASR**。启用后视频音轨识别与本地视频工作台不再调用 `/v1/tools/asr`、不需要 API Key（字幕翻译仍按所选的 AI / Google 引擎要求决定，见下文）。

> 更新代码后，在扩展管理页点击本扩展的「重新加载」按钮，并刷新已打开的目标网页（让内容脚本重新注入）。

---

## 三、各功能使用细节

### 1. 网页翻译
- 弹窗点「翻译当前页面」或按 `Alt+Shift+T`；页面右下角显示 `翻译中 x / y` 进度，完成后可继续滚动，**动态加载的新内容会自动续译**（MutationObserver + 防抖扫描）。
- 再次点击弹窗按钮 / 快捷键 / 右键「恢复原页面」即可恢复；恢复会还原「仅译文」模式下被替换的文本节点。
- 设置中可选三种译文样式：**双语·边线**（默认）、**双语·高亮**、**仅译文（替换原文）**。
- **划词翻译**：任意网页选中文字，出现蓝色「译」气泡，点击弹出译文卡片（可复制）；右键「鲸译：翻译选中文本」同效。
- 已跳过输入框、代码块（`pre/code/kbd/samp`）、`contenteditable`、脚本样式、`translate="no"` 与 `.notranslate` 区域；已是目标语言的文本会被启发式跳过以节省 token。

### 2. PDF 翻译
- 弹窗在 PDF 标签页会显示「翻译当前 PDF 标签页」；其他页面则进入工作台，可拖入本地 PDF、选择文件或粘贴 PDF 网址。
- 流程：`pdf.js` 渲染 → 提取文字项 → 按坐标聚合成行 → 合并为段（处理连字符断词、CJK 无空格拼接）→ 分批翻译 → 每段生成覆盖块，自动缩放字号塞进原段区域。
- 逐页进度、可随时点「停止翻译」；失败段落保留原文并计数，再次点「翻译全文」时只重试失败段（成功段命中缓存）。
- 顶部「译文 / 原文」切换对照；「＋ / −」缩放（重新渲染清晰画布并重排覆盖块）；悬停任意译文块显示原文 tooltip。
- 扫描件 PDF（无文字层）无法提取文字，请改用图片 / 漫画翻译。

### 3. 图片 / 漫画翻译
- **页内右键**：任意网页图片右键 →「鲸译：翻译此图片（覆盖显示）」。覆盖层会跟随图片位置移动；右上角工具条支持 **显示原文 / 改按漫画识别（或图片识别）重译 / 重译 / 关闭**。默认模式由设置「右键图片翻译默认模式」决定。
- **工作台**（弹窗「图片 / 漫画翻译」）：支持上传文件、拖拽、`Ctrl+V` 粘贴截图、图片网址；图片模式下可「导出译文 PNG」（在原图画布上绘制不透明圆角译文块，最长边限制 4000px）、复制全部译文、切换原图/译文。
- 视觉请求返回统一结构：`{"blocks":[{"box":[x0,y0,x1,y1],"original":"…","translation":"…","kind":"dialogue|narration|sfx|ui|title|body|label|other"}]}`，坐标归一化到 0–1000（自动兼容 0–1 坐标与 `bbox`/`{x,y,w,h}` 写法）。提示词针对**漫画**（气泡/旁白/拟声词、口语化、适配气泡空间）与**图片**（全部可读文字、保留数字网址）分别优化。
- 发送给模型前会自动把大图缩到最长边 ≤1600px（JPEG 0.9）以省 token；导出仍用原图分辨率。

### 4. YouTube 双语字幕
- 仅在 `youtube.com` 视频页可用：弹窗 →「双语字幕面板」（或右键页面「打开」）。
- 字幕轨道来自页面主世界的 `ytInitialPlayerResponse`（通过 `chrome.scripting.executeScript` 以 `MAIN` world 读取，不注入页面脚本）；自动生成轨道标注「自动生成」。
- 时间轴解析：优先 `timedtext?...&fmt=json3`，失败回退 XML；自动合并滚动式重复行、补齐缺失时长、丢弃空白行。
- 翻译按 20 条一批、2 路并发，进度条实时更新；**同一视频 + 轨道 + 语言**在本次会话内复用结果。
- YouTube 字幕翻译始终使用当前 AI 模型，不受「视频字幕翻译引擎」影响。
- 三个下载按钮：`双语 SRT`（带 BOM，Windows 播放器友好）、`双语 VTT`、`仅译文 SRT`；文件名形如 `视频标题.en-zh-CN.bilingual.srt`。
- 勾选「实时双语字幕」后，字幕覆盖在播放器上（全屏可见）：上方小字原文、下方大字译文，随播放/拖动同步。切换轨道或目标语言后再勾选即可按新组合重译。
- 下载文件名与字幕条数上限 8000 条（超长播客/合集会自动截断）。

### 5. 无字幕视频：音轨识别双语字幕
- 任意网页（含 YouTube）中的 HTML5 `<video>` 均可使用：打开视频并播放，在弹窗点击「视频音轨识别」。扩展从视频元素的输出音轨采集声音（`video.captureStream()` + Web Audio，不调用麦克风、不需要额外权限），不会中断视频播放。
- 音频按约 6 秒切成 16 kHz 单声道 16-bit PCM WAV，经后台按「语音识别引擎」转写（默认 DeepSeek `/v1/tools/asr`；也可选内置 Whisper 本地离线识别）；每段转写结果立即翻译为当前目标语言（默认当前 AI 模型；可在设置中切换 DeepSeek API / Google 翻译字幕引擎），并通过浏览器原生字幕轨覆盖在视频上——原文一行、译文加粗一行，支持全屏；字幕通常滞后数秒（内置 Whisper 本地首段还需加载模型与检测语言，延迟会更长一些）。
- 页面左下角显示「音轨识别」状态条，可随时点「停止」；再次点击弹窗按钮也会停止。视频暂停后停止采集，继续播放时自动恢复；YouTube 切换视频会自动停止。
- 计费与接口：选择「接入 API」时，语音识别按音频时长计费（官网当前刊例价 0.78 元/小时，限时 5 折 0.39 元/小时，以 platform.deepseek.com 为准），调用同一 API Key 与 Base URL 下的 `/v1/tools/asr`；第三方网关若不支持该接口，会提示「当前 API 地址不支持语音识别接口（404）」，此时可切到内置 Whisper。选择「内置 Whisper」时不产生任何识别费用、不上传音频；本地识别速度与精度取决于电脑性能。
- 该功能面向网页内的 HTML5 视频；本地视频文件请使用下一节的本地视频字幕工作台。DRM/加密流媒体（如部分付费平台）与没有音频轨道的视频不支持。

### 6. 本地视频字幕工作台（识别 + 离线 SRT / VTT）
- 入口：弹窗「本地视频」（与「视频音轨识别」并列）；打开工作台后把本地视频拖入窗口，或点击「选择视频文件」。支持浏览器可解码的常见视频（如 MP4 / WebM；MOV、MKV 等取决于浏览器支持，单文件 ≤ 2 GB）；选择文件后点击「识别并生成字幕」。
- 流程：页面在浏览器内用 `OfflineAudioContext` 解码视频音轨（视频画面与完整文件不上传），按 50 ms 帧 RMS 做语音活动检测，合并停顿并切成 ≤12 秒的语音段（前后留 0.15 秒余量，纯静音段跳过）；逐段按「语音识别引擎」转写（接入 API：`POST /v1/tools/asr`；内置 Whisper：本地推理），再以 8 段/批调用翻译管线（默认当前 AI 模型；可切换为 DeepSeek API 或 Google 翻译字幕引擎）。ASR 返回文本不带时间戳，字幕时间轴由本地语音活动检测估算。
- 预览与结果：视频预览会挂载原生双语字幕轨（原文 + 加粗译文）；右侧列出每个时间段的原文与译文。处理中可随时「停止」，再次点击「识别并生成字幕」会从已完成片段继续；切换目标语言或字幕翻译引擎后再次点击只重新翻译，已识别原文与各引擎/语言已有译文会复用。顶栏「翻译：…」按钮显示当前引擎并可点击打开设置。
- 导出：三个按钮分别生成「双语 SRT」「双语 VTT」「仅译文 SRT」，文件名形如 `视频文件名.zh-CN.bilingual.srt`。双语文件每段两行（原文 + 译文），SRT 带 UTF-8 BOM，Windows 播放器可直接加载；需等所有片段识别并翻译完成（导出按钮可用）后才能导出。
- 配置要求：**接入 API** 模式需要 API Key，且接入地址需支持 `/v1/tools/asr`（WorkBuddy 本机桥接不支持，会给出提示）；**内置 Whisper** 模式不需要 API Key，也不再检查接入地址，音频不离开本机。字幕翻译仍需满足所选翻译引擎的要求：DeepSeek API（直接复用最上方「模型 API」的 API Key，无单独输入框）、当前 AI 模型（DeepSeek 官方需 Key，WorkBuddy/自定义可留空）或 Google（官方需 Google Key，网页接口免 Key）。目标语言由工作台顶部下拉框选择，默认沿用设置中的目标语言。
- 计费与资源：接入 API 时识别按音频时长计费（与网页视频音轨识别相同）；内置 Whisper 不产生识别费用，但会在本机占用 CPU 与内存。两种模式都需在浏览器内解码整个视频到内存，超长/高码率视频会占用较多内存与处理时间，建议先分段或压缩后再试。

### 7. 电子邮件翻译
- 支持站点：`mail.google.com`、`outlook.live.com / outlook.office.com / outlook.office365.com`、`mail.qq.com / exmail.qq.com`、`mail.163.com / mail.126.com`。
- 页面右下角悬浮「译邮件」按钮（也可右键页面「翻译本页邮件」）；点击后识别主题与正文，逐块生成「鲸译 · 邮件译文」卡片（带复制按钮），按钮变为「收起译文」。
- 正文为纯文本/HTML 混合时用 `innerText` 保留段落，按 ≤2600 字分块翻译；各站点有专用选择器并带通用兜底（`article`、`[role="document"]`、`.allowTextSelection`、阅读区最大文本块等）。邮箱改版导致选择器失效时，兜底策略仍可命中正文。

---

## 四、工程结构

```
manifest.json                     MV3 清单（权限、内容脚本、命令、弹窗、选项页）
icons/icon{16,32,48,128}.png      图标
vendor/pdfjs/                     pdf.js 3.11.174（pdf.min.js / pdf.worker.min.js）
vendor/asr/                       内置 Whisper Base ASR 离线资源：
                                  transformers.min.js（@huggingface/transformers 3.8.1）、
                                  ort-wasm-simd-threaded.jsep.{wasm,mjs}（ONNX Runtime Web）、
                                  models/whisper-base/（q8 ONNX 模型 + tokenizer/config）、
                                  samples/（测试音频）、licenses/ 与 THIRD_PARTY.md
src/
  shared/defaults.js              默认配置、API 接入方式 / Key 规则、ASR 引擎与源语言、字幕翻译引擎字段、20 种目标语言（三端共用）
  asr/offscreen.html              内置 ASR 离屏文档（仅扩展后台创建）
  asr/offscreen.js                内置 Whisper 推理：加载本地模型、WAV 解码、自动语言检测、
                                  串行队列、按会话缓存语言；不联网、不使用 API Key
  asr/wav-decode.js               PCM WAV（base64/bytes）→ 16 kHz 单声道 Float32Array（纯逻辑，可单测）
  background/service-worker.js    核心后端：
                                    · DeepSeek API 客户端（端点规范化、超时、退避重试、
                                      thinking 自动降级、错误类型映射）
                                    · 批量翻译管线（去重→LRU 缓存→分块→3 并发→
                                      缺失项单条重试→解析失败二分降级）
                                    · 视觉识别（图片/漫画）、图片 URL 抓取转 dataURL
                                    · DeepSeek ASR 语音识别（multipart WAV 分片、错误映射、重试）
                                    · 内置 Whisper 离屏调度（chrome.offscreen、就绪探测、消息超时与错误映射）
                                    · WorkBuddy 等 OpenAI 兼容接入（可选 API Key、/models 列表读取）
                                    · Google 字幕翻译（Cloud Translation v2 官方 API / 免 Key 网页接口、批处理、降级、错误映射）
                                    · YouTube 主世界轨道读取、timedtext 抓取解析（json3/XML）
                                    · UTF-8 data URL 下载、右键菜单、快捷键、页面打开
  content/ui.js                   公共层：adoptedStyleSheets 注入样式（绕过页面 CSP）、
                                  轻提示、进度浮标、划词气泡与结果卡片、消息封装、语言启发式
  content/webpage.js              网页块切分（TreeWalker→最近块级祖先→文本合并）、
                                  批量调度、译文插入/替换/恢复、MutationObserver 续译
  content/image.js                页内图片覆盖层：跟随图片定位、rAF 循环、字号自适应、
                                  原文/译文切换、直切漫画模式重译
  content/youtube.js              字幕面板、SRT/VTT 生成、翻译管线、播放器实时双语覆盖、SPA 路由监听
  content/mail.js                 邮件 FAB、站点选择器、长文分块、译文卡片、收起
  content/video-asr.js            无字幕视频音轨识别：采集视频音频→WAV 分片→按 ASR 引擎转写→翻译（可走 Google）→原生双语字幕轨
  popup/                          弹窗：状态（含 ASR 与字幕引擎）、页面/PDF/图片/视频音轨/本地视频/YouTube/邮件入口、快速翻译
  options/                        设置页：API 接入（DeepSeek / WorkBuddy / 自定义 OpenAI 兼容提供商：Provider ID、显示名称、API 协议、Base URL / API 地址、API 密钥，多提供商增删切换）、语音识别引擎（接入 API / 内置 Whisper，含源语言与测试）、视频字幕翻译引擎（DeepSeek API / 当前 AI / Google 官方 / Google 网页接口）、模型列表读取、测试、偏好、使用速查
  pages/pdf.*                     PDF 工作台（pdf.js 渲染 + 提取 + 覆盖）
  pages/image.*                   图片/漫画工作台（输入、覆盖、导出 PNG）
  pages/video.*                   本地视频字幕工作台（音频解码、语音分段、ASR/翻译调度、引擎切换与按引擎缓存、双语预览、SRT/VTT 导出）
scripts/
  gen_icons.js                    纯 Node 生成图标（无依赖）
  test_worker.js                  Service Worker 逻辑自测（Node vm + Mock fetch/chrome）
  e2e.js                          真实浏览器端到端测试（Edge headless + 本地 Mock LLM/资源服务器）
  shots.js                        README 截图生成
docs/screenshots/                 截图
docs/google-translate-integration.md  Google 翻译扩展静态分析与字幕翻译接入说明
docs/builtin-asr.md               内置 Whisper ASR 设计、模型/许可、离线行为、实测与限制
```

### 关键设计决策
- **所有模型调用集中在 Service Worker**：内容脚本与扩展页面只通过消息协议（`HY_TRANSLATE / HY_VISION / HY_ASR / HY_MODELS / HY_DOWNLOAD / HY_YT_TRACKS / HY_YT_FETCH / HY_TEST / HY_OPEN / HY_IMAGE_FETCH`）访问后台，密钥不进入网页上下文。
- **多 API 接入与自定义提供商**：`settings.provider` 取 `deepseek / workbuddy / <自定义 Provider ID>`；自定义提供商注册在 `settings.customProviders`（`{ id, name, protocol: 'openai-compatible', baseUrl }`，不含密钥），密钥按派生凭据名 `jingyi.credential.<providerId>` 单独保存在 `chrome.storage.local`。Service Worker 的 `getSettings()` 按当前 Provider ID 解析 Base URL 与凭据，并在 Chat Completions、`/models`、ASR 请求中发送 `X-Jingyi-Provider-Id` 头；兼容旧版 `provider: 'custom'`（无注册表时回退读取顶部 `apiBase` / `apiKey`）。DeepSeek 官方要求 API Key，WorkBuddy 本机桥接与自定义接入可留空（不发送 `Authorization` 头）。设置页只做手动预设填充与手动「读取模型列表」，不探测本机端口；WorkBuddy 预设默认开启兼容模式并不发送 `thinking`，新建自定义提供商也默认开启兼容模式。
- **批量 + 缓存 + 降级**：文本去重后按 `batchSize`（默认 16 条 / ≤5000 字符）分块，3 路并发；AI 缓存键为 `目标语言|场景|原文`，Google 字幕缓存额外带 `引擎|` 前缀；模型漏条时单条重试，整块 JSON 解析失败则二分/单条降级；401/402/未配置 Key 等致命错误立即中止并给出可读中文提示。
- **场景化提示词**：`webpage / selection / email / subtitle / pdf / general` 各有场景说明；统一要求输出 `{"items":[{"i":..,"t":".."}]}`，保留 HTML/Markdown/占位符/链接，已是目标语言则原样返回。
- **无字幕视频音轨识别**：内容脚本在页面内用 `video.captureStream()` + Web Audio 采集当前视频音轨，约每 6 秒编码为 16 kHz 单声道 16-bit PCM WAV 交后台，按 ASR 引擎转写（接入 API 调 DeepSeek `/v1/tools/asr`，或由离屏文档本地运行 Whisper）；转写文本进入现有翻译管线后写入浏览器原生 `TextTrack`，原生字幕在全屏下同样可见。不申请麦克风权限，也不使用 `tabCapture`。
- **本地视频离线字幕**：工作台用 `OfflineAudioContext` 以 16 kHz 在本地解码视频容器的音轨，按 50 ms 帧 RMS + 自适应阈值做轻量语音活动检测，合并停顿 >0.45 秒的片段并切成 ≤12 秒语音段；逐段按 ASR 引擎转写，再按 8 段/批调用翻译管线。原文与各目标语言译文保存在页面状态中，停止/切换语言后可续跑；预览写入原生 `TextTrack`；导出按 `视频名.语言.bilingual.srt / .vtt` 与 `.translated.srt` 命名，SRT 带 BOM。视频画面与完整文件不上传。
- **内置 Whisper 本地 ASR**：`asrEngine` 取 `api / builtin`，默认 `api`；两者只作用于本地视频工作台与网页视频音轨识别。`builtin` 时由 Service Worker 通过 `chrome.offscreen` 创建 `src/asr/offscreen.html`（原因 `WORKERS`），把音频交给离屏文档；离屏页用扩展内置 `vendor/asr/transformers.min.js` + `whisper-base` 量化模型 + ONNX Runtime Web WASM 单线程推理（`allowRemoteModels=false`、`useBrowserCache=false`、`proxy=false`）。首次调用先 ping 就绪再发任务，推理队列串行；源语言 `auto` 用 Whisper 编码器 + 解码器首步语言 token 自动检测，并在同一视频/会话内缓存；也支持手动指定源语言。离屏结果与错误由 Service Worker 映射后返回内容脚本/工作台，不经过网络。仅首次调用创建离屏文档，模型常驻内存复用。
- **字幕翻译引擎（DeepSeek API / Google）**：`subtitleEngine` 取 `ai / deepseek / google-official / google-web`，仅在本地视频工作台与网页视频音轨识别中显式传入 `HY_TRANSLATE`，其他调用方不传 engine，继续走当前 AI 模型。`deepseek` 模式在翻译管线的 AI 分支中把请求上下文设为 `provider='deepseek'`，但**直接沿用顶部 `apiBase` / `apiKey` / `model`（及温度、兼容模式等）**，不新增 Key 字段，按 DeepSeek Chat Completions 语义请求；缺少顶部 Key 时返回 `NO_API_KEY` 并提示去顶部填写；缓存键带 `deepseek|` 前缀，与 `ai` 互不污染。Google 官方模式调用 Cloud Translation v2（用户自填 Key、去重分批、2 路并发、HTML 实体解码、错误映射）；网页模式调用 `translate_a/t` 批量 GET，失败自动降级 `translate_a/single` POST；不同引擎独立缓存。未复用 Google 扩展的内置 Key 或压缩代码；测试通过 SW 全局端点覆盖（`__HY_GOOGLE_OFFICIAL_BASE__` / `__HY_GOOGLE_WEB_BASE__`）连接本地 Mock。
- **错误处理**：网络错误、429、5xx 自动退避重试（最多 3 次）；HTTP 状态映射为 `AUTH / BALANCE / NOT_FOUND / RATE_LIMIT / SERVER …` 中文文案；扩展页面与内容脚本都有加载/错误/空态提示。
- **安全边界**：`HY_YT_FETCH` 只允许 `https` 且域名为 `youtube.com / youtube-nocookie.com / google.com`；文件名做非法字符清洗；日志不输出 Key；真实 `.env`/密钥不入库。

### 权限说明
| 权限 | 用途 |
| --- | --- |
| `host_permissions: <all_urls>` | 在任意网页注入内容脚本、由后台抓取图片/字幕/PDF 与调用自定义 API 地址 |
| `scripting` | 在 YouTube 页面 `MAIN` world 读取播放器字幕轨道；弹窗在旧标签页补注入内容脚本 |
| `contextMenus` | 右键翻译选中文本 / 页面 / 图片 / 邮件 |
| `downloads` | 保存 SRT / VTT 字幕与导出的译文 PNG |
| `offscreen` | 创建内置 Whisper ASR 离屏文档，在扩展后台页面运行本地模型与 WASM 推理（不上传音频） |
| `storage` | 保存设置（含 API Key）与缓存 |
| `activeTab` / `tabs` | 弹窗识别当前标签页类型（YouTube、邮箱、PDF）并发送操作指令 |

> 无字幕视频音轨识别直接在页面内容脚本内用 `video.captureStream()` 采集视频音轨，不需要麦克风、`tabCapture` 或额外权限。本地视频工作台用 File API 与 `OfflineAudioContext` 在本机解码视频，同样不申请额外权限。
> Google 翻译请求由 Service Worker 发起，复用现有 `<all_urls>` host 权限，不需要新增权限；Google API Key 仅保存在本机存储。
> 内置 ASR 新增 `offscreen` 权限用于本地推理离屏页；`manifest.json` 的 `content_security_policy.extension_pages` 增加 `'wasm-unsafe-eval'` 允许扩展页面编译 WASM，未放开 `unsafe-eval`，也不加载任何远程代码。

---

## 五、测试与验证

```bash
# 1) Service Worker 逻辑自测（不联网，Mock fetch/chrome）
node scripts/test_worker.js        # 200 项断言，全部通过

# 2) 真实浏览器端到端测试（Edge headless + 本地 Mock LLM / HTTPS 字幕服务 / 临时 Profile）
node scripts/e2e.js                # 156 项断言，全部通过

# 3) 重新生成 README 截图
node scripts/shots.js
```

端到端测试实际覆盖：设置页回填与「测试连接」（含深度思考模式、**自定义模型 API 提供商**：Provider ID / 显示名称 / OpenAI 兼容协议 / Base URL / API 密钥表单与校验、旧自定义配置迁移、多提供商密钥隔离、保存 / 测试连接 / 读取模型列表 / 弹窗显示、请求头 `X-Jingyi-Provider-Id` 与派生凭据 `jingyi.credential.<id>`、修改 Provider ID 的凭据迁移、删除提供商清理与旧配置恢复、WorkBuddy 预设自动填充、模型列表读取、无 Key 连接成功与无 Key 弹窗快速翻译）、弹窗状态与快速翻译（含本地视频入口、ASR 与字幕引擎行）、网页整页双语/划词/恢复/动态内容续译、YouTube 缺省与自动字幕轨道读取、双语 SRT 生成与下载文件名、播放器实时双语覆盖、页内图片覆盖层对齐/原文切换/直切漫画模式、邮件主题与正文卡片/收起、PDF 加载→提取 2 段→翻译覆盖→原文切换→缩放、图片工作台网址加载→图片模式→漫画模式→导出 PNG、网页无字幕视频音轨识别（采集合成视频音轨→16 kHz WAV 分片→Mock ASR→Google 官方 API 翻译→原生双语字幕覆盖→停止/重启）、本地视频字幕工作台（浏览器内生成带两段音轨的 WebM→上传→16 kHz 解码→多片段 ASR/DeepSeek 翻译→原生双语字幕轨与片段列表→导出双语 SRT/VTT、仅译文 SRT 并校验内容）、字幕翻译引擎（设置页默认/Google 官方/免 Key 网页接口/**DeepSeek API** 切换与缺 Key 校验、测试字幕翻译、本地视频经各引擎重译且不重复 ASR、Google 官方译文写入导出 SRT、DeepSeek API 复用顶部 API Key/Base URL/主模型并写入字幕、工作台/弹窗引擎显示、网页音轨识别走 Google 官方）、WorkBuddy 模式下本地视频工作台在默认接入 API 时提示语音识别不支持、**内置 Whisper ASR**（设置页默认/切换 UI、内置示例音频真实推理、源语言保存、真实中文自动语言检测、浏览器内生成带英文语音的本地视频→内置识别→WorkBuddy 无 Key 翻译→导出按钮可用→不调用 DeepSeek ASR、网页视频循环语音→弹窗内置状态→实时双语字幕→不调用 DeepSeek ASR）、全部页面与 Service Worker 无未捕获异常。

> 环境备注：Edge 149（`msedge.exe`）可加载未打包扩展并跑 CDP 测试；新版品牌 Chrome 已禁用命令行 `--load-extension`，仅支持扩展管理页手动「加载已解压的扩展程序」。测试脚本的下载目录指向临时 Profile，不污染用户下载目录。
> Google 字幕翻译的自动化测试通过本地 Mock 端点验证；另在 Edge 中通过扩展 Service Worker 实测免 Key 网页接口成功翻译两句英文（约 0.8 秒），并手动探测了 Google 网页接口与官方 API 的错误响应格式；**Google 官方 API 的成功链路需要用户自己的 Google Cloud Key 验证**（可在设置页点击「测试字幕翻译」）。
> 内置 Whisper ASR 的端到端测试在 Edge headless（`--disable-gpu`，WASM 单线程）中**真实加载本地 q8 模型并推理**（非 Mock）：英文/中文示例、本地视频真实语音、网页实时音轨均验证通过；单元测试用 Mock 离屏文档验证路由、超时/创建失败、错误码与 WAV 解码。内置模型对专有名词/嘈杂音频的误识与中文繁体/同音错字属于模型能力限制，见「已知限制」。

### 排错
- **「尚未配置 API Key」**：指模型 API。DeepSeek 官方接入需在设置中填写 Key；WorkBuddy 本机桥接与自定义接入可留空，留空时不会发送 `Authorization`（选择「接入 API」做音轨识别时仍需 Key）。若字幕引擎选择了 Google 官方 API 而未填 Google Cloud Translation API Key，会显示单独的 Google Key 提示。若语音识别选择了「内置 Whisper」，音轨识别本身不需要 API Key。
- **WorkBuddy 连接失败**：先确认本机桥接已启动（如 `curl http://127.0.0.1:8787/health`），再核对设置里的 Base URL、端口和模型 ID；可用「读取模型列表」确认服务端实际暴露的模型，必要时在桥接启动参数中设置 `--api-key` 并在扩展中填写相同 Key。
- **WorkBuddy 使用视频音轨识别报错**：WorkBuddy 本机桥接不提供 `/v1/tools/asr`；在设置 →「语音识别引擎（ASR）」改成「内置 Whisper Base」即可用 WorkBuddy 翻译字幕（无 Key 也可），或切回 DeepSeek 官方 API / 支持该接口的自定义网关。
- **自定义提供商保存失败**：提示 Provider ID 规则时请改为以小写字母开头、仅含小写字母 / 数字 / 短横线（例如 `my-gateway`），且不能使用内置保留的 `deepseek` / `workbuddy` 或已有提供商的 ID；提示 Base URL 时请填写 `http://` 或 `https://` 开头的 API 地址；自定义提供商需填写显示名称与模型 ID。若第三方网关报 400 提及 `thinking`，请保持勾选「兼容模式」或依赖后台自动降级。若在网关端按请求头做路由，请使用 `X-Jingyi-Provider-Id` 的值（即 Provider ID）。
- **401 / 402**：Key 无效或余额不足；**404**：检查 Base URL 与模型名；**429 / 5xx**：已自动重试，仍失败请稍后重试。
- **模型输出无法解析**：批量会自动降级单条重试；若仍失败多为网关不兼容，可在设置里改回官方地址。
- **深度思考模式**：首次响应会明显变慢并消耗更多 token；若仍提示「思考阶段达到输出长度上限」，请关闭深度思考或缩短单次翻译内容后重试。
- **无字幕视频音轨识别失败**：确认视频正在播放且未静音，页面使用的是 HTML5 `<video>`；接入 API 时第三方网关需支持 `/v1/tools/asr`（内置 Whisper 不依赖该接口）；DRM/加密视频无法捕获音频。
- **本地视频工作台无法开始或无法解码**：选择「接入 API」时需 DeepSeek 官方或支持 `/v1/tools/asr` 的网关并填 Key；选择「内置 Whisper」时不要求 API Key/接入方式（但若字幕翻译仍用当前 AI 模型且是 DeepSeek 官方，仍需 Key；可改用 Google 网页接口或 WorkBuddy）。若提示无法解码音频，请确认视频包含音轨且为浏览器支持的 MP4 / WebM 等格式（MP4 H.264/AAC 与 WebM VP8/Opus 已验证），必要时先转码；单文件超过 2 GB 或超长视频建议先分段。
- **内置 Whisper 首次识别较慢 / 卡在加载**：首次使用需从扩展内读取约 104 MB（99 MiB）运行时与模型并初始化 WASM（通常数秒，视磁盘与内存而定），请等待提示结果；若「测试内置 ASR」报初始化超时，确认使用的是 Chrome / Edge 116+（推荐更新到较新版本）并重新加载扩展。识别期间不要在扩展管理页反复重载。较慢电脑上可改用「接入 API」或配合外部更小的识别流程。
- **内置 Whisper 识别文本有错字 / 输出繁体中文**：这是 Whisper Base（约 7400 万参数、q8 量化）的准确率限制；可在「内置 ASR 源语言」手动指定语言（如中文/English）避免自动检测偏差，或对清晰音频使用；中文可能混出繁体字或个别同音字，字幕译文由翻译引擎生成。专有名词、背景音乐、多人同时说话、噪声较大时效果会下降；需要更高准确率时请使用接入 API（DeepSeek）或改用其他引擎。
- **内置 Whisper 自动检测语言错误**：自动检测只取本次视频/识别会话的首个语音片段；短片段、音乐前奏或中英混杂片段可能误判。请在设置中手动指定「内置 ASR 源语言」后重新点击识别；对混合语言视频建议分段并用手动源语言分别处理。
- **提示「内置语音识别音频格式不受支持」**：内置 Whisper 只接受 16-bit PCM WAV 分段（本扩展各入口会自动生成）；若通过自定义调用 `HY_ASR`，请发送 16 kHz 单声道 16-bit PCM WAV。
- **本地视频导出按钮不可用**：需等全部片段识别并完成当前目标语言翻译。中途停止或切换目标语言后，再点一次「识别并生成字幕」即可续跑/补齐（已识别原文与已缓存译文会复用）。
- **Google 官方字幕翻译失败（鉴权/403/429）**：确认已填写 Google Cloud Translation API Key、已在 Google Cloud Console 启用 **Cloud Translation API**、项目结算与配额正常，且 API Key 未按 HTTP Referer 限制；点击「测试字幕翻译」可快速验证。错误信息会区分 Key 无效、权限/启用问题、限流与参数错误。
- **DeepSeek API 字幕翻译失败/提示缺少 Key**：该引擎不设单独的 Key 输入框，直接复用最上方「模型 API」里填写的 **Base URL、API Key 与主模型**。请确认顶部 API Key 已填写且有效、Base URL 为 DeepSeek 官方（`https://api.deepseek.com`）或 DeepSeek 兼容接口；如果顶部选的是 WorkBuddy 本机桥接且没有 Key，请改填顶部 Key，或把字幕引擎改成「当前 AI 模型」/ Google 字幕翻译。点击「测试字幕翻译」可快速验证。DeepSeek API 与「当前 AI 模型」使用独立缓存，切换后会重新翻译，但已识别原文（ASR）不会重跑。
- **Google 免 Key 网页接口失败 / 429 / 验证码**：该接口为非官方实验功能，可能被限流或要求验证；请稍后重试，或切换为 Google 官方 API / 当前 AI 模型。若当前网络无法访问 Google 服务，两种 Google 模式都会失败，但 ASR 仍可由 DeepSeek 完成。
- **Google 免 Key 网页接口 + 内置 ASR**：两个引擎均不需要 Google/DeepSeek API Key，但 Google 网页接口仍需可访问 `translate.googleapis.com`；若只做本地识别与阅读，可离线得到原文后再联网翻译或切换翻译引擎。
- **「测试连接」与「测试字幕翻译」的区别**：「测试连接」验证上方模型 API（用于网页、PDF、图片、YouTube 等）；「测试字幕翻译」验证当前选中的视频字幕翻译引擎（DeepSeek API / 当前 AI 模型 / Google 翻译）。选择 DeepSeek API 时，测试会直接使用顶部填写的 Base URL / API Key / 主模型。
- **PDF 没有译文**：扫描件无文字层，请用图片工作台；或检查是否为加密 PDF。
- **YouTube 面板显示「没有可用字幕轨道」**：该视频确实没有人工/自动字幕；可改用弹窗里的「视频音轨识别」实时生成双语字幕，或刷新页面后重新打开面板。
- **页内右键图片未出现覆盖层**：背景图 / canvas 不是 `<img>` 时会按近似区域兜底显示并提示，建议改用工作台粘贴或上传。
- **第三方网关 400 提及 `thinking`**：直接勾选设置里的「兼容模式」，或依赖后台自动降级。

---

## 六、已知限制

- 网页翻译按切分并保留原文 DOM，复杂布局（绝对定位文字、canvas 渲染文字、图片内文字）不会翻译；「仅译文」模式会清空块内原文文本节点（可恢复）。
- PDF 只覆盖文字层，不重排页面；段落合并基于坐标启发式，多栏/竖排/公式密集的版面可能需要切回原文对照。
- 图片 / 漫画覆盖块依赖模型给出的归一化坐标，气泡边缘紧贴程度取决于所配置视觉模型的定位质量；非思考模式下模型返回的块数上限受 4096 token 输出限制。
- 网页无字幕视频音轨识别为非流式分片方案：约每 6 秒识别一次，字幕相对说话通常有数秒延迟，句首/句尾可能跨段；只生成实时覆盖字幕，不能直接导出该次识别的离线文件（需要离线字幕请用本地视频工作台或 YouTube 面板）；DRM/受保护内容可能无法采集音频；站点自行隐藏原生字幕轨时显示效果可能受影响。
- 本地视频工作台会把整个视频文件读入内存并在浏览器内解码音轨，单文件上限 2 GB；超长/高码率视频可能占用较多内存与处理时间。接入 API 时识别按音频时长计费；内置 Whisper 不产生识别费用，但会占用本机 CPU 与内存（首次加载约 104 MB / 99 MiB 文件，模型常驻约数百 MB 内存）。字幕时间轴来自本地能量检测估算（ASR 不返回时间戳），停顿不清、连续背景音乐或多人同时说话时切分可能不够精确；字幕不烧录进视频，仅提供预览轨与 SRT/VTT 导出。视频容器需能被浏览器解码，极少数格式可能失败，建议先转成 MP4（H.264/AAC）或 WebM（VP8/Opus）。
- 内置 Whisper Base 为约 7400 万参数的 q8 量化多语言模型（子词/序列级生成），不是为长音频实时流式设计的完美方案：本地 WASM 单线程推理对每段 4–10 秒音频约需 2–6 秒，首段自动语言检测会额外耗时约 2–3 秒；相比云端 API 更慢、准确率更低，大小写标点/专有名词/中文繁体或同音字可能不准；短音频（<1 秒）的自动语言检测可能误判，需手动指定源语言。它不能实时流式转写，也不提供逐词时间戳。需要更高准确率或更快速度时，仍建议使用接入 API（DeepSeek）或外部 ASR。
- 内置 Whisper 只适用于本扩展打包的 WAV 分片输入（16-bit PCM），单段 ≤8 MB（即 ≤120 秒 16 kHz 单声道）；通常由工作台/VAD 切为 ≤12 秒片段。不处理 DRM 视频或无法采集音轨的页面。
- 字幕翻译引擎只影响**本地视频工作台与网页视频音轨识别**的字幕翻译；语音识别（ASR）由所选「语音识别引擎」完成（默认接入 DeepSeek API，可选内置 Whisper 本地）。DeepSeek API 字幕引擎直接复用顶部「模型 API」的 Base URL / API Key / 主模型，没有独立 Key 字段；Google 翻译扩展本身没有可复用的 ASR。YouTube 双语字幕、网页、PDF、图片、邮件仍使用当前 AI 模型。
- Google 官方 Cloud Translation API 需要 Google Cloud 项目、启用 API、API Key 与计费/配额；免 Key 网页接口不是 Google 官方开放 API，可能限流、出现验证码或随时变更，且不能保证长期可用。两种 Google 模式都需要能访问 Google 服务的网络环境。官方 Key 仅用于 `translation.googleapis.com`，不用于 ASR。
- WorkBuddy 接入依赖在本机运行的第三方 OpenAI 兼容桥接程序；扩展不负责安装、保活或自动探测端口，也不支持直接用 WorkBuddy 账号登录；桥接是否支持某个模型、视觉/推理能力及语音识别取决于桥接和账号权益。WorkBuddy 桥接通常不支持 `/v1/tools/asr`，使用音轨识别时需将 ASR 引擎设为内置 Whisper，或使用 DeepSeek 官方 API（或支持该接口的自定义网关）。
- 自定义提供商仅支持 **OpenAI 兼容协议（Chat Completions，非流式）**，不提供 Anthropic Messages / Gemini 等其它协议；主模型、视觉模型、温度、批量条数、兼容模式与深度思考设置为全局共享，不按提供商分别保存。自定义提供商的 API 地址、密钥与模型兼容性由用户自行负责；请求会附带 `X-Jingyi-Provider-Id` 请求头，极少数会拒绝未知请求头的网关可能需要在网关侧放行。如果 Provider ID 改名，旧凭据名会被自动迁移并移除，使用旧名的外部引用需自行更新。
- YouTube 实时字幕依赖会话内缓存，首次翻译长视频需逐批请求；页面整页刷新后需重新点击面板。
- 邮箱站点 DOM 经常改版，若卡片未出现在预期位置可使用通用兜底或右键「翻译选中文本」。
- 语言跳过判断为轻量启发式（中/日/英/韩），其他语言由模型按提示词原样返回无需翻译的条目。

## 七、隐私

- API Key 与设置仅存于本机浏览器存储（自定义提供商的密钥按派生凭据名 `jingyi.credential.<Provider ID>` 单独保存，配置列表 `customProviders` 不含密钥）；翻译文本、图片、字幕只会发送到你在设置中填写的当前模型 API 地址（DeepSeek 官方、自定义提供商或本机 WorkBuddy 桥接），或你选择的 Google 字幕翻译接口（官方 Cloud Translation 或免 Key 网页接口）。使用 WorkBuddy 本机桥接时，由该桥接程序自行决定是否转发到 WorkBuddy 服务。
- 选择 Google 官方字幕翻译时，Google Cloud Translation API Key 只保存在本机存储，并仅随字幕翻译请求发送到 `translation.googleapis.com`；选择免 Key 网页接口时，字幕文本会发送到 `translate.googleapis.com` 的网页翻译接口。Google 对这些请求的处理适用 Google 的隐私政策。
- 选择 **接入 API** 做语音识别时：开启「视频音轨识别」约每 6 秒一段的视频音频会发送到模型 API 地址用于转写（以及翻译）；使用本地视频工作台时，视频在浏览器本地解码，只有音频分段会发送到该 API 地址，视频画面与完整文件不会上传；扩展不调用麦克风、不持久保存音频。
- 选择 **内置 Whisper（本地）** 做语音识别时：运行时不访问 Hugging Face、CDN 或其他外部网络下载模型/运行时；音频只在浏览器进程内（内容脚本/扩展页面 → Service Worker → 扩展离屏文档）传递并本地推理，**不会发送音频到 DeepSeek、Google 或任何第三方**；只有识别后的文字在翻译阶段按所选翻译引擎发送（例如模型 API 或 Google 翻译）。API Key 不会被内置离屏引擎读取。模型文件与运行时随扩展一并安装，离线可用（字幕翻译是否可离线取决于所选翻译引擎）。
- 扩展不包含统计、埋点或第三方上报逻辑。
