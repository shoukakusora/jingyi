/* 鲸译 · Service Worker：DeepSeek V4.1 (deepseek-flash / V4.1-Flash-1214) API 客户端与消息路由 */
importScripts('../shared/defaults.js');

const DEFAULTS = self.HY_DEFAULTS;
const langName = self.HY_LANG_NAME;
const requiresApiKey = self.HY_REQUIRES_API_KEY || ((provider) => String(provider || 'deepseek') !== 'workbuddy');
const normalizeAsrEngine = self.HY_NORMALIZE_ASR_ENGINE || ((v) => v === 'builtin' ? 'builtin' : 'api');
const normalizeAsrLang = self.HY_NORMALIZE_ASR_LANG || ((v) => String(v || 'auto'));
const CUSTOM_PROTOCOL = self.HY_CUSTOM_PROTOCOL || 'openai-compatible';
const isValidProviderId = self.HY_IS_VALID_PROVIDER_ID || ((v) => /^[a-z][a-z0-9-]*$/.test(String(v || '')));
const isReservedProviderId = self.HY_IS_RESERVED_PROVIDER_ID || ((v) => v === 'deepseek' || v === 'workbuddy');
const credentialNameForProvider = self.HY_CREDENTIAL_NAME_FOR_PROVIDER || ((id) => 'jingyi.credential.' + String(id || ''));
const normalizeCustomProviders = self.HY_NORMALIZE_CUSTOM_PROVIDERS || ((list) => Array.isArray(list) ? list : []);

/* ============================ 基础工具 ============================ */

class AppError extends Error {
  constructor(code, message, status) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status || 0;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clamp = (min, max, v) => Math.min(max, Math.max(min, v));

async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  const s = Object.assign({}, DEFAULTS, settings || {});
  return resolveProviderSettings(s);
}

/**
 * 解析当前生效的模型提供商：
 * - DeepSeek / WorkBuddy 内置提供商沿用顶部的 apiBase / apiKey。
 * - 自定义提供商以 settings.provider 作为 Provider ID：Base URL 取自
 *   settings.customProviders 中的注册信息，API Key 从派生凭据名
 *   jingyi.credential.<providerId> 读取（旧版未保存凭据时回退到顶部 apiKey）。
 * 解析结果里的 providerId 会随模型请求以 X-Jingyi-Provider-Id 头发送。
 */
async function resolveProviderSettings(s) {
  s.customProviders = normalizeCustomProviders(s.customProviders);
  const requested = String(s.provider || 'deepseek');
  if (requested === 'deepseek' || requested === 'workbuddy') {
    s.provider = requested;
    s.providerId = requested;
    s.providerName = requested === 'workbuddy' ? 'WorkBuddy 本机桥接' : 'DeepSeek 官方 API';
    s.apiProtocol = 'openai-compatible';
    s.credentialName = '';
    return s;
  }
  const id = isValidProviderId(requested) && !isReservedProviderId(requested) ? requested : 'custom';
  s.provider = id;
  s.providerId = id;
  s.apiProtocol = CUSTOM_PROTOCOL;
  s.credentialName = credentialNameForProvider(id);
  const entry = s.customProviders.find((p) => p.id === id);
  let stored;
  try {
    const got = await chrome.storage.local.get(s.credentialName);
    stored = got ? got[s.credentialName] : undefined;
  } catch (e) { /* ignore storage read error, fallback to flat key */ }
  if (entry) {
    s.providerName = entry.name || id;
    s.apiBase = entry.baseUrl || s.apiBase;
  } else {
    s.providerName = id === 'custom' ? '自定义 OpenAI 兼容接口' : id;
  }
  if (typeof stored === 'string') s.apiKey = stored;
  return s;
}

function providerIdOfSettings(s) {
  const p = String((s && s.provider) || 'deepseek');
  if (p === 'deepseek' || p === 'workbuddy') return p;
  return String((s && s.providerId) || p || 'deepseek');
}

function userMessage(err) {
  if (err instanceof AppError) return err.message;
  return '内部错误：' + ((err && err.message) || String(err));
}

/* ============================ 生命周期 & 菜单 ============================ */

chrome.runtime.onInstalled.addListener(async (details) => {
  const { settings } = await chrome.storage.local.get('settings');
  if (!settings) await chrome.storage.local.set({ settings: Object.assign({}, DEFAULTS) });
  setupMenus();
  if (details.reason === 'install') chrome.runtime.openOptionsPage();
});

chrome.runtime.onStartup.addListener(() => { setupMenus(); });

const MAIL_PATTERNS = [
  '*://mail.google.com/*', '*://outlook.live.com/*', '*://outlook.office.com/*',
  '*://outlook.office365.com/*', '*://mail.qq.com/*', '*://exmail.qq.com/*',
  '*://mail.163.com/*', '*://mail.126.com/*'
];

function setupMenus() {
  chrome.contextMenus.removeAll(() => {
    const make = (o) => chrome.contextMenus.create(o, () => void chrome.runtime.lastError);
    make({ id: 'hy-selection', title: '鲸译：翻译选中文本', contexts: ['selection'] });
    make({ id: 'hy-page', title: '鲸译：翻译此页面（双语对照）', contexts: ['page'] });
    make({ id: 'hy-restore', title: '鲸译：恢复原页面', contexts: ['page'] });
    make({ id: 'hy-image', title: '鲸译：翻译此图片（覆盖显示）', contexts: ['image'] });
    make({ id: 'hy-image-studio', title: '鲸译：在图片工作台打开并翻译', contexts: ['image'] });
    make({ id: 'hy-mail', title: '鲸译：翻译本页邮件', contexts: ['page'], documentUrlPatterns: MAIL_PATTERNS });
  });
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab || tab.id == null) return;
  const send = (msg, opts) => chrome.tabs.sendMessage(tab.id, msg, opts || {}).catch(() => {});
  switch (info.menuItemId) {
    case 'hy-selection':
      send({ type: 'HY_CMD', cmd: 'translate-selection' }, { frameId: info.frameId || 0 });
      break;
    case 'hy-page':
      send({ type: 'HY_CMD', cmd: 'translate-page' });
      break;
    case 'hy-restore':
      send({ type: 'HY_CMD', cmd: 'restore-page' });
      break;
    case 'hy-image':
      send({ type: 'HY_CMD', cmd: 'translate-image', srcUrl: info.srcUrl }, { frameId: info.frameId || 0 });
      break;
    case 'hy-image-studio':
      openTab('image', info.srcUrl);
      break;
    case 'hy-mail':
      send({ type: 'HY_CMD', cmd: 'translate-mail' });
      break;
  }
});

chrome.commands.onCommand.addListener(async (cmd) => {
  if (cmd !== 'toggle-page') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab && tab.id != null) chrome.tabs.sendMessage(tab.id, { type: 'HY_CMD', cmd: 'toggle-page' }).catch(() => {});
});

const PAGE_MAP = {
  pdf: 'src/pages/pdf.html',
  image: 'src/pages/image.html',
  video: 'src/pages/video.html',
  options: 'src/options/options.html'
};

async function openTab(page, url) {
  let target = chrome.runtime.getURL(PAGE_MAP[page] || PAGE_MAP.options);
  if (url) target += '?url=' + encodeURIComponent(url);
  return chrome.tabs.create({ url: target });
}

/* ============================ 设置与端点 ============================ */

function normalizeEndpoint(base) {
  let b = String(base || '').trim().replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(b)) return b;
  if (/\/v\d+(beta\d*)?$/i.test(b)) return b + '/chat/completions';
  return b + '/v1/chat/completions';
}

function normalizeAsrEndpoint(base) {
  let b = String(base || '').trim().replace(/\/+$/, '');
  if (/\/tools\/asr$/i.test(b)) return b;
  b = b.replace(/\/chat\/completions$/i, '');
  if (/\/v\d+(beta\d*)?$/i.test(b)) return b + '/tools/asr';
  return b + '/v1/tools/asr';
}

function normalizeModelsEndpoint(base) {
  let b = String(base || '').trim().replace(/\/+$/, '');
  if (/\/models$/i.test(b)) return b;
  b = b.replace(/\/chat\/completions$/i, '');
  if (/\/v\d+(beta\d*)?$/i.test(b)) return b + '/models';
  return b + '/v1/models';
}

function mapHttpError(status, detail) {
  const d = detail ? '：' + String(detail).replace(/\s+/g, ' ').slice(0, 180) : '';
  switch (status) {
    case 400: return new AppError('BAD_REQUEST', '请求参数有误（400）' + d, 400);
    case 401: return new AppError('AUTH', 'API Key 无效或已失效（401），请在设置中检查' + d, 401);
    case 402: return new AppError('BALANCE', '账户余额不足（402），请充值后重试。', 402);
    case 403: return new AppError('FORBIDDEN', '无权访问该模型或接口（403）' + d, 403);
    case 404: return new AppError('NOT_FOUND', '接口或模型不存在（404），请检查 Base URL 与模型名称' + d, 404);
    case 422: return new AppError('BAD_REQUEST', '请求无法处理（422）' + d, 422);
    case 429: return new AppError('RATE_LIMIT', '请求过于频繁（429），请稍后重试。', 429);
    default:
      if (status >= 500) return new AppError('SERVER', '模型服务暂时不可用（' + status + '），已自动重试仍失败，请稍后再试。', status);
      return new AppError('HTTP', '请求失败（' + status + '）' + d, status);
  }
}

/**
 * 调用 OpenAI 兼容的 Chat Completions 接口（DeepSeek 官方格式）。
 * 特性：429/5xx/网络错误退避重试；400 且提示 thinking 字段不被支持时自动去掉该字段重试。
 * 深度思考：思维链 token 也计入 max_tokens。思考模式下不发送 max_tokens / temperature，
 * 交由 API 使用默认思考预算（DeepSeek 默认 64K），避免过小的上限截断思维链、导致最终回复为空。
 */
async function callLLM({ messages, model, maxTokens, temperature, timeoutMs, settings }) {
  const s = settings || await getSettings();
  const key = String(s.apiKey || '').trim();
  if (!key && requiresApiKey(s.provider)) {
    throw new AppError('NO_API_KEY', '尚未配置 API Key：请打开插件设置，填写对应接入方式的 API Key。');
  }
  if (!s.apiBase || !String(s.apiBase).trim()) {
    throw new AppError('BAD_CONFIG', '尚未配置 API 地址（Base URL）。');
  }
  const url = normalizeEndpoint(s.apiBase);
  const useModel = (model || s.model || DEFAULTS.model).trim();
  const thinkingOn = !!(s.thinking && !s.compatMode);
  const workbuddyBridge = String(s.provider || 'deepseek') === 'workbuddy';
  const requestProviderId = providerIdOfSettings(s);
  const body = {
    model: useModel,
    messages,
    stream: false
  };
  if (!thinkingOn) {
    const temp = temperature == null ? Number(s.temperature) : temperature;
    if (Number.isFinite(temp)) body.temperature = temp;
  }
  // WorkBuddy 桥接后面的模型常自带推理消耗；不设置 max_tokens，交给服务端默认预算。
  if (!thinkingOn && !workbuddyBridge) body.max_tokens = maxTokens || 4096;
  if (!s.compatMode) body.thinking = s.thinking ? { type: 'enabled' } : { type: 'disabled' };

  const retryable = new Set([408, 409, 429, 500, 502, 503, 504]);
  let lastErr = null;

  for (let attempt = 0; attempt < 3; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs || 120000);
    try {
      const headers = { 'Content-Type': 'application/json', 'X-Jingyi-Provider-Id': requestProviderId };
      if (key) headers.Authorization = 'Bearer ' + key;
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: ctrl.signal
      });
      clearTimeout(timer);
      const raw = await res.text();
      let data = null;
      try { data = raw ? JSON.parse(raw) : null; } catch (e) { /* ignore */ }

      if (!res.ok) {
        const detail = (data && data.error && (data.error.message || data.error)) || (data && data.message) || raw;
        // 兼容模式兜底：部分网关不认识 thinking 字段
        if (res.status === 400 && body.thinking && /thinking/i.test(String(detail))) {
          delete body.thinking;
          attempt--; // 不消耗重试次数
          continue;
        }
        const err = mapHttpError(res.status, typeof detail === 'string' ? detail : JSON.stringify(detail));
        if (retryable.has(res.status) && attempt < 2) {
          lastErr = err;
          const wait = res.status === 429 ? 1200 * (attempt + 1) : 700 * (attempt + 1);
          await sleep(wait);
          continue;
        }
        throw err;
      }

      const choice = data && data.choices && data.choices[0];
      const message = choice && choice.message;
      let content = message && message.content;
      if (Array.isArray(content)) content = content.map((p) => typeof p === 'string' ? p : (p && p.text) || '').join('');
      if (typeof content !== 'string' || !content.trim()) {
        if (choice && choice.finish_reason === 'content_filter') {
          throw new AppError('FILTERED', '内容被模型安全策略拦截，请调整内容后重试。', 400);
        }
        if (choice && choice.finish_reason === 'length') {
          const hasReasoning = !!(message && typeof message.reasoning_content === 'string' && message.reasoning_content.trim());
          throw new AppError('BAD_OUTPUT', hasReasoning
            ? '模型在思考阶段达到了输出长度上限，未生成最终答案。请关闭深度思考模式后重试。'
            : '模型输出达到长度上限，未生成完整内容。请缩短输入后重试。', 502);
        }
        throw new AppError('EMPTY', '模型返回为空，请重试。', 502);
      }
      return content;
    } catch (e) {
      clearTimeout(timer);
      if (e instanceof AppError) throw e;
      const aborted = e && e.name === 'AbortError';
      lastErr = new AppError('NETWORK', aborted
        ? '请求超时，请检查网络或稍后重试。'
        : '网络请求失败：无法连接模型 API（' + ((e && e.message) || e) + '）。', 0);
      if (attempt < 2) { await sleep(800 * (attempt + 1)); continue; }
      throw lastErr;
    }
  }
  throw lastErr || new AppError('UNKNOWN', '请求失败，请重试。', 0);
}

/* ============================ JSON 解析 ============================ */

function extractJSON(text) {
  let t = String(text || '').trim();
  t = t.replace(/^```[a-zA-Z]*\s*/, '').replace(/```\s*$/, '').trim();
  try { return JSON.parse(t); } catch (e) { /* continue */ }
  const s = t.search(/[{[]/);
  if (s < 0) return null;
  // 从最早的 { 或 [ 开始，尝试逐步匹配到最后一个闭合符
  const open = t[s];
  const close = open === '{' ? '}' : ']';
  const e = t.lastIndexOf(close);
  if (e > s) {
    try { return JSON.parse(t.slice(s, e + 1)); } catch (err) { /* continue */ }
  }
  // 逐字符配对（忽略字符串内的括号）
  let depth = 0, inStr = false, esc = false;
  for (let i = s; i < t.length; i++) {
    const ch = t[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) {
        try { return JSON.parse(t.slice(s, i + 1)); } catch (err) { return null; }
      }
    }
  }
  return null;
}

/* ============================ 文本翻译 ============================ */

const CACHE_MAX = 4000;
const cache = new Map();

function cacheGet(k) {
  if (!cache.has(k)) return undefined;
  const v = cache.get(k);
  cache.delete(k);
  cache.set(k, v);
  return v;
}
function cacheSet(k, v) {
  if (cache.has(k)) cache.delete(k);
  cache.set(k, v);
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
}

const SCENE_HINT = {
  webpage: '网页正文，保持自然流畅，保留链接文字、专有名词与数字；不添加解释。',
  selection: '用户划词选中的片段，可能不完整，按上下文给出最自然简洁的译文。',
  email: '电子邮件正文，语气正式得体，保留称呼、落款、日期、金额、单号与链接；按原文分段。',
  subtitle: '视频字幕条目：每条独立翻译，简短口语化、符合对话语境；不合并、不拆分、不添加句号或解释；每条译文长度尽量不超过原文的 1.6 倍。',
  pdf: 'PDF 文档正文（可能来自论文、合同、说明书），术语准确、行文严谨，保留编号、公式与引用标记。',
  pdf_title: 'PDF 文档标题，简洁准确。',
  general: '通用文本，忠实通顺。'
};

function buildTranslateMessages(chunk, from, to, scene) {
  const target = langName(to);
  const source = (!from || from === 'auto') ? '自动识别源语言' : langName(from);
  const hint = SCENE_HINT[scene] || SCENE_HINT.general;
  const system = [
    '你是专业的翻译引擎，把用户给出的 JSON 对象中 items 数组里的每条 t 字段从' + source + '翻译为' + target + '。',
    '场景提示：' + hint,
    '硬性要求：',
    '1. 只输出一个 JSON 对象，格式为 {"items":[{"i":原索引,"t":"译文"}]}，不要输出解释、Markdown 代码块或任何多余文字。',
    '2. items 的条数与顺序必须与输入完全一致（i 原样返回，不得合并、遗漏或新增）。',
    '3. 保留原文的换行、HTML 标签、Markdown 标记、占位符/变量（如 {name}、%s、${x}）以及网址，不要翻译代码。',
    '4. 若某条已经是' + target + '、或仅为数字/符号/网址/无需翻译的人名型号，则 t 原样返回原文。',
    '5. 译文只包含译文本身，不要添加“译文：”之类前缀。'
  ].join('\n');
  const user = JSON.stringify({ items: chunk.map((t, i) => ({ i, t })) });
  return [{ role: 'system', content: system }, { role: 'user', content: user }];
}

function parseTranslation(content, count) {
  const data = extractJSON(content);
  let arr = null;
  if (Array.isArray(data)) arr = data;
  else if (data && typeof data === 'object') {
    arr = data.items || data.translations || data.results || data.data || null;
  }
  const out = new Array(count).fill(null);
  if (Array.isArray(arr)) {
    arr.forEach((it, idx) => {
      if (typeof it === 'string') { if (idx < count && it !== '') out[idx] = it; return; }
      if (!it || typeof it !== 'object') return;
      let i = it.i != null ? Number(it.i) : (it.index != null ? Number(it.index) : (it.id != null ? Number(it.id) : idx));
      const t = it.t != null ? it.t : (it.text != null ? it.text : (it.translation != null ? it.translation : (it.target != null ? it.target : it.translated)));
      if (!Number.isInteger(i) || i < 0 || i >= count) {
        if (idx < count) i = idx; else return;
      }
      if (typeof t === 'string') out[i] = t;
    });
  }
  return out;
}

async function translateChunk(chunk, ctx) {
  const s = ctx.settings;
  const messages = buildTranslateMessages(chunk, ctx.from, ctx.to, ctx.scene);
  const totalChars = chunk.reduce((n, t) => n + t.length, 0);
  const maxTokens = Math.min(16000, Math.max(1024, 400 + Math.ceil(totalChars * 2.6)));
  const content = await callLLM({
    messages,
    model: s.model,
    maxTokens,
    temperature: Number(s.temperature),
    timeoutMs: 120000,
    settings: s
  });
  const out = parseTranslation(content, chunk.length);
  if (out.every((v) => v == null)) throw new AppError('BAD_OUTPUT', '模型未返回可解析的 JSON', 502);
  return out;
}

function isFatal(e) {
  return e instanceof AppError && (e.code === 'NO_API_KEY' || e.code === 'AUTH' || e.code === 'BALANCE' || e.code === 'BAD_CONFIG');
}

/** 带缺失项重试与二分降级的块翻译；致命错误（鉴权/余额/未配置）向上抛出 */
async function translateChunkSafe(chunk, ctx) {
  try {
    const out = await translateChunk(chunk, ctx);
    const fixed = out.slice();
    const missing = [];
    for (let i = 0; i < chunk.length; i++) if (fixed[i] == null || fixed[i] === '') missing.push(i);
    for (const i of missing.slice(0, 8)) {
      try {
        const one = await translateChunk([chunk[i]], ctx);
        fixed[i] = one[0] != null && one[0] !== '' ? one[0] : chunk[i];
      } catch (e) {
        if (isFatal(e)) throw e;
        fixed[i] = chunk[i];
      }
    }
    return fixed.map((v, i) => (v == null || v === '') ? chunk[i] : v);
  } catch (e) {
    if (e instanceof AppError && e.code === 'BAD_OUTPUT') {
      if (chunk.length <= 1) return chunk.slice();
      if (chunk.length === 2) {
        const r = [];
        for (const t of chunk) {
          try {
            const o = await translateChunk([t], ctx);
            r.push(o[0] != null && o[0] !== '' ? o[0] : t);
          } catch (e2) {
            if (isFatal(e2)) throw e2;
            r.push(t);
          }
        }
        return r;
      }
      const mid = Math.ceil(chunk.length / 2);
      const a = await translateChunkSafe(chunk.slice(0, mid), ctx);
      const b = await translateChunkSafe(chunk.slice(mid), ctx);
      return a.concat(b);
    }
    throw e;
  }
}

/* ============================ Google 翻译（视频字幕翻译引擎） ============================ */

function subtitleEngineOf(v) {
  return (v === 'deepseek' || v === 'google-official' || v === 'google-web') ? v : 'ai';
}

function googleOfficialEndpoint() {
  return String(self.__HY_GOOGLE_OFFICIAL_BASE__ || 'https://translation.googleapis.com/language/translate/v2');
}

function googleWebBase() {
  return String(self.__HY_GOOGLE_WEB_BASE__ || 'https://translate.googleapis.com').replace(/\/+$/, '');
}

function decodeGoogleEntities(text) {
  return String(text == null ? '' : text)
    .replace(/&#x([0-9a-fA-F]+);/g, (m, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch (e) { return m; } })
    .replace(/&#(\d+);/g, (m, d) => { try { return String.fromCodePoint(parseInt(d, 10)); } catch (e) { return m; } })
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function googleStatusRetryable(status) {
  return status === 408 || status === 409 || status === 429 || status >= 500;
}

function googleError(engine, status, data, raw) {
  const apiErr = data && data.error ? data.error : null;
  let detail = '';
  if (apiErr) {
    detail = apiErr.message || apiErr.status || '';
    if (!detail && apiErr.errors && apiErr.errors[0]) detail = apiErr.errors[0].message || apiErr.errors[0].reason || '';
  } else if (raw) {
    detail = String(raw).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  detail = String(detail || '').trim().slice(0, 240);
  const reason = String((apiErr && (apiErr.status || (apiErr.errors && apiErr.errors[0] && apiErr.errors[0].reason))) || '');
  const hint = engine === 'google-web'
    ? '（Google 网页接口为实验性功能，可能被限流或要求验证；可在设置中改用 Google 官方 API 或当前 AI 模型）'
    : '（请确认已在 Google Cloud Console 启用 Cloud Translation API、结算与配额正常，且 API Key 有效且未限制网站来源）';
  if (status === 429 || reason === 'RESOURCE_EXHAUSTED') {
    return new AppError('GOOGLE_RATE_LIMIT', 'Google 翻译请求过于频繁或额度已用尽（' + (status || 429) + '）' + hint + (detail ? '：' + detail : ''), status || 429);
  }
  if (status === 401 || /API_KEY_INVALID|API key not valid|invalid api key/i.test(detail + ' ' + reason)) {
    return new AppError('GOOGLE_AUTH', 'Google 翻译鉴权失败：API Key 无效或未授权' + hint + (detail ? '：' + detail : ''), status || 401);
  }
  if (status === 403) return new AppError('GOOGLE_FORBIDDEN', 'Google 翻译请求被拒绝（403）' + hint + (detail ? '：' + detail : ''), 403);
  if (status === 400) return new AppError('GOOGLE_BAD_REQUEST', 'Google 翻译请求参数有误（400）' + (detail ? '：' + detail : ''), 400);
  if (status >= 500) return new AppError('GOOGLE_SERVER', 'Google 翻译服务暂时不可用（' + status + '），请稍后再试。', status);
  return new AppError('GOOGLE_HTTP', 'Google 翻译请求失败（' + status + '）' + (detail ? '：' + detail : ''), status);
}

async function googleFetch(url, init, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs || 45000);
  try {
    const res = await fetch(url, Object.assign({}, init, { signal: ctrl.signal }));
    const raw = await res.text();
    let data = null;
    try { data = raw ? JSON.parse(raw) : null; } catch (e) { /* ignore */ }
    return { ok: !!res.ok, status: res.status, raw, data };
  } catch (e) {
    const aborted = e && e.name === 'AbortError';
    throw new AppError('NETWORK', aborted ? 'Google 翻译请求超时，请检查网络或稍后重试。' : '网络请求失败：无法连接 Google 翻译（' + ((e && e.message) || e) + '）。', 0);
  } finally {
    clearTimeout(timer);
  }
}

async function googleOfficialChunk(texts, opts) {
  const key = String((opts.settings && opts.settings.googleApiKey) || '').trim();
  if (!key) {
    throw new AppError('GOOGLE_NO_KEY', '已选择 Google 官方翻译，但尚未填写 Google Cloud Translation API Key。请在设置 →「视频字幕翻译引擎」中填写，或改用其他字幕翻译引擎。');
  }
  const base = googleOfficialEndpoint();
  const url = base + (base.indexOf('?') >= 0 ? '&' : '?') + 'key=' + encodeURIComponent(key);
  const payload = { q: texts, target: opts.to || 'zh-CN', format: 'text' };
  if (opts.from && opts.from !== 'auto') payload.source = opts.from;
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await googleFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }, 45000);
      if (!r.ok) {
        const err = googleError('google-official', r.status, r.data, r.raw);
        if (googleStatusRetryable(r.status) && attempt < 2) {
          lastErr = err;
          await sleep(r.status === 429 ? 1500 * (attempt + 1) : 700 * (attempt + 1));
          continue;
        }
        throw err;
      }
      const list = r.data && r.data.data && Array.isArray(r.data.data.translations) ? r.data.data.translations : null;
      if (!list || list.length !== texts.length) throw new AppError('GOOGLE_BAD_OUTPUT', 'Google 翻译返回结果不完整，请重试。', 502);
      const out = list.map((it) => decodeGoogleEntities((it && it.translatedText) || '').trim());
      if (out.some((v) => !v)) throw new AppError('GOOGLE_BAD_OUTPUT', 'Google 翻译返回了空译文，请重试。', 502);
      return out;
    } catch (e) {
      const err = e instanceof AppError ? e : new AppError('NETWORK', 'Google 翻译请求失败：' + ((e && e.message) || e), 0);
      const retryable = err.code === 'NETWORK' || googleStatusRetryable(err.status);
      if (retryable && attempt < 2) {
        lastErr = err;
        await sleep(err.status === 429 ? 1500 * (attempt + 1) : 800 * (attempt + 1));
        continue;
      }
      throw err;
    }
  }
  throw lastErr || new AppError('UNKNOWN', 'Google 翻译请求失败。', 0);
}

function googleChunkEntries(uniq, maxItems, maxChars) {
  const chunks = [];
  let cur = [], curLen = 0;
  uniq.forEach((text, index) => {
    if (cur.length && (cur.length >= maxItems || curLen + text.length > maxChars)) {
      chunks.push(cur); cur = []; curLen = 0;
    }
    cur.push({ text, index });
    curLen += text.length + 10;
  });
  if (cur.length) chunks.push(cur);
  return chunks;
}

async function googleTranslateOfficial(uniq, opts) {
  const maxItems = clamp(8, 32, Number(opts.settings.batchSize) || 16);
  const chunks = googleChunkEntries(uniq, maxItems, 12000);
  const out = new Array(uniq.length);
  let next = 0;
  const worker = async () => {
    while (next < chunks.length) {
      const entries = chunks[next++];
      const vals = await googleOfficialChunk(entries.map((e) => e.text), opts);
      entries.forEach((e, i) => { out[e.index] = vals[i]; });
    }
  };
  await Promise.all(Array.from({ length: Math.min(2, chunks.length) }, worker));
  return out;
}

function googleWebBatchUrl(texts, from, to) {
  const sl = (from && from !== 'auto') ? from : 'auto';
  const parts = ['client=dict-chrome-ex', 'sl=' + encodeURIComponent(sl), 'tl=' + encodeURIComponent(to || 'zh-CN')];
  texts.forEach((t) => parts.push('q=' + encodeURIComponent(t)));
  return googleWebBase() + '/translate_a/t?' + parts.join('&');
}

function extractGoogleWebBatchText(item) {
  if (typeof item === 'string') return item;
  if (Array.isArray(item)) {
    if (typeof item[0] === 'string') return item[0];
    if (Array.isArray(item[0])) {
      return item.map((p) => (Array.isArray(p) && typeof p[0] === 'string') ? p[0] : (typeof p === 'string' ? p : '')).join('');
    }
  }
  return '';
}

async function googleWebBatchChunk(entries, opts) {
  const texts = entries.map((e) => e.text);
  const url = googleWebBatchUrl(texts, opts.from, opts.to);
  const r = await googleFetch(url, { method: 'GET' }, 30000);
  if (!r.ok) throw googleError('google-web', r.status, r.data, r.raw);
  if (!Array.isArray(r.data)) {
    throw new AppError('GOOGLE_BLOCKED', 'Google 网页翻译接口返回了非 JSON 内容（可能触发了验证码或临时限流）。请稍后重试，或在设置中改用 Google 官方 API / 当前 AI 模型。', 0);
  }
  if (r.data.length !== texts.length) throw new AppError('GOOGLE_BAD_OUTPUT', 'Google 网页翻译返回结果数量不匹配，请重试。', 502);
  const out = r.data.map((it) => decodeGoogleEntities(extractGoogleWebBatchText(it)).trim());
  if (out.some((v) => !v)) throw new AppError('GOOGLE_BAD_OUTPUT', 'Google 网页翻译返回了空译文，请重试。', 502);
  return out;
}

async function googleWebSingle(text, opts) {
  const sl = (opts.from && opts.from !== 'auto') ? opts.from : 'auto';
  const body = 'client=dict-chrome-ex&sl=' + encodeURIComponent(sl) + '&tl=' + encodeURIComponent(opts.to || 'zh-CN') + '&dt=t&q=' + encodeURIComponent(text);
  const url = googleWebBase() + '/translate_a/single';
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await googleFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' }, body }, 30000);
      if (!r.ok) {
        const err = googleError('google-web', r.status, r.data, r.raw);
        if (googleStatusRetryable(r.status) && attempt < 2) {
          lastErr = err;
          await sleep(r.status === 429 ? 1200 * (attempt + 1) : 700 * (attempt + 1));
          continue;
        }
        throw err;
      }
      const segs = Array.isArray(r.data) && Array.isArray(r.data[0]) ? r.data[0] : null;
      if (!segs) {
        throw new AppError('GOOGLE_BLOCKED', 'Google 网页翻译接口返回了非预期内容（可能触发了验证码或临时限流）。请稍后重试，或在设置中改用 Google 官方 API / 当前 AI 模型。', 0);
      }
      const out = decodeGoogleEntities(segs.map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string') ? seg[0] : '').join('')).trim();
      if (!out) throw new AppError('GOOGLE_BAD_OUTPUT', 'Google 网页翻译返回了空译文，请重试。', 502);
      return out;
    } catch (e) {
      const err = e instanceof AppError ? e : new AppError('NETWORK', 'Google 网页翻译请求失败：' + ((e && e.message) || e), 0);
      const retryable = err.code === 'NETWORK' || googleStatusRetryable(err.status);
      if (retryable && attempt < 2) {
        lastErr = err;
        await sleep(err.status === 429 ? 1200 * (attempt + 1) : 700 * (attempt + 1));
        continue;
      }
      throw err;
    }
  }
  throw lastErr || new AppError('UNKNOWN', 'Google 网页翻译请求失败。', 0);
}

async function googleWebChunk(entries, opts) {
  const texts = entries.map((e) => e.text);
  if (entries.length > 1) {
    const url = googleWebBatchUrl(texts, opts.from, opts.to);
    if (url.length <= 2500) {
      try {
        return await googleWebBatchChunk(entries, opts);
      } catch (e) {
        // 批量 GET 失败（限流/验证码/端点变化）时，降级为逐条 POST
      }
    }
  }
  const out = [];
  for (let i = 0; i < entries.length; i++) {
    out.push(await googleWebSingle(entries[i].text, opts));
    if (entries.length > 1 && i < entries.length - 1) await sleep(120);
  }
  return out;
}

async function googleTranslateWeb(uniq, opts) {
  const chunks = [];
  let cur = [], curLen = 0;
  const maxUrl = 2500, maxItems = 16;
  const baseLen = googleWebBatchUrl([], opts.from, opts.to).length;
  uniq.forEach((text, index) => {
    const qLen = ('&q=' + encodeURIComponent(text)).length;
    if (cur.length && (cur.length >= maxItems || baseLen + curLen + qLen > maxUrl)) {
      chunks.push(cur); cur = []; curLen = 0;
    }
    cur.push({ text, index });
    curLen += qLen;
  });
  if (cur.length) chunks.push(cur);
  const out = new Array(uniq.length);
  for (let ci = 0; ci < chunks.length; ci++) {
    if (ci > 0) await sleep(160);
    const entries = chunks[ci];
    const vals = await googleWebChunk(entries, opts);
    entries.forEach((e, i) => { out[e.index] = vals[i]; });
  }
  return out;
}

async function googleTranslateTexts(uniq, opts) {
  if (opts.engine === 'google-official') return googleTranslateOfficial(uniq, opts);
  return googleTranslateWeb(uniq, opts);
}

/**
 * 批量翻译：去重 → 缓存 → 分块 → 并发 3 → 回填。
 * @param {string[]} texts
 * @param {{from?:string,to?:string,scene?:string}} opts
 * @returns {Promise<string[]>}
 */
async function translateTexts(texts, opts) {
  if (!Array.isArray(texts)) throw new AppError('BAD_INPUT', 'texts 必须为数组');
  opts = opts || {};
  const s = await getSettings();
  const to = opts.to || s.targetLang || DEFAULTS.targetLang;
  const from = opts.from || 'auto';
  const scene = opts.scene || 'general';
  // 仅视频字幕（本地视频工作台 / 网页音轨识别）显式传入 engine；YouTube、网页、PDF 等保持 AI 模型
  const engine = scene === 'subtitle' ? subtitleEngineOf(opts.engine) : 'ai';
  const results = new Array(texts.length);
  const keyOf = (t) => (engine === 'ai' ? '' : engine + '|') + to + '|' + scene + '|' + t;
  const need = new Map();

  texts.forEach((raw, idx) => {
    const t = typeof raw === 'string' ? raw : String(raw == null ? '' : raw);
    if (!t.trim()) { results[idx] = t; return; }
    const hit = cacheGet(keyOf(t));
    if (hit !== undefined) { results[idx] = hit; return; }
    if (!need.has(t)) need.set(t, []);
    need.get(t).push(idx);
  });

  const uniq = Array.from(need.keys());
  if (!uniq.length) return results;

  const translated = new Map();
  if (engine === 'google-official' || engine === 'google-web') {
    const out = await googleTranslateTexts(uniq, { engine, from, to, settings: s });
    uniq.forEach((t, i) => { if (out[i] != null && out[i] !== '') translated.set(t, out[i]); });
  } else {
    // DeepSeek API 字幕引擎：复用顶部「模型 API」的 Base URL / API Key / 主模型，不另设 Key 字段；
    // 按 DeepSeek 官方 Chat Completions 语义请求（工作台/弹窗已校验顶部 Key 与提示）。
    if (engine === 'deepseek' && !String(s.apiKey || '').trim()) {
      throw new AppError('NO_API_KEY', '已选择 DeepSeek API 字幕翻译，但上方「模型 API」尚未填写 API Key；请在最上面的 API Key 输入框填写 DeepSeek Key（无需重复填写，字幕引擎直接复用），或改用其他字幕翻译引擎。');
    }
    const callSettings = engine === 'deepseek' ? Object.assign({}, s, { provider: 'deepseek' }) : s;
    const maxItems = clamp(4, 40, Number(s.batchSize) || 16);
    const maxChars = 5000;
    const chunks = [];
    let cur = [], curLen = 0;
    for (const t of uniq) {
      if (cur.length && (cur.length >= maxItems || curLen + t.length > maxChars)) {
        chunks.push(cur); cur = []; curLen = 0;
      }
      cur.push(t); curLen += t.length + 10;
    }
    if (cur.length) chunks.push(cur);

    const ctx = { from, to, scene, settings: callSettings };
    let next = 0;
    const worker = async () => {
      while (next < chunks.length) {
        const chunk = chunks[next++];
        const out = await translateChunkSafe(chunk, ctx);
        chunk.forEach((t, i) => translated.set(t, out[i] != null ? out[i] : t));
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, chunks.length) }, worker));
  }

  uniq.forEach((t) => {
    const tr = translated.get(t) != null && translated.get(t) !== '' ? translated.get(t) : t;
    cacheSet(keyOf(t), tr);
    for (const idx of need.get(t)) results[idx] = tr;
  });
  return results;
}

/* ============================ 视觉：图片 / 漫画翻译 ============================ */

function buildVisionPrompt(mode, to, from) {
  const target = langName(to);
  const src = (!from || from === 'auto') ? '自动识别' : langName(from);
  const jsonFmt = '只输出 JSON 对象，不要输出任何解释、前后缀或 Markdown 代码块标记，格式：\n{"blocks":[{"box":[x0,y0,x1,y1],"original":"原文","translation":"译文","kind":"类型"}]}\n若图片中没有可识别文字，返回 {"blocks":[]}。';
  if (mode === 'manga') {
    return [
      '你是顶级的漫画本地化与 OCR 翻译引擎，将漫画图片中的文字翻译为' + target + '（源语言：' + src + '）。',
      '请完成：',
      '1. 定位所有对话气泡、旁白框、内心独白、拟声词（SFX）、标题与画面标注中的文字；',
      '2. 逐块识别原文并翻译；译文要口语化、贴合人物语气与剧情，尽量精简以适配气泡空间，不要保留原文换行；',
      '3. box 为 [x0,y0,x1,y1]，表示该文字区域在图片内的归一化坐标（取值 0-1000，左上角为原点），紧贴气泡内文字范围，避免覆盖人物与画面；',
      '4. kind 取值：dialogue（对白）/ narration（旁白）/ sfx（拟声词）/ other。',
      '5. 拟声词可意译成简短中文拟声词或保留原样；竖排文字按正常语序翻译。',
      jsonFmt
    ].join('\n');
  }
  return [
    '你是顶级的图片本地化与 OCR 翻译引擎，将图片中的所有可读文字翻译为' + target + '（源语言：' + src + '）。',
    '请完成：',
    '1. 定位图片中所有可读文字（界面文字、海报、菜单、路牌、商品包装、截图、文档等），同一行或同一段落可合并为一块；',
    '2. 逐块识别原文并翻译；译文简洁自然，保留数字、价格、网址、单位与专有名词；涂鸦或无法辨认的装饰字可跳过；',
    '3. box 为 [x0,y0,x1,y1]，表示该文字块在图片内的归一化坐标（取值 0-1000，左上角为原点），紧密覆盖原文字区域；',
    '4. kind 取值：ui（界面）/ title（标题）/ body（正文）/ label（标签标牌）/ sfx（装饰字）/ other。',
    jsonFmt
  ].join('\n');
}

function normalizeBlock(b) {
  if (!b || typeof b !== 'object') return null;
  const box = b.box || b.bbox || b.rect || b.bounds;
  let x0, y0, x1, y1;
  if (Array.isArray(box) && box.length >= 4) {
    x0 = Number(box[0]); y0 = Number(box[1]); x1 = Number(box[2]); y1 = Number(box[3]);
  } else if (box && typeof box === 'object') {
    x0 = Number(box.x != null ? box.x : (box.left != null ? box.left : 0));
    y0 = Number(box.y != null ? box.y : (box.top != null ? box.top : 0));
    const w = Number(box.w != null ? box.w : (box.width != null ? box.width : 0));
    const h = Number(box.h != null ? box.h : (box.height != null ? box.height : 0));
    x1 = box.x1 != null ? Number(box.x1) : (box.x2 != null ? Number(box.x2) : x0 + w);
    y1 = box.y1 != null ? Number(box.y1) : (box.y2 != null ? Number(box.y2) : y0 + h);
  } else return null;
  if (![x0, y0, x1, y1].every(Number.isFinite)) return null;
  // 兼容 0-1 归一化
  if (Math.max(Math.abs(x0), Math.abs(y0), Math.abs(x1), Math.abs(y1)) <= 1.001) {
    x0 *= 1000; y0 *= 1000; x1 *= 1000; y1 *= 1000;
  }
  let lx = clamp(0, 1000, Math.min(x0, x1)), rx = clamp(0, 1000, Math.max(x0, x1));
  let ty = clamp(0, 1000, Math.min(y0, y1)), by = clamp(0, 1000, Math.max(y0, y1));
  if (rx - lx < 8) rx = Math.min(1000, lx + 8);
  if (by - ty < 8) by = Math.min(1000, ty + 8);
  const original = String(b.original != null ? b.original : (b.text != null ? b.text : (b.source != null ? b.source : (b.src != null ? b.src : '')))).trim();
  const translation = String(b.translation != null ? b.translation : (b.translated != null ? b.translated : (b.target != null ? b.target : (b.t != null ? b.t : '')))).trim();
  if (!original && !translation) return null;
  return {
    box: [Math.round(lx), Math.round(ty), Math.round(rx), Math.round(by)],
    original,
    translation: translation || original,
    kind: String(b.kind || b.type || 'other')
  };
}

function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  const CH = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CH) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  }
  return btoa(binary);
}

function base64ToBytes(b64) {
  const binary = atob(String(b64 || ''));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

const MAX_IMAGE_BYTES = 12 * 1024 * 1024;

function guessMime(url, contentType) {
  const ct = String(contentType || '').split(';')[0].trim().toLowerCase();
  if (/^image\//.test(ct)) return ct;
  const m = String(url || '').split(/[?#]/)[0].match(/\.(png|jpe?g|webp|gif|bmp|avif)$/i);
  if (!m) return 'image/jpeg';
  const ext = m[1].toLowerCase();
  return ext === 'jpg' ? 'image/jpeg' : 'image/' + ext;
}

async function urlToDataUrl(url) {
  url = String(url || '').trim();
  if (!url) throw new AppError('BAD_INPUT', '缺少图片地址');
  if (/^data:image\//i.test(url)) return url;
  if (!/^https?:\/\//i.test(url)) throw new AppError('BAD_INPUT', '仅支持 http(s) 或 data 图片地址');
  let res;
  try {
    res = await fetch(url, { credentials: 'omit' });
  } catch (e) {
    throw new AppError('NETWORK', '图片下载失败：' + ((e && e.message) || e), 0);
  }
  if (!res.ok) throw new AppError('BAD_REQUEST', '图片下载失败（HTTP ' + res.status + '），请尝试在图片工作台中上传本地图片。', res.status);
  const buf = await res.arrayBuffer();
  if (!buf.byteLength) throw new AppError('BAD_REQUEST', '图片内容为空');
  if (buf.byteLength > MAX_IMAGE_BYTES) {
    throw new AppError('TOO_LARGE', '图片超过 12MB，请压缩后重试（可在图片工作台粘贴或上传，会自动缩放）。');
  }
  return 'data:' + guessMime(url, res.headers.get('content-type')) + ';base64,' + arrayBufferToBase64(buf);
}

async function handleVision(msg) {
  const s = await getSettings();
  const to = msg.to || s.targetLang || DEFAULTS.targetLang;
  const from = msg.from || 'auto';
  const mode = msg.mode === 'manga' ? 'manga' : 'image';
  let dataUrl = msg.image;
  if (!dataUrl) dataUrl = await urlToDataUrl(msg.imageUrl);
  const prompt = buildVisionPrompt(mode, to, from);
  const content = await callLLM({
    model: (s.visionModel && s.visionModel.trim()) || s.model,
    messages: [
      { role: 'system', content: '你只输出合法 JSON，不输出解释、前后缀或 Markdown 代码块。' },
      { role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: dataUrl } }] }
    ],
    maxTokens: 4096,
    temperature: 0.1,
    timeoutMs: 180000
  });
  const data = extractJSON(content);
  if (!data) throw new AppError('BAD_OUTPUT', '模型未返回可解析的识别结果，请重试。', 502);
  const raw = Array.isArray(data) ? data : (data.blocks || data.items || data.results || data.regions || []);
  const blocks = raw.map(normalizeBlock).filter(Boolean);
  return { ok: true, blocks, mode, to, rawCount: raw.length };
}

/* ============================ 语音识别（DeepSeek ASR） ============================ */

const MAX_AUDIO_BYTES = 8 * 1024 * 1024;

function mapAsrError(status, detail) {
  const d = detail ? '：' + String(detail).replace(/\s+/g, ' ').slice(0, 180) : '';
  switch (status) {
    case 400: return new AppError('BAD_REQUEST', '音频格式不受支持（400）' + d, 400);
    case 401: return new AppError('AUTH', 'API Key 无效或已失效（401），请在设置中检查' + d, 401);
    case 402: return new AppError('BALANCE', '账户余额不足（402），请充值后重试。', 402);
    case 403: return new AppError('FORBIDDEN', '无权使用语音识别接口（403）' + d, 403);
    case 404: return new AppError('NOT_FOUND', '当前 API 地址不支持语音识别接口（404），请使用 DeepSeek 官方地址 https://api.deepseek.com' + d, 404);
    case 408: return new AppError('TIMEOUT', '音频上传超时（408），请检查网络后重试。', 408);
    case 413: return new AppError('TOO_LARGE', '音频文件过大（413），请缩短音频后重试。', 413);
    case 429: return new AppError('RATE_LIMIT', '语音识别请求过于频繁（429），请稍后重试。', 429);
    case 500: case 502: case 503: case 504:
      return new AppError('SERVER', '语音识别服务暂时不可用（' + status + '），已自动重试仍失败，请稍后再试。', status);
    default: return new AppError('HTTP', '语音识别请求失败（' + status + '）' + d, status);
  }
}

const BUILTIN_ASR_TIMEOUT_MS = 180000;
let asrOffscreenCreating = null;

/** 向运行时（离屏文档）发送消息并带超时；清掉计时器，避免 Node 单测遗留句柄。 */
function sendRuntimeMessageTimed(payload, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new AppError('BUILTIN_ASR_ERROR', '内置语音识别响应超时，请稍后重试；若模型仍在加载，请稍候再试。', 0));
    }, timeoutMs);
    Promise.resolve()
      .then(() => chrome.runtime.sendMessage(payload))
      .then((res) => { clearTimeout(timer); resolve(res); }, (err) => { clearTimeout(timer); reject(err); });
  });
}

/** 确保内置 ASR 离屏文档已创建，并等待其消息监听就绪（离屏页需先加载 transformers.js 模块）。 */
async function ensureAsrOffscreen() {
  if (!chrome.offscreen || typeof chrome.offscreen.createDocument !== 'function') {
    throw new AppError('BUILTIN_ASR_ERROR', '当前浏览器不支持离屏文档（offscreen），无法运行内置语音识别；请使用 Chrome / Edge 116 或更新版本。', 0);
  }
  let hasDoc = false;
  try {
    if (typeof chrome.offscreen.hasDocument === 'function') hasDoc = await chrome.offscreen.hasDocument();
  } catch (e) { hasDoc = false; }
  if (!hasDoc) {
    if (!asrOffscreenCreating) {
      asrOffscreenCreating = chrome.offscreen.createDocument({
        url: 'src/asr/offscreen.html',
        reasons: ['WORKERS'],
        justification: '在本地运行内置 Whisper 语音识别模型（离线推理，不上传音频）'
      }).catch((err) => {
        if (!/already exists|single offscreen/i.test(String((err && err.message) || err))) throw err;
      }).finally(() => { asrOffscreenCreating = null; });
    }
    try {
      await asrOffscreenCreating;
    } catch (e) {
      throw new AppError('BUILTIN_ASR_ERROR', '无法启动内置语音识别后台：' + ((e && e.message) || e), 0);
    }
  }
  const deadline = Date.now() + 20000;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      const pong = await sendRuntimeMessageTimed({ type: 'HY_OFFSCREEN_PING' }, 2500);
      if (pong && pong.ok) return;
    } catch (e) { lastErr = e; }
    await sleep(150);
  }
  throw new AppError('BUILTIN_ASR_ERROR', '内置语音识别引擎初始化超时或不可用：请确认浏览器支持 WebAssembly 并重新加载扩展后再试。' + (lastErr ? '（' + ((lastErr && lastErr.message) || lastErr) + '）' : ''), 0);
}

/** 通过离屏文档运行内置 Whisper（本地模型，不联网、不使用 API Key）。 */
async function handleBuiltinAsr(msg, s) {
  let bytes;
  try { bytes = base64ToBytes(msg.audio); } catch (e) { throw new AppError('BAD_INPUT', '音频数据编码无效'); }
  if (!bytes.byteLength) throw new AppError('BAD_INPUT', '音频内容为空');
  if (bytes.byteLength > MAX_AUDIO_BYTES) throw new AppError('TOO_LARGE', '音频分段过大（超过 8MB），请缩短音频后重试。', 413);
  if (bytes.byteLength < 12 || String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) !== 'RIFF') {
    throw new AppError('BAD_INPUT', '内置语音识别仅支持 PCM WAV 音频分段。');
  }
  const sourceLang = normalizeAsrLang(msg.sourceLang != null ? msg.sourceLang : s.asrLang);
  await ensureAsrOffscreen();
  let res;
  try {
    res = await sendRuntimeMessageTimed({
      type: 'HY_OFFSCREEN_ASR',
      audio: msg.audio,
      sourceLang,
      session: msg.session ? String(msg.session) : ''
    }, BUILTIN_ASR_TIMEOUT_MS);
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError('BUILTIN_ASR_ERROR', '内置语音识别后台不可用：' + ((e && e.message) || e) + '。请重新加载扩展后重试。', 0);
  }
  if (!res) throw new AppError('BUILTIN_ASR_ERROR', '内置语音识别后台无响应，请重试。', 0);
  if (!res.ok) {
    const code = res.code || 'BUILTIN_ASR_ERROR';
    throw new AppError(code, res.error || '内置语音识别失败，请重试。', code === 'BAD_INPUT' ? 400 : 0);
  }
  return {
    ok: true,
    engine: 'builtin',
    model: res.model || 'whisper-base',
    device: res.device || 'wasm',
    text: String(res.text == null ? '' : res.text).replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim(),
    language: res.language || '',
    detected: !!res.detected,
    durationMs: 0,
    ms: Number(res.ms) || 0,
    loadMs: Number(res.loadMs) || 0,
    audioSeconds: Number(res.audioSeconds) || 0
  };
}

/**
 * 语音识别入口：按 asrEngine 分派到内置 Whisper 离屏引擎或 DeepSeek /v1/tools/asr。
 * 接入 API 时由这里负责鉴权、重试与错误映射；后端只接收 WAV 分段。
 */
async function handleAsr(msg) {
  const s = await getSettings();
  const asrEngine = normalizeAsrEngine(msg && msg.engine != null ? msg.engine : s.asrEngine);
  if (asrEngine === 'builtin') return handleBuiltinAsr(msg, s);
  if (String(s.provider || 'deepseek') === 'workbuddy') {
    throw new AppError('NOT_FOUND', '当前使用 WorkBuddy 本机桥接，API 语音识别接口（/v1/tools/asr）不受支持；请在设置 →「语音识别引擎」中改用内置 Whisper（本地），或切换到 DeepSeek 官方 API 后再使用视频音轨识别。', 404);
  }
  if (!s.apiKey || !String(s.apiKey).trim()) {
    throw new AppError('NO_API_KEY', '尚未配置 API Key：API 语音识别需要 Key；请打开插件设置填写对应 API Key，或在「语音识别引擎」中改用内置 Whisper（本地，无需 Key）。');
  }
  if (!s.apiBase || !String(s.apiBase).trim()) throw new AppError('BAD_CONFIG', '尚未配置 API 地址（Base URL）。');
  let bytes;
  try { bytes = base64ToBytes(msg.audio); } catch (e) { throw new AppError('BAD_INPUT', '音频数据编码无效'); }
  if (!bytes.byteLength) throw new AppError('BAD_INPUT', '音频内容为空');
  if (bytes.byteLength > MAX_AUDIO_BYTES) throw new AppError('TOO_LARGE', '音频分段过大（超过 8MB），请缩短音频后重试。', 413);

  const url = normalizeAsrEndpoint(s.apiBase);
  const key = String(s.apiKey).trim();
  const requestProviderId = providerIdOfSettings(s);
  const retryable = new Set([408, 429, 500, 502, 503, 504]);
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 120000);
    try {
      const form = new FormData();
      form.append('file', new Blob([bytes], { type: 'audio/wav' }), 'audio.wav');
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + key, 'X-Jingyi-Provider-Id': requestProviderId },
        body: form,
        signal: ctrl.signal
      });
      clearTimeout(timer);
      const raw = await res.text();
      let data = null;
      try { data = raw ? JSON.parse(raw) : null; } catch (e) { /* ignore */ }
      if (!res.ok) {
        const detail = (data && data.error && (data.error.message || data.error)) || (data && data.message) || raw;
        const err = mapAsrError(res.status, typeof detail === 'string' ? detail : JSON.stringify(detail));
        if (retryable.has(res.status) && attempt < 2) {
          lastErr = err;
          await sleep(res.status === 429 ? 1200 * (attempt + 1) : 700 * (attempt + 1));
          continue;
        }
        throw err;
      }
      if (!data || typeof data.text !== 'string') throw new AppError('BAD_OUTPUT', '语音识别返回格式异常（缺少 text）', 502);
      return {
        ok: true,
        text: data.text.replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim(),
        durationMs: Number(data.duration_ms) || 0,
        endpoint: url
      };
    } catch (e) {
      clearTimeout(timer);
      if (e instanceof AppError) throw e;
      const aborted = e && e.name === 'AbortError';
      lastErr = new AppError('NETWORK', aborted
        ? '语音识别超时，请检查网络后重试。'
        : '语音识别网络请求失败：' + ((e && e.message) || e) + '。', 0);
      if (attempt < 2) { await sleep(800 * (attempt + 1)); continue; }
      throw lastErr;
    }
  }
  throw lastErr || new AppError('UNKNOWN', '语音识别请求失败，请重试。', 0);
}

/**
 * 读取 OpenAI 兼容的 /models 列表，供设置页的「读取模型列表」使用。
 * 允许未填写 API Key（WorkBuddy 本机桥接通常无需 Key）。
 */
async function handleModels(msg) {
  const s = await getSettings();
  const base = String((msg && msg.apiBase != null ? msg.apiBase : s.apiBase) || '').trim();
  if (!base) throw new AppError('BAD_CONFIG', '尚未配置 API 地址（Base URL）。');
  const key = String((msg && msg.apiKey != null ? msg.apiKey : s.apiKey) || '').trim();
  const url = normalizeModelsEndpoint(base);
  const providerId = String((msg && msg.providerId) || providerIdOfSettings(s) || 'deepseek');
  const headers = { 'X-Jingyi-Provider-Id': providerId };
  if (key) headers.Authorization = 'Bearer ' + key;
  let res;
  try {
    res = await fetch(url, { headers });
  } catch (e) {
    throw new AppError('NETWORK', '读取模型列表失败：无法连接 API（' + ((e && e.message) || e) + '）。', 0);
  }
  const raw = await res.text();
  let data = null;
  try { data = raw ? JSON.parse(raw) : null; } catch (e) { /* ignore */ }
  if (!res.ok) {
    const detail = (data && data.error && (data.error.message || data.error)) || (data && data.message) || raw;
    const d = typeof detail === 'string' ? detail : JSON.stringify(detail);
    if (res.status === 404) {
      throw new AppError('NOT_FOUND', '当前 API 地址不支持模型列表接口（404）；请检查 Base URL，或手动填写模型名称。' + (d ? '：' + String(d).slice(0, 180) : ''), 404);
    }
    throw mapHttpError(res.status, d);
  }
  let arr = [];
  if (data && Array.isArray(data.data)) arr = data.data;
  else if (data && Array.isArray(data.models)) arr = data.models;
  else if (Array.isArray(data)) arr = data;
  const ids = [];
  for (const item of arr) {
    const id = typeof item === 'string' ? item : (item && (item.id || item.name));
    if (id && !ids.includes(String(id))) ids.push(String(id));
  }
  return { ok: true, models: ids.slice(0, 200), endpoint: url };
}

/* ============================ 下载 ============================ */

function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(String(str));
  const CH = 0x8000;
  let bin = '';
  for (let i = 0; i < bytes.length; i += CH) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  return btoa(bin);
}

function sanitizeFilename(name) {
  let n = String(name || 'download.txt').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').trim();
  if (n.length > 120) {
    const dot = n.lastIndexOf('.');
    const ext = dot > 0 ? n.slice(dot) : '';
    n = n.slice(0, 120 - ext.length) + ext;
  }
  return n || 'download.txt';
}

async function handleDownload(msg) {
  const text = String(msg.text == null ? '' : msg.text);
  if (!text) throw new AppError('BAD_INPUT', '下载内容为空');
  const mime = msg.mime || 'application/octet-stream';
  const url = 'data:' + mime + ';charset=utf-8;base64,' + utf8ToBase64(text);
  const id = await chrome.downloads.download({
    url,
    filename: sanitizeFilename(msg.filename),
    conflictAction: 'uniquify',
    saveAs: false
  });
  return { ok: true, id };
}

/* ============================ YouTube 字幕 ============================ */

/** 在页面主世界执行：读取播放器字幕轨道（函数体必须自包含） */
function pageGetYTInfo() {
  try {
    const player = document.getElementById('movie_player');
    const p = window.ytInitialPlayerResponse || (player && typeof player.getPlayerResponse === 'function' && player.getPlayerResponse());
    if (!p) return { error: '未获取到播放器信息，请等视频加载完成后重试或刷新页面。' };
    const tracks = (((p.captions || {}).playerCaptionsTracklistRenderer || {}).captionTracks) || [];
    const vd = p.videoDetails || {};
    return {
      title: vd.title || document.title.replace(/\s*-\s*YouTube$/, ''),
      videoId: vd.videoId || '',
      tracks: tracks.map((t) => ({
        name: (t.name && (t.name.simpleText || (t.name.runs && t.name.runs[0] && t.name.runs[0].text))) || t.languageCode || '',
        lang: t.languageCode || '',
        kind: t.kind || '',
        baseUrl: t.baseUrl || ''
      })).filter((t) => t.baseUrl)
    };
  } catch (e) {
    return { error: String((e && e.message) || e) };
  }
}

function decodeXml(s) {
  return String(s || '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) => String.fromCharCode(parseInt(n, 16)));
}

function parseTimedText(text) {
  const cues = [];
  let parsed = null;
  try { parsed = JSON.parse(text); } catch (e) { /* xml fallback */ }
  if (parsed && Array.isArray(parsed.events)) {
    for (const ev of parsed.events) {
      if (!ev || !Array.isArray(ev.segs)) continue;
      const s = ev.segs.map((x) => x.utf8 || '').join('').replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim();
      if (!s) continue;
      cues.push({ start: Number(ev.tStartMs) || 0, dur: Number(ev.dDurationMs) || 0, text: s });
    }
  } else {
    const re = /<text[^>]*start="([\d.]+)"[^>]*dur="([\d.]+)"[^>]*>([\s\S]*?)<\/text>/g;
    let m;
    while ((m = re.exec(text))) {
      const s = decodeXml(m[3]).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      if (s) cues.push({ start: Math.round(parseFloat(m[1]) * 1000), dur: Math.round(parseFloat(m[2]) * 1000), text: s });
    }
  }
  cues.sort((a, b) => a.start - b.start);
  for (let i = 0; i < cues.length; i++) {
    if (!cues[i].dur) cues[i].dur = cues[i + 1] ? cues[i + 1].start - cues[i].start : 4000;
    cues[i].dur = clamp(300, 20000, cues[i].dur);
  }
  // 合并连续重复行（滚动式自动字幕常见）
  const out = [];
  for (const c of cues) {
    const prev = out[out.length - 1];
    if (prev && prev.text === c.text && c.start <= prev.start + prev.dur + 300) {
      prev.dur = Math.max(prev.dur, c.start + c.dur - prev.start);
      continue;
    }
    out.push(c);
  }
  return out.slice(0, 8000);
}

async function handleYtFetch(msg) {
  const rawUrl = msg.baseUrl;
  if (!rawUrl) throw new AppError('BAD_INPUT', '缺少字幕地址');
  let u;
  try { u = new URL(rawUrl); } catch (e) { throw new AppError('BAD_INPUT', '字幕地址无效'); }
  if (u.protocol !== 'https:' || !/(^|\.)(youtube\.com|youtube-nocookie\.com|google\.com)$/i.test(u.hostname)) {
    throw new AppError('BAD_INPUT', '字幕地址域名不受信任：' + u.hostname);
  }
  u.searchParams.set('fmt', 'json3');
  let res;
  try {
    res = await fetch(u.toString(), { credentials: 'include' });
  } catch (e) {
    throw new AppError('NETWORK', '字幕下载失败：' + ((e && e.message) || e), 0);
  }
  if (!res.ok) throw new AppError('SERVER', '字幕下载失败（HTTP ' + res.status + '），该视频可能未开放此字幕。', res.status);
  const text = await res.text();
  const cues = parseTimedText(text);
  if (!cues.length) throw new AppError('BAD_OUTPUT', '该字幕轨道为空，请换一个字幕轨道。');
  return { ok: true, cues };
}

/* ============================ 消息路由 ============================ */

async function handleMessage(msg, sender) {
  switch (msg.type) {
    case 'HY_TRANSLATE': {
      const engine = msg.scene === 'subtitle' ? subtitleEngineOf(msg.engine) : 'ai';
      const results = await translateTexts(msg.texts, { from: msg.from, to: msg.to, scene: msg.scene, engine });
      return { ok: true, results, engine };
    }
    case 'HY_VISION':
      return handleVision(msg);
    case 'HY_ASR':
      return handleAsr(msg);
    case 'HY_MODELS':
      return handleModels(msg);
    case 'HY_DOWNLOAD':
      return handleDownload(msg);
    case 'HY_OPEN': {
      const tab = await openTab(msg.page, msg.url);
      return { ok: true, tabId: tab && tab.id };
    }
    case 'HY_TEST': {
      const s = await getSettings();
      const t0 = Date.now();
      const reply = await callLLM({
        messages: [
          { role: 'system', content: '你是鲸译的连接测试助手，请严格按用户要求简短回复。' },
          { role: 'user', content: '请只回复两个字：正常' }
        ],
        model: s.model,
        maxTokens: 512,
        temperature: 0,
        timeoutMs: 60000
      });
      return { ok: true, reply: reply.trim().slice(0, 40), ms: Date.now() - t0, model: s.model, endpoint: normalizeEndpoint(s.apiBase) };
    }
    case 'HY_YT_TRACKS': {
      const tabId = msg.tabId != null ? msg.tabId : (sender.tab && sender.tab.id);
      if (tabId == null) throw new AppError('BAD_INPUT', '未找到 YouTube 标签页');
      let results;
      try {
        results = await chrome.scripting.executeScript({
          target: { tabId, frameIds: [0] },
          world: 'MAIN',
          func: pageGetYTInfo
        });
      } catch (e) {
        throw new AppError('BAD_REQUEST', '无法读取播放器信息（请确认当前为 YouTube 视频页并刷新后重试）：' + ((e && e.message) || e), 0);
      }
      const info = (results && results[0] && results[0].result) || {};
      if (info.error) throw new AppError('BAD_OUTPUT', info.error);
      return { ok: true, title: info.title || '', videoId: info.videoId || '', tracks: info.tracks || [] };
    }
    case 'HY_IMAGE_FETCH': {
      const dataUrl = await urlToDataUrl(msg.url);
      return { ok: true, dataUrl };
    }
    case 'HY_YT_FETCH':
      return handleYtFetch(msg);
    default:
      throw new AppError('BAD_INPUT', '未知消息类型：' + msg.type);
  }
}

const HANDLED = new Set(['HY_TRANSLATE', 'HY_VISION', 'HY_ASR', 'HY_MODELS', 'HY_DOWNLOAD', 'HY_OPEN', 'HY_TEST', 'HY_YT_TRACKS', 'HY_YT_FETCH', 'HY_IMAGE_FETCH']);

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string' || !HANDLED.has(msg.type)) return;
  handleMessage(msg, sender)
    .then((res) => sendResponse(res))
    .catch((err) => {
      if (!(err instanceof AppError)) console.error('[HY] unexpected error', err);
      sendResponse({ ok: false, error: userMessage(err), code: (err && err.code) || 'ERROR', status: (err && err.status) || 0 });
    });
  return true;
});
