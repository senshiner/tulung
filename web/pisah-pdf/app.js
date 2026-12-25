// Split PDF: shell web untuk tulung-pdf (WASM).
// Mode Each page (default) memecah tiap halaman jadi satu file.
// Mode Custom ranges memakai rentang seperti "1-2,3".
// Hasil daftar file, bisa diunduh satu-satu atau semua sebagai ZIP.
// Tidak ada server.

const dropArea = document.getElementById('drop-area');
const fileInput = document.getElementById('file-input');
const fileSection = document.getElementById('file-section');
const fileInfo = document.getElementById('file-info');
const rangesGroup = document.getElementById('ranges-group');
const rangesInput = document.getElementById('ranges');
const convertBtn = document.getElementById('convert-btn');
const loadingEl = document.getElementById('loading');
const errorEl = document.getElementById('error');
const resultSection = document.getElementById('result-section');
const resultCount = document.getElementById('result-count');
const resultList = document.getElementById('result-list');
const downloadAllBtn = document.getElementById('download-all');
const modeCards = document.querySelectorAll('.mode-card');

let pdf = null; // { name, data: Uint8Array, pages: number|null }
let wasmPromise = null;
let resultFiles = []; // { name, bytes, url }
let stateVersion = 0; // naik tiap file/mode/rentang berubah
let addGeneration = 0; // pilihan file terakhir yang menang
let validating = false;
let converting = false;

function loadWasm() {
  if (!wasmPromise) {
    wasmPromise = import('../pkg-pdf/tulung_pdf.js').then(async (mod) => {
      await mod.default();
      return mod;
    });
    // Kegagalan muat tidak boleh mengunci tombol selamanya:
    // kosongkan cache supaya percobaan berikutnya memuat lagi.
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

function isPdfFile(file) {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
}

// Header "%PDF-" wajib ada di 1024 byte pertama (spesifikasi PDF
// mengizinkan sampah di depannya). Menangkap file kosong dan file
// bukan-PDF yang diganti nama jadi .pdf.
function hasPdfHeader(data) {
  const head = new TextDecoder('latin1').decode(data.subarray(0, 1024));
  return head.includes('%PDF-');
}

function selectedMode() {
  return document.querySelector('input[name="split-mode"]:checked').value;
}

// Hasil hanya valid untuk file/mode/rentang persis saat dibuat.
// Membuangnya juga mencabut URL unduhan supaya blob lama bebas.
function hideResult() {
  resultSection.style.display = 'none';
  resultFiles.forEach((file) => URL.revokeObjectURL(file.url));
  resultFiles = [];
}

function refreshConvert() {
  convertBtn.disabled = !pdf || validating || converting;
}

modeCards.forEach((card) => {
  card.addEventListener('change', () => {
    modeCards.forEach((c) => c.classList.remove('selected'));
    card.classList.add('selected');
    rangesGroup.style.display = selectedMode() === 'custom' ? 'block' : 'none';
    stateVersion += 1;
    hideResult();
  });
});

async function addFile(fileListInput) {
  const all = Array.from(fileListInput);
  if (!all.length) return;
  const generation = ++addGeneration;
  hideError();
  const picked = all.filter(isPdfFile);
  if (!picked.length) {
    showError(pdf
      ? `File ditolak, bukan PDF: ${all.map((f) => f.name).join(', ')}. File lama tetap dipakai.`
      : 'Pilih file PDF.');
    return;
  }
  const file = picked[0];
  const extras = all.filter((f) => f !== file);
  validating = true;
  refreshConvert();
  let data;
  try {
    data = new Uint8Array(await file.arrayBuffer());
  } catch {
    if (generation !== addGeneration) return;
    validating = false;
    refreshConvert();
    showError(pdf
      ? `File ${file.name} tidak terbaca. File lama tetap dipakai.`
      : `File ${file.name} tidak terbaca.`);
    return;
  }
  if (generation !== addGeneration) return; // pilihan lebih baru menang
  if (!hasPdfHeader(data)) {
    validating = false;
    refreshConvert();
    showError(pdf
      ? `File ditolak, bukan PDF valid: ${file.name}. File lama tetap dipakai.`
      : `File ditolak, bukan PDF valid: ${file.name}. Pilih file PDF.`);
    return;
  }
  // File baru baru menggantikan yang lama sesudah terbukti terbaca,
  // jadi file rusak tidak menghancurkan keadaan yang masih jalan.
  // Pengecualian: mesin WASM gagal dimuat (mis. jaringan) bukan
  // salah file; file diterima dan tombol Split jadi jalur retry.
  let wasm = null;
  try {
    wasm = await loadWasm();
  } catch { /* ditangani di bawah sebagai pages=null */ }
  if (generation !== addGeneration) return;
  let pages = null;
  if (wasm) {
    try {
      pages = wasm.jumlah_halaman(data);
    } catch (error) {
      validating = false;
      refreshConvert();
      showError(pdf
        ? `File tidak terbaca: ${errorText(error)}. File lama tetap dipakai.`
        : `File tidak terbaca: ${errorText(error)}.`);
      return;
    }
  }
  if (generation !== addGeneration) return;
  pdf = { name: file.name, data, pages };
  stateVersion += 1;
  validating = false;
  fileInfo.textContent = pages === null
    ? `${pdf.name} (${formatSize(pdf.data.length)})`
    : `${pdf.name} (${formatSize(pdf.data.length)} · ${pages} halaman)`;
  fileSection.style.display = 'block';
  hideResult();
  refreshConvert();
  if (!wasm) {
    showError('Mesin PDF gagal dimuat. Periksa koneksi lalu tekan Split PDF untuk mencoba lagi.');
  } else if (extras.length) {
    showError(`Hanya file pertama yang dipakai: ${file.name}. File lain diabaikan: ${extras.map((f) => f.name).join(', ')}.`);
  } else {
    hideError();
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
  if (!event.dataTransfer.files.length) {
    showError('Tidak ada file yang dijatuhkan. Pilih file PDF.');
    return;
  }
  addFile(event.dataTransfer.files);
});

// Nama hasil mengikuti mode: page-1.pdf atau pages-1-2.pdf.
function resultNames(mode, count) {
  if (mode === 'each') {
    return Array.from({ length: count }, (_, i) => `page-${i + 1}.pdf`);
  }
  const groups = rangesInput.value.split(',').map((g) => g.trim()).filter(Boolean);
  const used = new Set();
  return Array.from({ length: count }, (_, i) => {
    const base = groups[i] ? `pages-${groups[i].replace(/\s+/g, '')}` : `pages-${i + 1}`;
    let name = `${base}.pdf`;
    let n = 2;
    while (used.has(name)) { name = `${base}-${n}.pdf`; n += 1; }
    used.add(name);
    return name;
  });
}

// ZIP metode store (tanpa kompresi), cukup untuk membungkus PDF hasil
// yang memang sudah terkompresi. Dibuat sendiri, tanpa library.
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(bytes) {
  let crc = -1;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ bytes[i]) & 0xff];
  }
  return (crc ^ -1) >>> 0;
}

function zipStore(files) {
  const encoder = new TextEncoder();
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const crc = crc32(file.bytes);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(12, 0x21, true); // tanggal DOS 1980-01-01, bukan nol
    local.setUint32(14, crc, true);
    local.setUint32(18, file.bytes.length, true);
    local.setUint32(22, file.bytes.length, true);
    local.setUint16(26, name.length, true);
    chunks.push(new Uint8Array(local.buffer), name, file.bytes);

    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    entry.setUint16(6, 20, true);
    entry.setUint16(14, 0x21, true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, file.bytes.length, true);
    entry.setUint32(24, file.bytes.length, true);
    entry.setUint16(28, name.length, true);
    entry.setUint32(42, offset, true);
    central.push(new Uint8Array(entry.buffer), name);
    offset += 30 + name.length + file.bytes.length;
  }
  const centralSize = central.reduce((sum, part) => sum + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...chunks, ...central, new Uint8Array(end.buffer)],
    { type: 'application/zip' });
}


rangesInput.addEventListener('input', () => {
  stateVersion += 1;
  hideResult();
});
downloadAllBtn.addEventListener('click', () => {
  if (!resultFiles.length) return;
  const url = URL.createObjectURL(zipStore(resultFiles));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'tulung-split.zip';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
});

convertBtn.addEventListener('click', async () => {
  if (!pdf || validating || converting) return;
  hideError();
  const mode = selectedMode();
  if (mode === 'custom' && !rangesInput.value.trim()) {
    showError('Tulis rentang, contoh 1-2,3.');
    return;
  }
  converting = true;
  refreshConvert();
  loadingEl.style.display = 'block';
  const version = stateVersion;
  const snapshot = pdf;
  const ranges = mode === 'each' ? '' : rangesInput.value.trim();
  try {
    let wasm;
    try {
      wasm = await loadWasm();
    } catch (error) {
      showError(`Gagal memuat mesin PDF: ${errorText(error)}. Periksa koneksi lalu coba lagi.`);
      return;
    }
    // String kosong di WASM berarti satu file per halaman.
    const parts = wasm.pisah_pdf(snapshot.data, ranges);
    if (version !== stateVersion) return; // keadaan berubah: hasil basi
    hideResult();
    const names = resultNames(mode, parts.length);
    resultFiles = parts.map((bytes, index) => ({
      name: names[index],
      bytes,
      url: URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' })),
    }));
    resultList.innerHTML = '';
    resultFiles.forEach((file) => {
      const row = document.createElement('div');
      row.className = 'result-file';
      const name = document.createElement('span');
      name.className = 'file-name';
      name.textContent = file.name;
      const size = document.createElement('span');
      size.className = 'file-size';
      size.textContent = formatSize(file.bytes.length);
      const link = document.createElement('a');
      link.href = file.url;
      link.download = file.name;
      link.textContent = 'Download';
      row.append(name, size, link);
      resultList.appendChild(row);
    });
    resultCount.textContent = resultFiles.length;
    downloadAllBtn.style.display = resultFiles.length > 1 ? '' : 'none';
    resultSection.style.display = 'block';
    resultSection.scrollIntoView({ behavior: 'smooth' });
  } catch (error) {
    hideResult();
    showError(`Gagal memisahkan PDF: ${errorText(error)}.`);
  } finally {
    converting = false;
    loadingEl.style.display = 'none';
    refreshConvert();
  }
});
