// Trace SVG: gambar jadi vector, semua di browser.
const $ = (id) => document.getElementById(id);
const drop = $('drop-area'), input = $('file-input'), status = $('status');
const traceBtn = $('trace-btn'), downloadBtn = $('download-btn'), clearBtn = $('clear-btn');
const DETAIL = ['Rendah', 'Sedang', 'Tinggi'];
let fileBytes = null, fileName = 'tulung-trace', svgText = null, toastTimer = null;
let engine = 'smooth', sourceFile = null;
for (const tab of document.querySelectorAll('.engine-tab')) {
  tab.addEventListener('click', () => {
    engine = tab.dataset.engine;
    for (const t of document.querySelectorAll('.engine-tab')) {
      t.setAttribute('aria-selected', String(t === tab));
    }
    $('engine-out').textContent = tab.textContent;
    if (fileBytes) setStatus('Engine diganti. Tekan Trace lagi.');
  });
}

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
async function pick(file) {
  if (!file) return;
  if (!isImage(file)) {
    setStatus('File tidak terbaca. Pakai PNG atau JPG.', true);
    toast('File tidak terbaca. Pakai PNG atau JPG.');
    return;
  }
  sourceFile = file;
  fileBytes = new Uint8Array(await file.arrayBuffer());
  fileName = file.name.replace(/\.[^.]+$/, '') || 'tulung-trace';
  svgText = null;
  $('before-img').src = URL.createObjectURL(file);
  $('canvas-empty').hidden = true;
  $('compare').hidden = false;
  $('after-wrap').hidden = true;
  $('after-tag').hidden = true;
  $('compare-range').hidden = true;
  $('stats').hidden = true;
  traceBtn.disabled = false;
  clearBtn.disabled = false;
  downloadBtn.disabled = true;
  setStatus('Gambar siap. Tekan Trace.');
}
input.addEventListener('change', () => { pick(input.files[0]); input.value = ''; });
$('pick-btn').addEventListener('click', () => input.click());
for (const ev of ['dragenter', 'dragover']) {
  drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('drag'); });
}
for (const ev of ['dragleave', 'drop']) {
  drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('drag'); });
}
drop.addEventListener('drop', (e) => pick(e.dataTransfer.files[0]));
clearBtn.addEventListener('click', () => {
  fileBytes = null; svgText = null;
  $('compare').hidden = true;
  $('canvas-empty').hidden = false;
  $('stats').hidden = true;
  traceBtn.disabled = true; downloadBtn.disabled = true; clearBtn.disabled = true;
  setStatus('Belum ada gambar.');
});
for (const tab of document.querySelectorAll('.tab[data-soon]')) {
  tab.addEventListener('click', () => toast('Segera.'));
}
for (const id of ['colors', 'detail', 'threshold']) {
  $(id).addEventListener('input', () => {
    $('colors-out').textContent = $('colors').value;
    $('detail-out').textContent = DETAIL[$('detail').value];
    $('threshold-out').textContent = $('threshold').value;
  });
}
$('compare-range').addEventListener('input', (e) => {
  $('after-wrap').style.clipPath = `inset(0 0 0 ${e.target.value}%)`;
});
traceBtn.addEventListener('click', async () => {
  if (!fileBytes) return;
  traceBtn.disabled = true;
  setStatus('Membuat vector.');
  try {
    if (engine === 'smooth') {
      const wasm = await import('../pkg-trace/tulung_trace.js');
      await wasm.default();
      svgText = wasm.trace_image(
        fileBytes,
        Number($('colors').value),
        Number($('detail').value),
        Number($('threshold').value),
      );
    } else {
      const bmp = await createImageBitmap(sourceFile);
      const scale = Math.min(1, 1024 / Math.max(bmp.width, bmp.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bmp.width * scale));
      canvas.height = Math.max(1, Math.round(bmp.height * scale));
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      svgText = window.TulungEngines.trace(
        ctx.getImageData(0, 0, canvas.width, canvas.height),
        { engine, colors: Number($('colors').value),
          detail: Number($('detail').value),
          threshold: Number($('threshold').value) },
      );
    }
    const url = URL.createObjectURL(new Blob([svgText], { type: 'image/svg+xml' }));
    $('after-img').src = url;
    $('after-wrap').hidden = false;
    $('after-wrap').style.clipPath = 'inset(0 0 0 50%)';
    $('after-tag').hidden = false;
    $('compare-range').hidden = false;
    $('compare-range').value = 50;
    const paths = (svgText.match(/<path/g) || []).length;
    const colors = new Set(svgText.match(/fill="[^"]+"/g) || []).size;
    $('stat-path').textContent = paths;
    $('stat-color').textContent = colors;
    $('stat-size').textContent = `${Math.max(1, Math.round(svgText.length / 1024))} KB`;
    $('stats').hidden = false;
    downloadBtn.disabled = false;
    setStatus('SVG siap diunduh.');
    toast('SVG siap diunduh.');
  } catch (err) {
    setStatus(String(err && err.message ? err.message : err), true);
  } finally {
    traceBtn.disabled = false;
  }
});
downloadBtn.addEventListener('click', () => {
  if (!svgText) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([svgText], { type: 'image/svg+xml' }));
  a.download = `${fileName}.svg`;
  a.click();
  URL.revokeObjectURL(a.href);
});
