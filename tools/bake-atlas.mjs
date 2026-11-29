// Offline atlas bake: ImageMagick renders Georgia once; the page builder only reads
// assets/font-atlas.png + assets/font-atlas.json at run time.
//   node tools/bake-atlas.mjs
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { deflateSync, inflateSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'tools', '.atlas-tmp');
const ATLAS_W = 1024;

const FACES = {
  serif: 'C:/Windows/Fonts/georgia.ttf',
  bold: 'C:/Windows/Fonts/georgiab.ttf',
};
const SIZES = { serif: [8, 9, 10, 11, 14], bold: [8, 9, 10, 12, 14, 17, 20, 22, 48] };
const CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789.,:;'!?()-–—/&%+·°€£$";

// ---- 8-bit grayscale PNG decode (filters 0-4) ----
function decodeGray(buf) {
  let p = 8, w = 0, h = 0;
  const idat = [];
  const rd32 = o => ((buf[o] << 24) | (buf[o + 1] << 16) | (buf[o + 2] << 8) | buf[o + 3]) >>> 0;
  while (p < buf.length) {
    const len = rd32(p), type = String.fromCharCode(...buf.subarray(p + 4, p + 8));
    const body = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') {
      w = (body[0] << 24) | (body[1] << 16) | (body[2] << 8) | body[3];
      h = (body[4] << 24) | (body[5] << 16) | (body[6] << 8) | body[7];
      if (body[8] !== 8 || body[9] !== 0) throw new Error('atlas bake needs 8-bit grayscale');
    } else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  const raw = new Uint8Array(inflateSync(Buffer.concat(idat.map(b => Buffer.from(b)))));
  const out = new Uint8Array(w * h), stride = w;
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const o = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x ? out[o + x - 1] : 0, b = y ? out[o - stride + x] : 0;
      const c = x && y ? out[o - stride + x - 1] : 0;
      let v = row[x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[o + x] = v & 255;
    }
  }
  return { w, h, d: out };
}
// ---- PNG encode (RGB, filter 0) ----
function crc32(b) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < b.length; n++) {
    c = (crc ^ b[n]) & 255;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), Buffer.from(data)]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodeRGB(w, h, data) {
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 3)] = 0;
    Buffer.from(data.buffer, y * w * 3, w * 3).copy(raw, y * (1 + w * 3) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', new Uint8Array(0)),
  ]);
}

// ---- render every glyph of one face/size with a single ImageMagick run ----
function render(font, size) {
  const cellW = Math.ceil(size * 2.8), cellH = Math.ceil(size * 3.4);
  const cols = Math.floor((ATLAS_W - 2) / cellW);
  const rows = Math.ceil(CHARS.length / cols);
  const canvasH = rows * cellH;
  const margin = Math.round(size * 0.5);
  const baseline = Math.round(cellH * 0.74);
  const args = ['-debug', 'annotate', '-size', `${ATLAS_W}x${canvasH}`, 'xc:black',
    '-font', font, '-pointsize', String(size), '-fill', 'white'];
  for (let i = 0; i < CHARS.length; i++) {
    const x = (i % cols) * cellW + margin, y = Math.floor(i / cols) * cellH + baseline;
    args.push('-annotate', `+${x}+${y}`, CHARS[i]);
  }
  args.push('-depth', '8', '-colorspace', 'Gray', '-type', 'Grayscale', '-define', 'png:color-type=0',
    join(TMP, `f-${size}.png`));
  const r = spawnSync('magick', args, { encoding: 'utf8', maxBuffer: 64 << 20 });
  const file = join(TMP, `f-${size}.png`);
  if (r.status !== 0) throw new Error('magick failed: ' + r.stderr.slice(-800));
  const img = decodeGray(readFileSync(file));
  const metrics = [...r.stderr.matchAll(/Metrics: text: (.*?); width: \d+;.*?origin: (-?[\d.]+),/g)];
  const adv = metrics.map(m => parseFloat(m[2]));
  if (adv.length !== CHARS.length) {
    const seen = metrics.map(m => m[1]);
    console.error('metrics', adv.length, 'glyphs', CHARS.length, 'missing', [...CHARS].filter(c => !seen.includes(c)).map(c => JSON.stringify(c)).join(' '));
    throw new Error('metric count mismatch');
  }
  const glyphs = [];
  for (let i = 0; i < CHARS.length; i++) {
    const cx = (i % cols) * cellW, cy = Math.floor(i / cols) * cellH;
    let minX = 1e9, minY = 1e9, maxX = -1, maxY = -1;
    for (let y = cy; y < cy + cellH; y++) {
      for (let x = cx; x < cx + cellW; x++) {
        if (img.d[y * img.w + x] > 8) {
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
      }
    }
    const empty = maxX < 0;
    const bx = empty ? 0 : minX - (cx + margin);
    const w = empty ? 0 : maxX - minX + 1;
    // fractional recorded advance; run time rounds each pen to an integer and
    // nudges a glyph only when its ink would touch the previous glyph's ink.
    const advance = empty ? size * 0.24 + 1 : adv[i];
    glyphs.push({
      c: CHARS[i],
      x: 0, y: 0,
      adv: Number(advance.toFixed(3)),
      bx,
      by: empty ? 0 : minY - (cy + baseline),
      w,
      h: empty ? 0 : maxY - minY + 1,
      srcX: empty ? 0 : minX, srcY: empty ? 0 : minY,
    });
  }
  const H = glyphs.find(g => g.c === 'H');
  const cap = H ? -H.by : Math.round(size * 0.7);
  glyphs.push({ c: ' ', x: 0, y: 0, adv: Number((size * 0.24 + 1).toFixed(3)), bx: 0, by: 0, w: 0, h: 0 });
  // max ink extents above/below the baseline for box checks
  let asc = 0, desc = 0;
  for (const g of glyphs) if (g.w) { asc = Math.max(asc, -g.by); desc = Math.max(desc, g.by + g.h); }
  return { size, cap, asc, desc, glyphs, img, canvasH };
}

// ---- pack into one atlas ----
rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });
const combos = [];
for (const [face, font] of Object.entries(FACES)) {
  for (const size of SIZES[face]) {
    combos.push({ face, size, ...render(font, size) });
    console.log('rendered', face, size);
  }
}
let yCursor = 0;
const placements = [];
for (const cb of combos) {
  let x = 0, rowY = yCursor, rowH = 0;
  for (const g of cb.glyphs) {
    if (!g.w) continue;
    if (x + g.w + 1 > ATLAS_W) { x = 0; rowY += rowH + 1; rowH = 0; }
    placements.push({ g, cb, x, y: rowY });
    x += g.w + 1;
    if (g.h > rowH) rowH = g.h;
  }
  yCursor = rowY + rowH + 2;
}
const atlasH = yCursor;
if (atlasH > 4096) throw new Error('atlas too tall: ' + atlasH);
const atlas = new Uint8Array(ATLAS_W * atlasH * 3);
for (const p of placements) {
  const { g, cb, x, y } = p;
  for (let j = 0; j < g.h; j++) {
    for (let i = 0; i < g.w; i++) {
      const v = cb.img.d[(g.srcY + j) * cb.img.w + g.srcX + i];
      const o = ((y + j) * ATLAS_W + x + i) * 3;
      atlas[o] = atlas[o + 1] = atlas[o + 2] = v;
    }
    // white coverage in all channels; runtime uses the red channel as alpha
  }
  g.x = x; g.y = y;
  delete g.srcX; delete g.srcY;
}
const out = {
  font: 'Georgia (georgia.ttf) / Georgia Bold (georgiab.ttf)',
  bakedBy: 'ImageMagick 7.1.2-34, freetype, -annotate at integer pointsize, 1x',
  atlas: 'assets/font-atlas.png', w: ATLAS_W, h: atlasH,
  faces: {},
};
for (const cb of combos) {
  const face = out.faces[cb.face] ||= {};
  const glyphs = {};
  for (const g of cb.glyphs) glyphs[g.c] = { x: g.x, y: g.y, w: g.w, h: g.h, bx: g.bx, by: g.by, adv: g.adv };
  face[cb.size] = { size: cb.size, cap: cb.cap, asc: cb.asc, desc: cb.desc, glyphs };
}
writeFileSync(join(ROOT, 'assets', 'font-atlas.png'), encodeRGB(ATLAS_W, atlasH, atlas));
writeFileSync(join(ROOT, 'assets', 'font-atlas.json'), JSON.stringify(out));
rmSync(TMP, { recursive: true, force: true });
console.log('atlas', ATLAS_W, 'x', atlasH, 'bytes', readFileSync(join(ROOT, 'assets', 'font-atlas.png')).length);
