// Copyright (c) 2026 Abdulelah Maslamani. All rights reserved. Proprietary, part of Kish.
// No permission to copy, rebuild, port or re-implement this code, by hand or with AI tools. See LICENSE and AI_NOTICE.md.
// Kish screenshot reader: finds a chessboard in a picture and works out the position, all on this device.
// 1) find the 8x8 grid from where brightness changes, 2) look at each square for a piece,
// 3) compare the piece's outline with reference outlines from several piece sets, 4) sanity-check.
import { TEMPLATES, COLSTATS } from './recog-templates.js';

const G = 24;   // outlines are compared on a 24x24 grid

// ---------- step 1: find the board ----------
function luma(d, i) { return 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; }
function projections(img) {
  const { width: W, height: H, data: d } = img, gx = new Float32Array(W), gy = new Float32Array(H);
  for (let y = 0; y < H - 1; y++) for (let x = 0; x < W - 1; x++) {
    const i = (y * W + x) * 4, l = luma(d, i);
    gx[x] += Math.abs(luma(d, i + 4) - l); gy[y] += Math.abs(luma(d, i + W * 4) - l);
  }
  return { gx, gy };
}
// Best 9-line grid along one axis: lines at x0 + k*S/8 should sit on strong edges compared with the average.
function bestGrid(g, minS, maxS, fixedS) {
  const n = g.length, pre = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + g[i];
  const at = x => { x = Math.round(x); let m = 0; for (let k = -1; k <= 1; k++) if (x + k >= 0 && x + k < n) m = Math.max(m, g[x + k]); return m; };
  let best = { score: -1 };
  const gmean = pre[n] / n + 1e-6;
  const v = new Float32Array(7);
  const sLo = fixedS ? Math.round(fixedS * 0.97) : minS, sHi = fixedS ? Math.round(fixedS * 1.03) : maxS;
  for (let S = Math.max(16, sLo); S <= Math.min(n - 1, sHi); S++) {
    for (let x0 = 0; x0 + S < n; x0++) {
      const mean = (pre[x0 + S] - pre[x0]) / S;
      // every inner line must be strong, so use the second weakest of the seven
      for (let k = 1; k < 8; k++) v[k - 1] = at(x0 + k * S / 8);
      v.sort(); const s = v[1] + 0.15 * (at(x0) + at(x0 + S)) / 2;
      const score = (s / (mean + 0.6 * gmean)) * (1 + 0.15 * S / n);
      if (score > best.score) best = { score, x0, S };
    }
  }
  return best;
}
// Brightness at 8 points near a square's edge, where pieces rarely reach.
function edgeSamples(img, x0, y0, S, f, r, inset = 0.08) {
  const { width: W, data: d } = img, q = S / 8, a = x0 + f * q, b = y0 + r * q, v = [];
  for (const [u, w] of [[inset, inset], [1 - inset, inset], [inset, 1 - inset], [1 - inset, 1 - inset], [.5, inset], [inset, .5], [1 - inset, .5], [.5, 1 - inset]]) {
    const x = Math.round(a + u * q), y = Math.round(b + w * q);
    v.push(x >= 0 && y >= 0 && x < W && y < img.height ? luma(d, (y * W + x) * 4) : -999);
  }
  return v;
}
// How many of the 64 squares show the expected light or dark colour. A grid that hangs a column off
// the board loses those 8 squares, which is how the right placement is told apart from a shifted one.
export function checkerScore(img, x0, y0, S) {
  const all = [[], []], per = [];
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) { const v = edgeSamples(img, x0, y0, S, f, r); per.push([(r + f) % 2, v]); all[(r + f) % 2].push(...v.filter(x => x > -999)); }
  const med = a => { const s = [...a].sort((p, q) => p - q); return s.length ? s[s.length >> 1] : 0; };
  const m = [med(all[0]), med(all[1])];
  if (Math.abs(m[0] - m[1]) < 15) return 0;
  let ok = 0; for (const [par, v] of per) if (v.filter(x => Math.abs(x - m[par]) < 22).length >= 3) ok++;
  return ok + Math.abs(m[0] - m[1]) / 1000;
}
export function findBoard(img) {
  const { gx, gy } = projections(img), W = img.width, H = img.height, m = Math.min(W, H);
  let bx = bestGrid(gx, Math.round(m * 0.25), m), by = bestGrid(gy, Math.round(m * 0.25), m);
  if (Math.abs(bx.S - by.S) > 0.06 * Math.max(bx.S, by.S)) {
    const y2 = bestGrid(gy, 0, 0, bx.S), x2 = bestGrid(gx, 0, 0, by.S);
    if (bx.score + y2.score >= x2.score + by.score) by = y2; else bx = x2;
  }
  const S = (bx.S + by.S) / 2;
  // A one-square shift can also line up with edges, so keep the placement where the squares alternate best.
  let best = null;
  for (let dx = -3; dx <= 3; dx++) for (let dy = -3; dy <= 3; dy++) {
    const x0 = bx.x0 + dx * S / 8, y0 = by.x0 + dy * S / 8;
    if (x0 < -2 || y0 < -2 || x0 + S > W + 2 || y0 + S > H + 2) continue;
    const c = checkerScore(img, x0, y0, S);
    if (!best || c > best.c) best = { x0, y0, S, c };
  }
  // fine-tune to the pixel: the 9 grid lines should sit exactly on the strongest edges
  const tune = (g, p0, S0) => {
    const at = x => { x = Math.round(x); return x >= 0 && x < g.length ? g[x] : 0; };
    let b2 = { s: -1 };
    for (let S2 = S0 - 4; S2 <= S0 + 4; S2++) for (let p = p0 - 6; p <= p0 + 6; p++) {
      let s = 0; for (let k = 1; k < 8; k++) s += at(p + k * S2 / 8);
      if (s > b2.s) b2 = { s, p, S: S2 };
    }
    return b2;
  };
  const tx = tune(gx, best.x0, best.S), ty = tune(gy, best.y0, best.S);
  return { x0: tx.p, y0: ty.p, S: (tx.S + ty.S) / 2, c: best.c, score: Math.min(bx.score, by.score) };
}

// ---------- step 2 and 3: one square ----------
// Works on the square's pixels: the background colour comes from its edge, anything clearly different is
// piece, and holes inside the piece are filled so white and black pieces give the same outline.
export function analyseSquare(img, sx, sy, q) {
  const N = 48, { width: W, height: H, data: d } = img, px = new Float32Array(N * N * 3), L = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = Math.min(W - 1, Math.max(0, Math.round(sx + q * 0.07 + (i + 0.5) * q * 0.86 / N))), y = Math.min(H - 1, Math.max(0, Math.round(sy + q * 0.07 + (j + 0.5) * q * 0.86 / N)));
    const o = (y * W + x) * 4, k = j * N + i;
    px[k * 3] = d[o]; px[k * 3 + 1] = d[o + 1]; px[k * 3 + 2] = d[o + 2]; L[k] = luma(d, o);
  }
  // background: median colour of a thin ring 2-4 px in from the edge
  const ring = [];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const e = Math.min(i, j, N - 1 - i, N - 1 - j); if (e >= 2 && e <= 4) ring.push(j * N + i); }
  const med = c => { const v = ring.map(k => px[k * 3 + c]).sort((a, b) => a - b); return v[v.length >> 1]; };
  const bg = [med(0), med(1), med(2)];
  let rs = 0; for (const k of ring) rs += (L[k] - (0.299 * bg[0] + 0.587 * bg[1] + 0.114 * bg[2])) ** 2;
  const ringStd = Math.sqrt(rs / ring.length);
  const diff = new Uint8Array(N * N);
  for (let k = 0; k < N * N; k++) { const dr = px[k * 3] - bg[0], dg = px[k * 3 + 1] - bg[1], db = px[k * 3 + 2] - bg[2]; diff[k] = dr * dr + dg * dg + db * db > 38 * 38 ? 1 : 0; }
  // outside = background pixels reachable from the edge; everything else is the piece's silhouette
  const out = new Uint8Array(N * N), stack = [];
  for (let i = 0; i < N; i++) for (const k of [i, (N - 1) * N + i, i * N, i * N + N - 1]) if (!diff[k] && !out[k]) { out[k] = 1; stack.push(k); }
  while (stack.length) {
    const k = stack.pop(), x = k % N, y = (k / N) | 0;
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const xx = x + a, yy = y + b; if (xx < 0 || yy < 0 || xx >= N || yy >= N) continue; const kk = yy * N + xx; if (!out[kk] && !diff[kk]) { out[kk] = 1; stack.push(kk); } }
  }
  // keep only the biggest connected shape: coordinate letters in a corner are separate, smaller shapes
  const lab = new Int32Array(N * N); let best = 0, bestN = 0, id = 0;
  for (let k0 = 0; k0 < N * N; k0++) {
    if (out[k0] || lab[k0]) continue;
    id++; let cnt = 0; const st2 = [k0]; lab[k0] = id;
    while (st2.length) {
      const k = st2.pop(); cnt++; const x = k % N, y = (k / N) | 0;
      for (const [a2, b2] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const xx = x + a2, yy = y + b2; if (xx < 0 || yy < 0 || xx >= N || yy >= N) continue; const kk = yy * N + xx; if (!out[kk] && !lab[kk]) { lab[kk] = id; st2.push(kk); } }
    }
    if (cnt > bestN) { bestN = cnt; best = id; }
  }
  for (let k = 0; k < N * N; k++) if (!out[k] && lab[k] !== best) out[k] = 1;
  let area = 0, x1 = N, y1 = N, x2 = -1, y2 = -1; const lum = [];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const k = y * N + x; if (out[k]) continue;
    area++; if (x < x1) x1 = x; if (x > x2) x2 = x; if (y < y1) y1 = y; if (y > y2) y2 = y;
    lum.push(L[k]);
  }
  lum.sort((a2, b2) => a2 - b2);
  const pieceL = lum.length ? lum[Math.floor(lum.length * 0.6)] : 0;   // a bit above the median: outlines are thin
  const whiteFrac = lum.length ? lum.filter(v => v > 190).length / lum.length : 0;   // white pieces have real white fill
  const bgL = 0.299 * bg[0] + 0.587 * bg[1] + 0.114 * bg[2];
  if (area < N * N * 0.06 || x2 - x1 < N * 0.2 || y2 - y1 < N * 0.3) return { empty: true, bg, bgL };
  // outline on a 24x24 grid: crop to the piece, keep its shape, stand it on the bottom edge
  const w = x2 - x1 + 1, h = y2 - y1 + 1, s = Math.max(w, h), bits = new Uint8Array(G * G);
  const ox = x1 - (s - w) / 2, oy = y2 + 1 - s;
  for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
    const x = Math.floor(ox + (i + 0.5) * s / G), y = Math.floor(oy + (j + 0.5) * s / G);
    bits[j * G + i] = x >= 0 && y >= 0 && x < N && y < N && !out[y * N + x] ? 1 : 0;
  }
  return { empty: false, bg, bgL, ringStd, white: pieceL > 128 || whiteFrac > 0.3, pieceL, whiteFrac, bits, hRel: h / N, wRel: w / N, fill: area / (w * h) };
}

// ---------- matching against reference outlines ----------
let refs = null;
function loadRefs() {
  if (refs) return refs;
  refs = TEMPLATES.map(([type, set, hRel, wRel, b64]) => {
    const raw = atob(b64), bits = new Uint8Array(G * G);
    for (let i = 0; i < G * G; i++) bits[i] = (raw.charCodeAt(i >> 3) >> (7 - (i & 7))) & 1;
    return { type, set, hRel, wRel, bits };
  });
  return refs;
}
function iou(a, b) { let i = 0, u = 0; for (let k = 0; k < a.length; k++) { const x = a[k], y = b[k]; i += x & y; u += x | y; } return u ? i / u : 0; }
export function classify(sq) {
  const best = {}, bestSet = {};
  for (const r of loadRefs()) {
    const s = iou(sq.bits, r.bits) - 0.9 * Math.abs(sq.hRel - r.hRel) - 0.5 * Math.abs(sq.wRel - r.wRel);
    if (!(r.type in best) || s > best[r.type]) { best[r.type] = s; bestSet[r.type] = r.set.replace('-ball', ''); }
  }
  const ranked = Object.entries(best).sort((a, b) => b[1] - a[1]);
  const type = ranked[0][0], set = bestSet[type];
  // colour: compare with how white and black versions of this piece look in the closest matching set
  const st = COLSTATS[set] && COLSTATS[set][type], v = sq.pieceL / 255 + sq.whiteFrac;
  const white = st ? Math.abs(v - st[0]) < Math.abs(v - st[1]) : sq.white;
  const colMargin = st ? Math.abs(Math.abs(v - st[0]) - Math.abs(v - st[1])) : 1;
  return { type, white, colMargin, score: ranked[0][1], margin: ranked[0][1] - (ranked[1] ? ranked[1][1] : 0) };
}

// ---------- step 4: the whole position ----------
export async function readPosition(source) {
  const bmp = source instanceof Blob ? await createImageBitmap(source) : source;
  const scale = Math.min(1, 900 / Math.max(bmp.width, bmp.height));
  const W = Math.max(1, Math.round(bmp.width * scale)), H = Math.max(1, Math.round(bmp.height * scale));
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(bmp, 0, 0, W, H);
  const img = x.getImageData(0, 0, W, H);
  const b = findBoard(img);
  if (!b || b.score < 1.6 || b.c < 44) return { found: false };
  const q = b.S / 8, grid = [], flags = [];
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
    const sq = analyseSquare(img, b.x0 + f * q, b.y0 + r * q, q);
    if (!sq.empty) {
      const k = classify(sq); sq.type = k.type; sq.white = k.white; sq.conf = k.score; sq.margin = k.margin; sq.colMargin = k.colMargin;
      // Something is there but it does not look like any chess piece (texture, a caption, a grid line):
      // call the square empty, and outline it if it was a close call.
      if (k.score < 0.3 || sq.fill < 0.2) { sq.empty = true; sq.unsure = k.score > 0.1 || sq.fill > 0.3; }
    }
    grid.push(sq);
  }
  // which way up: White's pieces mostly sit on the lower half in the usual view
  let wr = 0, wn = 0, br = 0, bn = 0;
  grid.forEach((s, i) => { if (s.empty) return; const r = (i / 8) | 0; if (s.white) { wr += r; wn++; } else { br += r; bn++; } });
  const flipped = wn && bn ? wr / wn < br / bn : false;
  const at = (r, f) => flipped ? grid[(7 - r) * 8 + (7 - f)] : grid[r * 8 + f];   // r = 0 is rank 8
  const board = [];
  for (let r = 0; r < 8; r++) { const row = []; for (let f = 0; f < 8; f++) { const s = at(r, f); row.push(s.empty ? null : (s.white ? 'w' : 'b') + s.type); if (s.unsure || (s.ringStd > 85 && (s.empty || s.conf < 0.7)) || (!s.empty && (s.conf < 0.55 || s.margin < 0.03 || s.colMargin < 0.08))) flags.push('abcdefgh'[f] + (8 - r)); } board.push(row); }
  // last-move highlight: squares whose background is off from the usual light/dark colour
  const lights = [], darks = [];
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) ((r + f) % 2 ? darks : lights).push(at(r, f).bg);
  const median = arr => [0, 1, 2].map(c => arr.map(v => v[c]).sort((a, b) => a - b)[arr.length >> 1]);
  const ml = median(lights), md = median(darks), hl = [];
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
    const s = at(r, f), m = (r + f) % 2 ? md : ml, dd = Math.hypot(s.bg[0] - m[0], s.bg[1] - m[1], s.bg[2] - m[2]);
    if (dd > 30) hl.push({ r, f, s });
  }
  let turn = null;
  if (hl.length === 2) { const occ = hl.filter(h => !h.s.empty); if (occ.length === 1) turn = occ[0].s.white ? 'b' : 'w'; }
  return { found: true, board, flags, turn, flipped, box: { x: b.x0 / scale, y: b.y0 / scale, size: b.S / scale } };
}
