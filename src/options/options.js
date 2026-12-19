/* 鲸译 · 设置页逻辑 */
(function () {
  'use strict';
  const DEFAULTS = self.HY_DEFAULTS;
  const LANGS = self.HY_LANGS;

  const $ = (id) => document.getElementById(id);
  const els = {
    apiBase: $('apiBase'), apiKey: $('apiKey'), model: $('model'), visionModel: $('visionModel'),
    temperature: $('temperature'), batchSize: $('batchSize'), thinking: $('thinking'), compatMode: $('compatMode'),
    targetLang: $('targetLang'), inlineImageMode: $('inlineImageMode'),
    btnTest: $('btnTest'), testResult: $('testResult'), btnSave: $('btnSave'), saveMsg: $('saveMsg'),
    toggleKey: $('toggleKey')
  };

  LANGS.forEach(([code, name]) => {
    const opt = document.createElement('option');
    opt.value = code; opt.textContent = name + '（' + code + '）';
    els.targetLang.appendChild(opt);
  });

  function fill(s) {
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
    const style = s.pageStyle || DEFAULTS.pageStyle;
    const radio = document.querySelector('input[name="pageStyle"][value="' + style + '"]');
    if (radio) radio.checked = true;
  }

  async function load() {
    const { settings } = await chrome.storage.local.get('settings');
    fill(Object.assign({}, DEFAULTS, settings || {}));
  }

  function collect() {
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
      apiBase, apiKey, model, visionModel, temperature, batchSize,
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
    return s;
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

  els.btnTest.addEventListener('click', async () => {
    const s = await save(true);
    if (!s) return;
    if (!s.apiKey) { setTest('请先填写 API Key', 'err'); return; }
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
