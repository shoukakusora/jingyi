/* 鲸译 · 页面内图片/漫画翻译：右键图片 → 识别 → 在图片上覆盖译文（可切换原文、换模式重译） */
(function () {
  if (window.__HY_IMG__) return;
  window.__HY_IMG__ = true;

  const HY = window.HY;
  if (!HY) return;

  const layers = new Map(); // key = img 元素或 srcUrl -> layer
  let rafId = 0;

  function fitText(span, maxW, maxH) {
    let size = Math.max(9, Math.min(30, Math.round(maxH * 0.56)));
    span.style.fontSize = size + 'px';
    for (let i = 0; i < 16 && size > 7; i++) {
      if (span.scrollHeight <= maxH + 1 && span.scrollWidth <= maxW + 1) break;
      size -= 1;
      span.style.fontSize = size + 'px';
    }
  }

  function findImgBySrc(srcUrl) {
    if (!srcUrl) return null;
    const imgs = Array.from(document.images || []);
    let exact = null, loose = null;
    let path = '';
    try { path = new URL(srcUrl, location.href).pathname; } catch (e) { /* ignore */ }
    for (const img of imgs) {
      const r = img.getBoundingClientRect();
      if (r.width < 16 || r.height < 16) continue;
      if (img.currentSrc === srcUrl || img.src === srcUrl) { if (!exact || r.width > exact.getBoundingClientRect().width) exact = img; }
      else if (!loose && path && ((img.currentSrc || img.src || '').indexOf(path) >= 0)) loose = img;
    }
    return exact || loose;
  }

  function positionLayer(layer) {
    const img = layer.img;
    let r;
    if (img && img.isConnected) r = img.getBoundingClientRect();
    else if (layer.fallbackRect) r = layer.fallbackRect;
    else { layer.close(); return; }
    const sx = window.scrollX || document.documentElement.scrollLeft || 0;
    const sy = window.scrollY || document.documentElement.scrollTop || 0;
    Object.assign(layer.el.style, {
      left: (r.left + sx) + 'px',
      top: (r.top + sy) + 'px',
      width: Math.max(1, r.width) + 'px',
      height: Math.max(1, r.height) + 'px'
    });
  }

  function tick() {
    rafId = 0;
    if (!layers.size) return;
    for (const layer of layers.values()) {
      if (!layer.img || !layer.img.isConnected) {
        if (layer.keepOnDetach) { layer.close(); continue; }
        layer.close();
        continue;
      }
      positionLayer(layer);
    }
    if (layers.size) rafId = requestAnimationFrame(tick);
  }

  function ensureRaf() {
    if (!rafId) rafId = requestAnimationFrame(tick);
  }

  function renderBlocks(layer, blocks) {
    layer.blocksWrap.textContent = '';
    layer.blockEls = [];
    if (!blocks.length) {
      layer.blocksWrap.append(HY.h('div', { class: 'hy-img-loading', 'data-hy': 'ui', text: '未在图片中识别到文字' }));
      return;
    }
    for (const b of blocks) {
      const box = b.box;
      const blk = HY.h('div', { class: 'hy-img-block' });
      blk.style.left = (box[0] / 10) + '%';
      blk.style.top = (box[1] / 10) + '%';
      blk.style.width = ((box[2] - box[0]) / 10) + '%';
      blk.style.height = ((box[3] - box[1]) / 10) + '%';
      blk.dataset.kind = b.kind || 'other';
      const span = HY.h('span', { class: 'hy-img-text', text: b.translation, title: b.original ? ('原文：' + b.original) : '' });
      blk.append(span);
      layer.blocksWrap.append(blk);
      layer.blockEls.push({ blk, span });
    }
    requestAnimationFrame(() => {
      if (!layer.el || !layer.el.isConnected) return;
      for (const it of layer.blockEls) {
        const w = it.blk.clientWidth - 6, h = it.blk.clientHeight - 2;
        if (w > 4 && h > 4) fitText(it.span, w, h);
      }
    });
  }

  function setLayerView(layer, view) {
    layer.view = view;
    layer.el.setAttribute('data-view', view);
    if (layer.viewBtn) layer.viewBtn.textContent = view === 'original' ? '显示译文' : '显示原文';
  }

  function createLayer(key, img, srcUrl, settings) {
    const mode = settings.inlineImageMode === 'manga' ? 'manga' : 'image';
    const layer = {
      key, img, srcUrl, mode, settings: Object.assign({}, settings),
      blocks: [], blockEls: [], view: 'translated', closed: false, loading: true
    };
    const viewBtn = HY.h('button', { class: 'hy-mini-btn', text: '显示原文' });
    const retryBtn = HY.h('button', { class: 'hy-mini-btn', text: '重译' });
    const switchBtn = HY.h('button', { class: 'hy-mini-btn', text: mode === 'manga' ? '改按图片识别' : '改按漫画识别' });
    const closeBtn = HY.h('button', { class: 'hy-mini-btn', text: '关闭' });
    layer.viewBtn = viewBtn;
    const toolbar = HY.h('div', { class: 'hy-img-toolbar', 'data-hy': 'ui' },
      HY.h('span', { class: 'hy-img-tag', text: mode === 'manga' ? '漫画翻译' : '图片翻译' }),
      viewBtn, switchBtn, retryBtn, closeBtn);
    const blocksWrap = HY.h('div', { class: 'hy-img-blocks' });
    const loading = HY.h('div', { class: 'hy-img-loading', 'data-hy': 'ui', text: '识别并翻译中' });
    layer.blocksWrap = blocksWrap;
    layer.el = HY.h('div', { class: 'hy-img-layer', 'data-hy': 'img-layer', 'data-view': 'translated', title: '' }, blocksWrap, loading, toolbar);
    layer.loadingEl = loading;
    layer.close = () => closeLayer(layer);

    viewBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      setLayerView(layer, layer.view === 'original' ? 'translated' : 'original');
    });
    closeBtn.addEventListener('click', (e) => { e.stopPropagation(); closeLayer(layer); });
    retryBtn.addEventListener('click', (e) => { e.stopPropagation(); runVision(layer, layer.mode, true); });
    switchBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const next = layer.mode === 'manga' ? 'image' : 'manga';
      layer.toolbarTag.textContent = next === 'manga' ? '漫画翻译' : '图片翻译';
      switchBtn.textContent = next === 'manga' ? '改按图片识别' : '改按漫画识别';
      runVision(layer, next, true);
    });
    layer.toolbarTag = toolbar.querySelector('.hy-img-tag');

    document.documentElement.appendChild(layer.el);
    layers.set(key, layer);
    positionLayer(layer);
    ensureRaf();
    return layer;
  }

  function closeLayer(layer) {
    if (layer.closed) return;
    layer.closed = true;
    try { layer.el.remove(); } catch (e) { /* ignore */ }
    layers.delete(layer.key);
    if (!layers.size && rafId) { cancelAnimationFrame(rafId); rafId = 0; }
  }

  async function runVision(layer, mode, keepView) {
    if (layer.closed) return;
    layer.loading = true;
    layer.mode = mode;
    layer.loadingEl.style.display = '';
    layer.loadingEl.textContent = '识别并翻译中';
    if (layer.blocksWrap.children.length) {
      // 重译时保留旧译文可点原文查看；简单起见清空并显示 loading
      layer.blocksWrap.textContent = '';
    }
    try {
      const req = { mode, to: layer.settings.targetLang || 'zh-CN', from: 'auto' };
      if (layer.dataUrl) req.image = layer.dataUrl;
      else req.imageUrl = layer.srcUrl;
      const res = await HY.vision(req);
      if (layer.closed) return;
      layer.blocks = res.blocks || [];
      layer.loading = false;
      layer.loadingEl.style.display = 'none';
      if (!keepView) setLayerView(layer, 'translated');
      renderBlocks(layer, layer.blocks);
    } catch (e) {
      if (layer.closed) return;
      layer.loading = false;
      layer.loadingEl.style.display = '';
      layer.loadingEl.textContent = '失败：' + ((e && e.message) || e);
      LY_ERR(layer, e);
    }
  }

  function LY_ERR(layer, e) {
    HY.toast('图片翻译失败：' + ((e && e.message) || e), 'err', 5200);
  }

  async function translateImage(srcUrl, opts) {
    opts = opts || {};
    if (!srcUrl && !opts.element) { HY.toast('未获取到图片地址', 'err'); return; }
    const img = opts.element || findImgBySrc(srcUrl);
    const key = img || ('src:' + srcUrl);
    if (layers.has(key)) {
      const old = layers.get(key);
      runVision(old, old.mode, true);
      return;
    }
    const settings = await HY.getSettings();
    const needsKey = self.HY_REQUIRES_API_KEY ? self.HY_REQUIRES_API_KEY(settings.provider) : true;
    if (needsKey && (!settings.apiKey || !String(settings.apiKey).trim())) {
      HY.toast('尚未配置 API Key：请点击浏览器右上角「鲸译」图标 → 设置', 'err', 4200);
      return;
    }
    const layer = createLayer(key, img, srcUrl, settings);
    if (!img) {
      // 未找到 DOM 图片（如背景图/伪元素）：以视口位置兜底展示并提示
      const r = { left: 40, top: 80, width: Math.min(720, window.innerWidth - 80), height: Math.min(520, window.innerHeight - 160) };
      layer.fallbackRect = r;
      positionLayer(layer);
      HY.toast('未定位到图片元素，已按近似区域覆盖显示', 'warn', 2800);
    }
    await runVision(layer, layer.mode, false);
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || msg.type !== 'HY_CMD' || msg.cmd !== 'translate-image') return;
    translateImage(msg.srcUrl || '', {}).then(() => sendResponse({ ok: true })).catch((e) => sendResponse({ ok: false, error: (e && e.message) || String(e) }));
    return true;
  });

  // 供扩展页面/调试使用
  HY.translateImageOnPage = translateImage;
})();
