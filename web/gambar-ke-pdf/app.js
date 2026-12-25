// Image to PDF: shell web untuk tulung-pdf (WASM).
// Alur: baca file sebagai byte -> kirim ke images_to_pdf() di WASM
// -> terima byte PDF -> unduh + pratinjau. Tidak ada server.
//
// WASM dimuat dinamis di dalam handler konversi, bukan import statis di
// atas: kalau modul WASM gagal dimuat, pemilih gambar tetap jalan dan
// pengguna dapat pesan error yang jelas, bukan halaman yang diam saja.

const dropArea = document.getElementById('drop-area');
const fileInput = document.getElementById('file-input');
const previewSection = document.getElementById('preview-section');
const optionsSection = document.getElementById('options-section');
const previewGrid = document.getElementById('preview-grid');
const countEl = document.getElementById('count');
const summaryEl = document.getElementById('summary');
const clearAllBtn = document.getElementById('clear-all');
const convertBtn = document.getElementById('convert-btn');
const loadingEl = document.getElementById('loading');
const errorEl = document.getElementById('error');
const resultSection = document.getElementById('result-section');
const filenameInput = document.getElementById('filename');
const downloadLink = document.getElementById('download-link');
const resultSummary = document.getElementById('result-summary');

const IMAGE_EXTENSIONS = /\.(jpe?g|png|webp|bmp|gif)$/i;
const IMAGE_TYPES = new Set([
  'image/jpeg', 'image/png', 'image/webp', 'image/bmp', 'image/x-ms-bmp', 'image/gif',
]);

let images = []; // { name, data: Uint8Array, url: string, rotation: number }
let wasmPromise = null;
let pdfUrl = null;
let addQueue = Promise.resolve(); // urutan tambah = urutan pilihan pengguna
let stateGen = 0; // naik tiap daftar/opsi berubah

// Opsi halaman, default: potret, A4, tanpa margin.
const options = { orientation: 'portrait', pageSize: 'a4', margin: 'none' };

document.querySelectorAll('.option-buttons').forEach((group) => {
  group.addEventListener('change', (event) => {
    options[group.dataset.option] = event.target.value;
    invalidateResult();
  });
});

function loadWasm() {
  if (!wasmPromise) {
    wasmPromise = import('../pkg-pdf/tulung_pdf.js').then(async (mod) => {
      await mod.default();
      return mod;
    }).catch((error) => {
      // Jangan simpan kegagalan selamanya: klik berikutnya harus
      // mencoba memuat ulang, bukan mengulang error yang sama.
      wasmPromise = null;
      throw error;
    });
  }
  return wasmPromise;
}

function errorText(error) {
  return String(error?.message || error).replace(/\.+$/, '');
}

// PDF hasil lama tidak lagi cocok sesudah daftar/opsi berubah:
// sembunyikan supaya tidak terunduh sebagai hasil yang basi.
function invalidateResult() {
  stateGen++;
  resultSection.style.display = 'none';
  if (pdfUrl) URL.revokeObjectURL(pdfUrl);
  pdfUrl = null;
}

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function showError(message) {
  errorEl.textContent = message;
  errorEl.style.display = 'block';
}

function hideError() {
  errorEl.style.display = 'none';
}

function moveImage(from, to) {
  if (!Number.isInteger(from) || !Number.isInteger(to)) return;
  if (from < 0 || from >= images.length || to < 0 || to >= images.length) return;
  if (from === to) return;
  const [moved] = images.splice(from, 1);
  images.splice(to, 0, moved);
  invalidateResult();
  renderPreviews();
}

// Putar gambar 90 derajat searah jarum jam. Rotasi relatif terhadap
// tampilan (orientasi EXIF sudah diterapkan browser di bitmap), sama
// seperti urutan yang dikerjakan WASM: EXIF dulu, baru rotasi manual.
// Pratinjau digambar ulang lewat canvas supaya yang terlihat sama
// dengan hasil PDF; byte asli tidak diubah, rotasinya dikirim ke WASM.
async function rotateImage(index) {
  const img = images[index];
  if (!img) return;
  img.rotation = (img.rotation + 90) % 360;
  const rotation = img.rotation;
  const token = (img.rotateToken = (img.rotateToken || 0) + 1);
  invalidateResult();
  try {
    const bitmap = await createImageBitmap(new Blob([img.data]));
    const swap = rotation % 180 !== 0;
    const canvas = document.createElement('canvas');
    canvas.width = swap ? bitmap.height : bitmap.width;
    canvas.height = swap ? bitmap.width : bitmap.height;
    const ctx = canvas.getContext('2d');
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
    bitmap.close();
    // PNG, bukan JPEG: JPEG membuang transparansi (jadi hitam) di pratinjau.
    const blob = await new Promise((resolve) =>
      canvas.toBlob(resolve, 'image/png'));
    // Klik putar yang lebih baru / gambar sudah dihapus menang.
    if (blob && img.rotateToken === token && images.includes(img)) {
      URL.revokeObjectURL(img.url);
      img.url = URL.createObjectURL(blob);
    }
  } catch {
    // Pratinjau gagal digambar ulang; rotasi tetap dikirim ke WASM,
    // jadi hasil PDF tetap benar.
  }
  if (images.includes(img)) renderPreviews();
}

function renderPreviews() {
  previewGrid.innerHTML = '';
  images.forEach((img, index) => {
    const item = document.createElement('div');
    item.className = 'preview-item brutal-border';
    item.draggable = true;
    item.dataset.index = index;
    // Nama file dari pengguna: bangun lewat DOM/textContent, bukan
    // innerHTML, supaya nama seperti '"><img onerror=...>' tidak
    // menjadi markup yang hidup.
    const thumb = document.createElement('img');
    thumb.src = img.url;
    thumb.alt = img.name;
    const label = document.createElement('p');
    label.textContent = `${index + 1}. ${img.name}`;
    item.appendChild(thumb);
    item.appendChild(label);
    const makeButton = (className, title, text, disabled = false) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = className;
      button.title = title;
      button.textContent = text;
      button.disabled = disabled;
      item.appendChild(button);
      return button;
    };
    makeButton('remove', 'Hapus', 'x').addEventListener('click', () => {
      hideError();
      const at = images.indexOf(img);
      if (at < 0) return;
      URL.revokeObjectURL(img.url);
      images.splice(at, 1);
      invalidateResult();
      renderPreviews();
    });
    makeButton('rotate', 'Putar 90 derajat', '\u21bb')
      .addEventListener('click', () => rotateImage(images.indexOf(img)));
    makeButton('move move-up', 'Geser ke atas', '\u2191', index === 0)
      .addEventListener('click', () => {
        const at = images.indexOf(img);
        moveImage(at, at - 1);
      });
    makeButton('move move-down', 'Geser ke bawah', '\u2193', index === images.length - 1)
      .addEventListener('click', () => {
        const at = images.indexOf(img);
        moveImage(at, at + 1);
      });
    item.addEventListener('dragstart', (event) => {
      event.dataTransfer.setData('text/plain', index);
    });
    item.addEventListener('dragover', (event) => event.preventDefault());
    item.addEventListener('drop', (event) => {
      event.preventDefault();
      const raw = event.dataTransfer.getData('text/plain');
      // Drop file dari luar memberi data kosong: jangan tafsirkan
      // sebagai indeks 0 (Number('') === 0) lalu mengacak urutan.
      if (!/^\d+$/.test(raw)) return;
      moveImage(Number(raw), images.indexOf(img));
    });
    previewGrid.appendChild(item);
  });
  countEl.textContent = images.length;
  summaryEl.textContent = `${images.length} gambar`;
  previewSection.style.display = images.length ? 'block' : 'none';
  optionsSection.style.display = images.length ? 'block' : 'none';
  convertBtn.disabled = images.length === 0;
  if (!images.length) resultSection.style.display = 'none';
}

function isImageFile(file) {
  // Hanya format yang didukung WASM. Type image/* lain (SVG, TIFF,
  // HEIC, AVIF) ditolak di sini dengan nama file, bukan gagal total
  // saat konversi. Sebagian pemilih file di Android mengembalikan
  // type kosong; cek ekstensi sebagai cadangan.
  return IMAGE_TYPES.has(file.type) || IMAGE_EXTENSIONS.test(file.name);
}

// Cek magic byte supaya file kosong/rusak/salah nama ditolak saat
// ditambahkan (dengan namanya), bukan menggagalkan seluruh batch
// saat konversi tanpa tahu file mana yang bermasalah.
function hasImageMagic(data) {
  const starts = (...bytes) => bytes.every((b, i) => data[i] === b);
  return starts(0xff, 0xd8, 0xff) // JPEG
    || starts(0x89, 0x50, 0x4e, 0x47) // PNG
    || starts(0x47, 0x49, 0x46, 0x38) // GIF8
    || starts(0x42, 0x4d) // BMP
    || (starts(0x52, 0x49, 0x46, 0x46) // RIFF....WEBP
      && data[8] === 0x57 && data[9] === 0x45 && data[10] === 0x42 && data[11] === 0x50);
}

function addFiles(fileList) {
  // Antrekan: dua pilihan berurutan tidak boleh saling menyalip
  // urutannya gara-gara baca file yang selesai tidak berurutan.
  const all = Array.from(fileList);
  addQueue = addQueue.then(() => addFilesNow(all));
  return addQueue;
}

async function addFilesNow(all) {
  hideError();
  const rejected = [];
  let added = 0;
  for (const file of all) {
    if (!isImageFile(file)) {
      rejected.push(`${file.name} (format tidak didukung)`);
      continue;
    }
    let data;
    try {
      data = new Uint8Array(await file.arrayBuffer());
    } catch {
      rejected.push(`${file.name} (gagal dibaca)`);
      continue;
    }
    if (!data.length) {
      rejected.push(`${file.name} (kosong)`);
      continue;
    }
    if (!hasImageMagic(data)) {
      rejected.push(`${file.name} (rusak/bukan gambar valid)`);
      continue;
    }
    images.push({
      name: file.name,
      data,
      url: URL.createObjectURL(file),
      rotation: 0,
    });
    added++;
  }
  if (added) invalidateResult();
  renderPreviews();
  if (rejected.length) {
    showError(`File ditolak: ${rejected.join(', ')}.${added ? ' Gambar lain tetap ditambahkan.' : ' Pilih JPG, PNG, WebP, BMP, atau GIF.'}`);
  } else if (!all.length) {
    showError('Pilih file gambar (JPG, PNG, WebP, BMP, GIF).');
  }
}

fileInput.addEventListener('change', () => {
  addFiles(fileInput.files);
  // Kosongkan value supaya file yang sama bisa dipilih lagi.
  fileInput.value = '';
});
dropArea.addEventListener('dragover', (event) => {
  event.preventDefault();
  dropArea.classList.add('highlight');
});
dropArea.addEventListener('dragleave', () => dropArea.classList.remove('highlight'));
dropArea.addEventListener('drop', (event) => {
  event.preventDefault();
  dropArea.classList.remove('highlight');
  addFiles(event.dataTransfer.files);
});
clearAllBtn.addEventListener('click', () => {
  hideError();
  images.forEach((img) => URL.revokeObjectURL(img.url));
  images = [];
  invalidateResult();
  renderPreviews();
});

function outputName() {
  const cleaned = filenameInput.value.trim()
    .replace(/\.pdf$/i, '')
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '-')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 100);
  return cleaned || 'tulung-images';
}

// Nama file bisa diubah setelah PDF jadi: perbarui nama unduhan
// langsung, tanpa harus membuat PDF ulang.
filenameInput.addEventListener('input', () => {
  if (!pdfUrl) return;
  downloadLink.download = `${outputName()}.pdf`;
});

convertBtn.addEventListener('click', async () => {
  if (!images.length) return;
  hideError();
  convertBtn.disabled = true;
  loadingEl.style.display = 'block';
  // Snapshot saat klik: daftar/opsi yang berubah saat WASM dimuat
  // tidak boleh mengubah isi PDF dari yang pengguna lihat saat klik.
  const snapshot = images.map((img) => ({ data: img.data, rotation: img.rotation }));
  const opts = { ...options };
  const gen = stateGen;
  try {
    const { images_to_pdf } = await loadWasm();
    if (gen !== stateGen) return; // daftar berubah, hasil snapshot basi
    const pdfBytes = images_to_pdf(
      snapshot.map((img) => img.data),
      snapshot.map((img) => img.rotation),
      opts.orientation,
      opts.pageSize,
      opts.margin,
    );
    if (!pdfBytes?.length) throw new Error('hasil PDF kosong');
    const blob = new Blob([pdfBytes], { type: 'application/pdf' });
    if (pdfUrl) URL.revokeObjectURL(pdfUrl);
    pdfUrl = URL.createObjectURL(blob);
    downloadLink.href = pdfUrl;
    downloadLink.download = `${outputName()}.pdf`;
    resultSummary.innerHTML = '';
    [`${snapshot.length} halaman`, formatSize(pdfBytes.length)].forEach((text) => {
      const chip = document.createElement('span');
      chip.className = 'chip';
      chip.textContent = text;
      resultSummary.appendChild(chip);
    });
    resultSection.style.display = 'block';
    resultSection.scrollIntoView({ behavior: 'smooth' });
  } catch (error) {
    invalidateResult();
    showError(`Gagal membuat PDF: ${errorText(error)}. Coba lagi atau muat ulang halaman.`);
  } finally {
    loadingEl.style.display = 'none';
    convertBtn.disabled = images.length === 0;
  }
});
