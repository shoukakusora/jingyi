/* 鲸译 · 内置 ASR 音频解码：16-bit PCM WAV（base64 / bytes）→ 16 kHz 单声道 Float32Array
 * 供内置 Whisper 离屏引擎使用；纯逻辑、无 Chrome 依赖，可在 Node 中单测。
 */
(function (root) {
  'use strict';

  const TARGET_RATE = 16000;

  function ascii(bytes, off, len) {
    let s = '';
    for (let i = 0; i < len; i++) s += String.fromCharCode(bytes[off + i]);
    return s;
  }

  function resampleLinear(samples, fromRate, toRate) {
    if (!fromRate || fromRate === toRate) return samples;
    const n = samples.length;
    if (!n) return samples;
    const outLen = Math.max(1, Math.round(n * toRate / fromRate));
    const out = new Float32Array(outLen);
    const ratio = fromRate / toRate;
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const i0 = Math.min(n - 1, Math.floor(pos));
      const i1 = Math.min(n - 1, i0 + 1);
      const frac = pos - i0;
      out[i] = samples[i0] + (samples[i1] - samples[i0]) * frac;
    }
    return out;
  }

  /**
   * 解码 16-bit PCM WAV（单声道或双声道）；自动降混并重采样到 16 kHz。
   * 返回 { samples, sampleRate: 16000, channels, sourceSampleRate, durationSec }。
   */
  function decodeBytes(input) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    if (bytes.byteLength < 44) throw new Error('WAV 数据过短');
    if (ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WAVE') throw new Error('不是有效的 RIFF/WAVE 文件');
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let format = null;
    let dataOff = -1;
    let dataLen = 0;
    let off = 12;
    while (off + 8 <= bytes.byteLength) {
      const id = ascii(bytes, off, 4);
      const size = dv.getUint32(off + 4, true);
      const body = off + 8;
      if (id === 'fmt ') {
        if (size < 16 || body + 16 > bytes.byteLength) throw new Error('WAV fmt 块不完整');
        format = {
          audioFormat: dv.getUint16(body, true),
          channels: dv.getUint16(body + 2, true),
          sampleRate: dv.getUint32(body + 4, true),
          bitsPerSample: dv.getUint16(body + 14, true)
        };
      } else if (id === 'data') {
        dataOff = body;
        dataLen = Math.min(size, bytes.byteLength - body);
        break;
      }
      off = body + size + (size % 2);
    }
    if (!format) throw new Error('WAV 缺少 fmt 块');
    if (dataOff < 0) throw new Error('WAV 缺少 data 块');
    if (format.audioFormat !== 1) throw new Error('仅支持未压缩 PCM WAV');
    if (format.bitsPerSample !== 16) throw new Error('仅支持 16-bit PCM WAV');
    if (format.channels !== 1 && format.channels !== 2) throw new Error('仅支持单声道或双声道 WAV');
    if (!format.sampleRate || format.sampleRate < 4000 || format.sampleRate > 192000) throw new Error('WAV 采样率无效');
    const frameBytes = 2 * format.channels;
    const frames = Math.floor(dataLen / frameBytes);
    if (!frames) throw new Error('WAV 音频数据为空');
    const mono = new Float32Array(frames);
    for (let i = 0, p = dataOff; i < frames; i++, p += frameBytes) {
      let v = dv.getInt16(p, true) / 32768;
      if (format.channels === 2) v = (v + dv.getInt16(p + 2, true) / 32768) * 0.5;
      mono[i] = v;
    }
    const samples = resampleLinear(mono, format.sampleRate, TARGET_RATE);
    return {
      samples,
      sampleRate: TARGET_RATE,
      channels: format.channels,
      sourceSampleRate: format.sampleRate,
      durationSec: frames / format.sampleRate
    };
  }

  function decodeBase64(b64) {
    const s = String(b64 || '');
    if (!s) throw new Error('音频 base64 为空');
    let bin;
    try { bin = atob(s); } catch (e) { throw new Error('音频 base64 编码无效'); }
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return decodeBytes(bytes);
  }

  root.HY_ASR_WAV = { decodeBytes, decodeBase64, resampleLinear };
})(typeof self !== 'undefined' ? self : this);
