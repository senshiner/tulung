// Merge PDF: shell web untuk tulung-pdf (WASM).
// Alur: baca tiap file sebagai byte -> kirim ke gabung_pdf() di WASM
// -> terima byte PDF gabungan -> unduh + pratinjau. Tidak ada server.
//
// WASM dimuat dinamis di dalam handler konversi, bukan import statis
// di atas, supaya halaman tetap merespons saat modul WASM gagal dimuat.

const dropArea = document.getElementById('drop-area');
const fileInput = document.getElementById('file-input');
const listSection = document.getElementById('list-section');
const fileList = document.getElementById('file-list');
const countEl = document.getElementById('count');
const summaryEl = document.getElementById('summary');
const clearAllBtn = document.getElementById('clear-all');
const convertBtn = document.getElementById('convert-btn');
const loadingEl = document.getElementById('loading');
const errorEl = document.getElementById('error');
const resultSection = document.getElementById('result-section');
const filenameInput = document.getElementById('filename');
const downloadLink = document.getElementById('download-link');
const pdfPreview = document.getElementById('pdf-preview');

let files = []; // { name, data: Uint8Array }
let wasmPromise = null;
let pdfUrl = null;
let listVersion = 0; // naik tiap daftar berubah; hasil lama dibuang
let addGeneration = 0; // "Hapus semua" membatalkan bacaan yang pending
let reading = 0; // jumlah batch yang sedang dibaca
let converting = false;

function loadWasm() {
  if (!wasmPromise) {
    wasmPromise = import('../pkg-pdf/tulung_pdf.js').then(async (mod) => {
      await mod.default();
      return mod;
    });
    // Kegagalan muat (mis. jaringan putus) tidak boleh mengunci
    // tombol selamanya: kosongkan cache supaya klik berikutnya
    // mencoba memuat lagi tanpa muat ulang halaman.
    wasmPromise.catch(() => { wasmPromise = null; });
  }
  return wasmPromise;
}

function errorText(error) {
  return String(error).replace(/^Error:\s*/, '').replace(/\.+$/, '');
}

function showError(message) {
  errorEl.textContent = message;
  errorEl.style.display = 'block';
}

function hideError() {
  errorEl.style.display = 'none';
}

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

// Hasil merge hanya valid untuk daftar persis saat dibuat. Setiap
// perubahan daftar (tambah/hapus/geser/kosongkan) membuangnya,
// supaya unduhan tidak diam-diam berisi gabungan lama.
function hideResult() {
  resultSection.style.display = 'none';
  if (pdfUrl) URL.revokeObjectURL(pdfUrl);
  pdfUrl = null;
  downloadLink.removeAttribute('href');
  pdfPreview.removeAttribute('src');
}

function moveFile(from, to) {
  if (to < 0 || to >= files.length) return;
  const [moved] = files.splice(from, 1);
  files.splice(to, 0, moved);
  listVersion += 1;
  renderList();
}

function renderList() {
  hideResult();
  fileList.innerHTML = '';
  files.forEach((file, index) => {
    const row = document.createElement('div');
    row.className = 'brutal-border';
    row.style.cssText = 'display:flex; align-items:center; gap:8px; padding:10px 12px; margin-top:10px; background:#F7F3EC;';
    // Nama file dari pengguna: selalu textContent, tidak pernah
    // innerHTML (nama seperti "<img onerror=...>.pdf" harus tampil
    // sebagai teks, bukan jalan sebagai markup).
    const name = document.createElement('span');
    name.style.cssText = 'flex:1; font-weight:700; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;';
    name.textContent = `${index + 1}. ${file.name}`;
    const size = document.createElement('span');
    size.textContent = formatSize(file.data.length);
    const makeButton = (label, title, disabled, onClick, background) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'brutal-border brutal-btn';
      button.title = title;
      button.setAttribute('aria-label', `${title}: ${file.name}`);
      button.style.cssText = `padding:2px 8px; font-weight:700;${background ? ` background:${background};` : ''}`;
      button.textContent = label;
      button.disabled = disabled;
      button.addEventListener('click', onClick);
      return button;
    };
    row.append(
      name,
      size,
      makeButton('↑', 'Geser ke atas', index === 0, () => moveFile(index, index - 1)),
      makeButton('↓', 'Geser ke bawah', index === files.length - 1, () => moveFile(index, index + 1)),
      makeButton('x', 'Hapus', false, () => {
        hideError();
        files.splice(index, 1);
        listVersion += 1;
        renderList();
      }, '#EFD9D4'),
    );
    fileList.appendChild(row);
  });
  countEl.textContent = files.length;
  const total = files.reduce((sum, file) => sum + file.data.length, 0);
  summaryEl.textContent = `${files.length} file, total ${formatSize(total)}`;
  listSection.style.display = files.length ? 'block' : 'none';
  convertBtn.disabled = files.length === 0 || reading > 0 || converting;
}

function isPdfFile(file) {
  // Sebagian pemilih file di Android mengembalikan type kosong; cek
  // ekstensi sebagai cadangan.
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
}

// Header "%PDF-" wajib ada di 1024 byte pertama (spesifikasi PDF
// mengizinkan sampah di depannya). Menangkap file kosong dan file
// bukan-PDF yang diganti nama jadi .pdf sebelum masuk daftar.
function hasPdfHeader(data) {
  const head = new TextDecoder('latin1').decode(data.subarray(0, 1024));
  return head.includes('%PDF-');
}

let addQueue = Promise.resolve();
function addFiles(fileListInput) {
  const all = Array.from(fileListInput);
  if (!all.length) return;
  const generation = addGeneration;
  reading += 1;
  renderList();
  // Batch diantrekan supaya urutan daftar mengikuti urutan pilihan,
  // bukan urutan bacaan yang selesai duluan.
  addQueue = addQueue.then(async () => {
    hideError();
    const rejected = [];
    let added = 0;
    for (const file of all) {
      if (generation !== addGeneration) break; // dibatalkan Hapus semua
      if (!isPdfFile(file)) { rejected.push(file.name); continue; }
      let data;
      try {
        data = new Uint8Array(await file.arrayBuffer());
      } catch {
        rejected.push(file.name);
        continue;
      }
      if (generation !== addGeneration) break;
      if (!hasPdfHeader(data)) { rejected.push(file.name); continue; }
      files.push({ name: file.name, data });
      added += 1;
    }
    if (added) listVersion += 1;
    reading -= 1;
    renderList();
    if (rejected.length && generation === addGeneration) {
      showError(added
        ? `File ditolak, bukan PDF valid: ${rejected.join(', ')}. File PDF tetap ditambahkan.`
        : `File ditolak, bukan PDF valid: ${rejected.join(', ')}. Pilih file PDF.`);
    }
  });
}

fileInput.addEventListener('change', () => {
  addFiles(fileInput.files);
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
  if (!event.dataTransfer.files.length) {
    showError('Tidak ada file yang dijatuhkan. Pilih file PDF.');
    return;
  }
  addFiles(event.dataTransfer.files);
});
clearAllBtn.addEventListener('click', () => {
  files = [];
  addGeneration += 1; // bacaan pending tidak membangkitkan daftar
  listVersion += 1;
  hideError();
  renderList();
});

function outputName() {
  const cleaned = filenameInput.value.trim()
    .replace(/\.pdf$/i, '')
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '-')
    .replace(/^[\s.]+|[\s.]+$/g, '')
    .slice(0, 100)
    .replace(/[\s.]+$/, '');
  return cleaned || 'tulung-merged';
}

filenameInput.addEventListener('input', () => {
  if (!pdfUrl) return;
  downloadLink.download = `${outputName()}.pdf`;
});

convertBtn.addEventListener('click', async () => {
  if (converting || reading > 0 || !files.length) return;
  hideError();
  converting = true;
  convertBtn.disabled = true;
  loadingEl.style.display = 'block';
  const version = listVersion;
  const snapshot = files.map((file) => file.data);
  try {
    let wasm;
    try {
      wasm = await loadWasm();
    } catch (error) {
      showError(`Gagal memuat mesin PDF: ${errorText(error)}. Periksa koneksi lalu coba lagi.`);
      return;
    }
    const pdfBytes = wasm.gabung_pdf(snapshot);
    if (version !== listVersion) return; // daftar berubah: hasil basi
    const blob = new Blob([pdfBytes], { type: 'application/pdf' });
    if (pdfUrl) URL.revokeObjectURL(pdfUrl);
    pdfUrl = URL.createObjectURL(blob);
    downloadLink.href = pdfUrl;
    downloadLink.download = `${outputName()}.pdf`;
    pdfPreview.src = pdfUrl;
    resultSection.style.display = 'block';
    resultSection.scrollIntoView({ behavior: 'smooth' });
  } catch (error) {
    showError(`Gagal menggabungkan PDF: ${errorText(error)}.`);
  } finally {
    converting = false;
    loadingEl.style.display = 'none';
    convertBtn.disabled = files.length === 0 || reading > 0;
  }
});
