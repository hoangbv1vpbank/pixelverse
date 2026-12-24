// Thuật toán đổi phong cách, chạy hoàn toàn trên máy.
const clamp = v => v < 0 ? 0 : v > 255 ? 255 : v;

function gray(d, n) {
  const g = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) g[i] = (d[j] * .299 + d[j + 1] * .587 + d[j + 2] * .114) / 255;
  return g;
}

function blur(src, w, h, sigma) {
  const r = Math.max(1, Math.ceil(sigma * 2.5)), k = new Float32Array(r * 2 + 1);
  let s = 0;
  for (let i = -r; i <= r; i++) s += k[i + r] = Math.exp(-i * i / (2 * sigma * sigma));
  for (let i = 0; i < k.length; i++) k[i] /= s;
  const t = new Float32Array(w * h), o = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = 0;
    for (let i = -r; i <= r; i++) { const q = x + i; v += k[i + r] * src[y * w + (q < 0 ? 0 : q >= w ? w - 1 : q)]; }
    t[y * w + x] = v;
  }
  for (let i = -r; i <= r; i++) {
    const f = k[i + r];
    for (let y = 0; y < h; y++) {
      const q = y + i, a = (q < 0 ? 0 : q >= h ? h - 1 : q) * w, b = y * w;
      for (let x = 0; x < w; x++) o[b + x] += f * t[a + x];
    }
  }
  return o;
}

// Bộ lọc Kuwahara: gộp chi tiết nhỏ thành mảng màu phẳng, giữ nguyên đường biên.
function kuwahara(d, w, h, r) {
  const W = w + 1, S = [0, 1, 2, 3].map(() => new Float64Array(W * (h + 1)));
  const [R, G, B, Q] = S;
  for (let y = 0; y < h; y++) {
    let a = 0, b = 0, c = 0, q = 0;
    for (let x = 0; x < w; x++) {
      const j = (y * w + x) * 4, l = d[j] * .299 + d[j + 1] * .587 + d[j + 2] * .114;
      a += d[j]; b += d[j + 1]; c += d[j + 2]; q += l * l;
      const o = (y + 1) * W + x + 1, u = o - W;
      R[o] = R[u] + a; G[o] = G[u] + b; B[o] = B[u] + c; Q[o] = Q[u] + q;
    }
  }
  const out = new Uint8ClampedArray(d.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let best = Infinity, br = 0, bg = 0, bb = 0;
    for (let k = 0; k < 4; k++) {
      const x0 = k & 1 ? x : Math.max(0, x - r), x1 = k & 1 ? Math.min(w, x + r + 1) : x + 1;
      const y0 = k & 2 ? y : Math.max(0, y - r), y1 = k & 2 ? Math.min(h, y + r + 1) : y + 1;
      const n = (x1 - x0) * (y1 - y0), A = y0 * W, Z = y1 * W;
      const mr = (R[Z + x1] - R[Z + x0] - R[A + x1] + R[A + x0]) / n;
      const mg = (G[Z + x1] - G[Z + x0] - G[A + x1] + G[A + x0]) / n;
      const mb = (B[Z + x1] - B[Z + x0] - B[A + x1] + B[A + x0]) / n;
      const l = mr * .299 + mg * .587 + mb * .114;
      const v = (Q[Z + x1] - Q[Z + x0] - Q[A + x1] + Q[A + x0]) / n - l * l;
      if (v < best) { best = v; br = mr; bg = mg; bb = mb; }
    }
    const j = (y * w + x) * 4;
    out[j] = br; out[j + 1] = bg; out[j + 2] = bb; out[j + 3] = 255;
  }
  return out;
}

// Nét vẽ: 1 = nền, 0 = mực.
function lines(g, w, h, sigma, tau, eps, phi) {
  const a = blur(g, w, h, sigma), b = blur(g, w, h, sigma * 1.6), o = new Float32Array(w * h);
  for (let i = 0; i < o.length; i++) { const v = a[i] - tau * b[i]; o[i] = v > eps ? 1 : Math.max(0, 1 + Math.tanh(phi * (v - eps))); }
  return o;
}

function saturate(d, s) {
  for (let j = 0; j < d.length; j += 4) {
    const l = d[j] * .299 + d[j + 1] * .587 + d[j + 2] * .114;
    d[j] = l + (d[j] - l) * s; d[j + 1] = l + (d[j + 1] - l) * s; d[j + 2] = l + (d[j + 2] - l) * s;
  }
}

function posterize(d, levels, soft) {
  const lut = new Float32Array(256), st = 255 / levels;
  for (let i = 0; i < 256; i++) { const c = (Math.floor(i / st) + .5) * st; lut[i] = c + st / 2 * Math.tanh((i - c) / st * soft); }
  for (let j = 0; j < d.length; j += 4) {
    const l = d[j] * .299 + d[j + 1] * .587 + d[j + 2] * .114, f = (lut[l | 0] + 4) / (l + 4);
    d[j] *= f; d[j + 1] *= f; d[j + 2] *= f;
  }
}

function ink(d, e, col) {
  for (let i = 0, j = 0; i < e.length; i++, j += 4) for (let c = 0; c < 3; c++) d[j + c] = col[c] + (d[j + c] - col[c]) * e[i];
}

function vignette(d, w, h, amt) {
  for (let y = 0, j = 0; y < h; y++) for (let x = 0; x < w; x++, j += 4) {
    const u = x / w * 2 - 1, v = y / h * 2 - 1, f = 1 - amt * Math.max(0, (u * u + v * v) - .5);
    d[j] *= f; d[j + 1] *= f; d[j + 2] *= f;
  }
}

function cartoon(im, k, s) {
  const { width: w, height: h } = im;
  let d = kuwahara(im.data, w, h, Math.max(1, Math.round([3, 5, 7][k] * s)));
  d = kuwahara(d, w, h, Math.max(1, Math.round([2, 3, 5][k] * s)));
  const e = lines(gray(d, w * h), w, h, Math.max(.6, 1.5 * s), .98, 0, [45, 80, 140][k]);
  posterize(d, [9, 7, 5][k], 2.5); saturate(d, [1.25, 1.4, 1.55][k]); ink(d, e, [28, 20, 30]);
  return new ImageData(d, w, h);
}

function game(im, k, s) {
  const { width: w, height: h } = im;
  let d = kuwahara(im.data, w, h, Math.max(1, Math.round([4, 6, 8][k] * s)));
  const e = lines(gray(d, w * h), w, h, Math.max(.7, 2 * s), .985, .002, [60, 110, 180][k]);
  const c = [1.15, 1.25, 1.35][k];
  for (let j = 0; j < d.length; j += 4) for (let q = 0; q < 3; q++) d[j + q] = (d[j + q] - 128) * c + 130;
  posterize(d, [6, 5, 4][k], 1.2);
  saturate(d, 1.3);
  for (let j = 0; j < d.length; j += 4) { // vùng tối ngả xanh, vùng sáng ngả cam
    const t = (d[j] * .299 + d[j + 1] * .587 + d[j + 2] * .114) / 255 - .5;
    d[j] += t * 46; d[j + 1] += 3; d[j + 2] -= t * 46;
  }
  ink(d, e, [8, 10, 20]); vignette(d, w, h, .35);
  return new ImageData(d, w, h);
}

function fantasy(im, k, s) {
  const { width: w, height: h } = im, n = w * h;
  const d = kuwahara(im.data, w, h, Math.max(1, Math.round([3, 4, 6][k] * s)));
  const sig = Math.max(2, 14 * s), glow = [0, 1, 2].map(c => {
    const p = new Float32Array(n);
    for (let i = 0, j = c; i < n; i++, j += 4) { const v = d[j] / 255; p[i] = v * v; }
    return blur(p, w, h, sig);
  });
  const amt = [.45, .65, .9][k];
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    for (let c = 0; c < 3; c++) d[j + c] = 255 * (1 - (1 - d[j + c] / 255) * (1 - glow[c][i] * amt));
    const l = (d[j] * .299 + d[j + 1] * .587 + d[j + 2] * .114) / 255, sh = 1 - l;
    d[j] = (d[j] - 128) * 1.12 + 122 + l * 14 + sh * 10; d[j + 1] = (d[j + 1] - 128) * 1.12 + 118; d[j + 2] = (d[j + 2] - 128) * 1.08 + 122 + sh * 38 - l * 8;
  }
  saturate(d, 1.25); vignette(d, w, h, .4);
  let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (let p = 0; p < [25, 45, 80][k]; p++) { // hạt sáng
    const cx = rnd() * w, cy = rnd() * h, r = (2 + rnd() * rnd() * 14) * s + 1, a = .35 + rnd() * .5;
    for (let y = Math.max(0, cy - r | 0); y < Math.min(h, cy + r); y++) for (let x = Math.max(0, cx - r | 0); x < Math.min(w, cx + r); x++) {
      const q = 1 - Math.hypot(x - cx, y - cy) / r; if (q <= 0) continue;
      const j = (y * w + x) * 4, f = q * q * a;
      d[j] += (255 - d[j]) * f; d[j + 1] += (232 - d[j + 1]) * f; d[j + 2] += (170 - d[j + 2]) * f;
    }
  }
  return new ImageData(d, w, h);
}

function manga(im, k, s) {
  const { width: w, height: h } = im, d = kuwahara(im.data, w, h, Math.max(1, Math.round(2 * s)));
  const g = gray(d, w * h), e = lines(g, w, h, Math.max(.6, 1.4 * s), .98, 0, [70, 120, 200][k]);
  // Cân lại sáng tối theo từng ảnh
  const hist = new Uint32Array(256); for (const v of g) hist[Math.min(255, v * 255 | 0)]++;
  let lo = 0, hi = 255, c = 0; while (c < g.length * .03) c += hist[lo++]; c = 0; while (c < g.length * .03) c += hist[hi--];
  const span = Math.max(30, hi - lo), cell = Math.max(3, [5, 7, 9][k] * s), out = new Uint8ClampedArray(d.length);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    const t = Math.pow(Math.min(1, Math.max(0, (g[i] * 255 - lo) / span)), .8);
    let v = 1;
    if (t < .2) v = 0;
    else if (t < .72) {
      const u = (x + y) * .7071 / cell, q = (x - y) * .7071 / cell;
      const r = Math.sqrt((.76 - t) / Math.PI) * 1.02, dist = Math.hypot(u - Math.floor(u) - .5, q - Math.floor(q) - .5);
      v = Math.min(1, Math.max(0, (dist - r) * cell + .5));
    }
    v = Math.min(v, e[i]); if (t < .2 && e[i] < .5) v = .0;
    const j = i * 4; out[j] = out[j + 1] = out[j + 2] = 12 + v * 243; out[j + 3] = 255;
  }
  return new ImageData(out, w, h);
}

function pixel(im, k) {
  const { width: w, height: h, data: d } = im, long = [176, 120, 76][k], f = Math.min(1, long / Math.max(w, h));
  const pw = Math.max(1, Math.round(w * f)), ph = Math.max(1, Math.round(h * f)), px = [];
  for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
    const x0 = x * w / pw | 0, x1 = Math.max(x0 + 1, (x + 1) * w / pw | 0), y0 = y * h / ph | 0, y1 = Math.max(y0 + 1, (y + 1) * h / ph | 0);
    let r = 0, g = 0, b = 0, n = 0;
    for (let v = y0; v < y1; v++) for (let u = x0; u < x1; u++) { const j = (v * w + u) * 4; r += d[j]; g += d[j + 1]; b += d[j + 2]; n++; }
    r /= n; g /= n; b /= n; const l = r * .299 + g * .587 + b * .114;
    px.push([r, g, b].map(c => clamp((l + (c - l) * 1.4 - 128) * 1.15 + 130)));
  }
  let boxes = [px.slice()]; const N = [40, 28, 18][k];
  while (boxes.length < N) { // bảng màu theo median cut
    let bi = -1, bc = 0, bs = 0;
    boxes.forEach((b, i) => { if (b.length < 2) return; for (let c = 0; c < 3; c++) { let lo = 255, hi = 0; for (const p of b) { if (p[c] < lo) lo = p[c]; if (p[c] > hi) hi = p[c]; } const sc = (hi - lo) * Math.pow(b.length, .35); if (sc > bs) { bs = sc; bi = i; bc = c; } } });
    if (bi < 0) break;
    const b = boxes[bi].sort((p, q) => p[bc] - q[bc]), m = b.length >> 1;
    boxes.splice(bi, 1, b.slice(0, m), b.slice(m));
  }
  const pal = boxes.map(b => [0, 1, 2].map(c => b.reduce((s, p) => s + p[c], 0) / b.length));
  const bay = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  const sc = Math.max(1, Math.round(Math.max(w, h) / Math.max(pw, ph))), out = new ImageData(pw * sc, ph * sc), o32 = new Uint32Array(out.data.buffer);
  px.forEach((p, i) => {
    const x = i % pw, y = i / pw | 0, t = (bay[(y & 3) * 4 + (x & 3)] / 15 - .5) * 14;
    let b = 0, bd = Infinity;
    pal.forEach((q, m) => { const e = 2 * (p[0] + t - q[0]) ** 2 + 4 * (p[1] + t - q[1]) ** 2 + 3 * (p[2] + t - q[2]) ** 2; if (e < bd) { bd = e; b = m; } });
    const q = pal[b], c = (255 << 24 | Math.round(q[2]) << 16 | Math.round(q[1]) << 8 | Math.round(q[0])) >>> 0;
    for (let v = 0; v < sc; v++) o32.fill(c, (y * sc + v) * pw * sc + x * sc, (y * sc + v) * pw * sc + (x + 1) * sc);
  });
  return out;
}

const STYLES = { cartoon, game, fantasy, manga, pixel };
export function applyStyle(im, style, strength = 1) {
  return STYLES[style](im, strength, Math.max(im.width, im.height) / 1280);
}

// ---- Chỉnh sửa ảnh ----
export const FILTERS = {
  none: null,
  vivid: { sat: 1.35, m: [1.06, 0, 0, -4, 0, 1.06, 0, -4, 0, 0, 1.06, -4] },
  warm: { sat: 1.08, m: [1.08, .02, 0, 6, 0, 1.01, 0, 2, 0, 0, .88, 0] },
  cool: { sat: 1.02, m: [.9, 0, 0, 0, 0, 1, .02, 2, 0, .02, 1.1, 8] },
  vintage: { sat: .75, m: [.92, .08, 0, 22, .02, .88, .02, 16, 0, .06, .74, 26] },
  film: { sat: .88, m: [1.12, 0, 0, -8, 0, 1.08, 0, -6, 0, .04, 1.0, 6] },
  mono: { sat: 0, m: [1.12, 0, 0, -10, 0, 1.12, 0, -10, 0, 0, 1.12, -10] },
};

export function adjust(im, p) {
  const { width: w, height: h, data: d } = im, F = FILTERS[p.filter] || null;
  const c = Math.pow(2, p.contrast / 100), b = p.bright * .9, sat = (1 + p.sat / 100) * (F ? F.sat : 1), m = F && F.m;
  const mk = off => { const t = new Float32Array(256); for (let i = 0; i < 256; i++) t[i] = clamp((i + b + off - 128) * c + 128); return t; };
  const LR = mk(p.warm * .35), LG = mk(p.warm * .06), LB = mk(-p.warm * .35);
  for (let j = 0; j < d.length; j += 4) {
    let r = LR[d[j]], g = LG[d[j + 1]], u = LB[d[j + 2]];
    const l = r * .299 + g * .587 + u * .114; r = l + (r - l) * sat; g = l + (g - l) * sat; u = l + (u - l) * sat;
    if (m) { const R = r, G = g; r = R * m[0] + G * m[1] + u * m[2] + m[3]; g = R * m[4] + G * m[5] + u * m[6] + m[7]; u = R * m[8] + G * m[9] + u * m[10] + m[11]; }
    d[j] = r; d[j + 1] = g; d[j + 2] = u;
  }
  if (p.sharp > 0) {
    const s = d.slice(), a = p.sharp / 100 * .9;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const j = (y * w + x) * 4;
      for (let q = j; q < j + 3; q++) d[q] = s[q] + a * (4 * s[q] - s[q - 4] - s[q + 4] - s[q - w * 4] - s[q + w * 4]);
    }
  }
  return im;
}
