/* 鲸译 · 无字幕视频音轨识别：捕获 HTML5 视频音频 → WAV 分片 → DeepSeek ASR → 翻译 → 原生双语字幕 */
(function () {
  if (window.__HY_VIDEO_ASR__) return;
  window.__HY_VIDEO_ASR__ = true;

  const HY = window.HY;
  if (!HY) return;

  const TRACK_LABEL = '鲸译 · 音轨识别';
  const DEFAULT_CHUNK_SECONDS = 6;
  const MAX_QUEUE = 3;
  const SILENCE_RMS = 0.0012;
  const FATAL_ASR = new Set(['NO_API_KEY', 'AUTH', 'BALANCE', 'BAD_CONFIG', 'FORBIDDEN', 'NOT_FOUND', 'BUILTIN_ASR_ERROR']);
  const FATAL_TR = new Set(['NO_API_KEY', 'AUTH', 'BALANCE', 'BAD_CONFIG', 'FORBIDDEN', 'GOOGLE_NO_KEY', 'GOOGLE_AUTH', 'GOOGLE_FORBIDDEN', 'GOOGLE_RATE_LIMIT', 'GOOGLE_BAD_REQUEST', 'GOOGLE_BLOCKED', 'GOOGLE_BAD_OUTPUT']);
  const normalizeSubtitleEngine = self.HY_NORMALIZE_SUBTITLE_ENGINE || ((v) => (v === 'deepseek' || v === 'google-official' || v === 'google-web') ? v : 'ai');
  const normalizeAsrEngine = self.HY_NORMALIZE_ASR_ENGINE || ((v) => v === 'builtin' ? 'builtin' : 'api');
  const normalizeAsrLang = self.HY_NORMALIZE_ASR_LANG || ((v) => String(v || 'auto'));
  const requiresApiKey = self.HY_REQUIRES_API_KEY || ((provider) => String(provider || 'deepseek') === 'deepseek');

  const CSS = `
  .hy-vasr-bar{position:fixed;left:16px;bottom:16px;z-index:2147483645;display:flex;align-items:center;gap:9px;max-width:min(460px,calc(100vw - 32px));padding:7px 8px 7px 12px;border-radius:10px;background:rgba(15,23,42,.92);color:#f8fafc;font:12px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;box-shadow:0 8px 24px rgba(15,23,42,.35);backdrop-filter:blur(6px);pointer-events:auto}
  .hy-vasr-dot{width:8px;height:8px;border-radius:50%;background:#34d399;box-shadow:0 0 0 2px rgba(52,211,153,.25);flex:none}
  .hy-vasr-bar[data-state="wait"] .hy-vasr-dot{background:#fbbf24;box-shadow:0 0 0 2px rgba(251,191,36,.25)}
  .hy-vasr-bar[data-state="error"] .hy-vasr-dot{background:#f87171;box-shadow:0 0 0 2px rgba(248,113,113,.25)}
  .hy-vasr-status{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .hy-vasr-stop{height:24px;padding:0 10px;border:0;border-radius:6px;background:rgba(255,255,255,.14);color:#fff;font:600 11.5px/1 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;cursor:pointer;flex:none}
  .hy-vasr-stop:hover{background:rgba(255,255,255,.28)}
  video[data-hy-vasr="active"]::cue{background-color:rgba(0,0,0,.72);color:#fff;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;line-height:1.35;text-shadow:0 1px 2px rgba(0,0,0,.9)}
  video[data-hy-vasr="active"]::cue(b){font-weight:700;color:#fff}
  `;
  HY.addCSS(CSS);

  const S = {
    active: false, starting: false, gen: 0, drainingGen: 0,
    video: null, stream: null, ctx: null, source: null, processor: null,
    blocks: [], sampleCount: 0, chunkSamples: 96000,
    queue: [], targetLang: 'zh-CN', engine: 'ai', asrEngine: 'api', asrLang: 'auto', asrSession: '', shown: 0, dropped: 0,
    track: null, cue: null, bar: null, statusEl: null,
    gestureAttached: false, ytVideoId: ''
  };

  function norm(text) {
    return String(text == null ? '' : text).replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function escapeCue(text) {
    return String(text || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function bytesToBase64(bytes) {
    const CH = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += CH) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    }
    return btoa(binary);
  }

  function encodeWav(samples, sampleRate) {
    const dataBytes = samples.length * 2;
    const out = new ArrayBuffer(44 + dataBytes);
    const dv = new DataView(out);
    const ascii = (offset, text) => {
      for (let i = 0; i < text.length; i++) dv.setUint8(offset + i, text.charCodeAt(i));
    };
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

  function currentYTId() {
    try {
      if (!/(^|\.)youtube\.com$/i.test(location.hostname)) return '';
      return new URL(location.href).searchParams.get('v') || '';
    } catch (e) { return ''; }
  }

  function videoScore(v) {
    let r;
    try { r = v.getBoundingClientRect(); } catch (e) { return null; }
    const area = Math.max(0, r.width) * Math.max(0, r.height);
    if (area < 1600) return null;
    const visible = r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
    const playing = !v.paused && !v.ended && v.readyState >= 2;
    let score = area;
    if (visible) score += 1e12;
    if (playing) score += 1e9;
    if (v.readyState >= 2) score += 1e6;
    if (v.currentTime > 0) score += 1e4;
    return { score, visible, playing, area };
  }

  function findBestVideo() {
    const vids = Array.from(document.querySelectorAll('video'));
    let best = null, bestScore = -1;
    for (const v of vids) {
      const sc = videoScore(v);
      if (!sc) continue;
      if (sc.score > bestScore) { best = v; bestScore = sc.score; }
    }
    return best;
  }

  /* ---------- 内页状态条 ---------- */
  function setStatus(text, state) {
    if (S.statusEl) S.statusEl.textContent = text;
    if (S.bar) S.bar.setAttribute('data-state', state || 'ok');
  }

  function placeBar() {
    if (!S.bar) return;
    let host = document.body || document.documentElement;
    const fs = document.fullscreenElement;
    if (fs && fs.tagName !== 'VIDEO' && fs.tagName !== 'IFRAME') host = fs;
    if (S.bar.parentNode !== host) {
      try { host.appendChild(S.bar); } catch (e) { /* ignore */ }
    }
  }

  function ensureBar() {
    if (!S.bar) {
      const stopBtn = HY.h('button', { class: 'hy-vasr-stop', type: 'button', text: '停止', title: '停止音轨识别' });
      stopBtn.addEventListener('click', () => { stopWithToast(); });
      S.statusEl = HY.h('span', { class: 'hy-vasr-status', text: '音轨识别 · 准备中…' });
      S.bar = HY.h('div', { class: 'hy-vasr-bar', 'data-hy': 'ui', 'data-state': 'ok' },
        HY.h('span', { class: 'hy-vasr-dot' }), S.statusEl, stopBtn);
    }
    placeBar();
  }

  /* ---------- 原生双向字幕轨 ---------- */
  function cleanCues(track) {
    if (!track || !track.cues) return;
    try {
      let guard = 0;
      while (track.cues.length && guard++ < 100) track.removeCue(track.cues[0]);
    } catch (e) { /* ignore */ }
  }

  function ensureTrack(video) {
    let track = null;
    try {
      for (let i = 0; i < video.textTracks.length; i++) {
        const t = video.textTracks[i];
        if (t && t.label === TRACK_LABEL) { track = t; break; }
      }
      if (!track) track = video.addTextTrack('subtitles', TRACK_LABEL, S.targetLang || 'zh-CN');
      track.mode = 'showing';
      cleanCues(track);
    } catch (e) { track = null; }
    return track;
  }

  function showCue(orig, tr) {
    if (!S.active || !S.track || !S.video) return;
    const o = norm(orig);
    const t = norm(tr);
    if (!o) return;
    try {
      cleanCues(S.track);
      S.track.mode = 'showing';
    } catch (e) { return; }
    const text = t && t !== o
      ? escapeCue(o) + '\n<b>' + escapeCue(t) + '</b>'
      : escapeCue(o);
    const now = Math.max(0, Number(S.video.currentTime) || 0);
    const dur = Math.max(3.2, Math.min(10, 2.2 + (o.length + t.length) * 0.05));
    let cue;
    try { cue = new VTTCue(Math.max(0, now - 0.05), now + dur, text); } catch (e) { return; }
    try { cue.line = 'auto'; cue.position = '50'; cue.align = 'center'; } catch (e) { /* ignore */ }
    try { S.track.addCue(cue); S.cue = cue; } catch (e) { /* ignore */ }
  }

  /* ---------- 音频采集与分片 ---------- */
  function resetChunk() {
    S.blocks = [];
    S.sampleCount = 0;
  }

  function mergeChunk() {
    const out = new Float32Array(S.sampleCount);
    let off = 0;
    for (const b of S.blocks) { out.set(b, off); off += b.length; }
    return out;
  }

  function flushChunk(partial) {
    if (!S.active || !S.sampleCount || !S.ctx) return;
    const rate = S.ctx.sampleRate || 16000;
    const count = S.sampleCount;
    if (partial && count < Math.round(rate * 0.8)) { resetChunk(); return; }
    if (!partial && count < S.chunkSamples) return;
    const samples = mergeChunk();
    resetChunk();
    let sum = 0;
    for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
    const rms = samples.length ? Math.sqrt(sum / samples.length) : 0;
    if (rms < SILENCE_RMS) return;
    const wav = encodeWav(samples, rate);
    if (S.queue.length >= MAX_QUEUE) {
      S.queue.shift();
      S.dropped++;
      setStatus('识别速度较慢，已丢弃较早音频（' + S.dropped + ' 段）', 'wait');
    }
    S.queue.push({ audio: bytesToBase64(wav) });
    drainQueue();
  }

  function onAudio(e) {
    if (!S.active || !S.video || !S.ctx) return;
    if (S.video.paused || S.video.ended) return;
    const input = e.inputBuffer;
    if (!input) return;
    const a = input.getChannelData(0);
    const b = input.numberOfChannels > 1 ? input.getChannelData(1) : null;
    if (!a || !a.length) return;
    const block = new Float32Array(a.length);
    if (b && b.length === a.length) {
      for (let i = 0; i < a.length; i++) block[i] = (a[i] + b[i]) * 0.5;
    } else {
      block.set(a);
    }
    S.blocks.push(block);
    S.sampleCount += block.length;
    if (S.sampleCount >= S.chunkSamples) flushChunk(false);
  }

  function drainQueue() {
    const gen = S.gen;
    if (!S.active || S.drainingGen === gen) return;
    S.drainingGen = gen;
    (async () => {
      try {
        while (S.active && S.gen === gen && S.queue.length) {
          const item = S.queue.shift();
          setStatus('正在识别音轨…', 'ok');
          const asr = await HY.send({ type: 'HY_ASR', audio: item.audio, engine: S.asrEngine, sourceLang: S.asrLang, session: S.asrSession });
          if (!S.active || S.gen !== gen) return;
          if (!asr || !asr.ok) {
            const msg = (asr && asr.error) || '语音识别失败';
            if (asr && FATAL_ASR.has(asr.code)) { failAndStop('语音识别失败：' + msg); return; }
            setStatus('本段识别失败：' + msg, 'error');
            continue;
          }
          const text = norm(asr.text);
          if (!text) {
            setStatus('未检测到语音，继续识别中…', 'ok');
            continue;
          }
          const trRes = await HY.send({ type: 'HY_TRANSLATE', texts: [text], scene: 'subtitle', to: S.targetLang, engine: S.engine });
          if (!S.active || S.gen !== gen) return;
          if (!trRes || !trRes.ok) {
            if (trRes && FATAL_TR.has(trRes.code)) {
              failAndStop('翻译失败：' + ((trRes && trRes.error) || '请检查 API 设置'));
              return;
            }
            showCue(text, '');
            setStatus('翻译失败，暂显示原文：' + ((trRes && trRes.error) || ''), 'error');
            continue;
          }
          const tr = norm(trRes.results && trRes.results[0]) || text;
          S.shown++;
          showCue(text, tr);
          setStatus('音轨识别 · 已生成 ' + S.shown + ' 段双语字幕', 'ok');
        }
      } finally {
        if (S.drainingGen === gen) S.drainingGen = 0;
      }
    })();
  }

  /* ---------- 上下文恢复与事件 ---------- */
  function attachGesture() {
    if (S.gestureAttached) return;
    S.gestureAttached = true;
    document.addEventListener('pointerdown', onGesture, true);
    document.addEventListener('keydown', onGesture, true);
  }

  function detachGesture() {
    if (!S.gestureAttached) return;
    S.gestureAttached = false;
    document.removeEventListener('pointerdown', onGesture, true);
    document.removeEventListener('keydown', onGesture, true);
  }

  function resumeAudio(showStatus) {
    if (!S.active || !S.ctx) return;
    try {
      const p = S.ctx.resume();
      if (p && p.then) {
        p.then(() => {
          if (S.active && S.ctx && S.ctx.state === 'running') {
            detachGesture();
            if (showStatus) setStatus(S.video && S.video.paused ? '音轨识别已就绪 · 播放视频后自动开始' : '正在识别音轨…', 'ok');
          }
        }).catch(() => {});
      }
    } catch (e) { /* ignore */ }
  }

  function onGesture() {
    resumeAudio(true);
  }

  function onVideoPause() {
    if (!S.active) return;
    flushChunk(true);
    setStatus('已暂停 · 继续播放后自动识别', 'wait');
  }

  function onVideoPlay() {
    if (!S.active) return;
    resumeAudio(true);
    setStatus(S.ctx && S.ctx.state === 'running' ? '正在识别音轨…' : '点击页面任意位置以允许音频分析', 'wait');
  }

  function onVideoSeeking() {
    if (!S.active) return;
    resetChunk();
  }

  function onVideoEnded() {
    if (!S.active) return;
    flushChunk(true);
    setStatus('视频已结束 · 可重新播放或停止识别', 'wait');
  }

  function onFullscreenChange() {
    if (S.active) placeBar();
  }

  function onYTNavigate() {
    if (!S.active) return;
    const cur = currentYTId();
    if (!cur) return;
    if (S.ytVideoId && cur !== S.ytVideoId) {
      shutdown();
      HY.toast('视频已切换，音轨识别已停止', 'info', 2600);
    } else if (!S.ytVideoId) {
      S.ytVideoId = cur;
    }
  }

  function failAndStop(message) {
    shutdown();
    HY.toast(message, 'err', 6000);
  }

  function shutdown() {
    S.active = false;
    S.gen++;
    resetChunk();
    S.queue = [];
    S.drainingGen = 0;
    if (S.processor) {
      try { S.processor.onaudioprocess = null; } catch (e) { /* ignore */ }
    }
    try { if (S.source) S.source.disconnect(); } catch (e) { /* ignore */ }
    try { if (S.processor) S.processor.disconnect(); } catch (e) { /* ignore */ }
    try { if (S.ctx && S.ctx.state !== 'closed') S.ctx.close(); } catch (e) { /* ignore */ }
    const v = S.video;
    if (v) {
      v.removeEventListener('pause', onVideoPause);
      v.removeEventListener('play', onVideoPlay);
      v.removeEventListener('seeking', onVideoSeeking);
      v.removeEventListener('ended', onVideoEnded);
      try { v.removeAttribute('data-hy-vasr'); } catch (e) { /* ignore */ }
    }
    detachGesture();
    document.removeEventListener('fullscreenchange', onFullscreenChange);
    window.removeEventListener('yt-navigate-finish', onYTNavigate);
    if (S.track) {
      cleanCues(S.track);
      try { S.track.mode = 'disabled'; } catch (e) { /* ignore */ }
    }
    if (S.bar) {
      try { S.bar.remove(); } catch (e) { /* ignore */ }
    }
    S.video = null; S.stream = null; S.ctx = null; S.source = null; S.processor = null;
    S.track = null; S.cue = null; S.bar = null; S.statusEl = null;
    S.shown = 0; S.dropped = 0; S.ytVideoId = '';
  }

  /* ---------- 启动 / 停止 ---------- */
  async function start(opts) {
    if (S.active) return { ok: true, active: true };
    if (S.starting) return { ok: false, error: '正在启动音轨识别，请稍候…' };
    S.starting = true;
    try {
      const video = findBestVideo();
      if (!video) throw new Error('当前页面未找到正在显示的视频，请先打开并播放视频。');
      if (typeof video.captureStream !== 'function') throw new Error('当前浏览器不支持从视频捕获音频，请使用新版 Chrome / Edge。');
      const settings = await HY.getSettings();
      const provider = String(settings.provider || 'deepseek');
      const asrEngine = normalizeAsrEngine(settings.asrEngine);
      const hasKey = !!(settings.apiKey && String(settings.apiKey).trim());
      if (asrEngine === 'api') {
        if (provider === 'workbuddy') {
          throw new Error('当前 API 接入为 WorkBuddy 本机桥接，API 语音识别不可用；请在设置 →「语音识别引擎」中改用内置 Whisper（本地），或切换到 DeepSeek 官方 API 后再使用视频音轨识别。');
        }
        if (!hasKey) throw new Error('尚未配置 API Key：API 语音识别需要 Key；请在插件设置中填写 DeepSeek API Key，或改用内置 Whisper（本地，无需 Key）。');
      }
      const subtitleEngine = normalizeSubtitleEngine(settings.subtitleEngine);
      if (subtitleEngine === 'ai' && requiresApiKey(provider) && !hasKey) {
        throw new Error('字幕翻译使用当前 AI 模型，尚未配置 API Key；请在设置中填写 Key，或改用 Google 字幕翻译引擎（官方 / 网页接口）。');
      }
      if (subtitleEngine === 'deepseek' && !hasKey) {
        throw new Error('已选择 DeepSeek API 字幕翻译，但上方「模型 API」尚未填写 API Key；请在设置顶部填写 DeepSeek Key（无需重复填写，字幕引擎直接复用），或改用其他字幕翻译引擎。');
      }
      if (subtitleEngine === 'google-official' && !String(settings.googleApiKey || '').trim()) {
        throw new Error('已选择 Google 官方字幕翻译，但尚未填写 Google Cloud Translation API Key；请在设置 →「视频字幕翻译引擎」中填写，或改用其他字幕翻译引擎。');
      }
      let stream;
      try {
        stream = video.captureStream();
      } catch (e) {
        throw new Error('无法采集视频音频：' + ((e && e.message) || e) + '。请刷新页面后重试；DRM / 加密视频可能不支持。');
      }
      const audioTracks = stream.getAudioTracks ? stream.getAudioTracks() : [];
      if (!audioTracks.length) throw new Error('未检测到可用的音频轨道：请先播放视频并确认未静音；DRM / 加密视频可能无法识别。');
      let ctx;
      try { ctx = new AudioContext({ sampleRate: 16000 }); } catch (e) { ctx = new AudioContext(); }
      if (!ctx) throw new Error('当前浏览器无法创建音频分析环境。');

      S.gen++;
      S.active = true;
      S.video = video;
      S.stream = stream;
      S.ctx = ctx;
      S.targetLang = (opts && opts.targetLang) || settings.targetLang || 'zh-CN';
      S.engine = subtitleEngine;
      S.asrEngine = asrEngine;
      S.asrLang = normalizeAsrLang(settings.asrLang);
      S.asrSession = 'live-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
      const cfgSeconds = HY.videoAsr && HY.videoAsr.config && Number(HY.videoAsr.config.chunkSeconds);
      const chunkSeconds = Math.min(60, Math.max(1, Number.isFinite(cfgSeconds) && cfgSeconds > 0 ? cfgSeconds : DEFAULT_CHUNK_SECONDS));
      S.chunkSamples = Math.round(ctx.sampleRate * chunkSeconds);
      S.queue = [];
      S.drainingGen = 0;
      S.shown = 0;
      S.dropped = 0;
      S.ytVideoId = currentYTId();
      resetChunk();
      S.track = ensureTrack(video);
      if (!S.track) throw new Error('当前页面无法添加字幕轨道。');
      try { video.setAttribute('data-hy-vasr', 'active'); } catch (e) { /* ignore */ }

      try {
        S.source = ctx.createMediaStreamSource(stream);
        S.processor = ctx.createScriptProcessor(4096, 2, 1);
        S.processor.onaudioprocess = onAudio;
        S.source.connect(S.processor);
        S.processor.connect(ctx.destination);
      } catch (e) {
        throw new Error('音频分析初始化失败：' + ((e && e.message) || e));
      }

      video.addEventListener('pause', onVideoPause);
      video.addEventListener('play', onVideoPlay);
      video.addEventListener('seeking', onVideoSeeking);
      video.addEventListener('ended', onVideoEnded);
      document.addEventListener('fullscreenchange', onFullscreenChange);
      window.addEventListener('yt-navigate-finish', onYTNavigate);
      ensureBar();

      // 不 await resume()：自动播放策略可能让 Promise 一直挂起，此时应在页面点击/播放时再恢复。
      resumeAudio(true);
      if (ctx.state !== 'running') {
        attachGesture();
        setStatus('点击页面或播放视频以开始识别音轨…', 'wait');
      } else {
        setStatus(video.paused ? '音轨识别已就绪 · 播放视频后自动开始' : '正在识别音轨…' + (asrEngine === 'builtin' ? '（内置 Whisper 本地）' : ''), 'ok');
      }
      return { ok: true, active: true, pending: video.paused || ctx.state !== 'running' };
    } catch (e) {
      shutdown();
      return { ok: false, error: (e && e.message) || String(e) };
    } finally {
      S.starting = false;
    }
  }

  function stopWithToast() {
    const was = S.active;
    shutdown();
    if (was) HY.toast('音轨识别已停止', 'ok', 1800);
    return { ok: true, active: false };
  }

  async function toggle(opts) {
    if (S.active) return stopWithToast();
    return start(opts || {});
  }

  window.HY.videoAsr = {
    start: start,
    toggle: toggle,
    stop: stopWithToast,
    isActive: () => !!S.active,
    config: { chunkSeconds: DEFAULT_CHUNK_SECONDS }
  };

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || msg.type !== 'HY_CMD' || msg.cmd !== 'toggle-video-asr') return;
    toggle({ targetLang: msg.targetLang }).then((res) => sendResponse(res)).catch((e) => {
      sendResponse({ ok: false, error: (e && e.message) || String(e) });
    });
    return true;
  });
})();
