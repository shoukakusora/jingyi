/* 鲸译 · YouTube 双语字幕：抓取字幕轨道 → 批量翻译 → 下载 SRT/VTT / 视频实时双语覆盖 */
(function () {
  if (window.__HY_YT__) return;
  window.__HY_YT__ = true;

  const HY = window.HY;
  if (!HY) return;

  const CSS = `
  .hy-yt-panel{position:fixed;right:20px;top:84px;z-index:2147483644;width:348px;max-width:calc(100vw - 24px);background:#fff;color:#0f172a;border-radius:14px;box-shadow:0 14px 44px rgba(15,23,42,.28),0 0 0 1px rgba(15,23,42,.06);font:13px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;overflow:hidden}
  .hy-yt-head{display:flex;align-items:center;justify-content:space-between;padding:12px 12px 10px 16px;background:linear-gradient(135deg,#1d4ed8,#0ea5e9);color:#fff}
  .hy-yt-head-l{min-width:0}
  .hy-yt-title{font-weight:700;font-size:14px;letter-spacing:.3px}
  .hy-yt-sub{font-size:11px;opacity:.85;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:260px;margin-top:2px}
  .hy-yt-close{width:26px;height:26px;border:0;border-radius:7px;background:rgba(255,255,255,.16);color:#fff;font-size:12px;cursor:pointer;flex:none}
  .hy-yt-close:hover{background:rgba(255,255,255,.3)}
  .hy-yt-body{padding:12px 14px 14px;display:flex;flex-direction:column;gap:9px}
  .hy-yt-row{display:flex;align-items:center;gap:8px}
  .hy-yt-row label{width:64px;flex:none;color:#475569;font-size:12px}
  .hy-yt-select{flex:1;min-width:0;height:32px;border:1px solid #dbe2ea;border-radius:8px;background:#fff;color:#0f172a;font:12px/1 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;padding:0 8px;outline:none}
  .hy-yt-select:focus{border-color:#3b82f6;box-shadow:0 0 0 2px rgba(59,130,246,.18)}
  .hy-yt-btns{display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px}
  .hy-yt-btn{height:34px;border:1px solid #dbe2ea;border-radius:8px;background:#f8fafc;color:#0f172a;font:600 12px/1 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;cursor:pointer;white-space:nowrap}
  .hy-yt-btn:hover:not(:disabled){background:#eff6ff;border-color:#93c5fd;color:#1d4ed8}
  .hy-yt-btn:disabled{opacity:.5;cursor:not-allowed}
  .hy-yt-btn.primary{background:#2563eb;border-color:#2563eb;color:#fff}
  .hy-yt-btn.primary:hover:not(:disabled){background:#1d4ed8;color:#fff}
  .hy-yt-toggle{display:flex;align-items:center;gap:8px;padding:7px 10px;border-radius:8px;background:#f1f5f9;cursor:pointer;user-select:none;font-size:12px;color:#334155}
  .hy-yt-toggle input{accent-color:#2563eb;width:15px;height:15px;margin:0;cursor:pointer}
  .hy-yt-progress{height:5px;border-radius:3px;background:#e2e8f0;overflow:hidden}
  .hy-yt-bar{height:100%;width:0%;background:linear-gradient(90deg,#2563eb,#0ea5e9);transition:width .25s ease}
  .hy-yt-status{font-size:11.5px;color:#475569;min-height:16px;word-break:break-word}
  .hy-yt-hint{font-size:11px;color:#94a3b8;line-height:1.5}
  .hy-yt-overlay{position:absolute;left:5%;right:5%;bottom:10%;z-index:60;pointer-events:none;display:flex;flex-direction:column;align-items:center;gap:5px;text-align:center;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
  .hy-yt-line{display:none;max-width:96%;padding:2px 10px;border-radius:6px;background:rgba(0,0,0,.62);line-height:1.36;white-space:pre-wrap;word-break:break-word}
  .hy-yt-line.show{display:block}
  .hy-yt-orig{color:#e2e8f0;font-size:18px;font-weight:500}
  .hy-yt-tr{color:#fff;font-size:24px;font-weight:700}
  `;
  HY.addCSS(CSS);

  const S = {
    panel: null, ui: null, info: null, videoId: '',
    cues: null, key: '', partial: false, track: null, target: '',
    overlayOn: false, overlayEl: null, overlayOrig: null, overlayTr: null,
    video: null, onTime: null, busy: false, lastKey: ''
  };

  function currentVideoId() {
    try { return new URL(location.href).searchParams.get('v') || ''; } catch (e) { return ''; }
  }

  /* ---------- 面板 ---------- */
  function setStatus(text, done, total) {
    if (!S.ui) return;
    S.ui.status.textContent = text;
    S.ui.bar.style.width = total > 0 ? Math.round(Math.min(1, done / total) * 100) + '%' : '0%';
  }
  function setBusyUI(busy) {
    if (!S.ui) return;
    [S.ui.btnSrt, S.ui.btnVtt, S.ui.btnTr].forEach((b) => { b.disabled = !!busy; });
  }
  function currentTrack() {
    if (!S.info || !S.ui) return null;
    const idx = Number(S.ui.trackSel.value);
    return S.info.tracks[idx] || null;
  }

  function buildPanel(settings) {
    const targetSel = HY.h('select', { class: 'hy-yt-select' });
    HY.LANGS.forEach((l) => targetSel.append(HY.h('option', { value: l[0], text: l[1] })));
    targetSel.value = settings.targetLang || 'zh-CN';

    const trackSel = HY.h('select', { class: 'hy-yt-select' });
    trackSel.append(HY.h('option', { value: '', text: '读取字幕轨道中…' }));

    const overlayChk = HY.h('input', { type: 'checkbox' });
    const btnSrt = HY.h('button', { class: 'hy-yt-btn primary', text: '双语 SRT' });
    const btnVtt = HY.h('button', { class: 'hy-yt-btn', text: '双语 VTT' });
    const btnTr = HY.h('button', { class: 'hy-yt-btn', text: '仅译文 SRT' });
    const bar = HY.h('div', { class: 'hy-yt-bar' });
    const status = HY.h('div', { class: 'hy-yt-status', text: '准备就绪' });
    const sub = HY.h('div', { class: 'hy-yt-sub', text: '' });

    const closeBtn = HY.h('button', { class: 'hy-yt-close', text: '✕', title: '关闭面板' });
    const panel = HY.h('div', { class: 'hy-yt-panel', 'data-hy': 'yt-panel' },
      HY.h('div', { class: 'hy-yt-head' },
        HY.h('div', { class: 'hy-yt-head-l' },
          HY.h('div', { class: 'hy-yt-title', text: 'YouTube 双语字幕' }), sub),
        closeBtn),
      HY.h('div', { class: 'hy-yt-body' },
        HY.h('div', { class: 'hy-yt-row' }, HY.h('label', { text: '字幕轨道' }), trackSel),
        HY.h('div', { class: 'hy-yt-row' }, HY.h('label', { text: '翻译为' }), targetSel),
        HY.h('div', { class: 'hy-yt-btns' }, btnSrt, btnVtt, btnTr),
        HY.h('label', { class: 'hy-yt-toggle' }, overlayChk, HY.h('span', { text: '实时双语字幕（覆盖在视频画面上）' })),
        HY.h('div', { class: 'hy-yt-progress' }, bar),
        status,
        HY.h('div', { class: 'hy-yt-hint', text: '模型：DeepSeek V4.1 Flash（deepseek-flash）· 首次翻译需按字幕条数逐段处理，长视频请耐心等待；同一视频与语言组合在本次会话内会复用结果。' })
      ));

    S.panel = panel;
    S.ui = { trackSel, targetSel, overlayChk, btnSrt, btnVtt, btnTr, bar, status, sub };

    closeBtn.addEventListener('click', closePanel);
    btnSrt.addEventListener('click', () => downloadSubs('srt-bi'));
    btnVtt.addEventListener('click', () => downloadSubs('vtt-bi'));
    btnTr.addEventListener('click', () => downloadSubs('srt-tr'));
    overlayChk.addEventListener('change', () => { toggleOverlay(overlayChk.checked); });
    trackSel.addEventListener('change', onSelectChange);
    targetSel.addEventListener('change', onSelectChange);
  }

  function onSelectChange() {
    S.cues = null; S.key = ''; S.lastKey = ''; S.partial = false; S.track = null;
    if (S.overlayOn) toggleOverlay(true);
    else setStatus('已切换选项，点击按钮开始翻译', 0, 1);
  }

  function closePanel() {
    if (S.panel) S.panel.remove();
    stopOverlay();
  }

  function stopOverlay() {
    S.overlayOn = false;
    if (S.ui && S.ui.overlayChk) S.ui.overlayChk.checked = false;
    if (S.overlayEl) { S.overlayEl.remove(); }
    S.lastKey = '';
  }

  async function openPanel() {
    if (!currentVideoId()) {
      HY.toast('请在 YouTube 视频播放页（watch 页面）使用双语字幕功能', 'warn', 2600);
      return;
    }
    if (!S.panel) buildPanel(await HY.getSettings());
    document.documentElement.appendChild(S.panel);
    await refreshTracks();
  }

  async function refreshTracks() {
    const vid = currentVideoId();
    const changed = vid !== S.videoId;
    S.videoId = vid;
    if (changed) {
      S.cues = null; S.key = ''; S.lastKey = ''; S.partial = false; S.track = null; S.info = null;
      if (S.overlayOn) stopOverlay();
    }
    if (!S.ui) return;
    S.ui.trackSel.innerHTML = '';
    S.ui.trackSel.append(HY.h('option', { value: '', text: '读取字幕轨道中…' }));
    setBusyUI(true);
    setStatus('读取字幕轨道…', 0, 1);
    try {
      const r = await HY.send({ type: 'HY_YT_TRACKS' });
      if (!r || !r.ok) throw new Error((r && r.error) || '读取失败');
      if (r.error) throw new Error(r.error);
      S.info = { title: r.title || '', videoId: r.videoId || vid, tracks: r.tracks || [] };
      S.ui.sub.textContent = r.title || '';
      S.ui.trackSel.innerHTML = '';
      if (!S.info.tracks.length) {
        S.ui.trackSel.append(HY.h('option', { value: '', text: '无可用字幕' }));
        setStatus('该视频没有可用字幕轨道；可在插件弹窗点击「视频音轨识别」，实时生成双语字幕。', 0, 1);
        return;
      }
      S.info.tracks.forEach((t, i) => {
        const tag = t.kind === 'asr' ? ' · 自动生成' : '';
        S.ui.trackSel.append(HY.h('option', { value: String(i), text: `${t.name || t.lang}（${t.lang}${tag}）` }));
      });
      let idx = S.info.tracks.findIndex((t) => /^en/i.test(t.lang) && t.kind !== 'asr');
      if (idx < 0) idx = S.info.tracks.findIndex((t) => t.kind !== 'asr');
      if (idx < 0) idx = 0;
      S.ui.trackSel.value = String(idx);
      setStatus('共 ' + S.info.tracks.length + ' 条字幕轨道，点击上方按钮开始', 0, 1);
    } catch (e) {
      S.ui.trackSel.innerHTML = '';
      S.ui.trackSel.append(HY.h('option', { value: '', text: '读取失败' }));
      setStatus('读取失败：' + ((e && e.message) || e), 0, 1);
    } finally {
      setBusyUI(false);
    }
  }

  /* ---------- 字幕格式化 ---------- */
  function pad(n, l) { return String(n).padStart(l || 2, '0'); }
  function tsSrt(ms) {
    ms = Math.max(0, Math.round(ms));
    const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), s = Math.floor((ms % 60000) / 1000), x = ms % 1000;
    return pad(h) + ':' + pad(m) + ':' + pad(s) + ',' + pad(x, 3);
  }
  function tsVtt(ms) { return tsSrt(ms).replace(',', '.'); }

  function buildSubs(cues, kind) {
    const vtt = kind === 'vtt-bi';
    const lines = [];
    if (vtt) lines.push('WEBVTT', '');
    cues.forEach((c, i) => {
      lines.push(String(i + 1));
      const a = vtt ? tsVtt(c.start) : tsSrt(c.start);
      const b = vtt ? tsVtt(c.start + c.dur) : tsSrt(c.start + c.dur);
      lines.push(a + ' --> ' + b);
      if (kind === 'srt-tr') lines.push(c.tr || c.text);
      else { lines.push(c.text); lines.push(c.tr || c.text); }
      lines.push('');
    });
    return lines.join('\n');
  }

  function sanitizeName(s) {
    return String(s || '').replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 70) || 'youtube';
  }

  /* ---------- 翻译管线 ---------- */
  async function ensureCues(track, target, onProgress) {
    const k = [S.videoId, track.lang, track.kind, track.baseUrl.length, target].join('|');
    if (S.cues && S.key === k && !S.partial) return S.cues;

    if (onProgress) onProgress(0, 1, '下载字幕…');
    const r = await HY.send({ type: 'HY_YT_FETCH', baseUrl: track.baseUrl });
    if (!r || !r.ok) throw new Error((r && r.error) || '字幕下载失败');
    const raw = (r.cues || []).slice(0, 8000);
    if (!raw.length) throw new Error('字幕轨道为空');

    const total = raw.length;
    const cues = raw.map((c) => ({ start: c.start, dur: c.dur, text: c.text, tr: c.text }));
    S.cues = cues; S.key = k; S.partial = true; S.track = track; S.target = target; S.lastKey = '';
    if (S.overlayOn) updateOverlay();

    const B = 20;
    const batches = [];
    for (let i = 0; i < total; i += B) batches.push([i, Math.min(total, i + B)]);
    let done = 0, next = 0;
    const worker = async () => {
      while (next < batches.length) {
        const [a, b] = batches[next++];
        const texts = raw.slice(a, b).map((c) => c.text);
        const tr = await HY.translate(texts, { scene: 'subtitle', to: target });
        for (let j = a; j < b; j++) cues[j].tr = (tr && tr[j - a]) ? tr[j - a] : cues[j].text;
        done += (b - a);
        if (onProgress) onProgress(done, total, '翻译字幕 ' + done + ' / ' + total);
        if (S.overlayOn && S.cues === cues) updateOverlay();
      }
    };
    try {
      await Promise.all([worker(), worker()]);
    } catch (e) {
      if (S.cues === cues) {
        if (cues.some((c) => c.tr !== c.text)) S.partial = true;
        else { S.cues = null; S.key = ''; }
      }
      throw e;
    }
    if (S.cues === cues) S.partial = false;
    return cues;
  }

  /** 执行依赖字幕的任务；返回 false 表示当前正忙 */
  async function withCues(task) {
    const track = currentTrack();
    const target = S.ui ? S.ui.targetSel.value : 'zh-CN';
    if (!track) {
      setStatus('没有可用字幕轨道', 0, 1);
      HY.toast('没有可用字幕轨道', 'warn', 2000);
      return false;
    }
    if (S.busy) {
      HY.toast('正在处理中，请稍候…', 'info', 1600);
      return false;
    }
    S.busy = true;
    setBusyUI(true);
    try {
      const cues = await ensureCues(track, target, (d, t, m) => {
        setStatus(m, d, t);
        if (S.overlayOn) updateOverlay();
      });
      setStatus('翻译完成：共 ' + cues.length + ' 条字幕', cues.length, cues.length);
      await task(cues, target);
      return true;
    } catch (e) {
      setStatus('失败：' + ((e && e.message) || e), 0, 1);
      HY.toast('字幕处理失败：' + ((e && e.message) || e), 'err', 4800);
      throw e;
    } finally {
      S.busy = false;
      setBusyUI(false);
    }
  }

  async function downloadSubs(kind) {
    try {
      await withCues(async (cues, target) => {
        const info = S.info || {};
        const track = S.track || currentTrack() || {};
        const base = sanitizeName(info.title || ('youtube_' + (info.videoId || S.videoId || 'video')));
        const lang = track.lang || 'src';
        const isVtt = kind === 'vtt-bi';
        const label = kind === 'srt-tr' ? 'translated' : 'bilingual';
        const ext = isVtt ? 'vtt' : 'srt';
        const name = `${base}.${lang}-${target}.${label}.${ext}`;
        const text = (isVtt ? '' : '\uFEFF') + buildSubs(cues, kind);
        await HY.download(name, text, isVtt ? 'text/vtt' : 'application/x-subrip');
        setStatus('已开始下载：' + name, cues.length, cues.length);
        HY.toast('已开始下载：' + name, 'ok', 2800);
      });
    } catch (e) { /* 状态已显示，提示已弹出 */ }
  }

  /* ---------- 实时双语字幕覆盖层 ---------- */
  function attachVideoListener() {
    const v = document.querySelector('#movie_player video.html5-main-video') || document.querySelector('video');
    if (!v) { S.video = null; return; }
    if (S.video === v) return;
    if (S.video && S.onTime) {
      try { S.video.removeEventListener('timeupdate', S.onTime); S.video.removeEventListener('seeked', S.onTime); } catch (e) { /* ignore */ }
    }
    S.video = v;
    S.onTime = () => updateOverlay();
    v.addEventListener('timeupdate', S.onTime);
    v.addEventListener('seeked', S.onTime);
  }

  function ensureOverlayEl() {
    const player = document.querySelector('#movie_player') || document.querySelector('.html5-video-player');
    if (!player) return null;
    if (!S.overlayEl) {
      S.overlayOrig = HY.h('div', { class: 'hy-yt-line hy-yt-orig', 'data-hy': 'ui' });
      S.overlayTr = HY.h('div', { class: 'hy-yt-line hy-yt-tr', 'data-hy': 'ui' });
      S.overlayEl = HY.h('div', { class: 'hy-yt-overlay', 'data-hy': 'ui' }, S.overlayOrig, S.overlayTr);
    }
    if (S.overlayEl.parentElement !== player) {
      try { if (getComputedStyle(player).position === 'static') player.style.position = 'relative'; } catch (e) { /* ignore */ }
      player.appendChild(S.overlayEl);
    }
    return S.overlayEl;
  }

  function findCueIndex(cues, t) {
    let lo = 0, hi = cues.length - 1, ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (cues[mid].start <= t + 60) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    if (ans < 0) return -1;
    for (let i = ans; i >= 0 && i >= ans - 3; i--) {
      const c = cues[i];
      if (t <= c.start + Math.max(c.dur, 300) + 500) return i;
    }
    return -1;
  }

  function setLine(el, txt) {
    if (!el) return;
    if (txt) {
      if (el.textContent !== txt) el.textContent = txt;
      el.classList.add('show');
    } else {
      el.classList.remove('show');
    }
  }

  function updateOverlay() {
    if (!S.overlayOn) return;
    const ov = ensureOverlayEl();
    if (!ov) return;
    attachVideoListener();
    const v = S.video;
    if (!v) { setLine(S.overlayOrig, ''); setLine(S.overlayTr, ''); return; }
    if (!S.cues) {
      setLine(S.overlayOrig, '');
      setLine(S.overlayTr, '正在准备双语字幕…');
      return;
    }
    const t = v.currentTime * 1000;
    const idx = findCueIndex(S.cues, t);
    if (idx < 0) {
      if (S.lastKey !== 'none') { S.lastKey = 'none'; setLine(S.overlayOrig, ''); setLine(S.overlayTr, ''); }
      return;
    }
    const c = S.cues[idx];
    const key = idx + '|' + (c.tr || '');
    if (key === S.lastKey) return;
    S.lastKey = key;
    setLine(S.overlayOrig, c.text);
    setLine(S.overlayTr, c.tr || c.text);
  }

  async function toggleOverlay(on) {
    if (!on) { stopOverlay(); return; }
    S.overlayOn = true;
    S.lastKey = '';
    if (S.ui && S.ui.overlayChk) S.ui.overlayChk.checked = true;
    ensureOverlayEl();
    attachVideoListener();
    updateOverlay();
    try {
      const ok = await withCues(async () => { S.lastKey = ''; updateOverlay(); });
      if (!ok) stopOverlay();
    } catch (e) {
      stopOverlay();
      if (S.ui) setStatus('实时字幕失败：' + ((e && e.message) || e), 0, 1);
    }
  }

  /* ---------- 路由变化（YouTube 为 SPA） ---------- */
  function onNavigate() {
    const vid = currentVideoId();
    if (vid === S.videoId) return;
    if (S.overlayOn) stopOverlay();
    S.cues = null; S.key = ''; S.lastKey = ''; S.partial = false; S.track = null;
    S.videoId = vid;
    if (S.panel && S.panel.isConnected) refreshTracks();
  }
  try {
    window.addEventListener('yt-navigate-finish', onNavigate);
    window.addEventListener('yt-page-data-updated', onNavigate);
    setInterval(onNavigate, 1200);
  } catch (e) { /* ignore */ }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || msg.type !== 'HY_CMD' || msg.cmd !== 'open-yt-panel') return;
    openPanel().then(() => sendResponse({ ok: true })).catch((e) => sendResponse({ ok: false, error: (e && e.message) || String(e) }));
    return true;
  });
})();
