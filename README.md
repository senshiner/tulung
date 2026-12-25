<h1 align="center">Tulung</h1>

<p align="center"><strong>Alat pembantu open source.</strong></p>
<p align="center">PDF, Doc Format, Trace SVG, Alight Motion XML, Ekstrak PSD, Layer Splitter, Web to ZIP.<br>Tanpa daftar, tanpa install. Proses jalan di browser, kecuali Web to ZIP.</p>

<p align="center">
  <a href="https://github.com/senshiner/tulung/actions/workflows/ci.yml"><img src="https://github.com/senshiner/tulung/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <img src="https://img.shields.io/badge/license-MIT-green.svg" alt="Lisensi MIT">
  <img src="https://img.shields.io/badge/Rust-1.100-orange.svg" alt="Rust">
  <img src="https://img.shields.io/badge/WebAssembly-654FF0.svg" alt="WebAssembly">
</p>

<p align="center">
  <a href="https://senshiner.github.io/tulung/">Website</a> &middot;
  <a href="#mulai-cepat">Mulai Cepat</a> &middot;
  <a href="#cara-kerja">Cara Kerja</a> &middot;
  <a href="#roadmap">Roadmap</a> &middot;
  <a href="#berkontribusi">Berkontribusi</a>
</p>

## Apa itu Tulung

Tulung (bahasa Jawa: tolong, bantu) adalah alat pembantu open source: satu aplikasi web berisi tools kecil yang langsung pakai.

Bedanya dengan tools sejenis: pemrosesan jalan di browser lewat WebAssembly, dokumen kamu tidak diunggah ke server mana pun. Satu pengecualian: Web to ZIP memakai endpoint server kecil (`server/web-zip/`) karena browser tidak bisa mengambil website lain; URL tidak disimpan.

| Tool | Status | Keterangan |
| --- | --- | --- |
| PDF | Siap dipakai | Gambar jadi satu PDF |
| Merge PDF | Siap dipakai | Beberapa PDF jadi satu file |
| Split PDF | Siap dipakai | Rentang halaman jadi file terpisah |
| Compress PDF | Siap dipakai | Perkecil ukuran PDF |
| Rotate PDF | Siap dipakai | Putar halaman 90/180/270 derajat |
| Organize Pages | Siap dipakai | Urutkan dan hapus halaman PDF |
| Doc Format | Siap dipakai | Format .docx otomatis sesuai pedoman dosen |
| Trace SVG | Siap dipakai | Ubah gambar jadi vector |
| Alight Motion XML | Siap dipakai | SVG jadi layer siap edit |
| Ekstrak PSD | Siap dipakai | Tiap layer PSD jadi PNG transparan |
| Layer Splitter | Siap dipakai | Pecah gambar jadi layer PNG |
| Web to ZIP | Siap dipakai | Halaman website jadi arsip ZIP |

## Mulai Cepat

Butuh: Rust stable, target `wasm32-unknown-unknown`, dan `wasm-pack`.

```bash
git clone https://github.com/senshiner/tulung.git
cd tulung

rustup target add wasm32-unknown-unknown
cargo install wasm-pack

# Build kedua mesin WASM, lalu sajikan web/ secara statis
wasm-pack build --target web --out-dir ../../web/pkg-pdf crates/tulung-pdf
wasm-pack build --target web --out-dir ../../web/pkg-docx crates/tulung-docx
wasm-pack build --target web --out-dir ../../web/pkg-trace crates/tulung-trace
python3 -m http.server --directory web 8000
```

Buka http://localhost:8000 di browser.

## Cara Kerja

```
web/                  Shell web (HTML + CSS + JS, gaya neobrutalism)
crates/tulung-pdf/     Mesin gambar ke PDF dan tool PDF, dikompilasi ke WebAssembly
crates/tulung-docx/    Mesin Doc Format (.docx), dikompilasi ke WebAssembly
crates/tulung-trace/   Mesin Trace SVG, dikompilasi ke WebAssembly
  src/lib.rs          Fungsi tiap tool, dipanggil shell lewat wasm-bindgen
```

1. Pengguna memilih file di browser (File API).
2. Shell mengirim byte file ke fungsi WASM.
3. WASM memproses semuanya di dalam browser.
4. Hasil diunduh langsung, tanpa server.

## Roadmap

- **Tahap 0, Fondasi:** repo, workspace Cargo, shell web, CI. (selesai)
- **Tahap 1, Image to PDF:** port my-pdf ke Rust + WASM, perbaiki bug endpoint dan gambar tinggi. (selesai)
- **Tahap 2, Doc Format:** pindai .docx, rapor pindai (informasi), perbaiki satu klik, regenerasi daftar isi/tabel/gambar/pustaka, isi identik kata per kata. (selesai)
- **Tahap 3, Tulis Tangan:** teks jadi PDF tulisan tangan.
- **Tahap 4, Profil dan berbagi:** penomoran (tabel/gambar) dan gaya sitasi di dalam profil. (Profil kustom, share lewat link, daftar pustaka, dan mode banding sudah jadi di Tahap 2.)

Perancangan lengkap ada di [docs/perancangan.md](docs/perancangan.md).

## Berkontribusi

Proyek ini masih tahap awal dan dibangun bergilir, satu tool selesai baru lanjut. Kalau mau ikut:

1. Fork repo ini, buat branch dari `main` (misal `doc-format`).
2. Commit dengan pesan Conventional Commits yang jelas (`feat:`, `fix:`, `docs:`, `chore:`).
3. Pastikan `cargo test --workspace` dan `wasm-pack build` lolos sebelum pull request.

## Lisensi

MIT. Lihat [LICENSE](LICENSE).
