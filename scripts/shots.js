// 鲸译 · 生成 README 用截图（Edge headless + Mock API）
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'screenshots');
const PORT = 8891;
const CDP_PORT = 9462;
const BROWSER = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PROFILE = path.join(os.tmpdir(), 'hy-shots-' + Date.now());
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(PROFILE, { recursive: true });

function buildPdf() {
  const content = 'BT /F1 24 Tf 72 720 Td (DeepSeek V4.1 Flash Translation Guide) Tj ET\n' +
    'BT /F1 14 Tf 72 680 Td (This document demonstrates how the extension translates PDF files in place.) Tj ET\n' +
    'BT /F1 14 Tf 72 656 Td (Each paragraph is extracted, translated in batches, then overlaid on the page.) Tj ET\n' +
    'BT /F1 14 Tf 72 600 Td (Original text stays underneath, so you can switch back at any time.) Tj ET';
  const objs = [];
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[2] = '<< /Type /Pages /Kids [3 0 R] /Count 1 >>';
  objs[3] = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>';
  objs[4] = '<< /Length ' + Buffer.byteLength(content) + ' >>\nstream\n' + content + '\nendstream';
  objs[5] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  let pdf = '%PDF-1.4\n';
  const offs = [];
  for (let i = 1; i < objs.length; i++) { offs[i] = Buffer.byteLength(pdf); pdf += i + ' 0 obj\n' + objs[i] + '\nendobj\n'; }
  const xref = Buffer.byteLength(pdf);
  pdf += 'xref\n0 ' + objs.length + '\n0000000000 65535 f \n';
  for (let i = 1; i < objs.length; i++) pdf += String(offs[i]).padStart(10, '0') + ' 00000 n \n';
  pdf += 'trailer\n<< /Size ' + objs.length + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  return Buffer.from(pdf, 'latin1');
}

function mockTranslate(texts) {
  const map = {
    'DeepSeek V4.1 Flash Translation Guide': 'DeepSeek V4.1 Flash 翻译指南',
    'This document demonstrates how the extension translates PDF files in place.': '本文档演示本扩展如何原位翻译 PDF 文件。',
    'Each paragraph is extracted, translated in batches, then overlaid on the page.': '每个段落会被提取出来、批量翻译，然后覆盖回页面原位。',
    'Original text stays underneath, so you can switch back at any time.': '原文保留在下方，你可以随时切换回原文对照。',
    'Hello bubble': '你好，气泡！',
    'WOW': '哇！'
  };
  return texts.map((t) => map[t] || ('译：' + t));
}

function mockLLM(body) {
  const user = body.messages[body.messages.length - 1];
  if (Array.isArray(user.content)) {
    return { blocks: [
      { box: [80, 120, 620, 360], original: 'Hello bubble', translation: '你好，气泡！', kind: 'dialogue' },
      { box: [270, 520, 470, 720], original: 'WOW', translation: '哇！', kind: 'sfx' }
    ] };
  }
  const items = JSON.parse(user.content).items || [];
  const outs = mockTranslate(items.map((i) => i.t));
  return { items: items.map((it, k) => ({ i: it.i, t: outs[k] })) };
}

const SVG_COMIC = `<svg xmlns="http://www.w3.org/2000/svg" width="760" height="900" viewBox="0 0 760 900">
<rect width="760" height="900" fill="#fef3c7"/>
<rect x="30" y="30" width="700" height="400" rx="18" fill="#e0f2fe" stroke="#0f172a" stroke-width="5"/>
<circle cx="380" cy="210" r="86" fill="#fde68a" stroke="#0f172a" stroke-width="5"/>
<path d="M320 250 Q380 210 440 250" stroke="#0f172a" stroke-width="6" fill="none" stroke-linecap="round"/>
<circle cx="350" cy="195" r="9" fill="#0f172a"/><circle cx="410" cy="195" r="9" fill="#0f172a"/>
<rect x="60" y="60" width="330" height="230" rx="70" fill="#ffffff" stroke="#0f172a" stroke-width="5"/>
<path d="M150 285 L120 360 L215 288 Z" fill="#ffffff" stroke="#0f172a" stroke-width="5"/>
<text x="225" y="170" font-family="Comic Sans MS, Arial" font-size="46" font-weight="700" text-anchor="middle" fill="#0f172a">Hello bubble</text>
<rect x="30" y="470" width="700" height="400" rx="18" fill="#dcfce7" stroke="#0f172a" stroke-width="5"/>
<circle cx="520" cy="650" r="120" fill="#fca5a5" stroke="#0f172a" stroke-width="5"/>
<path d="M430 640 Q520 560 610 640" stroke="#0f172a" stroke-width="6" fill="none"/>
<text x="250" y="620" font-family="Comic Sans MS, Arial" font-size="72" font-weight="900" text-anchor="middle" fill="#b91c1c" transform="rotate(-8 250 620)">WOW</text>
</svg>`;

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  const send = (code, type, body) => { res.writeHead(code, { 'Content-Type': type, 'Access-Control-Allow-Origin': '*' }); res.end(body); };
  if (req.method === 'POST' && u.pathname === '/v1/chat/completions') {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      const body = JSON.parse(raw);
      setTimeout(() => send(200, 'application/json', JSON.stringify({
        choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify(mockLLM(body)) }, finish_reason: 'stop' }]
      })), 120);
    });
    return;
  }
  if (u.pathname === '/guide.pdf') return send(200, 'application/pdf', buildPdf());
  if (u.pathname === '/comic.svg') return send(200, 'image/svg+xml', SVG_COMIC);
  if (u.pathname === '/test.png') return send(200, 'image/png', fs.readFileSync(path.join(ROOT, 'icons/icon128.png')));
  send(404, 'text/plain', 'not found');
});

async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws error')); });
  let id = 0; const pending = new Map();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { const p = pending.get(msg.id); pending.delete(msg.id); if (msg.error) p.reject(new Error(msg.error.message)); else p.resolve(msg.result); }
  };
  const send = (method, params) => new Promise((resolve, reject) => { const mid = ++id; pending.set(mid, { resolve, reject }); ws.send(JSON.stringify({ id: mid, method, params: params || {} })); });
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error('eval: ' + ((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text));
    return r.result.value;
  };
  return { send, evaluate, close: () => { try { ws.close(); } catch (e) { /* ignore */ } } };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout, label) {
  const t0 = Date.now();
  while (Date.now() - t0 < (timeout || 15000)) {
    try { const v = await fn(); if (v) return v; } catch (e) { /* retry */ }
    await sleep(200);
  }
  throw new Error('timeout: ' + label);
}

async function main() {
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  const args = ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--no-proxy-server', '--hide-scrollbars',
    '--remote-debugging-port=' + CDP_PORT, '--user-data-dir=' + PROFILE,
    '--disable-extensions-except=' + ROOT, '--load-extension=' + ROOT, 'about:blank'];
  const browser = spawn(BROWSER, args, { stdio: 'ignore' });
  try {
    const swInfo = await waitFor(async () => {
      const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
      return list.find((t) => t.type === 'service_worker' && /service-worker\.js$/.test(t.url));
    }, 25000, 'sw');
    const extId = new URL(swInfo.url).hostname;
    const sw = await connect(swInfo.webSocketDebuggerUrl);
    await sleep(800);
    await sw.evaluate(`chrome.storage.local.set({ settings: { apiBase: 'http://127.0.0.1:${PORT}/v1', apiKey: 'sk-demo-key-for-screenshot', model: 'deepseek-flash', visionModel: '', targetLang: 'zh-CN', pageStyle: 'border', inlineImageMode: 'manga', thinking: false, compatMode: false, temperature: 0.2, batchSize: 16 } }).then(() => true)`);

    const openPage = async (url, w, h) => {
      const t = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?` + encodeURIComponent(url), { method: 'PUT' })).json();
      const c = await connect(t.webSocketDebuggerUrl);
      await c.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: false });
      return { cdp: c, targetId: t.id };
    };
    const shot = async (cdp, name, opts) => {
      const r = await cdp.send('Page.captureScreenshot', Object.assign({ format: 'png', captureBeyondViewport: false }, opts || {}));
      fs.writeFileSync(path.join(OUT, name), Buffer.from(r.data, 'base64'));
      console.log('saved', name);
    };

    // 1) 设置页
    let p = await openPage('chrome-extension://' + extId + '/src/options/options.html', 920, 1280);
    await waitFor(() => p.cdp.evaluate(`document.getElementById('apiKey') && document.getElementById('apiKey').value.length > 0`), 10000, 'options');
    await p.cdp.evaluate(`document.getElementById('apiKey').type = 'text'; true`);
    await sleep(400);
    await shot(p.cdp, 'options.png', { clip: { x: 0, y: 0, width: 920, height: 1280, scale: 1 } });
    p.cdp.close();

    // 2) 弹窗
    p = await openPage('chrome-extension://' + extId + '/src/popup/popup.html', 360, 640);
    await waitFor(() => p.cdp.evaluate(`document.getElementById('sModel') && document.getElementById('sModel').textContent.indexOf('deepseek-flash') >= 0`), 8000, 'popup');
    await sleep(300);
    await shot(p.cdp, 'popup.png', { clip: { x: 0, y: 0, width: 360, height: 640, scale: 1 } });
    p.cdp.close();

    // 3) 图片 / 漫画工作台（漫画模式已翻译）
    p = await openPage('chrome-extension://' + extId + '/src/pages/image.html?url=' + encodeURIComponent(`http://127.0.0.1:${PORT}/comic.svg`), 1100, 900);
    await waitFor(() => p.cdp.evaluate(`!document.getElementById('workspace').classList.contains('hidden') && document.getElementById('previewImg').naturalWidth > 0`), 10000, 'studio load');
    await p.cdp.evaluate(`document.querySelectorAll('#modeGroup .seg')[1].click(); document.getElementById('btnTranslate').click(); true`);
    await waitFor(() => p.cdp.evaluate(`document.querySelectorAll('.st-block').length === 2`), 10000, 'studio blocks');
    await p.cdp.evaluate(`document.getElementById('toast').classList.remove('show'); true`);
    await sleep(500);
    await shot(p.cdp, 'comic.png');
    p.cdp.close();

    // 4) PDF 翻译
    p = await openPage('chrome-extension://' + extId + '/src/pages/pdf.html?url=' + encodeURIComponent(`http://127.0.0.1:${PORT}/guide.pdf`), 1200, 900);
    await waitFor(() => p.cdp.evaluate(`document.querySelectorAll('.pdf-page').length === 1 && document.getElementById('btnTranslate').disabled === false`), 15000, 'pdf load');
    await p.cdp.evaluate(`document.getElementById('btnTranslate').click(); true`);
    await waitFor(() => p.cdp.evaluate(`document.querySelectorAll('.pdf-block').length >= 2`), 15000, 'pdf blocks');
    await p.cdp.evaluate(`document.getElementById('toast').classList.remove('show'); true`);
    await sleep(700);
    await shot(p.cdp, 'pdf.png');
    p.cdp.close();

    sw.close();
  } finally {
    try { browser.kill(); } catch (e) { /* ignore */ }
    server.close();
    await sleep(500);
    try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }
}

main().then(() => { console.log('screenshots done'); process.exit(0); }).catch((e) => { console.error('shots failed', e); process.exit(1); });
