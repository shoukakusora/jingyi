/* 鲸译 · 图片 / 漫画翻译工作台：上传/粘贴/网址 → 视觉模型识别翻译 → 覆盖展示 / 导出 PNG */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const els = {
    modeGroup: $('modeGroup'), langSel: $('langSel'),
    btnUpload: $('btnUpload'), fileInput: $('fileInput'),
    btnTranslate: $('btnTranslate'), btnView: $('btnView'), btnExport: $('btnExport'), btnCopy: $('btnCopy'),
    stage: $('stage'), empty: $('empty'), workspace: $('workspace'),
    imgWrap: $('imgWrap'), previewImg: $('previewImg'), overlay: $('overlay'), loading: $('loading'), info: $('info'),
    urlInput: $('urlInput'), btnLoadUrl: $('btnLoadUrl'), btnEmptyUpload: $('btnEmptyUpload'),
    dropMask: $('dropMask'), toast: $('toast')
  };

  const S = {
    origImg: null, origDataUrl: '', visionDataUrl: '', baseName: 'image',
    blocks: [], blockEls: [], mode: 'image', view: 'tr', busy: false, loadSeq: 0
  };

  let toastTimer = 0;
  function toast(msg, type, ms) {
    els.toast.textContent = String(msg);
    els.toast.className = 'toast show' + (type ? ' ' + type : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { els.toast.classList.remove('show'); }, ms || 3000);
  }

  async function loadSettings() {
    try {
      const { settings } = await chrome.storage.local.get('settings');
      return Object.assign({}, self.HY_DEFAULTS, settings || {});
    } catch (e) { return Object.assign({}, self.HY_DEFAULTS); }
  }

  (function initLangs() {
    (self.HY_LANGS || []).forEach(([code, name]) => {
      const o = document.createElement('option');
      o.value = code; o.textContent = name + '（' + code + '）';
      els.langSel.appendChild(o);
    });
  })();

  /* ---------- 视图状态 ---------- */
  function setInfo(text) { els.info.textContent = text || ''; }

  function setView(v) {
    S.view = v;
    els.imgWrap.setAttribute('data-view', v);
    els.btnView.textContent = v === 'orig' ? '显示译文' : '显示原文';
  }

  function updateButtons() {
    const hasBlocks = S.blocks.length > 0;
    els.btnView.disabled = !hasBlocks;
    els.btnExport.disabled = !hasBlocks;
    els.btnCopy.disabled = !hasBlocks;
    els.btnTranslate.disabled = !S.visionDataUrl || S.busy;
  }

  function showLoading(on) {
    els.loading.classList.toggle('hidden', !on);
  }

  /* ---------- 载入图片 ---------- */
  async function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || ''));
      fr.onerror = () => reject(new Error('读取文件失败'));
      fr.readAsDataURL(file);
    });
  }

  /** 生成发送给视觉模型的版本：最长边 ≤1600，或体积过大时压缩为 JPEG */
  function makeVisionData(img, dataUrl) {
    const MAX = 1600;
    const iw = img.naturalWidth, ih = img.naturalHeight;
    const needResize = Math.max(iw, ih) > MAX;
    if (!needResize && dataUrl.length < 3.2 * 1024 * 1024) return dataUrl;
    const s = Math.min(1, MAX / Math.max(iw, ih));
    const w = Math.max(1, Math.round(iw * s)), h = Math.max(1, Math.round(ih * s));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return c.toDataURL('image/jpeg', 0.9);
  }

  function clearBlocks() {
    S.blocks = []; S.blockEls = [];
    els.overlay.textContent = '';
    setView('tr');
    updateButtons();
  }

  async function setImage(dataUrl, name) {
    const seq = ++S.loadSeq;
    if (!/^data:image\//i.test(dataUrl || '')) throw new Error('不支持的图片数据');
    const img = new Image();
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error('图片解码失败'));
      img.src = dataUrl;
    });
    if (seq !== S.loadSeq) return;
    S.origImg = img;
    S.origDataUrl = dataUrl;
    S.baseName = String(name || 'image').replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[\\/:*?"<>|]/g, '_').slice(0, 50) || 'image';
    try { S.visionDataUrl = makeVisionData(img, dataUrl); }
    catch (e) { S.visionDataUrl = dataUrl; }
    S.blocks = []; S.blockEls = [];
    els.overlay.textContent = '';
    els.previewImg.src = dataUrl;
    els.empty.classList.add('hidden');
    els.workspace.classList.remove('hidden');
    setView('tr');
    setInfo('已载入 ' + img.naturalWidth + ' × ' + img.naturalHeight + ' · 选择模式与目标语言后点击「翻译图片」');
    updateButtons();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function loadFile(file) {
    if (!file) return;
    if (file.type && !/^image\//.test(file.type)) { toast('请选择图片文件（PNG / JPG / WebP / GIF 等）', 'err'); return; }
    if (file.size > 40 * 1024 * 1024) { toast('图片超过 40MB，请压缩后重试', 'err'); return; }
    try {
      const dataUrl = await fileToDataUrl(file);
      await setImage(dataUrl, file.name || 'image');
    } catch (e) {
      toast('载入图片失败：' + ((e && e.message) || e), 'err', 4200);
    }
  }

  async function loadFromUrl(url) {
    url = String(url || '').trim();
    if (!url) { toast('请输入图片网址', 'err'); return; }
    if (!/^https?:\/\//i.test(url) && !/^data:image\//i.test(url)) { toast('请输入 http(s) 开头的图片网址', 'err'); return; }
    toast('正在下载图片…', 'info', 1500);
    setInfo('正在下载图片…');
    try {
      let dataUrl = url;
      if (!/^data:image\//i.test(url)) {
        const r = await chrome.runtime.sendMessage({ type: 'HY_IMAGE_FETCH', url });
        if (!r || !r.ok) throw new Error((r && r.error) || '图片下载失败');
        dataUrl = r.dataUrl;
      }
      let name = 'image';
      try { name = decodeURIComponent((new URL(url).pathname.split('/').pop() || 'image')); } catch (e) { /* ignore */ }
      await setImage(dataUrl, name);
    } catch (e) {
      setInfo('');
      toast('加载图片失败：' + ((e && e.message) || e), 'err', 5000);
    }
  }

  /* ---------- 渲染覆盖块 ---------- */
  function renderBlocks() {
    els.overlay.textContent = '';
    S.blockEls = [];
    for (const b of S.blocks) {
      const box = b.box;
      const blk = document.createElement('div');
      blk.className = 'st-block';
      blk.dataset.kind = b.kind || 'other';
      blk.style.left = (box[0] / 10) + '%';
      blk.style.top = (box[1] / 10) + '%';
      blk.style.width = ((box[2] - box[0]) / 10) + '%';
      blk.style.height = ((box[3] - box[1]) / 10) + '%';
      const span = document.createElement('span');
      span.className = 'st-text';
      span.textContent = b.translation || b.original || '';
      blk.title = b.original ? ('原文：' + b.original) : '';
      blk.appendChild(span);
      els.overlay.appendChild(blk);
      S.blockEls.push({ blk, span, b });
    }
    requestAnimationFrame(fitAll);
  }

  function fitAll() {
    for (const it of S.blockEls) {
      const blk = it.blk, span = it.span;
      if (!blk.isConnected) continue;
      const w = blk.clientWidth - 6, h = blk.clientHeight - 2;
      if (w < 4 || h < 4) continue;
      let size = Math.max(9, Math.min(30, Math.round(h * 0.56)));
      span.style.fontSize = size + 'px';
      let guard = 0;
      while (size > 7 && guard++ < 16) {
        const r = span.getBoundingClientRect();
        if (r.height <= h + 0.5 && r.width <= w + 0.5) break;
        size -= 1;
        span.style.fontSize = size + 'px';
      }
    }
  }

  /* ---------- 翻译 ---------- */
  async function translate() {
    if (!S.visionDataUrl || S.busy) return;
    const settings = await loadSettings();
    const needsKey = self.HY_REQUIRES_API_KEY ? self.HY_REQUIRES_API_KEY(settings.provider) : true;
    if (needsKey && (!settings.apiKey || !String(settings.apiKey).trim())) {
      toast('尚未配置 API Key：请先在扩展设置中填写', 'err', 4200);
      return;
    }
    S.busy = true;
    updateButtons();
    els.btnTranslate.textContent = '识别翻译中…';
    showLoading(true);
    setView('tr');
    els.overlay.textContent = '';
    try {
      const to = els.langSel.value || settings.targetLang;
      const res = await chrome.runtime.sendMessage({
        type: 'HY_VISION', image: S.visionDataUrl, mode: S.mode, to, from: 'auto'
      });
      if (!res || !res.ok) throw new Error((res && res.error) || '识别翻译失败');
      S.blocks = res.blocks || [];
      S.blockEls = [];
      renderBlocks();
      updateButtons();
      setInfo('识别到 ' + S.blocks.length + ' 个文字区域 · ' + (S.mode === 'manga' ? '漫画模式' : '图片模式') + ' · 目标：' + (self.HY_LANG_NAME(to) || to));
      if (!S.blocks.length) toast('未在图片中识别到可翻译文字', 'warn', 2600);
      else toast('翻译完成 ✓ 可切换「显示原文」对照，或导出译文 PNG', 'ok', 3000);
    } catch (e) {
      toast('翻译失败：' + ((e && e.message) || e), 'err', 5400);
      setInfo('翻译失败，请重试');
    } finally {
      S.busy = false;
      els.btnTranslate.textContent = '翻译图片';
      showLoading(false);
      updateButtons();
    }
  }

  /* ---------- 导出 PNG ---------- */
  function roundRect(ctx, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.arcTo(x + w, y, x + w, y + r, r);
    ctx.lineTo(x + w, y + h - r);
    ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
    ctx.lineTo(x + r, y + h);
    ctx.arcTo(x, y + h, x, y + h - r, r);
    ctx.lineTo(x, y + r);
    ctx.arcTo(x, y, x + r, y, r);
    ctx.closePath();
  }

  const CJK_CHAR = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/;

  function wrapText(ctx, text, maxWidth) {
    const out = [];
    const paragraphs = String(text || '').split(/\n/);
    for (const para of paragraphs) {
      if (!para.trim()) { out.push(''); continue; }
      const tokens = para.match(/[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]|[A-Za-z0-9À-ÿ'’_-]+|\s+|./g) || [para];
      let line = '';
      for (const tk of tokens) {
        const test = line + tk;
        if (line && ctx.measureText(test).width > maxWidth) {
          out.push(line.trim());
          line = /^\s+$/.test(tk) ? '' : tk;
          if (ctx.measureText(line).width > maxWidth) {
            let cur = '';
            for (const ch of line) {
              if (cur && ctx.measureText(cur + ch).width > maxWidth) { out.push(cur); cur = ch; }
              else cur += ch;
            }
            line = cur;
          }
        } else line = test;
      }
      if (line.trim()) out.push(line.trim());
    }
    return out.filter((l, i) => l || (i > 0 && i < out.length - 1));
  }

  function exportPng() {
    if (!S.origImg || !S.blocks.length) { toast('请先完成翻译', 'warn'); return; }
    try {
      const iw = S.origImg.naturalWidth, ih = S.origImg.naturalHeight;
      const scale = Math.min(1, 4000 / Math.max(iw, ih));
      const w = Math.max(1, Math.round(iw * scale)), h = Math.max(1, Math.round(ih * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(S.origImg, 0, 0, w, h);
      const fontFamily = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", "Hiragino Sans GB", sans-serif';

      for (const b of S.blocks) {
        const [x0, y0, x1, y1] = b.box;
        const bx = x0 / 1000 * w, by = y0 / 1000 * h;
        const bw = (x1 - x0) / 1000 * w, bh = (y1 - y0) / 1000 * h;
        if (bw < 2 || bh < 2) continue;
        const radius = Math.min(6 * scale, bw / 4, bh / 4);
        ctx.fillStyle = b.kind === 'sfx' ? '#fef3c7' : '#ffffff';
        roundRect(ctx, bx, by, bw, bh, radius);
        ctx.fill();
        ctx.strokeStyle = b.kind === 'sfx' ? 'rgba(217, 119, 6, 0.45)' : 'rgba(37, 99, 235, 0.38)';
        ctx.lineWidth = Math.max(1, 1.2 * scale);
        roundRect(ctx, bx, by, bw, bh, radius);
        ctx.stroke();

        const padX = Math.max(2, bw * 0.035), padY = Math.max(1, bh * 0.04);
        const maxW = Math.max(4, bw - padX * 2), maxH = Math.max(4, bh - padY * 2);
        let fs = Math.max(8, Math.min(bh * 0.55, bw * 0.6));
        let lines = [];
        const text = b.translation || b.original || '';
        for (let iter = 0; iter < 26; iter++) {
          ctx.font = '600 ' + fs + 'px ' + fontFamily;
          lines = wrapText(ctx, text, maxW);
          if (lines.length * fs * 1.16 <= maxH || fs <= 7) break;
          fs *= 0.88;
        }
        const lineH = fs * 1.16;
        ctx.fillStyle = '#0f172a';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        let ty = by + bh / 2 - (lines.length * lineH) / 2 + lineH / 2;
        for (const ln of lines) {
          ctx.fillText(ln, bx + bw / 2, ty);
          ty += lineH;
        }
      }
      canvas.toBlob((blob) => {
        if (!blob) { toast('导出失败，图片可能过大', 'err'); return; }
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = (S.baseName || 'image') + '.translated.png';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 15000);
        toast('已导出译文图片：' + a.download, 'ok', 2600);
      }, 'image/png');
    } catch (e) {
      toast('导出失败：' + ((e && e.message) || e), 'err', 4200);
    }
  }

  /* ---------- 事件 ---------- */
  els.btnUpload.addEventListener('click', () => els.fileInput.click());
  els.btnEmptyUpload.addEventListener('click', () => els.fileInput.click());
  els.fileInput.addEventListener('change', () => {
    const f = els.fileInput.files && els.fileInput.files[0];
    els.fileInput.value = '';
    if (f) loadFile(f);
  });
  els.btnLoadUrl.addEventListener('click', () => loadFromUrl(els.urlInput.value));
  els.urlInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); loadFromUrl(els.urlInput.value); }
  });
  els.btnTranslate.addEventListener('click', translate);
  els.btnExport.addEventListener('click', exportPng);
  els.btnView.addEventListener('click', () => setView(S.view === 'orig' ? 'tr' : 'orig'));
  els.btnCopy.addEventListener('click', async () => {
    const text = S.blocks.map((b) => b.translation || b.original || '').filter(Boolean).join('\n');
    if (!text) { toast('暂无可复制的译文', 'warn'); return; }
    try { await navigator.clipboard.writeText(text); toast('已复制全部译文', 'ok'); }
    catch (e) { toast('复制失败', 'err'); }
  });

  els.modeGroup.addEventListener('click', (e) => {
    const btn = e.target.closest('.seg');
    if (!btn) return;
    const mode = btn.dataset.mode === 'manga' ? 'manga' : 'image';
    if (mode === S.mode) return;
    S.mode = mode;
    els.modeGroup.querySelectorAll('.seg').forEach((b) => b.classList.toggle('active', b === btn));
    if (S.blocks.length) toast('已切换为' + (mode === 'manga' ? '漫画模式' : '图片模式') + '，点击「翻译图片」重新识别', 'info', 2400);
  });

  els.langSel.addEventListener('change', () => {
    if (S.blocks.length) toast('目标语言已切换，点击「翻译图片」重新翻译', 'info', 2200);
  });

  // 粘贴剪贴板图片
  window.addEventListener('paste', (e) => {
    const items = e.clipboardData && e.clipboardData.items;
    if (!items) return;
    for (const it of items) {
      if (it.type && it.type.indexOf('image/') === 0) {
        e.preventDefault();
        const f = it.getAsFile();
        if (f) loadFile(f);
        return;
      }
    }
  });

  // 拖拽
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; els.dropMask.classList.remove('hidden'); });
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
      const imgFile = Array.from(files).find((f) => /^image\//.test(f.type) || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(f.name));
      if (imgFile) loadFile(imgFile);
      else toast('请拖入图片文件（PNG / JPG / WebP / GIF 等）', 'err');
      return;
    }
    const uri = e.dataTransfer && e.dataTransfer.getData('text/uri-list');
    if (uri) loadFromUrl(uri.split(/\r?\n/)[0]);
  });

  // 窗口尺寸变化时重新适配文字大小
  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(fitAll, 180);
  });

  // 键盘：Ctrl+Enter 翻译
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !els.btnTranslate.disabled) { e.preventDefault(); translate(); }
  });

  /* ---------- 初始化 ---------- */
  (async function init() {
    const settings = await loadSettings();
    S.mode = settings.inlineImageMode === 'manga' ? 'manga' : 'image';
    els.modeGroup.querySelectorAll('.seg').forEach((b) => b.classList.toggle('active', b.dataset.mode === S.mode));
    els.langSel.value = settings.targetLang || 'zh-CN';
    if (!els.langSel.value) els.langSel.value = 'zh-CN';
    updateButtons();

    const url = new URLSearchParams(location.search).get('url');
    if (url) {
      els.urlInput.value = url;
      await loadFromUrl(url);
    }
  })();
})();
