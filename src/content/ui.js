/* 鲸译 · 内容脚本公共层：样式、提示、划词气泡、进度浮标、后台通信封装 */
(function () {
  if (window.__HY_UI_LOADED__) return;
  window.__HY_UI_LOADED__ = true;

  const HY = (window.HY = window.HY || {});
  HY.DEFAULTS = self.HY_DEFAULTS || {};
  HY.LANGS = self.HY_LANGS || [];
  HY.langName = self.HY_LANG_NAME || ((c) => c || '');
  HY.pageName = '鲸译';

  /* ---------- 样式注入（adoptedStyleSheets 不受页面 CSP 限制） ---------- */
  const CSS = `
  .hy-toast{position:fixed;left:50%;bottom:28px;transform:translate(-50%,16px);z-index:2147483647;max-width:min(520px,86vw);padding:10px 16px;border-radius:10px;background:#0f172a;color:#fff;font:13px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;box-shadow:0 8px 28px rgba(0,0,0,.28);opacity:0;pointer-events:none;transition:opacity .18s ease,transform .18s ease;white-space:normal;word-break:break-word;text-align:center}
  .hy-toast.show{opacity:1;transform:translate(-50%,0)}
  .hy-toast[data-type="err"]{background:#b91c1c}
  .hy-toast[data-type="ok"]{background:#047857}
  .hy-toast[data-type="warn"]{background:#b45309}
  .hy-pill{position:fixed;right:18px;bottom:18px;z-index:2147483646;padding:8px 14px;border-radius:999px;background:rgba(15,23,42,.92);color:#fff;font:12px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.25);pointer-events:none;letter-spacing:.2px}
  .hy-bubble{position:fixed;z-index:2147483647;display:flex;align-items:center;justify-content:center;width:30px;height:30px;padding:0;border:0;border-radius:50%;background:linear-gradient(135deg,#2563eb,#0ea5e9);color:#fff;font:600 14px/1 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;cursor:pointer;box-shadow:0 4px 14px rgba(37,99,235,.45);user-select:none}
  .hy-bubble:hover{filter:brightness(1.08)}
  .hy-card{position:fixed;z-index:2147483647;width:340px;max-width:calc(100vw - 16px);background:#fff;color:#0f172a;border-radius:14px;box-shadow:0 12px 40px rgba(15,23,42,.24),0 0 0 1px rgba(15,23,42,.06);font:14px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;overflow:hidden}
  .hy-card-head{display:flex;align-items:center;justify-content:space-between;padding:9px 12px 7px 14px;border-bottom:1px solid #f1f5f9}
  .hy-card-title{font-weight:600;font-size:12px;color:#2563eb;letter-spacing:.3px}
  .hy-icon-btn{width:24px;height:24px;border:0;border-radius:6px;background:transparent;color:#64748b;font-size:13px;cursor:pointer;line-height:24px;text-align:center;padding:0}
  .hy-icon-btn:hover{background:#f1f5f9;color:#0f172a}
  .hy-card-body{padding:10px 14px 4px;max-height:300px;overflow:auto;white-space:pre-wrap;word-break:break-word}
  .hy-card-loading{color:#64748b;font-size:13px}
  .hy-card-loading::after{content:'';display:inline-block;width:12px;height:12px;margin-left:6px;border:2px solid #bfdbfe;border-top-color:#2563eb;border-radius:50%;vertical-align:-2px;animation:hy-spin .8s linear infinite}
  @keyframes hy-spin{to{transform:rotate(360deg)}}
  .hy-card-foot{display:flex;justify-content:flex-end;gap:8px;padding:8px 12px 12px}
  .hy-btn{height:30px;padding:0 14px;border-radius:8px;border:1px solid #e2e8f0;background:#fff;color:#0f172a;font:13px/1 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;cursor:pointer}
  .hy-btn:hover{background:#f8fafc}
  .hy-btn-primary{background:#2563eb;border-color:#2563eb;color:#fff}
  .hy-btn-primary:hover{background:#1d4ed8}
  .hy-btn:disabled{opacity:.55;cursor:not-allowed}

  /* 页面内译文样式（双语模式） */
  [data-hy="tr"]{display:block !important;margin-top:4px !important;padding:0 !important;font:inherit !important;color:inherit !important;text-align:inherit !important;white-space:pre-wrap !important;word-break:break-word !important;opacity:.96 !important;background:transparent !important;text-decoration:none !important;line-height:1.55 !important}
  [data-hy="tr"][data-mode="bilingual"]{border-left:2px solid #3b82f6 !important;padding-left:8px !important}
  [data-hy-style="highlight"] [data-hy="tr"][data-mode="bilingual"]{border-left:none !important;padding:2px 6px !important;border-radius:4px !important;background:rgba(59,130,246,.09) !important}
  [data-hy="tr"][data-mode="replace"]{margin-top:0 !important;padding:0 !important;border:none !important}

  /* 邮件译文卡片 */
  .hy-mail-tr{margin:10px 0 14px;padding:12px 14px;border-radius:10px;background:#f8fafc;border:1px solid #dbe5f3;border-left:3px solid #2563eb;color:#0f172a;font:14px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;white-space:pre-wrap;word-break:break-word;box-shadow:0 1px 2px rgba(15,23,42,.04)}
  .hy-mail-tr-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;font:600 11px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;color:#2563eb;letter-spacing:.3px;white-space:normal}
  .hy-mail-tr-copy{border:0;background:transparent;color:#64748b;font:12px/1 sans-serif;cursor:pointer;padding:2px 4px}
  .hy-mail-tr-copy:hover{color:#2563eb}
  .hy-mail-tr-body{white-space:pre-wrap;word-break:break-word}
  .hy-mail-tr-loading{color:#64748b;font-size:13px}

  /* 邮件页悬浮按钮 */
  .hy-fab{position:fixed;right:24px;bottom:24px;z-index:2147483645;display:inline-flex;align-items:center;gap:8px;height:40px;padding:0 18px;border:0;border-radius:999px;background:linear-gradient(135deg,#2563eb,#0ea5e9);color:#fff;font:600 13px/1 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;cursor:pointer;box-shadow:0 8px 24px rgba(37,99,235,.38);letter-spacing:.3px}
  .hy-fab:hover{filter:brightness(1.06)}
  .hy-fab[data-state="busy"]{opacity:.72;cursor:progress}
  .hy-fab[data-state="active"]{background:#0f172a;box-shadow:0 8px 24px rgba(15,23,42,.32)}
  .hy-fab-dot{width:8px;height:8px;border-radius:50%;background:#34d399;box-shadow:0 0 0 2px rgba(52,211,153,.3)}

  /* 页面内图片/漫画译文覆盖层 */
  .hy-img-layer{position:absolute;z-index:2147483640;pointer-events:none;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
  .hy-img-blocks{position:absolute;inset:0;overflow:visible}
  .hy-img-block{position:absolute;display:flex;align-items:center;justify-content:center;box-sizing:border-box;padding:1px 3px;border-radius:4px;background:#ffffff;color:#0f172a;text-align:center;line-height:1.15;overflow:hidden;box-shadow:0 0 0 1px rgba(37,99,235,.4),0 1px 4px rgba(15,23,42,.18);pointer-events:none}
  .hy-img-block[data-kind="sfx"]{background:#fef3c7;box-shadow:0 0 0 1px rgba(217,119,6,.45)}
  .hy-img-text{display:block;width:100%;word-break:break-word;white-space:normal;font-weight:600}
  .hy-img-layer[data-view="original"] .hy-img-blocks{display:none}
  .hy-img-toolbar{position:absolute;top:6px;right:6px;z-index:3;display:flex;align-items:center;gap:4px;padding:4px 6px;border-radius:8px;background:rgba(15,23,42,.86);color:#fff;font-size:11px;line-height:1;pointer-events:auto;backdrop-filter:blur(4px);white-space:nowrap}
  .hy-img-tag{font-weight:600;margin-right:2px;color:#93c5fd;letter-spacing:.3px}
  .hy-mini-btn{height:22px;padding:0 8px;border:0;border-radius:5px;background:rgba(255,255,255,.14);color:#fff;font:11px/22px -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;cursor:pointer}
  .hy-mini-btn:hover{background:rgba(255,255,255,.28)}
  .hy-img-loading{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);padding:8px 14px;border-radius:8px;background:rgba(15,23,42,.86);color:#fff;font-size:12px;white-space:nowrap;box-shadow:0 4px 16px rgba(0,0,0,.3)}
  .hy-img-loading::after{content:'';display:inline-block;width:10px;height:10px;margin-left:6px;border:2px solid rgba(255,255,255,.35);border-top-color:#fff;border-radius:50%;vertical-align:-2px;animation:hy-spin .8s linear infinite}
  `;

  HY.addCSS = function (css) {
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      document.adoptedStyleSheets = document.adoptedStyleSheets.concat(sheet);
    } catch (e) {
      try {
        const st = document.createElement('style');
        st.setAttribute('data-hy', 'style');
        st.textContent = css;
        (document.head || document.documentElement).appendChild(st);
      } catch (e2) { /* ignore */ }
    }
  };
  HY.addCSS(CSS);

  /* ---------- DOM 构造 ---------- */
  HY.h = function (tag, attrs) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const k of Object.keys(attrs)) {
        const v = attrs[k];
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    for (let i = 2; i < arguments.length; i++) {
      const c = arguments[i];
      if (c == null || c === false) continue;
      if (Array.isArray(c)) { c.forEach((x) => { if (x != null && x !== false) el.append(x.nodeType ? x : document.createTextNode(String(x))); }); }
      else el.append(c.nodeType ? c : document.createTextNode(String(c)));
    }
    return el;
  };

  /* ---------- 与 Service Worker 通信 ---------- */
  HY.send = function (msg) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => {
          const le = chrome.runtime.lastError;
          if (le) resolve({ ok: false, error: '扩展后台未响应：' + le.message + '（请刷新页面或重新加载扩展）' });
          else resolve(res || { ok: false, error: '扩展后台无响应' });
        });
      } catch (e) {
        resolve({ ok: false, error: '扩展已更新或失效，请刷新页面后重试。（' + ((e && e.message) || e) + '）' });
      }
    });
  };

  HY.getSettings = async function () {
    try {
      const { settings } = await chrome.storage.local.get('settings');
      return Object.assign({}, HY.DEFAULTS, settings || {});
    } catch (e) {
      return Object.assign({}, HY.DEFAULTS);
    }
  };

  HY.translate = async function (texts, opts) {
    const r = await HY.send(Object.assign({ type: 'HY_TRANSLATE', texts }, opts || {}));
    if (!r || !r.ok) throw new Error((r && r.error) || '翻译失败');
    return r.results || texts;
  };

  HY.vision = async function (opts) {
    const r = await HY.send(Object.assign({ type: 'HY_VISION' }, opts || {}));
    if (!r || !r.ok) throw new Error((r && r.error) || '图片识别失败');
    return r;
  };

  HY.download = async function (filename, text, mime) {
    const r = await HY.send({ type: 'HY_DOWNLOAD', filename, text, mime });
    if (!r || !r.ok) throw new Error((r && r.error) || '下载失败');
    return r;
  };

  /* ---------- 语言启发式判断 ---------- */
  HY.hasLetter = function (text) { return /\p{L}/u.test(String(text || '')); };

  HY.needsTranslation = function (text, to) {
    const t = String(text || '').trim();
    if (t.length < 2) return false;
    if (!/\p{L}/u.test(t)) return false;
    if (/^(https?:\/\/|www\.)\S+$/i.test(t)) return false;
    const target = String(to || 'zh-CN');
    const letters = (t.match(/\p{L}/gu) || []).length || 1;
    const cjk = (t.match(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g) || []).length;
    const kana = (t.match(/[\u3040-\u30ff]/g) || []).length;
    const hangul = (t.match(/[\uac00-\ud7af\u1100-\u11ff]/g) || []).length;
    if (target.startsWith('zh')) {
      if (cjk / letters > 0.45 && kana === 0 && hangul === 0) return false;
    } else if (target === 'ja') {
      if (kana > 0 && (cjk + kana) / letters > 0.4) return false;
    } else if (target === 'ko') {
      if (hangul / letters > 0.4) return false;
    } else if (target === 'en') {
      if (/^[\x00-\x7F\s\p{P}\p{S}]+$/u.test(t) && /[a-zA-Z]{2,}/.test(t)) {
        // 英文目标下，纯 ASCII 文本通常无需翻译；但可能是其他拉丁语言（如法语重音），仅排除常见英文虚词为主的短句
        if (/\b(the|and|is|are|to|of|in|for|with|you|this|that|it|on|at|be|or|from|by|an?|not|please|click|more|view|home|login|sign)\b/i.test(t) && !/[àâäçéèêëîïôöùûüÿœæñáíóú¿¡ß]/i.test(t)) return false;
      }
    }
    return true;
  };

  /* ---------- 轻提示 ---------- */
  let toastEl = null, toastTimer = 0;
  HY.toast = function (msg, type, ms) {
    try {
      if (!toastEl || !toastEl.isConnected) {
        toastEl = HY.h('div', { class: 'hy-toast', 'data-hy': 'ui' });
        document.documentElement.appendChild(toastEl);
      }
      toastEl.textContent = String(msg);
      toastEl.dataset.type = type || 'info';
      toastEl.classList.add('show');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => { if (toastEl) toastEl.classList.remove('show'); }, ms || 2800);
    } catch (e) { console.log('[HY]', msg); }
  };

  /* ---------- 进度浮标 ---------- */
  let pillEl = null;
  HY.pill = {
    show(text) {
      try {
        if (!pillEl || !pillEl.isConnected) {
          pillEl = HY.h('div', { class: 'hy-pill', 'data-hy': 'ui' });
          document.documentElement.appendChild(pillEl);
        }
        pillEl.textContent = text;
      } catch (e) { /* ignore */ }
    },
    hide() { if (pillEl) { pillEl.remove(); pillEl = null; } }
  };

  /* ---------- 划词翻译气泡与结果卡片 ---------- */
  let bubble = null, card = null, lastText = '';

  function removeBubble() { if (bubble) { bubble.remove(); bubble = null; } }
  function removeCard() { if (card) { card.remove(); card = null; } }

  function clampPos(el, x, y, preferBottom) {
    el.style.left = '0px';
    el.style.top = '0px';
    const r = el.getBoundingClientRect();
    const w = r.width, h = r.height;
    const vw = window.innerWidth || document.documentElement.clientWidth;
    const vh = window.innerHeight || document.documentElement.clientHeight;
    const nx = Math.min(Math.max(8, x - w / 2), Math.max(8, vw - w - 8));
    let ny = preferBottom ? y - h - 8 : y;
    if (ny + h > vh - 8) ny = Math.max(8, vh - h - 8);
    if (ny < 8) ny = 8;
    el.style.left = nx + 'px';
    el.style.top = ny + 'px';
  }

  async function openSelectionCard(text, rect) {
    removeCard();
    const closeBtn = HY.h('button', { class: 'hy-icon-btn', title: '关闭', text: '✕', onclick: removeCard });
    const body = HY.h('div', { class: 'hy-card-body' }, HY.h('div', { class: 'hy-card-loading', text: '翻译中' }));
    card = HY.h('div', { class: 'hy-card', 'data-hy': 'ui' },
      HY.h('div', { class: 'hy-card-head' }, HY.h('span', { class: 'hy-card-title', text: '鲸译 · DeepSeek V4.1' }), closeBtn),
      body);
    document.documentElement.appendChild(card);
    clampPos(card, rect.left + rect.width / 2, rect.bottom + 12);
    try {
      const res = await HY.translate([text], { scene: 'selection' });
      const tr = res && res[0] ? res[0] : text;
      if (!card) return;
      body.textContent = '';
      body.append(HY.h('div', { text: tr }));
      const copyBtn = HY.h('button', {
        class: 'hy-btn hy-btn-primary', text: '复制译文',
        onclick: async () => {
          try { await navigator.clipboard.writeText(tr); HY.toast('已复制译文', 'ok', 1400); }
          catch (e) { HY.toast('复制失败，请手动选择文本复制', 'err'); }
        }
      });
      card.append(HY.h('div', { class: 'hy-card-foot' }, copyBtn));
      clampPos(card, rect.left + rect.width / 2, rect.bottom + 12);
    } catch (e) {
      if (!card) return;
      body.textContent = '';
      body.append(HY.h('div', { style: { color: '#b91c1c', fontSize: '13px' }, text: '翻译失败：' + ((e && e.message) || e) }));
      clampPos(card, rect.left + rect.width / 2, rect.bottom + 12);
    }
  }

  HY.translateSelection = function () {
    let sel = null;
    try { sel = window.getSelection(); } catch (e) { /* ignore */ }
    const text = sel ? String(sel.toString() || '').trim() : '';
    if (!text) { HY.toast('请先选中要翻译的文字', 'info', 1600); return; }
    if (text.length > 4000) { HY.toast('选中文本过长（超过 4000 字），请分段翻译', 'warn', 2400); return; }
    if (!HY.hasLetter(text)) { HY.toast('选中的内容不含可翻译文字', 'info', 1600); return; }
    let rect = { left: 20, right: 20, top: 60, bottom: 60, width: 0, height: 0 };
    try {
      if (sel.rangeCount) {
        const r = sel.getRangeAt(0).getBoundingClientRect();
        if (r && (r.width || r.height)) rect = r;
      }
    } catch (e) { /* ignore */ }
    removeBubble();
    openSelectionCard(text, rect);
  };

  function onMouseUp(e) {
    const t = e.target;
    if (t && t.closest && t.closest('[data-hy]')) return;
    setTimeout(() => {
      let sel = null;
      try { sel = window.getSelection(); } catch (err) { return; }
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) { removeBubble(); return; }
      const text = String(sel.toString() || '').trim();
      if (text.length < 1 || text.length > 4000 || !HY.hasLetter(text)) { removeBubble(); return; }
      let rect;
      try { rect = sel.getRangeAt(0).getBoundingClientRect(); } catch (err) { return; }
      if (!rect || (rect.width === 0 && rect.height === 0)) { removeBubble(); return; }
      lastText = text;
      removeBubble();
      bubble = HY.h('button', { class: 'hy-bubble', 'data-hy': 'ui', title: '鲸译：点击翻译选中文本', text: '译' });
      bubble.addEventListener('mousedown', (ev) => { ev.preventDefault(); ev.stopPropagation(); });
      bubble.addEventListener('click', (ev) => {
        ev.preventDefault(); ev.stopPropagation();
        const r = bubble ? bubble.getBoundingClientRect() : rect;
        removeBubble();
        openSelectionCard(lastText, r);
      });
      document.documentElement.appendChild(bubble);
      clampPos(bubble, rect.left + rect.width / 2, rect.bottom + 8);
    }, 10);
  }

  try {
    document.addEventListener('mouseup', onMouseUp, true);
    document.addEventListener('mousedown', (e) => {
      const t = e.target;
      if (t && t.closest && t.closest('[data-hy]')) return;
      removeBubble();
    }, true);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { removeBubble(); removeCard(); }
    }, true);
    window.addEventListener('scroll', removeBubble, true);
  } catch (e) { /* ignore */ }
})();
