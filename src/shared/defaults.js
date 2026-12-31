/* 鲸译 · 共享默认配置（Service Worker / 扩展页面 / 内容脚本 通用） */
(function (root) {
  'use strict';

  const LANGS = [
    ['zh-CN', '简体中文'],
    ['zh-TW', '繁體中文'],
    ['en', 'English'],
    ['ja', '日本語'],
    ['ko', '한국어'],
    ['fr', 'Français'],
    ['de', 'Deutsch'],
    ['es', 'Español'],
    ['ru', 'Русский'],
    ['pt', 'Português'],
    ['it', 'Italiano'],
    ['ar', 'العربية'],
    ['th', 'ไทย'],
    ['vi', 'Tiếng Việt'],
    ['id', 'Bahasa Indonesia'],
    ['tr', 'Türkçe'],
    ['nl', 'Nederlands'],
    ['pl', 'Polski'],
    ['uk', 'Українська'],
    ['hi', 'हिन्दी']
  ];

  // 内置 Whisper ASR 的源语言选项；'auto' 表示按首个语音片段自动检测并沿用
  const ASR_LANGS = [
    ['auto', '自动检测'],
    ['zh', '中文（普通话）'],
    ['en', 'English'],
    ['ja', '日本語'],
    ['ko', '한국어'],
    ['fr', 'Français'],
    ['de', 'Deutsch'],
    ['es', 'Español'],
    ['ru', 'Русский'],
    ['pt', 'Português'],
    ['it', 'Italiano'],
    ['ar', 'العربية'],
    ['th', 'ไทย'],
    ['vi', 'Tiếng Việt'],
    ['id', 'Bahasa Indonesia'],
    ['tr', 'Türkçe'],
    ['nl', 'Nederlands'],
    ['pl', 'Polski'],
    ['uk', 'Українська'],
    ['hi', 'हिन्दी']
  ];

  // 自定义模型 API 提供商（OpenAI 兼容协议）
  // Provider ID：以小写字母开头，仅含小写字母、数字与短横线；在请求中唯一标识提供商，
  // 同时作为派生凭据名（jingyi.credential.<providerId>）的后缀。
  const CUSTOM_PROTOCOL = 'openai-compatible';
  const PROVIDER_ID_RE = /^[a-z][a-z0-9-]*$/;
  const RESERVED_PROVIDER_IDS = ['deepseek', 'workbuddy'];
  const CREDENTIAL_PREFIX = 'jingyi.credential.';

  const DEFAULTS = {
    provider: 'deepseek',         // API 接入：deepseek | workbuddy | custom
    apiBase: 'https://api.deepseek.com',
    apiKey: '',
    customProviders: [],          // 自定义提供商列表：[{ id, name, protocol, baseUrl }]，密钥另存于派生凭据名
    asrEngine: 'api',             // 视频音轨语音识别：api（DeepSeek /v1/tools/asr）| builtin（内置 Whisper 本地）
    asrLang: 'auto',              // 内置 ASR 源语言：auto（自动检测）或 Whisper 语言代码（zh / en / ja ...）
    subtitleEngine: 'ai',         // 视频字幕翻译引擎：ai（当前模型）| deepseek（复用顶部 DeepSeek/兼容 API 配置）| google-official | google-web
    googleApiKey: '',             // Google Cloud Translation API Key（仅 google-official 需要）
    model: 'deepseek-flash',      // 别名，当前指向 DeepSeek-V4.1-Flash-1214
    visionModel: '',              // 留空 = 与主模型相同（deepseek-flash 支持图像理解）
    targetLang: 'zh-CN',
    pageStyle: 'border',          // border 双语带边线 | highlight 双语高亮 | replace 仅译文
    inlineImageMode: 'image',     // 右键图片翻译默认模式：image | manga
    thinking: false,              // 默认关闭思考模式（翻译更快更省）
    compatMode: false,            // 开启后不发送 thinking 字段，兼容第三方 OpenAI 网关
    temperature: 0.2,
    batchSize: 16
  };

  function langName(code) {
    const f = LANGS.find(function (l) { return l[0] === code; });
    return f ? f[1] : (code || '');
  }

  function requiresApiKey(provider) {
    return String(provider || 'deepseek') === 'deepseek';
  }

  function normalizeSubtitleEngine(v) {
    return (v === 'deepseek' || v === 'google-official' || v === 'google-web') ? v : 'ai';
  }

  function normalizeAsrEngine(v) {
    return v === 'builtin' ? 'builtin' : 'api';
  }

  function normalizeAsrLang(v) {
    const s = String(v || 'auto');
    return ASR_LANGS.some(function (l) { return l[0] === s; }) ? s : 'auto';
  }

  function isValidProviderId(v) {
    return PROVIDER_ID_RE.test(String(v == null ? '' : v));
  }

  function isReservedProviderId(v) {
    return RESERVED_PROVIDER_IDS.indexOf(String(v || '')) >= 0;
  }

  function credentialNameForProvider(id) {
    return CREDENTIAL_PREFIX + String(id || '');
  }

  function normalizeCustomProtocol() {
    // 目前自定义提供商仅支持 OpenAI 兼容协议（Chat Completions）
    return CUSTOM_PROTOCOL;
  }

  function normalizeCustomProviders(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    const seen = {};
    list.forEach(function (raw) {
      if (!raw || typeof raw !== 'object') return;
      const id = String(raw.id || '').trim();
      if (!isValidProviderId(id) || isReservedProviderId(id) || seen[id]) return;
      const name = String(raw.name || raw.displayName || '').trim() || id;
      const baseUrl = String(raw.baseUrl || raw.apiBase || raw.base || '').trim();
      if (!baseUrl) return;
      out.push({ id: id, name: name, protocol: normalizeCustomProtocol(raw.protocol), baseUrl: baseUrl });
      seen[id] = true;
    });
    return out;
  }

  root.HY_LANGS = LANGS;
  root.HY_ASR_LANGS = ASR_LANGS;
  root.HY_DEFAULTS = DEFAULTS;
  root.HY_LANG_NAME = langName;
  root.HY_REQUIRES_API_KEY = requiresApiKey;
  root.HY_NORMALIZE_SUBTITLE_ENGINE = normalizeSubtitleEngine;
  root.HY_NORMALIZE_ASR_ENGINE = normalizeAsrEngine;
  root.HY_NORMALIZE_ASR_LANG = normalizeAsrLang;
  root.HY_CUSTOM_PROTOCOL = CUSTOM_PROTOCOL;
  root.HY_CREDENTIAL_PREFIX = CREDENTIAL_PREFIX;
  root.HY_IS_VALID_PROVIDER_ID = isValidProviderId;
  root.HY_IS_RESERVED_PROVIDER_ID = isReservedProviderId;
  root.HY_CREDENTIAL_NAME_FOR_PROVIDER = credentialNameForProvider;
  root.HY_NORMALIZE_CUSTOM_PROTOCOL = normalizeCustomProtocol;
  root.HY_NORMALIZE_CUSTOM_PROVIDERS = normalizeCustomProviders;
})(typeof self !== 'undefined' ? self : this);
