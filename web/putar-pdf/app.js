// Rotate PDF: shell web untuk tulung-pdf (WASM).
// Alur: baca file sebagai byte -> validasi jumlah halaman di WASM
// -> kirim ke putar_pdf() beserta derajat dan rentang halaman
// -> terima byte PDF hasil -> unduh + pratinjau. Tidak ada server.

const dropArea = document.getElementById('drop-area');
const fileInput = document.getElementById('file-input');
const fileSection = document.getElementById('file-section');
const fileInfo = document.getElementById('file-info');
const pagesInput = document.getElementById('pages');
const convertBtn = document.getElementById('convert-btn');
const loadingEl = document.getElementById('loading');
const errorEl = document.getElementById('error');
const resultSection = document.getElementById('result-section');
const filenameInput = document.getElementById('filename');
const downloadLink = document.getElementById('download-link');
const pdfPreview = document.getElementById('pdf-preview');

let pdf = null; // { name, data: Uint8Array, pages: number }
let wasmPromise = null;
let pdfUrl = null;
let degrees = 90;
let pickSeq = 0; // abaikan hasil baca file yang sudah digantikan pilihan baru
let stateVersion = 0; // naik tiap file/derajat/halaman berubah; batalkan convert basi

document.querySelectorAll('.option-buttons').forEach((group) => {
  group.addEventListener('change', (event) => {
    degrees = Number(event.target.value);
    stateVersion++;
    resultSection.style.display = 'none';
  });
});

function loadWasm() {
  if (!wasmPromise) {
    wasmPromise = import('../pkg-pdf/tulung_pdf.js').then(async (mod) => {
      await mod.default();
      return mod;
    }).catch((error) => {
      // Jangan simpan kegagalan selamanya: percobaan berikutnya harus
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

function keptNote() {
  return pdf ? ` File sebelumnya (${pdf.name}) tetap dipakai.` : '';
}

// Validasi pilihan halaman di shell supaya kesalahan ketik langsung
// dapat pesan spesifik, bukan error WASM generik sesudah klik.
// Mengembalikan daftar nomor 1-based (kosong = semua halaman).
// Aturan sama dengan parse_page_numbers di inti Rust.
function parsePages(spec, total) {
  if (!spec.trim()) return [];
  if (spec.length > 10000) throw new Error('Pilihan halaman terlalu panjang.');
  const pages = [];
  for (const raw of spec.split(',')) {
    const segment = raw.trim();
    if (!segment) throw new Error('Pilihan halaman ada yang kosong.');
    const match = /^\+?(\d+)(?:\s*-\s*\+?(\d+))?$/.exec(segment);
    if (!match) throw new Error(`Nomor halaman tidak valid: "${segment}"`);
    const start = Number(match[1]);
    const end = match[2] === undefined ? start : Number(match[2]);
    if (start > 4294967295 || end > 4294967295) {
      throw new Error(`Nomor halaman tidak valid: "${segment}"`);
    }
    if (start === 0 || end === 0) throw new Error('Nomor halaman mulai dari 1.');
    if (end < start) {
      throw new Error(`Rentang halaman terbalik: "${segment}". Tulis dari kecil ke besar.`);
    }
    if (end > total) {
      throw new Error(`Halaman ${end} di luar dokumen (${total} halaman).`);
    }
    for (let page = start; page <= end; page++) pages.push(page);
    if (pages.length > 200000) throw new Error('Pilihan halaman terlalu banyak.');
  }
  return pages;
}

async function addFile(fileListInput) {
  hideError();
  const seq = ++pickSeq;
  const all = Array.from(fileListInput);
  const picked = all.filter(isPdfFile);
  if (!picked.length) {
    showError(`Pilih file PDF.${keptNote()}`);
    return;
  }
  const file = picked[0];
  convertBtn.disabled = true;
  let data;
  try {
    data = new Uint8Array(await file.arrayBuffer());
  } catch {
    if (seq === pickSeq) {
      showError(`Gagal membaca ${file.name}. Coba pilih lagi.${keptNote()}`);
      convertBtn.disabled = !pdf;
    }
    return;
  }
  if (seq !== pickSeq) return; // sudah ada pilihan yang lebih baru
  if (!data.length) {
    showError(`${file.name} kosong (0 B), pilih PDF lain.${keptNote()}`);
    convertBtn.disabled = !pdf;
    return;
  }
  if (!hasPdfHeader(data)) {
    showError(`${file.name} bukan PDF yang valid (header %PDF- tidak ditemukan).${keptNote()}`);
    convertBtn.disabled = !pdf;
    return;
  }
  let mod;
  try {
    mod = await loadWasm();
  } catch (error) {
    if (seq === pickSeq) {
      showError(`Gagal memuat mesin PDF: ${errorText(error)}. Coba pilih file lagi.${keptNote()}`);
      convertBtn.disabled = !pdf;
    }
    return;
  }
  if (seq !== pickSeq) return;
  let pages;
  try {
    pages = mod.jumlah_halaman(data);
  } catch (error) {
    // PDF rusak/terenkripsi/tanpa halaman ditolak di sini, bukan
    // sesudah pengguna mengatur derajat lalu menekan Rotate.
    showError(`${file.name} tidak terbaca: ${errorText(error)}.${keptNote()}`);
    convertBtn.disabled = !pdf;
    return;
  }
  pdf = { name: file.name, data, pages };
  stateVersion++;
  pagesInput.value = ''; // rentang lama milik dokumen lama
  fileInfo.textContent =
    `${pdf.name} (${formatSize(pdf.data.length)} · ${pdf.pages} halaman)`;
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
  return cleaned || 'tulung-rotated';
}

pagesInput.addEventListener('input', () => {
  stateVersion++;
  resultSection.style.display = 'none';
});
filenameInput.addEventListener('input', () => {
  if (!pdfUrl) return;
  downloadLink.download = `${outputName()}.pdf`;
});

convertBtn.addEventListener('click', async () => {
  if (!pdf) return;
  hideError();
  const spec = pagesInput.value.trim();
  try {
    parsePages(spec, pdf.pages);
  } catch (error) {
    resultSection.style.display = 'none';
    showError(`${errorText(error)}.`);
    return;
  }
  convertBtn.disabled = true;
  loadingEl.style.display = 'block';
  const source = pdf; // snapshot: file/pengaturan bisa diganti saat WASM dimuat
  const chosenDegrees = degrees;
  const version = stateVersion;
  try {
    const { putar_pdf } = await loadWasm();
    if (pdf !== source || stateVersion !== version) return;
    const pdfBytes = putar_pdf(source.data, chosenDegrees, spec);
    if (!pdfBytes?.length) throw new Error('hasil putar kosong');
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
    showError(`Gagal memutar PDF: ${errorText(error)}. Coba lagi.`);
  } finally {
    loadingEl.style.display = 'none';
    convertBtn.disabled = !pdf;
  }
});
