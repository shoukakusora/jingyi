// 鲸译 · Service Worker 逻辑自测（Node vm + 模拟 chrome / fetch，不访问真实网络）
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const store = {};

function resp(body, status, contentType) {
  status = status || 200;
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  const buf = Buffer.from(text, 'utf8');
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: 'Mock',
    async text() { return text; },
    async arrayBuffer() { return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength); },
    headers: { get(k) { return String(k).toLowerCase() === 'content-type' ? (contentType || 'application/json') : null; } }
  };
}

let fetchImpl = async () => { throw new Error('fetch mock not set'); };
const fetchCalls = [];
function setFetch(fn) {
  fetchCalls.length = 0;
  fetchImpl = async (url, init) => {
    let parsed = null;
    if (init && init.body) {
      if (typeof init.body === 'string') {
        try { parsed = JSON.parse(init.body); } catch (e) { parsed = init.body; }
      } else {
        parsed = init.body;
      }
    }
    fetchCalls.push({ url, init, body: parsed });
    return fn(url, init);
  };
}

const ev = () => ({ listeners: [], addListener(f) { this.listeners.push(f); } });
let offscreenCreateCalls = 0;
let offscreenHasDoc = false;
let offscreenCreateError = null;
let offscreenCreateOptions = null;
const offscreenMessages = [];
let offscreenReply = async () => ({ ok: true, model: 'whisper-base', device: 'wasm', text: ' Builtin   hello ', language: 'en', detected: false, ms: 12, loadMs: 34, audioSeconds: 4.4 });
const chrome = {
  storage: {
    local: {
      async get(k) { if (typeof k === 'string') return { [k]: store[k] }; return Object.assign({}, store); },
      async set(o) { Object.assign(store, o); }
    }
  },
  runtime: {
    onInstalled: ev(), onStartup: ev(), onMessage: ev(), lastError: null,
    getURL: (p) => 'chrome-extension://test/' + p,
    openOptionsPage: async () => {},
    async sendMessage(m) {
      if (m && m.type === 'HY_OFFSCREEN_PING') return { ok: true, ready: true };
      offscreenMessages.push(m);
      if (m && m.type === 'HY_OFFSCREEN_ASR') return await offscreenReply(m);
      return undefined;
    }
  },
  offscreen: {
    async hasDocument() { return offscreenHasDoc; },
    async createDocument(o) {
      offscreenCreateCalls++;
      offscreenCreateOptions = o;
      if (offscreenCreateError) throw offscreenCreateError;
      offscreenHasDoc = true;
    }
  },
  contextMenus: { onClicked: ev(), removeAll(cb) { if (cb) cb(); }, create(o, cb) { if (cb) cb(); } },
  commands: { onCommand: ev() },
  downloads: { calls: [], async download(o) { this.calls.push(o); return 42; } },
  scripting: {
    async executeScript(o) {
      try { return [{ result: o.func() }]; } catch (e) { return [{ result: { error: String(e) } }]; }
    }
  },
  tabs: { created: [], async query() { return [{ id: 1 }]; }, async create(o) { this.created.push(o); return { id: 2, url: o.url }; }, async sendMessage() { return {}; } }
};

const sandbox = {
  console, URL, AbortController, setTimeout, clearTimeout, TextEncoder, TextDecoder, btoa, atob, FormData, Blob,
  chrome,
  fetch: (url, init) => fetchImpl(url, init),
  document: { getElementById: () => null, title: 'Mock Video - YouTube' },
  ytInitialPlayerResponse: {
    videoDetails: { title: 'Mock Video', videoId: 'vid123' },
    captions: { playerCaptionsTracklistRenderer: { captionTracks: [
      { name: { simpleText: 'English' }, languageCode: 'en', kind: '', baseUrl: 'https://www.youtube.com/api/timedtext?v=vid123&lang=en' },
      { name: { runs: [{ text: 'English (auto-generated)' }] }, languageCode: 'en', kind: 'asr', baseUrl: 'https://www.youtube.com/api/timedtext?v=vid123&lang=en&kind=asr' }
    ] } }
  }
};
sandbox.self = sandbox;
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
sandbox.importScripts = function (p) {
  const fp = path.resolve(root, 'src/background', p);
  vm.runInContext(fs.readFileSync(fp, 'utf8'), sandbox, { filename: fp });
};
vm.runInContext(fs.readFileSync(path.join(root, 'src/background/service-worker.js'), 'utf8'), sandbox, { filename: 'service-worker.js' });
vm.runInContext(fs.readFileSync(path.join(root, 'src/asr/wav-decode.js'), 'utf8'), sandbox, { filename: 'wav-decode.js' });

async function onInstalled() {
  for (const fn of chrome.runtime.onInstalled.listeners) await fn({ reason: 'update' });
}
function send(msg, sender) {
  return new Promise((resolve) => {
    let done = false;
    const ret = chrome.runtime.onMessage.listeners[0](msg, sender || { tab: { id: 1 } }, (r) => { done = true; resolve(r); });
    if (!ret && !done) resolve(undefined);
  });
}

/* ---------- 断言 ---------- */
let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? ' → ' + JSON.stringify(extra) : '')); }
}
function eq(a, b, name) { ok(a === b, name, a === b ? undefined : { got: a, want: b }); }

function makeWavBase64() {
  const dataBytes = 3200; // 0.1 秒 16k 单声道 16-bit
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + dataBytes, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(16000, 24); buf.writeUInt32LE(32000, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < dataBytes; i += 2) buf.writeInt16LE(Math.round(Math.sin(i / 20) * 8000), 44 + i);
  return buf.toString('base64');
}
const WAV_B64 = makeWavBase64();

(async () => {
  await onInstalled();
  ok(!!store.settings, 'onInstalled 写入默认 settings');
  eq(store.settings.model, 'deepseek-flash', '默认模型为 deepseek-flash');
  eq(store.settings.apiBase, 'https://api.deepseek.com', '默认 Base URL');
  eq(store.settings.provider, 'deepseek', '默认 API 接入为 DeepSeek 官方');
  eq(store.settings.asrEngine, 'api', '默认 ASR 引擎为接入 API');
  eq(store.settings.asrLang, 'auto', '默认内置 ASR 源语言为自动检测');

  console.log('\n[1] HY_TEST：请求格式');
  store.settings.apiKey = 'sk-test';
  setFetch(async () => resp({ choices: [{ message: { content: '正常' } }] }));
  let r = await send({ type: 'HY_TEST' });
  ok(r.ok && r.reply === '正常', '测试连接返回回复', r);
  eq(fetchCalls[0].url, 'https://api.deepseek.com/v1/chat/completions', '端点自动补全 /v1/chat/completions');
  eq(fetchCalls[0].init.headers.Authorization, 'Bearer sk-test', 'Authorization 头正确');
  eq(fetchCalls[0].body.model, 'deepseek-flash', '请求体 model = deepseek-flash');
  eq(JSON.stringify(fetchCalls[0].body.thinking), '{"type":"disabled"}', '默认关闭思考模式 thinking.type=disabled');
  eq(fetchCalls[0].body.max_tokens, 512, '非思考模式测试连接携带 max_tokens=512');
  ok(!('response_format' in fetchCalls[0].body), '未发送 response_format（降低网关兼容风险）');

  console.log('\n[1b] 深度思考：思维链不应挤占回复 / 译文预算');
  store.settings.thinking = true;
  setFetch(async (url, init) => {
    const b = JSON.parse(init.body);
    if (b.thinking && b.thinking.type === 'enabled' && b.max_tokens != null) {
      return resp({ choices: [{ finish_reason: 'length', message: { role: 'assistant', content: null, reasoning_content: '思考中，尚未给出最终回复……' } }] });
    }
    return resp({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '正常', reasoning_content: '思考完成' } }] });
  });
  r = await send({ type: 'HY_TEST' });
  ok(r.ok && r.reply === '正常', '深度思考下测试连接成功', r);
  let tb = fetchCalls[0].body;
  eq(JSON.stringify(tb.thinking), '{"type":"enabled"}', '深度思考请求 thinking.type=enabled');
  ok(!('max_tokens' in tb), '深度思考请求不发送会截断思维链的 max_tokens');
  ok(!('temperature' in tb), '深度思考请求不发送 temperature');

  setFetch(async (url, init) => {
    const b = JSON.parse(init.body);
    const items = JSON.parse(b.messages[1].content).items;
    return resp({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify({ items: items.map((it) => ({ i: it.i, t: '深思译:' + it.t })) }), reasoning_content: '先分析再翻译' } }] });
  });
  r = await send({ type: 'HY_TRANSLATE', texts: ['Deep thinking source'], scene: 'thinking-mode', to: 'zh-CN' });
  tb = fetchCalls[0].body;
  ok(r.ok && r.results[0] === '深思译:Deep thinking source', '深度思考下翻译成功', r);
  ok(!('max_tokens' in tb) && !('temperature' in tb), '深度思考翻译请求省略 max_tokens 与 temperature', { max_tokens: tb.max_tokens, temperature: tb.temperature });

  setFetch(async () => resp({ choices: [{ finish_reason: 'length', message: { role: 'assistant', content: null, reasoning_content: '只输出了思维链' } }] }));
  r = await send({ type: 'HY_TEST' });
  ok(!r.ok && /思考/.test(r.error), '仅返回思维链时给出可读错误', r);
  store.settings.thinking = false;

  console.log('\n[1c] HY_ASR：语音识别请求、错误与重试');
  setFetch(async (url, init) => {
    const form = init.body;
    ok(form instanceof FormData, 'ASR 请求使用 multipart/form-data');
    ok(form && typeof form.get === 'function' && form.get('file') && form.get('file').name === 'audio.wav', 'file 字段为 audio.wav');
    ok(form && form.get('file') && form.get('file').size === Buffer.from(WAV_B64, 'base64').length, 'file 字节数与发送内容一致');
    eq(init.method, 'POST', 'ASR 请求方法为 POST');
    eq(init.headers.Authorization, 'Bearer sk-test', 'ASR 请求携带 Authorization');
    ok(!init.headers['Content-Type'], 'ASR 不手动设置 Content-Type（保留 multipart boundary）');
    return resp({ request_id: 'asr-1', text: '  Hello\n  world  ', duration_ms: 8000 });
  });
  r = await send({ type: 'HY_ASR', audio: WAV_B64 });
  ok(r.ok && r.text === 'Hello world' && r.durationMs === 8000, 'ASR 返回文本并规范化空白与时长', r);
  eq(fetchCalls[0].url, 'https://api.deepseek.com/v1/tools/asr', 'ASR 默认端点 /v1/tools/asr');
  eq(r.endpoint, 'https://api.deepseek.com/v1/tools/asr', 'ASR 响应回传实际端点');

  setFetch(async (url, init) => {
    return resp({ request_id: 'asr-2', text: '已转写', duration_ms: 1234 });
  });
  store.settings.apiBase = 'https://gateway.example.com/v1/chat/completions';
  r = await send({ type: 'HY_ASR', audio: WAV_B64 });
  eq(fetchCalls[0].url, 'https://gateway.example.com/v1/tools/asr', '完整 chat completions 地址可推导 ASR 端点');
  store.settings.apiBase = 'https://api.deepseek.com/v1/tools/asr';
  r = await send({ type: 'HY_ASR', audio: WAV_B64 });
  eq(fetchCalls[fetchCalls.length - 1].url, 'https://api.deepseek.com/v1/tools/asr', '已填完整 ASR 端点保持原样');
  store.settings.apiBase = 'https://api.deepseek.com';

  let asr401 = 0;
  setFetch(async () => { asr401++; return resp({ error: { message: 'Invalid API key' } }, 401); });
  r = await send({ type: 'HY_ASR', audio: WAV_B64 });
  ok(!r.ok && r.code === 'AUTH' && /401/.test(r.error), 'ASR 401 映射为 AUTH', r);
  eq(asr401, 1, 'ASR 401 不重试');

  let asr429 = 0;
  setFetch(async () => { asr429++; if (asr429 === 1) return resp({ error: { message: 'too many requests' } }, 429); return resp({ request_id: 'asr-3', text: '重试成功', duration_ms: 900 }); });
  r = await send({ type: 'HY_ASR', audio: WAV_B64 });
  ok(r.ok && asr429 === 2 && r.text === '重试成功', 'ASR 429 自动重试后成功', { r, asr429 });

  setFetch(async () => resp({ request_id: 'asr-4', text: '' , duration_ms: 0 }));
  r = await send({ type: 'HY_ASR', audio: WAV_B64 });
  ok(r.ok && r.text === '', 'ASR 空文本（静音）正常返回', r);

  setFetch(async () => resp({ request_id: 'asr-5', duration_ms: 100 }));
  r = await send({ type: 'HY_ASR', audio: WAV_B64 });
  ok(!r.ok && r.code === 'BAD_OUTPUT', 'ASR 缺少 text 字段时返回 BAD_OUTPUT', r);

  console.log('\n[1c2] HY_ASR 内置 Whisper：离屏路由、无 Key、语言与错误映射');
  const savedBeforeBuiltin = Object.assign({}, store.settings);
  Object.assign(store.settings, { provider: 'workbuddy', apiBase: 'http://127.0.0.1:8787/v1', apiKey: '', asrEngine: 'builtin', asrLang: 'auto' });
  offscreenCreateCalls = 0; offscreenHasDoc = false; offscreenCreateError = null; offscreenCreateOptions = null; offscreenMessages.length = 0;
  let builtinCalls = 0;
  offscreenReply = async (m) => {
    builtinCalls++;
    return {
      ok: true, model: 'whisper-base', device: 'wasm',
      text: builtinCalls === 1 ? '  Hello\n builtin  ' : '第二条',
      language: m.sourceLang === 'ja' ? 'ja' : 'zh', detected: m.sourceLang === 'auto', ms: 16, loadMs: 42, audioSeconds: 4.4
    };
  };
  setFetch(async () => { throw new Error('内置 ASR 不应调用 fetch'); });
  r = await send({ type: 'HY_ASR', audio: WAV_B64, session: 's-1' });
  ok(r.ok && r.engine === 'builtin' && r.model === 'whisper-base' && r.device === 'wasm' && r.text === 'Hello builtin' && r.language === 'zh' && r.detected === true && r.ms === 16 && r.loadMs === 42,
    '内置 ASR 按设置路由到离屏并返回规范化文本/模型信息', r);
  eq(fetchCalls.length, 0, '内置 ASR 不发起网络请求');
  eq(offscreenCreateCalls, 1, '内置 ASR 首次调用创建单个离屏文档');
  ok(offscreenCreateOptions && offscreenCreateOptions.url === 'src/asr/offscreen.html' && Array.isArray(offscreenCreateOptions.reasons) && offscreenCreateOptions.reasons.includes('WORKERS') && /离线/.test(offscreenCreateOptions.justification || ''),
    '离屏文档 URL / WORKERS 原因 / 用途说明正确', offscreenCreateOptions);
  eq(offscreenMessages[0].type, 'HY_OFFSCREEN_ASR', '离屏请求类型为 HY_OFFSCREEN_ASR');
  eq(offscreenMessages[0].audio, WAV_B64, '离屏请求携带原始音频');
  eq(offscreenMessages[0].sourceLang, 'auto', '离屏请求使用设置中的 asrLang=auto');
  eq(offscreenMessages[0].session, 's-1', '离屏请求透传 session（用于缓存自动检测语言）');
  r = await send({ type: 'HY_ASR', audio: WAV_B64, sourceLang: 'ja', engine: 'builtin', session: 's-2' });
  ok(r.ok && r.language === 'ja' && r.detected === false && r.text === '第二条', '显式 sourceLang 与 engine 覆盖设置并返回对应语言', r);
  eq(offscreenCreateCalls, 1, '已有离屏文档时不重复创建');
  eq(offscreenMessages[offscreenMessages.length - 1].sourceLang, 'ja', '显式 sourceLang 透传到离屏文档');
  eq(offscreenMessages[offscreenMessages.length - 1].session, 's-2', 'session 透传到离屏文档');

  offscreenReply = async () => ({ ok: false, code: 'BUILTIN_ASR_ERROR', error: '内置 Whisper 模型加载失败：mock' });
  r = await send({ type: 'HY_ASR', audio: WAV_B64, engine: 'builtin' });
  ok(!r.ok && r.code === 'BUILTIN_ASR_ERROR' && /模型加载失败/.test(r.error), '离屏错误映射为 BUILTIN_ASR_ERROR', r);

  const builtinMsgCount = offscreenMessages.length;
  r = await send({ type: 'HY_ASR', audio: '', engine: 'builtin' });
  ok(!r.ok && r.code === 'BAD_INPUT', '内置 ASR 空音频返回 BAD_INPUT', r);
  r = await send({ type: 'HY_ASR', audio: Buffer.from('not a wave file').toString('base64'), engine: 'builtin' });
  ok(!r.ok && r.code === 'BAD_INPUT' && /WAV/.test(r.error), '内置 ASR 非 RIFF/WAV 音频返回 BAD_INPUT', r);
  eq(offscreenMessages.length, builtinMsgCount, '非法音频不发送到离屏文档');

  offscreenReply = async () => ({ ok: true, text: 'should not be used' });
  offscreenHasDoc = false; offscreenCreateError = new Error('offscreen denied'); const createBeforeFail = offscreenCreateCalls;
  r = await send({ type: 'HY_ASR', audio: WAV_B64, engine: 'builtin' });
  ok(!r.ok && r.code === 'BUILTIN_ASR_ERROR' && /无法启动内置语音识别后台/.test(r.error), '离屏文档创建失败映射为可读的 BUILTIN_ASR_ERROR', r);
  eq(offscreenCreateCalls, createBeforeFail + 1, '创建失败时反馈对应调用次数');
  offscreenCreateError = null; offscreenHasDoc = true;
  Object.assign(store.settings, savedBeforeBuiltin);
  offscreenReply = async () => ({ ok: true, model: 'whisper-base', device: 'wasm', text: ' Builtin   hello ', language: 'en', detected: false, ms: 12, loadMs: 34 });

  console.log('\n[1c3] 内置 ASR WAV 解码（16k 单声道 / 重采样 / 错误格式）');
  const W = sandbox.HY_ASR_WAV;
  const dec = W.decodeBase64(WAV_B64);
  ok(Object.prototype.toString.call(dec.samples) === '[object Float32Array]', '解码结果为 Float32Array');
  eq(dec.samples.length, 1600, '16k 单声道 0.1s 解码为 1600 采样');
  eq(dec.sampleRate, 16000, '输出采样率固定 16k');
  eq(dec.channels, 1, '保留原始声道数记录');
  ok(Math.abs(dec.durationSec - 0.1) < 1e-6 && Math.abs(dec.samples[0] - 0) < 0.001, '采样值与时长正确');
  function makeStereo8kTone() {
    const frames = 800, dataBytes = frames * 4, buf = Buffer.alloc(44 + dataBytes);
    buf.write('RIFF', 0); buf.writeUInt32LE(36 + dataBytes, 4); buf.write('WAVE', 8); buf.write('fmt ', 12);
    buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22); buf.writeUInt32LE(8000, 24); buf.writeUInt32LE(32000, 28);
    buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(dataBytes, 40);
    for (let i = 0; i < frames; i++) { buf.writeInt16LE(16384, 44 + i * 4); buf.writeInt16LE(8192, 46 + i * 4); }
    return buf.toString('base64');
  }
  const dec2 = W.decodeBase64(makeStereo8kTone());
  eq(dec2.samples.length, 1600, '8k 立体声 0.1s 重采样为 16k 1600 采样');
  eq(dec2.channels, 2, '双声道被识别并降混');
  ok(Math.abs(dec2.samples[0] - 0.375) < 0.002 && Math.abs(dec2.samples[799] - 0.375) < 0.002, '双声道均值为 (0.5+0.25)/2=0.375');
  eq(dec2.sourceSampleRate, 8000, '记录原始采样率');
  let wavErr = '';
  try { W.decodeBase64(Buffer.from('hello world').toString('base64')); } catch (e) { wavErr = e.message; }
  ok(/WAV 数据过短/.test(wavErr), '短数据被拒绝并提示 WAV 数据过短', wavErr);
  wavErr = '';
  try {
    const noFmt = Buffer.alloc(44);
    noFmt.write('RIFF', 0); noFmt.writeUInt32LE(36, 4); noFmt.write('WAVE', 8);
    W.decodeBase64(noFmt.toString('base64'));
  } catch (e) { wavErr = e.message; }
  ok(/fmt/.test(wavErr), '缺少 fmt 块被拒绝', wavErr);

  console.log('\n[1d] WorkBuddy 本机桥接：无 Key 请求与 ASR 限制');
  const savedBridgeSettings = Object.assign({}, store.settings);
  Object.assign(store.settings, {
    provider: 'workbuddy', apiBase: 'http://127.0.0.1:8787/v1', apiKey: '',
    model: 'deepseek-v4.1-flash', compatMode: true, thinking: false
  });
  let wbReq = null;
  setFetch(async (url, init) => {
    wbReq = { url, headers: init.headers, body: JSON.parse(init.body) };
    return resp({ choices: [{ message: { content: '正常' } }] });
  });
  r = await send({ type: 'HY_TEST' });
  ok(r.ok && r.reply === '正常', 'WorkBuddy 无 API Key 也能测试连接', r);
  eq(wbReq.url, 'http://127.0.0.1:8787/v1/chat/completions', 'WorkBuddy 预设端点自动补全 /chat/completions');
  eq(wbReq.body.model, 'deepseek-v4.1-flash', 'WorkBuddy 预设模型传递');
  ok(!wbReq.headers.Authorization && !wbReq.headers.authorization, 'WorkBuddy 空 Key 不发送 Authorization');
  ok(!('thinking' in wbReq.body), 'WorkBuddy 兼容模式不发送 thinking');
  ok(!('max_tokens' in wbReq.body), 'WorkBuddy 请求不设置 max_tokens（避免模型推理截断）');

  setFetch(async (url, init) => {
    const b = JSON.parse(init.body);
    const items = JSON.parse(b.messages[1].content).items;
    return resp({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify({ items: items.map((it) => ({ i: it.i, t: '桥接译:' + it.t })) }) } }] });
  });
  r = await send({ type: 'HY_TRANSLATE', texts: ['WorkBuddy hello'], scene: 'wb-test', to: 'zh-CN' });
  ok(r.ok && r.results[0] === '桥接译:WorkBuddy hello', 'WorkBuddy 无 Key 翻译成功', r);

  r = await send({ type: 'HY_ASR', audio: WAV_B64 });
  ok(!r.ok && r.code === 'NOT_FOUND' && /WorkBuddy/.test(r.error) && /语音识别/.test(r.error), 'WorkBuddy 接入明确拒绝语音识别', r);

  Object.assign(store.settings, { provider: 'custom', apiBase: 'http://localhost:11434/v1', apiKey: '', model: 'qwen3:8b', compatMode: true, thinking: false });
  setFetch(async (url, init) => {
    ok(url === 'http://localhost:11434/v1/chat/completions', '自定义接入补全 /v1/chat/completions');
    ok(!init.headers.Authorization && !init.headers.authorization, '自定义接入空 Key 不发送 Authorization');
    return resp({ choices: [{ message: { content: '本地正常' } }] });
  });
  r = await send({ type: 'HY_TEST' });
  ok(r.ok && /本地正常/.test(r.reply), '自定义接入允许无 API Key', r);
  store.settings = Object.assign({}, savedBridgeSettings);

  console.log('\n[1e] HY_MODELS：读取模型列表');
  setFetch(async (url, init) => {
    eq(url, 'https://api.deepseek.com/v1/models', '模型列表端点 /v1/models');
    eq(init.headers.Authorization, 'Bearer sk-test', '模型列表请求携带 Authorization');
    return resp({ object: 'list', data: [{ id: 'deepseek-flash' }, { id: 'deepseek-v4-pro' }, { id: 'deepseek-flash' }] });
  });
  r = await send({ type: 'HY_MODELS', apiBase: 'https://api.deepseek.com', apiKey: 'sk-test' });
  ok(r.ok && r.models.join(',') === 'deepseek-flash,deepseek-v4-pro', '解析并去重模型 ID', r);

  setFetch(async (url, init) => {
    eq(url, 'http://127.0.0.1:8787/v1/models', 'WorkBuddy 桥接读取 /v1/models');
    ok(!init.headers.Authorization && !init.headers.authorization, '空 Key 读取模型列表不发送 Authorization');
    return resp({ object: 'list', data: [{ id: 'deepseek-v4.1-flash' }, { id: 'auto' }] });
  });
  r = await send({ type: 'HY_MODELS', apiBase: 'http://127.0.0.1:8787/v1', apiKey: '' });
  ok(r.ok && r.models.join(',') === 'deepseek-v4.1-flash,auto', 'WorkBuddy 无 Key 读取模型列表', r);

  setFetch(async () => resp({ object: 'list', data: [] }));
  r = await send({ type: 'HY_MODELS', apiBase: 'https://gateway.example.com/v1/chat/completions', apiKey: 'k' });
  eq(fetchCalls[0].url, 'https://gateway.example.com/v1/models', '完整 chat 地址可推导模型列表端点');

  setFetch(async () => resp({ error: { message: 'not found' } }, 404));
  r = await send({ type: 'HY_MODELS', apiBase: 'https://api.deepseek.com', apiKey: 'sk-test' });
  ok(!r.ok && /模型列表/.test(r.error), '模型列表 404 返回可读提示', r);

  console.log('\n[2] HY_TRANSLATE：批量、去重、缓存、空文本');
  let serverCalls = 0;
  setFetch(async (url, init) => {
    serverCalls++;
    const items = JSON.parse(init.body).messages[1].content ? JSON.parse(JSON.parse(init.body).messages[1].content).items : [];
    return resp({ choices: [{ message: { content: JSON.stringify({ items: items.map((it) => ({ i: it.i, t: '【译】' + it.t })) }) } }] });
  });
  r = await send({ type: 'HY_TRANSLATE', texts: ['Hello world', '', '  ', 'Hello world', 'Good morning'], scene: 'webpage', to: 'zh-CN' });
  ok(r.ok, '翻译返回 ok', r);
  eq(r.results.length, 5, '结果数量与输入一致');
  eq(r.results[0], '【译】Hello world', '第 1 条译文');
  eq(r.results[1], '', '空字符串原样返回');
  eq(r.results[2], '  ', '纯空白原样返回');
  eq(r.results[3], '【译】Hello world', '重复文本复用同一译文');
  eq(r.results[4], '【译】Good morning', '第 5 条译文');
  eq(serverCalls, 1, '重复与空文本只触发 1 次 API 请求');
  r = await send({ type: 'HY_TRANSLATE', texts: ['Hello world'], scene: 'webpage', to: 'zh-CN' });
  eq(serverCalls, 1, '相同场景+语言命中缓存，不再请求');
  eq(r.results[0], '【译】Hello world', '缓存结果正确');
  r = await send({ type: 'HY_TRANSLATE', texts: ['Hello world'], scene: 'subtitle', to: 'zh-CN' });
  eq(serverCalls, 2, '不同场景（subtitle）不共用缓存键');
  ok(r.ok, '字幕场景翻译成功');

  console.log('\n[3] 缺失条目自动单条重试');
  let n = 0;
  setFetch(async (url, init) => {
    n++;
    const items = JSON.parse(JSON.parse(init.body).messages[1].content).items;
    if (items.length === 2) {
      // 第一次故意漏掉第 2 条
      return resp({ choices: [{ message: { content: JSON.stringify({ items: [{ i: items[0].i, t: '甲译' }] }) } }] });
    }
    return resp({ choices: [{ message: { content: JSON.stringify({ items: [{ i: 0, t: '乙译' }] }) } }] });
  });
  r = await send({ type: 'HY_TRANSLATE', texts: ['Alpha one', 'Beta two'], scene: 'retry-missing', to: 'zh-CN' });
  ok(r.ok && r.results[0] === '甲译' && r.results[1] === '乙译', '漏掉的条目被单独重试补齐', r);
  eq(n, 2, '共 2 次请求（批量 + 单条重试）');

  console.log('\n[4] 模型输出非 JSON 时降级重试');
  setFetch(async (url, init) => {
    const items = JSON.parse(JSON.parse(init.body).messages[1].content).items;
    if (items.length > 1) return resp({ choices: [{ message: { content: '抱歉，我无法输出 JSON' } }] });
    return resp({ choices: [{ message: { content: JSON.stringify({ items: [{ i: 0, t: '单条译:' + items[0].t }] }) } }] });
  });
  r = await send({ type: 'HY_TRANSLATE', texts: ['One one', 'Two two', 'Three three'], scene: 'bad-output', to: 'zh-CN' });
  ok(r.ok && r.results.join('|') === '单条译:One one|单条译:Two two|单条译:Three three', '批量解析失败后二分降级为单条翻译', r);

  console.log('\n[5] 错误映射与重试');
  setFetch(async () => resp({ error: { message: 'Authentication Fails' } }, 401));
  r = await send({ type: 'HY_TRANSLATE', texts: ['Hi there'], scene: 'err401', to: 'zh-CN' });
  ok(!r.ok && r.code === 'AUTH' && /401/.test(r.error), '401 映射为 AUTH 且不重试', r);
  eq(fetchCalls.length, 1, '401 只请求 1 次');

  let attempts = 0;
  setFetch(async () => { attempts++; if (attempts === 1) return resp({ error: { message: 'rate limited' } }, 429); return resp({ choices: [{ message: { content: 'ok' } }] }); });
  r = await send({ type: 'HY_TEST' });
  ok(r.ok && attempts === 2, '429 自动重试后成功', { r, attempts });

  let bodies = [];
  setFetch(async (url, init) => {
    bodies.push(JSON.parse(init.body));
    if (bodies.length === 1) return resp({ error: { message: 'Unknown parameter: thinking' } }, 400);
    return resp({ choices: [{ message: { content: '正常' } }] });
  });
  r = await send({ type: 'HY_TEST' });
  ok(r.ok && bodies.length === 2 && 'thinking' in bodies[0] && !('thinking' in bodies[1]), '400 不认识 thinking 字段时自动去掉并重试', { r, bodies });

  store.settings.compatMode = true;
  setFetch(async () => resp({ choices: [{ message: { content: '正常' } }] }));
  r = await send({ type: 'HY_TEST' });
  ok(r.ok && !('thinking' in fetchCalls[0].body), '兼容模式下不发送 thinking 字段');
  store.settings.compatMode = false;

  console.log('\n[6] HY_VISION：图片/漫画识别翻译');
  setFetch(async (url, init) => {
    const body = JSON.parse(init.body);
    const user = body.messages[1].content;
    ok(Array.isArray(user) && user[1].type === 'image_url' && /^data:image\/png;base64,/.test(user[1].image_url.url), '视觉请求包含 image_url(data URL)');
    ok(/对话气泡/.test(user[0].text), '漫画模式提示词包含气泡/旁白要求');
    return resp({ choices: [{ message: { content: JSON.stringify({ blocks: [
      { box: [0.1, 0.2, 0.5, 0.4], original: 'こんにちは', translation: '你好', kind: 'dialogue' },
      { bbox: [600, 100, 900, 300], text: 'WOW!', translation: '哇！', type: 'sfx' },
      { box: [10, 10, 12, 12] }
    ] }) } }] });
  });
  r = await send({ type: 'HY_VISION', image: 'data:image/png;base64,AAAA', mode: 'manga', to: 'zh-CN', from: 'auto' });
  ok(r.ok && r.blocks.length === 2, '解析出 2 个有效区块（丢弃无文本块）', r);
  eq(JSON.stringify(r.blocks[0].box), '[100,200,500,400]', '0-1 归一化坐标换算为 0-1000');
  eq(r.blocks[0].translation, '你好', 'translation 字段映射');
  eq(JSON.stringify(r.blocks[1].box), '[600,100,900,300]', '0-1000 坐标保持并支持 bbox 字段');
  eq(r.blocks[1].kind, 'sfx', 'kind 字段映射');
  eq(r.blocks[1].original, 'WOW!', 'text → original 映射');

  store.settings.visionModel = 'deepseek-flash-vision';
  setFetch(async (url, init) => { const b = JSON.parse(init.body); eq(b.model, 'deepseek-flash-vision', '视觉模型可单独配置'); return resp({ choices: [{ message: { content: '{"blocks":[]}' } }] }); });
  r = await send({ type: 'HY_VISION', imageUrl: 'data:image/jpeg;base64,BBBB', mode: 'image' });
  ok(r.ok && r.blocks.length === 0, 'image 模式空结果正常返回');
  store.settings.visionModel = '';

  store.settings.thinking = true;
  setFetch(async (url, init) => {
    const b = JSON.parse(init.body);
    ok(b.thinking && b.thinking.type === 'enabled', '视觉请求在深度思考下 thinking=enabled');
    ok(!('max_tokens' in b) && !('temperature' in b), '视觉请求在深度思考下省略 max_tokens 与 temperature', { max_tokens: b.max_tokens, temperature: b.temperature });
    return resp({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '{"blocks":[]}' } }] });
  });
  r = await send({ type: 'HY_VISION', image: 'data:image/png;base64,AAAA', mode: 'image' });
  ok(r.ok, '深度思考下视觉识别成功', r);
  store.settings.thinking = false;

  console.log('\n[7] 图片 URL 抓取');
  setFetch(async () => resp('PNGDATA', 200, 'image/png'));
  r = await send({ type: 'HY_IMAGE_FETCH', url: 'https://example.com/a.png' });
  ok(r.ok && r.dataUrl.indexOf('data:image/png;base64,') === 0, '抓取 URL 图片转 dataURL', r);

  console.log('\n[8] YouTube 字幕轨道与字幕解析');
  r = await send({ type: 'HY_YT_TRACKS' });
  ok(r.ok && r.title === 'Mock Video' && r.tracks.length === 2, '主世界读取 ytInitialPlayerResponse 成功', r);
  eq(r.tracks[1].name, 'English (auto-generated)', 'runs 形式字幕名解析');
  eq(r.tracks[1].kind, 'asr', '自动字幕 kind=asr');

  setFetch(async (url) => resp({ events: [
    { tStartMs: 0, dDurationMs: 2000, segs: [{ utf8: 'Hello' }, { utf8: ' world\n' }] },
    { tStartMs: 2000, dDurationMs: 1500, segs: [{ utf8: 'Hello world' }] },
    { tStartMs: 4000, dDurationMs: 0, segs: [{ utf8: 'Bye' }] },
    { tStartMs: 4500, dDurationMs: 1000, segs: [{ utf8: '   ' }] }
  ] }));
  r = await send({ type: 'HY_YT_FETCH', baseUrl: 'https://www.youtube.com/api/timedtext?v=vid123&lang=en' });
  ok(r.ok, 'json3 字幕获取成功', r);
  eq(fetchCalls[0].url.indexOf('fmt=json3') > 0, true, '请求自动附加 fmt=json3');
  eq(r.cues.length, 2, '连续重复字幕合并后 2 条，空字幕丢弃');
  eq(r.cues[0].text, 'Hello world', '字幕文本拼接与空白规整');
  ok(r.cues[0].dur >= 3500, '重复行延长首条持续时间', r.cues[0]);
  ok(r.cues[1].dur >= 300, '缺失 dur 使用默认/最小值', r.cues[1]);

  setFetch(async () => resp('<transcript><text start="1.5" dur="2.0">Hello &amp; hi</text><text start="4" dur="1.5">Bye</text></transcript>', 200, 'text/xml'));
  r = await send({ type: 'HY_YT_FETCH', baseUrl: 'https://www.youtube.com/api/timedtext?v=vid123' });
  ok(r.ok && r.cues.length === 2 && r.cues[0].start === 1500 && r.cues[0].text === 'Hello & hi', 'XML 字幕回退解析', r);

  r = await send({ type: 'HY_YT_FETCH', baseUrl: 'https://evil.example.com/timedtext' });
  ok(!r.ok && /不受信任/.test(r.error), '拒绝非 YouTube/Google 域名的字幕地址', r);

  console.log('\n[9] 下载：UTF-8 data URL 与文件名清理');
  chrome.downloads.calls.length = 0;
  r = await send({ type: 'HY_DOWNLOAD', filename: 'a/b:c*?"<>|.srt', text: '\uFEFF1\n你好，世界\n', mime: 'application/x-subrip' });
  ok(r.ok && r.id === 42, '下载调用成功', r);
  const dl = chrome.downloads.calls[0];
  ok(dl.filename === 'a_b_c______.srt', '文件名非法字符被替换', dl.filename);
  const decoded = Buffer.from(dl.url.split('base64,')[1], 'base64').toString('utf8');
  eq(decoded, '\uFEFF1\n你好，世界\n', 'data URL 正确编码 UTF-8 中文与 BOM');
  ok(dl.url.indexOf('data:application/x-subrip;charset=utf-8;base64,') === 0, 'MIME 正确');

  console.log('\n[10] 未配置 / 无 Key 错误');
  const savedKey = store.settings.apiKey;
  store.settings.apiKey = '';
  r = await send({ type: 'HY_TRANSLATE', texts: ['Hello'], scene: 'nokey' });
  ok(!r.ok && r.code === 'NO_API_KEY' && /API Key/.test(r.error), '未配置 Key 返回 NO_API_KEY', r);
  r = await send({ type: 'HY_ASR', audio: WAV_B64 });
  ok(!r.ok && r.code === 'NO_API_KEY' && /API Key/.test(r.error), 'ASR 未配置 Key 返回 NO_API_KEY', r);
  store.settings.apiKey = savedKey;

  console.log('\n[11] 端点规范化');
  store.settings.apiBase = 'https://gateway.example.com/v1/';
  setFetch(async () => resp({ choices: [{ message: { content: '正常' } }] }));
  await send({ type: 'HY_TEST' });
  eq(fetchCalls[0].url, 'https://gateway.example.com/v1/chat/completions', '/v1 结尾补 /chat/completions');
  store.settings.apiBase = 'https://gateway.example.com/openai/v1/chat/completions';
  await send({ type: 'HY_TEST' });
  eq(fetchCalls[fetchCalls.length - 1].url, 'https://gateway.example.com/openai/v1/chat/completions', '完整端点保持原样');
  store.settings.apiBase = 'https://api.deepseek.com';

  console.log('\n[11b] 视频字幕 Google 翻译引擎：官方 API / 免 Key 网页接口');
  const beforeGoogle = Object.assign({}, store.settings);
  const gOfficialBase = 'https://google-official.test/language/translate/v2';
  const gWebBase = 'https://google-web.test';
  sandbox.__HY_GOOGLE_OFFICIAL_BASE__ = gOfficialBase;
  sandbox.__HY_GOOGLE_WEB_BASE__ = gWebBase;
  Object.assign(store.settings, {
    provider: 'custom', apiBase: 'https://api.example.test/v1', apiKey: 'sk-test', model: 'deepseek-flash',
    subtitleEngine: 'google-official', googleApiKey: 'g-key-test', batchSize: 16
  });

  let gReq = null;
  setFetch(async (url, init) => {
    const b = JSON.parse(init.body);
    gReq = { url, init, body: b };
    return resp({ data: { translations: b.q.map((t) => ({ translatedText: '谷歌官方译:' + t })) } });
  });
  r = await send({ type: 'HY_TRANSLATE', texts: ['Hello Google', 'Second line', 'Hello Google', ''], scene: 'subtitle', to: 'zh-CN', engine: 'google-official' });
  ok(r.ok && r.engine === 'google-official', '显式指定 Google 官方引擎翻译成功', r);
  eq(r.results.length, 4, 'Google 官方结果数量与输入一致');
  eq(r.results[0], '谷歌官方译:Hello Google', 'Google 官方译文已回填');
  eq(r.results[2], '谷歌官方译:Hello Google', 'Google 官方重复文本复用译文');
  eq(r.results[3], '', 'Google 官方空文本原样返回');
  eq(gReq.url, gOfficialBase + '?key=g-key-test', 'Google 官方端点与 Key 参数正确');
  eq(gReq.init.method, 'POST', 'Google 官方使用 POST');
  eq(gReq.init.headers['Content-Type'], 'application/json', 'Google 官方 JSON 请求头');
  eq(gReq.body.q.join('|'), 'Hello Google|Second line', 'Google 官方去重后只发送唯一文本');
  eq(gReq.body.target, 'zh-CN', 'Google 官方目标语言正确');
  eq(gReq.body.format, 'text', 'Google 官方使用纯文本格式');
  ok(!('source' in gReq.body), 'Google 官方源语言 auto 时不发送 source');
  ok(!('model' in gReq.body), 'Google 官方请求不携带模型参数');

  setFetch(async () => resp({ data: { translations: [{ translatedText: 'A &amp; B &quot;引号&quot; &#x4E2D;' }] } }));
  r = await send({ type: 'HY_TRANSLATE', texts: ['Entities & quotes'], scene: 'subtitle', to: 'en', engine: 'google-official' });
  eq(r.results[0], 'A & B "引号" 中', 'Google 官方译文 HTML 实体已解码');
  setFetch(async () => { throw new Error('缓存命中时不应发起请求'); });
  r = await send({ type: 'HY_TRANSLATE', texts: ['Hello Google'], scene: 'subtitle', to: 'zh-CN', engine: 'google-official' });
  ok(r.ok && r.results[0] === '谷歌官方译:Hello Google', 'Google 官方相同引擎/语言/文本命中缓存');

  setFetch(async (url, init) => {
    eq(url, 'https://api.example.test/v1/chat/completions', '未显式传 engine 时回退到 AI 模型端点');
    const b = JSON.parse(init.body);
    const items = JSON.parse(b.messages[1].content).items;
    return resp({ choices: [{ message: { content: JSON.stringify({ items: items.map((it) => ({ i: it.i, t: 'AI译:' + it.t })) }) } }] });
  });
  r = await send({ type: 'HY_TRANSLATE', texts: ['Only AI scope'], scene: 'subtitle', to: 'zh-CN' });
  ok(r.ok && r.engine === 'ai' && r.results[0] === 'AI译:Only AI scope', '未显式传 engine 时字幕仍走 AI 模型（YouTube 等不受影响）', r);

  store.settings.googleApiKey = '';
  setFetch(async () => { throw new Error('缺少 Google Key 时不应发起请求'); });
  r = await send({ type: 'HY_TRANSLATE', texts: ['No Google key'], scene: 'subtitle', to: 'zh-CN', engine: 'google-official' });
  ok(!r.ok && r.code === 'GOOGLE_NO_KEY' && /Google Cloud Translation API Key/.test(r.error), 'Google 官方缺少 Key 返回 GOOGLE_NO_KEY', r);
  eq(fetchCalls.length, 0, 'Google 官方缺少 Key 不发起网络请求');
  store.settings.googleApiKey = 'g-key-test';

  setFetch(async () => resp({ error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } }, 400));
  r = await send({ type: 'HY_TRANSLATE', texts: ['Bad Google key'], scene: 'subtitle', to: 'zh-CN', engine: 'google-official' });
  ok(!r.ok && r.code === 'GOOGLE_AUTH' && /API Key/.test(r.error), 'Google API Key 无效映射为 GOOGLE_AUTH', r);
  eq(fetchCalls.length, 1, 'Google 官方 400 鉴权错误不重试');

  setFetch(async () => resp({ error: { code: 403, message: 'Cloud Translation API has not been used in project 1 before or it is disabled.', status: 'PERMISSION_DENIED' } }, 403));
  r = await send({ type: 'HY_TRANSLATE', texts: ['Disabled Google API'], scene: 'subtitle', to: 'zh-CN', engine: 'google-official' });
  ok(!r.ok && r.code === 'GOOGLE_FORBIDDEN' && /Cloud Translation API/.test(r.error), 'Google 官方 403 映射为 GOOGLE_FORBIDDEN 并提示启用 API', r);
  eq(fetchCalls.length, 1, 'Google 官方 403 不重试');

  setFetch(async (url, init) => {
    gReq = { url, init };
    const qs = new URL(url).searchParams.getAll('q');
    return resp(qs.map((t) => ['谷歌网页译:' + t, 'en']));
  });
  r = await send({ type: 'HY_TRANSLATE', texts: ['Web batch one', 'Web batch two', 'Web batch one'], scene: 'subtitle', to: 'zh-CN', engine: 'google-web' });
  ok(r.ok && r.engine === 'google-web', '显式指定 Google 网页引擎翻译成功', r);
  eq(r.results.join('|'), '谷歌网页译:Web batch one|谷歌网页译:Web batch two|谷歌网页译:Web batch one', 'Google 网页批量译文与重复文本正确');
  ok(gReq.url.indexOf(gWebBase + '/translate_a/t?') === 0, 'Google 网页批量走 translate_a/t');
  ok(gReq.url.indexOf('client=dict-chrome-ex') >= 0 && gReq.url.indexOf('tl=zh-CN') >= 0, 'Google 网页批量参数正确');
  eq(gReq.init.method, 'GET', 'Google 网页批量使用 GET');
  ok(!/key=/.test(gReq.url), 'Google 网页接口不发送 API Key');

  setFetch(async (url, init) => {
    gReq = { url, init };
    return resp([[['谷歌网页单条:Web single', 'Web single', null, null, 10]], null, 'en']);
  });
  r = await send({ type: 'HY_TRANSLATE', texts: ['Web single'], scene: 'subtitle', to: 'zh-CN', engine: 'google-web' });
  ok(r.ok && r.results[0] === '谷歌网页单条:Web single', 'Google 网页单条 POST 成功');
  eq(gReq.url, gWebBase + '/translate_a/single', 'Google 网页单条走 translate_a/single');
  eq(gReq.init.method, 'POST', 'Google 网页单条使用 POST');
  ok(/client=dict-chrome-ex/.test(gReq.init.body) && /q=Web%20single/.test(gReq.init.body), 'Google 网页单条表单参数正确');

  setFetch(async (url, init) => {
    gReq = { url, init };
    if (url.indexOf('/translate_a/t?') >= 0) return resp('<html><body>captcha</body></html>', 200, 'text/html');
    const q = decodeURIComponent((String(init.body || '').match(/(?:^|&)q=([^&]*)/) || [])[1] || '');
    return resp([[['网页降级:' + q, q, null, null, 10]], null, 'en']);
  });
  r = await send({ type: 'HY_TRANSLATE', texts: ['Fallback A', 'Fallback B'], scene: 'subtitle', to: 'zh-CN', engine: 'google-web' });
  ok(r.ok && r.results.join('|') === '网页降级:Fallback A|网页降级:Fallback B', 'Google 网页批量异常时降级为逐条 POST', r);
  ok(fetchCalls.length === 3, 'Google 网页降级共 1 次批量 + 2 次单条请求', fetchCalls.length);

  setFetch(async () => resp('<html><body>captcha</body></html>', 200, 'text/html'));
  r = await send({ type: 'HY_TRANSLATE', texts: ['Blocked web text'], scene: 'subtitle', to: 'zh-CN', engine: 'google-web' });
  ok(!r.ok && r.code === 'GOOGLE_BLOCKED' && /验证码|限流/.test(r.error), 'Google 网页接口返回 HTML 时提示验证码/限流', r);

  Object.assign(store.settings, beforeGoogle);
  delete sandbox.__HY_GOOGLE_OFFICIAL_BASE__;
  delete sandbox.__HY_GOOGLE_WEB_BASE__;

  console.log('\n[11c] 视频字幕 DeepSeek API 引擎：直接复用顶部 Base URL / API Key / 主模型');
  const beforeDeepseek = Object.assign({}, store.settings);
  eq(sandbox.HY_NORMALIZE_SUBTITLE_ENGINE('deepseek'), 'deepseek', 'normalizeSubtitleEngine 接受 deepseek');
  Object.assign(store.settings, {
    provider: 'deepseek', apiBase: 'https://top-deepseek.test/v1', apiKey: 'sk-top-ds', model: 'deepseek-top-model',
    compatMode: false, thinking: false, subtitleEngine: 'deepseek', googleApiKey: '', batchSize: 16, temperature: 0.2
  });
  let dsReq = null;
  setFetch(async (url, init) => {
    dsReq = { url, init, body: JSON.parse(init.body) };
    const items = JSON.parse(dsReq.body.messages[1].content).items;
    return resp({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify({ items: items.map((it) => ({ i: it.i, t: 'DS顶部译:' + it.t })) }) } }] });
  });
  r = await send({ type: 'HY_TRANSLATE', texts: ['DeepSeek subtitle line', 'DeepSeek subtitle line'], scene: 'subtitle', to: 'zh-CN', engine: 'deepseek' });
  ok(r.ok && r.engine === 'deepseek' && r.results.join('|') === 'DS顶部译:DeepSeek subtitle line|DS顶部译:DeepSeek subtitle line',
    'DeepSeek API 字幕引擎完成翻译并在标题/上下文中复用顶部 Key 与模型', r);
  ok(!!dsReq && dsReq.url === 'https://top-deepseek.test/v1/chat/completions' && dsReq.init.headers.Authorization === 'Bearer sk-top-ds' &&
    dsReq.body.model === 'deepseek-top-model' && dsReq.body.thinking && dsReq.body.thinking.type === 'disabled' && dsReq.body.max_tokens === 1024,
    'DeepSeek 字幕请求使用顶部 Base URL、API Key、主模型（DeepSeek 官方请求语义）', dsReq && { url: dsReq.url, auth: dsReq.init.headers.Authorization, model: dsReq.body.model, thinking: dsReq.body.thinking, max_tokens: dsReq.body.max_tokens });

  Object.assign(store.settings, { provider: 'workbuddy', apiBase: 'https://top-bridge.test/v1', apiKey: 'sk-top-ds', model: 'deepseek-v4.1-flash', compatMode: true, thinking: false });
  dsReq = null;
  r = await send({ type: 'HY_TRANSLATE', texts: ['DeepSeek via top bridge'], scene: 'subtitle', to: 'zh-CN', engine: 'deepseek' });
  ok(r.ok && r.results[0] === 'DS顶部译:DeepSeek via top bridge', '顶部为 WorkBuddy 预设但填写了 Key 时，DeepSeek 字幕引擎仍走 DeepSeek 请求语义', r);
  ok(!!dsReq && dsReq.url === 'https://top-bridge.test/v1/chat/completions' && dsReq.init.headers.Authorization === 'Bearer sk-top-ds' && dsReq.body.model === 'deepseek-v4.1-flash' &&
    dsReq.body.max_tokens === 1024 && !('thinking' in dsReq.body),
    'DeepSeek 字幕引擎强制 provider=deepseek，但仍沿用顶部 Base URL/Key/模型与顶部兼容模式', dsReq && { url: dsReq.url, auth: dsReq.init.headers.Authorization, model: dsReq.body.model, compatMode: true, bodyKeys: Object.keys(dsReq.body) });

  Object.assign(store.settings, { provider: 'workbuddy', apiBase: 'http://127.0.0.1:8787/v1', apiKey: '', model: 'deepseek-v4.1-flash', subtitleEngine: 'deepseek' });
  setFetch(async () => { throw new Error('缺顶部 Key 不应发起请求'); });
  r = await send({ type: 'HY_TRANSLATE', texts: ['No top key'], scene: 'subtitle', to: 'zh-CN', engine: 'deepseek' });
  ok(!r.ok && r.code === 'NO_API_KEY' && /上方「模型 API」/.test(r.error) && /无需重复填写/.test(r.error), 'DeepSeek 字幕引擎缺少顶部 Key 时提示直接复用上方填写', r);
  eq(fetchCalls.length, 0, 'DeepSeek 字幕引擎缺少顶部 Key 不发起请求');

  Object.assign(store.settings, { provider: 'custom', apiBase: 'https://other-model.test/v1', apiKey: 'sk-other', model: 'other-model', compatMode: true, thinking: false, subtitleEngine: 'ai' });
  setFetch(async (url, init) => {
    const b = JSON.parse(init.body);
    const items = JSON.parse(b.messages[1].content).items;
    dsReq = { url, body: b };
    return resp({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify({ items: items.map((it) => ({ i: it.i, t: 'AI译:' + it.t })) }) } }] });
  });
  r = await send({ type: 'HY_TRANSLATE', texts: ['Not a subtitle scope'], scene: 'webpage', to: 'zh-CN', engine: 'deepseek' });
  ok(r.ok && r.engine === 'ai' && r.results[0] === 'AI译:Not a subtitle scope' && dsReq && dsReq.url === 'https://other-model.test/v1/chat/completions',
    'deepseek 引擎仅作用于 subtitle 场景，网页等其他翻译仍走顶部 AI 配置', r);
  Object.assign(store.settings, beforeDeepseek);

  console.log('\n[11d] 自定义模型 API 提供商：Provider ID、派生凭据名与请求标识');
  const beforeCustomProviderTests = JSON.parse(JSON.stringify(store.settings));
  const CUSTOM_CRED = 'jingyi.credential.my-gateway';
  ok(sandbox.HY_IS_VALID_PROVIDER_ID('my-gateway') && sandbox.HY_IS_VALID_PROVIDER_ID('a1') && sandbox.HY_IS_VALID_PROVIDER_ID('custom'),
    'Provider ID 允许小写字母开头，后接小写字母、数字与短横线', { a: sandbox.HY_IS_VALID_PROVIDER_ID('my-gateway') });
  ok(!sandbox.HY_IS_VALID_PROVIDER_ID('My-Gateway') && !sandbox.HY_IS_VALID_PROVIDER_ID('1gateway') && !sandbox.HY_IS_VALID_PROVIDER_ID('my_gateway') && !sandbox.HY_IS_VALID_PROVIDER_ID('-gateway'),
    'Provider ID 拒绝大写开头、数字开头、下划线或短横线开头', 'validation');
  ok(sandbox.HY_IS_RESERVED_PROVIDER_ID('deepseek') && sandbox.HY_IS_RESERVED_PROVIDER_ID('workbuddy') && !sandbox.HY_IS_RESERVED_PROVIDER_ID('my-gateway'),
    '内置 Provider ID（deepseek / workbuddy）保留，自定义不可占用');
  eq(sandbox.HY_CREDENTIAL_NAME_FOR_PROVIDER('my-gateway'), CUSTOM_CRED, '凭据名由 Provider ID 派生：jingyi.credential.<providerId>');
  eq(sandbox.HY_NORMALIZE_CUSTOM_PROTOCOL('anything'), 'openai-compatible', '自定义提供商 API 协议统一为 OpenAI 兼容协议');
  const normalizedProviders = sandbox.HY_NORMALIZE_CUSTOM_PROVIDERS([
    { id: 'my-gateway', name: '我的中转站', protocol: 'openai-compatible', baseUrl: 'https://custom-gateway.test/v1', apiKey: 'should-not-keep' },
    { id: 'my-gateway', name: '重复项', baseUrl: 'https://dup.test/v1' },
    { id: 'Bad', name: '非法', baseUrl: 'https://bad.test/v1' },
    { id: 'deepseek', name: '保留', baseUrl: 'https://reserved.test/v1' },
    { id: 'no-base', name: '缺少地址' }
  ]);
  ok(normalizedProviders.length === 1 && normalizedProviders[0].id === 'my-gateway' && normalizedProviders[0].name === '我的中转站' &&
    normalizedProviders[0].protocol === 'openai-compatible' && normalizedProviders[0].baseUrl === 'https://custom-gateway.test/v1' && !('apiKey' in normalizedProviders[0]),
    '自定义提供商注册表去重、过滤保留/非法项，且不保存密钥', normalizedProviders);

  Object.assign(store.settings, {
    provider: 'my-gateway',
    customProviders: [{ id: 'my-gateway', name: '我的中转站', protocol: 'openai-compatible', baseUrl: 'https://custom-gateway.test/v1' }],
    apiBase: 'https://stale-flat.test/v1', apiKey: 'sk-stale-flat', model: 'my-gateway-model', compatMode: true, thinking: false,
    subtitleEngine: 'ai', temperature: 0.2, batchSize: 16, asrEngine: 'api'
  });
  store[CUSTOM_CRED] = 'sk-derived-gateway';
  let customReq = null;
  setFetch(async (url, init) => {
    customReq = { url, init, body: JSON.parse(init.body) };
    return resp({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '正常' } }] });
  });
  let resolved = await sandbox.getSettings();
  ok(resolved.provider === 'my-gateway' && resolved.providerId === 'my-gateway' && resolved.providerName === '我的中转站' &&
    resolved.apiProtocol === 'openai-compatible' && resolved.credentialName === CUSTOM_CRED && resolved.apiBase === 'https://custom-gateway.test/v1' && resolved.apiKey === 'sk-derived-gateway',
    'getSettings 按 Provider ID 解析 Base URL 与派生凭据名中的 API 密钥', resolved);
  r = await send({ type: 'HY_TEST' });
  ok(r.ok && r.endpoint === 'https://custom-gateway.test/v1/chat/completions' && r.model === 'my-gateway-model', 'HY_TEST 使用自定义提供商的 Base URL / 模型成功连接', r);
  ok(!!customReq && customReq.url === 'https://custom-gateway.test/v1/chat/completions' &&
    customReq.init.headers.Authorization === 'Bearer sk-derived-gateway' && customReq.init.headers['X-Jingyi-Provider-Id'] === 'my-gateway' &&
    customReq.body.model === 'my-gateway-model' && !('thinking' in customReq.body),
    '模型请求携带派生凭据的 Authorization 与 X-Jingyi-Provider-Id: my-gateway', customReq && { url: customReq.url, auth: customReq.init.headers.Authorization, pid: customReq.init.headers['X-Jingyi-Provider-Id'] });

  setFetch(async (url, init) => {
    customReq = { url, init, body: null };
    const b = JSON.parse(init.body);
    const items = JSON.parse(b.messages[1].content).items;
    return resp({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify({ items: items.map((it) => ({ i: it.i, t: '自定义译:' + it.t })) }) } }] });
  });
  r = await send({ type: 'HY_TRANSLATE', texts: ['Custom gateway line'], scene: 'webpage', to: 'zh-CN' });
  ok(r.ok && r.results[0] === '自定义译:Custom gateway line' && customReq && customReq.url === 'https://custom-gateway.test/v1/chat/completions' &&
    customReq.init.headers.Authorization === 'Bearer sk-derived-gateway' && customReq.init.headers['X-Jingyi-Provider-Id'] === 'my-gateway',
    '翻译请求走自定义提供商并携带 Provider ID', r);

  setFetch(async (url, init) => {
    customReq = { url, init };
    return resp({ data: [{ id: 'my-gateway-model' }, { id: 'alt-model' }] });
  });
  r = await send({ type: 'HY_MODELS', apiBase: 'https://custom-gateway.test/v1', apiKey: 'sk-derived-gateway', providerId: 'my-gateway' });
  ok(r.ok && r.models.join(',') === 'my-gateway-model,alt-model' && customReq && customReq.url === 'https://custom-gateway.test/v1/models' &&
    customReq.init.headers.Authorization === 'Bearer sk-derived-gateway' && customReq.init.headers['X-Jingyi-Provider-Id'] === 'my-gateway',
    'HY_MODELS 读取自定义提供商模型列表并携带 Provider ID', r);

  setFetch(async (url, init) => {
    customReq = { url, init };
    return resp({ text: '自定义识别文本', duration_ms: 1200 });
  });
  r = await send({ type: 'HY_ASR', audio: WAV_B64, engine: 'api', sourceLang: 'en', session: 'custom-asr' });
  ok(r.ok && r.text === '自定义识别文本' && customReq && customReq.url === 'https://custom-gateway.test/v1/tools/asr' &&
    customReq.init.headers.Authorization === 'Bearer sk-derived-gateway' && customReq.init.headers['X-Jingyi-Provider-Id'] === 'my-gateway',
    'ASR API 请求使用自定义提供商派生凭据并携带 Provider ID', r);

  store[CUSTOM_CRED] = '';
  Object.assign(store.settings, { compatMode: false, thinking: false });
  setFetch(async (url, init) => {
    customReq = { url, init, body: JSON.parse(init.body) };
    return resp({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '正常' } }] });
  });
  r = await send({ type: 'HY_TEST' });
  ok(r.ok && customReq && customReq.init.headers.Authorization === undefined && customReq.init.headers['X-Jingyi-Provider-Id'] === 'my-gateway' &&
    customReq.body.thinking && customReq.body.thinking.type === 'disabled',
    '自定义提供商密钥为空时允许无 Authorization 请求，Provider ID 与 thinking 语义保持正确', customReq && { auth: customReq.init.headers.Authorization, pid: customReq.init.headers['X-Jingyi-Provider-Id'], bodyKeys: Object.keys(customReq.body) });

  delete store[CUSTOM_CRED];
  Object.assign(store.settings, {
    provider: 'custom', customProviders: [], apiBase: 'https://legacy-custom.test/v1', apiKey: 'sk-legacy-custom', model: 'legacy-model', compatMode: true, thinking: false
  });
  resolved = await sandbox.getSettings();
  ok(resolved.provider === 'custom' && resolved.providerId === 'custom' && resolved.providerName === '自定义 OpenAI 兼容接口' &&
    resolved.apiBase === 'https://legacy-custom.test/v1' && resolved.apiKey === 'sk-legacy-custom' && resolved.credentialName === 'jingyi.credential.custom',
    '旧版自定义配置（无 customProviders）兼容读取顶部 apiBase / apiKey', resolved);
  setFetch(async (url, init) => {
    customReq = { url, init, body: JSON.parse(init.body) };
    return resp({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '正常' } }] });
  });
  r = await send({ type: 'HY_TEST' });
  ok(r.ok && customReq && customReq.init.headers.Authorization === 'Bearer sk-legacy-custom' && customReq.init.headers['X-Jingyi-Provider-Id'] === 'custom',
    '旧版自定义配置请求携带 Provider ID=custom 与顶部 apiKey', r);

  Object.assign(store.settings, { provider: 'workbuddy', customProviders: [], apiBase: 'https://bridge-b.test/v1', apiKey: '', model: 'deepseek-v4.1-flash', compatMode: true, thinking: false });
  setFetch(async (url, init) => {
    customReq = { url, init, body: JSON.parse(init.body) };
    return resp({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '正常' } }] });
  });
  r = await send({ type: 'HY_TEST' });
  ok(r.ok && customReq && customReq.init.headers.Authorization === undefined && customReq.init.headers['X-Jingyi-Provider-Id'] === 'workbuddy' && !('thinking' in customReq.body),
    'WorkBuddy 桥接请求携带 Provider ID=workbuddy 且保持无 Key / 兼容模式行为', r);

  store.settings = beforeCustomProviderTests;
  delete store[CUSTOM_CRED];
  delete store['jingyi.credential.custom'];

  console.log('\n[12] HY_OPEN 打开工作台页面');
  r = await send({ type: 'HY_OPEN', page: 'pdf', url: 'https://example.com/a.pdf' });
  ok(r.ok && r.tabId === 2, '打开 PDF 工作台标签页', r);
  r = await send({ type: 'HY_OPEN', page: 'video' });
  ok(r.ok && r.tabId === 2, '打开本地视频字幕工作台标签页', r);
  const videoTab = chrome.tabs.created[chrome.tabs.created.length - 1];
  ok(videoTab && /\/src\/pages\/video\.html$/.test(videoTab.url || ''), 'HY_OPEN 的 video 路由指向本地视频工作台', videoTab && videoTab.url);

  console.log(`\n===== 结果：通过 ${pass} 项，失败 ${fail} 项 =====`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('测试脚本异常', e); process.exit(1); });
