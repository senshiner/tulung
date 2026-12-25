// Compress PDF: shell web untuk tulung-pdf (WASM).
// Alur: baca file sebagai byte -> kirim ke kompres_pdf() di WASM
// -> terima byte PDF hasil -> tampilkan perbandingan ukuran, unduh,
// pratinjau. Tidak ada server.

const dropArea = document.getElementById('drop-area');
const fileInput = document.getElementById('file-input');
const fileSection = document.getElementById('file-section');
const fileInfo = document.getElementById('file-info');
const convertBtn = document.getElementById('convert-btn');
const loadingEl = document.getElementById('loading');
const errorEl = document.getElementById('error');
const resultSection = document.getElementById('result-section');
const sizeInfo = document.getElementById('size-info');
const filenameInput = document.getElementById('filename');
const downloadLink = document.getElementById('download-link');
const pdfPreview = document.getElementById('pdf-preview');

let pdf = null; // { name, data: Uint8Array }
let wasmPromise = null;
let pdfUrl = null;
let pickSeq = 0; // abaikan hasil baca file yang sudah digantikan pilihan baru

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

function isPdfFile(file) {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
}

// Header %PDF- boleh tidak persis di byte 0 (spesifikasi mengizinkan
// offset), jadi cari di 1024 byte pertama.
function hasPdfHeader(data) {
  const head = data.subarray(0, 1024);
  outer: for (let i = 0; i + 5 <= head.length; i++) {
    for (let j = 0; j < 5; j++) {
      if (head[i + j] !== '%PDF-'.charCodeAt(j)) continue outer;
    }
    return true;
  }
  return false;
}

async function addFile(fileListInput) {
  hideError();
  const seq = ++pickSeq;
  const all = Array.from(fileListInput);
  const picked = all.filter(isPdfFile);
  if (!picked.length) {
    showError('Pilih file PDF.');
    return;
  }
  const file = picked[0];
  let data;
  try {
    data = new Uint8Array(await file.arrayBuffer());
  } catch {
    if (seq === pickSeq) showError(`Gagal membaca ${file.name}. Coba pilih lagi.`);
    return;
  }
  if (seq !== pickSeq) return; // sudah ada pilihan yang lebih baru
  if (!data.length) {
    showError(`${file.name} kosong (0 B), pilih PDF lain.`);
    return;
  }
  if (!hasPdfHeader(data)) {
    showError(`${file.name} bukan PDF yang valid (header %PDF- tidak ditemukan).`);
    return;
  }
  pdf = { name: file.name, data };
  fileInfo.textContent = `${pdf.name} (${formatSize(pdf.data.length)})`;
  fileSection.style.display = 'block';
  convertBtn.disabled = false;
  resultSection.style.display = 'none';
  if (pdfUrl) URL.revokeObjectURL(pdfUrl);
  pdfUrl = null;
  const ignored = all.length - 1;
  if (ignored > 0) {
    showError(`Hanya ${file.name} yang dipakai; ${ignored} file lain diabaikan.`);
  }
}

fileInput.addEventListener('change', () => {
  addFile(fileInput.files);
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
  addFile(event.dataTransfer.files);
});

function outputName() {
  const cleaned = filenameInput.value.trim()
    .replace(/\.pdf$/i, '')
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '-')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 100);
  return cleaned || 'tulung-compressed';
}

filenameInput.addEventListener('input', () => {
  if (!pdfUrl) return;
  downloadLink.download = `${outputName()}.pdf`;
});

convertBtn.addEventListener('click', async () => {
  if (!pdf) return;
  hideError();
  convertBtn.disabled = true;
  loadingEl.style.display = 'block';
  const source = pdf; // snapshot: file bisa diganti saat WASM dimuat
  try {
    const { kompres_pdf } = await loadWasm();
    if (pdf !== source) return; // pengguna sudah memilih file lain
    const compressed = kompres_pdf(source.data);
    if (!compressed?.length) throw new Error('hasil kompres kosong');
    const before = source.data.length;
    const after = compressed.length;
    // Hasil yang tidak lebih kecil tidak boleh jadi unduhan: pakai
    // file asli supaya pengguna tidak mengunduh file yang membesar.
    const useOriginal = after >= before;
    const pdfBytes = useOriginal ? source.data : compressed;
    const percent = Math.round((1 - after / before) * 100);
    const note = useOriginal
      ? `hasil kompres ${formatSize(after)} tidak lebih kecil, file asli dipakai`
      : `turun ${percent}%`;
    sizeInfo.textContent = `Ukuran awal ${formatSize(before)} -> unduhan ${formatSize(pdfBytes.length)} (${note}).`;
    const blob = new Blob([pdfBytes], { type: 'application/pdf' });
    if (pdfUrl) URL.revokeObjectURL(pdfUrl);
    pdfUrl = URL.createObjectURL(blob);
    downloadLink.href = pdfUrl;
    downloadLink.download = `${outputName()}.pdf`;
    pdfPreview.src = pdfUrl;
    resultSection.style.display = 'block';
    resultSection.scrollIntoView({ behavior: 'smooth' });
  } catch (error) {
    resultSection.style.display = 'none';
    showError(`Gagal mengompres PDF: ${errorText(error)}. Coba lagi atau muat ulang halaman.`);
  } finally {
    loadingEl.style.display = 'none';
    convertBtn.disabled = !pdf;
  }
});
