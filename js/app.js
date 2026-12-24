import { FILTERS, adjust } from './fx.js';
import { addImage, allImages, removeImage } from './db.js';
import { generate, translate, isVietnamese } from './horde.js';

const $ = id => document.getElementById(id);
let store; try { store = self.localStorage; store.getItem('x'); } catch { store = {}; } // mở từ file tải về thì trình duyệt có thể chặn
const iOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const NEG = 'text, watermark, signature, blurry, lowres, deformed, bad anatomy, extra limbs, extra fingers, nsfw, nudity';
// Chỉ dùng model nhẹ: máy tình nguyện nhận nhanh hơn nhiều so với SDXL.
const GEN = ['Dreamshaper', 'Deliberate', 'Deliberate 3.0', 'stable_diffusion'];
const ANI = ['Counterfeit', 'MeinaMix', 'ToonYou', 'Anything v5', 'Anything Diffusion'];
const S = {
  cartoon: { name: 'Hoạt hình 2D', p: '2d cartoon illustration, clean bold outlines, flat vibrant colors', m: ['ToonYou', 'Comic-Diffusion', ...GEN] },
  c3d: { name: 'Hoạt hình 3D', ai: true, p: '3d animated movie character render, smooth stylized features, big expressive eyes, soft studio lighting, highly detailed 3d render', m: GEN },
  pixel: { name: 'Pixel Art', p: 'pixel art, 16-bit retro game sprite style, limited palette', m: ['AIO Pixel Art', ...GEN] },
  anime: { name: 'Anime', ai: true, p: 'anime style illustration, detailed anime key visual, beautiful lighting', m: ANI },
  manga: { name: 'Manga', p: 'black and white manga panel, ink lineart, screentone, monochrome', m: ANI },
  game: { name: 'Phong cách game', p: 'video game concept art, stylized character art, dramatic lighting, detailed', m: GEN },
  fantasy: { name: 'Fantasy', p: 'epic fantasy art, magical atmosphere, glowing light, intricate digital painting', m: GEN },
  chibi: { name: 'Chibi', ai: true, p: 'cute chibi character, big head, small body, huge sparkling eyes, kawaii, simple background', m: ANI },
};
const SHAPES = { square: ['Vuông', 576, 576], tall: ['Dọc', 512, 640], wide: ['Ngang', 640, 512] };

// ---- Tiện ích ----
let toastT;
function toast(t) { ($('result').open ? $('result') : document.body).append($('toast')); $('toast').textContent = t; $('toast').classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => $('toast').classList.remove('on'), 3200); }
function ask(title, text, yes, no = 'Để sau') {
  $('ask-title').textContent = title; $('ask-text').replaceChildren(...[].concat(text).map(t => typeof t === 'string' ? Object.assign(document.createElement('p'), { textContent: t }) : t));
  $('ask-yes').textContent = yes; $('ask-no').textContent = no; $('ask-no').hidden = !no; $('ask').showModal();
  return new Promise(ok => {
    const end = v => { $('ask').onclose = null; $('ask').close(); ok(v); };
    $('ask-yes').onclick = () => end(true); $('ask-no').onclick = () => end(false); $('ask').onclose = () => ok(false);
  });
}
function choices(box, items, value, on) {
  box.replaceChildren(...Object.entries(items).map(([k, label]) => {
    const b = document.createElement('button'); b.type = 'button'; b.dataset.k = k; b.textContent = label; b.setAttribute('aria-pressed', k === value);
    b.onclick = () => { press(box, k); on(k); }; return b;
  }));
}
const press = (box, k) => box.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b.dataset.k === k));
const cv = (w, h) => Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) });
const c2d = c => c.getContext('2d', { willReadFrequently: true });
const pixels = c => c2d(c).getImageData(0, 0, c.width, c.height);
const toBlob = (c, type = 'image/jpeg', q = .93) => new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('encode')), type, q));
function fit(src, max, mult = 1, min = 0) {
  const w = src.naturalWidth || src.width, h = src.naturalHeight || src.height, f = Math.max(min / Math.max(w, h), Math.min(1, max / Math.max(w, h)));
  const c = mult > 1 ? cv(Math.max(mult, Math.round(w * f / mult) * mult), Math.max(mult, Math.round(h * f / mult) * mult)) : cv(w * f, h * f);
  const g = c2d(c); g.imageSmoothingQuality = 'high'; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(src, 0, 0, c.width, c.height); return c;
}
const fromPixels = im => { const c = cv(im.width, im.height); c2d(c).putImageData(im, 0, 0); return c; };
async function readImage(blob) {
  const url = URL.createObjectURL(blob);
  try { const i = new Image(); i.src = url; await i.decode(); if (!i.naturalWidth) throw 0; return i; }
  catch { throw new Error('Không đọc được ảnh này. Bạn chọn ảnh JPG hoặc PNG khác nhé.'); }
  finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
function pickFile() {
  return new Promise(ok => { const f = $('file'); f.value = ''; f.onchange = () => ok(f.files[0]); f.click(); });
}

// ---- Màn hình chờ ----
let abort;
function busy(title, text = '', cancel) {
  $('busy-title').textContent = title; $('busy-text').textContent = text; bar(null);
  abort = cancel; $('busy-cancel').hidden = !cancel; if (!$('busy').open) $('busy').showModal();
}
function bar(v) { const b = document.querySelector('.bar'); b.classList.toggle('idle', v == null); b.firstChild.style.width = v == null ? '' : Math.round(v * 100) + '%'; }
$('busy').oncancel = e => { e.preventDefault(); abort?.(); };
$('busy-cancel').onclick = () => abort?.();
async function withBusy(title, text, fn) {
  const ac = new AbortController(); let lock;
  busy(title, text, () => ac.abort());
  try { lock = await navigator.wakeLock?.request('screen'); } catch { }
  try { return await fn(ac.signal); }
  catch (e) { if (e.name !== 'AbortError') { $('busy').close(); await ask('Chưa làm được', e.message || 'Có lỗi xảy ra. Bạn thử lại nhé.', 'Đã hiểu', ''); } }
  finally { if ($('busy').open) $('busy').close(); lock?.release?.().catch(() => { }); }
}

// ---- Bộ xử lý chạy nền ----
let worker, jobId = 0, threads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1; const jobs = new Map();
function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data: m }) => {
    const j = jobs.get(m.id); if (!j) return;
    if (m.stage) return j.progress?.(m.stage, m.value);
    jobs.delete(m.id); m.error ? j.no(new Error(m.error)) : j.ok(m.out);
  };
  worker.onerror = () => killWorker(new Error('worker'));
  return worker;
}
function killWorker(err) { worker?.terminate(); worker = null; for (const j of jobs.values()) j.no(err); jobs.clear(); }
function runStyle(im, style, strength, { progress, signal } = {}) {
  return new Promise((ok, no) => {
    const id = ++jobId; jobs.set(id, { ok, no, progress });
    signal?.addEventListener('abort', () => jobs.has(id) && killWorker(new DOMException('', 'AbortError')), { once: true });
    getWorker().postMessage({ id, im, style, strength, threads });
  });
}
async function runAI(src, style, strength, signal) {
  const mb = v => v.toFixed(0);
  const progress = (stage, v) => {
    if (stage === 'load') { bar(v[0] / v[1]); $('busy-title').textContent = 'Đang tải bộ vẽ ' + S[style].name; $('busy-text').textContent = `${mb(v[0])} / ${mb(v[1])} MB. Chỉ tải một lần, sau đó dùng được cả khi mất mạng.`; }
    else { bar(null); $('busy-title').textContent = 'AI đang vẽ lại ảnh'; $('busy-text').textContent = 'Chạy ngay trên điện thoại của bạn, thường mất vài giây.'; }
  };
  const go = () => runStyle(pixels(fit(src, 800, 32)), style, strength, { progress, signal });
  const explain = e => e.name === 'AbortError' ? e : e.message === 'noface' ? new Error('Không thấy khuôn mặt nào rõ trong ảnh. Chibi cần ảnh chụp người nhìn thẳng, đủ sáng.')
    : /download|fetch|network|load failed/i.test(e.message) ? new Error(`Chưa tải được bộ vẽ ${S[style].name}. Bạn kiểm tra mạng rồi thử lại.`) : null;
  try { return await go(); }
  catch (e) {
    if (explain(e)) throw explain(e);
    killWorker(e); threads = 1; // máy không hỗ trợ đa luồng: chạy lại một luồng
    try { return await go(); } catch (e2) { throw explain(e2) || new Error('Điện thoại này không đủ bộ nhớ để chạy phong cách này. Bạn đóng bớt ứng dụng hoặc chọn phong cách khác.'); }
  }
}

// ---- Điều hướng ----
const tabs = document.querySelectorAll('nav button');
function show(tab) {
  document.querySelectorAll('main').forEach(m => m.hidden = m.id !== 'view-' + tab);
  tabs.forEach(b => b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  scrollTo(0, 0); if (tab === 'library') drawLibrary(); if (tab === 'edit') placeCrop();
}
tabs.forEach(b => b.onclick = () => show(b.dataset.tab));

// ---- Kết quả ----
let res;
function showResult(r) {
  if (res) { URL.revokeObjectURL(res.url); if (res.before) URL.revokeObjectURL(res.beforeUrl); }
  res = r; r.url = URL.createObjectURL(r.blob); if (r.before) r.beforeUrl = URL.createObjectURL(r.before);
  $('result-title').textContent = r.title; $('result-img').src = r.url; $('result-note').textContent = r.note || ''; $('result-note').hidden = !r.note;
  $('compare').hidden = !r.before; $('r-again').hidden = !r.again; $('r-delete').hidden = !r.id; $('r-save').hidden = !!r.id;
  $('r-save').disabled = false; $('r-save').textContent = 'Lưu vào thư viện';
  if (!$('result').open) $('result').showModal(); $('result').scrollTop = 0;
}
$('result-close').onclick = () => $('result').close();
const peek = on => e => { e.preventDefault(); if (res.before) $('result-img').src = on ? res.beforeUrl : res.url; };
$('compare').onpointerdown = peek(true); for (const e of ['onpointerup', 'onpointerleave', 'onpointercancel']) $('compare')[e] = peek(false);
$('compare').oncontextmenu = e => e.preventDefault();
$('compare').onkeydown = e => (e.key === ' ' || e.key === 'Enter') && peek(true)(e); $('compare').onkeyup = peek(false);

$('r-download').onclick = async () => {
  const d = new Date(), z = n => String(n).padStart(2, '0');
  const name = `PixelVerse_${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}_${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}.${{ 'image/png': 'png', 'image/webp': 'webp' }[res.blob.type] || 'jpg'}`;
  const file = new File([res.blob], name, { type: res.blob.type });
  if (self.PixelVerseAndroid) { // bản APK: ghi thẳng vào thư mục ảnh
    const data = await new Promise((ok, no) => { const f = new FileReader(); f.onload = () => ok(f.result.split(',')[1]); f.onerror = no; f.readAsDataURL(res.blob); });
    return PixelVerseAndroid.save(data, name, res.blob.type) ? toast('Đã lưu vào Ảnh, album PixelVerse') : ask('Chưa tải được ảnh', 'Điện thoại không cho ghi ảnh. Bạn kiểm tra bộ nhớ còn trống rồi thử lại.', 'Đã hiểu', '');
  }
  if (iOS && navigator.canShare?.({ files: [file] })) { // iPhone: "Lưu hình ảnh" đưa thẳng vào app Ảnh
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = Object.assign(document.createElement('a'), { href: res.url, download: name }); document.body.append(a); a.click(); a.remove();
  toast('Đã tải ảnh về máy');
};
$('r-save').onclick = async () => {
  $('r-save').disabled = true;
  try {
    await addImage(res.blob, await toBlob(fit(await readImage(res.blob), 360), 'image/jpeg', .8), res.title);
    $('r-save').textContent = 'Đã lưu'; toast('Đã lưu vào thư viện');
  } catch (e) {
    $('r-save').disabled = false;
    ask('Chưa lưu được', e?.name === 'QuotaExceededError' ? 'Bộ nhớ dành cho app đã đầy. Bạn xóa bớt ảnh trong thư viện rồi lưu lại.' : 'Trình duyệt không cho lưu vào thư viện khi mở từ file xem trước hoặc ở chế độ ẩn danh. Bạn vẫn tải được ảnh về điện thoại.', 'Đã hiểu', '');
  }
};
$('r-again').onclick = () => { $('result').close(); res.again(); };
$('r-edit').onclick = async () => { const b = res.blob; $('result').close(); show('edit'); await openEdit(b); };
$('r-style').onclick = async () => { const b = res.blob; $('result').close(); show('style'); await openStyle(b); };
$('r-delete').onclick = async () => {
  if (!await ask('Xóa ảnh này?', 'Ảnh sẽ mất khỏi thư viện và không lấy lại được.', 'Xóa ảnh', 'Giữ lại')) return;
  await removeImage(res.id); $('result').close(); drawLibrary(); toast('Đã xóa ảnh');
};

// ---- 1. Tạo ảnh ----
let cStyle = store.cStyle in S ? store.cStyle : 'anime', shape = store.shape in SHAPES ? store.shape : 'square';
choices($('create-styles'), Object.fromEntries(Object.entries(S).map(([k, v]) => [k, v.name])), cStyle, k => store.cStyle = cStyle = k);
choices($('create-shape'), Object.fromEntries(Object.entries(SHAPES).map(([k, v]) => [k, v[0]])), shape, k => store.shape = shape = k);
$('prompt').value = store.prompt || ''; $('prompt').oninput = () => store.prompt = $('prompt').value;
const waitText = s => s.running ? 'Một máy AI đang vẽ ảnh của bạn.' : `Còn ${s.queue} lượt phía trước, chờ khoảng ${s.wait < 60 ? s.wait + ' giây' : Math.ceil(s.wait / 60) + ' phút'}. Bạn giữ app mở nhé.`;
const online = () => { if (!navigator.onLine) throw new Error('Chức năng này cần có mạng. Bạn bật Wi-Fi hoặc 4G rồi thử lại.'); };
async function english(text, signal) {
  if (!isVietnamese(text)) return text;
  $('busy-title').textContent = 'Đang dịch mô tả'; $('busy-text').textContent = 'AI vẽ hiểu tiếng Anh tốt hơn nên app dịch giúp bạn.';
  try { return await translate(text, signal) || text; } catch (e) { if (e.name === 'AbortError') throw e; return text; }
}
async function createImage() {
  const text = $('prompt').value.trim(), st = S[cStyle], [, width, height] = SHAPES[shape];
  if (!text) { $('prompt').focus(); return toast('Bạn viết vài chữ mô tả ảnh trước nhé'); }
  const r = await withBusy('Đang gửi mô tả', '', async signal => {
    online(); const en = await english(text, signal);
    $('busy-title').textContent = 'Đang tạo ảnh'; $('busy-text').textContent = 'Đang tìm máy AI rảnh.';
    const { blob } = await generate({ prompt: `(${en.replace(/[()]/g, ' ')}:1.25), ${st.p}`, negative: NEG, models: st.m, width, height }, s => $('busy-text').textContent = waitText(s), signal);
    return { blob: await toBlob(fit(await readImage(blob), 1152, 1, 1152)), en };
  });
  if (r) showResult({ blob: r.blob, title: st.name, note: (r.en !== text ? `AI đã hiểu là: ${r.en}` : isVietnamese(text) ? 'Chưa dịch được mô tả nên ảnh có thể lệch ý. Bạn thử tạo lại.' : ''), again: createImage });
}
$('create-go').onclick = createImage;

// ---- 2. Đổi phong cách ----
let sImg, sStyle = 'cartoon', strength = '1', thumbRun = 0;
$('style-pick').onclick = $('style-change').onclick = async () => openStyle(await pickFile());
async function openStyle(blob) {
  if (!blob) return;
  try { sImg = fit(await readImage(blob), 1280, 1, 1024); } catch (e) { return ask('Chưa mở được ảnh', e.message, 'Đã hiểu', ''); }
  const c = $('style-src'); c.width = sImg.width; c.height = sImg.height; c.getContext('2d').drawImage(sImg, 0, 0);
  $('style-pick').hidden = true; $('style-work').hidden = false; drawStyles();
}
function squareThumb(src, n) { const s = Math.min(src.width, src.height), c = cv(n, n); const g = c2d(c); g.imageSmoothingQuality = 'high'; g.drawImage(src, (src.width - s) / 2, (src.height - s) / 2, s, s, 0, 0, n, n); return c; }
function tile(k, name, src, badge) {
  const b = document.createElement('button'); b.type = 'button'; b.dataset.k = k; const c = cv(src.width, src.height); c.getContext('2d').drawImage(src, 0, 0);
  b.append(c, name); if (badge) b.append(Object.assign(document.createElement('em'), { textContent: badge })); return b;
}
async function drawStyles() {
  const run = ++thumbRun, small = squareThumb(sImg, 176), box = $('style-list');
  box.replaceChildren(...Object.entries(S).map(([k, v]) => { const b = tile(k, v.name, small, v.ai ? 'AI' : ''); b.onclick = () => selectStyle(k); return b; }));
  selectStyle(sStyle);
  for (const [k, v] of Object.entries(S)) {
    if (v.ai) continue;
    try { const o = fromPixels(await runStyle(pixels(small), k, 1)); if (run !== thumbRun) return; const c = box.querySelector(`[data-k=${k}] canvas`); const g = c.getContext('2d'); g.imageSmoothingEnabled = false; g.drawImage(o, 0, 0, c.width, c.height); } catch { return; }
  }
}
function selectStyle(k) {
  sStyle = k; press($('style-list'), k);
  $('style-note').textContent = 'Xử lý ngay trên điện thoại, ảnh không gửi đi đâu.' + (k === 'chibi' ? ' Chibi phóng to đầu và vẽ lại, cần ảnh thấy rõ mặt.' : '') + (S[k].ai ? ' Lần đầu cần tải khoảng 20 MB.' : ' Dùng được khi mất mạng.');
}
choices($('strength'), { 0: 'Nhẹ', 1: 'Vừa', 2: 'Mạnh' }, strength, k => strength = k);
async function processStyle() {
  const k = sStyle, st = S[k], lv = +strength;
  const r = await withBusy('Đang xử lý ảnh', st.name, async signal => {
    if (st.ai) { const a = fromPixels(await runAI(sImg, k, lv, signal)), o = cv(sImg.width, sImg.height), g = c2d(o); g.imageSmoothingQuality = 'high'; g.drawImage(a, 0, 0, o.width, o.height); return toBlob(o); }
    try { return await toBlob(fromPixels(await runStyle(pixels(sImg), k, lv, { signal })), k === 'pixel' ? 'image/png' : 'image/jpeg'); }
    catch (e) { throw e.name === 'AbortError' ? e : new Error('Điện thoại không đủ bộ nhớ để xử lý ảnh này. Bạn đóng bớt ứng dụng rồi thử lại.'); }
  });
  if (r) showResult({ blob: r, before: await toBlob(sImg), title: st.name });
}
$('style-go').onclick = processStyle;

// ---- 3. Chỉnh sửa ----
const ZERO = { bright: 0, contrast: 0, sat: 0, warm: 0, sharp: 0, filter: 'none' };
const SLIDES = { bright: 'Độ sáng', contrast: 'Tương phản', sat: 'Màu sắc', warm: 'Độ ấm', sharp: 'Độ nét' };
const FNAMES = { none: 'Gốc', vivid: 'Tươi', warm: 'Ấm', cool: 'Lạnh', vintage: 'Cổ điển', film: 'Phim', mono: 'Đen trắng' };
const RATIOS = { free: 'Tự do', '1.0': 'Vuông', '0.8': '4:5', '0.5625': '9:16', '1.7778': '16:9' };
let ed, tool = 'crop', ratio = 'free', box = { x: 0, y: 0, w: 1, h: 1 };
$('edit-pick').onclick = $('edit-change').onclick = async () => openEdit(await pickFile());
async function openEdit(blob) {
  if (!blob) return;
  let base; try { base = fit(await readImage(blob), 2048); } catch (e) { return ask('Chưa mở được ảnh', e.message, 'Đã hiểu', ''); }
  ed = { base, p: { ...ZERO }, orig: base, undo: [] };
  $('edit-pick').hidden = true; $('edit-work').hidden = false; refreshEdit();
}
function pushUndo() { ed.undo.push({ base: ed.base, p: { ...ed.p } }); if (ed.undo.length > 6) ed.undo.shift(); }
function refreshEdit() {
  ed.small = fit(ed.base, 900); for (const k in SLIDES) { const i = $('s-' + k); i.value = ed.p[k]; i.nextElementSibling.value = ed.p[k]; }
  setRatio(ratio); render(); if (tool === 'filter') drawFilters();
}
let raf; function render() {
  $('undo').disabled = !ed.undo.length; $('reset').disabled = ed.base === ed.orig && JSON.stringify(ed.p) === JSON.stringify(ZERO);
  cancelAnimationFrame(raf); raf = requestAnimationFrame(() => {
    const c = $('edit-canvas'); if (c.width !== ed.small.width || c.height !== ed.small.height) { c.width = ed.small.width; c.height = ed.small.height; }
    c.getContext('2d').putImageData(adjust(pixels(ed.small), ed.p), 0, 0); placeCrop();
  });
}
$('undo').onclick = () => { Object.assign(ed, ed.undo.pop()); refreshEdit(); };
$('reset').onclick = () => { pushUndo(); ed.base = ed.orig; ed.p = { ...ZERO }; refreshEdit(); };
choices($('tools'), { crop: 'Cắt', rotate: 'Xoay', color: 'Màu', filter: 'Bộ lọc' }, tool, k => {
  tool = k; for (const t of ['crop', 'rotate', 'color', 'filter']) $('tool-' + t).hidden = t !== k; if (k === 'filter') drawFilters(); placeCrop();
});
for (const [k, label] of Object.entries(SLIDES)) {
  const l = Object.assign(document.createElement('label'), { className: 'slide' }), i = Object.assign(document.createElement('input'), { type: 'range', id: 's-' + k, min: k === 'sharp' ? 0 : -100, max: 100, value: 0 }), o = document.createElement('output');
  o.value = 0; l.append(label, i, o); $('tool-color').append(l); let live = false;
  i.oninput = () => { if (!live) { pushUndo(); live = true; } ed.p[k] = +i.value; o.value = i.value; render(); }; i.onchange = () => live = false;
}
function drawFilters() {
  const t = squareThumb(ed.small, 140);
  $('tool-filter').replaceChildren(...Object.keys(FILTERS).map(k => { const b = tile(k, FNAMES[k], fromPixels(adjust(pixels(t), { ...ZERO, filter: k }))); b.onclick = () => { if (ed.p.filter === k) return; pushUndo(); ed.p.filter = k; press($('tool-filter'), k); render(); }; return b; }));
  press($('tool-filter'), ed.p.filter);
}
$('tool-rotate').onclick = e => {
  const op = e.target.dataset.op; if (!op) return; pushUndo();
  const s = ed.base, turn = op === 'left' || op === 'right', c = turn ? cv(s.height, s.width) : cv(s.width, s.height), g = c2d(c);
  g.translate(c.width / 2, c.height / 2); if (turn) g.rotate(op === 'left' ? -Math.PI / 2 : Math.PI / 2); else g.scale(op === 'flipx' ? -1 : 1, op === 'flipy' ? -1 : 1);
  g.drawImage(s, -s.width / 2, -s.height / 2); ed.base = c; refreshEdit();
};
function placeCrop() {
  const el = $('crop'); el.hidden = !(ed && tool === 'crop'); if (el.hidden) return; const c = $('edit-canvas');
  Object.assign(el.style, { left: box.x * c.clientWidth + 'px', top: box.y * c.clientHeight + 'px', width: box.w * c.clientWidth + 'px', height: box.h * c.clientHeight + 'px' });
}
addEventListener('resize', placeCrop);
function setRatio(r) {
  ratio = r; press($('ratios'), r); const a = ed ? ed.base.width / ed.base.height : 1;
  if (r === 'free') box = { x: .06, y: .06, w: .88, h: .88 };
  else { let w = .92, h = w * a / r; if (h > .92) { h = .92; w = h * r / a; } box = { x: (1 - w) / 2, y: (1 - h) / 2, w, h }; }
  placeCrop();
}
choices($('ratios'), RATIOS, ratio, setRatio);
$('crop').onpointerdown = e => {
  e.preventDefault(); const el = $('crop'), h = e.target.dataset.h, c = $('edit-canvas'), W = c.clientWidth, H = c.clientHeight, s = { ...box }, X = e.clientX, Y = e.clientY, a = ratio === 'free' ? 0 : ratio * H / W;
  el.setPointerCapture(e.pointerId);
  el.onpointermove = m => {
    const dx = (m.clientX - X) / W, dy = (m.clientY - Y) / H;
    if (!h) { box.x = Math.min(1 - s.w, Math.max(0, s.x + dx)); box.y = Math.min(1 - s.h, Math.max(0, s.y + dy)); return placeCrop(); }
    const west = h[1] === 'w', north = h[0] === 'n', ax = west ? s.x + s.w : s.x, ay = north ? s.y + s.h : s.y, mw = west ? ax : 1 - ax, mh = north ? ay : 1 - ay;
    let w = Math.min(mw, Math.max(.12, s.w + (west ? -dx : dx))), q = Math.min(mh, Math.max(.12, s.h + (north ? -dy : dy)));
    if (a) { q = w / a; if (q > mh) { q = mh; w = q * a; } }
    box = { x: west ? ax - w : ax, y: north ? ay - q : ay, w, h: q }; placeCrop();
  };
  el.onpointerup = el.onpointercancel = () => el.onpointermove = null;
};
$('crop-go').onclick = () => {
  pushUndo(); const s = ed.base, c = cv(box.w * s.width, box.h * s.height);
  c2d(c).drawImage(s, box.x * s.width, box.y * s.height, box.w * s.width, box.h * s.height, 0, 0, c.width, c.height); ed.base = c; refreshEdit(); toast('Đã cắt ảnh');
};
$('edit-done').onclick = () => withBusy('Đang xuất ảnh', '', async () => {
  $('busy-cancel').hidden = true; await new Promise(r => setTimeout(r, 60));
  const blob = await toBlob(fromPixels(adjust(pixels(ed.base), ed.p))), before = await toBlob(ed.orig);
  $('busy').close(); showResult({ blob, before, title: 'Ảnh đã chỉnh' });
});

// ---- 4. Thư viện ----
let libUrls = [];
async function drawLibrary() {
  let all; try { all = await allImages(); } catch { $('lib-info').textContent = 'Trình duyệt đang chặn bộ nhớ nên thư viện chưa dùng được ở đây. Bản cài lên máy lưu ảnh bình thường.'; return; }
  libUrls.forEach(URL.revokeObjectURL); libUrls = [];
  $('lib-empty').hidden = !!all.length; $('lib-info').hidden = !all.length;
  $('lib-info').textContent = `${all.length} ảnh, ${(all.reduce((s, r) => s + r.data.byteLength, 0) / 1048576).toFixed(1).replace('.', ',')} MB. Ảnh chỉ nằm trên máy này. Xóa app hoặc xóa dữ liệu trình duyệt sẽ mất ảnh, nên hãy tải ảnh quan trọng về máy.`;
  $('lib-grid').replaceChildren(...all.map(r => {
    const b = document.createElement('button'), i = new Image(), u = URL.createObjectURL(new Blob([r.thumb], { type: 'image/jpeg' })); libUrls.push(u);
    i.src = u; i.alt = `${r.title}, ${new Date(r.created).toLocaleDateString('vi-VN')}`; b.append(i);
    b.onclick = () => showResult({ id: r.id, blob: new Blob([r.data], { type: r.type }), title: r.title }); return b;
  }));
}
$('lib-start').onclick = () => show('style');

// ---- Cài đặt PWA ----
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone; let promptEvt;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); promptEvt = e; $('install').hidden = false; });
addEventListener('appinstalled', () => { $('install').hidden = true; });
if (iOS && !standalone) $('install').hidden = false;
$('install').onclick = async () => {
  if (promptEvt) { promptEvt.prompt(); const { outcome } = await promptEvt.userChoice; if (outcome === 'accepted') $('install').hidden = true; promptEvt = null; return; }
  const ol = document.createElement('ol'); for (const t of ['Mở trang này bằng Safari.', 'Bấm nút Chia sẻ (ô vuông có mũi tên lên).', 'Chọn "Thêm vào MH chính", rồi bấm Thêm.']) ol.append(Object.assign(document.createElement('li'), { textContent: t }));
  ask('Cài PixelVerse lên iPhone', ol, 'Đã hiểu', '');
};
self.pixelverseBack = () => { // nút quay lại của bản APK
  if ($('ask').open) $('ask').close(); else if ($('busy').open) abort?.(); else if ($('result').open) $('result').close(); else return false;
  return true;
};
if ('serviceWorker' in navigator && !self.PixelVerseAndroid) {
  navigator.serviceWorker.register('sw.js').catch(() => { });
  navigator.serviceWorker.addEventListener('controllerchange', () => { // lần mở đầu: tải lại một lần để bật đa luồng
    if (!self.crossOriginIsolated && !sessionStorage.coi && !sImg && !ed && !document.querySelector('dialog[open]')) { sessionStorage.coi = 1; location.reload(); }
  });
}
show('style');
