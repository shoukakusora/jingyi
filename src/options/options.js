/* 鲸译 · 设置页逻辑 */
(function () {
  'use strict';
  const DEFAULTS = self.HY_DEFAULTS;
  const LANGS = self.HY_LANGS;
  const ASR_LANGS = self.HY_ASR_LANGS || [['auto', '自动检测']];
  const REQUIRES_API_KEY = self.HY_REQUIRES_API_KEY || (() => true);
  const normalizeSubtitleEngine = self.HY_NORMALIZE_SUBTITLE_ENGINE || ((v) => (v === 'deepseek' || v === 'google-official' || v === 'google-web') ? v : 'ai');
  const normalizeAsrEngine = self.HY_NORMALIZE_ASR_ENGINE || ((v) => v === 'builtin' ? 'builtin' : 'api');
  const normalizeAsrLang = self.HY_NORMALIZE_ASR_LANG || ((v) => String(v || 'auto'));

  const SUBTITLE_ENGINES = {
    ai: {
      label: '当前 AI 模型',
      hint: '本地视频与网页视频音轨识别后的字幕翻译，继续使用上方「模型 API」的当前配置（DeepSeek / WorkBuddy / 自定义）。'
    },
    deepseek: {
      label: 'DeepSeek API',
      hint: 'DeepSeek API 字幕翻译：直接复用上方「模型 API」中填写的 Base URL、API Key 与主模型（按 DeepSeek Chat Completions 请求发送），无需在字幕引擎里重复填写 Key，也不会额外保存第二份 Key。请确保上方填写的是 DeepSeek 官方 API（或 DeepSeek 兼容接口）并已填写 API Key；若上方使用 WorkBuddy 本机桥接，请改选「当前 AI 模型」。'
    },
    'google-official': {
      label: 'Google 官方 API',
      hint: '通过 Google Cloud Translation API v2（translation.googleapis.com）翻译字幕，稳定合规。需要 Google Cloud Translation API Key；请先启用 Cloud Translation API。'
    },
    'google-web': {
      label: 'Google 网页接口',
      hint: '通过 Google 翻译网页接口（translate.googleapis.com）翻译字幕，无需 API Key。该接口不是 Google 官方开放 API，可能受网络、限流、验证码或接口变更影响，仅供实验性使用；高频或正式使用请选官方 API。'
    }
  };

  const ASR_ENGINES = {
    api: {
      label: '接入 API',
      hint: '通过上方「模型 API」的地址调用 DeepSeek 语音识别接口（/v1/tools/asr），按音频时长计费，需要 API Key。适合已有 DeepSeek 额度、希望获得云端识别速度与稳定性的情况。'
    },
    builtin: {
      label: '内置 Whisper（本地）',
      hint: '使用扩展内置的 Whisper Base（多语言、量化 ONNX 模型）在浏览器本地离线识别：无需 API Key、不消耗 DeepSeek 或 Google 额度、音频不离开本机。首次使用会加载约 100 MB 模型（通常数秒）并占用一定内存；识别在本地 CPU（WASM）上运行，速度与准确率取决于设备与音频质量。'
    }
  };

  const PROVIDERS = {
    deepseek: {
      base: 'https://api.deepseek.com',
      model: 'deepseek-flash',
      compatMode: false,
      thinking: false,
      basePlaceholder: 'https://api.deepseek.com',
      keyPlaceholder: 'sk-...',
      modelPlaceholder: 'deepseek-flash',
      providerHint: 'DeepSeek 官方 API，需要 API Key。',
      baseHint: 'DeepSeek 官方地址 <code>https://api.deepseek.com</code> 即可（会自动补全 <code>/v1/chat/completions</code>）。网页视频与本地视频的音轨识别在选择「接入 API」时复用此地址的 <code>/v1/tools/asr</code> 接口（按音频时长计费）；也可在下方「语音识别引擎」改用内置 Whisper（本地、无需 Key）。',
      keyHint: '在 platform.deepseek.com 创建。仅保存在本机浏览器存储中，不会上传到除模型 API 之外的任何地方。',
      modelHint: '官方别名 <code>deepseek-flash</code> 当前指向 <strong>DeepSeek-V4.1-Flash-1214</strong>，调用方式与价格不变。'
    },
    workbuddy: {
      base: 'http://127.0.0.1:8787/v1',
      model: 'deepseek-v4.1-flash',
      compatMode: true,
      thinking: false,
      basePlaceholder: 'http://127.0.0.1:8787/v1',
      keyPlaceholder: '可留空（桥接使用已登录账号）',
      modelPlaceholder: 'deepseek-v4.1-flash',
      providerHint: '通过本机 OpenAI 兼容桥接使用已登录的 WorkBuddy 账号。请先运行 <a href="https://pypi.org/project/workbuddy2api/" target="_blank" rel="noreferrer">workbuddy2api</a>（默认 8787）或 <a href="https://github.com/hanhan1223/workbuddy-bridge" target="_blank" rel="noreferrer">workbuddy-bridge</a>（默认 8799）；扩展不会自动探测端口。API 语音识别（/v1/tools/asr）不受支持，可在下方「语音识别引擎」改用内置 Whisper（本地），或切回 DeepSeek 官方 API。',
      baseHint: '默认 <code>http://127.0.0.1:8787/v1</code>（workbuddy2api）。若使用 workbuddy-bridge，请按其项目文档填写地址（默认端口 8799，常见国内版前缀为 <code>/cn/v1</code>）。会自动补全 <code>/chat/completions</code>，地址与模型仍可手动修改。',
      keyHint: 'WorkBuddy 本机桥接通常无需 API Key，可留空；若启动桥接程序时设置了 <code>--api-key</code>，请填写相同值。',
      modelHint: '填写桥接 <code>/v1/models</code> 返回的模型 ID，例如 <code>deepseek-v4.1-flash</code>、<code>deepseek-v4-pro</code>、<code>hy3</code>、<code>glm-5.2</code>；可点击「读取模型列表」选择。'
    },
    custom: {
      basePlaceholder: 'https://api.example.com/v1',
      keyPlaceholder: '可留空（无鉴权的本地网关）',
      modelPlaceholder: '模型 ID',
      providerHint: '自定义 OpenAI 兼容接口：地址、API Key 与模型均由你手动填写。API Key 可留空，此时请求不会发送 Authorization 头。',
      baseHint: '填写 OpenAI 兼容服务的 Base URL 或完整端点；会自动补全 <code>/v1/chat/completions</code>（如 Ollama：<code>http://localhost:11434/v1</code>）。',
      keyHint: '按服务要求填写；无鉴权的本地网关可留空，请求将不发送 Authorization 头。',
      modelHint: '填写服务方要求的模型 ID；可点击「读取模型列表」尝试从 <code>/v1/models</code> 获取。'
    }
  };

  const $ = (id) => document.getElementById(id);
  const els = {
    provider: $('provider'), apiBase: $('apiBase'), apiKey: $('apiKey'), model: $('model'), visionModel: $('visionModel'),
    temperature: $('temperature'), batchSize: $('batchSize'), thinking: $('thinking'), compatMode: $('compatMode'),
    targetLang: $('targetLang'), inlineImageMode: $('inlineImageMode'),
    subtitleEngine: $('subtitleEngine'), subtitleEngineHint: $('subtitleEngineHint'), googleKeyField: $('googleKeyField'),
    googleApiKey: $('googleApiKey'), toggleGoogleKey: $('toggleGoogleKey'),
    btnTestSubtitle: $('btnTestSubtitle'), subtitleTestResult: $('subtitleTestResult'),
    asrEngine: $('asrEngine'), asrEngineHint: $('asrEngineHint'), asrLangField: $('asrLangField'),
    asrLangSel: $('asrLangSel'), builtinTestRow: $('builtinTestRow'),
    btnTestBuiltin: $('btnTestBuiltin'), builtinTestResult: $('builtinTestResult'),
    providerHint: $('providerHint'), apiBaseHint: $('apiBaseHint'), apiKeyHint: $('apiKeyHint'), modelHint: $('modelHint'),
    btnModels: $('btnModels'), modelPick: $('modelPick'), modelFetchMsg: $('modelFetchMsg'),
    btnTest: $('btnTest'), testResult: $('testResult'), btnSave: $('btnSave'), saveMsg: $('saveMsg'),
    toggleKey: $('toggleKey')
  };

  LANGS.forEach(([code, name]) => {
    const opt = document.createElement('option');
    opt.value = code; opt.textContent = name + '（' + code + '）';
    els.targetLang.appendChild(opt);
  });
  ASR_LANGS.forEach(([code, name]) => {
    const opt = document.createElement('option');
    opt.value = code; opt.textContent = code === 'auto' ? '自动检测（按首个语音片段）' : name + '（' + code + '）';
    els.asrLangSel.appendChild(opt);
  });

  function providerId(v) {
    return (v === 'workbuddy' || v === 'custom') ? v : 'deepseek';
  }

  function inferProvider(apiBase) {
    try {
      const u = new URL(apiBase);
      if (/(^|\.)deepseek\.com$/i.test(u.hostname)) return 'deepseek';
      if (/^(127\.0\.0\.1|localhost)$/i.test(u.hostname) && (u.port === '8787' || u.port === '8799')) return 'workbuddy';
    } catch (e) { /* ignore */ }
    return String(apiBase || '').trim() ? 'custom' : 'deepseek';
  }

  function setModelsMsg(text, isError) {
    els.modelFetchMsg.textContent = text || '';
    els.modelFetchMsg.className = 'hint fetch-msg' + (isError ? ' error' : '');
  }

  function setSubtitleTest(text, cls) {
    els.subtitleTestResult.textContent = text || '';
    els.subtitleTestResult.className = 'test-result' + (cls ? ' ' + cls : '');
  }

  function setBuiltinTest(text, cls) {
    els.builtinTestResult.textContent = text || '';
    els.builtinTestResult.className = 'test-result' + (cls ? ' ' + cls : '');
  }

  function applyAsrEngineUI() {
    const engine = normalizeAsrEngine(els.asrEngine.value);
    const cfg = ASR_ENGINES[engine] || ASR_ENGINES.api;
    els.asrEngineHint.textContent = cfg.hint;
    els.asrLangField.classList.toggle('hidden', engine !== 'builtin');
    els.builtinTestRow.classList.toggle('hidden', engine !== 'builtin');
  }

  function applySubtitleEngineUI() {
    const engine = normalizeSubtitleEngine(els.subtitleEngine.value);
    const cfg = SUBTITLE_ENGINES[engine] || SUBTITLE_ENGINES.ai;
    els.subtitleEngineHint.textContent = cfg.hint;
    els.googleKeyField.classList.toggle('hidden', engine !== 'google-official');
  }

  function clearModels() {
    els.modelPick.innerHTML = '';
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = '选择已读取的模型…';
    els.modelPick.appendChild(placeholder);
    els.modelPick.classList.add('hidden');
    setModelsMsg('', false);
  }

  function applyProviderUI() {
    const p = PROVIDERS[providerId(els.provider.value)] || PROVIDERS.deepseek;
    els.providerHint.innerHTML = p.providerHint;
    els.apiBaseHint.innerHTML = p.baseHint;
    els.apiKeyHint.innerHTML = p.keyHint;
    els.modelHint.innerHTML = p.modelHint;
    els.apiBase.placeholder = p.basePlaceholder;
    els.apiKey.placeholder = p.keyPlaceholder;
    els.model.placeholder = p.modelPlaceholder;
  }

  function applyProviderPreset(provider) {
    const p = PROVIDERS[provider] || PROVIDERS.deepseek;
    if (provider === 'deepseek' || provider === 'workbuddy') {
      els.apiBase.value = p.base;
      els.model.value = p.model;
      els.compatMode.checked = !!p.compatMode;
      els.thinking.checked = !!p.thinking;
    }
    clearModels();
    applyProviderUI();
    setTest('', '');
  }

  function fill(s) {
    els.provider.value = providerId(s.provider);
    els.apiBase.value = s.apiBase || DEFAULTS.apiBase;
    els.apiKey.value = s.apiKey || '';
    els.model.value = s.model || DEFAULTS.model;
    els.visionModel.value = s.visionModel || '';
    els.temperature.value = s.temperature != null ? s.temperature : DEFAULTS.temperature;
    els.batchSize.value = s.batchSize || DEFAULTS.batchSize;
    els.thinking.checked = !!s.thinking;
    els.compatMode.checked = !!s.compatMode;
    els.targetLang.value = s.targetLang || DEFAULTS.targetLang;
    els.inlineImageMode.value = s.inlineImageMode || DEFAULTS.inlineImageMode;
    els.asrEngine.value = normalizeAsrEngine(s.asrEngine);
    els.asrLangSel.value = normalizeAsrLang(s.asrLang);
    els.subtitleEngine.value = normalizeSubtitleEngine(s.subtitleEngine);
    els.googleApiKey.value = s.googleApiKey || '';
    const style = s.pageStyle || DEFAULTS.pageStyle;
    const radio = document.querySelector('input[name="pageStyle"][value="' + style + '"]');
    if (radio) radio.checked = true;
    clearModels();
    applyProviderUI();
    applyAsrEngineUI();
    applySubtitleEngineUI();
    setSubtitleTest('', '');
    setBuiltinTest('', '');
  }

  async function load() {
    const { settings } = await chrome.storage.local.get('settings');
    const s = Object.assign({}, DEFAULTS, settings || {});
    if (settings && !settings.provider) s.provider = inferProvider(s.apiBase);
    fill(s);
  }

  function collect() {
    const provider = providerId(els.provider.value);
    const apiBase = els.apiBase.value.trim();
    const apiKey = els.apiKey.value.trim();
    const model = els.model.value.trim() || DEFAULTS.model;
    const visionModel = els.visionModel.value.trim();
    let temperature = Number(els.temperature.value);
    if (!Number.isFinite(temperature)) temperature = DEFAULTS.temperature;
    temperature = Math.min(1.5, Math.max(0, temperature));
    let batchSize = parseInt(els.batchSize.value, 10);
    if (!Number.isFinite(batchSize)) batchSize = DEFAULTS.batchSize;
    batchSize = Math.min(40, Math.max(4, batchSize));
    const styleEl = document.querySelector('input[name="pageStyle"]:checked');
    return {
      provider, apiBase, apiKey, model, visionModel, temperature, batchSize,
      asrEngine: normalizeAsrEngine(els.asrEngine.value),
      asrLang: normalizeAsrLang(els.asrLangSel.value),
      subtitleEngine: normalizeSubtitleEngine(els.subtitleEngine.value),
      googleApiKey: els.googleApiKey.value.trim(),
      thinking: els.thinking.checked,
      compatMode: els.compatMode.checked,
      targetLang: els.targetLang.value || DEFAULTS.targetLang,
      inlineImageMode: els.inlineImageMode.value === 'manga' ? 'manga' : 'image',
      pageStyle: styleEl ? styleEl.value : DEFAULTS.pageStyle
    };
  }

  function validate(s) {
    if (!/^https?:\/\/[^\s/]+/i.test(s.apiBase)) return 'Base URL 需以 http:// 或 https:// 开头，例如 https://api.deepseek.com';
    if (!s.model) return '请填写模型名称，例如 deepseek-flash';
    if (s.subtitleEngine === 'google-official' && !s.googleApiKey) return '已选择 Google 官方字幕翻译，请填写 Google Cloud Translation API Key（或改用其他字幕翻译引擎）';
    if (s.subtitleEngine === 'deepseek' && !s.apiKey) return '已选择 DeepSeek API 字幕翻译，请先在上方「模型 API → API Key」填写 DeepSeek API Key（无需重复填写，字幕引擎直接复用顶部填写的 Key）';
    return '';
  }

  async function save(silent) {
    const s = collect();
    const err = validate(s);
    if (err) {
      showSave(err, true);
      return null;
    }
    await chrome.storage.local.set({ settings: s });
    if (!silent) showSave('已保存 ✓', false);
    else clearSave();
    return s;
  }

  function clearSave() {
    clearTimeout(showSave._t);
    els.saveMsg.textContent = '';
    els.saveMsg.className = 'save-msg';
  }

  function showSave(msg, isErr) {
    els.saveMsg.textContent = msg;
    els.saveMsg.className = 'save-msg' + (isErr ? ' err' : '');
    clearTimeout(showSave._t);
    showSave._t = setTimeout(() => { els.saveMsg.textContent = ''; }, 4000);
  }

  function setTest(text, cls) {
    els.testResult.textContent = text;
    els.testResult.className = 'test-result' + (cls ? ' ' + cls : '');
  }

  els.btnSave.addEventListener('click', async () => {
    const s = await save(false);
    if (!s) return;
    els.temperature.value = s.temperature;
    els.batchSize.value = s.batchSize;
  });

  els.toggleKey.addEventListener('click', () => {
    const isPw = els.apiKey.type === 'password';
    els.apiKey.type = isPw ? 'text' : 'password';
    els.toggleKey.textContent = isPw ? '隐藏' : '显示';
  });

  els.subtitleEngine.addEventListener('change', () => {
    applySubtitleEngineUI();
    setSubtitleTest('', '');
  });

  els.asrEngine.addEventListener('change', () => {
    applyAsrEngineUI();
    setBuiltinTest('', '');
  });

  els.asrLangSel.addEventListener('change', () => { setBuiltinTest('', ''); });

  function bytesToBase64(bytes) {
    const CH = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += CH) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    return btoa(binary);
  }

  els.btnTestBuiltin.addEventListener('click', async () => {
    const draft = collect();
    const draftErr = validate(draft);
    if (draftErr) {
      setBuiltinTest('✗ ' + draftErr, 'err');
      showSave(draftErr, true);
      return;
    }
    const s = await save(true);
    if (!s) return;
    els.btnTestBuiltin.disabled = true;
    setBuiltinTest('正在加载内置 Whisper 并识别示例音频…（首次加载模型可能需要数秒）', '');
    try {
      const res = await fetch(chrome.runtime.getURL('vendor/asr/samples/sample-en.wav'));
      if (!res.ok) throw new Error('无法读取内置示例音频（HTTP ' + res.status + '）');
      const audio = bytesToBase64(new Uint8Array(await res.arrayBuffer()));
      const r = await chrome.runtime.sendMessage({
        type: 'HY_ASR', audio, engine: 'builtin', sourceLang: 'en', session: 'options-test-' + Date.now()
      });
      if (!r || !r.ok) {
        setBuiltinTest('✗ 内置 ASR 失败：' + ((r && r.error) || '后台无响应'), 'err');
      } else {
        setBuiltinTest('✓ 内置 Whisper（' + (r.ms || 0) + ' ms，加载 ' + (r.loadMs || 0) + ' ms）：' + (r.text || '（空）'), 'ok');
      }
    } catch (e) {
      setBuiltinTest('✗ 内置 ASR 失败：' + ((e && e.message) || e), 'err');
    } finally {
      els.btnTestBuiltin.disabled = false;
    }
  });

  els.toggleGoogleKey.addEventListener('click', () => {
    const isPw = els.googleApiKey.type === 'password';
    els.googleApiKey.type = isPw ? 'text' : 'password';
    els.toggleGoogleKey.textContent = isPw ? '隐藏' : '显示';
  });

  els.btnTestSubtitle.addEventListener('click', async () => {
    const draft = collect();
    const draftErr = validate(draft);
    if (draftErr) {
      setSubtitleTest('✗ ' + draftErr, 'err');
      showSave(draftErr, true);
      return;
    }
    const s = await save(true);
    if (!s) return;
    const engine = normalizeSubtitleEngine(s.subtitleEngine);
    if (engine === 'ai' && REQUIRES_API_KEY(s.provider) && !s.apiKey) {
      setSubtitleTest('请先填写模型 API Key', 'err');
      return;
    }
    const sample = /^en\b/i.test(s.targetLang) ? '你好，这是字幕翻译测试。' : 'Hello, this is a subtitle test.';
    const label = (SUBTITLE_ENGINES[engine] || SUBTITLE_ENGINES.ai).label;
    els.btnTestSubtitle.disabled = true;
    setSubtitleTest('正在测试字幕翻译（' + label + '）…', '');
    try {
      const res = await chrome.runtime.sendMessage({
        type: 'HY_TRANSLATE', texts: [sample], scene: 'subtitle', to: s.targetLang, engine
      });
      if (!res || !res.ok) {
        setSubtitleTest('✗ 失败：' + ((res && res.error) || '后台无响应'), 'err');
      } else {
        const tr = Array.isArray(res.results) ? res.results[0] : '';
        setSubtitleTest('✓ ' + label + '：' + (tr || ''), 'ok');
      }
    } catch (e) {
      setSubtitleTest('✗ 失败：' + ((e && e.message) || e), 'err');
    } finally {
      els.btnTestSubtitle.disabled = false;
    }
  });

  els.provider.addEventListener('change', () => {
    const id = providerId(els.provider.value);
    applyProviderPreset(id);
  });

  els.btnModels.addEventListener('click', async () => {
    const apiBase = els.apiBase.value.trim();
    if (!apiBase) { setModelsMsg('请先填写 Base URL', true); return; }
    els.btnModels.disabled = true;
    setModelsMsg('正在读取模型列表…', false);
    try {
      const res = await chrome.runtime.sendMessage({ type: 'HY_MODELS', apiBase, apiKey: els.apiKey.value.trim() });
      if (!res || !res.ok) throw new Error((res && res.error) || '读取失败');
      const models = Array.isArray(res.models) ? res.models.filter(Boolean) : [];
      els.modelPick.innerHTML = '';
      const placeholder = document.createElement('option');
      placeholder.value = ''; placeholder.textContent = '选择已读取的模型…';
      els.modelPick.appendChild(placeholder);
      models.forEach((id) => {
        const opt = document.createElement('option');
        opt.value = id; opt.textContent = id;
        els.modelPick.appendChild(opt);
      });
      if (!models.length) {
        els.modelPick.classList.add('hidden');
        setModelsMsg('服务返回了空模型列表，请手动填写模型名称', true);
        return;
      }
      els.modelPick.classList.remove('hidden');
      const cur = els.model.value.trim();
      if (!cur) els.model.value = models[0];
      const missing = !!cur && models.indexOf(cur) < 0;
      setModelsMsg('已读取 ' + models.length + ' 个模型' + (missing ? '（当前模型不在列表中，请从下拉框选择）' : '，可在下拉框中选择'), false);
    } catch (e) {
      setModelsMsg('读取失败：' + ((e && e.message) || e), true);
    } finally {
      els.btnModels.disabled = false;
    }
  });

  els.modelPick.addEventListener('change', () => {
    if (els.modelPick.value) els.model.value = els.modelPick.value;
  });

  els.btnTest.addEventListener('click', async () => {
    const s = await save(true);
    if (!s) return;
    if (REQUIRES_API_KEY(s.provider) && !s.apiKey) { setTest('请先填写 API Key', 'err'); return; }
    els.btnTest.disabled = true;
    setTest(s.thinking ? '正在请求模型…（深度思考模式可能需要更久）' : '正在请求模型…（首次冷启动可能需要数秒）', '');
    try {
      const res = await chrome.runtime.sendMessage({ type: 'HY_TEST' });
      if (!res || !res.ok) {
        setTest('✗ 失败：' + ((res && res.error) || '后台无响应'), 'err');
      } else {
        setTest('✓ 连接成功 · 模型 ' + (res.model || s.model) + ' · 耗时 ' + res.ms + ' ms · 回复：' + (res.reply || ''), 'ok');
      }
    } catch (e) {
      setTest('✗ 失败：' + ((e && e.message) || e), 'err');
    } finally {
      els.btnTest.disabled = false;
    }
  });

  load().catch((e) => showSave('读取设置失败：' + ((e && e.message) || e), true));
})();
