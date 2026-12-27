# Referensi pintar Layer Splitter Tulung semantik — 26 Des 2026

Perintah user 26 Des 2026 11.16 WIB. Fokus client-side browser ONNX/WebGPU/WASM, tanpa kunci API berbayar, lisensi jelas, untuk Tulung static GitHub Pages.

## Tabel kandidat

| Kandidat | Tugas/kelas | Format/ukuran | Lisensi | Browser | Verdict |
|---|---|---|---|---|---|
| MediaPipe Selfie Multiclass (Google) | 6 kelas: background, hair, body-skin, face-skin, clothes, others/aksesori. Input 256x256, output probabilitas 256x256x6 | TFLite float32 ~16 MB; konversi ONNX komunitas ~16,45 MB | Apache-2.0 di model card resmi | Ya, @mediapipe/tasks-vision ImageSegmenter, GPU delegate WebGL2, CPU WASM | **Pilihan foto.** Kelas persis rambut/muka/kulit/baju/aksesori, ukuran paling masuk akal |
| SCHP ATR-18 / LIP-20 | Human parsing 18 kelas ATR (hat, hair, sunglasses, upper-clothes, skirt, pants, dress, belt, shoes, face, legs, arms, bag, scarf) / 20 kelas LIP | ONNX FP32 ~257 MB, INT8 static ~66 MB, input 512 | Kode MIT; bobot/dataset ATR-LIP syarat terpisah belum bersih | ONNX Runtime Web mungkin, berat di HP | Akurat kelas, terlalu besar untuk unduhan pertama Pages |
| SegFormer B2 Clothes (Xenova ONNX) | 18 kelas ATR sama seperti SCHP ATR | ONNX FP32 110 MB, q8 28,8 MB, transformers.js terbukti | NVIDIA SegFormer non-commercial only | Ya, transformers.js WebGPU/WASM | Tolak lisensi non-komersial |
| Face Parsing SegFormer B5 (jonathandinu/Xenova) | 19 kelas wajah: skin, brow, eye, glasses, ear, nose, mouth, lip, neck, necklace, cloth, hair, hat | ONNX transformers.js | Non-commercial research/education | Ya | Tolak lisensi, hanya wajah |
| MODNet (ZHKKKe/Xenova) | Alpha matte potret biner, bukan kelas bagian | ONNX FP32 25,9 MB, FP16 13 MB, q8 6,6 MB rusak menurut uji komunitas | Apache-2.0 kode+model | Ya, transformers.js/ORT Web, sudah dipakai Tulung Remove Background | Pelengkap tepi rambut, bukan splitter |
| RMBG-1.4 / 2.0 (BRIA) | Matte foreground biner | 1.4 ONNX 176 MB FP32, 88 MB FP16, 44 MB quantized; 2.0 jauh lebih besar | Non-commercial, komersial beli lisensi BRIA | Ya transformers.js | Tolak lisensi |
| U2Net human_seg / cloth_seg (rembg) | human: siluet biner 320; cloth: 3 kelas upper/lower/full 768 | Masing-masing ONNX ~168-176 MB | Apache-2.0 U-2-Net, rembg MIT | Ya ORT Web, cloth lambat ~15 dtk di uji rembg-web | Terlalu besar, kelas cloth kasar |
| MobileSAM | Mask prompt titik/box, tanpa label semantik | ONNX encoder 28 MB + decoder 16,5 MB, Apache-2.0 | Apache-2.0 | Ya, demo browser ada, encoder 1024 berat WASM | Alat masking manual pintar, bukan auto bagian |
| SkyTNT anime-segmentation / isnet-anime | Foreground karakter anime biner, bukan rambut/muka/baju | ONNX isnet-anime ~168-176 MB input 1024; varian U2Net/MODNet/InSPyReNet di repo | Kode Apache-2.0; catatan DIS5K non-commercial untuk isnet di beberapa audit | Ya ORT Web, uji rembg-web ~7 dtk | **Pilihan anime realistis terbatas:** pisah karakter dari latar, bagian di dalam tetap wilayah warna+manual |
| suzukimain AnimeSeg Mask2Former v3/v4 | 12 kelas anime persis: background, skin, face, hair_main, eye kiri/kanan, brow, nose, mouth, clothes, accessory | Safetensors, bukan ONNX siap browser, basis Swin-B/L besar | Kode Apache-2.0, bobot tidak dinyatakan lisensinya, upstream belum bersih | Tidak siap, perlu export ONNX + uji | Kelas impian, lisensi bobot belum boleh dipakai |
| see-through (shitagaki-lab) | Dekomposisi layer anime sampai 23 layer + inpaint + urutan gambar, output PSD | Diffusion SDXL + Marigold + SAM, CUDA | Riset, belum jelas untuk produk | Tidak, GPU server | Referensi arah masa depan, bukan Pages |

## Rekomendasi

### Foto: MediaPipe Selfie Multiclass
- Unduh model 16 MB sekali, cache browser, jalan @mediapipe/tasks-vision.
- Kelas langsung jadi layer: Rambut, Muka, Kulit, Baju, Aksesori/Lainnya, Latar.
- Gabung serpihan di bawah 0,1 persen ke tetangga dominan, buang layer kosong, masking manual tetap.
- Tepi rambut dirapikan matte MODNet yang sudah ada di Tulung bila perlu.
- Batas jujur: input 256, mask tidak pixel-perfect, helai rambut dan jari kasar, satu orang selfie/potret paling baik, badan penuh dan banyak orang menurun.

### Anime: SkyTNT isnet-anime foreground + wilayah warna di dalam karakter
- Tidak ada model parsing anime 12 kelas yang lisensi bobotnya bersih dan siap ONNX browser kecil. AnimeSeg kelasnya persis kebutuhan tetapi bobot belum berlisensi jelas, jangan dipakai sebelum izin tertulis.
- Jalur jujur sekarang: isnet-anime pisahkan karakter dari latar, lalu di dalam mask karakter jalankan penggabungan wilayah warna serpihan kecil, nama bagian dari posisi/warna dominan hanya bila terbukti, sisanya masking manual MobileSAM klik bagian.
- Ukuran 168 MB berat untuk HP dan data seluler. Muat hanya saat user memilih mode Anime, tampilkan ukuran unduhan, cache IndexedDB, jangan muat otomatis.
- Catatan lisensi DIS5K harus diverifikasi tertulis sebelum komersial. Tulung gratis saat ini, tetap tampilkan atribusi Apache-2.0 SkyTNT/rembg.

## Risiko Pages
- GitHub Pages tidak bisa set COOP/COEP, SharedArrayBuffer mati, WASM satu thread. WebGPU bila ada, fallback WASM lambat.
- Model besar jangan masuk repo Pages. Muat dari CDN/Hugging Face dengan cache, tampilkan progres dan ukuran.
- Jangan klaim semantik anime bila model hanya foreground. Copy jujur: Foto semantik 6 bagian, Anime pisah karakter + wilayah.
- Uji dua gambar patokan Senshiner sebelum klaim: foto orang dan anime baju/rambut/gitar, ukur jumlah layer, serpihan, layer kosong, waktu di HP.

## Sumber
- MediaPipe model card: https://storage.googleapis.com/mediapipe-assets/Model%20Card%20Multiclass%20Segmentation.pdf
- SCHP ATR ONNX: https://huggingface.co/pirocheto/schp-atr-18
- SegFormer clothes ONNX: https://ai.hjlabs.in/models/xenova/segformer_b2_clothes
- Face parsing: https://huggingface.co/Xenova/face-parsing
- MODNet: https://github.com/ZHKKKe/MODNet
- RMBG lisensi: https://huggingface.co/Glebglb/productcut-rmbg14-onnx
- rembg-web browser: https://github.com/bunn-io/rembg-web
- MobileSAM ONNX: https://huggingface.co/comet3d/mobile-sam-onnx
- SkyTNT anime: https://github.com/SkyTNT/anime-segmentation
- AnimeSeg 12 kelas: https://github.com/suzukimain/AnimeSeg
- see-through: https://github.com/shitagaki-lab/see-through
