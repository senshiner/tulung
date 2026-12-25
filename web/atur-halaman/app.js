// Organize Pages: shell web untuk tulung-pdf (WASM).
// Halaman tampil sebagai grid kartu nomor: geser kiri/kanan, hapus,
// reset. Input urutan teks ada di Detail untuk pengguna mahir dan
// selalu disinkronkan dengan grid (rentang dan duplikat termasuk).
// Tidak ada server.

const dropArea = document.getElementById('drop-area');
const fileInput = document.getElementById('file-input');
const fileSection = document.getElementById('file-section');
const fileInfo = document.getElementById('file-info');
const pageGrid = document.getElementById('page-grid');
const pageSummary = document.getElementById('page-summary');
const resetBtn = document.getElementById('reset-pages');
const orderInput = document.getElementById('order');
const convertBtn = document.getElementById('convert-btn');
const loadingEl = document.getElementById('loading');
const errorEl = document.getElementById('error');
const resultSection = document.getElementById('result-section');
const resultSummary = document.getElementById('result-summary');
const filenameInput = document.getElementById('filename');
const downloadLink = document.getElementById('download-link');

const DRAG_TYPE = 'application/x-tulung-page';
const MAX_ORDER = 10000; // grid tidak sanggup menggambar lebih dari ini

let pdf = null; // { name, data: Uint8Array, pages: number }
let order = []; // nomor halaman 1-based sesuai urutan akhir
let orderValid = true; // false bila teks Detail tidak valid; convert dikunci
let wasmPromise = null;
let pdfUrl = null;
let pickSeq = 0; // abaikan hasil baca file yang sudah digantikan pilihan baru
let stateVersion = 0; // naik tiap file/urutan berubah; batalkan convert basi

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

function convertDisabled() {
  return !pdf || order.length === 0 || !orderValid;
}

// Baca urutan teks ("3,1,2", rentang "2-4", duplikat boleh) menjadi
// daftar nomor 1-based. Aturan sama dengan parse_page_numbers di
// inti Rust, ditambah batas jumlah kartu grid.
function parseOrder(spec, total) {
  if (spec.length > 10000) throw new Error('Urutan halaman terlalu panjang.');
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
    if (pages.length > MAX_ORDER) {
      throw new Error(`Urutan halaman terlalu banyak (maksimal ${MAX_ORDER} halaman).`);
    }
  }
  return pages;
}

function renderPages() {
  stateVersion++;
  resultSection.style.display = 'none';
  pageGrid.innerHTML = '';
  order.forEach((page, index) => {
    const card = document.createElement('div');
    card.className = 'page-card';
    card.draggable = true;
    card.dataset.index = index;

    const num = document.createElement('span');
    num.className = 'page-num';
    num.textContent = page;
    const pos = document.createElement('span');
    pos.className = 'page-pos';
    pos.textContent = `posisi ${index + 1}`;

    const actions = document.createElement('div');
    actions.className = 'page-actions';
    const left = document.createElement('button');
    left.type = 'button';
    left.textContent = '‹';
    left.title = 'Geser kiri';
    left.setAttribute('aria-label', `Geser halaman ${page} ke kiri`);
    left.disabled = index === 0;
    left.addEventListener('click', () => movePage(index, index - 1));
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'page-del';
    del.textContent = '×';
    del.title = 'Hapus halaman';
    del.setAttribute('aria-label', `Hapus halaman ${page}`);
    del.addEventListener('click', () => {
      order.splice(index, 1);
      renderPages();
    });
    const right = document.createElement('button');
    right.type = 'button';
    right.textContent = '›';
    right.title = 'Geser kanan';
    right.setAttribute('aria-label', `Geser halaman ${page} ke kanan`);
    right.disabled = index === order.length - 1;
    right.addEventListener('click', () => movePage(index, index + 1));
    actions.append(left, del, right);

    card.append(num, pos, actions);
    card.addEventListener('dragstart', (event) => {
      event.dataTransfer.setData(DRAG_TYPE, String(index));
      event.dataTransfer.effectAllowed = 'move';
    });
    card.addEventListener('dragover', (event) => {
      // Hanya terima seretan kartu halaman sendiri, bukan teks/file
      // dari luar yang kebetulan dijatuhkan ke grid.
      if (Array.from(event.dataTransfer.types || []).includes(DRAG_TYPE)) {
        event.preventDefault();
      }
    });
    card.addEventListener('drop', (event) => {
      if (!Array.from(event.dataTransfer.types || []).includes(DRAG_TYPE)) return;
      event.preventDefault();
      const raw = event.dataTransfer.getData(DRAG_TYPE);
      if (!/^\d+$/.test(raw)) return;
      movePage(Number(raw), index);
    });
    pageGrid.appendChild(card);
  });
  pageSummary.textContent = order.length
    ? `${order.length} halaman`
    : '0 halaman — tekan Reset untuk memulihkan';
  orderInput.value = order.join(',');
  orderValid = true;
  convertBtn.disabled = convertDisabled();
}

function movePage(from, to) {
  if (!Number.isInteger(from) || from < 0 || from >= order.length) return;
  if (!Number.isInteger(to) || to < 0 || to >= order.length || from === to) return;
  const [moved] = order.splice(from, 1);
  order.splice(to, 0, moved);
  renderPages();
}

resetBtn.addEventListener('click', () => {
  if (!pdf) return;
  hideError();
  order = Array.from({ length: pdf.pages }, (_, i) => i + 1);
  renderPages();
});

// Sinkronkan teks Detail ke grid. Teks kosong berarti kembali ke
// urutan grid; teks tidak valid mengunci convert dan grid tidak
// disentuh, supaya pengguna bisa memperbaiki ketikannya.
function syncOrderInput() {
  if (!pdf) return false;
  const spec = orderInput.value.trim();
  if (!spec) {
    orderInput.value = order.join(',');
    orderValid = true;
    hideError();
    convertBtn.disabled = convertDisabled();
    return true;
  }
  let numbers;
  try {
    numbers = parseOrder(spec, pdf.pages);
  } catch (error) {
    orderValid = false;
    stateVersion++;
    resultSection.style.display = 'none';
    showError(`${errorText(error)}. Perbaiki urutan halaman.`);
    convertBtn.disabled = true;
    return false;
  }
  hideError();
  order = numbers;
  renderPages();
  return true;
}

orderInput.addEventListener('input', () => {
  stateVersion++;
  resultSection.style.display = 'none';
});
orderInput.addEventListener('change', syncOrderInput);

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
  convertBtn.disabled = true; // jangan convert state lama selagi file baru dibaca
  const restore = () => { convertBtn.disabled = convertDisabled(); };
  let data;
  try {
    data = new Uint8Array(await file.arrayBuffer());
  } catch {
    if (seq === pickSeq) {
      showError(`Gagal membaca ${file.name}. Coba pilih lagi.${keptNote()}`);
      restore();
    }
    return;
  }
  if (seq !== pickSeq) return; // sudah ada pilihan yang lebih baru
  if (!data.length) {
    showError(`${file.name} kosong (0 B), pilih PDF lain.${keptNote()}`);
    restore();
    return;
  }
  if (!hasPdfHeader(data)) {
    showError(`${file.name} bukan PDF yang valid (header %PDF- tidak ditemukan).${keptNote()}`);
    restore();
    return;
  }
  let mod;
  try {
    mod = await loadWasm();
  } catch (error) {
    if (seq === pickSeq) {
      showError(`Gagal memuat mesin PDF: ${errorText(error)}. Coba pilih file lagi.${keptNote()}`);
      restore();
    }
    return;
  }
  if (seq !== pickSeq) return;
  let pages;
  try {
    pages = mod.jumlah_halaman(data);
  } catch (error) {
    // File rusak tidak boleh menghancurkan grid/urutan file lama.
    showError(`${file.name} tidak terbaca: ${errorText(error)}.${keptNote()}`);
    restore();
    return;
  }
  pdf = { name: file.name, data, pages };
  fileInfo.textContent =
    `${pdf.name} (${formatSize(pdf.data.length)} · ${pdf.pages} halaman)`;
  fileSection.style.display = 'block';
  resultSection.style.display = 'none';
  if (pdfUrl) URL.revokeObjectURL(pdfUrl);
  pdfUrl = null;
  order = Array.from({ length: pdf.pages }, (_, i) => i + 1);
  renderPages();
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
  return cleaned || 'tulung-organized';
}

filenameInput.addEventListener('input', () => {
  if (!pdfUrl) return;
  downloadLink.download = `${outputName()}.pdf`;
});

convertBtn.addEventListener('click', async () => {
  if (!pdf) return;
  // Teks Detail yang belum sempat sinkron (mis. klik tanpa blur)
  // divalidasi dulu; grid adalah sumber kebenaran sesudahnya.
  if (orderInput.value.trim() !== order.join(',') && !syncOrderInput()) return;
  if (!order.length || !orderValid) return;
  hideError();
  convertBtn.disabled = true;
  loadingEl.style.display = 'block';
  const source = pdf; // snapshot: file/urutan bisa diganti saat WASM dimuat
  const orderText = order.join(',');
  const version = stateVersion;
  try {
    const { atur_halaman, jumlah_halaman } = await loadWasm();
    if (pdf !== source || stateVersion !== version) return;
    const pdfBytes = atur_halaman(source.data, orderText);
    if (!pdfBytes?.length) throw new Error('hasil atur halaman kosong');
    const blob = new Blob([pdfBytes], { type: 'application/pdf' });
    if (pdfUrl) URL.revokeObjectURL(pdfUrl);
    pdfUrl = URL.createObjectURL(blob);
    downloadLink.href = pdfUrl;
    downloadLink.download = `${outputName()}.pdf`;
    resultSummary.innerHTML = '';
    [`${jumlah_halaman(pdfBytes)} halaman`, formatSize(pdfBytes.length)].forEach((text) => {
      const chip = document.createElement('span');
      chip.className = 'chip';
      chip.textContent = text;
      resultSummary.appendChild(chip);
    });
    resultSection.style.display = 'block';
    resultSection.scrollIntoView({ behavior: 'smooth' });
  } catch (error) {
    resultSection.style.display = 'none';
    showError(`Gagal mengatur halaman: ${errorText(error)}. Coba lagi.`);
  } finally {
    loadingEl.style.display = 'none';
    convertBtn.disabled = convertDisabled();
  }
});
