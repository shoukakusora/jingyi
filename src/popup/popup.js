/* 鲸译 · 弹窗逻辑 */
(function () {
  'use strict';
  const DEFAULTS = self.HY_DEFAULTS;
  const LANGS = self.HY_LANGS;
  const langName = self.HY_LANG_NAME;
  const normalizeSubtitleEngine = self.HY_NORMALIZE_SUBTITLE_ENGINE || ((v) => (v === 'deepseek' || v === 'google-official' || v === 'google-web') ? v : 'ai');
  const normalizeAsrEngine = self.HY_NORMALIZE_ASR_ENGINE || ((v) => v === 'builtin' ? 'builtin' : 'api');

  const $ = (id) => document.getElementById(id);
  const els = {
    btnOptions: $('btnOptions'), keyWarn: $('keyWarn'), keyWarnText: $('keyWarnText'), btnGoOptions: $('btnGoOptions'),
    sModel: $('sModel'), sLang: $('sLang'), sAsr: $('sAsr'), sSubtitle: $('sSubtitle'), asrHint: $('asrHint'),
    btnPage: $('btnPage'), pageTitle: $('pageTitle'), pageHint: $('pageHint'),
    btnAsr: $('btnAsr'), btnLocalVideo: $('btnLocalVideo'),
    btnPdf: $('btnPdf'), pdfHint: $('pdfHint'),
    btnImage: $('btnImage'),
    btnYt: $('btnYt'), ytHint: $('ytHint'),
    btnMail: $('btnMail'), mailHint: $('mailHint'),
    qInput: $('qInput'), btnQuick: $('btnQuick'), qMeta: $('qMeta'), qResult: $('qResult'), qResultText: $('qResultText'), btnCopy: $('btnCopy'),
    ver: $('ver'), toast: $('toast')
  };

  const MAIL_HOSTS = ['mail.google.com', 'outlook.live.com', 'outlook.office.com', 'outlook.office365.com', 'mail.qq.com', 'exmail.qq.com', 'mail.163.com', 'mail.126.com'];

  let tab = null;
  let settings = Object.assign({}, DEFAULTS);
  let pageActive = false;
  let toastTimer = 0;
  let lastResult = '';

  function toast(msg, type) {
    els.toast.textContent = String(msg);
    els.toast.className = 'toast show' + (type ? ' ' + type : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { els.toast.classList.remove('show'); }, 3200);
  }

  function hostOf(url) {
    try { return new URL(url).hostname.toLowerCase(); } catch (e) { return ''; }
  }
  function isYoutube(url) { return /^https?:\/\/([a-z0-9-]+\.)?youtube\.com\//i.test(url || ''); }
  function isMail(url) { return MAIL_HOSTS.includes(hostOf(url)); }
  function isPdf(url) { return /^https?:\/\/[^#?]+\.pdf(\?|#|$)/i.test(url || '') || /^file:\/\/.*\.pdf$/i.test(url || ''); }
  function isSupported(url) { return /^(https?|file|ftp):/i.test(url || ''); }

  /* ---------- 与标签页通信（含按需重新注入内容脚本） ---------- */
  async function sendToTab(msg, injectFiles) {
    if (!tab || tab.id == null) throw new Error('未找到当前标签页');
    try {
      return await chrome.tabs.sendMessage(tab.id, msg);
    } catch (e) {
      const files = injectFiles || ['src/shared/defaults.js', 'src/content/ui.js', 'src/content/webpage.js', 'src/content/image.js'];
      await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files });
      return await chrome.tabs.sendMessage(tab.id, msg);
    }
  }

  async function findVideoFrame() {
    if (!tab || tab.id == null) return null;
    const detect = () => {
      const vids = Array.from(document.querySelectorAll('video'));
      let best = null;
      for (const v of vids) {
        const r = v.getBoundingClientRect();
        const area = Math.max(0, r.width) * Math.max(0, r.height);
        if (area < 1600) continue;
        const visible = r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
        const playing = !v.paused && !v.ended && v.readyState >= 2;
        let score = area;
        if (visible) score += 1e12;
        if (playing) score += 1e9;
        if (v.readyState >= 2) score += 1e6;
        if (v.currentTime > 0) score += 1e4;
        if (!best || score > best.score) best = { score, area, visible, playing };
      }
      return best;
    };
    let results;
    try {
      results = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: detect });
    } catch (e) {
      results = await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, func: detect });
    }
    const frames = (results || []).filter((r) => r && r.result).sort((a, b) => b.result.score - a.result.score);
    return frames[0] || null;
  }

  async function sendToVideoFrame(msg, frameId) {
    const opts = { frameId: frameId == null ? 0 : frameId };
    try {
      return await chrome.tabs.sendMessage(tab.id, msg, opts);
    } catch (e) {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id, frameIds: [opts.frameId] },
        files: ['src/shared/defaults.js', 'src/content/ui.js', 'src/content/video-asr.js']
      });
      return await chrome.tabs.sendMessage(tab.id, msg, opts);
    }
  }

  /* ---------- 渲染 ---------- */
  function renderSettings() {
    const hasKey = !!(settings.apiKey && settings.apiKey.trim());
    const needsKey = self.HY_REQUIRES_API_KEY ? self.HY_REQUIRES_API_KEY(settings.provider) : true;
    const subEngineForWarn = normalizeSubtitleEngine(settings.subtitleEngine);
    const keyRelevant = needsKey || subEngineForWarn === 'deepseek';
    els.keyWarn.classList.toggle('hidden', hasKey || !keyRelevant);
    if (els.keyWarnText && !hasKey && keyRelevant) {
      const asrEngineForWarn = normalizeAsrEngine(settings.asrEngine);
      if (subEngineForWarn === 'deepseek') {
        els.keyWarnText.textContent = '尚未配置 API Key：DeepSeek API 字幕翻译直接复用顶部「模型 API」的 API Key，请在最上面的 API Key 输入框填写（无需重复填写）。';
      } else if (asrEngineForWarn === 'builtin' && subEngineForWarn !== 'ai') {
        els.keyWarnText.textContent = '尚未配置 API Key：视频字幕可用内置 ASR + Google 字幕翻译；网页 / PDF / 图片等其他 AI 翻译暂不可用。';
      } else if (asrEngineForWarn === 'builtin') {
        els.keyWarnText.textContent = '尚未配置 API Key：AI 字幕翻译不可用；可改用内置 ASR + Google 字幕翻译（免 Key 网页接口）。';
      } else {
        els.keyWarnText.textContent = '尚未配置 API Key：网页翻译与 API 语音识别暂不可用；语音识别可改用内置 Whisper。';
      }
    }
    let providerLabel = settings.provider === 'workbuddy' ? 'WorkBuddy · ' : '';
    if (settings.provider && settings.provider !== 'deepseek' && settings.provider !== 'workbuddy') {
      const cp = Array.isArray(settings.customProviders) ? settings.customProviders.find((p) => p && p.id === settings.provider) : null;
      if (cp && (cp.name || cp.id)) providerLabel = (cp.name || cp.id) + ' · ';
    }
    els.sModel.textContent = providerLabel + (settings.model || DEFAULTS.model) + (settings.compatMode ? ' · 兼容模式' : (settings.thinking ? ' · 深度思考' : ''));
    const asrEngine = normalizeAsrEngine(settings.asrEngine);
    if (els.sAsr) els.sAsr.textContent = asrEngine === 'builtin' ? '内置 Whisper（本地）' : 'API 接入（/v1/tools/asr）';
    if (els.asrHint) els.asrHint.textContent = asrEngine === 'builtin' ? '实时双语 · 本地识别不计费' : '实时双语 · 按音频时长计费';
    const subtitleEngine = normalizeSubtitleEngine(settings.subtitleEngine);
    els.sSubtitle.textContent = subtitleEngine === 'deepseek' ? 'DeepSeek API'
      : (subtitleEngine === 'google-official' ? 'Google 官方 API' : (subtitleEngine === 'google-web' ? 'Google 网页接口' : '当前 AI 模型'));
    els.sLang.textContent = langName(settings.targetLang || DEFAULTS.targetLang) + '（' + (settings.targetLang || DEFAULTS.targetLang) + '）';
  }

  function renderPageBtn() {
    els.btnPage.classList.toggle('active', pageActive);
    els.pageTitle.textContent = pageActive ? '恢复原页面' : '翻译当前页面';
    els.pageHint.textContent = pageActive ? '已开启双语对照 · 点击恢复原文' : '双语对照 · 划词即可翻译';
  }

  function renderTabActions() {
    const url = (tab && tab.url) || '';
    const supported = isSupported(url);
    const hasKey = !!(settings.apiKey && settings.apiKey.trim());
    const needsKey = self.HY_REQUIRES_API_KEY ? self.HY_REQUIRES_API_KEY(settings.provider) : true;

    if (!supported) {
      els.btnPage.disabled = true;
      els.btnAsr.disabled = true;
      els.pageTitle.textContent = '当前页面不支持翻译';
      els.pageHint.textContent = '浏览器内置页面 / 扩展商店无法注入脚本';
    } else {
      els.btnPage.disabled = false;
      els.btnAsr.disabled = false;
      renderPageBtn();
    }

    if (isPdf(url)) {
      els.btnPdf.disabled = false;
      els.pdfHint.textContent = '翻译当前 PDF 标签页';
    } else {
      els.btnPdf.disabled = false;
      els.pdfHint.textContent = '打开 PDF 工作台（本地/网址）';
    }

    if (isYoutube(url)) {
      els.btnYt.disabled = false;
      els.ytHint.textContent = '打开面板 · SRT/VTT · 实时覆盖';
    } else {
      els.btnYt.disabled = true;
      els.ytHint.textContent = '仅 YouTube 页面可用';
    }

    if (isMail(url)) {
      els.btnMail.disabled = false;
      els.mailHint.textContent = '主题与正文 · 可随时收起';
    } else {
      els.btnMail.disabled = true;
      els.mailHint.textContent = '支持 Gmail / Outlook / QQ / 网易';
    }
    if ((needsKey || normalizeSubtitleEngine(settings.subtitleEngine) === 'deepseek') && !hasKey) {
      // 仍允许点击（内容脚本会提示去设置），但给出明显提示
      els.keyWarn.classList.remove('hidden');
    }
  }

  /* ---------- 加载 ---------- */
  async function load() {
    const all = await chrome.storage.local.get(null);
    const saved = all && all.settings;
    settings = Object.assign({}, DEFAULTS, saved || {});
    if (settings.provider && settings.provider !== 'deepseek' && settings.provider !== 'workbuddy') {
      const credentialName = self.HY_CREDENTIAL_NAME_FOR_PROVIDER ? self.HY_CREDENTIAL_NAME_FOR_PROVIDER(settings.provider) : ('jingyi.credential.' + settings.provider);
      if (all && typeof all[credentialName] === 'string') settings.apiKey = all[credentialName];
      const cp = Array.isArray(settings.customProviders) ? settings.customProviders.find((p) => p && p.id === settings.provider) : null;
      if (cp && cp.baseUrl) settings.apiBase = cp.baseUrl;
    }
    renderSettings();

    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    tab = tabs && tabs[0] ? tabs[0] : null;
    renderTabActions();

    if (tab && isSupported(tab.url)) {
      try {
        const res = await sendToTab({ type: 'HY_CMD', cmd: 'get-page-state' });
        pageActive = !!(res && res.ok && res.active);
      } catch (e) { pageActive = false; }
      renderPageBtn();
    }
  }

  /* ---------- 事件 ---------- */
  els.btnOptions.addEventListener('click', () => chrome.runtime.openOptionsPage());
  els.btnGoOptions.addEventListener('click', () => chrome.runtime.openOptionsPage());

  els.btnPage.addEventListener('click', async () => {
    if (!tab || !isSupported(tab.url)) { toast('当前页面不支持翻译', 'err'); return; }
    els.btnPage.disabled = true;
    try {
      const res = await sendToTab({ type: 'HY_CMD', cmd: 'toggle-page' });
      if (res && res.ok) {
        pageActive = !!res.active;
        renderPageBtn();
        toast(pageActive ? '已开始翻译，页面右下角显示进度' : '已恢复原页面', pageActive ? 'ok' : '');
      } else {
        toast((res && res.error) || '操作失败，请刷新页面后重试', 'err');
      }
    } catch (e) {
      toast('无法在此页面运行：' + ((e && e.message) || e), 'err');
    } finally {
      if (isSupported(tab.url)) els.btnPage.disabled = false;
    }
  });

  els.btnAsr.addEventListener('click', async () => {
    if (!tab || !isSupported(tab.url)) { toast('当前页面不支持音轨识别', 'err'); return; }
    const provider = String(settings.provider || 'deepseek');
    const hasKey = !!(settings.apiKey && settings.apiKey.trim());
    const asrEngine = normalizeAsrEngine(settings.asrEngine);
    const subtitleEngine = normalizeSubtitleEngine(settings.subtitleEngine);
    if (asrEngine === 'api') {
      if (provider === 'workbuddy') {
        toast('WorkBuddy 本机桥接的 API 语音识别不可用；请在设置 → 语音识别引擎改用内置 Whisper（本地），或切换到 DeepSeek 官方 API', 'err');
        return;
      }
      if (!hasKey) { toast('API 语音识别需要 API Key；请在设置中填写，或改用内置 Whisper（本地）', 'err'); return; }
    }
    const needsModelKey = self.HY_REQUIRES_API_KEY ? self.HY_REQUIRES_API_KEY(provider) : provider === 'deepseek';
    if (subtitleEngine === 'ai' && needsModelKey && !hasKey) {
      toast('字幕翻译使用当前 AI 模型，尚未配置 API Key；请填写 Key，或改用 Google 字幕翻译引擎', 'err');
      return;
    }
    if (subtitleEngine === 'deepseek' && !hasKey) {
      toast('已选择 DeepSeek API 字幕翻译：请先在上方「模型 API」填写 API Key（无需重复填写，字幕引擎直接复用）', 'err');
      return;
    }
    if (subtitleEngine === 'google-official' && !String(settings.googleApiKey || '').trim()) {
      toast('已选择 Google 官方字幕翻译，但尚未填写 Google Cloud Translation API Key；请到设置中填写或切换字幕翻译引擎', 'err');
      return;
    }
    els.btnAsr.disabled = true;
    try {
      const frame = await findVideoFrame();
      if (!frame) { toast('当前页面未找到可识别的视频', 'err'); return; }
      const res = await sendToVideoFrame({ type: 'HY_CMD', cmd: 'toggle-video-asr' }, frame.frameId);
      if (!res || !res.ok) {
        toast((res && res.error) || '无法开启音轨识别，请刷新页面后重试', 'err');
        return;
      }
      if (res.active) {
        toast(res.pending ? '已开启，请在页面点击或播放视频以启动识别' : '已开启，数秒后显示双语字幕', 'ok');
        window.close();
      } else {
        toast('已停止音轨识别', 'ok');
      }
    } catch (e) {
      toast('无法开启音轨识别：' + ((e && e.message) || e), 'err');
    } finally {
      if (isSupported(tab.url)) els.btnAsr.disabled = false;
    }
  });

  els.btnLocalVideo.addEventListener('click', async () => {
    try {
      await chrome.runtime.sendMessage({ type: 'HY_OPEN', page: 'video' });
      window.close();
    } catch (e) {
      toast('无法打开本地视频工作台：' + ((e && e.message) || e), 'err');
    }
  });

  els.btnPdf.addEventListener('click', async () => {
    const url = tab && isPdf(tab.url) ? tab.url : '';
    await chrome.runtime.sendMessage({ type: 'HY_OPEN', page: 'pdf', url });
    window.close();
  });

  els.btnImage.addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'HY_OPEN', page: 'image' });
    window.close();
  });

  els.btnYt.addEventListener('click', async () => {
    if (!tab || !isYoutube(tab.url)) { toast('请在 YouTube 视频页使用', 'err'); return; }
    els.btnYt.disabled = true;
    try {
      const res = await sendToTab({ type: 'HY_CMD', cmd: 'open-yt-panel' }, ['src/shared/defaults.js', 'src/content/ui.js', 'src/content/youtube.js']);
      if (res && res.ok) { toast('已打开字幕面板（页面右侧）', 'ok'); window.close(); }
      else toast((res && res.error) || '打开失败，请刷新页面后重试', 'err');
    } catch (e) {
      toast('无法在此页面运行：' + ((e && e.message) || e), 'err');
    } finally { els.btnYt.disabled = false; }
  });

  els.btnMail.addEventListener('click', async () => {
    if (!tab || !isMail(tab.url)) { toast('仅支持已列出的邮箱站点', 'err'); return; }
    els.btnMail.disabled = true;
    try {
      const res = await sendToTab({ type: 'HY_CMD', cmd: 'translate-mail' }, ['src/shared/defaults.js', 'src/content/ui.js', 'src/content/mail.js']);
      if (res && res.ok) { toast('已开始翻译本页邮件', 'ok'); window.close(); }
      else toast((res && res.error) || '操作失败，请刷新页面后重试', 'err');
    } catch (e) {
      toast('无法在此页面运行：' + ((e && e.message) || e), 'err');
    } finally { els.btnMail.disabled = false; }
  });

  async function quickTranslate() {
    const text = els.qInput.value.trim();
    if (!text) { toast('请输入要翻译的文字', 'err'); return; }
    const needsKey = self.HY_REQUIRES_API_KEY ? self.HY_REQUIRES_API_KEY(settings.provider) : true;
    if (needsKey && (!settings.apiKey || !settings.apiKey.trim())) {
      toast('尚未配置 API Key，请先点击右上角设置', 'err');
      return;
    }
    els.btnQuick.disabled = true;
    els.btnQuick.textContent = '翻译中…';
    els.qResult.classList.remove('hidden');
    els.qResultText.className = 'q-result-text loading';
    els.qResultText.textContent = '正在请求模型…';
    els.btnCopy.style.display = 'none';
    try {
      const res = await chrome.runtime.sendMessage({ type: 'HY_TRANSLATE', texts: [text], scene: 'selection', to: settings.targetLang || DEFAULTS.targetLang });
      if (!res || !res.ok) throw new Error((res && res.error) || '翻译失败');
      const out = (res.results && res.results[0]) || '';
      lastResult = out;
      els.qResultText.className = 'q-result-text';
      els.qResultText.textContent = out;
      els.btnCopy.style.display = '';
    } catch (e) {
      els.qResultText.className = 'q-result-text error';
      els.qResultText.textContent = '翻译失败：' + ((e && e.message) || e);
      els.btnCopy.style.display = 'none';
    } finally {
      els.btnQuick.disabled = false;
      els.btnQuick.textContent = '翻译';
    }
  }

  els.btnQuick.addEventListener('click', quickTranslate);
  els.qInput.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); quickTranslate(); }
  });
  els.qInput.addEventListener('input', () => {
    els.qMeta.textContent = els.qInput.value.trim() ? (els.qInput.value.trim().length + ' 字符') : '';
  });
  els.btnCopy.addEventListener('click', async () => {
    if (!lastResult) return;
    try { await navigator.clipboard.writeText(lastResult); toast('已复制译文', 'ok'); }
    catch (e) { toast('复制失败', 'err'); }
  });

  try { els.ver.textContent = 'v' + chrome.runtime.getManifest().version; } catch (e) { /* ignore */ }

  load().catch((e) => {
    toast('初始化失败：' + ((e && e.message) || e), 'err');
  });
})();
