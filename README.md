# 鲸译 · DeepSeek / WorkBuddy 全能翻译（浏览器扩展）

支持 **DeepSeek 官方 API** 与 **WorkBuddy 本机桥接** 的 Chrome / Edge 浏览器扩展（Manifest V3），一个插件覆盖七类翻译场景：

| 能力 | 使用方式 | 说明 |
| --- | --- | --- |
| **网页翻译** | 工具栏弹窗 / 右键菜单 / `Alt+Shift+T` / 选中文字「译」气泡 | 整页双语对照（边线 / 高亮 / 仅译文三种样式），动态内容自动续译，可一键恢复原文 |
| **PDF 翻译** | 弹窗「PDF 翻译」→ 工作台（本地文件 / 网址 / 拖拽） | pdf.js 渲染 + 文字按段聚合 + 译文原位半透明覆盖，悬停看原文，一键切回原版 |
| **漫画翻译** | 右键图片覆盖显示，或「图片 / 漫画翻译」工作台 | 视觉模型识别对话气泡 / 旁白 / 拟声词，口语化翻译并自动收缩字号塞进气泡 |
| **图片翻译** | 右键图片 / 工作台（上传、`Ctrl+V` 粘贴、网址、拖拽） | 识别界面、海报、菜单、路牌等全部文字并覆盖译文；工作台可**导出译文 PNG** |
| **YouTube 双语字幕下载** | 视频页弹窗 →「双语字幕面板」 | 读取人工/自动字幕轨 → 批量翻译 → 下载**双语 SRT / VTT** 或**仅译文 SRT**，并可开启**视频实时双语字幕** |
| **无字幕视频音轨识别** | 弹窗「视频音轨识别」（任意网页 HTML5 视频，含 YouTube） | 捕获视频音频 → 约 6 秒 WAV 分片 → DeepSeek ASR 转写 → 翻译 → 原生双语字幕实时覆盖；约数秒延迟，按音频时长计费 |
| **电子邮件翻译** | Gmail / Outlook / QQ 邮箱 / 163 / 126 页面右下角「译邮件」 | 翻译邮件主题与正文为独立译文卡片，支持长文分块、复制与一键收起 |

---

## 一、模型接入说明（DeepSeek 官方 / WorkBuddy 本机桥接 / 自定义）

### API 接入方式

设置页的「API 接入」提供三种模式：

| 接入方式 | Base URL | API Key | 说明 |
| --- | --- | --- | --- |
| **DeepSeek 官方 API** | `https://api.deepseek.com` | 必填 | 默认方式；详见下方 DeepSeek 说明 |
| **WorkBuddy 本机桥接** | `http://127.0.0.1:8787/v1` | 可留空 | 通过本机 OpenAI 兼容桥接使用已登录的 WorkBuddy 账号；预设模型 `deepseek-v4.1-flash`，地址与模型仍可手动修改 |
| **自定义 OpenAI 兼容接口** | 自填 | 可留空 | 例如 Ollama `http://localhost:11434/v1`；API Key 留空时不发送 `Authorization` |

- 扩展**不负责 WorkBuddy 账号登录，也不会自动探测桥接端口**。需要先在本机运行 OpenAI 兼容桥接程序，例如 [workbuddy2api](https://pypi.org/project/workbuddy2api/)（默认监听 `8787`，Base URL 填 `http://127.0.0.1:8787/v1`）或 [workbuddy-bridge](https://github.com/hanhan1223/workbuddy-bridge)（默认端口 `8799`，国内版常见前缀 `/cn/v1`；其余路径按其项目文档填写）。
- 选择「WorkBuddy 本机桥接」会自动填入 Base URL、预设模型 `deepseek-v4.1-flash`，并勾选「兼容模式」（不发送 `thinking` 字段）；所有字段都可手动修改。
- 点击模型旁的「读取模型列表」会请求该服务的 `/models` 接口（自动补全为 `/v1/models`）并填充下拉框（常见模型如 `deepseek-v4.1-flash`、`deepseek-v4-pro`、`hy3`、`glm-5.2`、`auto`，具体以你的 WorkBuddy 账号和桥接返回为准）。
- WorkBuddy 请求不设置 `max_tokens` 上限，让桥接及其背后的模型使用默认输出预算，避免内置推理消耗把最终回复截断。
- WorkBuddy 本机桥接通常只提供 Chat Completions，**不支持**无字幕视频音轨识别所需的 `POST /v1/tools/asr`；使用「视频音轨识别」时请切回 DeepSeek 官方 API（或可提供该接口的自定义网关）。
- 桥接程序属于第三方项目，账号登录、额度与安全策略以其文档为准。

### DeepSeek 官方 API 说明

- 端点：`https://api.deepseek.com`（自动补全为 `/v1/chat/completions`，OpenAI 兼容格式）
- 模型：`deepseek-flash` —— DeepSeek 官方别名，当前即指向 **DeepSeek-V4.1-Flash-1214**（调用方式与价格不变；也可在设置里改填 `deepseek-v4-pro` 等）
- 视觉（图片 / 漫画识别）：V4.1 Flash 已支持图像理解，默认复用 `deepseek-flash`；设置中可单独指定「视觉模型」
- 语音识别（无字幕视频）：`POST /v1/tools/asr`，`multipart/form-data` 上传 16-bit PCM WAV（16 kHz 单声道，单次 ≤120 秒、≤8 MiB），返回整段文本与音频时长（无时间戳、非流式）；复用设置中的 API Key 与 Base URL。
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

---

## 二、安装（3 步）

1. 打开 `edge://extensions`（Edge）或 `chrome://extensions`（Chrome），打开右上角 **开发者模式**。
2. 点击 **加载已解压的扩展程序**，选择本目录（包含 `manifest.json` 的文件夹）。
3. 首次安装会自动打开设置页：选择「API 接入」——DeepSeek 官方需填写 **API Key**；WorkBuddy 本机桥接需先启动桥接程序（API Key 可留空）→ 点击 **测试连接** → 显示「✓ 连接成功 · 模型 …」即完成。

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
- 三个下载按钮：`双语 SRT`（带 BOM，Windows 播放器友好）、`双语 VTT`、`仅译文 SRT`；文件名形如 `视频标题.en-zh-CN.bilingual.srt`。
- 勾选「实时双语字幕」后，字幕覆盖在播放器上（全屏可见）：上方小字原文、下方大字译文，随播放/拖动同步。切换轨道或目标语言后再勾选即可按新组合重译。
- 下载文件名与字幕条数上限 8000 条（超长播客/合集会自动截断）。

### 5. 无字幕视频：音轨识别双语字幕
- 任意网页（含 YouTube）中的 HTML5 `<video>` 均可使用：打开视频并播放，在弹窗点击「视频音轨识别」。扩展从视频元素的输出音轨采集声音（`video.captureStream()` + Web Audio，不调用麦克风、不需要额外权限），不会中断视频播放。
- 音频按约 6 秒切成 16 kHz 单声道 16-bit PCM WAV，经后台调用 DeepSeek 语音识别接口；每段转写结果立即翻译为当前目标语言，并通过浏览器原生字幕轨覆盖在视频上——原文一行、译文加粗一行，支持全屏；字幕通常滞后数秒。
- 页面左下角显示「音轨识别」状态条，可随时点「停止」；再次点击弹窗按钮也会停止。视频暂停后停止采集，继续播放时自动恢复；YouTube 切换视频会自动停止。
- 计费与接口：语音识别按音频时长计费（官网当前刊例价 0.78 元/小时，限时 5 折 0.39 元/小时，以 platform.deepseek.com 为准），调用同一 API Key 与 Base URL 下的 `/v1/tools/asr`；第三方网关若不支持该接口，会提示「当前 API 地址不支持语音识别接口（404）」。
- 目前只支持网页内的 HTML5 视频；本地视频文件、DRM/加密流媒体（如部分付费平台）与没有音频轨道的视频不支持。

### 6. 电子邮件翻译
- 支持站点：`mail.google.com`、`outlook.live.com / outlook.office.com / outlook.office365.com`、`mail.qq.com / exmail.qq.com`、`mail.163.com / mail.126.com`。
- 页面右下角悬浮「译邮件」按钮（也可右键页面「翻译本页邮件」）；点击后识别主题与正文，逐块生成「鲸译 · 邮件译文」卡片（带复制按钮），按钮变为「收起译文」。
- 正文为纯文本/HTML 混合时用 `innerText` 保留段落，按 ≤2600 字分块翻译；各站点有专用选择器并带通用兜底（`article`、`[role="document"]`、`.allowTextSelection`、阅读区最大文本块等）。邮箱改版导致选择器失效时，兜底策略仍可命中正文。

---

## 四、工程结构

```
manifest.json                     MV3 清单（权限、内容脚本、命令、弹窗、选项页）
icons/icon{16,32,48,128}.png      图标
vendor/pdfjs/                     pdf.js 3.11.174（pdf.min.js / pdf.worker.min.js）
src/
  shared/defaults.js              默认配置、API 接入方式 / Key 规则、20 种目标语言、语言名映射（三端共用）
  background/service-worker.js    核心后端：
                                    · DeepSeek API 客户端（端点规范化、超时、退避重试、
                                      thinking 自动降级、错误类型映射）
                                    · 批量翻译管线（去重→LRU 缓存→分块→3 并发→
                                      缺失项单条重试→解析失败二分降级）
                                    · 视觉识别（图片/漫画）、图片 URL 抓取转 dataURL
                                    · DeepSeek ASR 语音识别（multipart WAV 分片、错误映射、重试）
                                    · WorkBuddy 等 OpenAI 兼容接入（可选 API Key、/models 列表读取）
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
  content/video-asr.js            无字幕视频音轨识别：采集视频音频→WAV 分片→ASR→翻译→原生双语字幕轨
  popup/                          弹窗：状态、页面/PDF/图片/视频音轨/YouTube/邮件入口、快速翻译
  options/                        设置页：API 接入预设（DeepSeek / WorkBuddy / 自定义）、模型列表读取、测试连接、偏好、使用速查
  pages/pdf.*                     PDF 工作台（pdf.js 渲染 + 提取 + 覆盖）
  pages/image.*                   图片/漫画工作台（输入、覆盖、导出 PNG）
scripts/
  gen_icons.js                    纯 Node 生成图标（无依赖）
  test_worker.js                  Service Worker 逻辑自测（Node vm + Mock fetch/chrome）
  e2e.js                          真实浏览器端到端测试（Edge headless + 本地 Mock LLM/资源服务器）
  shots.js                        README 截图生成
docs/screenshots/                 截图
```

### 关键设计决策
- **所有模型调用集中在 Service Worker**：内容脚本与扩展页面只通过消息协议（`HY_TRANSLATE / HY_VISION / HY_ASR / HY_MODELS / HY_DOWNLOAD / HY_YT_TRACKS / HY_YT_FETCH / HY_TEST / HY_OPEN / HY_IMAGE_FETCH`）访问后台，密钥不进入网页上下文。
- **多 API 接入预设**：`provider` 取 `deepseek / workbuddy / custom`；DeepSeek 官方要求 API Key，WorkBuddy 本机桥接与自定义接入可留空（不发送 `Authorization` 头）。设置页只做手动预设填充与手动「读取模型列表」，不探测本机端口；WorkBuddy 预设默认开启兼容模式并不发送 `thinking`。
- **批量 + 缓存 + 降级**：文本去重后按 `batchSize`（默认 16 条 / ≤5000 字符）分块，3 路并发；LRU 缓存键为 `目标语言|场景|原文`；模型漏条时单条重试，整块 JSON 解析失败则二分/单条降级；401/402/未配置 Key 等致命错误立即中止并给出可读中文提示。
- **场景化提示词**：`webpage / selection / email / subtitle / pdf / general` 各有场景说明；统一要求输出 `{"items":[{"i":..,"t":".."}]}`，保留 HTML/Markdown/占位符/链接，已是目标语言则原样返回。
- **无字幕视频音轨识别**：内容脚本在页面内用 `video.captureStream()` + Web Audio 采集当前视频音轨，约每 6 秒编码为 16 kHz 单声道 16-bit PCM WAV 交后台调用 DeepSeek ASR；转写文本进入现有翻译管线后写入浏览器原生 `TextTrack`，原生字幕在全屏下同样可见。不申请麦克风权限，也不使用 `tabCapture`。
- **错误处理**：网络错误、429、5xx 自动退避重试（最多 3 次）；HTTP 状态映射为 `AUTH / BALANCE / NOT_FOUND / RATE_LIMIT / SERVER …` 中文文案；扩展页面与内容脚本都有加载/错误/空态提示。
- **安全边界**：`HY_YT_FETCH` 只允许 `https` 且域名为 `youtube.com / youtube-nocookie.com / google.com`；文件名做非法字符清洗；日志不输出 Key；真实 `.env`/密钥不入库。

### 权限说明
| 权限 | 用途 |
| --- | --- |
| `host_permissions: <all_urls>` | 在任意网页注入内容脚本、由后台抓取图片/字幕/PDF 与调用自定义 API 地址 |
| `scripting` | 在 YouTube 页面 `MAIN` world 读取播放器字幕轨道；弹窗在旧标签页补注入内容脚本 |
| `contextMenus` | 右键翻译选中文本 / 页面 / 图片 / 邮件 |
| `downloads` | 保存 SRT / VTT 字幕与导出的译文 PNG |
| `storage` | 保存设置（含 API Key）与缓存 |
| `activeTab` / `tabs` | 弹窗识别当前标签页类型（YouTube、邮箱、PDF）并发送操作指令 |

> 无字幕视频音轨识别直接在页面内容脚本内用 `video.captureStream()` 采集视频音轨，不需要麦克风、`tabCapture` 或额外权限。

---

## 五、测试与验证

```bash
# 1) Service Worker 逻辑自测（不联网，Mock fetch/chrome）
node scripts/test_worker.js        # 107 项断言，全部通过

# 2) 真实浏览器端到端测试（Edge headless + 本地 Mock LLM / HTTPS 字幕服务 / 临时 Profile）
node scripts/e2e.js                # 77 项断言，全部通过

# 3) 重新生成 README 截图
node scripts/shots.js
```

端到端测试实际覆盖：设置页回填与「测试连接」（含深度思考模式、WorkBuddy 预设自动填充、模型列表读取、无 Key 连接成功与无 Key 弹窗快速翻译）、弹窗状态与快速翻译、网页整页双语/划词/恢复/动态内容续译、YouTube 缺省与自动字幕轨道读取、双语 SRT 生成与下载文件名、播放器实时双语覆盖、页内图片覆盖层对齐/原文切换/直切漫画模式、邮件主题与正文卡片/收起、PDF 加载→提取 2 段→翻译覆盖→原文切换→缩放、图片工作台网址加载→图片模式→漫画模式→导出 PNG、无字幕视频音轨识别（采集合成视频音轨→16 kHz WAV 分片→Mock ASR→翻译→原生双语字幕覆盖→停止/重启）、全部页面与 Service Worker 无未捕获异常。

> 环境备注：Edge 149（`msedge.exe`）可加载未打包扩展并跑 CDP 测试；新版品牌 Chrome 已禁用命令行 `--load-extension`，仅支持扩展管理页手动「加载已解压的扩展程序」。测试脚本的下载目录指向临时 Profile，不污染用户下载目录。

### 排错
- **「尚未配置 API Key」**：DeepSeek 官方接入需在设置中填写 Key；WorkBuddy 本机桥接与自定义接入可留空，留空时不会发送 `Authorization`。
- **WorkBuddy 连接失败**：先确认本机桥接已启动（如 `curl http://127.0.0.1:8787/health`），再核对设置里的 Base URL、端口和模型 ID；可用「读取模型列表」确认服务端实际暴露的模型，必要时在桥接启动参数中设置 `--api-key` 并在扩展中填写相同 Key。
- **WorkBuddy 使用视频音轨识别报错**：WorkBuddy 本机桥接暂不提供 `/v1/tools/asr`；请切回 DeepSeek 官方 API（或支持该接口的自定义网关）后再使用音轨识别。
- **401 / 402**：Key 无效或余额不足；**404**：检查 Base URL 与模型名；**429 / 5xx**：已自动重试，仍失败请稍后重试。
- **模型输出无法解析**：批量会自动降级单条重试；若仍失败多为网关不兼容，可在设置里改回官方地址。
- **深度思考模式**：首次响应会明显变慢并消耗更多 token；若仍提示「思考阶段达到输出长度上限」，请关闭深度思考或缩短单次翻译内容后重试。
- **无字幕视频音轨识别失败**：确认视频正在播放且未静音，页面使用的是 HTML5 `<video>`；第三方网关需支持 `/v1/tools/asr`；DRM/加密视频无法捕获音频。
- **PDF 没有译文**：扫描件无文字层，请用图片工作台；或检查是否为加密 PDF。
- **YouTube 面板显示「没有可用字幕轨道」**：该视频确实没有人工/自动字幕；可改用弹窗里的「视频音轨识别」实时生成双语字幕，或刷新页面后重新打开面板。
- **页内右键图片未出现覆盖层**：背景图 / canvas 不是 `<img>` 时会按近似区域兜底显示并提示，建议改用工作台粘贴或上传。
- **第三方网关 400 提及 `thinking`**：直接勾选设置里的「兼容模式」，或依赖后台自动降级。

---

## 六、已知限制

- 网页翻译按切分并保留原文 DOM，复杂布局（绝对定位文字、canvas 渲染文字、图片内文字）不会翻译；「仅译文」模式会清空块内原文文本节点（可恢复）。
- PDF 只覆盖文字层，不重排页面；段落合并基于坐标启发式，多栏/竖排/公式密集的版面可能需要切回原文对照。
- 图片 / 漫画覆盖块依赖模型给出的归一化坐标，气泡边缘紧贴程度取决于所配置视觉模型的定位质量；非思考模式下模型返回的块数上限受 4096 token 输出限制。
- 无字幕视频音轨识别为非流式分片方案：约每 6 秒识别一次，字幕相对说话通常有数秒延迟，句首/句尾可能跨段；只生成实时覆盖字幕，不提供离线 SRT/VTT 或本地视频文件转写；DRM/受保护内容可能无法采集音频；站点自行隐藏原生字幕轨时显示效果可能受影响。
- WorkBuddy 接入依赖在本机运行的第三方 OpenAI 兼容桥接程序；扩展不负责安装、保活或自动探测端口，也不支持直接用 WorkBuddy 账号登录；桥接是否支持某个模型、视觉/推理能力及语音识别取决于桥接和账号权益。WorkBuddy 桥接通常不支持 `/v1/tools/asr`，视频音轨识别需使用 DeepSeek 官方 API。
- YouTube 实时字幕依赖会话内缓存，首次翻译长视频需逐批请求；页面整页刷新后需重新点击面板。
- 邮箱站点 DOM 经常改版，若卡片未出现在预期位置可使用通用兜底或右键「翻译选中文本」。
- 语言跳过判断为轻量启发式（中/日/英/韩），其他语言由模型按提示词原样返回无需翻译的条目。

## 七、隐私

- API Key 与设置仅存于本机浏览器存储；翻译文本、图片、字幕只会发送到你在设置中填写的模型 API 地址（DeepSeek 官方、自定义网关或本机 WorkBuddy 桥接）。使用 WorkBuddy 本机桥接时，由该桥接程序自行决定是否转发到 WorkBuddy 服务。
- 开启「视频音轨识别」时，约每 6 秒一段的视频音频会发送到同一模型 API 地址用于转写与翻译；扩展不调用麦克风、不持久保存音频。
- 扩展不包含统计、埋点或第三方上报逻辑。
