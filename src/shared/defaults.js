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

  const DEFAULTS = {
    provider: 'deepseek',         // API 接入：deepseek | workbuddy | custom
    apiBase: 'https://api.deepseek.com',
    apiKey: '',
    subtitleEngine: 'ai',         // 视频字幕翻译引擎：ai（当前模型）| google-official | google-web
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
    return (v === 'google-official' || v === 'google-web') ? v : 'ai';
  }

  root.HY_LANGS = LANGS;
  root.HY_DEFAULTS = DEFAULTS;
  root.HY_LANG_NAME = langName;
  root.HY_REQUIRES_API_KEY = requiresApiKey;
  root.HY_NORMALIZE_SUBTITLE_ENGINE = normalizeSubtitleEngine;
})(typeof self !== 'undefined' ? self : this);
