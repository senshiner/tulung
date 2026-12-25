// Bulk Vector: banyak gambar jadi SVG, unduh ZIP. Semua di browser.
const $ = (id) => document.getElementById(id);
const drop = $('drop-area'), input = $('file-input'), status = $('status');
const traceBtn = $('trace-btn'), zipBtn = $('zip-btn'), clearBtn = $('clear-btn');
const DETAIL = ['Rendah', 'Sedang', 'Tinggi'];
const MAX_FILES = 50;
let items = [];
let tracing = false;
let toastTimer = null;

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}
function setStatus(msg, error = false) {
  status.textContent = msg;
  status.classList.toggle('error', error);
}
function isImage(file) {
  if (file.type === 'image/png' || file.type === 'image/jpeg') return true;
  return /\.(png|jpe?g)$/i.test(file.name);
}
function baseName(name) {
  return name.replace(/\.[^.]+$/, '').replace(/[^\w-]+/g, '-') || 'gambar';
}
function uniqueSvgName(name, used) {
  const base = baseName(name);
  let candidate = `${base}.svg`;
  let n = 2;
  while (used.has(candidate.toLowerCase())) {
    candidate = `${base}-${n}.svg`;
    n++;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

function render() {
  const list = $('file-list');
  list.textContent = '';
  for (const item of items) {
    const row = document.createElement('li');
    row.className = 'file-row';
    const name = document.createElement('span');
    name.className = 'file-name';
    name.textContent = item.file.name;
    name.title = item.file.name;
    const state = document.createElement('span');
    state.className = `file-state ${item.stateClass}`;
    state.textContent = item.state;
    row.append(name, state);
    list.appendChild(row);
  }
  $('list-panel').hidden = items.length === 0;
  const ready = items.filter((i) => i.svg).length;
  traceBtn.disabled = tracing || !items.some((i) => i.accepted);
  zipBtn.disabled = tracing || ready === 0;
  clearBtn.disabled = items.length === 0;
}

function setProgress(doneCount, total) {
  const bar = $('progress');
  bar.hidden = total === 0;
  $('progress-fill').style.width =
    total ? `${Math.round((doneCount / total) * 100)}%` : '0';
}

function addFiles(files) {
  const incoming = [...files];
  if (!incoming.length) return;
  let rejected = [];
  for (const file of incoming) {
    if (items.length >= MAX_FILES) {
      rejected.push(file.name);
      continue;
    }
    if (!isImage(file)) {
      items.push({ file, accepted: false, svg: null, svgName: null,
                   state: 'Ditolak', stateClass: 'err' });
      rejected.push(file.name);
    } else {
      items.push({ file, accepted: true, svg: null, svgName: null,
                   state: 'Menunggu', stateClass: '' });
    }
  }
  setProgress(0, 0);
  render();
  if (rejected.length) {
    setStatus(`Ditolak: ${rejected.join(', ')}. Pakai PNG atau JPG.`, true);
  } else {
    setStatus(`${items.length} gambar siap. Tekan Trace All.`);
  }
}

input.addEventListener('change', () => { addFiles(input.files); input.value = ''; });
$('pick-btn').addEventListener('click', () => input.click());
for (const ev of ['dragenter', 'dragover']) {
  drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('drag'); });
}
for (const ev of ['dragleave', 'drop']) {
  drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('drag'); });
}
drop.addEventListener('drop', (e) => addFiles(e.dataTransfer.files));
clearBtn.addEventListener('click', () => {
  items = [];
  setProgress(0, 0);
  render();
  setStatus('Belum ada gambar.');
});
for (const id of ['colors', 'detail', 'threshold']) {
  $(id).addEventListener('input', () => {
    $('colors-out').textContent = $('colors').value;
    $('detail-out').textContent = DETAIL[$('detail').value];
    $('threshold-out').textContent = $('threshold').value;
    if (items.some((i) => i.svg)) {
      items.forEach((i) => { i.svg = null; i.svgName = null; if (i.accepted) { i.state = 'Menunggu'; i.stateClass = ''; } });
      setProgress(0, 0);
      render();
      setStatus('Pengaturan berubah. Tekan Trace All lagi.');
    }
  });
}

traceBtn.addEventListener('click', async () => {
  const queue = items.filter((i) => i.accepted);
  if (!queue.length || tracing) return;
  tracing = true;
  traceBtn.disabled = true;
  zipBtn.disabled = true;
  setProgress(0, queue.length);
  setStatus('Membuat vector.');
  let wasm;
  try {
    wasm = await import('../pkg-trace/tulung_trace.js');
    await wasm.default();
  } catch (err) {
    tracing = false;
    setProgress(0, 0);
    setStatus('Mesin trace gagal dimuat. Coba lagi.', true);
    render();
    return;
  }
  const used = new Set();
  let done = 0, failed = [];
  for (const item of queue) {
    item.state = 'Membuat';
    item.stateClass = 'busy';
    item.svg = null;
    render();
    try {
      const bytes = new Uint8Array(await item.file.arrayBuffer());
      item.svg = wasm.trace_image(
        bytes,
        Number($('colors').value),
        Number($('detail').value),
        Number($('threshold').value),
      );
      item.svgName = uniqueSvgName(item.file.name, used);
      item.state = 'Siap';
      item.stateClass = 'ok';
      done++;
    } catch (err) {
      item.svg = null;
      item.state = 'Gagal';
      item.stateClass = 'err';
      failed.push(item.file.name);
    }
    setProgress(done + failed.length, queue.length);
    render();
  }
  tracing = false;
  if (failed.length) {
    setStatus(`${done} SVG siap. Gagal: ${failed.join(', ')}.`, done === 0);
  } else {
    setStatus(`${done} SVG siap diunduh.`);
    toast(`${done} SVG siap diunduh.`);
  }
  render();
});

// ZIP metode store, tanpa library. Pola sama dengan layer-splitter.
let crcTable = null;
function crc32(bytes) {
  if (!crcTable) {
    crcTable = [];
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function zipStore(files) {
  const encoder = new TextEncoder();
  const chunks = [];
  const directory = [];
  let offset = 0;
  for (const entry of files) {
    const nameBytes = encoder.encode(entry.name);
    const crc = crc32(entry.bytes);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(8, 0, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, entry.bytes.length, true);
    local.setUint32(22, entry.bytes.length, true);
    local.setUint16(26, nameBytes.length, true);
    chunks.push(new Uint8Array(local.buffer), nameBytes, entry.bytes);
    const dir = new DataView(new ArrayBuffer(46));
    dir.setUint32(0, 0x02014b50, true);
    dir.setUint16(4, 20, true);
    dir.setUint16(6, 20, true);
    dir.setUint32(16, crc, true);
    dir.setUint32(20, entry.bytes.length, true);
    dir.setUint32(24, entry.bytes.length, true);
    dir.setUint16(28, nameBytes.length, true);
    dir.setUint32(42, offset, true);
    directory.push(new Uint8Array(dir.buffer), nameBytes);
    offset += 30 + nameBytes.length + entry.bytes.length;
  }
  const dirSize = directory.reduce((sum, c) => sum + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, dirSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...chunks, ...directory, new Uint8Array(end.buffer)],
    { type: 'application/zip' });
}

zipBtn.addEventListener('click', () => {
  const ready = items.filter((i) => i.svg);
  if (!ready.length) return;
  const encoder = new TextEncoder();
  const blob = zipStore(ready.map((i) => ({
    name: i.svgName,
    bytes: encoder.encode(i.svg),
  })));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'bulk-vector.zip';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  setStatus('ZIP siap diunduh.');
  toast('ZIP siap diunduh.');
});

render();
