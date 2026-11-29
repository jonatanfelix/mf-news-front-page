// ponytail: everything is drawn here from repo assets; no deps, no network.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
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
// map art is the one thing drawn in a bounded panel; clip it so no island
// (Antarctica reaches lat -90) leaks into the footer.
let clip: { x0: number; y0: number; x1: number; y1: number } | null = null;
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
    if (y < 0 || y >= H || (clip && (y < clip.y0 || y >= clip.y1))) continue;
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const x0 = Math.max(clip ? clip.x0 : 0, Math.round(xs[k]));
      const x1 = Math.min(clip ? clip.x1 : W, Math.round(xs[k + 1]));
      for (let i = x0; i < x1; i++) blend(y * W + i, c, 1);
    }
  }
}

// ---------- photos + atlas (8-bit PNG) ----------
type Bitmap = { w: number; h: number; d: Uint8Array; ch: number };
function decodePng(buf: Uint8Array): Bitmap {
  let p = 8, w = 0, h = 0, ct = 0;
  const idat: Uint8Array[] = [];
  const rd32 = (o: number) => ((buf[o] << 24) | (buf[o + 1] << 16) | (buf[o + 2] << 8) | buf[o + 3]) >>> 0;
  while (p < buf.length) {
    const len = rd32(p), type = String.fromCharCode(buf[p + 4], buf[p + 5], buf[p + 6], buf[p + 7]);
    const body = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') {
      w = (body[0] << 24) | (body[1] << 16) | (body[2] << 8) | body[3];
      h = (body[4] << 24) | (body[5] << 16) | (body[6] << 8) | body[7];
      if (body[8] !== 8) throw new Error('need 8-bit png');
      ct = body[9];
      if (ct !== 0 && ct !== 2) throw new Error('need gray or rgb png, got color type ' + ct);
    } else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  const bpp = ct === 2 ? 3 : 1, stride = w * bpp;
  const raw = new Uint8Array(inflateSync(Buffer.concat(idat.map(b => Buffer.from(b)))));
  const out = new Uint8Array(w * h * bpp);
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
  return { w, h, d: out, ch: bpp };
}
const photoCache = new Map<string, Bitmap>();
function photo(name: string) {
  let b = photoCache.get(name);
  if (!b) { b = decodePng(readFileSync(join(ROOT, 'assets', 'photos', name))); photoCache.set(name, b); }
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

// ---------- text: baked Georgia atlas ----------
// assets/font-atlas.png (+ .json) is rendered once by tools/bake-atlas.mjs with
// ImageMagick. Run time only blits integer glyph boxes at their recorded advances.
type Glyph = { x: number; y: number; w: number; h: number; bx: number; by: number; adv: number };
type Face = { size: number; cap: number; asc: number; desc: number; glyphs: Record<string, Glyph> };
type Atlas = { faces: Record<string, Record<string, Face>>; w: number; h: number };
const atlasData: Atlas = JSON.parse(readFileSync(join(ROOT, 'assets', 'font-atlas.json'), 'utf8'));
const atlasImg = decodePng(readFileSync(join(ROOT, 'assets', 'font-atlas.png')));
const atlas = atlasImg.d;
function faceOf(name: string, size: number): Face {
  const f = atlasData.faces[name]?.[size];
  if (!f) throw new Error(`no atlas face ${name} ${size}`);
  return f;
}

// ---------- text ----------
type TextOpts = { font?: 'serif' | 'bold'; size: number; color?: RGB; tracking?: number; align?: 'left' | 'center' | 'right'; maxW?: number };
const boxes: { x: number; y: number; w: number; h: number; t: string }[] = [];
// headline line boxes, exported for the 4x OCR read-back
const headlineRecs: { text: string; lines: { x: number; y: number; w: number; h: number }[] }[] = [];
// labels are the only small type we promise is readable; every one is measured after render
const labels: { x: number; baseline: number; size: number; font: string; tracking: number; text: string }[] = [];
let bad = 0;
type Placed = { g: Glyph; dx: number };
function layout(str: string, font: string, size: number, tracking = 0) {
  const f = faceOf(font, size);
  const out: Placed[] = [];
  let adv = 0, prevRight = -Infinity;
  for (const ch of str) {
    const g = f.glyphs[ch];
    if (!g) throw new Error(`no glyph ${JSON.stringify(ch)} in ${font} ${size}`);
    let dx = Math.round(adv) + g.bx;
    if (g.w && dx <= prevRight) {
      const shift = prevRight + 1 - dx;
      dx += shift;
      adv += shift;
    }
    out.push({ g, dx });
    if (g.w) prevRight = dx + g.w - 1;
    adv += g.adv + tracking;
  }
  return { out, width: Math.max(Math.round(adv), prevRight + 1) };
}
function measure(str: string, font: string, size: number, tracking = 0) {
  return layout(str, font, size, tracking).width;
}
function text(str: string, x: number, baseline: number, o: TextOpts) {
  const f = faceOf(o.font || 'serif', o.size);
  const { out, width } = layout(str, o.font || 'serif', o.size, o.tracking || 0);
  const base = Math.round(baseline);
  const left = Math.round(x) - (o.align === 'center' ? Math.round(width / 2) : o.align === 'right' ? width : 0);
  let ix0 = Infinity, iy0 = Infinity, ix1 = -Infinity, iy1 = -Infinity;
  for (const p of out) if (p.g.w) {
    const gx = left + p.dx + p.g.bx, gy = base + p.g.by;
    blitGlyph(p.g, left + p.dx, base, o.color || INK);
    ix0 = Math.min(ix0, gx); iy0 = Math.min(iy0, gy);
    ix1 = Math.max(ix1, gx + p.g.w); iy1 = Math.max(iy1, gy + p.g.h);
  }
  boxes.push({ x: left, y: base - f.asc, w: width, h: f.asc + f.desc, t: str.slice(0, 40) });
  if (o.maxW !== undefined && width > o.maxW) { bad++; console.error('TEXT OVERFLOW', width, '>', o.maxW, JSON.stringify(str)); }
  // tight ink rect, used by the OCR crop export; empty strings fall back to the advance box
  return ix1 > ix0 ? { x: ix0, y: iy0, w: ix1 - ix0, h: iy1 - iy0 } : { x: left, y: base - f.asc, w: 0, h: 0 };
}
function blitGlyph(g: Glyph, x: number, baseline: number, c: RGB) {
  for (let j = 0; j < g.h; j++) {
    const dy = baseline + g.by + j;
    if (dy < 0 || dy >= H) continue;
    const src = (g.y + j) * atlasImg.w + g.x;
    for (let i = 0; i < g.w; i++) {
      const dx = x + g.bx + i;
      if (dx < 0 || dx >= W) continue;
      const v = atlas[(src + i) * atlasImg.ch];
      if (v) blend(dy * W + dx, c, v / 255);
    }
  }
}
function wrap(str: string, maxW: number, font: string, size: number, tracking = 0) {
  const words = str.split(' ');
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const test = cur ? cur + ' ' + w : w;
    if (measure(test, font, size, tracking) > maxW && cur) { lines.push(cur); cur = w; }
    else cur = test;
  }
  if (cur) lines.push(cur);
  return lines;
}
function para(str: string, x: number, baseline: number, maxW: number, lh: number, o: TextOpts) {
  const lines = wrap(str, maxW, o.font || 'serif', o.size, o.tracking || 0);
  lines.forEach((ln, i) => text(ln, x, baseline + i * lh, { ...o, maxW }));
  return lines.length;
}

// ---------- world map ----------
const world: number[][][] = JSON.parse(readFileSync(join(ROOT, 'assets', 'world.json'), 'utf8'));
// inset by the pin radius so every 9px pin stays inside the frame
function drawMap(x: number, y: number, w: number, h: number, pins: { lon: number; lat: number; n: number }[], inset = 7) {
  const latSpan = 100, lonSpan = 360;
  const iw = w - inset * 2, ih = h - inset * 2;
  const proj = (lon: number, lat: number): number[] => [x + inset + ((lon + 180) / lonSpan) * iw, y + inset + ((60 - lat) / latSpan) * ih];
  clip = { x0: Math.round(x), y0: Math.round(y), x1: Math.round(x + w), y1: Math.round(y + h) };
  for (const poly of world) {
    const pts = poly.map(p => proj(p[0], p[1]));
    polygon(pts, [150, 140, 120]);
  }
  clip = null;
  hline(x, y, w, 1);
  hline(x, y + h - 1, w, 1);
  vline(x, y, h, 1);
  vline(x + w - 1, y, h, 1);
  const pinBoxes: any[] = [];
  for (const p of pins) {
    const [cx, cy] = proj(p.lon, p.lat);
    rect(cx - 4.5, cy - 4.5, 9, 9, PAPER);
    rect(cx - 4, cy - 4, 8, 8, RED);
    text(String(p.n), cx, cy + 3, { font: 'bold', size: 8, color: PAPER, align: 'center' });
    pinBoxes.push({ nx: Math.round(cx - 4), ny: Math.round(cy - 4), nw: 8, nh: 8 });
  }
  return pinBoxes;
}

// ---------- drawn art for the secondary Taipei story ----------
// A 2014 file photo cannot support "that day"; this flat triptych can.
function disc(cx: number, cy: number, r: number, c: RGB) {
  for (let j = -r; j <= r; j++) {
    const dx = Math.floor(Math.sqrt(r * r - j * j));
    rect(cx - dx, cy + j, dx * 2 + 1, 1, c);
  }
}
function drawPollScene(x: number, y: number, w: number, h: number) {
  rect(x, y, w, h, TINT);
  const gap = 5, pw = (w - gap * 2) / 3;
  for (let p = 0; p < 3; p++) {
    const px0 = x + p * (pw + gap);
    rect(px0, y, pw, h, PAPER);
    hline(px0, y, pw, 1);
    hline(px0, y + h - 1, pw, 1);
    vline(px0, y, h, 1);
    vline(px0 + pw - 1, y, h, 1);
  }
  // panel 1: a queue of voters, all silhouette
  {
    const px0 = x, fy = y + h - 30;
    for (let k = 0; k < 3; k++) {
      const cx = px0 + 22 + k * 30;
      disc(cx, fy - 34, 7, INK);
      polygon([[cx - 9, fy], [cx - 7, fy - 24], [cx + 7, fy - 24], [cx + 9, fy], [cx - 9, fy]], INK);
    }
    hline(px0 + 1, fy, pw - 2, 2);
  }
  // panel 2: a red ballot box with a slip going in
  {
    const bx = x + pw + gap + 18, by = y + 52, bw = pw - 36, bh = 58;
    rect(bx, by, bw, bh, RED);
    rect(bx + 6, by - 26, bw - 12, 28, PAPER);
    hline(bx + 6, by - 26, bw - 12, 1);
    hline(bx + 6, by - 2, bw - 12, 1);
    vline(bx + 6, by - 26, 28, 1);
    vline(bx + bw - 7, by - 26, 28, 1);
    rect(bx + 10, by + 8, bw - 20, 3, PAPER);
    rect(bx + 10, by + 18, bw - 34, 2, PAPER);
    rect(bx + 10, by + 24, bw - 44, 2, PAPER);
  }
  // panel 3: tally grid, eleven counts
  {
    const px0 = x + (pw + gap) * 2 + 16, gy = y + 44;
    const tally = 11;
    for (let i = 0; i < 20; i++) {
      const cx = px0 + (i % 5) * 16, cy = gy + Math.floor(i / 5) * 16;
      rect(cx, cy, 10, 10, i < tally ? RED : MUTED);
    }
    text(String(tally), px0, y + h - 16, { font: 'bold', size: 14, color: INK, maxW: pw - 32 });
  }
}

// ---------- content ----------
const page = JSON.parse(readFileSync(join(ROOT, 'page.json'), 'utf8'));

fill(PAPER);

// header
text(page.kicker, 20, 26, { font: 'bold', size: 9, tracking: 1, color: MUTED });
text(page.edition || 'WORLD EDITION', W - 20, 26, { font: 'bold', size: 9, tracking: 1, color: MUTED, align: 'right', maxW: W - 40 });
text(page.date, W / 2, 78, { font: 'bold', size: 48, align: 'center', maxW: W - 40 });
hline(20, 86, W - 40, 2);
const leadline = page.leadlines.join('  ·  ');
if (measure(leadline, 'serif', 11) <= W - 40) text(leadline, W / 2, 104, { size: 11, align: 'center', color: MUTED, maxW: W - 40 });
else text(leadline, 20, 102, { size: 10, color: MUTED, maxW: W - 40 });

// region strip
let rx = 20;
text('REGIONS', rx, 122, { font: 'bold', size: 9, tracking: 1, color: RED });
rx += measure('REGIONS', 'bold', 9, 1) + 8;
page.regions.forEach((r: any, i: number) => {
  const s = `${r.name} ${r.count}`;
  const w = measure(s, 'bold', 9);
  text(s, rx, 122, { font: 'bold', size: 9, color: INK, maxW: W - 20 - rx });
  rx += w;
  if (i < page.regions.length - 1) { text('·', rx + 2, 122, { font: 'bold', size: 9, color: MUTED }); rx += 10; }
});

// utc strip
hline(20, 128, W - 40, 0.8);
let ux = 20;
text('UTC', ux, 143, { font: 'bold', size: 9, tracking: 1, color: RED });
ux += measure('UTC', 'bold', 9, 1) + 8;
page.utc.forEach((u: any, i: number) => {
  if (i) { text('·', ux, 143, { size: 10, color: MUTED }); ux += 12; }
  const s = u.t + ' ' + u.e;
  const w = measure(s, 'serif', 10);
  if (ux + w > W - 20) return;
  text(s, ux, 143, { size: 10, color: INK, maxW: W - 20 - ux });
  ux += w + 12;
});
hline(20, 148, W - 40, 2);

// lead cards: one big photo each, captioned, then the story
const LW = 316, GAPL = 18, LH = 200;
page.leads.forEach((c: any, i: number) => {
  const x = 20 + i * (LW + GAPL), y = 156;
  if (c.scene) drawPollScene(x, y, LW, LH);
  else drawPhoto(c.photo, x, y, LW, LH);
  hline(x, y + LH, LW, 0.8);
  text(c.caption, x, y + 217, { font: 'serif', size: 14, color: INK, maxW: LW });
  text(c.kicker, x, y + 232, { font: 'bold', size: 14, color: RED, maxW: LW });
  labels.push({ x, baseline: y + 232, size: 14, font: 'bold', tracking: 0, text: c.kicker });
  const hl = wrap(c.headline, LW, 'bold', 22);
  if (hl.length > 2) { bad++; console.error('LEAD HEADLINE TOO LONG', JSON.stringify(c.headline), hl.length); }
  const rec = { text: c.headline, lines: [] as { x: number; y: number; w: number; h: number }[] };
  hl.slice(0, 2).forEach((ln: string, k: number) => {
    rec.lines.push(text(ln, x, y + 254 + k * 23, { font: 'bold', size: 22, maxW: LW }));
  });
  headlineRecs.push(rec);
  const sf = para(c.standfirst, x, y + 296, LW, 11, { size: 10, color: MUTED });
  if (sf > 2) { bad++; console.error('LEAD STANDFIRST TOO LONG', JSON.stringify(c.headline), sf); }
  hline(x, y + 318, LW, 0.6);
  text('WHY IT MATTERS', x, y + 326, { font: 'bold', size: 9, tracking: 1, color: RED, maxW: LW });
  const why = para(c.why, x, y + 337, LW, 10, { size: 9, color: INK });
  if (why > 2) { bad++; console.error('LEAD WHY TOO LONG', JSON.stringify(c.headline), why); }
});
hline(20, 508, W - 40, 2);

// 8 labelled secondary cards, 4 x 2. Fewer cards, bigger type: one idea per card.
const CW = 231, CH = 78, GAPC = 20;
page.cards.forEach((c: any, i: number) => {
  const col = i % 4, row = Math.floor(i / 4);
  const x = 20 + col * (CW + GAPC), y = 518 + row * (CH + 12);
  hline(x, y, CW, 0.7);
  text(c.label, x, y + 16, { font: 'bold', size: 12, color: RED, maxW: CW });
  labels.push({ x, baseline: y + 16, size: 12, font: 'bold', tracking: 0, text: c.label });
  const hl = wrap(c.headline, CW, 'bold', 17);
  if (hl.length > 2) { bad++; console.error('CARD HEADLINE TOO LONG', JSON.stringify(c.headline), hl.length); }
  const rec = { text: c.headline, lines: [] as { x: number; y: number; w: number; h: number }[] };
  hl.slice(0, 2).forEach((ln: string, k: number) => {
    rec.lines.push(text(ln, x, y + 36 + k * 20, { font: 'bold', size: 17, maxW: CW }));
  });
  headlineRecs.push(rec);
  text(c.source, x, y + 72, { font: 'serif', size: 9, color: MUTED, maxW: CW });
  const tag = c.confidence || 'CONFIRMED';
  const tw = measure(tag, 'bold', 10, 0.5);
  const sw = measure(c.source, 'serif', 9);
  if (sw + 6 + tw > CW) { bad++; console.error('CARD SOURCE+TAG TOO WIDE', JSON.stringify(c.headline), sw + 6 + tw, CW); }
  text(tag, x + CW, y + 72, { font: 'bold', size: 10, tracking: 0.5, color: RED, align: 'right', maxW: tw + 1 });
  labels.push({ x: x + CW - tw, baseline: y + 72, size: 10, font: 'bold', tracking: 0.5, text: tag });
});

// numbers band, full width under the cards
{
  const bx = 14, by = 692, bw = W - 28, bh = 54;
  rect(bx, by, bw, bh, TINT);
  text('THE DAY IN NUMBERS', bx + 10, by + 13, { font: 'bold', size: 9, tracking: 1, color: RED, maxW: bw - 20 });
  const cell = (bw - 20) / 4;
  page.numbers.forEach((n: any, i: number) => {
    const nx = bx + 10 + i * cell;
    text(n.n, nx, by + 36, { font: 'bold', size: 20, maxW: cell - 10 });
    const m = para(n.m, nx, by + 50, cell - 10, 10, { size: 9, color: MUTED });
    if (m > 1) { bad++; console.error('NUMBER CAPTION TOO LONG', JSON.stringify(n.m), m); }
  });
}

// ---------- bottom band ----------
// One bounded rect per element. The old page let the ALSO rows, the map and the
// date check share the same y range, so the eye saw a collision the text-box
// checker could not: images and rules were never boxes. Rects are checked now.
type BRect = { name: string; x: number; y: number; w: number; h: number };
const bandRects: BRect[] = [];
function bandRect(name: string, x: number, y: number, w: number, h: number) {
  const r = { name, x, y, w, h };
  bandRects.push(r);
  return r;
}
const GUT = 8;
const alsoR = bandRect('ALSO strip', 20, 754, W - 40, 90);
const mapHeadR = bandRect('map heading', 20, 852, 340, 14);
const mapR = bandRect('map panel', 20, 874, 340, 96);
const dateR = bandRect('date-check column', 376, 852, W - 20 - 376, 118);
const legendR = bandRect('legend', 20, 978, W - 40, 14);
const creditR = bandRect('credits', 20, 1000, W - 40, 14);

// also on: compact text-only tail, not meant to be read at 300px
{
  const y0 = alsoR.y;
  hline(alsoR.x, y0, alsoR.w, 2);
  text(page.alsoTitle, alsoR.x, y0 + 12, { font: 'bold', size: 10, tracking: 1, color: INK, maxW: alsoR.w });
  const colW = (alsoR.w - 60) / 4;
  page.also.forEach((a: any, i: number) => {
    const col = i % 4, row = Math.floor(i / 4);
    const x = alsoR.x + col * (colW + 20), y = y0 + 30 + row * 11;
    const num = String(a.num).padStart(2, '0');
    text(num, x, y, { font: 'bold', size: 8, color: RED });
    const w = measure(a.text, 'serif', 8);
    const sw = measure(a.source, 'bold', 8);
    headlineRecs.push({ text: a.text, lines: [text(a.text, x + 14, y, { size: 8, color: INK, maxW: colW - 14 })] });
    if (14 + w + 5 + sw > colW) { bad++; console.error('ALSO TOO LONG', JSON.stringify(a.text), 14 + w + 5 + sw, colW); }
    text(a.source, x + 14 + w + 5, y, { font: 'bold', size: 8, color: MUTED, maxW: colW - 14 - w - 5 });
  });
}

// map + date check, side by side, each inside its own rect
let pinBoxes: { nx: number; ny: number; nw: number; nh: number }[] = [];
{
  text('WHERE IT HAPPENED', mapHeadR.x, mapHeadR.y + 11, { font: 'bold', size: 10, tracking: 1, color: INK, maxW: mapHeadR.w });
  pinBoxes = drawMap(mapR.x, mapR.y, mapR.w, mapR.h, page.pins);
  const lx = dateR.x;
  text('DATE CHECK', lx, dateR.y + 11, { font: 'bold', size: 10, tracking: 1, color: RED, maxW: dateR.w });
  let dy = dateR.y + 26;
  page.datecheck.forEach((d: string) => {
    const n = para(d, lx, dy, dateR.w, 11, { size: 10, color: MUTED });
    dy += n * 11 + 4;
  });
  if (dy - 4 > dateR.y + dateR.h) { bad++; console.error('DATE CHECK OVERFLOWS', dy - 4, dateR.y + dateR.h); }
}

// footer: legend and credits get their own rects, 8px clear of the map band
hline(legendR.x, legendR.y, legendR.w, 2);
text(page.legend, legendR.x, legendR.y + 12, { font: 'serif', size: 9, color: MUTED, maxW: legendR.w });
text(page.credits, creditR.x, creditR.y + 10, { font: 'serif', size: 9, color: MUTED, maxW: creditR.w });

// every text box from the bottom band must sit fully inside exactly one rect
for (const b of boxes) {
  if (b.y < 754) continue;
  const owners = bandRects.filter(r => b.x >= r.x - 0.5 && b.y >= r.y - 0.5 && b.x + b.w <= r.x + r.w + 0.5 && b.y + b.h <= r.y + r.h + 0.5);
  if (owners.length !== 1) {
    bad++;
    console.error('TEXT NOT IN ONE BOTTOM RECT', JSON.stringify(b), owners.map(o => o.name));
  }
}
for (const p of pinBoxes) {
  if (p.nx < mapR.x || p.ny < mapR.y || p.nx + p.nw > mapR.x + mapR.w || p.ny + p.nh > mapR.y + mapR.h) {
    bad++;
    console.error('PIN OUTSIDE MAP', JSON.stringify(p), JSON.stringify(mapR));
  }
}
let bandIssues = 0;
for (let i = 0; i < bandRects.length; i++) for (let j = i + 1; j < bandRects.length; j++) {
  const a = bandRects[i], b = bandRects[j];
  const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (ox > 0 && oy > 0) {
    bad++; bandIssues++;
    console.error('BOTTOM RECT OVERLAP', JSON.stringify(a), JSON.stringify(b));
    continue;
  }
  let gap: number | null = null;
  if (ox > 0) gap = Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h);
  else if (oy > 0) gap = Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w);
  if (gap !== null && gap < GUT) { bad++; bandIssues++; console.error('BOTTOM GUTTER < 8', gap, a.name, b.name); }
}
console.log(`bottom band: ${bandRects.length} rects, pairwise disjoint with >=${GUT}px gutters: ${bandIssues ? 'FAIL' : 'PASS'}`);
console.log('bottom band rects:');
for (const r of bandRects) console.log(`  ${r.name.padEnd(18)} x=${r.x} y=${r.y} w=${r.w} h=${r.h} right=${r.x + r.w} bottom=${r.y + r.h}`);

// ---------- checks ----------
const stories = page.leads.length + page.cards.length + page.also.length;
if (headlineRecs.length !== stories) { bad++; console.error('HEADLINE RECORD COUNT', headlineRecs.length, stories); }
const regionSum = page.regions.reduce((s: number, r: any) => s + r.count, 0);
if (stories < 24) { bad++; console.error('TOO FEW STORIES', stories); }
if (page.regions.length !== 10) { bad++; console.error('REGION COUNT', page.regions.length); }
if (regionSum !== stories) { bad++; console.error('REGION COUNTS DO NOT SUM', regionSum, stories); }
if (page.cards.length > 8) { bad++; console.error('TOO MANY LABELLED CARDS', page.cards.length); }
const TAGS = ['CONFIRMED', 'OFFICIAL', 'CLAIM'];
for (const c of page.cards) if (!TAGS.includes(c.confidence)) { bad++; console.error('BAD CONFIDENCE TAG', JSON.stringify(c.headline), c.confidence); }
for (const t of TAGS) if (!page.legend.includes(t)) { bad++; console.error('LEGEND MISSING TAG', t); }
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
let minCap = Infinity, minCap300 = Infinity;
const caps: { text: string; cap: number; cap300: number }[] = [];
for (const l of labels) {
  const w = measure(l.text, l.font, l.size, l.tracking);
  const cap = inkRows(px, Math.floor(l.x), Math.ceil(l.x + w + l.size * 0.1), Math.ceil(l.baseline - l.size * 0.74), Math.ceil(l.baseline + 1));
  const cap300 = cap * 300 / W;
  caps.push({ text: l.text, cap, cap300 });
  if (cap < minCap) minCap = cap;
  if (cap300 < minCap300) minCap300 = cap300;
  if (cap < CAP_FLOOR) { bad++; console.error('LABEL CAP TOO SMALL', cap, JSON.stringify(l.text)); }
}
if (!isFinite(minCap)) { bad++; console.error('NO LABELS MEASURED'); }
console.log('label cap check:', minCap >= CAP_FLOOR ? 'PASS' : 'FAIL', '- min', minCap, 'px @1024, floor', CAP_FLOOR + 'px');
for (const c of caps) console.log('  cap', String(c.cap).padStart(2), 'px @1024 =', c.cap300.toFixed(2), 'px @300', JSON.stringify(c.text));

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
writeFileSync(join(OUT, 'headlines.json'), JSON.stringify(headlineRecs, null, 1));
const small = downscale(300, 300);
const smallBytes = savePng(join(OUT, '_300.png'), 300, 300, small);
console.log('wrote entry.png', entryBytes, 'bytes; _300.png', smallBytes, 'bytes; boxes', boxes.length, 'problems', bad);
if (bad) process.exitCode = 1;


