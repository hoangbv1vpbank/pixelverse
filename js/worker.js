import { applyStyle } from './fx.js';

const AI = '../ai/', SIZE = { 'ort-wasm-simd-threaded.wasm': 14848852, 'anime.onnx': 4301408 };
let session, ort;

async function load(files, onProgress) {
  const total = files.reduce((s, f) => s + SIZE[f], 0); let got = 0;
  return Promise.all(files.map(async f => {
    const res = await fetch(new URL(AI + f, import.meta.url));
    if (!res.ok) throw new Error('download');
    const rd = res.body.getReader(), parts = [];
    for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; onProgress(Math.min(1, got / total)); }
    return new Uint8Array(await new Blob(parts).arrayBuffer());
  }));
}

async function anime(im, strength, threads, progress) {
  if (!session) {
    const [wasm, model] = await load(['ort-wasm-simd-threaded.wasm', 'anime.onnx'], v => progress('load', v));
    ort = await import('../ai/ort.wasm.min.mjs');
    ort.env.wasm.wasmPaths = new URL(AI, import.meta.url).href;
    ort.env.wasm.wasmBinary = wasm.buffer;
    ort.env.wasm.numThreads = threads;
    ort.env.wasm.initTimeout = 20000;
    session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
  }
  progress('run', 0);
  const { width: w, height: h, data: d } = im, n = w * h, x = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) x[c * n + i] = d[i * 4 + c] / 127.5 - 1;
  const { y } = await session.run({ x: new ort.Tensor('float32', x, [1, 3, h, w]) });
  const o = new Uint8ClampedArray(n * 4), a = [.65, .85, 1][strength];
  for (let i = 0; i < n; i++) {
    const p = [0, 1, 2].map(c => (y.data[c * n + i] + 1) * 127.5), l = p[0] * .299 + p[1] * .587 + p[2] * .114;
    for (let c = 0; c < 3; c++) o[i * 4 + c] = d[i * 4 + c] * (1 - a) + (l + (p[c] - l) * 1.12) * a;
    o[i * 4 + 3] = 255;
  }
  return new ImageData(o, w, h);
}

onmessage = async ({ data: m }) => {
  try {
    const out = m.style === 'anime'
      ? await anime(m.im, m.strength, m.threads, (stage, value) => postMessage({ id: m.id, stage, value }))
      : applyStyle(m.im, m.style, m.strength);
    postMessage({ id: m.id, out }, [out.data.buffer]);
  } catch (e) { postMessage({ id: m.id, error: String(e && e.message || e) }); }
};
