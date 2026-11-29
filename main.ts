// ponytail: everything is drawn here from repo assets; no deps, no network.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { deflateSync, inflateSync } from 'node:zlib';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const W = 1024, H = 1024;
const ROOT = fileURLToPath(new URL('.', import.meta.url));
const OUT = process.env.MAKEFUN_OUTPUT_DIR || '/output';

const PAPER: RGB = [246, 241, 228];
const INK: RGB = [23, 20, 15];
const MUTED: RGB = [74, 68, 56];
const RULE: RGB = [42, 38, 32];
const RED: RGB = [140, 29, 24];
const TINT: RGB = [232, 224, 205];

type RGB = [number, number, number];

// ---------- canvas ----------
const px = new Uint8Array(W * H * 3);
function fill(c: RGB) {
  for (let i = 0; i < W * H; i++) { px[i * 3] = c[0]; px[i * 3 + 1] = c[1]; px[i * 3 + 2] = c[2]; }
}
function blend(i: number, c: RGB, a: number) {
  if (a <= 0) return;
  const o = i * 3, ia = 1 - a;
  px[o] = px[o] * ia + c[0] * a + 0.5;
  px[o + 1] = px[o + 1] * ia + c[1] * a + 0.5;
  px[o + 2] = px[o + 2] * ia + c[2] * a + 0.5;
}
function rect(x: number, y: number, w: number, h: number, c: RGB, a = 1) {
  const x0 = Math.max(0, Math.round(x)), x1 = Math.min(W, Math.round(x + w));
  const y0 = Math.max(0, Math.round(y)), y1 = Math.min(H, Math.round(y + h));
  for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) blend(j * W + i, c, a);
}
function hline(x: number, y: number, w: number, t = 1, c = RULE) { rect(x, y, w, t, c); }
function vline(x: number, y: number, h: number, t = 1, c = RULE) { rect(x, y, t, h, c); }
function polygon(pts: number[][], c: RGB) {
  let minY = Infinity, maxY = -Infinity;
  for (const p of pts) { minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]); }
  for (let y = Math.floor(minY); y <= Math.ceil(maxY); y++) {
    const yc = y + 0.5, xs: number[] = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      if ((a[1] <= yc && b[1] > yc) || (b[1] <= yc && a[1] > yc))
        xs.push(a[0] + ((yc - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const x0 = Math.round(xs[k]), x1 = Math.round(xs[k + 1]);
      for (let i = Math.max(0, x0); i < Math.min(W, x1); i++) blend(y * W + i, c, 1);
    }
  }
}

// ---------- photos (8-bit grayscale PNG) ----------
type Bitmap = { w: number; h: number; d: Uint8Array };
function decodeGrayPng(buf: Uint8Array): Bitmap {
  let p = 8, w = 0, h = 0;
  const idat: Uint8Array[] = [];
  const rd32 = (o: number) => ((buf[o] << 24) | (buf[o + 1] << 16) | (buf[o + 2] << 8) | buf[o + 3]) >>> 0;
  while (p < buf.length) {
    const len = rd32(p), type = String.fromCharCode(buf[p + 4], buf[p + 5], buf[p + 6], buf[p + 7]);
    const body = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') {
      w = (body[0] << 24) | (body[1] << 16) | (body[2] << 8) | body[3];
      h = (body[4] << 24) | (body[5] << 16) | (body[6] << 8) | body[7];
      if (body[8] !== 8 || body[9] !== 0) throw new Error('need 8-bit grayscale png');
    } else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  const raw = new Uint8Array(inflateSync(Buffer.concat(idat.map(b => Buffer.from(b)))));
  const out = new Uint8Array(w * h);
  const stride = w, bpp = 1;
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const o = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[o + x - bpp] : 0, b = y > 0 ? out[o - stride + x] : 0;
      const cc = x >= bpp && y > 0 ? out[o - stride + x - bpp] : 0;
      let v = row[x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const pp = a + b - cc, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - cc);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : cc;
      }
      out[o + x] = v & 255;
    }
  }
  return { w, h, d: out };
}
const photoCache = new Map<string, Bitmap>();
function photo(name: string) {
  let b = photoCache.get(name);
  if (!b) { b = decodeGrayPng(readFileSync(join(ROOT, 'assets', 'photos', name))); photoCache.set(name, b); }
  return b;
}
// box crop of photo into dest rect, duotone ink -> paper
function drawPhoto(name: string, x: number, y: number, w: number, h: number) {
  const b = photo(name);
  const sx = b.w / w, sy = b.h / h;
  for (let j = 0; j < h; j++) {
    const yy = Math.min(b.h - 1, Math.floor(j * sy));
    for (let i = 0; i < w; i++) {
      const xx = Math.min(b.w - 1, Math.floor(i * sx));
      let g = b.d[yy * b.w + xx] / 255;
      g = Math.min(1, Math.max(0, (g - 0.06) * 1.12));
      const t = 1 - g;
      const o = (Math.round(y) + j) * W + Math.round(x) + i;
      const c: RGB = [PAPER[0] + (INK[0] - PAPER[0]) * t, PAPER[1] + (INK[1] - PAPER[1]) * t, PAPER[2] + (INK[2] - PAPER[2]) * t];
      blend(o, c, 1);
    }
  }
}

// ---------- fonts ----------
type Glyph = { adv: number; bbox: number[] | null; c: number[][][] };
type Font = { em: number; glyphs: Record<string, Glyph> };
const fonts: Record<string, Font> = {};
function font(name: string): Font {
  if (!fonts[name]) fonts[name] = JSON.parse(readFileSync(join(ROOT, 'assets', `font-${name}.json`), 'utf8'));
  return fonts[name];
}
type Mask = { asc: number; left: number; w: number; h: number; m: Uint8Array; adv: number };
const masks = new Map<string, Mask>();
const SS = 4;
function maskOf(fname: string, size: number, ch: string): Mask {
  const key = fname + '|' + size + '|' + ch;
  const hit = masks.get(key);
  if (hit) return hit;
  const f = font(fname), g = f.glyphs[ch] || f.glyphs['?'];
  const s = size / f.em;
  let mk: Mask;
  if (!g || g.c.length === 0) {
    mk = { asc: 0, left: 0, w: 0, h: 0, m: new Uint8Array(0), adv: g ? g.adv * s : size * 0.3 };
  } else {
    const bb = g.bbox || [0, 0, size / s, size / s];
    const pad = 1;
    const x0 = bb[0] * s - pad, x3 = bb[2] * s + pad, y0 = bb[1] * s - pad, y3 = bb[3] * s + pad;
    const mw = Math.max(1, Math.ceil((x3 - x0) * SS)), mh = Math.max(1, Math.ceil((y3 - y0) * SS));
    const m = new Uint8Array(mw * mh);
    // collect edges in supersampled space
    const edges: number[][] = [];
    for (const cn of g.c) {
      const pts: number[][] = [];
      const tx = (v: number) => (v * s - x0) * SS;
      const ty = (v: number) => (v * s - y0) * SS;
      const push = (ax: number, ay: number) => pts.push([tx(ax), ty(ay)]);
      let penX = 0, penY = 0, startX = 0, startY = 0;
      let prevX = 0, prevY = 0, have = false;
      for (let i = 0; i < cn.length; i++) {
        const [ax, ay, fl] = cn[i];
        if (fl === 1) {
          if (!have) { penX = ax; penY = ay; startX = ax; startY = ay; have = true; push(ax, ay); }
          else if (penX !== ax || penY !== ay) { quad(pts, tx(penX), ty(penY), tx(prevX), ty(prevY), tx(ax), ty(ay)); push(ax, ay); }
          else push(ax, ay);
          penX = ax; penY = ay;
        } else if (fl === 0) {
          prevX = ax; prevY = ay;
          const nxt = cn[(i + 1) % cn.length];
          if (nxt[2] !== 1) {
            // implied on-curve midpoint
            const mx = (ax + nxt[0]) / 2, my = (ay + nxt[1]) / 2;
            quad(pts, tx(penX), ty(penY), tx(ax), ty(ay), tx(mx), ty(my));
            push(mx, my);
            penX = mx; penY = my;
          }
        } else {
          const c2 = cn[i + 1], end = cn[i + 2];
          cub(pts, tx(penX), ty(penY), tx(ax), ty(ay), tx(c2[0]), ty(c2[1]), tx(end[0]), ty(end[1]));
          i += 2;
          penX = end[0]; penY = end[1];
          push(end[0], end[1]);
        }
      }
      pts.push([tx(startX), ty(startY)]);
      for (let i = 0; i + 1 < pts.length; i++) edges.push([pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]]);
    }
    for (let j = 0; j < mh; j++) {
      const yc = j + 0.5, xs: number[] = [];
      for (const e of edges) {
        const [ax, ay, bx, by] = e;
        if ((ay <= yc && by > yc) || (by <= yc && ay > yc)) xs.push(ax + ((yc - ay) / (by - ay)) * (bx - ax));
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const i0 = Math.max(0, Math.ceil(xs[k])), i1 = Math.min(mw, Math.ceil(xs[k + 1]));
        for (let i = i0; i < i1; i++) m[j * mw + i] = 255;
      }
    }
    // mask rows were filled bottom-up (font y grows up); flip to image order
    for (let a = 0, b = mh - 1; a < b; a++, b--) {
      for (let x = 0; x < mw; x++) {
        const t = m[a * mw + x];
        m[a * mw + x] = m[b * mw + x];
        m[b * mw + x] = t;
      }
    }
    mk = { asc: (bb[3] * s) + pad, left: bb[0] * s - pad, w: mw, h: mh, m, adv: g.adv * s };
  }
  masks.set(key, mk);
  return mk;
}
function quad(pts: number[][], x0: number, y0: number, cx: number, cy: number, x1: number, y1: number) {
  const n = 12;
  for (let i = 1; i <= n; i++) {
    const t = i / n, u = 1 - t;
    pts.push([u * u * x0 + 2 * u * t * cx + t * t * x1, u * u * y0 + 2 * u * t * cy + t * t * y1]);
  }
}
function cub(pts: number[][], x0: number, y0: number, c1x: number, c1y: number, c2x: number, c2y: number, x1: number, y1: number) {
  const n = 14;
  for (let i = 1; i <= n; i++) {
    const t = i / n, u = 1 - t;
    pts.push([
      u * u * u * x0 + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * x1,
      u * u * u * y0 + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * y1,
    ]);
  }
}

// ---------- text ----------
type TextOpts = { font?: string; size: number; color?: RGB; tracking?: number; align?: 'left' | 'center' | 'right' };
const boxes: { x: number; y: number; w: number; h: number; t: string }[] = [];
// labels are the only small type we promise is readable; every one is measured after render
const labels: { x: number; y: number; size: number; font: string; tracking: number; text: string }[] = [];
let bad = 0;
function measure(str: string, fname: string, size: number, tracking = 0) {
  let w = 0;
  for (const ch of str) w += maskOf(fname, size, ch).adv + tracking;
  return w;
}
function text(str: string, x: number, y: number, o: TextOpts) {
  const fname = o.font || 'serif';
  const tracking = o.tracking || 0;
  const total = measure(str, fname, o.size, tracking);
  let pen = x - (o.align === 'center' ? total / 2 : o.align === 'right' ? total : 0);
  const left = pen;
  for (const ch of str) {
    const mk = maskOf(fname, o.size, ch);
    blitMask(mk, pen + mk.left, y - mk.asc, o.color || INK);
    pen += mk.adv + tracking;
  }
  const asc = o.size * 0.74, desc = o.size * 0.24;
  boxes.push({ x: left, y: y - asc, w: total, h: asc + desc, t: str.slice(0, 40) });
  return total;
}
function blitMask(mk: Mask, x: number, y: number, c: RGB) {
  if (!mk.w) return;
  const ox = Math.round(x), oy = Math.round(y);
  const per = SS * SS;
  for (let j = 0; j < mk.h; j += SS) {
    for (let i = 0; i < mk.w; i += SS) {
      let s = 0;
      for (let b = 0; b < SS; b++) {
        const row = (j + b) * mk.w;
        for (let a = 0; a < SS; a++) s += mk.m[row + i + a] ? 1 : 0;
      }
      if (!s) continue;
      const dx = ox + (i / SS) | 0, dy = oy + (j / SS) | 0;
      if (dx < 0 || dy < 0 || dx >= W || dy >= H) continue;
      blend(dy * W + dx, c, s / per);
    }
  }
}
function wrap(str: string, maxW: number, fname: string, size: number, tracking = 0) {
  const words = str.split(' ');
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const test = cur ? cur + ' ' + w : w;
    if (measure(test, fname, size, tracking) > maxW && cur) { lines.push(cur); cur = w; }
    else cur = test;
  }
  if (cur) lines.push(cur);
  return lines;
}
function para(str: string, x: number, y: number, maxW: number, lh: number, o: TextOpts) {
  const lines = wrap(str, maxW, o.font || 'serif', o.size, o.tracking || 0);
  lines.forEach((ln, i) => text(ln, x, y + i * lh, o));
  return lines.length;
}

// ---------- world map ----------
const world: number[][][] = JSON.parse(readFileSync(join(ROOT, 'assets', 'world.json'), 'utf8'));
function drawMap(x: number, y: number, w: number, h: number, pins: { lon: number; lat: number; n: number }[]) {
  const latSpan = 140, lonSpan = 360;
  const proj = (lon: number, lat: number): number[] => [x + ((lon + 180) / lonSpan) * w, y + ((72 - lat) / latSpan) * h];
  for (const poly of world) {
    const pts = poly.map(p => proj(p[0], p[1]));
    polygon(pts, [150, 140, 120]);
  }
  for (const p of pins) {
    const [cx, cy] = proj(p.lon, p.lat);
    rect(cx - 4.5, cy - 4.5, 9, 9, PAPER);
    rect(cx - 4, cy - 4, 8, 8, RED);
    text(String(p.n), cx, cy + 2.6, { font: 'sans', size: 7.2, color: PAPER, align: 'center' });
  }
}

// ---------- content ----------
const page = JSON.parse(readFileSync(join(ROOT, 'page.json'), 'utf8'));

fill(PAPER);

// header
text(page.kicker, 20, 24, { font: 'sans', size: 9, tracking: 1.9, color: MUTED });
text(page.edition || 'WORLD EDITION', W - 20, 24, { font: 'sans', size: 9, tracking: 1.9, color: MUTED, align: 'right' });
text(page.date, W / 2, 76, { font: 'serifbold', size: 48, tracking: 0.2, align: 'center' });
hline(20, 86, W - 40, 2);
ConstrainLeadLines();
function ConstrainLeadLines() {
  const leads: string[] = page.leadlines;
  const one = leads.join('  ·  ');
  if (measure(one, 'serif', 11.5) <= W - 40) { text(one, W / 2, 104, { size: 11.5, align: 'center', color: MUTED }); return; }
  text(one, 20, 102, { size: 10.2, color: MUTED });
}

// region strip
let rx = 20;
text('REGIONS', rx, 122, { font: 'sans', size: 8.2, tracking: 1.2, color: RED });
rx += measure('REGIONS', 'sans', 8.2, 1.2) + 8;
for (const r of page.regions) {
  const s = `${r.name} ${r.count}`;
  const w = measure(s, 'sans', 8.6, 0.4);
  text(s, rx, 122, { font: 'sans', size: 8.6, tracking: 0.4, color: INK });
  rx += w;
  if (r !== page.regions[page.regions.length - 1]) {
    text('·', rx + 2, 122, { font: 'sans', size: 8.6, color: MUTED });
    rx += 10;
  }
}

// utc strip
hline(20, 128, W - 40, 0.8);
let ux = 20;
text('UTC', ux, 143, { font: 'sans', size: 8, tracking: 1.2, color: RED });
ux += 22;
for (const u of page.utc) {
  const s = u.t + ' ' + u.e;
  const w = measure(s, 'serif', 9.2);
  if (ux + w > W - 20) break;
  text(s, ux, 143, { size: 9.2, color: INK });
  ux += w + 12;
  if (u !== page.utc[page.utc.length - 1]) { text('·', ux - 8, 143, { size: 9.2, color: MUTED }); }
}
hline(20, 148, W - 40, 2);

// lead cards: one big photo each, captioned, then the story
const LW = 316, GAPL = 18, LH = 200;
page.leads.forEach((c: any, i: number) => {
  const x = 20 + i * (LW + GAPL), y = 156;
  drawPhoto(c.photo, x, y, LW, LH);
  hline(x, y + LH, LW, 0.8);
  const capW = measure(c.caption, 'sans', 14);
  if (capW > LW) { bad++; console.error('CAPTION TOO LONG', capW, JSON.stringify(c.caption)); }
  text(c.caption, x, y + 217, { font: 'sans', size: 14, color: INK });
  text(c.kicker, x, y + 232, { font: 'sans', size: 14, tracking: 0.7, color: RED });
  labels.push({ x, y: y + 232, size: 15, font: 'sans', tracking: 0.7, text: c.kicker });
  const hl = wrap(c.headline, LW, 'serifbold', 22);
  if (hl.length > 2) { bad++; console.error('LEAD HEADLINE TOO LONG', JSON.stringify(c.headline), hl.length); }
  hl.slice(0, 2).forEach((ln: string, k: number) => text(ln, x, y + 254 + k * 23, { font: 'serifbold', size: 22 }));
  const sf = para(c.standfirst, x, y + 296, LW, 10.4, { size: 9.7, color: MUTED });
  if (sf > 2) { bad++; console.error('LEAD STANDFIRST TOO LONG', JSON.stringify(c.headline), sf); }
  hline(x, y + 318, LW, 0.6);
  text('WHY IT MATTERS', x, y + 327, { font: 'sans', size: 8.2, tracking: 0.6, color: RED });
  const why = para(c.why, x, y + 337, LW, 10, { size: 8.4, color: INK });
  if (why > 2) { bad++; console.error('LEAD WHY TOO LONG', JSON.stringify(c.headline), why); }
});
hline(20, 508, W - 40, 2);

// 8 labelled secondary cards, 4 x 2. Fewer cards, bigger type: one idea per card.
const CW = 231, CH = 78, GAPC = (W - 40 - CW * 4) / 3;
page.cards.forEach((c: any, i: number) => {
  const col = i % 4, row = Math.floor(i / 4);
  const x = 20 + col * (CW + GAPC), y = 518 + row * (CH + 12);
  hline(x, y, CW, 0.7);
  text(c.label, x, y + 16, { font: 'sans', size: 12, tracking: 0.6, color: RED });
  labels.push({ x, y: y + 16, size: 12, font: 'sans', tracking: 0.6, text: c.label });
  const hl = wrap(c.headline, CW, 'serifbold', 18);
  if (hl.length > 2) { bad++; console.error('CARD HEADLINE TOO LONG', JSON.stringify(c.headline), hl.length); }
  hl.slice(0, 2).forEach((ln: string, k: number) => text(ln, x, y + 36 + k * 20, { font: 'serifbold', size: 18 }));
  text(c.source, x, y + 72, { font: 'sans', size: 8.5, color: MUTED });
});

// numbers band, full width under the cards
{
  const bx = 14, by = 692, bw = W - 28, bh = 54;
  rect(bx, by, bw, bh, TINT);
  text('THE DAY IN NUMBERS', bx + 10, by + 13, { font: 'sans', size: 8, tracking: 1.2, color: RED });
  const cell = (bw - 20) / 4;
  page.numbers.forEach((n: any, i: number) => {
    const nx = bx + 10 + i * cell;
    text(n.n, nx, by + 36, { font: 'serifbold', size: 19 });
    const m = para(n.m, nx, by + 50, cell - 10, 10, { size: 8.8, color: MUTED });
    if (m > 1) { bad++; console.error('NUMBER CAPTION TOO LONG', JSON.stringify(n.m), m); }
  });
}

// also on: compact text-only tail, not meant to be read at 300px
{
  const y0 = 754;
  hline(20, y0, W - 40, 2);
  text(page.alsoTitle, 20, y0 + 10, { font: 'sans', size: 9.4, tracking: 1.1, color: INK });
  const colW = (W - 40 - 40) / 3;
  page.also.forEach((a: any, i: number) => {
    const col = i % 3, row = Math.floor(i / 3);
    const x = 20 + col * (colW + 20), y = y0 + 27 + row * 16;
    const num = String(a.num).padStart(2, '0');
    text(num, x, y, { font: 'sans', size: 7.8, color: RED });
    text(a.text, x + 16, y, { size: 9.4, color: INK });
    const w = measure(a.text, 'serif', 9.4);
    const sw = measure(a.source, 'sans', 7.2);
    if (16 + w + 4 + sw > colW) { bad++; console.error('ALSO TOO LONG', JSON.stringify(a.text), 16 + w + 4 + sw, colW); }
    text(a.source, x + 16 + w + 4, y, { font: 'sans', size: 7.2, color: MUTED });
  });
}

// map + date check
{
  const my = 856;
  hline(20, my - 8, W - 40, 0.8);
  text('WHERE IT HAPPENED', 20, my + 4, { font: 'sans', size: 9.4, tracking: 1.2, color: INK });
  drawMap(20, my + 12, 340, 100, page.pins);
  const lx = 376;
  text('DATE CHECK', lx, my + 4, { font: 'sans', size: 9.4, tracking: 1.2, color: RED });
  page.datecheck.forEach((d: string, i: number) => {
    para(d, lx, my + 21 + i * 18, W - 24 - lx, 10, { size: 8.4, color: MUTED });
  });
}

// footer
hline(20, 985, W - 40, 2);
text(page.legend, 20, 997, { font: 'sans', size: 7.6, tracking: 0.4, color: MUTED });
text(page.credits, 20, 1008, { font: 'sans', size: 7.2, color: MUTED });

// ---------- checks ----------
const stories = page.leads.length + page.cards.length + page.also.length;
const regionSum = page.regions.reduce((s: number, r: any) => s + r.count, 0);
if (stories < 24) { bad++; console.error('TOO FEW STORIES', stories); }
if (page.regions.length !== 10) { bad++; console.error('REGION COUNT', page.regions.length); }
if (regionSum !== stories) { bad++; console.error('REGION COUNTS DO NOT SUM', regionSum, stories); }
if (page.cards.length > 8) { bad++; console.error('TOO MANY LABELLED CARDS', page.cards.length); }
for (const b of boxes) {
  if (b.x < 0 || b.y < 0 || b.x + b.w > W || b.y + b.h > H) {
    bad++;
    console.error('OUT OF FRAME', JSON.stringify(b));
  }
}
for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
  const a = boxes[i], b = boxes[j];
  const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (ox > 0.5 && oy > 0.5) { bad++; console.error('OVERLAP', JSON.stringify(a), JSON.stringify(b)); }
}
if (process.env.PRINT_REPORT) console.log('textboxes', boxes.length, 'problems', bad);

// ---------- label cap-height measurement (rendered pixels, 300px view) ----------
// Labels are all-caps, so their ink rows are their cap height. The floor is
// 6.5px of cap height in page pixels; min(300/1024) scales it to the thumbnail.
const CAP_FLOOR = 6.5;
const inkRows = (img: Uint8Array, x0: number, x1: number, y0: number, y1: number) => {
  let top = -1, bot = -1;
  for (let y = Math.max(0, y0); y <= Math.min(H - 1, y1); y++) {
    for (let x = Math.max(0, x0); x <= Math.min(W - 1, x1); x++) {
      const o = (y * W + x) * 3;
      if (Math.abs(img[o] - PAPER[0]) + Math.abs(img[o + 1] - PAPER[1]) + Math.abs(img[o + 2] - PAPER[2]) > 24) {
        if (top < 0) top = y;
        bot = y;
        break;
      }
    }
  }
  return bot < 0 ? 0 : bot - top + 1;
};
let minCap = Infinity;
const caps: { text: string; cap: number }[] = [];
for (const l of labels) {
  const w = measure(l.text, l.font, l.size, l.tracking);
  const cap = inkRows(px, Math.floor(l.x), Math.ceil(l.x + w + l.size * 0.1), Math.ceil(l.y - l.size * 0.74), Math.ceil(l.y));
  caps.push({ text: l.text, cap });
  if (cap < minCap) minCap = cap;
  if (cap < CAP_FLOOR) { bad++; console.error('LABEL CAP TOO SMALL', cap, JSON.stringify(l.text)); }
}
if (!isFinite(minCap)) { bad++; console.error('NO LABELS MEASURED'); }
console.log('label cap check:', minCap >= CAP_FLOOR ? 'PASS' : 'FAIL', '- min', minCap, 'px @1024, floor', CAP_FLOOR + 'px (the 300px review scale)');
for (const c of caps) console.log('  cap', String(c.cap).padStart(2), 'px @1024  ', JSON.stringify(c.text));

// ---------- png ----------
function crc32(b: Uint8Array) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < b.length; n++) {
    c = (crc ^ b[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const t = Buffer.from(type, 'ascii');
  const body = Buffer.concat([t, Buffer.from(data)]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encode(w: number, h: number, data: Uint8Array) {
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 3)] = 0;
    Buffer.from(data.buffer, y * w * 3, w * 3).copy(raw, y * (1 + w * 3) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', new Uint8Array(0)),
  ]);
}
function savePng(file: string, w: number, h: number, data: Uint8Array) {
  const png = encode(w, h, data);
  mkdirSync(OUT, { recursive: true });
  writeFileSync(file, png);
  return png.length;
}
function downscale(sw: number, sh: number) {
  const out = new Uint8Array(sw * sh * 3);
  const sx = W / sw, sy = H / sh;
  for (let y = 0; y < sh; y++) {
    const y0 = Math.floor(y * sy), y1 = Math.min(H, Math.ceil((y + 1) * sy));
    for (let x = 0; x < sw; x++) {
      const x0 = Math.floor(x * sx), x1 = Math.min(W, Math.ceil((x + 1) * sx));
      let r = 0, g = 0, b = 0, n = 0;
      for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) {
        const o = (j * W + i) * 3;
        r += px[o]; g += px[o + 1]; b += px[o + 2]; n++;
      }
      const o = (y * sw + x) * 3;
      out[o] = Math.round(r / n); out[o + 1] = Math.round(g / n); out[o + 2] = Math.round(b / n);
    }
  }
  return out;
}
const entryBytes = savePng(join(OUT, 'entry.png'), W, H, px);
const small = downscale(300, 300);
const smallBytes = savePng(join(OUT, '_300.png'), 300, 300, small);
console.log('wrote entry.png', entryBytes, 'bytes; _300.png', smallBytes, 'bytes; boxes', boxes.length, 'problems', bad);
if (bad) process.exitCode = 1;


