/* 鲸译 · 内置 Whisper ASR 离屏引擎（Chrome/Edge offscreen document）
 * 完全本地运行：只加载扩展内置的 transformers.js 运行时与 Whisper Base 量化模型，
 * 不请求 Hugging Face / CDN / 模型 API；音频不离开本机。
 */
import { pipeline, env, Tensor } from '../../vendor/asr/transformers.min.js';

const MODEL_ID = 'whisper-base';
const MODEL_LABEL = 'Whisper Base（多语言 q8）';
const DEVICE = 'wasm';
const VENDOR_BASE = chrome.runtime.getURL('vendor/asr/');
const normalizeLang = self.HY_NORMALIZE_ASR_LANG || ((v) => String(v || 'auto'));

// 强制离线：模型与 WASM 全部来自扩展自身资源。Chrome 扩展页面不能写 Cache API（chrome-extension:// 不受支持），
// 因此关闭浏览器 Cache 层，避免反复的缓存警告。
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = VENDOR_BASE + 'models/';
env.useBrowserCache = false;
env.backends.onnx.wasm.wasmPaths = VENDOR_BASE;
env.backends.onnx.wasm.numThreads = 1;
env.backends.onnx.wasm.proxy = false;

const S = {
  pipe: null,
  pipePromise: null,
  loadMs: 0,
  lastProgress: null,
  queue: Promise.resolve(),
  sessionLang: new Map()
};

function enqueue(fn) {
  const run = S.queue.then(fn, fn);
  S.queue = run.then(() => undefined, () => undefined);
  return run;
}

function loadProgress(p) {
  if (!p) return;
  // 只保留粗粒度状态，避免离线页保留大对象
  if (p.status === 'progress') S.lastProgress = { file: p.file || '', percent: typeof p.progress === 'number' ? Math.round(p.progress) : 0 };
  else if (p.status === 'ready' || p.status === 'done') S.lastProgress = { file: '', percent: 100 };
}

function ensurePipe() {
  if (S.pipe) return Promise.resolve(S.pipe);
  if (!S.pipePromise) {
    const t0 = performance.now();
    S.pipePromise = pipeline('automatic-speech-recognition', MODEL_ID, {
      dtype: 'q8',
      device: DEVICE,
      progress_callback: loadProgress
    }).then((pipe) => {
      S.pipe = pipe;
      S.loadMs = Math.round(performance.now() - t0);
      return pipe;
    }).catch((err) => {
      S.pipePromise = null;
      const e = new Error('内置 Whisper 模型加载失败：' + ((err && err.message) || err));
      e.code = 'BUILTIN_ASR_ERROR';
      throw e;
    });
  }
  return S.pipePromise;
}

/**
 * 自动检测语言：用 Whisper 编码器 + 解码器首步 logits 中的语言 token 取最大值（与官方 detect_language 等价）。
 * 只用于内置 ASR；每个处理会话只在首个片段执行一次，后续片段沿用。
 */
async function detectLanguage(pipe, samples) {
  const processed = await pipe.processor(samples);
  const inputFeatures = processed && processed.input_features;
  if (!inputFeatures) throw new Error('语言检测缺少 input_features');
  const gc = pipe.model.generation_config || {};
  const langToId = gc.lang_to_id || {};
  const startId = gc.decoder_start_token_id;
  if (startId == null || !Object.keys(langToId).length) throw new Error('模型缺少语言检测配置');
  const start = new Tensor('int64', BigInt64Array.from([BigInt(startId)]), [1, 1]);
  const out = await pipe.model.forward({ input_features: inputFeatures, decoder_input_ids: start });
  const logits = out && out.logits;
  if (!logits || !logits.data || !logits.data.length) throw new Error('语言检测未返回 logits');
  const vocab = logits.dims[logits.dims.length - 1];
  const last = logits.data.subarray(logits.data.length - vocab);
  let bestTok = '';
  let bestVal = -Infinity;
  for (const tok of Object.keys(langToId)) {
    const id = langToId[tok];
    const v = last[id];
    if (v > bestVal) { bestVal = v; bestTok = tok; }
  }
  const code = String(bestTok).replace(/^<\|/, '').replace(/\|>$/, '');
  if (!/^[a-z]{2}$/.test(code)) throw new Error('无法解析检测到的语言：' + bestTok);
  return code;
}

function rememberLang(session, lang) {
  if (!session) return;
  if (S.sessionLang.size >= 32) {
    const first = S.sessionLang.keys().next().value;
    if (first !== undefined) S.sessionLang.delete(first);
  }
  S.sessionLang.set(session, lang);
}

async function transcribe(msg) {
  const wav = self.HY_ASR_WAV;
  if (!wav) throw Object.assign(new Error('音频解码模块未加载'), { code: 'BUILTIN_ASR_ERROR' });
  let audio;
  try {
    audio = wav.decodeBase64(msg.audio);
  } catch (err) {
    throw Object.assign(new Error('内置语音识别音频格式不受支持：' + ((err && err.message) || err)), { code: 'BAD_INPUT' });
  }
  const pipe = await ensurePipe();
  const wanted = normalizeLang(msg.sourceLang != null ? msg.sourceLang : 'auto');
  const session = msg.session ? String(msg.session).slice(0, 120) : '';
  let language = wanted;
  let detected = false;
  if (wanted === 'auto') {
    if (session && S.sessionLang.has(session)) {
      language = S.sessionLang.get(session);
    } else {
      try {
        language = await detectLanguage(pipe, audio.samples);
      } catch (err) {
        const e = new Error('内置 Whisper 语言检测失败：' + ((err && err.message) || err));
        e.code = 'BUILTIN_ASR_ERROR';
        throw e;
      }
      detected = true;
      rememberLang(session, language);
    }
  }
  const t0 = performance.now();
  let out;
  try {
    out = await pipe(audio.samples, { language, task: 'transcribe', return_timestamps: false });
  } catch (err) {
    const e = new Error('内置 Whisper 识别失败：' + ((err && err.message) || err));
    e.code = 'BUILTIN_ASR_ERROR';
    throw e;
  }
  const ms = Math.round(performance.now() - t0);
  const raw = out && out.text != null ? out.text : (Array.isArray(out) && out[0] && out[0].text);
  return {
    ok: true,
    engine: 'builtin',
    model: MODEL_ID,
    modelLabel: MODEL_LABEL,
    device: DEVICE,
    text: String(raw == null ? '' : raw).replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim(),
    language,
    detected,
    ms,
    loadMs: S.loadMs,
    audioSeconds: Math.round(audio.durationSec * 100) / 100
  };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string') return;
  if (msg.type === 'HY_OFFSCREEN_PING') {
    sendResponse({ ok: true, ready: true, model: MODEL_ID, loaded: !!S.pipe, loadMs: S.loadMs, progress: S.lastProgress });
    return;
  }
  if (msg.type !== 'HY_OFFSCREEN_ASR') return;
  enqueue(() => transcribe(msg))
    .then((res) => sendResponse(res))
    .catch((err) => sendResponse({ ok: false, code: (err && err.code) || 'BUILTIN_ASR_ERROR', error: (err && err.message) || String(err) }));
  return true;
});
