// 生成扩展图标：纯 Node（zlib）实现，无第三方依赖
const fs = require('fs');
const zlib = require('zlib');

function crc32(buf) {
  let c, crc = 0xFFFFFFFF;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xFF;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}
function encodePNG(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

// 归一化坐标下的形状判断（返回 [r,g,b,a]，a 为 0..1 叠加层）
function inRound(x, y, x0, y0, x1, y1, r) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}
function inTri(px, py, ax, ay, bx, by, cx, cy) {
  const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
  const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
  const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
  const neg = d1 < 0 || d2 < 0 || d3 < 0, pos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(neg && pos);
}
function baseColor(u, v) {
  // 渐变 #1d4ed8 -> #2563eb -> #0ea5e9
  const c0 = [29, 78, 216], c1 = [37, 99, 235], c2 = [14, 165, 233];
  let a, b, k;
  if (v < 0.5) { a = c0; b = c1; k = v / 0.5; } else { a = c1; b = c2; k = (v - 0.5) / 0.5; }
  return [0, 1, 2].map(i => a[i] + (b[i] - a[i]) * k);
}
function scene(u, v) {
  // 背景圆角方块
  if (!inRound(u, v, 0.004, 0.004, 0.996, 0.996, 0.225)) return [0, 0, 0, 0];
  let col = baseColor(u, v);
  // 左上高光
  const hl = Math.max(0, 1 - Math.hypot(u - 0.15, v - 0.08) / 0.75);
  col = col.map(c => Math.min(255, c + hl * 26));
  // 蓝色文字线（位于白色气泡内部，必须先于气泡底色判断）
  const lines = [[0.322, 1.0], [0.414, 0.82], [0.506, 0.58]];
  for (const [ly, wf] of lines) {
    const x0 = 0.285, x1 = 0.285 + 0.432 * wf;
    if (inRound(u, v, x0, ly, x1, ly + 0.046, 0.023)) return [37, 99, 235, 1];
  }
  // 白色气泡 + 尾巴
  if (inRound(u, v, 0.185, 0.205, 0.815, 0.672, 0.094)) return [255, 255, 255, 1];
  if (inTri(u, v, 0.295, 0.645, 0.278, 0.822, 0.447, 0.652)) return [255, 255, 255, 1];
  // 右上角小气泡点缀
  if (Math.hypot(u - 0.736, v - 0.128) < 0.045) return [255, 255, 255, 0.94];
  if (Math.hypot(u - 0.806, v - 0.204) < 0.022) return [255, 255, 255, 0.82];
  return [col[0], col[1], col[2], 1];
}
function render(size) {
  const buf = Buffer.alloc(size * size * 4);
  const SS = 4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const u = (x + (sx + 0.5) / SS) / size;
          const v = (y + (sy + 0.5) / SS) / size;
          const c = scene(u, v);
          r += c[0] * c[3]; g += c[1] * c[3]; b += c[2] * c[3]; a += c[3];
        }
      }
      const n = SS * SS;
      const alpha = a / n;
      const i = (y * size + x) * 4;
      if (alpha > 0.001) {
        buf[i] = Math.round(r / a); buf[i + 1] = Math.round(g / a); buf[i + 2] = Math.round(b / a);
        buf[i + 3] = Math.round(alpha * 255);
      }
    }
  }
  return encodePNG(size, size, buf);
}
for (const sz of [16, 32, 48, 128]) {
  fs.writeFileSync(`icons/icon${sz}.png`, render(sz));
  console.log('icon' + sz + '.png', fs.statSync(`icons/icon${sz}.png`).size, 'bytes');
}
