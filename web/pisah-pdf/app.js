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

function selectedMode() {
  return document.querySelector('input[name="split-mode"]:checked').value;
}

modeCards.forEach((card) => {
  card.addEventListener('change', () => {
    modeCards.forEach((c) => c.classList.remove('selected'));
    card.classList.add('selected');
    rangesGroup.style.display = selectedMode() === 'custom' ? 'block' : 'none';
    resultSection.style.display = 'none';
  });
});

async function addFile(fileListInput) {
  hideError();
  const picked = Array.from(fileListInput).filter(isPdfFile);
  if (!picked.length) {
    showError('Pilih file PDF.');
    return;
  }
  const file = picked[0];
  const buffer = await file.arrayBuffer();
  pdf = { name: file.name, data: new Uint8Array(buffer), pages: null };
  fileInfo.textContent = `${pdf.name} (${formatSize(pdf.data.length)})`;
  fileSection.style.display = 'block';
  convertBtn.disabled = false;
  resultSection.style.display = 'none';
  try {
    const { jumlah_halaman } = await loadWasm();
    pdf.pages = jumlah_halaman(pdf.data);
    fileInfo.textContent =
      `${pdf.name} (${formatSize(pdf.data.length)} · ${pdf.pages} halaman)`;
  } catch (error) {
    showError(`File tidak terbaca: ${String(error).replace(/\.+$/, '')}.`);
    convertBtn.disabled = true;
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
    local.setUint32(14, crc, true);
    local.setUint32(18, file.bytes.length, true);
    local.setUint32(22, file.bytes.length, true);
    local.setUint16(26, name.length, true);
    chunks.push(new Uint8Array(local.buffer), name, file.bytes);

    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    entry.setUint16(6, 20, true);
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

rangesInput.addEventListener('input', () => { resultSection.style.display = 'none'; });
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
  hideError();
  const mode = selectedMode();
  if (mode === 'custom' && !rangesInput.value.trim()) {
    showError('Tulis rentang, contoh 1-2,3.');
    return;
  }
  convertBtn.disabled = true;
  loadingEl.style.display = 'block';
  try {
    const { pisah_pdf } = await loadWasm();
    // String kosong di WASM berarti satu file per halaman.
    const parts = pisah_pdf(pdf.data, mode === 'each' ? '' : rangesInput.value.trim());
    resultFiles.forEach((file) => URL.revokeObjectURL(file.url));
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
    resultSection.style.display = 'none';
    showError(`Gagal memisahkan PDF: ${String(error).replace(/\.+$/, '')}. Coba muat ulang halaman.`);
  } finally {
    loadingEl.style.display = 'none';
    convertBtn.disabled = !pdf;
  }
});
