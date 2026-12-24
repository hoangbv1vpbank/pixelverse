// Thư viện ảnh trong IndexedDB
let p;
const open = () => p ||= new Promise((ok, no) => {
  const r = indexedDB.open('pixelverse', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('images', { keyPath: 'id', autoIncrement: true });
  r.onsuccess = () => ok(r.result); r.onerror = () => { p = null; no(r.error); };
});
async function run(mode, fn) {
  const db = await open();
  return new Promise((ok, no) => {
    const t = db.transaction('images', mode), r = fn(t.objectStore('images'));
    t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(t.error || r.error);
  });
}
// Lưu ArrayBuffer thay vì Blob vì một số bản Safari làm hỏng Blob trong IndexedDB.
export async function addImage(blob, thumb, title) {
  const rec = { data: await blob.arrayBuffer(), type: blob.type, thumb: await thumb.arrayBuffer(), title, created: Date.now() };
  navigator.storage?.persist?.().catch(() => { });
  return run('readwrite', s => s.add(rec));
}
export const allImages = () => run('readonly', s => s.getAll()).then(a => a.reverse());
export const removeImage = id => run('readwrite', s => s.delete(id));
