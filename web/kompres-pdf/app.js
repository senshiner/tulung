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

function loadWasm() {
  if (!wasmPromise) {
    wasmPromise = import('../pkg-pdf/tulung_pdf.js').then(async (mod) => {
      await mod.default();
      return mod;
    });
  }
  return wasmPromise;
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

async function addFile(fileListInput) {
  hideError();
  const picked = Array.from(fileListInput).filter(isPdfFile);
  if (!picked.length) {
    showError('Pilih file PDF.');
    return;
  }
  const file = picked[0];
  const buffer = await file.arrayBuffer();
  pdf = { name: file.name, data: new Uint8Array(buffer) };
  fileInfo.textContent = `${pdf.name} (${formatSize(pdf.data.length)})`;
  fileSection.style.display = 'block';
  convertBtn.disabled = false;
  resultSection.style.display = 'none';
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
  return (filenameInput.value.trim() || 'tulung-compressed')
    .replace(/[\\/:*?"<>|]/g, '-');
}

filenameInput.addEventListener('input', () => {
  if (!pdfUrl) return;
  downloadLink.download = `${outputName()}.pdf`;
});

convertBtn.addEventListener('click', async () => {
  hideError();
  convertBtn.disabled = true;
  loadingEl.style.display = 'block';
  try {
    const { kompres_pdf } = await loadWasm();
    const pdfBytes = kompres_pdf(pdf.data);
    const before = pdf.data.length;
    const after = pdfBytes.length;
    const percent = Math.round((1 - after / before) * 100);
    const note = percent > 0 ? `turun ${percent}%` : percent < 0 ? `naik ${-percent}%, file sudah optimal` : 'ukuran sama, file sudah optimal';
    sizeInfo.textContent = `Ukuran awal ${formatSize(before)} -> hasil ${formatSize(after)} (${note}).`;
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
    showError(`Gagal mengompres PDF: ${String(error).replace(/\.+$/, '')}. Coba muat ulang halaman.`);
  } finally {
    loadingEl.style.display = 'none';
    convertBtn.disabled = !pdf;
  }
});
