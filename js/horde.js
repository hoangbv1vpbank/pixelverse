// AI Horde: mạng máy tính tình nguyện, miễn phí, dùng khóa ẩn danh công khai.
const API = 'https://aihorde.net/api/v2/', HEAD = { 'Content-Type': 'application/json', apikey: '0000000000', 'Client-Agent': 'PixelVerse:1.0:web' };
const sleep = (ms, sig) => new Promise((ok, no) => { const t = setTimeout(ok, ms); sig?.addEventListener('abort', () => { clearTimeout(t); no(new DOMException('', 'AbortError')); }, { once: true }); });

export class HordeError extends Error { }
async function call(path, opt = {}) {
  let r;
  try { r = await fetch(API + path, { ...opt, headers: HEAD }); }
  catch (e) { if (e.name === 'AbortError') throw e; throw new HordeError('Chưa kết nối được máy chủ AI. Bạn kiểm tra mạng rồi thử lại.'); }
  if (r.ok) return r.json();
  const b = await r.json().catch(() => ({}));
  if (r.status === 429) throw new HordeError('AI miễn phí đang quá đông. Bạn thử lại sau ít phút.');
  if (/kudos/i.test(b.rc || b.message || '')) throw new HordeError('AI miễn phí đang quá tải nên chưa nhận ảnh cỡ này. Bạn thử lại sau.');
  if (r.status === 400 && /prompt|filter|corrupt/i.test(b.rc || '')) throw new HordeError('Mô tả này bị bộ lọc nội dung từ chối. Bạn thử diễn đạt khác.');
  if (r.status === 404) throw Object.assign(new HordeError('Đợi quá lâu nên AI miễn phí đã hủy lượt của bạn. Bạn thử lại lúc vắng hơn.'), { gone: true });
  throw new HordeError('AI miễn phí đang gặp lỗi. Bạn thử lại sau.');
}

// Chỉ dùng model đang thật sự có máy phục vụ.
async function pickModels(prefs, signal) {
  const live = new Map((await call('status/models?type=image', { signal })).filter(m => m.count > 0).map(m => [m.name, m]));
  const found = prefs.filter(n => live.has(n)).sort((a, b) => live.get(a).eta - live.get(b).eta);
  if (!found.length) throw new HordeError('Hiện chưa có máy AI miễn phí nào phục vụ phong cách này. Bạn thử lại sau.');
  return found.slice(0, 3);
}

export const isVietnamese = t => /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/i.test(t);

export async function translate(text, signal) {
  const prompt = `Translate Vietnamese image descriptions into short, literal English.\n\nVietnamese: một chú mèo con đội nón lá ngồi bên hồ sen\nEnglish: a kitten wearing a conical leaf hat sitting beside a lotus pond\n\nVietnamese: cô gái mặc áo dài đỏ đi xe đạp trên phố cổ Hà Nội lúc hoàng hôn\nEnglish: a girl in a red ao dai riding a bicycle in Hanoi old quarter at sunset\n\nVietnamese: ${text.replace(/\s+/g, ' ')}\nEnglish:`;
  const { id } = await call('generate/text/async', { method: 'POST', signal, body: JSON.stringify({ prompt, params: { max_length: 120, max_context_length: 1024, temperature: .2, stop_sequence: ['\n', 'Vietnamese:'], n: 1 }, models: [] }) });
  try {
    for (let t = 0; t < 20; t++) {
      await sleep(2500, signal);
      const s = await call('generate/text/status/' + id, { signal });
      if (s.done) { const o = s.generations[0]?.text.split('\n').map(x => x.trim()).find(Boolean)?.replace(/^English:\s*/i, '').replace(/^["']|["']$/g, ''); return o && !isVietnamese(o) ? o : null; }
      if (s.is_possible === false || s.faulted) return null;
    }
  } finally { fetch(API + 'generate/text/status/' + id, { method: 'DELETE', headers: HEAD }).catch(() => { }); }
  return null;
}

export async function generate({ prompt, negative, models, width, height, steps = 24, cfg = 6 }, onStatus, signal) {
  const body = {
    prompt: `${prompt} ### ${negative}`, nsfw: false, censor_nsfw: true, r2: false, shared: false, allow_downgrade: true, slow_workers: true,
    models: await pickModels(models, signal),
    params: { sampler_name: 'k_euler_a', cfg_scale: cfg, steps, width, height, n: 1, karras: true, clip_skip: 2 },
  };
  const { id } = await call('generate/async', { method: 'POST', signal, body: JSON.stringify(body) });
  const start = Date.now(); let done = false, fails = 0;
  try {
    for (;;) {
      await sleep(3500, signal);
      let c;
      try { c = await call('generate/check/' + id, { signal }); fails = 0; }
      catch (e) { if (e.name === 'AbortError' || e.gone || ++fails > 5) throw e; continue; }
      if (c.faulted || c.is_possible === false) throw new HordeError('Hiện chưa có máy AI nào nhận ảnh này. Bạn thử lại sau.');
      if (c.done) break;
      if (Date.now() - start > 35 * 60e3) throw new HordeError('Chờ 35 phút mà chưa có kết quả. Bạn thử lại lúc vắng hơn.');
      onStatus({ queue: c.queue_position, wait: c.wait_time, running: c.processing > 0 });
    }
    const g = (await call('generate/status/' + id, { signal })).generations[0]; done = true;
    if (!g || g.censored) throw new HordeError('Kết quả bị bộ lọc nội dung chặn. Bạn thử mô tả khác.');
    const url = g.img.startsWith('http') ? g.img : 'data:image/webp;base64,' + g.img;
    return { blob: await (await fetch(url)).blob(), model: g.model };
  } finally { if (!done) fetch(API + 'generate/status/' + id, { method: 'DELETE', headers: HEAD }).catch(() => { }); }
}
