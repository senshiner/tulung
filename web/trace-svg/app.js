// Trace SVG: gambar jadi vector, semua di browser.
const $ = (id) => document.getElementById(id);
const drop = $('drop-area'), input = $('file-input'), status = $('status');
const traceBtn = $('trace-btn'), downloadBtn = $('download-btn'), clearBtn = $('clear-btn');
const DETAIL = ['Low', 'Medium', 'High'];
let fileBytes = null, fileName = 'tulung-trace', svgText = null, toastTimer = null;
let engine = 'smooth', sourceFile = null, gradientLike = false, colorCounts = [], lastRun = null;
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


// Gradasi terdeteksi dari banyaknya warna unik di sampel kecil.
async function detectGradient(bmp) {
  const scale = Math.min(1, 160 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(2, Math.round(bmp.width * scale));
  canvas.height = Math.max(1, Math.round(bmp.height * scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  // Gradasi halus: banyak tetangga beda warna kecil, bukan lompatan tepi.
  let smooth = 0, pairs = 0;
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      const i = (y * canvas.width + x) * 4;
      const js = [];
      if (x > 0) js.push(i - 4);
      if (y > 0) js.push(i - canvas.width * 4);
      for (const j of js) {
      if (data[i + 3] < 16 || data[j + 3] < 16) continue;
      const d = Math.abs(data[i] - data[j]) + Math.abs(data[i + 1] - data[j + 1]) +
                Math.abs(data[i + 2] - data[j + 2]);
      pairs++;
      if (d > 0 && d < 36) smooth++;
      }
    }
  }
  return pairs > 0 && smooth / pairs > 0.35;
}

function normalizeFill(value) {
  let v = value.trim().toLowerCase();
  const hex = v.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (hex && hex[1].length === 3) {
    v = '#' + hex[1].split('').map((c) => c + c).join('');
  }
  return v;
}

// Warna nyata di SVG hasil, dihitung dari fill tiap path.
function countColors(svg) {
  const counts = new Map();
  const re = /<path\b[^>]*>/gi;
  let m;
  while ((m = re.exec(svg)) !== null) {
    const fill = m[0].match(/\bfill\s*=\s*"([^"]+)"/i) ||
                 m[0].match(/fill\s*:\s*([^;"]+)/i);
    const color = normalizeFill(fill ? fill[1] : '#000000');
    if (color === 'none' || color === 'transparent') continue;
    counts.set(color, (counts.get(color) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([color, paths]) => ({ color, paths }))
    .sort((a, b) => b.paths - a.paths);
}


// Batas Colors ditegakkan: warna fill hasil digabung ke warna terdekat
// sampai jumlahnya tidak melebihi yang dipilih user.
function capColors(svg, cap) {
  const counts = countColors(svg);
  if (counts.length <= cap) return svg;
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const kept = counts.slice(0, cap).map((c) => c.color);
  const remap = new Map();
  counts.slice(cap).forEach(({ color }) => {
    if (!/^#[0-9a-f]{6}$/.test(color)) { remap.set(color, kept[0]); return; }
    const [r, g, b] = rgb(color);
    let best = kept[0], bestDist = Infinity;
    kept.forEach((k) => {
      if (!/^#[0-9a-f]{6}$/.test(k)) return;
      const [kr, kg, kb] = rgb(k);
      const d = (r - kr) ** 2 + (g - kg) ** 2 + (b - kb) ** 2;
      if (d < bestDist) { bestDist = d; best = k; }
    });
    remap.set(color, best);
  });
  return svg.replace(/<path\b[^>]*>/gi, (tag) => {
    const fill = tag.match(/\bfill\s*=\s*"([^"]+)"/i);
    if (!fill) return tag;
    const color = normalizeFill(fill[1]);
    return remap.has(color)
      ? tag.replace(fill[0], `fill="${remap.get(color)}"`) : tag;
  });
}

function renderViews() {
  const layersEl = $('view-layers'), colorsEl = $('view-colors'), detailEl = $('view-detail');
  if (!svgText) {
    layersEl.textContent = 'Belum ada hasil. Tekan Trace dulu.';
    colorsEl.textContent = 'Belum ada hasil. Tekan Trace dulu.';
    detailEl.textContent = 'Belum ada hasil. Tekan Trace dulu.';
    return;
  }
  layersEl.textContent = '';
  colorCounts.forEach(({ color, paths }, i) => {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:10px;align-items:center;padding:6px 0';
    const sw = document.createElement('span');
    sw.style.cssText = `width:22px;height:22px;border-radius:6px;border:1.5px solid #C4BCCB;background:${color}`;
    const label = document.createElement('span');
    label.textContent = `Layer warna ${i + 1} · ${paths} path`;
    row.append(sw, label);
    layersEl.appendChild(row);
  });
  colorsEl.textContent = '';
  const grid = document.createElement('div');
  grid.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px';
  colorCounts.forEach(({ color, paths }) => {
    const chip = document.createElement('span');
    chip.title = `${color} · ${paths} path`;
    chip.style.cssText = `width:34px;height:34px;border-radius:9px;border:1.5px solid #C4BCCB;background:${color}`;
    grid.appendChild(chip);
  });
  colorsEl.appendChild(grid);
  const note = document.createElement('p');
  note.textContent = `${colorCounts.length} warna nyata di hasil.`;
  colorsEl.appendChild(note);
  detailEl.textContent = '';
  const lines = [
    `File: ${fileName}`,
    `Engine: ${lastRun ? lastRun.engine : $('engine-out').textContent}`,
    `Colors dipilih: ${lastRun ? lastRun.colors : $('colors').value}, hasil ${colorCounts.length} warna.`,
    `Detail Level: ${DETAIL[lastRun ? lastRun.detail : $('detail').value]}, Threshold: ${lastRun ? lastRun.threshold : $('threshold').value}.`,
    `Ukuran SVG: ${Math.max(1, Math.round(svgText.length / 1024))} KB.`,
  ];
  if (gradientLike) lines.push('Gambar bergradasi: hasil jadi pita warna.');
  lines.forEach((line) => {
    const row = document.createElement('p');
    row.style.margin = '4px 0';
    row.textContent = line;
    detailEl.appendChild(row);
  });
}

for (const tab of document.querySelectorAll('.view-tab')) {
  tab.addEventListener('click', () => {
    for (const t of document.querySelectorAll('.view-tab')) {
      t.setAttribute('aria-selected', String(t === tab));
    }
    const view = tab.dataset.view;
    $('canvas').hidden = view !== 'preview';
    $('view-panel').hidden = view === 'preview';
    $('view-layers').hidden = view !== 'layers';
    $('view-colors').hidden = view !== 'colors';
    $('view-detail').hidden = view !== 'detail';
    if (view !== 'preview') renderViews();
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
    fileBytes = null; svgText = null; colorCounts = []; lastRun = null;
    traceBtn.disabled = true; downloadBtn.disabled = true; renderViews();
    setStatus('File tidak terbaca. Pakai PNG atau JPG.', true);
    toast('File tidak terbaca. Pakai PNG atau JPG.');
    return;
  }
  let bmp;
  try {
    bmp = await createImageBitmap(file);
  } catch (err) {
    fileBytes = null; svgText = null; colorCounts = []; lastRun = null;
    traceBtn.disabled = true; downloadBtn.disabled = true; renderViews();
    setStatus('File rusak atau bukan gambar. Pakai PNG atau JPG lain.', true);
    toast('File rusak atau bukan gambar.');
    return;
  }
  sourceFile = file;
  fileBytes = new Uint8Array(await file.arrayBuffer());
  gradientLike = await detectGradient(bmp);
  bmp.close();
  fileName = file.name.replace(/\.[^.]+$/, '') || 'tulung-trace';
  svgText = null;
  $('before-img').src = URL.createObjectURL(file);
  $('canvas-empty').hidden = true;
  $('compare').hidden = false;
  $('after-wrap').hidden = true;
  $('after-tag').hidden = true;
  $('compare-range').hidden = true;
  $('stats').hidden = true;
  colorCounts = [];
  renderViews();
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
  fileBytes = null; svgText = null; sourceFile = null;
  gradientLike = false; colorCounts = []; lastRun = null; renderViews();
  $('compare').hidden = true;
  $('canvas-empty').hidden = false;
  $('stats').hidden = true;
  traceBtn.disabled = true; downloadBtn.disabled = true; clearBtn.disabled = true;
  setStatus('Belum ada gambar.');
});
for (const id of ['colors', 'detail', 'threshold']) {
  $(id).addEventListener('input', () => {
    $('colors-out').textContent = $('colors').value;
    $('detail-out').textContent = DETAIL[$('detail').value];
    $('threshold-out').textContent = $('threshold').value;
    if (!downloadBtn.disabled) {
      downloadBtn.disabled = true;
      setStatus('Pengaturan berubah. Tekan Trace lagi.');
    }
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
    svgText = capColors(svgText, Number($('colors').value));
    const url = URL.createObjectURL(new Blob([svgText], { type: 'image/svg+xml' }));
    $('after-img').src = url;
    $('after-wrap').hidden = false;
    $('after-wrap').style.clipPath = 'inset(0 0 0 50%)';
    $('after-tag').hidden = false;
    $('compare-range').hidden = false;
    $('compare-range').value = 50;
    const paths = (svgText.match(/<path/g) || []).length;
    if (!paths) throw new Error('Tidak ada bentuk yang bisa di-trace dari gambar ini.');
    lastRun = { engine: $('engine-out').textContent,
      colors: Number($('colors').value), detail: Number($('detail').value),
      threshold: Number($('threshold').value) };
    colorCounts = countColors(svgText);
    const colors = colorCounts.length;
    $('stat-path').textContent = paths;
    $('stat-color').textContent = colors;
    $('stat-size').textContent = `${Math.max(1, Math.round(svgText.length / 1024))} KB`;
    $('stats').hidden = false;
    downloadBtn.disabled = false;
    renderViews();
    const picked = Number($('colors').value);
    let msg = 'SVG siap diunduh.';
    if (colors > picked) msg += ` Hasil ${colors} warna dari Colors ${picked}.`;
    if (gradientLike) msg += ' Gradasi jadi pita warna, naikkan Colors bila kasar.';
    setStatus(msg);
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
