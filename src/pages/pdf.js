/* 鲸译 · PDF 翻译工作台：pdf.js 渲染 + 文字提取成段 + DeepSeek 批量翻译 + 原位半透明覆盖 */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const els = {
    btnOpen: $('btnOpen'), fileInput: $('fileInput'), urlInput: $('urlInput'), btnLoadUrl: $('btnLoadUrl'),
    langSel: $('langSel'), btnTranslate: $('btnTranslate'),
    btnViewTr: $('btnViewTr'), btnViewOrig: $('btnViewOrig'),
    btnZoomOut: $('btnZoomOut'), btnZoomIn: $('btnZoomIn'), zoomLabel: $('zoomLabel'),
    progress: $('progress'), progressBar: $('progressBar'), progressText: $('progressText'),
    pages: $('pages'), empty: $('empty'), btnEmptyOpen: $('btnEmptyOpen'),
    dropMask: $('dropMask'), toast: $('toast')
  };

  if (!window.pdfjsLib) {
    document.body.innerHTML = '<div style="padding:40px;font:15px sans-serif">pdf.js 加载失败：请确认 vendor/pdfjs/pdf.min.js 存在。</div>';
    return;
  }
  pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('vendor/pdfjs/pdf.worker.min.js');

  const S = {
    doc: null, filename: '', pages: [], zoom: 1.5, view: 'tr',
    translating: false, cancel: false, io: null, loadSeq: 0
  };

  /* ---------- 小工具 ---------- */
  let toastTimer = 0;
  function toast(msg, type, ms) {
    els.toast.textContent = String(msg);
    els.toast.className = 'toast show' + (type ? ' ' + type : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { els.toast.classList.remove('show'); }, ms || 3000);
  }
  function setProgress(ratio, text) {
    els.progress.classList.remove('hidden');
    els.progressBar.style.width = Math.round(Math.max(0, Math.min(1, ratio)) * 100) + '%';
    if (text) els.progressText.textContent = text;
  }
  function hideProgress() { els.progress.classList.add('hidden'); }
  function fmtPct(r) { return Math.round(r * 100) + '%'; }
  function setEmpty(show) { els.empty.classList.toggle('hidden', !show); }

  async function loadSettings() {
    try {
      const { settings } = await chrome.storage.local.get('settings');
      return Object.assign({}, self.HY_DEFAULTS, settings || {});
    } catch (e) { return Object.assign({}, self.HY_DEFAULTS); }
  }

  async function apiTranslate(texts, opts) {
    let r;
    try {
      r = await chrome.runtime.sendMessage(Object.assign({ type: 'HY_TRANSLATE', texts }, opts));
    } catch (e) {
      const err = new Error('扩展后台未响应，请重新加载扩展后重试'); err.fatal = false; throw err;
    }
    if (!r || !r.ok) {
      const err = new Error((r && r.error) || '翻译失败');
      err.fatal = !!(r && (r.code === 'NO_API_KEY' || r.code === 'AUTH' || r.code === 'BALANCE' || r.code === 'BAD_CONFIG'));
      throw err;
    }
    return r.results || texts;
  }

  /* ---------- 语言下拉 ---------- */
  (function initLangs() {
    (self.HY_LANGS || []).forEach(([code, name]) => {
      const o = document.createElement('option');
      o.value = code; o.textContent = name + '（' + code + '）';
      els.langSel.appendChild(o);
    });
  })();

  /* ---------- 渲染与缩放 ---------- */
  function setZoom(z) {
    S.zoom = Math.max(0.6, Math.min(3, Math.round(z * 100) / 100));
    els.zoomLabel.textContent = Math.round(S.zoom * 100) + '%';
    for (const rec of S.pages) {
      const w = Math.round(rec.baseW * S.zoom), h = Math.round(rec.baseH * S.zoom);
      rec.wrap.style.width = w + 'px';
      rec.wrap.style.height = h + 'px';
      rec.canvas.style.width = w + 'px';
      rec.canvas.style.height = h + 'px';
      rec.overlay.style.width = w + 'px';
      rec.overlay.style.height = h + 'px';
      rec.canvas.classList.add('stale');
      if (rec.blocks && rec.blockEls && rec.blockEls.length) positionBlocks(rec);
    }
    clearTimeout(setZoom._t);
    setZoom._t = setTimeout(() => {
      for (const rec of S.pages) {
        if (rec.renderTask) { try { rec.renderTask.cancel(); } catch (e) { /* ignore */ } }
      }
      renderVisible();
    }, 130);
  }

  async function renderPage(rec) {
    if (rec.rendering) { rec.pendingRender = true; return; }
    rec.rendering = true;
    try {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const vp = rec.page.getViewport({ scale: S.zoom * dpr });
      rec.canvas.width = Math.max(1, Math.round(vp.width));
      rec.canvas.height = Math.max(1, Math.round(vp.height));
      const ctx = rec.canvas.getContext('2d', { alpha: false });
      if (rec.renderTask) { try { rec.renderTask.cancel(); } catch (e) { /* ignore */ } }
      const task = rec.page.render({ canvasContext: ctx, viewport: vp });
      rec.renderTask = task;
      await task.promise;
      if (rec.renderTask === task) rec.renderTask = null;
      rec.rendered = true;
      rec.canvas.classList.remove('stale');
    } catch (e) {
      if (!e || e.name !== 'RenderingCancelledException') console.warn('[HY] render failed', e);
    } finally {
      rec.rendering = false;
      if (rec.pendingRender) {
        rec.pendingRender = false;
        renderPage(rec);
      }
    }
  }

  function isNearViewport(el, margin) {
    const r = el.getBoundingClientRect();
    return r.bottom > -(margin || 500) && r.top < (window.innerHeight || 800) + (margin || 500);
  }

  function renderVisible() {
    for (const rec of S.pages) {
      if (isNearViewport(rec.wrap, 600)) renderPage(rec);
    }
  }

  function setupObserver() {
    if (S.io) { try { S.io.disconnect(); } catch (e) { /* ignore */ } }
    S.io = new IntersectionObserver((entries) => {
      for (const en of entries) {
        if (en.isIntersecting) {
          const rec = S.pages.find((p) => p.wrap === en.target);
          if (rec) renderPage(rec);
        }
      }
    }, { rootMargin: '500px 0px' });
    for (const rec of S.pages) S.io.observe(rec.wrap);
  }

  /* ---------- 载入 PDF ---------- */
  function cleanupDoc() {
    S.cancel = true;
    if (S.io) { try { S.io.disconnect(); } catch (e) { /* ignore */ } S.io = null; }
    for (const rec of S.pages) {
      if (rec.renderTask) { try { rec.renderTask.cancel(); } catch (e) { /* ignore */ } }
    }
    S.pages = [];
    els.pages.innerHTML = '';
    if (S.doc) { try { S.doc.destroy(); } catch (e) { /* ignore */ } }
    S.doc = null;
    els.btnTranslate.disabled = true;
    els.btnTranslate.textContent = '翻译全文';
    S.translating = false;
  }

  async function loadFromData(arrayBuffer, name) {
    const seq = ++S.loadSeq;
    cleanupDoc();
    setEmpty(false);
    setProgress(0.05, '解析 PDF：' + (name || ''));
    try {
      const data = new Uint8Array(arrayBuffer);
      const doc = await pdfjsLib.getDocument({ data, useSystemFonts: true }).promise;
      if (seq !== S.loadSeq) { try { doc.destroy(); } catch (e) { /* ignore */ } return; }
      S.doc = doc;
      S.filename = name || 'document';
      document.title = S.filename + ' · 鲸译 PDF 翻译';

      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i);
        if (seq !== S.loadSeq) return;
        const vp = page.getViewport({ scale: 1 });
        const wrap = document.createElement('div');
        wrap.className = 'pdf-page';
        wrap.dataset.page = String(i);
        const canvas = document.createElement('canvas');
        const overlay = document.createElement('div');
        overlay.className = 'pdf-overlay';
        const num = document.createElement('div');
        num.className = 'pdf-num';
        num.textContent = i + ' / ' + doc.numPages;
        wrap.append(canvas, overlay, num);
        els.pages.appendChild(wrap);
        const rec = {
          num: i, page, vp1: vp, baseW: vp.width, baseH: vp.height,
          wrap, canvas, overlay, rendered: false, rendering: false, renderTask: null,
          blocks: null, blockEls: [], translatedTo: '', failedBlocks: 0
        };
        S.pages.push(rec);
        setProgress(0.05 + 0.25 * (i / doc.numPages), '构建页面：' + i + ' / ' + doc.numPages);
      }
      setZoom(S.zoom);
      setupObserver();
      renderVisible();
      els.btnTranslate.disabled = false;
      hideProgress();
      const settings = await loadSettings();
      const needsKey = self.HY_REQUIRES_API_KEY ? self.HY_REQUIRES_API_KEY(settings.provider) : true;
      if (needsKey && (!settings.apiKey || !String(settings.apiKey).trim())) toast('提示：尚未配置 API Key，翻译前请先到扩展设置中填写', 'warn', 4200);
      else toast('已加载 ' + doc.numPages + ' 页，点击「翻译全文」开始', 'ok', 2400);
    } catch (e) {
      if (seq !== S.loadSeq) return;
      cleanupDoc();
      setEmpty(true);
      hideProgress();
      toast('读取 PDF 失败：' + ((e && e.message) || e), 'err', 5200);
    }
  }

  async function loadFromFile(file) {
    if (!file) return;
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') { toast('请选择 PDF 文件', 'err'); return; }
    if (file.size > 150 * 1024 * 1024) { toast('文件超过 150MB，暂不支持', 'err'); return; }
    try {
      const buf = await file.arrayBuffer();
      await loadFromData(buf, file.name);
    } catch (e) {
      toast('读取本地文件失败：' + ((e && e.message) || e), 'err');
    }
  }

  async function loadFromUrl(url) {
    url = String(url || '').trim();
    if (!url) { toast('请输入 PDF 网址', 'err'); return; }
    if (!/^https?:\/\//i.test(url)) { toast('请输入 http(s) 开头的 PDF 网址', 'err'); return; }
    const seq = ++S.loadSeq;
    cleanupDoc();
    setEmpty(false);
    setProgress(0.02, '下载 PDF…');
    try {
      const res = await fetch(url, { credentials: 'omit' });
      if (!res.ok) throw new Error('HTTP ' + res.status + '（链接可能需要登录，或服务器禁止跨域下载，请改用本地文件）');
      const buf = await res.arrayBuffer();
      if (seq !== S.loadSeq) return;
      const head = new TextDecoder('latin1').decode(new Uint8Array(buf.slice(0, 5)));
      if (head.indexOf('%PDF') !== 0) throw new Error('该地址返回的不是 PDF 文件');
      let name = 'document.pdf';
      try {
        const u = new URL(url);
        name = decodeURIComponent((u.pathname.split('/').pop() || 'document.pdf'));
        if (!/\.pdf$/i.test(name)) name += '.pdf';
      } catch (e) { /* ignore */ }
      await loadFromData(buf, name);
    } catch (e) {
      if (seq !== S.loadSeq) return;
      cleanupDoc();
      setEmpty(true);
      hideProgress();
      toast('加载网址失败：' + ((e && e.message) || e), 'err', 5600);
    }
  }

  /* ---------- 文字提取：items → lines → paragraphs ---------- */
  const CJK_RE = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff]/;

  async function extractBlocks(rec) {
    if (rec.blocks) return rec.blocks;
    const tc = await rec.page.getTextContent();
    const vp = rec.vp1;
    const items = [];
    for (const it of tc.items) {
      if (!it.str || !it.str.trim()) continue;
      const tx = pdfjsLib.Util.transform(vp.transform, it.transform);
      const fontH = Math.hypot(tx[2], tx[3]) || 10;
      const w = (typeof it.width === 'number' && it.width > 0) ? it.width : (it.str.length * fontH * 0.55);
      items.push({ str: it.str, x: tx[4], y: tx[5] - fontH, w, h: fontH });
    }
    if (!items.length) { rec.blocks = []; return rec.blocks; }

    items.sort((a, b) => (a.y - b.y) || (a.x - b.x));

    // 聚合成行
    const lines = [];
    for (const it of items) {
      const cy = it.y + it.h / 2;
      let line = null;
      for (let i = lines.length - 1; i >= 0 && i >= lines.length - 8; i--) {
        const L = lines[i];
        if (Math.abs(L.cy - cy) < Math.max(L.h, it.h) * 0.55) { line = L; break; }
      }
      if (!line) {
        line = { parts: [], x: it.x, x2: it.x + it.w, y: it.y, h: it.h, cy, text: '' };
        lines.push(line);
      }
      line.parts.push(it);
      line.x = Math.min(line.x, it.x);
      line.x2 = Math.max(line.x2, it.x + it.w);
      line.y = Math.min(line.y, it.y);
      line.h = Math.max(line.h, it.h);
    }
    lines.sort((a, b) => (a.y - b.y) || (a.x - b.x));

    for (const L of lines) {
      L.parts.sort((a, b) => a.x - b.x);
      let text = '';
      let prev = null;
      for (const p of L.parts) {
        const s = p.str.replace(/\s+/g, ' ');
        if (!s.trim() && !prev) continue;
        if (prev) {
          const gap = p.x - (prev.x + prev.w);
          const a = text[text.length - 1] || '';
          const b = s[0] || '';
          const cjk = CJK_RE.test(a) || CJK_RE.test(b);
          if (gap > Math.max(0.8, p.h * 0.22) && !cjk && !/^\s/.test(s) && !/\s$/.test(text)) text += ' ';
        }
        text += s;
        prev = p;
      }
      L.text = text.replace(/\s+/g, ' ').trim();
      L.w = Math.max(1, L.x2 - L.x);
      // 行高收敛，避免把上下标撑大
      L.h = Math.min(L.h, (L.parts[0] && L.parts[0].h) || L.h);
    }

    const good = lines.filter((L) => L.text.length >= 2 && /\p{L}/u.test(L.text));

    // 行合并为段
    const blocks = [];
    for (const L of good) {
      const prev = blocks[blocks.length - 1];
      let merged = false;
      if (prev) {
        const gap = L.y - (prev.y + prev.h);
        const overlap = Math.min(prev.x + prev.w, L.x + L.w) - Math.max(prev.x, L.x);
        const minW = Math.max(1, Math.min(prev.w, L.w));
        const hDiff = Math.abs(L.h - prev.fontH) <= Math.max(2.5, prev.fontH * 0.6);
        const sameCol = (overlap > minW * 0.55) || (Math.abs(L.x - prev.x) <= Math.max(9, prev.fontH * 0.8));
        if (hDiff && sameCol && gap >= -prev.fontH * 0.6 && gap <= prev.fontH * 1.15 && (prev.text.length + L.text.length) < 1400) {
          const endsSentence = /[.!?。！？:：;；]$/.test(prev.text) && prev.w < Math.max(L.w * 0.72, 1);
          const nextLower = /^[a-zà-öø-ÿ,.;:!?)\]]/.test(L.text);
          if (!endsSentence || nextLower) {
            let sep = ' ';
            if (CJK_RE.test(prev.text[prev.text.length - 1]) || CJK_RE.test(L.text[0])) sep = '';
            if (/-$/.test(prev.text) && /^[a-zà-öø-ÿ]/.test(L.text)) { prev.text = prev.text.slice(0, -1); sep = ''; }
            prev.text += sep + L.text;
            const right = Math.max(prev.x + prev.w, L.x + L.w);
            const bottom = Math.max(prev.y + prev.h, L.y + L.h);
            prev.x = Math.min(prev.x, L.x);
            prev.y = Math.min(prev.y, L.y);
            prev.w = right - prev.x;
            prev.h = bottom - prev.y;
            prev.fontH = Math.max(prev.fontH, L.h);
            merged = true;
          }
        }
      }
      if (!merged) {
        blocks.push({ x: L.x, y: L.y, w: L.w, h: L.h, fontH: L.h, text: L.text });
      }
    }
    rec.blocks = blocks;
    return blocks;
  }

  /* ---------- 覆盖层 ---------- */
  function positionBlocks(rec) {
    const z = S.zoom;
    const pad = 1.5;
    rec.blocks.forEach((b, i) => {
      const el = rec.blockEls[i];
      if (!el) return;
      el.style.left = Math.max(0, (b.x - pad) * z) + 'px';
      el.style.top = Math.max(0, (b.y - pad) * z) + 'px';
      el.style.width = Math.max(4, (b.w + pad * 2) * z) + 'px';
      el.style.height = Math.max(4, (b.h + pad * 2) * z) + 'px';
      el.style.fontSize = Math.max(6, b.fontH * z * 0.94) + 'px';
      el.style.paddingLeft = Math.max(1.5, 2 * z * 0.7) + 'px';
      el.style.paddingRight = Math.max(1.5, 2 * z * 0.7) + 'px';
    });
    requestAnimationFrame(() => fitBlocks(rec));
  }

  function fitBlocks(rec) {
    if (!rec.blockEls || !rec.blockEls.length) return;
    rec.blocks.forEach((b, i) => {
      const el = rec.blockEls[i];
      if (!el || !el.isConnected) return;
      let fs = Math.max(6, b.fontH * S.zoom * 0.94);
      el.style.fontSize = fs + 'px';
      let guard = 0;
      while (el.scrollHeight > el.clientHeight + 1 && fs > 5.5 && guard++ < 16) {
        fs = Math.max(5.5, fs * 0.9);
        el.style.fontSize = fs + 'px';
      }
    });
  }

  function buildOverlay(rec, blocks, translations, to, failed) {
    rec.overlay.textContent = '';
    rec.blockEls = [];
    blocks.forEach((b, idx) => {
      const tr = translations[idx];
      if (!tr || !tr.trim() || tr.trim() === b.text.trim()) { rec.blockEls.push(null); return; }
      const el = document.createElement('div');
      el.className = 'pdf-block';
      el.textContent = tr;
      el.title = '原文：' + b.text;
      rec.overlay.appendChild(el);
      rec.blockEls.push(el);
    });
    rec.translatedTo = to;
    rec.failedBlocks = failed || 0;
    positionBlocks(rec);
  }

  /* ---------- 翻译全文 ---------- */
  async function translateAll() {
    if (!S.doc || S.translating) return;
    const settings = await loadSettings();
    const needsKey = self.HY_REQUIRES_API_KEY ? self.HY_REQUIRES_API_KEY(settings.provider) : true;
    if (needsKey && (!settings.apiKey || !String(settings.apiKey).trim())) {
      toast('尚未配置 API Key：请打开扩展设置填写后重试', 'err', 4200);
      return;
    }
    const to = els.langSel.value || settings.targetLang;
    S.translating = true;
    S.cancel = false;
    els.btnTranslate.textContent = '停止翻译';
    const total = S.pages.length;
    const B = 12;
    let pagesSkipped = 0, failTotal = 0, okTotal = 0, fatalErr = null;

    try {
      for (let i = 0; i < total; i++) {
        if (S.cancel) break;
        const rec = S.pages[i];
        if (rec.translatedTo === to && !rec.failedBlocks && rec.blocks) { pagesSkipped++; continue; }
        // 若上次该页有失败段：整页重译，成功段命中后台缓存、失败段重新请求
        setProgress(i / total, '识别文字：第 ' + (i + 1) + ' / ' + total + ' 页');
        let blocks;
        try {
          blocks = await extractBlocks(rec);
        } catch (e) {
          console.warn('[HY] extract failed on page', rec.num, e);
          failTotal += 1;
          continue;
        }
        if (!blocks.length) {
          rec.overlay.textContent = '';
          rec.blockEls = [];
          rec.translatedTo = to;
          rec.failedBlocks = 0;
          continue;
        }
        const out = new Array(blocks.length);
        let failedHere = 0;
        for (let j = 0; j < blocks.length; j += B) {
          if (S.cancel) break;
          const part = blocks.slice(j, j + B);
          try {
            const tr = await apiTranslate(part.map((b) => b.text), { scene: 'pdf', to });
            for (let k = 0; k < part.length; k++) {
              out[j + k] = (tr && tr[k] != null && String(tr[k]).trim()) ? String(tr[k]) : part[k].text;
            }
            okTotal += part.length;
          } catch (e) {
            if (e && e.fatal) { fatalErr = e; break; }
            for (let k = 0; k < part.length; k++) out[j + k] = part[k].text;
            failedHere += part.length;
            failTotal += part.length;
          }
          setProgress((i + Math.min(blocks.length, j + part.length) / blocks.length) / total,
            '翻译第 ' + (i + 1) + ' / ' + total + ' 页 · ' + Math.min(blocks.length, j + part.length) + ' / ' + blocks.length + ' 段');
        }
        if (fatalErr) break;
        if (S.cancel) break;
        buildOverlay(rec, blocks, out, to, failedHere);
      }

      if (fatalErr) {
        toast('翻译中止：' + fatalErr.message, 'err', 6000);
      } else if (S.cancel) {
        toast('已停止翻译（已完成 ' + okTotal + ' 段）', 'warn', 2800);
      } else if (failTotal > 0) {
        toast('翻译完成，但有 ' + failTotal + ' 段失败并保留原文；可再次点击「翻译全文」重试失败部分', 'warn', 5600);
      } else if (pagesSkipped === total && okTotal === 0) {
        toast('PDF 已翻译完成，点击上方「原文 / 译文」切换对照', 'ok', 2600);
      } else {
        toast('PDF 翻译完成 ✓ 共 ' + okTotal + ' 段 · 点击「原文 / 译文」切换对照', 'ok', 3200);
      }
    } finally {
      S.translating = false;
      els.btnTranslate.textContent = '翻译全文';
      hideProgress();
    }
  }

  /* ---------- 事件绑定 ---------- */
  els.btnOpen.addEventListener('click', () => els.fileInput.click());
  els.btnEmptyOpen.addEventListener('click', () => els.fileInput.click());
  els.fileInput.addEventListener('change', () => {
    const f = els.fileInput.files && els.fileInput.files[0];
    els.fileInput.value = '';
    if (f) loadFromFile(f);
  });
  els.btnLoadUrl.addEventListener('click', () => loadFromUrl(els.urlInput.value));
  els.urlInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); loadFromUrl(els.urlInput.value); }
  });

  els.btnTranslate.addEventListener('click', () => {
    if (S.translating) { S.cancel = true; els.btnTranslate.textContent = '正在停止…'; }
    else translateAll();
  });

  els.btnZoomIn.addEventListener('click', () => setZoom(S.zoom + 0.15));
  els.btnZoomOut.addEventListener('click', () => setZoom(S.zoom - 0.15));

  function setView(v) {
    S.view = v;
    document.body.classList.toggle('view-orig', v === 'orig');
    els.btnViewTr.classList.toggle('active', v !== 'orig');
    els.btnViewOrig.classList.toggle('active', v === 'orig');
  }
  els.btnViewTr.addEventListener('click', () => setView('tr'));
  els.btnViewOrig.addEventListener('click', () => setView('orig'));

  els.langSel.addEventListener('change', () => {
    // 切换目标语言后，已有译文仍保留直到重新翻译；按钮可再次点击
    if (S.pages.length) toast('目标语言已切换为 ' + els.langSel.options[els.langSel.selectedIndex].text + '，点击「翻译全文」重新翻译', 'info', 2600);
  });

  // 拖拽
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth++;
    els.dropMask.classList.remove('hidden');
  });
  window.addEventListener('dragover', (e) => { e.preventDefault(); });
  window.addEventListener('dragleave', (e) => {
    e.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) els.dropMask.classList.add('hidden');
  });
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    els.dropMask.classList.add('hidden');
    const files = e.dataTransfer && e.dataTransfer.files;
    if (files && files.length) {
      const pdfFile = Array.from(files).find((f) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf');
      if (pdfFile) loadFromFile(pdfFile);
      else toast('请拖入 PDF 文件', 'err');
      return;
    }
    const text = e.dataTransfer && e.dataTransfer.getData('text/uri-list');
    if (text) loadFromUrl(text.split(/\r?\n/)[0]);
  });

  window.addEventListener('resize', () => {
    clearTimeout(setZoom._resizeT);
    setZoom._resizeT = setTimeout(renderVisible, 200);
  });

  /* ---------- 初始化 ---------- */
  (async function init() {
    const settings = await loadSettings();
    els.langSel.value = settings.targetLang || 'zh-CN';
    if (!els.langSel.value) els.langSel.value = 'zh-CN';

    const params = new URLSearchParams(location.search);
    const url = params.get('url');
    if (url) {
      els.urlInput.value = url;
      await loadFromUrl(url);
    }
  })();
})();
