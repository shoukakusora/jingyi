/* 鲸译 · 网页翻译：按块切分 → 批量调用模型 → 插入双语对照译文（支持动态内容） */
(function () {
  if (window.__HY_PAGE__) return;
  window.__HY_PAGE__ = true;

  const HY = window.HY;
  if (!HY) return;

  const IS_TOP = (() => { try { return window.top === window; } catch (e) { return false; } })();

  const SKIP_TAGS = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TEXTAREA', 'INPUT', 'SELECT', 'OPTION',
    'CODE', 'PRE', 'KBD', 'SAMP', 'VAR', 'SVG', 'CANVAS', 'IFRAME', 'OBJECT', 'EMBED',
    'VIDEO', 'AUDIO', 'MATH', 'HEAD', 'META', 'LINK', 'TITLE', 'BR', 'HR', 'IMG', 'PICTURE', 'SOURCE'
  ]);
  const SKIP_SELECTOR = '[data-hy], [translate="no"], .notranslate, [contenteditable="true"], [contenteditable=""], code, pre, kbd, samp, svg, math, script, style, noscript, textarea, input, select, option';
  const CJK_RE = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/;
  const CONCURRENCY = 2;
  const BATCH = 12;

  const styleCache = new WeakMap();
  const state = {
    active: false,
    session: 0,
    queue: [],
    running: 0,
    total: 0,
    done: 0,
    failed: 0,
    mode: 'bilingual',
    style: 'border',
    target: 'zh-CN',
    toastShown: false,
    observer: null,
    scanRoots: new Set(),
    scanTimer: 0,
    doneEls: new WeakSet(),
    replaced: new Map()
  };

  function styleInfo(el) {
    let info = styleCache.get(el);
    if (!info) {
      const cs = getComputedStyle(el);
      info = { display: cs.display, visibility: cs.visibility };
      styleCache.set(el, info);
    }
    return info;
  }

  function nearestBlock(el) {
    let cur = el;
    while (cur && cur.nodeType === 1) {
      if (cur === document.body || cur === document.documentElement) return cur;
      const info = styleInfo(cur);
      if (info.display !== 'inline' && info.display !== 'contents') return cur;
      cur = cur.parentElement;
    }
    return document.body;
  }

  function acceptNode(node) {
    const v = node.nodeValue;
    if (!v) return NodeFilter.FILTER_REJECT;
    const t = v.trim();
    if (t.length < 2) return NodeFilter.FILTER_REJECT;
    if (!/\p{L}/u.test(t)) return NodeFilter.FILTER_REJECT;
    const p = node.parentElement;
    if (!p) return NodeFilter.FILTER_REJECT;
    if (SKIP_TAGS.has(p.tagName)) return NodeFilter.FILTER_REJECT;
    if (p.closest(SKIP_SELECTOR)) return NodeFilter.FILTER_REJECT;
    if (styleInfo(p).visibility === 'hidden') return NodeFilter.FILTER_REJECT;
    return NodeFilter.FILTER_ACCEPT;
  }

  function joinTexts(nodes) {
    let out = '';
    for (const nd of nodes) {
      const t = String(nd.nodeValue || '').replace(/\s+/g, ' ').trim();
      if (!t) continue;
      if (!out) { out = t; continue; }
      const a = out[out.length - 1], b = t[0];
      if (CJK_RE.test(a) || CJK_RE.test(b) || /[\s(\[{'"“”‘’\-–—/]/.test(a) || /[.,!?;:)\]}'"”“’·，。！？；：、]/.test(b)) out += t;
      else out += ' ' + t;
    }
    return out.replace(/\s+/g, ' ').trim();
  }

  /** 收集 root 下尚未翻译的文本块 */
  function collectBlocks(root, target) {
    if (!root) return [];
    let scope = root;
    if (root.nodeType === 9) scope = root.body || root.documentElement;
    if (!scope || scope.nodeType !== 1) return [];
    if (scope.closest && scope.closest('[data-hy]')) return [];

    const map = new Map();
    let walker;
    try {
      walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT, { acceptNode });
    } catch (e) { return []; }
    let n;
    while ((n = walker.nextNode())) {
      const block = nearestBlock(n.parentElement);
      if (!block) continue;
      let e = map.get(block);
      if (!e) { e = { el: block, nodes: [] }; map.set(block, e); }
      e.nodes.push(n);
    }

    const out = [];
    for (const e of map.values()) {
      const el = e.el;
      if (state.doneEls.has(el)) continue;
      if (el.closest && el.closest('[data-hy]')) continue;
      if (el.tagName === 'BODY' || el.tagName === 'HTML') {
        // 直接挂在 body 下的裸文本：包一层再翻译，避免译文贴到页面末尾
        const text = joinTexts(e.nodes);
        if (!text || text.length < 2 || !HY.needsTranslation(text, target)) continue;
        const wrap = document.createElement('div');
        wrap.setAttribute('data-hy', 'wrap');
        el.insertBefore(wrap, e.nodes[0]);
        for (const nd of e.nodes) wrap.appendChild(nd);
        e.el = wrap;
        e.nodes = Array.from(wrap.childNodes);
        e.text = text;
        out.push(e);
        continue;
      }
      const text = joinTexts(e.nodes);
      if (!text || text.length < 2) continue;
      if (!HY.needsTranslation(text, target)) continue;
      e.text = text;
      out.push(e);
    }
    return out;
  }

  function applyTranslation(entry, text, mode) {
    const el = entry.el;
    if (!el || !el.isConnected) return;
    if (el.querySelector(':scope > [data-hy="tr"]')) return;
    const span = document.createElement('span');
    span.setAttribute('data-hy', 'tr');
    span.setAttribute('data-mode', mode === 'replace' ? 'replace' : 'bilingual');
    span.setAttribute('lang', 'x-hy');
    span.textContent = text;
    if (mode === 'replace') {
      for (const nd of entry.nodes) {
        if (!state.replaced.has(nd)) state.replaced.set(nd, nd.nodeValue);
        nd.nodeValue = '';
      }
    }
    el.appendChild(span);
    state.doneEls.add(el);
  }

  async function runBatch(batch, session) {
    try {
      const results = await HY.translate(batch.map((b) => b.text), { scene: state.scene || 'webpage', to: state.target });
      if (session !== state.session) return;
      batch.forEach((entry, i) => {
        const tr = results && results[i] != null ? String(results[i]) : '';
        if (tr && tr.trim() && tr.trim() !== entry.text.trim()) applyTranslation(entry, tr, state.mode);
        else state.doneEls.add(entry.el);
      });
      state.done += batch.length;
    } catch (e) {
      if (session !== state.session) return;
      state.failed += batch.length;
      state.done += batch.length;
      if (!state.toastShown) {
        state.toastShown = true;
        HY.toast('翻译失败：' + ((e && e.message) || e), 'err', 5000);
      }
    }
  }

  function checkDone() {
    if (!state.active) return;
    if (state.running === 0 && state.queue.length === 0) {
      HY.pill.hide();
      if (state.total > 0) {
        const ok = state.done - state.failed;
        if (state.failed > 0 && ok === 0) { /* 错误已提示 */ }
        else if (state.failed > 0) HY.toast('翻译完成：成功 ' + ok + ' 段，失败 ' + state.failed + ' 段', 'warn', 3600);
        else HY.toast('翻译完成，共 ' + ok + ' 段', 'ok', 2000);
      }
      state.total = 0; state.done = 0; state.failed = 0;
    } else {
      HY.pill.show('翻译中 ' + Math.min(state.done, state.total) + ' / ' + state.total);
    }
  }

  async function pump(session) {
    if (session !== state.session) return;
    while (state.running < CONCURRENCY && state.queue.length) {
      const batch = state.queue.shift();
      state.running++;
      runBatch(batch, session).finally(() => {
        if (session !== state.session) return;
        state.running--;
        pump(session);
      });
    }
    checkDone();
  }

  function enqueue(entries, session) {
    if (session !== state.session || !entries.length) return;
    state.total += entries.length;
    for (let i = 0; i < entries.length; i += BATCH) state.queue.push(entries.slice(i, i + BATCH));
    pump(session);
  }

  /* ---------- 动态内容监听 ---------- */
  function queueRoot(node) {
    if (!node || !state.active) return;
    const el = node.nodeType === 1 ? node : (node.nodeType === 3 ? node.parentElement : null);
    if (!el || !el.isConnected) return;
    if (el.closest && el.closest('[data-hy]')) return;
    state.scanRoots.add(el);
    clearTimeout(state.scanTimer);
    state.scanTimer = setTimeout(runScan, 650);
  }

  function runScan() {
    if (!state.active) { state.scanRoots.clear(); return; }
    const session = state.session;
    const all = Array.from(state.scanRoots).filter((el) => el.isConnected && !state.doneEls.has(el) && !(el.closest && el.closest('[data-hy]')));
    state.scanRoots.clear();
    if (!all.length) return;
    const set = new Set(all);
    const top = all.filter((el) => {
      let p = el.parentElement;
      while (p) { if (set.has(p)) return false; p = p.parentElement; }
      return true;
    });
    const seen = new Set();
    const entries = [];
    for (const r of top) {
      for (const e of collectBlocks(r, state.target)) {
        if (!seen.has(e.el)) { seen.add(e.el); entries.push(e); }
      }
    }
    if (entries.length) enqueue(entries, session);
  }

  function startObserver() {
    stopObserver();
    state.observer = new MutationObserver((muts) => {
      if (!state.active) return;
      for (const m of muts) {
        if (m.type === 'childList' && m.addedNodes && m.addedNodes.length) {
          for (const nd of m.addedNodes) {
            if (nd.nodeType === 3) { queueRoot(nd); continue; }
            if (nd.nodeType === 1 && !(nd.closest && nd.closest('[data-hy]'))) queueRoot(nd);
          }
        }
      }
    });
    state.observer.observe(document.body || document.documentElement, { childList: true, subtree: true });
  }

  function stopObserver() {
    if (state.observer) { try { state.observer.disconnect(); } catch (e) { /* ignore */ } state.observer = null; }
    clearTimeout(state.scanTimer);
    state.scanRoots.clear();
  }

  /* ---------- 对外：翻译 / 恢复 ---------- */
  async function translatePage(opts) {
    if (state.active) { HY.toast('本页已处于翻译状态', 'info', 1500); return; }
    const settings = await HY.getSettings();
    const style = ['border', 'highlight', 'replace'].includes(settings.pageStyle) ? settings.pageStyle : 'border';
    state.target = (opts && opts.to) || settings.targetLang || 'zh-CN';
    state.style = style;
    state.mode = style === 'replace' ? 'replace' : 'bilingual';
    state.scene = 'webpage';
    document.documentElement.setAttribute('data-hy-style', style);

    const entries = collectBlocks(document.body, state.target);
    if (!entries.length) {
      HY.toast('未找到需要翻译的文本（可能已是目标语言）', 'info', 2200);
      return;
    }
    state.active = true;
    state.session++;
    state.toastShown = false;
    state.total = 0; state.done = 0; state.failed = 0;
    state.queue = []; state.running = 0;
    HY.pill.show('翻译中 0 / ' + entries.length);
    enqueue(entries, state.session);
    startObserver();
  }

  function restorePage(silent) {
    state.active = false;
    state.session++;
    state.queue = []; state.running = 0;
    state.total = 0; state.done = 0; state.failed = 0;
    stopObserver();
    HY.pill.hide();
    try { document.querySelectorAll('[data-hy="tr"], [data-hy="wrap"]').forEach((el) => el.remove()); } catch (e) { /* ignore */ }
    for (const [nd, orig] of state.replaced) {
      try { nd.nodeValue = orig; } catch (e) { /* ignore */ }
    }
    state.replaced.clear();
    state.doneEls = new WeakSet();
    document.documentElement.removeAttribute('data-hy-style');
    if (!silent) HY.toast('已恢复原页面', 'info', 1400);
  }

  async function togglePage() {
    if (state.active) { restorePage(); return; }
    await translatePage();
  }

  HY.page = { translatePage, restorePage, togglePage };

  /* ---------- 消息 ---------- */
  try {
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (!msg || msg.type !== 'HY_CMD') return;
      switch (msg.cmd) {
        case 'get-page-state':
          if (!IS_TOP) return;
          sendResponse({ ok: true, active: state.active });
          return;
        case 'translate-page':
          if (!IS_TOP) return;
          translatePage().then(() => {
            sendResponse({ ok: true, active: state.active });
          }).catch((e) => {
            sendResponse({ ok: false, error: (e && e.message) || String(e) });
          });
          return true;
        case 'restore-page':
          if (!IS_TOP) return;
          restorePage();
          sendResponse({ ok: true, active: false });
          return;
        case 'toggle-page':
          if (!IS_TOP) return;
          Promise.resolve(togglePage()).then(() => {
            sendResponse({ ok: true, active: state.active });
          }).catch((e) => {
            sendResponse({ ok: false, error: (e && e.message) || String(e) });
          });
          return true;
        case 'translate-selection':
          HY.translateSelection();
          sendResponse({ ok: true });
          return;
      }
    });
  } catch (e) { /* ignore */ }
})();
