import { applyStyle } from './fx.js';

const AI = '../ai/', WASM = 'ort-wasm-simd-threaded.wasm', SIZE = { [WASM]: 14848852, 'anime.onnx': 2957953, 'toon3d.onnx': 2958168, 'face.onnx': 1257907 };
const NEED = { anime: ['anime.onnx'], c3d: ['toon3d.onnx'], chibi: ['anime.onnx', 'face.onnx'] };
const sessions = {}; let ort;

async function load(files, onProgress) {
  const total = files.reduce((s, f) => s + SIZE[f], 0); let got = 0;
  return Promise.all(files.map(async f => {
    const res = await fetch(new URL(AI + f, import.meta.url));
    if (!res.ok) throw new Error('download');
    const rd = res.body.getReader(), parts = [];
    for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; onProgress(Math.min(got, total) / 1e6, total / 1e6); }
    return new Uint8Array(await new Blob(parts).arrayBuffer());
  }));
}

async function prepare(style, threads, progress) {
  const models = NEED[style].filter(f => !sessions[f]), files = [...(ort ? [] : [WASM]), ...models];
  if (!files.length) return;
  const data = await load(files, (a, b) => progress('load', [a, b]));
  if (!ort) {
    const o = await import('../ai/ort.wasm.min.mjs');
    Object.assign(o.env.wasm, { wasmPaths: new URL(AI, import.meta.url).href, wasmBinary: data.shift().buffer, numThreads: threads, initTimeout: 20000 });
    ort = o;
  }
  for (const [i, f] of models.entries()) sessions[f] = await ort.InferenceSession.create(data[i], { executionProviders: ['wasm'] });
}

const resize = (im, w, h) => {
  const a = new OffscreenCanvas(im.width, im.height); a.getContext('2d').putImageData(im, 0, 0);
  const b = new OffscreenCanvas(w, h), g = b.getContext('2d'); g.drawImage(a, 0, 0, w, h); return g.getImageData(0, 0, w, h);
};

async function findFaces(im) {
  const W = 320, H = 240, d = resize(im, W, H).data, n = W * H, x = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) x[c * n + i] = (d[i * 4 + c] - 127) / 128;
  const { scores, boxes } = await sessions['face.onnx'].run({ input: new ort.Tensor('float32', x, [1, 3, H, W]) });
  const all = [];
  for (let i = 0; i < scores.dims[1]; i++) if (scores.data[i * 2 + 1] > .75) { const [a, b, c, e] = boxes.data.subarray(i * 4, i * 4 + 4); all.push({ s: scores.data[i * 2 + 1], a: a * im.width, b: b * im.height, c: c * im.width, e: e * im.height }); }
  const keep = [];
  for (const f of all.sort((p, q) => q.s - p.s)) { // bỏ các khung trùng nhau
    const hit = keep.some(k => { const w = Math.min(k.c, f.c) - Math.max(k.a, f.a), h = Math.min(k.e, f.e) - Math.max(k.b, f.b); return w > 0 && h > 0 && w * h > .3 * Math.min((k.c - k.a) * (k.e - k.b), (f.c - f.a) * (f.e - f.b)); });
    if (!hit) keep.push(f);
  }
  return keep.slice(0, 6);
}

// Phóng to vùng tròn quanh (cx, cy); biên ngoài bán kính R giữ nguyên.
function bulge(src, w, h, cx, cy, R, k, flat) {
  const out = src.slice();
  for (let y = Math.max(0, cy - R | 0); y < Math.min(h, cy + R); y++) for (let x = Math.max(0, cx - R | 0); x < Math.min(w, cx + R); x++) {
    const dx = x - cx, dy = y - cy, r = Math.hypot(dx, dy) / R; if (r >= 1) continue;
    const t = Math.min(1, Math.max(0, (r - flat) / (1 - flat))), m = 1 / k + (1 - 1 / k) * t * t * (3 - 2 * t);
    const u = Math.min(w - 1.001, Math.max(0, cx + dx * m)), v = Math.min(h - 1.001, Math.max(0, cy + dy * m)), x0 = u | 0, y0 = v | 0, p = u - x0, q = v - y0, j = (y0 * w + x0) * 4, o = (y * w + x) * 4;
    for (let c = 0; c < 3; c++) out[o + c] = (src[j + c] * (1 - p) + src[j + 4 + c] * p) * (1 - q) + (src[j + w * 4 + c] * (1 - p) + src[j + w * 4 + 4 + c] * p) * q;
  }
  return out;
}
// Chibi: mắt to hơn, đầu to hơn, thân thu gọn quanh đầu.
function chibi(d, w, h, faces, k) {
  for (const f of faces) {
    const fw = f.c - f.a, fh = f.e - f.b, big = Math.max(fw, fh);
    for (const e of [.3, .7]) d = bulge(d, w, h, f.a + fw * e, f.b + fh * .42, big * .27, 1.35, .3);
    const top = Math.max(0, f.b - fh * .45), cy = Math.min((f.b + f.e) / 2 - big * .1, Math.max(f.b, top * k / (k - 1))); // đầu sát mép trên thì phóng xuống dưới
    d = bulge(d, w, h, (f.a + f.c) / 2, cy, big * 2.6, k, .28);
  }
  return d;
}

async function ai(im, style, strength, threads, progress) {
  await prepare(style, threads, progress);
  progress('run');
  const faces = style === 'chibi' ? await findFaces(im) : null;
  if (faces && !faces.length) throw new Error('noface');
  const { width: w, height: h, data: d } = im, n = w * h, x = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { x[i * 3] = d[i * 4 + 2]; x[i * 3 + 1] = d[i * 4 + 1]; x[i * 3 + 2] = d[i * 4]; }
  const y = Object.values(await sessions[NEED[style][0]].run({ 'input_image:0': new ort.Tensor('float32', x, [h, w, 3]) }))[0].data;
  const o = new Uint8ClampedArray(n * 4), a = style === 'chibi' ? 1 : [.6, .85, 1][strength], sat = style === 'c3d' ? 1.05 : 1.18;
  for (let i = 0; i < n; i++) {
    const p = [y[i * 3 + 2], y[i * 3 + 1], y[i * 3]], l = p[0] * .299 + p[1] * .587 + p[2] * .114;
    for (let c = 0; c < 3; c++) o[i * 4 + c] = d[i * 4 + c] * (1 - a) + (l + (p[c] - l) * sat) * a;
    o[i * 4 + 3] = 255;
  }
  return new ImageData(faces ? chibi(o, w, h, faces, [1.35, 1.6, 1.85][strength]) : o, w, h);
}

onmessage = async ({ data: m }) => {
  try {
    const out = NEED[m.style]
      ? await ai(m.im, m.style, m.strength, m.threads, (stage, value) => postMessage({ id: m.id, stage, value }))
      : applyStyle(m.im, m.style, m.strength);
    postMessage({ id: m.id, out }, [out.data.buffer]);
  } catch (e) { postMessage({ id: m.id, error: String(e && e.message || e) }); }
};
