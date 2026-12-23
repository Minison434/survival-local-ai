// Draws the app icon (a manager node linked to two workers) with no dependencies.
// Output: assets/icon.png (256) and assets/icon.ico (256, 48, 32, 16).
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const SS = 3; // supersampling per axis

// A compass: a ring, an orange needle pointing up and a pale one pointing down, on dark green.
function distSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function inTriangle(px, py, [ax, ay], [bx, by], [cx, cy]) {
  const d = (x1, y1, x2, y2, x3, y3) => (x1 - x3) * (y2 - y3) - (x2 - x3) * (y1 - y3);
  const d1 = d(px, py, ax, ay, bx, by);
  const d2 = d(px, py, bx, by, cx, cy);
  const d3 = d(px, py, cx, cy, ax, ay);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
}

/** Colour of one sample point in 0..1 space, or null when outside the icon. */
function sample(x, y) {
  const R = 0.22;
  const qx = Math.abs(x - 0.5) - (0.5 - R);
  const qy = Math.abs(y - 0.5) - (0.5 - R);
  const out = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - R;
  if (out > 0) return null;
  let col = [28 - 8 * y, 52 - 14 * y, 38 - 10 * y];
  const d = Math.hypot(x - 0.5, y - 0.5);
  if (d < 0.355 && d > 0.325) col = [214, 232, 214]; // ring
  for (let k = 0; k < 4; k += 1) { // ticks
    const ang = (k * Math.PI) / 2;
    const tx = 0.5 + Math.sin(ang) * 0.30;
    const ty = 0.5 - Math.cos(ang) * 0.30;
    if (distSeg(x, y, tx, ty, 0.5 + Math.sin(ang) * 0.255, 0.5 - Math.cos(ang) * 0.255) < 0.012) col = [214, 232, 214];
  }
  if (inTriangle(x, y, [0.5, 0.2], [0.43, 0.5], [0.57, 0.5])) col = [244, 124, 52];
  if (inTriangle(x, y, [0.5, 0.8], [0.43, 0.5], [0.57, 0.5])) col = [226, 236, 226];
  if (d < 0.03) col = [28, 52, 38];
  return col;
}

function render(size) {
  const px = Buffer.alloc(size * size * 4);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sj = 0; sj < SS; sj++) {
        for (let si = 0; si < SS; si++) {
          const c = sample((i + (si + 0.5) / SS) / size, (j + (sj + 0.5) / SS) / size);
          if (c) { r += c[0]; g += c[1]; b += c[2]; a += 1; }
        }
      }
      const o = (j * size + i) * 4;
      if (a) {
        px[o] = Math.round(r / a);
        px[o + 1] = Math.round(g / a);
        px[o + 2] = Math.round(b / a);
        px[o + 3] = Math.round((a / (SS * SS)) * 255);
      }
    }
  }
  return px;
}

function png(size) {
  const raw = render(size);
  const rows = Buffer.alloc((size * 4 + 1) * size);
  for (let j = 0; j < size; j++) raw.copy(rows, j * (size * 4 + 1) + 1, j * size * 4, (j + 1) * size * 4);
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function ico(sizes) {
  const images = sizes.map((s) => ({ s, data: png(s) }));
  const head = Buffer.alloc(6);
  head.writeUInt16LE(1, 2); // type: icon
  head.writeUInt16LE(images.length, 4);
  let offset = 6 + 16 * images.length;
  const entries = images.map(({ s, data }) => {
    const e = Buffer.alloc(16);
    e[0] = s >= 256 ? 0 : s;
    e[1] = s >= 256 ? 0 : s;
    e.writeUInt16LE(1, 4); // planes
    e.writeUInt16LE(32, 6); // bits
    e.writeUInt32LE(data.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += data.length;
    return e;
  });
  return Buffer.concat([head, ...entries, ...images.map((i) => i.data)]);
}

const dir = path.join(__dirname, '..', 'assets');
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'icon.png'), png(256));
fs.writeFileSync(path.join(dir, 'icon.ico'), ico([256, 48, 32, 16]));
console.log('icon written to', dir);
