# PixelVerse
PWA chỉnh ảnh cho điện thoại, không cần build: mở thư mục này bằng một máy chủ tĩnh có đọc `_headers`.
- `js/fx.js`: thuật toán phong cách và chỉnh màu. `js/worker.js`: chạy nền và model Anime (ONNX).
- `js/horde.js`: AI Horde, dùng cho Tạo ảnh, Hoạt hình 3D, Chibi. `js/db.js`: thư viện IndexedDB.
- Khi sửa file, tăng số trong `CORE` ở `sw.js` để máy đã cài nhận bản mới.
