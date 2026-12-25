// Organize Pages: shell web untuk tulung-pdf (WASM).
// Halaman tampil sebagai grid kartu nomor: geser kiri/kanan, hapus,
// reset. Input urutan teks ada di Detail untuk pengguna mahir.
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

let pdf = null; // { name, data: Uint8Array, pages: number }
let order = []; // nomor halaman 1-based sesuai urutan akhir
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

function renderPages() {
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
    left.disabled = index === 0;
    left.addEventListener('click', () => movePage(index, index - 1));
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'page-del';
    del.textContent = '×';
    del.title = 'Hapus halaman';
    del.addEventListener('click', () => {
      order.splice(index, 1);
      renderPages();
    });
    const right = document.createElement('button');
    right.type = 'button';
    right.textContent = '›';
    right.title = 'Geser kanan';
    right.disabled = index === order.length - 1;
    right.addEventListener('click', () => movePage(index, index + 1));
    actions.append(left, del, right);

    card.append(num, pos, actions);
    card.addEventListener('dragstart', (event) => {
      event.dataTransfer.setData('text/plain', index);
    });
    card.addEventListener('dragover', (event) => event.preventDefault());
    card.addEventListener('drop', (event) => {
      event.preventDefault();
      movePage(Number(event.dataTransfer.getData('text/plain')), index);
    });
    pageGrid.appendChild(card);
  });
  pageSummary.textContent = `${order.length} halaman`;
  orderInput.value = order.join(',');
  convertBtn.disabled = !pdf || order.length === 0;
}

function movePage(from, to) {
  if (to < 0 || to >= order.length || from === to) return;
  const [moved] = order.splice(from, 1);
  order.splice(to, 0, moved);
  renderPages();
}

resetBtn.addEventListener('click', () => {
  if (!pdf) return;
  order = Array.from({ length: pdf.pages }, (_, i) => i + 1);
  renderPages();
});

// Input Detail mengubah grid bila isinya nomor sederhana; rentang
// tetap diterima WASM saat Organize ditekan.
orderInput.addEventListener('change', () => {
  const numbers = orderInput.value.split(',')
    .map((part) => Number(part.trim()))
    .filter((n) => Number.isInteger(n) && n >= 1 && pdf && n <= pdf.pages);
  if (numbers.length && numbers.length === orderInput.value.split(',').length) {
    order = numbers;
    renderPages();
  }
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
  pdf = { name: file.name, data: new Uint8Array(buffer), pages: 0 };
  fileInfo.textContent = `${pdf.name} (${formatSize(pdf.data.length)})`;
  fileSection.style.display = 'block';
  resultSection.style.display = 'none';
  try {
    const { jumlah_halaman } = await loadWasm();
    pdf.pages = jumlah_halaman(pdf.data);
    fileInfo.textContent =
      `${pdf.name} (${formatSize(pdf.data.length)} · ${pdf.pages} halaman)`;
    order = Array.from({ length: pdf.pages }, (_, i) => i + 1);
    renderPages();
  } catch (error) {
    order = [];
    renderPages();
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

function outputName() {
  return (filenameInput.value.trim() || 'tulung-organized')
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
    const { atur_halaman, jumlah_halaman } = await loadWasm();
    const orderText = orderInput.value.trim() || order.join(',');
    const pdfBytes = atur_halaman(pdf.data, orderText);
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
    showError(`Gagal mengatur halaman: ${String(error).replace(/\.+$/, '')}. Coba muat ulang halaman.`);
  } finally {
    loadingEl.style.display = 'none';
    convertBtn.disabled = !pdf || order.length === 0;
  }
});
