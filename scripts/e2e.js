// 鲸译 · 端到端冒烟测试：真实 Chrome(headless=new) + 本地 Mock LLM/资源服务器
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, execSync } = require('child_process');
const https = require('https');

const ROOT = path.resolve(__dirname, '..');
const PORT = 8890;      // HTTP：静态页 / Mock LLM
const TLS_PORT = 8899;  // HTTPS：仅 /timedtext（SW 强制要求 https）
const CDP_PORT = 9455;
const CHROME = process.env.HY_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'; // 新版 Chrome 品牌版禁止 --load-extension，Edge 可用
const PROFILE = path.join(os.tmpdir(), 'hy-e2e-' + Date.now());
fs.mkdirSync(PROFILE, { recursive: true });

const llmRequests = [];
const asrRequests = [];
const modelRequests = [];
const googleOfficialRequests = [];
const googleWebRequests = [];
let mockDelay = 15;

/* ---------- 最小 PDF 生成 ---------- */
function buildPdf() {
  const c1 = 'BT /F1 24 Tf 72 720 Td (Hello PDF World) Tj ET';
  const c2 = 'BT /F1 14 Tf 72 560 Td (This is the second paragraph for translation testing.) Tj ET';
  const content = c1 + '\n' + c2;
  const objs = [];
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[2] = '<< /Type /Pages /Kids [3 0 R] /Count 1 >>';
  objs[3] = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>';
  objs[4] = '<< /Length ' + Buffer.byteLength(content) + ' >>\nstream\n' + content + '\nendstream';
  objs[5] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  let pdf = '%PDF-1.4\n';
  const offsets = [];
  for (let i = 1; i < objs.length; i++) {
    offsets[i] = Buffer.byteLength(pdf);
    pdf += i + ' 0 obj\n' + objs[i] + '\nendobj\n';
  }
  const xref = Buffer.byteLength(pdf);
  pdf += 'xref\n0 ' + objs.length + '\n0000000000 65535 f \n';
  for (let i = 1; i < objs.length; i++) pdf += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  pdf += 'trailer\n<< /Size ' + objs.length + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  return Buffer.from(pdf, 'latin1');
}

/* ---------- Mock 服务器 ---------- */
function mockLLM(body) {
  const user = body.messages[body.messages.length - 1];
  const content = user && user.content;
  if (Array.isArray(content)) {
    const isManga = /对话气泡/.test(content[0].text);
    return { blocks: [
      { box: [100, 100, 520, 260], original: 'Hello bubble', translation: isManga ? '你好，气泡' : '你好（图片）', kind: isManga ? 'dialogue' : 'title' },
      { box: [520, 500, 900, 720], original: 'WOW', translation: '哇！', kind: 'sfx' }
    ] };
  }
  let items = [];
  try { items = JSON.parse(content).items || []; } catch (e) { /* ignore */ }
  return { items: items.map((it) => ({ i: it.i, t: '译:' + it.t })) };
}

const PNG = fs.readFileSync(path.join(ROOT, 'icons/icon128.png'));

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://' + (req.headers.host || '127.0.0.1'));
  const send = (code, type, body) => { res.writeHead(code, { 'Content-Type': type, 'Access-Control-Allow-Origin': '*' }); res.end(body); };
  if (req.method === 'POST' && u.pathname === '/v1/chat/completions') {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      try {
        const body = JSON.parse(raw);
        llmRequests.push({ url: req.url, body, headers: req.headers });
        const thinking = body.thinking && body.thinking.type === 'enabled';
        const reasoningTruncated = thinking && Number.isFinite(Number(body.max_tokens)) && Number(body.max_tokens) < 1024;
        setTimeout(() => send(200, 'application/json', JSON.stringify({
          id: 'mock', object: 'chat.completion', model: body.model,
          choices: [{
            index: 0,
            message: reasoningTruncated
              ? { role: 'assistant', content: null, reasoning_content: '正在深度思考，但输出预算已被思维链占满……' }
              : { role: 'assistant', content: JSON.stringify(mockLLM(body)) },
            finish_reason: reasoningTruncated ? 'length' : 'stop'
          }]
        })), mockDelay);
      } catch (e) {
        send(400, 'application/json', JSON.stringify({ error: { message: 'bad json' } }));
      }
    });
    return;
  }
  if (req.method === 'POST' && u.pathname === '/v1/tools/asr') {
    const chunks = [];
    req.on('data', (d) => chunks.push(d));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      asrRequests.push({ headers: req.headers, body });
      setTimeout(() => send(200, 'application/json', JSON.stringify({
        request_id: 'asr-mock-' + asrRequests.length,
        text: 'Hello from ASR',
        duration_ms: 6000
      })), mockDelay);
    });
    return;
  }
  if (req.method === 'GET' && u.pathname === '/v1/models') {
    modelRequests.push({ headers: req.headers });
    return send(200, 'application/json', JSON.stringify({
      object: 'list',
      data: [{ id: 'deepseek-v4.1-flash' }, { id: 'auto' }]
    }));
  }
  if (req.method === 'POST' && u.pathname === '/google-official/v2') {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      let body = null;
      try { body = JSON.parse(raw); } catch (e) { /* ignore */ }
      googleOfficialRequests.push({ url: req.url, key: u.searchParams.get('key') || '', body, headers: req.headers });
      if (!u.searchParams.get('key') || u.searchParams.get('key') === 'bad-key') {
        return send(400, 'application/json', JSON.stringify({ error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } }));
      }
      const texts = (body && Array.isArray(body.q)) ? body.q : [];
      return setTimeout(() => send(200, 'application/json', JSON.stringify({
        data: { translations: texts.map((t) => ({ translatedText: '谷歌官方：' + t })) }
      })), mockDelay);
    });
    return;
  }
  if (req.method === 'GET' && u.pathname === '/google-web/translate_a/t') {
    const texts = u.searchParams.getAll('q');
    googleWebRequests.push({ mode: 'batch', url: req.url, texts, params: { client: u.searchParams.get('client'), sl: u.searchParams.get('sl'), tl: u.searchParams.get('tl') } });
    return send(200, 'application/json', JSON.stringify(texts.map((t) => ['谷歌网页：' + t, 'en'])));
  }
  if (req.method === 'POST' && u.pathname === '/google-web/translate_a/single') {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      const form = new URLSearchParams(raw);
      const q = form.get('q') || '';
      googleWebRequests.push({ mode: 'single', url: req.url, texts: [q], params: { client: form.get('client'), sl: form.get('sl'), tl: form.get('tl') } });
      return send(200, 'application/json', JSON.stringify([[['谷歌网页：' + q, q, null, null, 10]], null, 'en']));
    });
    return;
  }
  if (u.pathname === '/test.pdf') return send(200, 'application/pdf', buildPdf());
  if (u.pathname === '/test.png') return send(200, 'image/png', PNG);
  if (u.pathname === '/sample-en.wav') return send(200, 'audio/wav', fs.readFileSync(path.join(ROOT, 'vendor/asr/samples/sample-en.wav')));
  if (u.pathname === '/asr.html') {
    return send(200, 'text/html; charset=utf-8', '<!DOCTYPE html><html><head><meta charset="utf-8"><title>No-caption Video</title></head><body style="margin:0;background:#111"><video id="asrVid" controls playsinline style="display:block;width:960px;height:540px;background:#000"></video></body></html>');
  }
  if (u.pathname === '/timedtext') {
    return send(200, 'application/json', JSON.stringify({ events: [
      { tStartMs: 0, dDurationMs: 2000, segs: [{ utf8: 'Hello' }, { utf8: ' world\n' }] },
      { tStartMs: 2000, dDurationMs: 1500, segs: [{ utf8: 'Second subtitle line' }] },
      { tStartMs: 5000, dDurationMs: 1500, segs: [{ utf8: 'Third line here' }] }
    ] }));
  }
  if (u.pathname === '/page.html') {
    return send(200, 'text/html; charset=utf-8', '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Test Article</title></head><body><article><h1>Hello World</h1><p>This is a test paragraph with enough English text for translation.</p><p>Dynamic content will be added later.</p></article></body></html>');
  }
  if (u.pathname === '/img.html') {
    return send(200, 'text/html; charset=utf-8', '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Image Test</title></head><body style="margin:40px"><h2>Right-click image test</h2><img id="pic" src="/test.png" width="320" height="320" alt="test"><p>Below image text.</p></body></html>');
  }
  if (u.pathname === '/watch') {
    return send(200, 'text/html; charset=utf-8', `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Mock Video - YouTube</title></head><body>
<div id="movie_player" style="position:relative;width:640px;height:360px;background:#000"><video class="html5-main-video" style="width:640px;height:360px"></video></div>
<script>
window.ytInitialPlayerResponse = { videoDetails: { title: 'Mock Video', videoId: 'vid123' }, captions: { playerCaptionsTracklistRenderer: { captionTracks: [
  { name: { simpleText: 'English' }, languageCode: 'en', kind: '', baseUrl: 'https://www.youtube.com:${TLS_PORT}/timedtext?v=vid123&lang=en' },
  { name: { runs: [{ text: 'English (auto-generated)' }] }, languageCode: 'en', kind: 'asr', baseUrl: 'https://www.youtube.com:${TLS_PORT}/timedtext?v=vid123&lang=en&kind=asr' }
] } } };
</script></body></html>`);
  }
  if (u.pathname === '/mail') {
    return send(200, 'text/html; charset=utf-8', '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Inbox - Mock Mail</title></head><body style="font-family:sans-serif;max-width:760px;margin:30px auto"><div role="main"><h2 class="hP">Order confirmation #12345</h2><div class="a3s aiL">Dear customer, your order has been shipped. Please check the tracking link below. Thank you for shopping with us.</div></div></body></html>');
  }
  send(404, 'text/plain', 'not found');
});

/* ---------- HTTPS 字幕服务器（仅 /timedtext） ---------- */
const timedTextJson = JSON.stringify({ events: [
  { tStartMs: 0, dDurationMs: 2000, segs: [{ utf8: 'Hello' }, { utf8: ' world\n' }] },
  { tStartMs: 2000, dDurationMs: 1500, segs: [{ utf8: 'Second subtitle line' }] },
  { tStartMs: 5000, dDurationMs: 1500, segs: [{ utf8: 'Third line here' }] }
] });
function startTlsServer() {
  execSync('openssl req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out cert.pem -days 1 -subj "/CN=www.youtube.com" -addext "subjectAltName=DNS:www.youtube.com,DNS:youtube.com,IP:127.0.0.1"', { cwd: PROFILE, stdio: 'ignore' });
  const tls = https.createServer({ key: fs.readFileSync(path.join(PROFILE, 'key.pem')), cert: fs.readFileSync(path.join(PROFILE, 'cert.pem')) }, (req, res) => {
    const u = new URL(req.url, 'https://www.youtube.com:' + TLS_PORT);
    if (u.pathname === '/timedtext') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(timedTextJson); return; }
    res.writeHead(404); res.end('not found');
  });
  return new Promise((resolve) => tls.listen(TLS_PORT, '127.0.0.1', () => resolve(tls)));
}

/* ---------- CDP ---------- */
async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws connect failed')); });
  let id = 0;
  const pending = new Map();
  const events = { exceptions: [], logs: [] };
  ws.onmessage = (ev) => {
    let msg; try { msg = JSON.parse(ev.data); } catch (e) { return; }
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id); pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message)); else p.resolve(msg.result);
      return;
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails;
      events.exceptions.push((d.exception && d.exception.description) || d.text);
    }
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      events.logs.push(msg.params.args.map((a) => a.value != null ? a.value : (a.description || '')).join(' '));
    }
  };
  const send = (method, params) => new Promise((resolve, reject) => {
    const mid = ++id; pending.set(mid, { resolve, reject });
    ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
  });
  await send('Runtime.enable');
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error('eval: ' + ((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text));
    return r.result.value;
  };
  return { ws, send, evaluate, events, close: () => { try { ws.close(); } catch (e) { /* ignore */ } } };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout, label) {
  const t0 = Date.now();
  let last;
  while (Date.now() - t0 < (timeout || 12000)) {
    try { last = await fn(); if (last) return last; } catch (e) { last = e.message; }
    await sleep(200);
  }
  throw new Error('waitFor timeout: ' + (label || '') + ' (last=' + JSON.stringify(last) + ')');
}

let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? ' → ' + JSON.stringify(extra) : '')); }
}

let EXT_ID = '';

async function getSW() {
  const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
  const sw = list.find((t) => t.type === 'service_worker' && t.url.indexOf('service-worker.js') >= 0);
  if (!sw) return null;
  if (!sw.webSocketDebuggerUrl) return null;
  return sw;
}

async function main() {
  // 将浏览器下载目录指向临时 Profile，避免测试产物写入用户下载目录
  fs.mkdirSync(path.join(PROFILE, 'Default'), { recursive: true });
  fs.mkdirSync(path.join(PROFILE, 'downloads'), { recursive: true });
  fs.writeFileSync(path.join(PROFILE, 'Default', 'Preferences'), JSON.stringify({ download: { default_directory: path.join(PROFILE, 'downloads'), prompt_for_download: false, directory_upgrade: true } }));
  await new Promise((res) => server.listen(PORT, '127.0.0.1', res));
  const tlsServer = await startTlsServer();
  console.log('Mock servers on http:' + PORT + ' https:' + TLS_PORT);

  const args = [
    '--headless=new', '--ignore-certificate-errors', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--no-proxy-server', '--window-size=1280,900',
    '--autoplay-policy=no-user-gesture-required',
    '--remote-debugging-port=' + CDP_PORT,
    '--user-data-dir=' + PROFILE,
    '--disable-extensions-except=' + ROOT,
    '--load-extension=' + ROOT,
    '--host-resolver-rules=MAP mail.google.com 127.0.0.1, MAP www.youtube.com 127.0.0.1, MAP youtube.com 127.0.0.1',
    '--disable-features=LocalNetworkAccessChecks,PrivateNetworkAccessRespectPreflightResults,BlockInsecurePrivateNetworkRequests',
    'about:blank'
  ];
  const chrome = spawn(CHROME, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  let chromeErr = '';
  chrome.stderr.on('data', (d) => { chromeErr += d.toString(); });

  try {
    let swTarget = null;
    await waitFor(async () => { swTarget = await getSW(); return !!swTarget; }, 25000, 'service worker target');
    EXT_ID = new URL(swTarget.url).hostname;
    console.log('Extension ID:', EXT_ID);

    const sw = await connect(swTarget.webSocketDebuggerUrl);
    const swEval = async (expr) => {
      try { return await sw.evaluate(expr); }
      catch (e) {
        const t = await getSW();
        if (!t) throw e;
        return await sw.evaluate(expr);
      }
    };
    const sendToTab = async (urlPart, msg, opts) => swEval(`(async () => {
      const tabs = await chrome.tabs.query({});
      const tab = tabs.find(t => t.url && t.url.indexOf(${JSON.stringify(urlPart)}) >= 0);
      if (!tab) return { error: 'tab not found', urls: tabs.map(t => t.url) };
      try { return await chrome.tabs.sendMessage(tab.id, ${JSON.stringify(msg)}, ${JSON.stringify(opts || {})}); }
      catch (e) { return { error: String((e && e.message) || e) }; }
    })()`);
    const newPage = async (url) => {
      const res = await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?` + encodeURIComponent(url), { method: 'PUT' });
      const t = await res.json();
      const cdp = await connect(t.webSocketDebuggerUrl);
      cdp.targetId = t.id;
      return cdp;
    };
    const extUrl = (p) => 'chrome-extension://' + EXT_ID + '/' + p;
    const US = '\u4e2d\u6587\u4e0d\u5e94\u8be5\u51fa\u73b0'; // 占位避免编码问题

    const allPages = [];
    const track = (p) => { allPages.push(p); return p; };
    const patchSettings = async (patch) => {
      await swEval(`chrome.storage.local.get('settings').then(o => chrome.storage.local.set({ settings: Object.assign({}, o.settings || {}, ${JSON.stringify(patch)}) })).then(() => true)`);
    };
    const setGoogleOverrides = async () => {
      await swEval(`self.__HY_GOOGLE_OFFICIAL_BASE__ = 'http://127.0.0.1:${PORT}/google-official/v2'; self.__HY_GOOGLE_WEB_BASE__ = 'http://127.0.0.1:${PORT}/google-web'; true`);
    };

    console.log('\n[E2E 1] Service Worker 启动');
    let v = await swEval('JSON.stringify({ name: chrome.runtime.getManifest().name, fn: typeof translateTexts, def: typeof normalizeEndpoint })');
    let info = JSON.parse(v);
    ok(info.fn === 'function' && info.def === 'function', 'SW 加载并注册逻辑函数', info);
    ok(/鲸译/.test(info.name), '扩展名称正确');

    console.log('\n[E2E 2] 写入测试设置（指向 Mock API）');
    // 首次加载未打包扩展时，onInstalled 可能稍后才写入默认设置；确认测试设置稳定生效后再继续。
    const testSettingsExpr = `chrome.storage.local.set({ settings: { provider: 'custom', apiBase: 'http://127.0.0.1:${PORT}/v1', apiKey: 'sk-e2e', model: 'deepseek-flash', visionModel: '', asrEngine: 'api', asrLang: 'auto', subtitleEngine: 'ai', googleApiKey: '', targetLang: 'zh-CN', pageStyle: 'border', inlineImageMode: 'image', thinking: false, compatMode: false, temperature: 0.2, batchSize: 16 } }).then(() => true)`;
    let settingsStreak = 0;
    for (let i = 0; i < 10 && settingsStreak < 2; i++) {
      await swEval(testSettingsExpr);
      await sleep(400);
      const saved = JSON.parse(await swEval(`chrome.storage.local.get('settings').then(o => JSON.stringify(o.settings || null))`));
      settingsStreak = (saved && saved.provider === 'custom' && saved.apiKey === 'sk-e2e' && saved.apiBase === `http://127.0.0.1:${PORT}/v1` && saved.model === 'deepseek-flash') ? settingsStreak + 1 : 0;
    }
    if (settingsStreak < 2) throw new Error('测试设置未能稳定写入（可能被首次安装初始化覆盖）');

    console.log('\n[E2E 3] 设置页：回填、测试连接');
    const opt = track(await newPage(extUrl('src/options/options.html')));
    await waitFor(() => opt.evaluate(`document.getElementById('apiKey') && document.getElementById('apiKey').value === 'sk-e2e'`), 30000, 'options fill');
    ok(await opt.evaluate(`document.getElementById('targetLang').options.length`) >= 20, '目标语言下拉已填充');
    ok(await opt.evaluate(`document.getElementById('apiBase').value`) === `http://127.0.0.1:${PORT}/v1`, 'Base URL 回填正确');
    await opt.evaluate(`document.getElementById('btnTest').click(); true`);
    await waitFor(() => opt.evaluate(`document.getElementById('testResult').textContent.indexOf('连接成功') >= 0 || document.getElementById('testResult').textContent.indexOf('失败') >= 0`), 12000, 'test result');
    const testTxt = await opt.evaluate(`document.getElementById('testResult').textContent`);
    ok(/连接成功/.test(testTxt) && /deepseek-flash/.test(testTxt), '测试连接成功并返回模型名', testTxt);
    const lastReq = llmRequests[llmRequests.length - 1];
    ok(lastReq && lastReq.body.model === 'deepseek-flash' && lastReq.body.thinking && lastReq.body.thinking.type === 'disabled', '测试请求携带 deepseek-flash 与 thinking=disabled', lastReq && { model: lastReq.body.model, thinking: lastReq.body.thinking });
    ok(lastReq && lastReq.url === '/v1/chat/completions', '请求路径为 /v1/chat/completions', lastReq && lastReq.url);

    console.log('\n[E2E 3b] 设置页：深度思考模式下测试连接');
    await opt.evaluate(`document.getElementById('testResult').textContent = ''; document.getElementById('thinking').checked = true; document.getElementById('btnTest').click(); true`);
    await waitFor(() => opt.evaluate(`document.getElementById('testResult').textContent.indexOf('连接成功') >= 0 || document.getElementById('testResult').textContent.indexOf('失败') >= 0`), 20000, 'thinking test result');
    const thinkTxt = await opt.evaluate(`document.getElementById('testResult').textContent`);
    ok(/连接成功/.test(thinkTxt), '勾选深度思考后测试连接成功', thinkTxt);
    const thinkReq = llmRequests[llmRequests.length - 1];
    ok(thinkReq && thinkReq.body.thinking && thinkReq.body.thinking.type === 'enabled', '深度思考测试请求携带 thinking=enabled', thinkReq && thinkReq.body.thinking);
    ok(thinkReq && !('max_tokens' in thinkReq.body) && !('temperature' in thinkReq.body), '深度思考测试请求省略 max_tokens 与 temperature', thinkReq && { max_tokens: thinkReq.body.max_tokens, temperature: thinkReq.body.temperature });
    await opt.evaluate(`document.getElementById('testResult').textContent = ''; document.getElementById('thinking').checked = false; document.getElementById('btnTest').click(); true`);
    await waitFor(() => opt.evaluate(`document.getElementById('testResult').textContent.indexOf('连接成功') >= 0 || document.getElementById('testResult').textContent.indexOf('失败') >= 0`), 12000, 'thinking test reset');

    console.log('\n[E2E 3c] 设置页：自定义模型 API 提供商（Provider ID / 显示名称 / OpenAI 兼容协议 / Base URL / API 地址 / API 密钥）');
    const cOpt = track(await newPage(extUrl('src/options/options.html')));
    await waitFor(() => cOpt.evaluate(`document.getElementById('provider') && document.getElementById('provider').value === 'custom' && document.getElementById('apiKey') && document.getElementById('apiKey').value === 'sk-e2e'`), 15000, 'custom provider options ready');
    const cUi = await cOpt.evaluate(`({
      providerId: document.getElementById('providerId').value,
      providerName: document.getElementById('providerName').value,
      protocol: document.getElementById('apiProtocol').value,
      protocolText: document.getElementById('apiProtocol').selectedOptions[0].textContent,
      protocolCount: document.getElementById('apiProtocol').options.length,
      customVisible: !document.getElementById('customFields').classList.contains('hidden'),
      pidHint: document.getElementById('providerIdHint').textContent,
      baseLabel: document.querySelector('label[for="apiBase"]').textContent,
      keyLabel: document.querySelector('label[for="apiKey"]').textContent,
      credHint: document.getElementById('credentialHint').textContent,
      providerOptions: Array.from(document.getElementById('provider').options).map(o => o.value)
    })`);
    ok(cUi.customVisible && cUi.providerId === 'custom' && /自定义/.test(cUi.providerName) && cUi.protocol === 'openai-compatible' && /OpenAI 兼容协议/.test(cUi.protocolText) && cUi.protocolCount === 1,
      '旧版自定义配置回填为自定义提供商，显示 Provider ID / 显示名称 / OpenAI 兼容 API 协议', cUi);
    ok(/以小写字母开头的标识，在请求中唯一标识该提供商，并用于派生凭据名/.test(cUi.pidHint) && /Base URL/.test(cUi.baseLabel) && /API 地址/.test(cUi.baseLabel) && /API 密钥/.test(cUi.keyLabel) && /jingyi\.credential\.custom/.test(cUi.credHint) && cUi.providerOptions.indexOf('custom') >= 0,
      '设置页包含 Provider ID 说明、Base URL / API 地址、API 密钥与派生凭据名提示', cUi);

    await cOpt.evaluate(`document.getElementById('btnAddCustom').click(); true`);
    const cNew = await cOpt.evaluate(`({
      value: document.getElementById('provider').value, pid: document.getElementById('providerId').value,
      name: document.getElementById('providerName').value, base: document.getElementById('apiBase').value, key: document.getElementById('apiKey').value,
      compat: document.getElementById('compatMode').checked, protocol: document.getElementById('apiProtocol').value,
      visible: !document.getElementById('customFields').classList.contains('hidden'), deleteHidden: document.getElementById('btnDeleteCustom').classList.contains('hidden')
    })`);
    ok(cNew.value === '__new__' && cNew.pid === '' && cNew.name === '' && cNew.base === '' && cNew.key === '' && cNew.compat && cNew.protocol === 'openai-compatible' && cNew.visible && cNew.deleteHidden,
      '「新建自定义提供商」打开空白表单并默认使用 OpenAI 兼容协议 / 兼容模式', cNew);

    await cOpt.evaluate(`document.getElementById('btnSave').click(); true`);
    await waitFor(() => cOpt.evaluate(`/Provider ID/.test(document.getElementById('saveMsg').textContent)`), 4000, 'custom missing id validation');
    const cErr1 = await cOpt.evaluate(`document.getElementById('saveMsg').textContent`);
    ok(/请填写 Provider ID/.test(cErr1), '缺少 Provider ID 时保存被拒绝', cErr1);
    await cOpt.evaluate(`(() => {
      document.getElementById('providerId').value = 'Bad_ID';
      document.getElementById('providerName').value = '我的中转站';
      document.getElementById('apiBase').value = 'http://127.0.0.1:${PORT}/v1';
      document.getElementById('apiKey').value = 'sk-custom-gateway';
      document.getElementById('model').value = 'my-gateway-model';
      document.getElementById('btnSave').click();
      return true;
    })()`);
    await waitFor(() => cOpt.evaluate(`/Provider ID 需以小写字母开头/.test(document.getElementById('saveMsg').textContent)`), 4000, 'custom invalid id validation');
    ok(true, '非法 Provider ID（大写 / 下划线）被拒绝并提示规则');
    await cOpt.evaluate(`(() => { const p = document.getElementById('providerId'); p.value = 'custom'; p.dispatchEvent(new Event('input', { bubbles: true })); document.getElementById('btnSave').click(); return true; })()`);
    await waitFor(() => cOpt.evaluate(`/已有提供商使用了/.test(document.getElementById('saveMsg').textContent)`), 4000, 'custom duplicate id validation');
    ok(true, '已有提供商使用的 Provider ID 被拒绝（唯一性校验）');

    await cOpt.evaluate(`(() => {
      const p = document.getElementById('providerId');
      p.value = 'my-gateway'; p.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('providerName').value = '我的中转站';
      document.getElementById('apiBase').value = 'http://127.0.0.1:${PORT}/v1';
      document.getElementById('apiKey').value = 'sk-custom-gateway';
      document.getElementById('model').value = 'my-gateway-model';
      document.getElementById('btnSave').click();
      return true;
    })()`);
    await waitFor(() => cOpt.evaluate(`document.getElementById('saveMsg').textContent.indexOf('已保存') >= 0 && document.getElementById('provider').value === 'my-gateway'`), 6000, 'custom save');
    ok(true, '保存自定义提供商成功并自动切换为当前提供商');
    const cStored = JSON.parse(await swEval(`chrome.storage.local.get(null).then(o => JSON.stringify({ settings: o.settings, cred: o['jingyi.credential.my-gateway'], legacyCred: o['jingyi.credential.custom'] }))`));
    const cpEntry = (cStored.settings.customProviders || []).find((p) => p.id === 'my-gateway');
    ok(cStored.settings.provider === 'my-gateway' && cpEntry && cpEntry.name === '我的中转站' && cpEntry.protocol === 'openai-compatible' && cpEntry.baseUrl === `http://127.0.0.1:${PORT}/v1` && !('apiKey' in cpEntry) && cStored.cred === 'sk-custom-gateway' && cStored.legacyCred === 'sk-e2e',
      '自定义提供商配置、派生凭据名与旧提供商凭据分别保存', cStored);

    await cOpt.evaluate(`document.getElementById('btnTest').click(); true`);
    await waitFor(() => cOpt.evaluate(`document.getElementById('testResult').textContent.indexOf('连接成功') >= 0 || document.getElementById('testResult').textContent.indexOf('失败') >= 0`), 12000, 'custom test result');
    const cTestTxt = await cOpt.evaluate(`document.getElementById('testResult').textContent`);
    const cReq = llmRequests[llmRequests.length - 1];
    ok(/连接成功/.test(cTestTxt) && /my-gateway-model/.test(cTestTxt), '自定义提供商测试连接成功', cTestTxt);
    ok(cReq && cReq.url === '/v1/chat/completions' && cReq.headers.authorization === 'Bearer sk-custom-gateway' && cReq.headers['x-jingyi-provider-id'] === 'my-gateway' && cReq.body.model === 'my-gateway-model' && !('thinking' in cReq.body),
      '自定义提供商请求携带派生凭据、X-Jingyi-Provider-Id 与 OpenAI 兼容字段', cReq && { url: cReq.url, auth: cReq.headers.authorization, pid: cReq.headers['x-jingyi-provider-id'], model: cReq.body.model, keys: Object.keys(cReq.body) });

    await cOpt.evaluate(`document.getElementById('btnModels').click(); true`);
    await waitFor(() => cOpt.evaluate(`document.getElementById('modelPick').options.length === 3 && !document.getElementById('modelPick').classList.contains('hidden')`), 8000, 'custom model list');
    const cModelReq = modelRequests[modelRequests.length - 1];
    ok(cModelReq && cModelReq.headers.authorization === 'Bearer sk-custom-gateway' && cModelReq.headers['x-jingyi-provider-id'] === 'my-gateway', '「读取模型列表」携带自定义提供商凭据与 Provider ID', cModelReq && cModelReq.headers);

    await cOpt.evaluate(`(() => { const p = document.getElementById('provider'); p.value = 'custom'; p.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
    const cSwitch = await cOpt.evaluate(`({ pid: document.getElementById('providerId').value, name: document.getElementById('providerName').value, key: document.getElementById('apiKey').value, base: document.getElementById('apiBase').value })`);
    ok(cSwitch.pid === 'custom' && /自定义/.test(cSwitch.name) && cSwitch.key === 'sk-e2e' && cSwitch.base === `http://127.0.0.1:${PORT}/v1`, '切换回旧自定义提供商时回填各自的 Base URL 与 API 密钥', cSwitch);
    await cOpt.evaluate(`(() => { const p = document.getElementById('provider'); p.value = 'my-gateway'; p.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
    const cBack = await cOpt.evaluate(`({ pid: document.getElementById('providerId').value, name: document.getElementById('providerName').value, key: document.getElementById('apiKey').value, model: document.getElementById('model').value })`);
    ok(cBack.pid === 'my-gateway' && cBack.name === '我的中转站' && cBack.key === 'sk-custom-gateway' && cBack.model === 'my-gateway-model', '多个自定义提供商的密钥互不串用，切换时正确回填', cBack);

    await cOpt.evaluate(`(() => { const p = document.getElementById('provider'); p.value = 'workbuddy'; p.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
    const cWbIso = await cOpt.evaluate(`({ key: document.getElementById('apiKey').value, base: document.getElementById('apiBase').value, hidden: document.getElementById('customFields').classList.contains('hidden') })`);
    ok(cWbIso.key === '' && /8787\/v1/.test(cWbIso.base) && cWbIso.hidden, '切换到 WorkBuddy 不会把自定义提供商的密钥带入桥接请求', cWbIso);
    await cOpt.evaluate(`(() => { const p = document.getElementById('provider'); p.value = 'my-gateway'; p.dispatchEvent(new Event('change', { bubbles: true })); document.getElementById('model').value = 'my-gateway-model'; return true; })()`);
    const cBackAgain = await cOpt.evaluate(`({ key: document.getElementById('apiKey').value, name: document.getElementById('providerName').value })`);
    ok(cBackAgain.key === 'sk-custom-gateway' && cBackAgain.name === '我的中转站', '从 WorkBuddy 切回自定义提供商时恢复其显示名称与派生凭据', cBackAgain);

    const cPop = track(await newPage(extUrl('src/popup/popup.html')));
    await waitFor(() => cPop.evaluate(`document.getElementById('sModel') && document.getElementById('sModel').textContent.indexOf('my-gateway-model') >= 0`), 8000, 'custom popup status');
    const cPopInfo = await cPop.evaluate(`({ model: document.getElementById('sModel').textContent, warnHidden: document.getElementById('keyWarn').classList.contains('hidden') })`);
    ok(/我的中转站/.test(cPopInfo.model) && /my-gateway-model/.test(cPopInfo.model) && cPopInfo.warnHidden, '弹窗显示自定义提供商显示名称与模型，并按派生凭据隐藏 Key 警告', cPopInfo);

    await cOpt.send('Page.bringToFront');
    await cOpt.evaluate(`(() => {
      const p = document.getElementById('providerId');
      p.value = 'my-gateway-2'; p.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('providerName').value = '我的中转站 2';
      document.getElementById('btnSave').click();
      return true;
    })()`);
    await waitFor(() => cOpt.evaluate(`document.getElementById('provider').value === 'my-gateway-2' && document.getElementById('saveMsg').textContent.indexOf('已保存') >= 0`), 6000, 'custom rename save');
    const cRenamed = JSON.parse(await swEval(`chrome.storage.local.get(null).then(o => JSON.stringify({ settings: o.settings, oldCred: o['jingyi.credential.my-gateway'], newCred: o['jingyi.credential.my-gateway-2'] }))`));
    ok(cRenamed.settings.provider === 'my-gateway-2' && cRenamed.newCred === 'sk-custom-gateway' && cRenamed.oldCred === undefined && !(cRenamed.settings.customProviders || []).some((p) => p.id === 'my-gateway'),
      '修改 Provider ID 会迁移派生凭据名并更新请求标识', cRenamed);
    await cOpt.evaluate(`document.getElementById('testResult').textContent = ''; document.getElementById('btnTest').click(); true`);
    await waitFor(() => cOpt.evaluate(`document.getElementById('testResult').textContent.indexOf('连接成功') >= 0 || document.getElementById('testResult').textContent.indexOf('失败') >= 0`), 12000, 'renamed custom test result');
    const cRenamedReq = llmRequests[llmRequests.length - 1];
    ok(cRenamedReq && cRenamedReq.headers.authorization === 'Bearer sk-custom-gateway' && cRenamedReq.headers['x-jingyi-provider-id'] === 'my-gateway-2',
      '改名后的自定义提供商使用新的 Provider ID 与迁移后的派生凭据请求', cRenamedReq && cRenamedReq.headers);

    await cOpt.evaluate(`document.getElementById('btnDeleteCustom').click(); true`);
    await waitFor(() => cOpt.evaluate(`document.getElementById('provider').value === 'deepseek'`), 8000, 'custom delete');
    const cDeleted = JSON.parse(await swEval(`chrome.storage.local.get(null).then(o => JSON.stringify({ settings: o.settings, newCred: o['jingyi.credential.my-gateway-2'], legacyCred: o['jingyi.credential.custom'] }))`));
    ok(cDeleted.settings.provider === 'deepseek' && !(cDeleted.settings.customProviders || []).some((p) => p.id === 'my-gateway-2') && cDeleted.newCred === undefined && cDeleted.legacyCred === 'sk-e2e',
      '删除自定义提供商后移除其配置与派生凭据，其他提供商不受影响', cDeleted);

    // 恢复后续测试依赖的旧版自定义配置
    await swEval(`chrome.storage.local.remove(['jingyi.credential.my-gateway', 'jingyi.credential.my-gateway-2']).then(() => chrome.storage.local.set({ settings: { provider: 'custom', apiBase: 'http://127.0.0.1:${PORT}/v1', apiKey: 'sk-e2e', model: 'deepseek-flash', visionModel: '', asrEngine: 'api', asrLang: 'auto', subtitleEngine: 'ai', googleApiKey: '', targetLang: 'zh-CN', pageStyle: 'border', inlineImageMode: 'image', thinking: false, compatMode: false, temperature: 0.2, batchSize: 16, customProviders: [] } })).then(() => true)`);

    console.log('\n[E2E 4] 弹窗：状态显示与快速翻译');
    const pop = track(await newPage(extUrl('src/popup/popup.html')));
    await waitFor(() => pop.evaluate(`document.getElementById('sModel') && document.getElementById('sModel').textContent.indexOf('deepseek-flash') >= 0`), 8000, 'popup status');
    ok(await pop.evaluate(`document.getElementById('keyWarn').classList.contains('hidden')`), '配置 Key 后隐藏警告条');
    ok(await pop.evaluate(`!!document.getElementById('btnLocalVideo') && !document.getElementById('btnLocalVideo').disabled`), '弹窗显示本地视频字幕入口');
    ok(await pop.evaluate(`document.getElementById('sAsr') && document.getElementById('sAsr').textContent === 'API 接入（/v1/tools/asr）' && /按音频时长计费/.test(document.getElementById('asrHint').textContent)`), '弹窗状态显示默认 ASR 接入为 API');
    ok(await pop.evaluate(`document.getElementById('sSubtitle') && document.getElementById('sSubtitle').textContent === '当前 AI 模型'`), '弹窗状态显示视频字幕翻译引擎');
    await pop.evaluate(`document.getElementById('qInput').value = 'Hello popup translator'; document.getElementById('btnQuick').click(); true`);
    await waitFor(() => pop.evaluate(`document.getElementById('qResultText').textContent.indexOf('译:Hello popup translator') >= 0`), 12000, 'popup quick translate');
    ok(true, '弹窗快速翻译返回译文');
    await pop.evaluate(`document.getElementById('btnCopy').click(); true`).catch(() => {});

    console.log('\n[E2E 5] 网页翻译：整页双语 + 划词 + 恢复');
    const page = track(await newPage(`http://127.0.0.1:${PORT}/page.html`));
    await waitFor(() => page.evaluate(`document.readyState === 'complete' && !!document.querySelector('h1')`), 10000, 'page load');
    await sleep(700);
    let res = await sendToTab('/page.html', { type: 'HY_CMD', cmd: 'toggle-page' });
    ok(res && res.ok && res.active === true, 'toggle-page 返回 active=true', res);
    await waitFor(() => page.evaluate(`document.querySelectorAll('[data-hy="tr"]').length >= 2`), 15000, 'page translations');
    const trTexts = await page.evaluate(`Array.from(document.querySelectorAll('[data-hy="tr"]')).map(e => e.textContent)`);
    ok(trTexts.some((t) => t.indexOf('译:Hello World') >= 0), '标题译文已插入', trTexts);
    ok(trTexts.some((t) => t.indexOf('译:This is a test paragraph') >= 0), '段落译文已插入', trTexts);
    const styleAttr = await page.evaluate(`document.documentElement.getAttribute('data-hy-style')`);
    ok(styleAttr === 'border', '译文样式属性 data-hy-style=border', styleAttr);

    // 划词翻译（隔离世界与页面共享 DOM selection，通过后台转发 HY_CMD）
    await page.evaluate(`(() => { const h = document.querySelector('h1'); const r = document.createRange(); r.selectNodeContents(h); const s = window.getSelection(); s.removeAllRanges(); s.addRange(r); return true; })()`);
    res = await sendToTab('/page.html', { type: 'HY_CMD', cmd: 'translate-selection' });
    await waitFor(() => page.evaluate(`!!document.querySelector('.hy-card') && document.querySelector('.hy-card').textContent.indexOf('译:Hello World') >= 0`), 10000, 'selection card');
    ok(true, '划词翻译卡片显示译文');
    await page.evaluate(`document.querySelector('.hy-card .hy-icon-btn').click(); true`);

    // 恢复
    res = await sendToTab('/page.html', { type: 'HY_CMD', cmd: 'toggle-page' });
    ok(res && res.ok && res.active === false, '再次 toggle 恢复原页面', res);
    await sleep(300);
    ok(await page.evaluate(`document.querySelectorAll('[data-hy="tr"]').length === 0`), '恢复后译文节点被移除');
    ok(await page.evaluate(`document.querySelector('h1').textContent === 'Hello World'`), '恢复后原文完整');

    // 动态内容：翻页后新增段落自动翻译
    res = await sendToTab('/page.html', { type: 'HY_CMD', cmd: 'translate-page' });
    await waitFor(() => page.evaluate(`document.querySelectorAll('[data-hy="tr"]').length >= 2`), 15000, 'page translations 2');
    await page.evaluate(`(() => { const p = document.createElement('p'); p.id = 'dyn'; p.textContent = 'Dynamically injected paragraph for observation.'; document.querySelector('article').appendChild(p); return true; })()`);
    await waitFor(() => page.evaluate(`(() => { const t = document.querySelector('#dyn [data-hy="tr"]'); return t && t.textContent.indexOf('译:Dynamically injected') >= 0; })()`), 15000, 'dynamic translation');
    ok(true, 'MutationObserver 自动翻译动态新增段落');
    await sendToTab('/page.html', { type: 'HY_CMD', cmd: 'restore-page' });

    console.log('\n[E2E 6] 页面内图片 / 漫画覆盖翻译');
    const imgPage = track(await newPage(`http://127.0.0.1:${PORT}/img.html`));
    await waitFor(() => imgPage.evaluate(`document.readyState === 'complete' && document.getElementById('pic') && document.getElementById('pic').complete && document.getElementById('pic').naturalWidth > 0`), 10000, 'img page');
    await sleep(600);
    res = await sendToTab('/img.html', { type: 'HY_CMD', cmd: 'translate-image', srcUrl: `http://127.0.0.1:${PORT}/test.png` });
    await waitFor(() => imgPage.evaluate(`document.querySelectorAll('.hy-img-layer .hy-img-block').length === 2`), 15000, 'image overlay blocks');
    let imgTexts = await imgPage.evaluate(`Array.from(document.querySelectorAll('.hy-img-block .hy-img-text')).map(e => e.textContent)`);
    ok(imgTexts.indexOf('你好（图片）') >= 0 && imgTexts.indexOf('哇！') >= 0, '图片模式译文覆盖层渲染', imgTexts);
    const layerBox = await imgPage.evaluate(`(() => { const l = document.querySelector('.hy-img-layer'), i = document.getElementById('pic'); const a = l.getBoundingClientRect(), b = i.getBoundingClientRect(); return { dl: Math.round(a.left - b.left), dt: Math.round(a.top - b.top), dw: Math.round(a.width - b.width), dh: Math.round(a.height - b.height) }; })()`);
    ok(Math.abs(layerBox.dl) <= 1 && Math.abs(layerBox.dt) <= 1 && Math.abs(layerBox.dw) <= 1 && Math.abs(layerBox.dh) <= 1, '覆盖层与图片位置尺寸对齐', layerBox);
    await imgPage.evaluate(`Array.from(document.querySelectorAll('.hy-img-toolbar .hy-mini-btn')).find(b => b.textContent === '显示原文').click(); true`);
    ok(await imgPage.evaluate(`document.querySelector('.hy-img-layer').getAttribute('data-view') === 'original'`), '切换为显示原文');
    await imgPage.evaluate(`Array.from(document.querySelectorAll('.hy-img-toolbar .hy-mini-btn')).find(b => b.textContent === '改按漫画识别').click(); true`);
    await waitFor(() => imgPage.evaluate(`Array.from(document.querySelectorAll('.hy-img-text')).some(e => e.textContent === '你好，气泡')`), 15000, 'manga mode overlay');
    ok(await imgPage.evaluate(`document.querySelector('.hy-img-layer .hy-img-tag').textContent === '漫画翻译'`), '切换为漫画模式重译成功');
    await imgPage.evaluate(`Array.from(document.querySelectorAll('.hy-img-toolbar .hy-mini-btn')).find(b => b.textContent === '关闭').click(); true`);
    ok(await imgPage.evaluate(`!document.querySelector('.hy-img-layer')`), '关闭覆盖层');

    console.log('\n[E2E 7] 邮件翻译（模拟 Gmail 页面）');
    const mailPage = track(await newPage(`http://mail.google.com:${PORT}/mail`));
    await waitFor(() => mailPage.evaluate(`document.readyState === 'complete' && !!document.querySelector('.hy-fab')`), 10000, 'mail fab');
    ok(true, '邮件页右下角「译邮件」按钮已注入');
    await mailPage.evaluate(`document.querySelector('.hy-fab').click(); true`);
    await waitFor(() => mailPage.evaluate(`document.querySelectorAll('[data-hy="mail-tr"]').length >= 2 && document.querySelector('.hy-mail-tr-body').textContent.indexOf('译:') >= 0`), 15000, 'mail translations');
    const mailCards = await mailPage.evaluate(`Array.from(document.querySelectorAll('[data-hy="mail-tr"]')).map(c => ({ head: c.querySelector('.hy-mail-tr-head span').textContent, body: c.querySelector('.hy-mail-tr-body').textContent }))`);
    ok(mailCards.length === 2 && mailCards.some((c) => c.head.indexOf('主题') >= 0 && c.body.indexOf('译:Order confirmation') >= 0), '主题与正文均已翻译', mailCards);
    ok(mailCards.some((c) => c.body.indexOf('译:Dear customer') >= 0), '正文译文卡片内容正确', mailCards);
    await mailPage.evaluate(`document.querySelector('.hy-fab').click(); true`);
    await sleep(300);
    ok(await mailPage.evaluate(`document.querySelectorAll('[data-hy="mail-tr"]').length === 0`), '收起译文移除全部卡片');
    ok(await mailPage.evaluate(`document.querySelector('.hy-fab-label').textContent === '译邮件'`), '按钮恢复为「译邮件」');

    console.log('\n[E2E 8] YouTube 双语字幕面板：轨道、下载、实时覆盖');
    const yt = track(await newPage(`http://www.youtube.com:${PORT}/watch?v=vid123`));
    await waitFor(() => yt.evaluate(`document.readyState === 'complete' && !!document.getElementById('movie_player')`), 10000, 'yt load');
    await sleep(800);
    res = await sendToTab('www.youtube.com', { type: 'HY_CMD', cmd: 'open-yt-panel' });
    ok(res && res.ok, '打开字幕面板消息成功', res);
    await waitFor(() => yt.evaluate(`!!document.querySelector('.hy-yt-panel') && document.querySelectorAll('.hy-yt-panel select')[0].options.length === 2`), 12000, 'yt tracks');
    const trackOpts = await yt.evaluate(`Array.from(document.querySelectorAll('.hy-yt-panel select')[0].options).map(o => o.textContent)`);
    ok(trackOpts[0].indexOf('English') >= 0 && trackOpts[1].indexOf('自动生成') >= 0, '字幕轨道读取并展示', trackOpts);
    await yt.evaluate(`document.querySelector('.hy-yt-panel .hy-yt-btn.primary').click(); true`);
    await waitFor(() => yt.evaluate(`document.querySelector('.hy-yt-status').textContent.indexOf('已开始下载') >= 0 || document.querySelector('.hy-yt-status').textContent.indexOf('失败') >= 0`), 20000, 'yt download');
    const ytStatus = await yt.evaluate(`document.querySelector('.hy-yt-status').textContent`);
    ok(/已开始下载/.test(ytStatus) && /bilingual\.srt/.test(ytStatus), '双语 SRT 生成并触发下载', ytStatus);
    // 校验字幕场景提示词（场景说明位于 system 消息中）
    const subPrompt = llmRequests.some((r) => { const sys = r.body.messages[0] && r.body.messages[0].content; return typeof sys === 'string' && sys.indexOf('视频字幕条目') >= 0; });
    ok(subPrompt, '字幕翻译使用 subtitle 场景提示词');
    const dlFiles = JSON.parse(await swEval("chrome.downloads.search({ limit: 10 }).then(a => JSON.stringify(a.map(x => x.filename)))"));
    ok(dlFiles.some((f) => /Mock Video\.en-zh-CN\.bilingual( \(\d+\))?\.srt$/.test(f)), '下载文件名包含标题/语言/字幕类型并保存为 .srt', dlFiles);
    ok(dlFiles.every((f) => f.indexOf(PROFILE) >= 0), '下载文件位于测试 Profile 的下载目录（不污染用户目录）', dlFiles);

    // 实时双语覆盖
    await yt.evaluate(`document.querySelector('.hy-yt-toggle input').click(); true`);
    await waitFor(() => yt.evaluate(`!!document.querySelector('#movie_player .hy-yt-overlay') && document.querySelector('.hy-yt-tr').classList.contains('show')`), 12000, 'yt overlay');
    const ovTexts = await yt.evaluate(`({ o: document.querySelector('.hy-yt-orig').textContent, t: document.querySelector('.hy-yt-tr').textContent })`);
    ok(ovTexts.o === 'Hello world' && ovTexts.t === '译:Hello world', '实时双语字幕覆盖显示首条字幕与译文', ovTexts);

    console.log('\n[E2E 9] PDF 翻译工作台：加载、提取、翻译、覆盖、原文切换');
    const pdf = track(await newPage(extUrl('src/pages/pdf.html') + '?url=' + encodeURIComponent(`http://127.0.0.1:${PORT}/test.pdf`)));
    await waitFor(() => pdf.evaluate(`typeof pdfjsLib === 'object'`), 10000, 'pdfjs loaded');
    await waitFor(() => pdf.evaluate(`document.querySelectorAll('.pdf-page').length === 1 && document.getElementById('btnTranslate').disabled === false`), 20000, 'pdf pages built');
    ok(true, 'PDF 加载并构建页面');
    await waitFor(() => pdf.evaluate(`(() => { const c = document.querySelector('.pdf-page canvas'); return c && c.width > 100; })()`), 15000, 'pdf canvas render');
    ok(true, 'pdf.js 渲染 canvas 成功');
    await pdf.evaluate(`document.getElementById('btnTranslate').click(); true`);
    await waitFor(() => pdf.evaluate(`document.querySelectorAll('.pdf-block').length >= 2 || /失败/.test(document.getElementById('toast').textContent)`), 25000, 'pdf translated');
    const pdfBlocks = await pdf.evaluate(`Array.from(document.querySelectorAll('.pdf-block')).map(e => ({ t: e.textContent, l: e.style.left, w: e.style.width, fs: e.style.fontSize }))`);
    ok(pdfBlocks.length === 2, 'PDF 提取出 2 个段落并生成覆盖块', pdfBlocks);
    ok(pdfBlocks.some((b) => b.t.indexOf('译:Hello PDF World') >= 0), '标题段译文正确', pdfBlocks);
    ok(pdfBlocks.some((b) => /译:This is the second paragraph/.test(b.t)), '正文段译文正确（多行合并为段）', pdfBlocks);
    ok(pdfBlocks.every((b) => parseFloat(b.l) >= 0 && parseFloat(b.w) > 10 && parseFloat(b.fs) >= 5), '覆盖块定位与字号已计算', pdfBlocks);
    await pdf.evaluate(`document.getElementById('btnViewOrig').click(); true`);
    ok(await pdf.evaluate(`document.body.classList.contains('view-orig')`), '切换「原文」隐藏译文覆盖');
    await pdf.evaluate(`document.getElementById('btnViewTr').click(); true`);
    ok(await pdf.evaluate(`!document.body.classList.contains('view-orig')`), '切换「译文」恢复覆盖');
    await pdf.evaluate(`document.getElementById('btnZoomIn').click(); true`);
    await sleep(400);
    ok(await pdf.evaluate(`document.getElementById('zoomLabel').textContent === '165%'`), '放大后缩放标签更新为 165%', await pdf.evaluate(`document.getElementById('zoomLabel').textContent`));

    console.log('\n[E2E 10] 图片 / 漫画工作台：网址加载、图片模式、漫画模式、导出');
    const img = track(await newPage(extUrl('src/pages/image.html') + '?url=' + encodeURIComponent(`http://127.0.0.1:${PORT}/test.png`)));
    await waitFor(() => img.evaluate(`!document.getElementById('workspace').classList.contains('hidden') && document.getElementById('previewImg').naturalWidth > 0`), 15000, 'studio image load');
    ok(true, '图片工作台通过网址加载图片');
    ok(await img.evaluate(`document.getElementById('btnTranslate').disabled === false`), '加载后翻译按钮可用');
    await img.evaluate(`document.getElementById('btnTranslate').click(); true`);
    await waitFor(() => img.evaluate(`document.querySelectorAll('.st-block').length === 2 || /失败/.test(document.getElementById('toast').textContent)`), 18000, 'studio translated');
    let stTexts = await img.evaluate(`Array.from(document.querySelectorAll('.st-block .st-text')).map(e => e.textContent)`);
    ok(stTexts.indexOf('你好（图片）') >= 0 && stTexts.indexOf('哇！') >= 0, '图片模式译文块渲染', stTexts);
    ok(await img.evaluate(`document.getElementById('btnExport').disabled === false && document.getElementById('btnCopy').disabled === false`), '翻译后导出/复制按钮启用');
    await img.evaluate(`document.querySelectorAll('#modeGroup .seg')[1].click(); true`);
    await img.evaluate(`document.getElementById('btnTranslate').click(); true`);
    await waitFor(() => img.evaluate(`Array.from(document.querySelectorAll('.st-text')).some(e => e.textContent === '你好，气泡')`), 18000, 'studio manga result');
    ok(true, '漫画模式重译成功');
    await img.evaluate(`document.getElementById('btnView').click(); true`);
    ok(await img.evaluate(`document.getElementById('imgWrap').getAttribute('data-view') === 'orig'`), '切换显示原文');
    await img.evaluate(`document.getElementById('btnExport').click(); true`);
    await waitFor(() => img.evaluate(`document.getElementById('toast').textContent.indexOf('已导出') >= 0 || document.getElementById('toast').textContent.indexOf('失败') >= 0`), 8000, 'export toast');
    const expToast = await img.evaluate(`document.getElementById('toast').textContent`);
    ok(/已导出译文图片/.test(expToast), '导出译文 PNG 成功', expToast);

    console.log('\n[E2E 10b] 无字幕视频音轨识别：音频分片 → ASR → 翻译 → 原生双语字幕');
    await setGoogleOverrides();
    await patchSettings({ subtitleEngine: 'google-official', googleApiKey: 'g-official-e2e' });
    const asrTrExpected = '谷歌官方：Hello from ASR';
    const asrPage = track(await newPage(`http://127.0.0.1:${PORT}/asr.html`));
    await waitFor(() => asrPage.evaluate(`document.readyState === 'complete' && !!document.getElementById('asrVid')`), 10000, 'asr page');
    await waitFor(async () => {
      const r = await sendToTab('/asr.html', { type: 'HY_CMD', cmd: 'get-page-state' });
      return r && r.ok;
    }, 10000, 'asr content scripts ready');
    const asrSetup = await asrPage.evaluate(`(async () => {
      const v = document.getElementById('asrVid');
      const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 360;
      const ctx = canvas.getContext('2d'); let hue = 0;
      const paint = setInterval(() => {
        ctx.fillStyle = 'hsl(' + (hue++ % 360) + ',70%,45%)'; ctx.fillRect(0, 0, 640, 360);
        ctx.fillStyle = '#fff'; ctx.font = '600 28px sans-serif'; ctx.fillText('No-caption video', 150, 190);
      }, 50);
      const ac = new AudioContext();
      const osc = ac.createOscillator(); osc.frequency.value = 330;
      const gain = ac.createGain(); gain.gain.value = 0.25;
      const dst = ac.createMediaStreamDestination();
      osc.connect(gain); gain.connect(dst); osc.start();
      await ac.resume();
      const stream = new MediaStream([...canvas.captureStream(25).getVideoTracks(), ...dst.stream.getAudioTracks()]);
      v.srcObject = stream;
      await v.play();
      await new Promise((r) => setTimeout(r, 500));
      window.__asrProbe = { ac, osc, paint, stream };
      return { playing: !v.paused, audioTracks: stream.getAudioTracks().length, sampleRate: ac.sampleRate, currentTime: v.currentTime };
    })()`);
    ok(asrSetup.playing && asrSetup.audioTracks > 0, '合成无字幕视频已播放并带音轨', asrSetup);
    await swEval(`(async () => {
      const tabs = await chrome.tabs.query({});
      const t = tabs.find(x => x.url && x.url.indexOf('/asr.html') >= 0);
      if (!t) return false;
      await chrome.tabs.update(t.id, { active: true });
      return true;
    })()`);
    await swEval(`chrome.tabs.create({ url: chrome.runtime.getURL('src/popup/popup.html'), active: false }).then(() => true)`);
    let asrPopupTarget = null;
    await waitFor(async () => {
      const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
      asrPopupTarget = list.find((t) => t.type === 'page' && t.url === extUrl('src/popup/popup.html'));
      return !!asrPopupTarget;
    }, 8000, 'asr popup target');
    const asrPopup = track(await connect(asrPopupTarget.webSocketDebuggerUrl));
    await waitFor(() => asrPopup.evaluate(`(() => {
      const model = document.getElementById('sModel');
      return !!model && model.textContent.indexOf('deepseek-flash') >= 0 &&
        !document.getElementById('btnAsr').disabled && document.getElementById('btnYt').disabled;
    })()`), 10000, 'asr popup ready');
    await asrPopup.evaluate(`document.getElementById('btnAsr').click(); true`);
    await waitFor(() => asrPage.evaluate(`!!document.querySelector('.hy-vasr-bar')`), 10000, 'asr bar from popup');
    ok(true, '弹窗「视频音轨识别」按钮可启动识别');
    let asrCueInfo = null;
    await waitFor(async () => {
      const info = await asrPage.evaluate(`(() => {
        const v = document.getElementById('asrVid');
        const t = Array.from(v.textTracks).find(x => x.label === '鲸译 · 音轨识别');
        if (!t) return null;
        const cues = Array.from(t.cues || []);
        const active = t.activeCues ? Array.from(t.activeCues) : [];
        const c = active[0] || cues[cues.length - 1];
        return { mode: t.mode, cueCount: cues.length, activeCount: active.length, text: c ? c.text : '', currentTime: v.currentTime };
      })()`);
      if (info && info.text.indexOf('Hello from ASR') >= 0 && info.text.indexOf(asrTrExpected) >= 0) { asrCueInfo = info; return true; }
      return false;
    }, 25000, 'ASR bilingual cue');
    ok(!!asrCueInfo && /Hello from ASR/.test(asrCueInfo.text) && asrCueInfo.text.indexOf(asrTrExpected) >= 0 && asrCueInfo.text.indexOf('译:Hello from ASR') < 0, '无字幕视频生成原文 + Google 官方译文双语字幕', asrCueInfo);
    ok(!!asrCueInfo && asrCueInfo.mode === 'showing' && asrCueInfo.activeCount > 0, '双语字幕通过原生 TextTrack 覆盖在视频画面上', asrCueInfo);
    const gLiveReq = googleOfficialRequests.find((x) => x.key === 'g-official-e2e');
    ok(!!gLiveReq && gLiveReq.body && Array.isArray(gLiveReq.body.q) && gLiveReq.body.q.indexOf('Hello from ASR') >= 0 && gLiveReq.body.target === 'zh-CN',
      '网页视频音轨识别字幕翻译走 Google 官方 API', gLiveReq && { key: gLiveReq.key, q: gLiveReq.body && gLiveReq.body.q, target: gLiveReq.body && gLiveReq.body.target });
    ok(asrRequests.length >= 1, 'DeepSeek ASR 接口收到音频分片', asrRequests.length);
    const ar = asrRequests[0];
    ok(ar && /^Bearer sk-e2e$/.test(ar.headers.authorization || ''), 'ASR 请求携带 Authorization', ar && ar.headers.authorization);
    ok(ar && /^multipart\/form-data/i.test(ar.headers['content-type'] || '') && /filename="audio\.wav"/.test(ar.body.toString('latin1')), 'ASR 以 multipart/form-data 上传 audio.wav');
    let wavInfo = null;
    if (ar) {
      const riffIdx = ar.body.indexOf('RIFF');
      if (riffIdx >= 0 && riffIdx + 44 <= ar.body.length) {
        wavInfo = {
          sampleRate: ar.body.readUInt32LE(riffIdx + 24),
          channels: ar.body.readUInt16LE(riffIdx + 22),
          bits: ar.body.readUInt16LE(riffIdx + 34),
          bodyBytes: ar.body.length
        };
      }
    }
    ok(!!wavInfo && wavInfo.sampleRate === 16000 && wavInfo.channels === 1 && wavInfo.bits === 16, '音频编码为 16kHz 单声道 16-bit PCM WAV', wavInfo);
    ok(await asrPage.evaluate(`!!document.querySelector('.hy-vasr-bar') && document.querySelector('.hy-vasr-status').textContent.indexOf('音轨识别') >= 0`), '页面底部显示音轨识别状态条');
    ok(await asrPage.evaluate(`!document.getElementById('asrVid').paused`), '开启音轨识别不影响视频正常播放');
    await asrPage.evaluate(`document.querySelector('.hy-vasr-stop').click(); true`);
    await waitFor(() => asrPage.evaluate(`!document.querySelector('.hy-vasr-bar')`), 5000, 'asr bar removed');
    const asrAfter = await asrPage.evaluate(`(() => {
      const v = document.getElementById('asrVid');
      const t = Array.from(v.textTracks).find(x => x.label === '鲸译 · 音轨识别');
      return { found: !!t, mode: t ? t.mode : '', cues: t && t.cues ? t.cues.length : 0 };
    })()`);
    ok(asrAfter.mode === 'disabled' && asrAfter.cues === 0, '停止后关闭字幕轨并清空字幕', asrAfter);
    res = await sendToTab('/asr.html', { type: 'HY_CMD', cmd: 'toggle-video-asr' });
    ok(res && res.ok && res.active, '音轨识别停止后可重新启动', res);
    await waitFor(() => asrPage.evaluate(`(() => {
      const v = document.getElementById('asrVid');
      const t = Array.from(v.textTracks).find(x => x.label === '鲸译 · 音轨识别');
      return !!t && t.mode === 'showing';
    })()`), 5000, 'asr restart track');
    ok(true, '重新启动后字幕轨恢复显示');
    await asrPage.evaluate(`document.querySelector('.hy-vasr-stop').click(); true`);
    await waitFor(() => asrPage.evaluate(`!document.querySelector('.hy-vasr-bar')`), 5000, 'asr bar removed again');
    res = await sendToTab('/page.html', { type: 'HY_CMD', cmd: 'toggle-video-asr' });
    ok(res && !res.ok && /未找到/.test(res.error || ''), '无视频页面返回可读错误', res);
    await patchSettings({ subtitleEngine: 'ai', googleApiKey: '' });

    console.log('\n[E2E 10c] 本地视频工作台：上传视频、识别、翻译并导出离线 SRT / VTT');
    const localPage = track(await newPage(extUrl('src/pages/video.html')));
    await waitFor(() => localPage.evaluate(`document.readyState === 'complete' && !!document.getElementById('langSel') && document.getElementById('langSel').options.length >= 20`), 10000, 'local video page ready');
    const localGenerated = await localPage.evaluate(`(async () => {
      const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 180;
      const ctx = canvas.getContext('2d'); let hue = 0;
      const paint = setInterval(() => { ctx.fillStyle = 'hsl(' + (hue++ % 360) + ',70%,45%)'; ctx.fillRect(0, 0, 320, 180); }, 50);
      const ac = new AudioContext();
      const osc = ac.createOscillator(); osc.frequency.value = 330;
      const gain = ac.createGain(); gain.gain.value = 0;
      const dst = ac.createMediaStreamDestination();
      const t0 = ac.currentTime + 0.05;
      gain.gain.setValueAtTime(0, t0);
      gain.gain.setValueAtTime(0.2, t0 + 0.15);
      gain.gain.setValueAtTime(0, t0 + 1.35);
      gain.gain.setValueAtTime(0.2, t0 + 2.35);
      gain.gain.setValueAtTime(0, t0 + 3.55);
      osc.connect(gain); gain.connect(dst); osc.start();
      await ac.resume();
      const stream = new MediaStream([...canvas.captureStream(25).getVideoTracks(), ...dst.stream.getAudioTracks()]);
      const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus') ? 'video/webm;codecs=vp8,opus' : 'video/webm';
      const rec = new MediaRecorder(stream, { mimeType: mime }); const chunks = [];
      rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      const stopped = new Promise((r) => { rec.onstop = r; });
      rec.start(); setTimeout(() => rec.stop(), 4000); await stopped;
      clearInterval(paint); try { osc.stop(); } catch (e) {}
      const blob = new Blob(chunks, { type: 'video/webm' });
      const file = new File([blob], 'local-test.webm', { type: 'video/webm' });
      const dt = new DataTransfer(); dt.items.add(file);
      const input = document.getElementById('fileInput');
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      try { await ac.close(); } catch (e) {}
      return { size: file.size, mime };
    })()`);
    ok(localGenerated && localGenerated.size > 5000, '本地视频工作台：生成带音轨的测试视频并注入上传', localGenerated);
    await waitFor(() => localPage.evaluate(`!document.getElementById('workspace').classList.contains('hidden') && !document.getElementById('btnStart').disabled`), 8000, 'local video loaded');
    const asrBeforeLocal = asrRequests.length;
    await localPage.evaluate(`document.getElementById('btnStart').click(); true`);
    await waitFor(() => localPage.evaluate(`(() => { const t = document.getElementById('status').textContent; return t.indexOf('完成') >= 0 || t.indexOf('失败') >= 0; })()`), 30000, 'local video processed');
    const localStatus = await localPage.evaluate(`document.getElementById('status').textContent`);
    ok(/完成/.test(localStatus) && /生成/.test(localStatus), '本地视频工作台识别并翻译完成', localStatus);
    ok(asrRequests.length - asrBeforeLocal >= 2, '本地视频音轨按多个片段上传 ASR', asrRequests.length - asrBeforeLocal);
    let localWav = null;
    const arLocal = asrRequests[asrBeforeLocal];
    if (arLocal) {
      const riffIdx = arLocal.body.indexOf('RIFF');
      if (riffIdx >= 0 && riffIdx + 44 <= arLocal.body.length) {
        localWav = {
          sampleRate: arLocal.body.readUInt32LE(riffIdx + 24),
          channels: arLocal.body.readUInt16LE(riffIdx + 22),
          bits: arLocal.body.readUInt16LE(riffIdx + 34),
          auth: arLocal.headers.authorization || ''
        };
      }
    }
    ok(!!localWav && localWav.sampleRate === 16000 && localWav.channels === 1 && localWav.bits === 16 && localWav.auth === 'Bearer sk-e2e', '本地视频发送 16kHz 单声道 16-bit WAV 分段并携带 Authorization', localWav);
    const localInfo = await localPage.evaluate(`(() => {
      const v = document.getElementById('preview');
      const t = Array.from(v.textTracks).find(x => x.label === '鲸译 · 双语字幕');
      return {
        cues: t && t.cues ? t.cues.length : 0,
        mode: t ? t.mode : '',
        exports: [document.getElementById('btnSrt').disabled, document.getElementById('btnVtt').disabled, document.getElementById('btnTrSrt').disabled],
        rows: document.querySelectorAll('.cue-item').length,
        rowsText: document.getElementById('cueList').innerText.slice(0, 700)
      };
    })()`);
    ok(localInfo.cues >= 2 && localInfo.mode === 'showing', '本地视频预览挂载原生双语字幕轨（多片段）', localInfo);
    ok(localInfo.rows >= 2 && /Hello from ASR/.test(localInfo.rowsText) && /译:Hello from ASR/.test(localInfo.rowsText), '字幕片段列表展示多段原文与译文', localInfo);
    ok(localInfo.exports.join(',') === 'false,false,false', '识别翻译完成后导出按钮启用', localInfo.exports);
    await localPage.evaluate(`document.getElementById('btnSrt').click(); document.getElementById('btnVtt').click(); document.getElementById('btnTrSrt').click(); true`);
    const dlDir = path.join(PROFILE, 'downloads');
    const srtName = 'local-test.zh-CN.bilingual.srt';
    const vttName = 'local-test.zh-CN.bilingual.vtt';
    const trName = 'local-test.zh-CN.translated.srt';
    await waitFor(() => fs.existsSync(path.join(dlDir, srtName)) && fs.existsSync(path.join(dlDir, vttName)) && fs.existsSync(path.join(dlDir, trName)), 12000, 'local subtitle downloads');
    await sleep(300);
    const srtText = fs.readFileSync(path.join(dlDir, srtName), 'utf8');
    const vttText = fs.readFileSync(path.join(dlDir, vttName), 'utf8');
    const trText = fs.readFileSync(path.join(dlDir, trName), 'utf8');
    ok(/Hello from ASR/.test(srtText) && /译:Hello from ASR/.test(srtText) && /-->/.test(srtText), '导出双语 SRT 包含时间轴、原文与译文', srtText.slice(0, 160));
    ok(/^WEBVTT/.test(vttText) && /Hello from ASR/.test(vttText) && /译:Hello from ASR/.test(vttText), '导出双语 VTT 格式正确', vttText.slice(0, 160));
    const trLines = trText.split(/\r?\n/).map((l) => l.trim());
    ok(trLines.includes('译:Hello from ASR') && !trLines.includes('Hello from ASR') && /-->/.test(trText), '导出仅译文 SRT 不包含原文行', trText.slice(0, 160));

    console.log('\n[E2E 10d] 视频字幕 Google 翻译引擎：设置、官方 API / 网页接口与本地视频重译');
    await setGoogleOverrides();
    await swEval('cache.clear(); true');
    const gOpt = track(await newPage(extUrl('src/options/options.html')));
    await waitFor(() => gOpt.evaluate(`document.getElementById('provider') && document.getElementById('provider').value === 'custom' && document.getElementById('apiKey') && document.getElementById('apiKey').value === 'sk-e2e' && document.getElementById('subtitleEngine') && document.getElementById('subtitleEngine').value === 'ai'`), 15000, 'google options loaded');
    const gDefault = await gOpt.evaluate(`({
      engine: document.getElementById('subtitleEngine').value,
      keyHidden: document.getElementById('googleKeyField').classList.contains('hidden')
    })`);
    ok(gDefault.engine === 'ai' && gDefault.keyHidden, '设置页新增字幕翻译引擎，默认使用当前 AI 模型', gDefault);

    await gOpt.evaluate(`(() => {
      const s = document.getElementById('subtitleEngine');
      s.value = 'google-official';
      s.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    const gOfficialUI = await gOpt.evaluate(`({
      keyVisible: !document.getElementById('googleKeyField').classList.contains('hidden'),
      hint: document.getElementById('subtitleEngineHint').textContent
    })`);
    ok(gOfficialUI.keyVisible && /Google Cloud Translation API/.test(gOfficialUI.hint), '选择 Google 官方 API 后显示 Key 输入框与官方说明', gOfficialUI);
    const gReqBeforeMissing = googleOfficialRequests.length;
    await gOpt.evaluate(`document.getElementById('btnTestSubtitle').click(); true`);
    await waitFor(() => gOpt.evaluate(`document.getElementById('subtitleTestResult').textContent.indexOf('✗') >= 0`), 5000, 'google official missing key ui');
    const gNoKey = await gOpt.evaluate(`document.getElementById('subtitleTestResult').textContent`);
    ok(/Google Cloud Translation API Key/.test(gNoKey), 'Google 官方缺少 Key 时设置页给出提示', gNoKey);
    ok(googleOfficialRequests.length === gReqBeforeMissing, 'Google 官方缺少 Key 时不发起请求');
    await gOpt.evaluate(`document.getElementById('googleApiKey').value = 'g-official-e2e'; document.getElementById('btnTestSubtitle').click(); true`);
    await waitFor(() => gOpt.evaluate(`(() => { const t = document.getElementById('subtitleTestResult').textContent; return t.indexOf('✓') >= 0 || t.indexOf('失败：') >= 0; })()`), 15000, 'google official subtitle test');
    const gOfficialTest = await gOpt.evaluate(`document.getElementById('subtitleTestResult').textContent`);
    ok(/✓/.test(gOfficialTest) && /Google 官方 API/.test(gOfficialTest) && /谷歌官方：/.test(gOfficialTest), '设置页「测试字幕翻译」通过 Google 官方 API 成功', gOfficialTest);
    const gTestReq = googleOfficialRequests[googleOfficialRequests.length - 1];
    ok(!!gTestReq && gTestReq.key === 'g-official-e2e' && gTestReq.body && gTestReq.body.target === 'zh-CN' && Array.isArray(gTestReq.body.q) && gTestReq.body.q.length === 1,
      'Google 官方测试使用填写的 Key 与目标语言', gTestReq && { key: gTestReq.key, target: gTestReq.body && gTestReq.body.target, q: gTestReq.body && gTestReq.body.q });

    await localPage.send('Page.bringToFront');
    const asrBeforeOfficial = asrRequests.length;
    const officialBeforeLocal = googleOfficialRequests.length;
    await localPage.evaluate(`document.getElementById('btnStart').click(); true`);
    await waitFor(() => localPage.evaluate(`(() => {
      const t = document.getElementById('cueList').innerText;
      const done = document.getElementById('status').textContent.indexOf('完成') >= 0;
      return t.indexOf('谷歌官方：Hello from ASR') >= 0 && done && !document.getElementById('btnSrt').disabled;
    })()`), 25000, 'local google official retranslate');
    ok(asrRequests.length === asrBeforeOfficial, '切换 Google 官方引擎后重译复用已识别原文（不重复 ASR）', asrRequests.length - asrBeforeOfficial);
    const gLocalReq = googleOfficialRequests[googleOfficialRequests.length - 1];
    ok(googleOfficialRequests.length > officialBeforeLocal && !!gLocalReq && gLocalReq.body && Array.isArray(gLocalReq.body.q) && gLocalReq.body.q.indexOf('Hello from ASR') >= 0 && gLocalReq.body.target === 'zh-CN',
      '本地视频重译调用 Google 官方 API', gLocalReq && { key: gLocalReq.key, q: gLocalReq.body && gLocalReq.body.q, target: gLocalReq.body && gLocalReq.body.target });
    const gEngineUi = await localPage.evaluate(`({ label: document.getElementById('engineLabel').textContent, title: document.getElementById('btnEngine').title })`);
    ok(gEngineUi.label === 'Google 官方 API' && /Google 官方 API/.test(gEngineUi.title), '本地视频工作台显示当前 Google 官方翻译引擎', gEngineUi);

    const gSrtPath = path.join(dlDir, srtName);
    try { fs.rmSync(gSrtPath, { force: true }); } catch (e) { /* ignore */ }
    await localPage.evaluate(`document.getElementById('btnSrt').click(); true`);
    await waitFor(() => fs.existsSync(gSrtPath), 12000, 'google official srt export');
    await sleep(300);
    const gSrt = fs.readFileSync(gSrtPath, 'utf8');
    ok(/谷歌官方：Hello from ASR/.test(gSrt) && !/译:Hello from ASR/.test(gSrt), 'Google 官方译文写入导出的双语 SRT', gSrt.slice(0, 180));

    await gOpt.send('Page.bringToFront');
    await gOpt.evaluate(`(() => {
      const s = document.getElementById('subtitleEngine');
      s.value = 'google-web';
      s.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    const gWebUI = await gOpt.evaluate(`({
      keyHidden: document.getElementById('googleKeyField').classList.contains('hidden'),
      hint: document.getElementById('subtitleEngineHint').textContent
    })`);
    ok(gWebUI.keyHidden && /不是 Google 官方开放 API/.test(gWebUI.hint), '选择免 Key 网页接口后隐藏 Key 并显示实验性提示', gWebUI);
    const gWebBeforeTest = googleWebRequests.length;
    await gOpt.evaluate(`document.getElementById('btnTestSubtitle').click(); true`);
    await waitFor(() => gOpt.evaluate(`(() => { const t = document.getElementById('subtitleTestResult').textContent; return t.indexOf('✓') >= 0 || t.indexOf('✗') >= 0; })()`), 15000, 'google web subtitle test');
    const gWebTest = await gOpt.evaluate(`document.getElementById('subtitleTestResult').textContent`);
    ok(/✓/.test(gWebTest) && /Google 网页接口/.test(gWebTest) && /谷歌网页：/.test(gWebTest), '设置页「测试字幕翻译」通过 Google 网页接口成功', gWebTest);
    ok(googleWebRequests.length > gWebBeforeTest, 'Google 网页测试实际调用 translate_a/single', googleWebRequests.slice(gWebBeforeTest));

    await localPage.send('Page.bringToFront');
    const asrBeforeWeb = asrRequests.length;
    await localPage.evaluate(`document.getElementById('btnStart').click(); true`);
    await waitFor(() => localPage.evaluate(`(() => {
      const t = document.getElementById('cueList').innerText;
      const done = document.getElementById('status').textContent.indexOf('完成') >= 0;
      return t.indexOf('谷歌网页：Hello from ASR') >= 0 && done && !document.getElementById('btnSrt').disabled;
    })()`), 25000, 'local google web retranslate');
    ok(asrRequests.length === asrBeforeWeb, '切换 Google 网页接口后重译复用已识别原文（不重复 ASR）', asrRequests.length - asrBeforeWeb);
    const gWebLocal = googleWebRequests[googleWebRequests.length - 1];
    ok(!!gWebLocal && gWebLocal.mode === 'single' && Array.isArray(gWebLocal.texts) && gWebLocal.texts.indexOf('Hello from ASR') >= 0, '本地视频重译调用 Google 网页接口', gWebLocal && { mode: gWebLocal.mode, texts: gWebLocal.texts });
    const gEngineUi2 = await localPage.evaluate(`document.getElementById('engineLabel').textContent`);
    ok(gEngineUi2 === 'Google 网页接口', '本地视频工作台显示当前 Google 网页翻译引擎', gEngineUi2);

    // DeepSeek API 字幕翻译引擎：直接复用顶部「模型 API」的 Base URL / API Key / 主模型，无需重复填写
    await gOpt.send('Page.bringToFront');
    await gOpt.evaluate(`(() => {
      const s = document.getElementById('subtitleEngine');
      s.value = 'deepseek';
      s.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    const gDsUI = await gOpt.evaluate(`({
      engine: document.getElementById('subtitleEngine').value,
      keyHidden: document.getElementById('googleKeyField').classList.contains('hidden'),
      hint: document.getElementById('subtitleEngineHint').textContent
    })`);
    ok(gDsUI.engine === 'deepseek' && gDsUI.keyHidden && /DeepSeek API/.test(gDsUI.hint) && /复用上方/.test(gDsUI.hint) && /无需/.test(gDsUI.hint),
      '字幕引擎新增 DeepSeek API 选项：不显示额外 Key 输入（直接复用顶部填写）', gDsUI);
    const dsGoogleBefore = googleOfficialRequests.length + googleWebRequests.length;
    const dsTestBefore = llmRequests.length;
    await gOpt.evaluate(`document.getElementById('btnTestSubtitle').click(); true`);
    await waitFor(() => gOpt.evaluate(`(() => { const t = document.getElementById('subtitleTestResult').textContent; return t.indexOf('✓') >= 0 || t.indexOf('✗') >= 0 || t.indexOf('失败：') >= 0; })()`), 15000, 'deepseek subtitle test');
    const gDsTest = await gOpt.evaluate(`document.getElementById('subtitleTestResult').textContent`);
    ok(/✓/.test(gDsTest) && /DeepSeek API/.test(gDsTest) && /译:Hello, this is a subtitle test\./.test(gDsTest),
      '设置页「测试字幕翻译」通过 DeepSeek API 引擎成功（无独立 Key 输入）', gDsTest);
    const gDsTestReq = llmRequests[llmRequests.length - 1];
    ok(llmRequests.length > dsTestBefore && !!gDsTestReq && gDsTestReq.url === '/v1/chat/completions' && /^Bearer sk-e2e$/.test(gDsTestReq.headers.authorization || '') && gDsTestReq.body && gDsTestReq.body.model === 'deepseek-flash',
      'DeepSeek 字幕测试直接复用顶部 API Key / Base URL / 主模型', gDsTestReq && { url: gDsTestReq.url, auth: gDsTestReq.headers.authorization, model: gDsTestReq.body && gDsTestReq.body.model });
    ok(googleOfficialRequests.length + googleWebRequests.length === dsGoogleBefore, 'DeepSeek 字幕引擎不调用 Google 翻译接口');

    const dsPop = track(await newPage(extUrl('src/popup/popup.html')));
    await waitFor(() => dsPop.evaluate(`document.getElementById('sSubtitle') && document.getElementById('sSubtitle').textContent === 'DeepSeek API'`), 10000, 'deepseek popup status');
    ok(true, '弹窗状态显示当前字幕引擎为 DeepSeek API');

    await localPage.send('Page.bringToFront');
    const dsAsrBefore = asrRequests.length;
    const dsLocalBefore = llmRequests.length;
    await localPage.evaluate(`document.getElementById('btnStart').click(); true`);
    await waitFor(() => localPage.evaluate(`(() => {
      const t = document.getElementById('cueList').innerText;
      const done = document.getElementById('status').textContent.indexOf('完成') >= 0;
      return t.indexOf('译:Hello from ASR') >= 0 && done && !document.getElementById('btnSrt').disabled;
    })()`), 25000, 'local deepseek retranslate');
    ok(asrRequests.length === dsAsrBefore, '切换 DeepSeek API 字幕引擎后重译复用已识别原文（不重复 ASR）', asrRequests.length - dsAsrBefore);
    const dsLocalReq = llmRequests[llmRequests.length - 1];
    ok(llmRequests.length > dsLocalBefore && !!dsLocalReq && dsLocalReq.url === '/v1/chat/completions' && /^Bearer sk-e2e$/.test(dsLocalReq.headers.authorization || '') && dsLocalReq.body && dsLocalReq.body.model === 'deepseek-flash',
      '本地视频重译通过 DeepSeek API 请求并复用顶部 Key / Base URL / 主模型', dsLocalReq && { url: dsLocalReq.url, auth: dsLocalReq.headers.authorization, model: dsLocalReq.body && dsLocalReq.body.model });
    const dsEngineUi = await localPage.evaluate(`document.getElementById('engineLabel').textContent`);
    ok(dsEngineUi === 'DeepSeek API', '本地视频工作台显示当前 DeepSeek API 字幕引擎', dsEngineUi);

    await gOpt.send('Page.bringToFront');
    await gOpt.evaluate(`(() => {
      const s = document.getElementById('subtitleEngine');
      s.value = 'ai';
      s.dispatchEvent(new Event('change', { bubbles: true }));
      document.getElementById('btnSave').click();
      return true;
    })()`);
    await waitFor(() => gOpt.evaluate(`document.getElementById('saveMsg').textContent.indexOf('已保存') >= 0`), 8000, 'reset subtitle engine to ai');
    ok(true, 'Google 字幕翻译测试后将字幕引擎恢复为 AI 模型');

    console.log('\n[E2E 10e] 设置页：WorkBuddy 本机桥接预设、模型列表与无 Key 测试连接');
    const wbOpt = track(await newPage(extUrl('src/options/options.html')));
    await waitFor(() => wbOpt.evaluate(`document.getElementById('provider') && document.getElementById('provider').value === 'custom'`), 10000, 'workbuddy options ready');
    await wbOpt.evaluate(`(() => {
      const p = document.getElementById('provider');
      p.value = 'workbuddy';
      p.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    const wbPreset = await wbOpt.evaluate(`({
      base: document.getElementById('apiBase').value,
      model: document.getElementById('model').value,
      compat: document.getElementById('compatMode').checked,
      thinking: document.getElementById('thinking').checked
    })`);
    ok(wbPreset.base === 'http://127.0.0.1:8787/v1' && wbPreset.model === 'deepseek-v4.1-flash' && wbPreset.compat && !wbPreset.thinking,
      '选择 WorkBuddy 后自动填入地址与模型并开启兼容模式', wbPreset);
    await wbOpt.evaluate(`(() => {
      document.getElementById('apiBase').value = 'http://127.0.0.1:${PORT}/v1';
      document.getElementById('apiKey').value = '';
      document.getElementById('btnModels').click();
      return true;
    })()`);
    await waitFor(() => wbOpt.evaluate(`document.getElementById('modelPick').options.length === 3 && !document.getElementById('modelPick').classList.contains('hidden')`), 8000, 'workbuddy model list');
    const wbModels = await wbOpt.evaluate(`Array.from(document.getElementById('modelPick').options).map(o => o.value).filter(Boolean)`);
    ok(wbModels.join(',') === 'deepseek-v4.1-flash,auto', '「读取模型列表」填充模型下拉框', wbModels);
    const modelReq = modelRequests[modelRequests.length - 1];
    ok(modelReq && !modelReq.headers.authorization, 'WorkBuddy 空 Key 读取模型列表不发送 Authorization');
    await wbOpt.evaluate(`document.getElementById('btnTest').click(); true`);
    await waitFor(() => wbOpt.evaluate(`document.getElementById('testResult').textContent.indexOf('连接成功') >= 0 || document.getElementById('testResult').textContent.indexOf('失败') >= 0`), 12000, 'workbuddy test result');
    const wbTestTxt = await wbOpt.evaluate(`document.getElementById('testResult').textContent`);
    ok(/连接成功/.test(wbTestTxt) && /deepseek-v4\.1-flash/.test(wbTestTxt), 'WorkBuddy 本机桥接无 API Key 测试连接成功', wbTestTxt);
    const wbReq = llmRequests[llmRequests.length - 1];
    ok(wbReq && wbReq.body.model === 'deepseek-v4.1-flash' && !wbReq.headers.authorization && !('thinking' in wbReq.body),
      'WorkBuddy 请求未发送 Authorization 与 thinking', wbReq && { model: wbReq.body.model, auth: wbReq.headers.authorization, thinking: wbReq.body.thinking });
    const wbPop = track(await newPage(extUrl('src/popup/popup.html')));
    await waitFor(() => wbPop.evaluate(`document.getElementById('sModel') && document.getElementById('sModel').textContent.indexOf('WorkBuddy') >= 0`), 8000, 'workbuddy popup');
    ok(await wbPop.evaluate(`document.getElementById('keyWarn').classList.contains('hidden')`), 'WorkBuddy 无 API Key 时弹窗隐藏 Key 警告');
    await wbPop.evaluate(`document.getElementById('qInput').value = 'WorkBuddy no key popup'; document.getElementById('btnQuick').click(); true`);
    await waitFor(() => wbPop.evaluate(`document.getElementById('qResultText').textContent.indexOf('译:WorkBuddy no key popup') >= 0 || document.getElementById('qResultText').className.indexOf('error') >= 0`), 12000, 'workbuddy popup quick translate');
    const wbQuick = await wbPop.evaluate(`document.getElementById('qResultText').textContent`);
    ok(/译:WorkBuddy no key popup/.test(wbQuick), 'WorkBuddy 无 API Key 时弹窗快速翻译成功', wbQuick);
    const wbVideo = track(await newPage(extUrl('src/pages/video.html')));
    await waitFor(() => wbVideo.evaluate(`!document.getElementById('configWarn').classList.contains('hidden') && document.getElementById('configWarnText').textContent.indexOf('WorkBuddy') >= 0`), 8000, 'local video workbuddy warning');
    ok(true, 'WorkBuddy 模式下本地视频工作台提示语音识别不支持');

    console.log('\n[E2E 10f] 内置 Whisper ASR：设置页测试、自动语言检测、WorkBuddy 本地视频与网页音轨');
    // 10e 结束时设置：WorkBuddy 本机桥接、无 API Key、AI 字幕翻译（mock 模型 deepseek-v4.1-flash）
    const bOpt = track(await newPage(extUrl('src/options/options.html')));
    await waitFor(() => bOpt.evaluate(`document.getElementById('asrEngine') && document.getElementById('asrEngine').value === 'api' && document.getElementById('asrEngineHint').textContent.length > 0`), 15000, 'builtin options ready');
    const bUiDefault = await bOpt.evaluate(`({
      engine: document.getElementById('asrEngine').value,
      langHidden: document.getElementById('asrLangField').classList.contains('hidden'),
      testHidden: document.getElementById('builtinTestRow').classList.contains('hidden'),
      langOptions: document.getElementById('asrLangSel').options.length,
      hint: document.getElementById('asrEngineHint').textContent
    })`);
    ok(bUiDefault.engine === 'api' && bUiDefault.langHidden && bUiDefault.testHidden && bUiDefault.langOptions >= 10 && /DeepSeek/.test(bUiDefault.hint),
      '设置页 ASR 默认接入 API，内置选项初始隐藏', bUiDefault);
    await bOpt.evaluate(`(() => {
      const e = document.getElementById('asrEngine');
      e.value = 'builtin';
      e.dispatchEvent(new Event('change', { bubbles: true }));
      const l = document.getElementById('asrLangSel');
      l.value = 'en';
      l.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    const bUiOn = await bOpt.evaluate(`({
      langVisible: !document.getElementById('asrLangField').classList.contains('hidden'),
      testVisible: !document.getElementById('builtinTestRow').classList.contains('hidden'),
      hint: document.getElementById('asrEngineHint').textContent
    })`);
    ok(bUiOn.langVisible && bUiOn.testVisible && /Whisper Base/.test(bUiOn.hint) && /本地/.test(bUiOn.hint) && /100 MB/.test(bUiOn.hint),
      '选择内置 Whisper 后显示源语言与测试按钮并切换本地说明', bUiOn);
    await bOpt.evaluate(`document.getElementById('btnTestBuiltin').click(); true`);
    await waitFor(() => bOpt.evaluate(`(() => { const t = document.getElementById('builtinTestResult').textContent; return t.indexOf('✓') >= 0 || t.indexOf('✗') >= 0; })()`), 180000, 'builtin asr options test');
    const bTestText = await bOpt.evaluate(`document.getElementById('builtinTestResult').textContent`);
    ok(/✓/.test(bTestText) && /内置 Whisper/.test(bTestText) && /Hello/i.test(bTestText) && /speech recognition/i.test(bTestText) && /\d+\s*ms/.test(bTestText),
      '设置页「测试内置 ASR」在本地识别示例音频成功', bTestText);
    const bSavedAfterTest = JSON.parse(await swEval(`chrome.storage.local.get('settings').then(o => JSON.stringify(o.settings || {}))`));
    ok(bSavedAfterTest.asrEngine === 'builtin' && bSavedAfterTest.asrLang === 'en', '内置 ASR 引擎与源语言已保存', { asrEngine: bSavedAfterTest.asrEngine, asrLang: bSavedAfterTest.asrLang });

    const bZhAuto = await bOpt.evaluate(`(async () => {
      const buf = await (await fetch(chrome.runtime.getURL('vendor/asr/samples/sample-zh.wav'))).arrayBuffer();
      const bytes = new Uint8Array(buf); let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      return await chrome.runtime.sendMessage({ type: 'HY_ASR', audio: btoa(bin), engine: 'builtin', sourceLang: 'auto', session: 'e2e-auto-zh' });
    })()`);
    ok(!!bZhAuto && bZhAuto.ok && bZhAuto.engine === 'builtin' && bZhAuto.model === 'whisper-base' && bZhAuto.language === 'zh' && bZhAuto.detected === true && /大家好/.test(bZhAuto.text || '') && typeof bZhAuto.ms === 'number',
      '内置 Whisper 自动检测中文并识别中文语音（离屏 WASM 推理）', bZhAuto && { ok: bZhAuto.ok, language: bZhAuto.language, detected: bZhAuto.detected, text: bZhAuto.text, ms: bZhAuto.ms, loadMs: bZhAuto.loadMs, error: bZhAuto.error });

    // 本地视频：用内置英文示例语音在浏览器内生成带音轨 WebM，WorkBuddy 无 Key 识别 + 翻译
    const bLocal = track(await newPage(extUrl('src/pages/video.html')));
    await waitFor(() => bLocal.evaluate(`document.readyState === 'complete' && !!document.getElementById('langSel') && document.getElementById('langSel').options.length >= 20`), 12000, 'builtin local page ready');
    const bVideoGen = await bLocal.evaluate(`(async () => {
      const wavBuf = await (await fetch(chrome.runtime.getURL('vendor/asr/samples/sample-en.wav'))).arrayBuffer();
      const ac = new AudioContext();
      await ac.resume();
      const audio = await ac.decodeAudioData(wavBuf);
      const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 180;
      const ctx = canvas.getContext('2d'); let hue = 0;
      const paint = setInterval(() => { ctx.fillStyle = 'hsl(' + (hue++ % 360) + ',70%,45%)'; ctx.fillRect(0, 0, 320, 180); }, 50);
      const dst = ac.createMediaStreamDestination();
      const src = ac.createBufferSource(); src.buffer = audio; src.connect(dst);
      const stream = new MediaStream([...canvas.captureStream(25).getVideoTracks(), ...dst.stream.getAudioTracks()]);
      const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus') ? 'video/webm;codecs=vp8,opus' : 'video/webm';
      const rec = new MediaRecorder(stream, { mimeType: mime }); const chunks = [];
      rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      const stopped = new Promise((r) => { rec.onstop = r; });
      rec.start(); src.start();
      await new Promise((r) => setTimeout(r, Math.ceil(audio.duration * 1000) + 700));
      rec.stop(); await stopped; clearInterval(paint);
      try { src.stop(); } catch (e) {}
      try { await ac.close(); } catch (e) {}
      const file = new File([new Blob(chunks, { type: 'video/webm' })], 'speech-local.webm', { type: 'video/webm' });
      const dt = new DataTransfer(); dt.items.add(file);
      const input = document.getElementById('fileInput');
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return { size: file.size, mime, duration: audio.duration, chunks: chunks.length };
    })()`);
    ok(!!bVideoGen && bVideoGen.size > 5000 && bVideoGen.duration > 3, '浏览器内用英文语音生成带音轨的本地测试视频并上传', bVideoGen);
    await waitFor(() => bLocal.evaluate(`!document.getElementById('workspace').classList.contains('hidden') && !document.getElementById('btnStart').disabled && document.getElementById('configWarn').classList.contains('hidden')`), 12000, 'builtin local loaded');
    ok(true, '内置 ASR + WorkBuddy 无 Key 时本地视频工作台不显示配置警告');
    const asrBeforeBuiltinLocal = asrRequests.length;
    const llmBeforeBuiltinLocal = llmRequests.length;
    await bLocal.evaluate(`document.getElementById('btnStart').click(); true`);
    await waitFor(() => bLocal.evaluate(`(() => { const t = document.getElementById('status').textContent; return t.indexOf('完成') >= 0 || t.indexOf('失败') >= 0; })()`), 120000, 'builtin local processed');
    const bLocalStatus = await bLocal.evaluate(`document.getElementById('status').textContent`);
    ok(/完成/.test(bLocalStatus) && /生成/.test(bLocalStatus), '内置 Whisper 本地视频识别翻译完成', bLocalStatus);
    const bLocalInfo = await bLocal.evaluate(`(() => {
      const v = document.getElementById('preview');
      const t = Array.from(v.textTracks).find((x) => x.label === '鲸译 · 双语字幕');
      return {
        cues: t && t.cues ? t.cues.length : 0,
        mode: t ? t.mode : '',
        exports: Array.from(document.querySelectorAll('.export-btns button')).map((b) => b.disabled),
        rowsText: document.getElementById('cueList').innerText.slice(0, 1600)
      };
    })()`);
    ok(bLocalInfo.cues >= 1 && bLocalInfo.mode === 'showing' && /Hello/i.test(bLocalInfo.rowsText) && /speech recognition/i.test(bLocalInfo.rowsText) && /译:/.test(bLocalInfo.rowsText),
      '内置 Whisper 识别本地视频真实语音并生成双语字幕', { cues: bLocalInfo.cues, mode: bLocalInfo.mode, rowsText: bLocalInfo.rowsText.slice(0, 500) });
    ok(bLocalInfo.exports.join(',') === 'false,false,false', '内置 ASR 本地视频完成后导出按钮启用', bLocalInfo.exports);
    ok(asrRequests.length === asrBeforeBuiltinLocal, '内置 ASR 本地视频不调用 DeepSeek /v1/tools/asr', asrRequests.length - asrBeforeBuiltinLocal);
    ok(llmRequests.length > llmBeforeBuiltinLocal, '内置 ASR 识别文本经 WorkBuddy 无 Key 桥接翻译成功', llmRequests.length - llmBeforeBuiltinLocal);
    const bLocalLlm = llmRequests[llmRequests.length - 1];
    ok(!!bLocalLlm && bLocalLlm.url === '/v1/chat/completions' && !bLocalLlm.headers.authorization && bLocalLlm.body && bLocalLlm.body.model === 'deepseek-v4.1-flash',
      '内置 ASR + WorkBuddy 翻译请求走本机桥接且不发送 Authorization', bLocalLlm && { url: bLocalLlm.url, auth: bLocalLlm.headers.authorization, model: bLocalLlm.body && bLocalLlm.body.model });

    // 网页视频音轨识别：把 asr.html 的测试视频流换成循环英文语音
    await asrPage.send('Page.bringToFront');
    const bLiveSetup = await asrPage.evaluate(`(async () => {
      const v = document.getElementById('asrVid');
      try {
        const p = window.__asrProbe;
        if (p) {
          try { p.osc.stop(); } catch (e) {}
          try { clearInterval(p.paint); } catch (e) {}
          try { p.stream.getTracks().forEach((t) => t.stop()); } catch (e) {}
          try { await p.ac.close(); } catch (e) {}
        }
      } catch (e) {}
      const wavBuf = await (await fetch('http://127.0.0.1:${PORT}/sample-en.wav')).arrayBuffer();
      const ac = new AudioContext(); await ac.resume();
      const audio = await ac.decodeAudioData(wavBuf);
      const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 360;
      const ctx = canvas.getContext('2d'); let hue = 0;
      const paint = setInterval(() => { ctx.fillStyle = 'hsl(' + (hue++ % 360) + ',70%,45%)'; ctx.fillRect(0, 0, 640, 360); }, 50);
      const dst = ac.createMediaStreamDestination();
      const src = ac.createBufferSource(); src.buffer = audio; src.loop = true; src.connect(dst);
      const stream = new MediaStream([...canvas.captureStream(25).getVideoTracks(), ...dst.stream.getAudioTracks()]);
      v.srcObject = stream;
      await v.play();
      src.start();
      window.__asrProbeBuiltin = { ac, src, paint, stream };
      return { playing: !v.paused, duration: audio.duration, audioTracks: stream.getAudioTracks().length };
    })()`);
    ok(bLiveSetup.playing && bLiveSetup.audioTracks > 0 && bLiveSetup.duration > 3, '重新构建带循环英文语音的网页视频流', bLiveSetup);
    await swEval(`(async () => {
      const tabs = await chrome.tabs.query({});
      const t = tabs.find((x) => x.url && x.url.indexOf('/asr.html') >= 0);
      if (!t) return false;
      await chrome.tabs.update(t.id, { active: true });
      return true;
    })()`);
    await swEval(`chrome.tabs.create({ url: chrome.runtime.getURL('src/popup/popup.html'), active: false }).then(() => true)`);
    let bPopupTarget = null;
    await waitFor(async () => {
      const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
      bPopupTarget = list.find((t) => t.type === 'page' && t.url === extUrl('src/popup/popup.html'));
      return !!bPopupTarget;
    }, 8000, 'builtin popup target');
    const bPopup = track(await connect(bPopupTarget.webSocketDebuggerUrl));
    await waitFor(() => bPopup.evaluate(`(() => { const s = document.getElementById('sAsr'); return !!s && s.textContent === '内置 Whisper（本地）' && document.getElementById('btnAsr') && !document.getElementById('btnAsr').disabled; })()`), 10000, 'builtin popup ready');
    const bPopInfo = await bPopup.evaluate(`({
      asr: document.getElementById('sAsr').textContent,
      sub: document.getElementById('sSubtitle').textContent,
      hint: document.getElementById('asrHint').textContent,
      warnHidden: document.getElementById('keyWarn').classList.contains('hidden')
    })`);
    ok(bPopInfo.asr === '内置 Whisper（本地）' && /本地识别不计费/.test(bPopInfo.hint) && bPopInfo.sub === '当前 AI 模型' && bPopInfo.warnHidden,
      '弹窗显示内置 Whisper 本地状态、字幕翻译状态与 WorkBuddy 无 Key 隐藏警告', bPopInfo);
    await bPopup.evaluate(`document.getElementById('btnAsr').click(); true`);
    await waitFor(() => asrPage.evaluate(`!!document.querySelector('.hy-vasr-bar')`), 10000, 'builtin live bar');
    ok(true, '弹窗「视频音轨识别」可在 WorkBuddy 无 Key 下用内置 Whisper 启动');
    const llmBeforeBuiltinLive = llmRequests.length;
    let bLiveCue = null;
    await waitFor(async () => {
      const info = await asrPage.evaluate(`(() => {
        const v = document.getElementById('asrVid');
        const t = Array.from(v.textTracks).find((x) => x.label === '鲸译 · 音轨识别');
        if (!t) return null;
        const cues = Array.from(t.cues || []);
        return { count: cues.length, all: cues.map((x) => x.text).join(' | ').slice(0, 900) };
      })()`);
      if (info && /Hello/i.test(info.all) && /speech recognition/i.test(info.all) && /译:/.test(info.all)) { bLiveCue = info; return true; }
      return false;
    }, 90000, 'builtin live bilingual cue');
    ok(!!bLiveCue && bLiveCue.count >= 1 && /Hello/i.test(bLiveCue.all) && /speech recognition/i.test(bLiveCue.all) && /译:/.test(bLiveCue.all),
      '网页视频音轨识别用内置 Whisper 实时生成双语字幕', bLiveCue && bLiveCue.all.slice(0, 420));
    ok(asrRequests.length === asrBeforeBuiltinLocal, '网页音轨识别使用内置 Whisper 时同样不调用 DeepSeek ASR API', asrRequests.length - asrBeforeBuiltinLocal);
    ok(llmRequests.length > llmBeforeBuiltinLive, '网页音轨识别的内置 ASR 文本经 WorkBuddy 翻译成功', llmRequests.length - llmBeforeBuiltinLive);
    const bStopOk = await asrPage.evaluate(`(() => { const b = document.querySelector('.hy-vasr-stop'); if (b) b.click(); return true; })()`);
    await waitFor(() => asrPage.evaluate(`!document.querySelector('.hy-vasr-bar')`), 5000, 'builtin live stop');
    ok(!!bStopOk, '内置 Whisper 网页音轨识别可正常停止');
    await patchSettings({ asrEngine: 'api', asrLang: 'auto' });

    console.log('\n[E2E 11] 控制台异常检查');
    let exCount = 0;
    for (const p of allPages) {
      const real = p.events.exceptions.filter((e) => !/ResizeObserver|Extension context invalidated/i.test(e));
      if (real.length) { exCount += real.length; console.log('   页面异常:', real.slice(0, 4)); }
      for (const l of p.events.logs) {
        if (/pdf|worker|font|Failed to load/i.test(l) && !/favicon/i.test(l)) console.log('   页面 error 日志:', l.slice(0, 200));
      }
    }
    ok(exCount === 0, '所有测试页面无未捕获 JS 异常', exCount);
    const swExceptions = sw.events.exceptions.filter((e) => !/Extension context invalidated/i.test(e));
    if (swExceptions.length) console.log('   SW 异常:', swExceptions.slice(0, 5));
    ok(swExceptions.length === 0, 'Service Worker 无未捕获异常', swExceptions);

    console.log('\nLLM 请求总数（Mock）：', llmRequests.length);
  } finally {
    try { chrome.kill(); } catch (e) { /* ignore */ }
    server.close();
    try { tlsServer.close(); } catch (e) { /* ignore */ }
    try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }
}

main().then(() => {
  console.log('\n===== E2E 结果：通过 ' + pass + ' 项，失败 ' + fail + ' 项 =====');
  process.exit(fail ? 1 : 0);
}).catch((e) => {
  console.error('\nE2E 运行异常：', e && e.stack || e);
  process.exit(1);
});
