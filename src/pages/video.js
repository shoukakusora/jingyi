/* 鲸译 · 本地视频字幕工作台：解码本地音轨 → 语音分段 → ASR → 翻译 → 双语 SRT / VTT */
(function () {
  'use strict';

  const DEFAULTS = self.HY_DEFAULTS || {};
  const LANGS = self.HY_LANGS || [];
  const normalizeSubtitleEngine = self.HY_NORMALIZE_SUBTITLE_ENGINE || ((v) => (v === 'deepseek' || v === 'google-official' || v === 'google-web') ? v : 'ai');
  const normalizeAsrEngine = self.HY_NORMALIZE_ASR_ENGINE || ((v) => v === 'builtin' ? 'builtin' : 'api');
  const normalizeAsrLang = self.HY_NORMALIZE_ASR_LANG || ((v) => String(v || 'auto'));
  const requiresApiKey = self.HY_REQUIRES_API_KEY || ((provider) => String(provider || 'deepseek') === 'deepseek');
  const PREFERRED_RATE = 16000;
  const FALLBACK_RATE = 48000;
  const MAX_SEG_SECONDS = 12;
  const TRACK_LABEL = '鲸译 · 双语字幕';
  const MAX_FILE_BYTES = 2 * 1024 * 1024 * 1024;
  const YIELD_MS = 0;

  const $ = (id) => document.getElementById(id);
  const els = {
    btnOpen: $('btnOpen'), fileInput: $('fileInput'), langSel: $('langSel'),
    btnStart: $('btnStart'), btnStop: $('btnStop'),
    configWarn: $('configWarn'), configWarnText: $('configWarnText'), btnConfigOptions: $('btnConfigOptions'),
    progress: $('progress'), progressBar: $('progressBar'), progressText: $('progressText'),
    empty: $('empty'), btnEmptyOpen: $('btnEmptyOpen'), btnOptions: $('btnOptions'),
    workspace: $('workspace'), preview: $('preview'), videoFallback: $('videoFallback'),
    fileName: $('fileName'), fileMeta: $('fileMeta'), status: $('status'),
    btnSrt: $('btnSrt'), btnVtt: $('btnVtt'), btnTrSrt: $('btnTrSrt'), exportHint: $('exportHint'),
    cueList: $('cueList'), cueCount: $('cueCount'), toast: $('toast'),
    btnEngine: $('btnEngine'), engineLabel: $('engineLabel')
  };

  const S = {
    file: null, fileUrl: '', audio: null, segments: [], targetLang: DEFAULTS.targetLang || 'zh-CN',
    busy: false, gen: 0, track: null, toastTimer: 0, engine: 'ai',
    asrEngine: 'api', asrLang: 'auto', asrSession: ''
  };

  /* ---------- 基础工具 ---------- */
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function showToast(text, type, ms) {
    els.toast.textContent = String(text || '');
    els.toast.className = 'toast show' + (type ? ' ' + type : '');
    clearTimeout(S.toastTimer);
    S.toastTimer = setTimeout(() => { els.toast.classList.remove('show'); }, ms || 2800);
  }

  function setStatus(text, kind) {
    els.status.textContent = text || '';
    els.status.className = 'status-line' + (kind ? ' ' + kind : '');
  }

  function showProgress(text, percent) {
    els.progress.classList.remove('hidden');
    els.progressText.textContent = text || '';
    if (typeof percent === 'number') {
      els.progressBar.style.width = Math.max(0, Math.min(100, percent)) + '%';
    }
  }

  function hideProgress() {
    els.progress.classList.add('hidden');
  }

  function normalizeText(text) {
    return String(text == null ? '' : text).replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function formatBytes(n) {
    if (!Number.isFinite(n)) return '';
    if (n >= 1024 * 1024 * 1024) return (n / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
    if (n >= 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + ' MB';
    if (n >= 1024) return (n / 1024).toFixed(1) + ' KB';
    return n + ' B';
  }

  function fmtDuration(ms) {
    const total = Math.max(0, Math.round(ms / 1000));
    const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
    const p = (x) => String(x).padStart(2, '0');
    return h ? h + ':' + p(m) + ':' + p(s) : p(m) + ':' + p(s);
  }

  function sanitizeBase(name) {
    const base = String(name || 'video').replace(/\.[^.]+$/, '');
    const cleaned = base.replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80);
    return cleaned || 'video';
  }

  function engineShortLabel(engine) {
    if (engine === 'deepseek') return 'DeepSeek API';
    if (engine === 'google-official') return 'Google 官方 API';
    if (engine === 'google-web') return 'Google 网页接口';
    return '当前 AI 模型';
  }

  function trKey(engine, lang) {
    return (engine || 'ai') + '|' + (lang || 'zh-CN');
  }

  function getSegTr(seg) {
    if (!seg || !seg.trBy) return '';
    const v = seg.trBy[trKey(S.engine, S.targetLang)];
    return v || '';
  }

  function setSegTr(seg, tr) {
    if (!seg) return;
    seg.trBy = seg.trBy || {};
    seg.trBy[trKey(S.engine, S.targetLang)] = tr;
  }

  function send(msg) {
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
  }

  async function readSettings() {
    try {
      const { settings } = await chrome.storage.local.get('settings');
      return Object.assign({}, DEFAULTS, settings || {});
    } catch (e) {
      return Object.assign({}, DEFAULTS);
    }
  }

  /* ---------- 音轨解码与分段 ---------- */
  function encodeWav(samples, sampleRate) {
    const dataBytes = samples.length * 2;
    const out = new ArrayBuffer(44 + dataBytes);
    const dv = new DataView(out);
    const ascii = (offset, text) => { for (let i = 0; i < text.length; i++) dv.setUint8(offset + i, text.charCodeAt(i)); };
    ascii(0, 'RIFF'); dv.setUint32(4, 36 + dataBytes, true); ascii(8, 'WAVE'); ascii(12, 'fmt ');
    dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
    dv.setUint32(24, sampleRate, true); dv.setUint32(28, sampleRate * 2, true);
    dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
    ascii(36, 'data'); dv.setUint32(40, dataBytes, true);
    let off = 44;
    for (let i = 0; i < samples.length; i++, off += 2) {
      let v = samples[i];
      if (v > 1) v = 1; else if (v < -1) v = -1;
      dv.setInt16(off, v < 0 ? Math.round(v * 0x8000) : Math.round(v * 0x7fff), true);
    }
    return new Uint8Array(out);
  }

  function bytesToBase64(bytes) {
    const CH = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += CH) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    return btoa(binary);
  }

  function segmentToWav(audio, seg) {
    const sr = audio.sampleRate;
    const start = Math.max(0, Math.floor(seg.startMs * sr / 1000));
    const end = Math.min(audio.length, Math.ceil(seg.endMs * sr / 1000));
    const len = end - start;
    if (len <= 0) return null;
    const channels = audio.numberOfChannels;
    const samples = new Float32Array(len);
    for (let c = 0; c < channels; c++) {
      const data = audio.getChannelData(c);
      for (let i = 0; i < len; i++) samples[i] += data[start + i] / channels;
    }
    return encodeWav(samples, sr);
  }

  async function buildSegments(audio, gen) {
    const sr = audio.sampleRate;
    const n = audio.length;
    if (!n) return [];
    const frameLen = Math.max(1, Math.round(sr * 0.05));
    const nFrames = Math.ceil(n / frameLen);
    const channels = [];
    for (let c = 0; c < audio.numberOfChannels; c++) channels.push(audio.getChannelData(c));
    const rms = new Float32Array(nFrames);
    let maxRms = 0;
    for (let f = 0; f < nFrames; f++) {
      const a = f * frameLen, b = Math.min(n, a + frameLen);
      let sum = 0;
      for (let c = 0; c < channels.length; c++) {
        const data = channels[c];
        for (let i = a; i < b; i++) { const v = data[i]; sum += v * v; }
      }
      const r = Math.sqrt(sum / Math.max(1, (b - a) * channels.length));
      rms[f] = r;
      if (r > maxRms) maxRms = r;
      if ((f & 255) === 255) {
        await sleep(YIELD_MS);
        if (gen !== S.gen) return null;
      }
    }
    if (maxRms < 0.0005) return [];
    const fixedChunks = () => {
      const fallback = [];
      for (let t = 0; t < n / sr; t += MAX_SEG_SECONDS) {
        fallback.push({ start: t, end: Math.min(n / sr, t + MAX_SEG_SECONDS) });
      }
      return fallback.filter((x) => x.end - x.start >= 0.25);
    };
    const sorted = Array.from(rms).sort((a, b) => a - b);
    const p90 = sorted[Math.floor(sorted.length * 0.9)] || maxRms;
    const threshold = Math.max(0.0012, p90 * 0.12);

    const intervals = [];
    let cur = null, lastSpeechEnd = -1;
    for (let f = 0; f < nFrames; f++) {
      if (rms[f] < threshold) continue;
      const start = f * frameLen / sr;
      const end = Math.min(n, (f + 1) * frameLen) / sr;
      if (!cur || start - lastSpeechEnd > 0.45) {
        if (cur) intervals.push(cur);
        cur = { start, end };
      } else {
        cur.end = end;
      }
      lastSpeechEnd = end;
    }
    if (cur) intervals.push(cur);
    if (!intervals.length) return fixedChunks();

    const pad = 0.15;
    const padded = [];
    for (const iv of intervals) {
      const start = Math.max(0, iv.start - pad);
      const end = Math.min(n / sr, iv.end + pad);
      if (end - start >= 0.25) padded.push({ start, end });
    }
    const merged = [];
    for (const iv of padded) {
      const last = merged[merged.length - 1];
      if (last && iv.start <= last.end + 0.1) last.end = Math.max(last.end, iv.end);
      else merged.push({ start: iv.start, end: iv.end });
    }

    const out = [];
    for (const iv of merged) {
      const dur = iv.end - iv.start;
      if (dur <= MAX_SEG_SECONDS) {
        out.push({ start: iv.start, end: iv.end });
      } else {
        const parts = Math.ceil(dur / MAX_SEG_SECONDS);
        const step = dur / parts;
        for (let k = 0; k < parts; k++) {
          out.push({ start: iv.start + k * step, end: k === parts - 1 ? iv.end : iv.start + (k + 1) * step });
        }
      }
    }
    if (out.length) return out.filter((x) => x.end - x.start >= 0.25);
    return fixedChunks();
  }

  async function decodeAudio(file, gen) {
    showProgress('正在读取视频文件并解码音频…', 0);
    let buf;
    try {
      buf = await file.arrayBuffer();
    } catch (e) {
      throw new Error('读取视频文件失败：' + ((e && e.message) || e));
    }
    if (gen !== S.gen) return null;
    let oac;
    try {
      try { oac = new OfflineAudioContext(1, 1, PREFERRED_RATE); }
      catch (e) { oac = new OfflineAudioContext(1, 1, FALLBACK_RATE); }
      const audio = await oac.decodeAudioData(buf);
      buf = null;
      if (gen !== S.gen) return null;
      if (!audio || !audio.length) throw new Error('音频为空');
      return audio;
    } catch (e) {
      throw new Error('无法从该视频中解码音频：请确认视频包含声音，且格式为浏览器支持的 MP4 / WebM 等（' + ((e && e.message) || e) + '）');
    }
  }

  /* ---------- 字幕轨 / 片段列表 ---------- */
  function findPreviewTrack() {
    const v = els.preview;
    for (let i = 0; i < v.textTracks.length; i++) {
      const t = v.textTracks[i];
      if (t && t.label === TRACK_LABEL) return t;
    }
    return null;
  }

  function ensurePreviewTrack() {
    let t = findPreviewTrack();
    if (!t) {
      try { t = els.preview.addTextTrack('subtitles', TRACK_LABEL, S.targetLang || 'zh-CN'); }
      catch (e) { t = null; }
    }
    if (t) {
      try { t.mode = 'showing'; } catch (e) { /* ignore */ }
    }
    return t;
  }

  function removeAllCues() {
    const v = els.preview;
    for (let i = 0; i < v.textTracks.length; i++) {
      const t = v.textTracks[i];
      if (!t || t.label !== TRACK_LABEL) continue;
      try {
        let guard = 0;
        while (t.cues && t.cues.length && guard++ < 100000) t.removeCue(t.cues[0]);
      } catch (e) { /* ignore */ }
    }
  }

  function escapeCue(text) {
    return String(text || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function cueTextFor(seg) {
    if (!seg || !seg.text) return '';
    const o = escapeCue(seg.text);
    const trRaw = getSegTr(seg);
    const tr = trRaw ? escapeCue(trRaw) : '';
    return tr ? o + '\n<b>' + tr + '</b>' : o;
  }

  function removeCueForSegment(seg) {
    if (!seg || !seg.cue || !S.track) return;
    try { S.track.removeCue(seg.cue); } catch (e) { /* ignore */ }
    seg.cue = null;
  }

  function upsertCue(seg) {
    if (!seg) return;
    S.track = S.track || ensurePreviewTrack();
    if (!S.track) return;
    removeCueForSegment(seg);
    if (!seg.text) return;
    const text = cueTextFor(seg);
    if (!text) return;
    const start = Math.max(0, seg.startMs / 1000);
    const end = Math.max(start + 0.001, seg.endMs / 1000);
    let cue;
    try { cue = new VTTCue(start, end, text); } catch (e) { return; }
    try { cue.line = 'auto'; cue.position = '50'; cue.align = 'center'; } catch (e) { /* ignore */ }
    try { S.track.addCue(cue); seg.cue = cue; } catch (e) { /* ignore */ }
  }

  function rebuildAllCues() {
    removeAllCues();
    S.track = ensurePreviewTrack();
    for (const seg of S.segments) {
      seg.cue = null;
      if (seg.text) upsertCue(seg);
    }
  }

  function updateCueRow(seg) {
    if (!seg || !seg.row) return;
    const { row, orig, tr } = seg.row;
    if (seg.text == null) {
      row.className = 'cue-item pending';
      orig.textContent = '待识别…';
      tr.textContent = '';
    } else if (!seg.text) {
      row.className = 'cue-item empty';
      orig.textContent = '（无语音 / 空片段）';
      tr.textContent = '';
    } else {
      row.className = 'cue-item';
      orig.textContent = seg.text;
      const translated = getSegTr(seg);
      if (translated) {
        tr.className = 'cue-tr';
        tr.textContent = translated;
      } else {
        tr.className = 'cue-tr label';
        tr.textContent = S.busy ? '翻译中…' : '';
      }
    }
  }

  function renderCueRows() {
    els.cueList.innerHTML = '';
    S.segments.forEach((seg, index) => {
      const row = document.createElement('div');
      row.className = 'cue-item pending';
      const time = document.createElement('div');
      time.className = 'cue-time';
      time.textContent = fmtDuration(seg.startMs) + ' → ' + fmtDuration(seg.endMs);
      const orig = document.createElement('div');
      orig.className = 'cue-orig';
      orig.textContent = '待识别…';
      const tr = document.createElement('div');
      tr.className = 'cue-tr label';
      row.appendChild(time);
      row.appendChild(orig);
      row.appendChild(tr);
      seg.row = { row, time, orig, tr };
      els.cueList.appendChild(row);
      updateCueRow(seg);
    });
    updateCueCount();
  }

  function updateCueCount() {
    const count = S.segments.filter((s) => s.text).length;
    els.cueCount.textContent = count + ' 条';
  }

  function updateAllRows() {
    for (const seg of S.segments) updateCueRow(seg);
  }

  /* ---------- 导出 ---------- */
  function canExport() {
    if (S.busy || !S.segments.length) return false;
    if (S.segments.some((s) => typeof s.text !== 'string')) return false;
    if (!S.segments.some((s) => s.text)) return false;
    if (S.segments.some((s) => s.text && !getSegTr(s))) return false;
    return true;
  }

  function refreshExportState() {
    const ready = canExport();
    [els.btnSrt, els.btnVtt, els.btnTrSrt].forEach((b) => { b.disabled = !ready; });
    let hint = '';
    if (S.busy) hint = '识别与翻译完成后可导出字幕。';
    else if (!S.segments.length) hint = '选择视频并生成字幕后可导出。';
    else if (S.segments.some((s) => typeof s.text !== 'string')) hint = '还有片段未完成识别，点击「识别并生成字幕」继续。';
    else if (!S.segments.some((s) => s.text)) hint = '未识别到可导出的字幕内容。';
    else if (S.segments.some((s) => s.text && !getSegTr(s))) hint = '当前字幕翻译引擎/目标语言有片段未翻译，请重新点击「识别并生成字幕」补齐。';
    else hint = '可导出当前目标语言的双语 SRT / VTT。';
    els.exportHint.textContent = hint;
  }

  function pad(n, len) { return String(n).padStart(len || 2, '0'); }
  function ts(ms, vtt) {
    ms = Math.max(0, Math.round(ms));
    const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), s = Math.floor((ms % 60000) / 1000), x = ms % 1000;
    return pad(h) + ':' + pad(m) + ':' + pad(s) + (vtt ? '.' : ',') + pad(x, 3);
  }

  function subtitleCues() {
    return S.segments
      .filter((s) => s.text && s.endMs > s.startMs)
      .map((s) => ({ start: s.startMs, end: s.endMs, text: s.text, tr: getSegTr(s) || s.text }));
  }

  function buildSrt(cues, translatedOnly) {
    const lines = [];
    cues.forEach((c, i) => {
      lines.push(String(i + 1));
      lines.push(ts(c.start, false) + ' --> ' + ts(c.end, false));
      if (translatedOnly) lines.push(c.tr || c.text);
      else { lines.push(c.text); lines.push(c.tr || c.text); }
      lines.push('');
    });
    return lines.join('\n');
  }

  function buildVtt(cues) {
    const lines = ['WEBVTT', ''];
    cues.forEach((c, i) => {
      lines.push(String(i + 1));
      lines.push(ts(c.start, true) + ' --> ' + ts(c.end, true));
      lines.push(c.text);
      lines.push(c.tr || c.text);
      lines.push('');
    });
    return lines.join('\n');
  }

  async function exportSubtitles(kind) {
    if (!canExport()) {
      showToast('请先完整识别并翻译全部片段后再导出。', 'err', 3000);
      return;
    }
    const cues = subtitleCues();
    if (!cues.length) {
      showToast('没有可导出的字幕内容。', 'err', 2800);
      return;
    }
    const base = sanitizeBase(S.file && S.file.name);
    const lang = S.targetLang || 'zh-CN';
    let name, text, mime;
    if (kind === 'vtt') {
      name = base + '.' + lang + '.bilingual.vtt';
      text = buildVtt(cues);
      mime = 'text/vtt';
    } else if (kind === 'tr') {
      name = base + '.' + lang + '.translated.srt';
      text = '\uFEFF' + buildSrt(cues, true);
      mime = 'application/x-subrip';
    } else {
      name = base + '.' + lang + '.bilingual.srt';
      text = '\uFEFF' + buildSrt(cues, false);
      mime = 'application/x-subrip';
    }
    try {
      const r = await send({ type: 'HY_DOWNLOAD', filename: name, text, mime });
      if (!r || !r.ok) throw new Error((r && r.error) || '下载失败');
      showToast('已开始下载：' + name, 'ok', 3000);
    } catch (e) {
      showToast('导出失败：' + ((e && e.message) || e), 'err', 3600);
    }
  }

  /* ---------- 页面状态 ---------- */
  async function refreshConfig() {
    const s = await readSettings();
    const provider = String(s.provider || 'deepseek');
    const engine = normalizeSubtitleEngine(s.subtitleEngine);
    const asrEngine = normalizeAsrEngine(s.asrEngine);
    const asrLang = normalizeAsrLang(s.asrLang);
    const hasModelKey = !!(s.apiKey && String(s.apiKey).trim());
    const modelKeyRequired = requiresApiKey(provider);
    const warnings = [];
    if (asrEngine === 'api') {
      if (provider === 'workbuddy') {
        warnings.push('当前 API 接入为 WorkBuddy 本机桥接，API 语音识别不可用；请在设置 →「语音识别引擎」中改用内置 Whisper（本地），或切换到 DeepSeek 官方 API。');
      } else if (!hasModelKey) {
        warnings.push('尚未配置 API Key：API 语音识别需要 Key；请在设置中填写，或在「语音识别引擎」中改用内置 Whisper（本地，无需 Key）。');
      }
    }
    if (asrEngine === 'builtin' && engine === 'ai' && modelKeyRequired && !hasModelKey) {
      warnings.push('字幕翻译使用当前 AI 模型，尚未配置 API Key；请填写 Key，或改选 Google 字幕翻译引擎（官方 / 网页接口）。');
    }
    if (engine === 'deepseek' && !hasModelKey) {
      warnings.push('已选择 DeepSeek API 字幕翻译，但上方「模型 API」尚未填写 API Key；请在最上面的 API Key 填写 DeepSeek Key（无需重复填写），或改用其他字幕翻译引擎。');
    }
    if (engine === 'google-official' && !String(s.googleApiKey || '').trim()) {
      warnings.push('已选择 Google 官方字幕翻译，但尚未填写 Google Cloud Translation API Key；请打开设置填写，或改用其他字幕翻译引擎。');
    }
    els.configWarnText.textContent = warnings.join(' ');
    els.configWarn.classList.toggle('hidden', !warnings.length);
    if (!S.busy) {
      S.asrEngine = asrEngine;
      S.asrLang = asrLang;
      const changed = S.engine !== engine;
      S.engine = engine;
      if (els.engineLabel) els.engineLabel.textContent = engineShortLabel(engine);
      if (els.btnEngine) els.btnEngine.title = '当前视频字幕翻译引擎：' + engineShortLabel(engine) + '（点击打开设置切换）';
      if (changed && S.segments.length) {
        updateAllRows();
        rebuildAllCues();
        updateCueCount();
        refreshExportState();
        const unfinished = S.segments.some((x) => typeof x.text !== 'string');
        const missing = S.segments.some((x) => x.text && !getSegTr(x));
        if (unfinished || missing) setStatus('字幕翻译引擎已切换为「' + engineShortLabel(engine) + '」：点击「识别并生成字幕」继续或补齐翻译（已识别原文会复用）。', 'warn');
        else setStatus('字幕翻译引擎已切换为「' + engineShortLabel(engine) + '」，已有对应译文。', 'ok');
      }
    }
    return s;
  }

  function setBusy(busy) {
    S.busy = !!busy;
    els.btnStart.disabled = S.busy || !S.file;
    els.btnStop.classList.toggle('hidden', !S.busy);
    els.btnOpen.disabled = S.busy;
    els.btnEmptyOpen.disabled = S.busy;
    els.fileInput.disabled = S.busy;
    els.langSel.disabled = S.busy;
    refreshExportState();
  }

  function updateFileMeta(durationSec) {
    if (!S.file) { els.fileMeta.textContent = ''; return; }
    const parts = [formatBytes(S.file.size)];
    let dur = 0;
    if (typeof durationSec === 'number' && Number.isFinite(durationSec)) dur = durationSec;
    else if (S.audio && Number.isFinite(S.audio.duration)) dur = S.audio.duration;
    else if (Number.isFinite(els.preview.duration)) dur = els.preview.duration;
    if (dur > 0) parts.push(fmtDuration(dur * 1000));
    if (S.segments.length) parts.push(S.segments.length + ' 段');
    els.fileMeta.textContent = parts.join(' · ');
  }

  function resetVideoResult() {
    removeAllCues();
    for (const seg of S.segments) seg.cue = null;
    S.segments = [];
    els.cueList.innerHTML = '';
    updateCueCount();
    refreshExportState();
  }

  async function handleFile(file) {
    if (!file) return;
    if (S.busy) { showToast('正在处理当前视频，请先停止或等待完成。', 'warn', 2800); return; }
    if (!/^video\//i.test(file.type || '') && !/\.(mp4|webm|mov|m4v|mkv|avi|mpe?g|ogv)$/i.test(file.name || '')) {
      showToast('请选择视频文件（如 MP4 / WebM / MOV / MKV）。', 'err', 3200);
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      showToast('视频文件超过 2GB，浏览器内解码可能内存不足，请先分割后再试。', 'err', 4200);
      return;
    }
    S.gen++;
    S.busy = false;
    hideProgress();
    if (S.fileUrl) {
      try { URL.revokeObjectURL(S.fileUrl); } catch (e) { /* ignore */ }
    }
    S.audio = null;
    S.file = file;
    S.asrSession = 'video-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
    S.fileUrl = URL.createObjectURL(file);
    S.targetLang = els.langSel.value || S.targetLang || DEFAULTS.targetLang || 'zh-CN';
    removeAllCues();
    resetVideoResult();
    els.empty.classList.add('hidden');
    els.workspace.classList.remove('hidden');
    els.preview.src = S.fileUrl;
    try { els.preview.load(); } catch (e) { /* ignore */ }
    els.videoFallback.classList.add('hidden');
    els.fileName.textContent = file.name || '未命名视频';
    els.fileMeta.textContent = formatBytes(file.size);
    setStatus('点击「识别并生成字幕」开始处理本地视频。');
    els.btnStart.disabled = false;
    els.btnStop.classList.add('hidden');
    els.btnOpen.disabled = false;
    els.fileInput.disabled = false;
    els.langSel.disabled = false;
    refreshExportState();
    refreshConfig();
  }

  /* ---------- 处理流程 ---------- */
  async function startProcessing() {
    if (S.busy) return;
    if (!S.file) { setStatus('请先选择本地视频文件。', 'err'); return; }
    const settings = await refreshConfig();
    const provider = String(settings.provider || 'deepseek');
    const engine = normalizeSubtitleEngine(settings.subtitleEngine);
    const asrEngine = normalizeAsrEngine(settings.asrEngine);
    const hasModelKey = !!(settings.apiKey && String(settings.apiKey).trim());
    const modelKeyRequired = requiresApiKey(provider);
    if (asrEngine === 'api') {
      if (provider === 'workbuddy') {
        const msg = '当前 API 接入为 WorkBuddy 本机桥接，API 语音识别不可用；请在设置 →「语音识别引擎」中改用内置 Whisper（本地），或切换到 DeepSeek 官方 API 后再试。';
        setStatus(msg, 'err'); showToast(msg, 'err', 4200); return;
      }
      if (!hasModelKey) {
        const msg = '尚未配置 API Key：API 语音识别需要 Key；请在设置中填写，或在「语音识别引擎」中改用内置 Whisper（本地，无需 Key）。';
        setStatus(msg, 'err'); showToast(msg, 'err', 4200); return;
      }
    }
    if (engine === 'ai' && modelKeyRequired && !hasModelKey) {
      const msg = '字幕翻译使用当前 AI 模型，尚未配置 API Key；请在设置中填写 Key，或改用 Google 字幕翻译引擎。';
      setStatus(msg, 'err'); showToast(msg, 'err', 4200); return;
    }
    if (engine === 'deepseek' && !hasModelKey) {
      const msg = '已选择 DeepSeek API 字幕翻译，但上方「模型 API」尚未填写 API Key；请在最上面的 API Key 填写 DeepSeek Key（无需重复填写），或改用其他字幕翻译引擎。';
      setStatus(msg, 'err'); showToast(msg, 'err', 4200); return;
    }
    if (engine === 'google-official' && !String(settings.googleApiKey || '').trim()) {
      const msg = '已选择 Google 官方字幕翻译，但尚未填写 Google Cloud Translation API Key；请在设置中填写，或改用其他字幕翻译引擎。';
      setStatus(msg, 'err'); showToast(msg, 'err', 4200); return;
    }
    S.engine = engine;
    S.asrEngine = asrEngine;
    S.asrLang = normalizeAsrLang(settings.asrLang);
    S.targetLang = els.langSel.value || S.targetLang || DEFAULTS.targetLang || 'zh-CN';
    const gen = ++S.gen;
    setBusy(true);
    setStatus('准备处理本地视频…');
    try {
      if (!S.audio) {
        const audio = await decodeAudio(S.file, gen);
        if (gen !== S.gen) return;
        S.audio = audio;
        const segs = await buildSegments(audio, gen);
        if (gen !== S.gen) return;
        if (!segs || !segs.length) throw new Error('未在音频中检测到可识别的声音片段。');
        S.segments = segs.map((x) => ({
          startMs: Math.max(0, Math.round(x.start * 1000)),
          endMs: Math.min(Math.round(audio.duration * 1000), Math.round(x.end * 1000)),
          text: null, trBy: {}, cue: null, row: null
        }));
        renderCueRows();
        S.track = ensurePreviewTrack();
        updateFileMeta();
      }
      S.targetLang = els.langSel.value || S.targetLang;
      S.track = ensurePreviewTrack();
      const total = S.segments.length;
      if (!total) throw new Error('没有可处理的字幕片段。');
      updateFileMeta();

      // 阶段 1：语音识别（已识别的片段在重试/切换语言时复用）
      for (let i = 0; i < total; i++) {
        if (gen !== S.gen) return;
        const seg = S.segments[i];
        if (seg.text == null) {
          const asrNote = S.asrEngine === 'builtin' ? ' · 内置 Whisper 本地' : '';
          showProgress('正在识别音轨 ' + (i + 1) + ' / ' + total + asrNote + '…', (i / total) * 100);
          setStatus('正在识别音轨…（' + (i + 1) + ' / ' + total + (S.asrEngine === 'builtin' ? '，内置 Whisper 本地' : '') + '）');
          const wav = segmentToWav(S.audio, seg);
          if (!wav) {
            seg.text = '';
          } else {
            const res = await send({
              type: 'HY_ASR', audio: bytesToBase64(wav), mime: 'audio/wav',
              engine: S.asrEngine, sourceLang: S.asrLang, session: S.asrSession
            });
            if (gen !== S.gen) return;
            if (!res || !res.ok) throw new Error((res && res.error) || '语音识别失败');
            seg.text = normalizeText(res.text);
          }
          updateCueRow(seg);
          if (seg.text) upsertCue(seg); else removeCueForSegment(seg);
          updateCueCount();
          refreshExportState();
        }
        await sleep(0);
      }
      showProgress('音轨识别完成，准备翻译…', 100);

      // 阶段 2：批量翻译（复用后台翻译管线与缓存）
      const pending = S.segments.filter((seg) => seg.text && !getSegTr(seg));
      if (pending.length) {
        setStatus('正在翻译字幕…');
        const batchSize = 8;
        for (let start = 0; start < pending.length; start += batchSize) {
          if (gen !== S.gen) return;
          const batch = pending.slice(start, start + batchSize);
          showProgress('正在翻译字幕 ' + Math.min(start + batchSize, pending.length) + ' / ' + pending.length + '…', (start / pending.length) * 100);
          const trRes = await send({ type: 'HY_TRANSLATE', texts: batch.map((b) => b.text), scene: 'subtitle', to: S.targetLang, engine: S.engine });
          if (gen !== S.gen) return;
          if (!trRes || !trRes.ok) throw new Error((trRes && trRes.error) || '翻译失败');
          const results = Array.isArray(trRes.results) ? trRes.results : [];
          for (let k = 0; k < batch.length; k++) {
            const seg = batch[k];
            const tr = normalizeText(results[k] || '');
            setSegTr(seg, tr || seg.text);
            updateCueRow(seg);
            upsertCue(seg);
            await sleep(0);
          }
          updateCueCount();
          if (gen !== S.gen) return;
        }
      }
      if (gen !== S.gen) return;
      hideProgress();
      setBusy(false);
      updateAllRows();
      updateCueCount();
      refreshExportState();
      const count = S.segments.filter((s) => s.text).length;
      if (count) {
        setStatus('完成：生成 ' + count + ' 条字幕，可导出双语 SRT / VTT。', 'ok');
        showToast('字幕已生成，可导出 SRT / VTT。', 'ok', 2800);
      } else {
        setStatus('完成：未识别到可用语音。', 'warn');
      }
    } catch (e) {
      if (gen !== S.gen) return;
      hideProgress();
      setBusy(false);
      updateAllRows();
      refreshExportState();
      const msg = (e && e.message) || String(e);
      setStatus('处理失败：' + msg, 'err');
      showToast('处理失败：' + msg, 'err', 4800);
    }
  }

  function stopProcessing() {
    if (!S.busy) return;
    S.gen++;
    setBusy(false);
    hideProgress();
    const done = S.segments.filter((s) => typeof s.text === 'string').length;
    if (S.segments.length) setStatus('已停止：已完成识别 ' + done + ' / ' + S.segments.length + ' 段，可再次点击「识别并生成字幕」继续。', 'warn');
    else setStatus('已停止。', 'warn');
  }

  async function onLanguageChange() {
    if (S.busy) {
      els.langSel.value = S.targetLang;
      return;
    }
    S.targetLang = els.langSel.value || S.targetLang;
    if (S.segments.length) {
      updateAllRows();
      rebuildAllCues();
      updateCueCount();
      refreshExportState();
      const missing = S.segments.some((s) => s.text && !getSegTr(s));
      if (missing) setStatus('目标语言已切换：点击「识别并生成字幕」补齐翻译（已识别的原文会复用）。', 'warn');
    } else {
      refreshExportState();
    }
  }

  /* ---------- 初始化 ---------- */
  function bindEvents() {
    els.btnOpen.addEventListener('click', () => els.fileInput.click());
    els.btnEmptyOpen.addEventListener('click', () => els.fileInput.click());
    els.fileInput.addEventListener('change', () => {
      const file = els.fileInput.files && els.fileInput.files[0];
      els.fileInput.value = '';
      if (file) handleFile(file);
    });
    els.btnStart.addEventListener('click', () => {
      startProcessing().catch((e) => { setStatus('处理失败：' + ((e && e.message) || e), 'err'); setBusy(false); });
    });
    els.btnStop.addEventListener('click', () => { stopProcessing(); });
    els.langSel.addEventListener('change', () => {
      onLanguageChange().catch(() => { /* ignore */ });
    });
    els.btnSrt.addEventListener('click', () => { exportSubtitles('srt'); });
    els.btnVtt.addEventListener('click', () => { exportSubtitles('vtt'); });
    els.btnTrSrt.addEventListener('click', () => { exportSubtitles('tr'); });
    const openOptions = () => { try { chrome.runtime.openOptionsPage(); } catch (e) { /* ignore */ } };
    els.btnOptions.addEventListener('click', openOptions);
    els.btnConfigOptions.addEventListener('click', openOptions);
    els.btnEngine.addEventListener('click', openOptions);

    els.preview.addEventListener('loadedmetadata', () => {
      if (!S.file) return;
      els.videoFallback.classList.add('hidden');
      if (Number.isFinite(els.preview.duration)) updateFileMeta(els.preview.duration);
    });
    els.preview.addEventListener('loadeddata', () => {
      if (S.file) els.videoFallback.classList.add('hidden');
    });
    els.preview.addEventListener('error', () => {
      if (S.file) els.videoFallback.classList.remove('hidden');
    });

    let dragDepth = 0;
    const hasFiles = (e) => {
      const dt = e.dataTransfer;
      if (!dt) return false;
      if (dt.types) {
        for (let i = 0; i < dt.types.length; i++) if (dt.types[i] === 'Files') return true;
      }
      return false;
    };
    document.addEventListener('dragenter', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth++;
      document.body.classList.add('dragging');
    });
    document.addEventListener('dragover', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
    });
    document.addEventListener('dragleave', (e) => {
      if (!dragDepth) return;
      e.preventDefault();
      dragDepth = Math.max(0, dragDepth - 1);
      if (!dragDepth) document.body.classList.remove('dragging');
    });
    document.addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth = 0;
      document.body.classList.remove('dragging');
      const files = e.dataTransfer && e.dataTransfer.files;
      if (files && files.length) handleFile(files[0]);
    });
    window.addEventListener('focus', () => { refreshConfig(); });
    window.addEventListener('beforeunload', () => {
      if (S.fileUrl) { try { URL.revokeObjectURL(S.fileUrl); } catch (e) { /* ignore */ } }
    });
  }

  async function init() {
    LANGS.forEach(([code, name]) => {
      const opt = document.createElement('option');
      opt.value = code;
      opt.textContent = name + '（' + code + '）';
      els.langSel.appendChild(opt);
    });
    bindEvents();
    const s = await refreshConfig();
    S.targetLang = s.targetLang || DEFAULTS.targetLang || 'zh-CN';
    try { els.langSel.value = S.targetLang; } catch (e) { /* ignore */ }
    setBusy(false);
    setStatus('选择本地视频文件后开始识别。');
    refreshExportState();
  }

  init();
})();
