'use strict';

const $ = (id) => document.getElementById(id);
const stage = $('stage');
const sctx = stage.getContext('2d');
const SIZE = 720;
const MAX_SRC = 720;
const TAU = Math.PI * 2;

const PATTERNS = [
  ['diam', 'Still'],
  ['sway', 'Sway'],
  ['nod', 'Nod'],
  ['float', 'Float'],
  ['spin', 'Slow Spin'],
];
const RIGS = [
  ['', 'No Rig'],
  ['rambut', 'Hair'],
  ['kepala', 'Head'],
  ['badan', 'Body'],
];

let layers = [];
let srcW = 0;
let srcH = 0;
let layout = null;
let originalCanvas = null;
let playing = true;
let exporting = false;
let startAt = performance.now();
let pausedT = 0;
let amp = 1;
let duration = 3;
let bg = '#2A2438';

function setStatus(text, isError) {
  const el = $('status');
  el.textContent = text;
  el.classList.toggle('error', !!isError);
}

let toastTimer = 0;
function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
}

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

function alphaBBox(canvas) {
  const w = canvas.width;
  const h = canvas.height;
  const data = canvas.getContext('2d').getImageData(0, 0, w, h).data;
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] > 8) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return { x: 0, y: 0, w, h };
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

function newLayer(name, canvas, index) {
  return {
    name,
    canvas,
    bbox: alphaBBox(canvas),
    pattern: 'sway',
    rig: '',
    on: true,
    phase: index * 0.45,
  };
}

/* Pisah satu gambar per wilayah warna: kuantisasi palet lalu
   komponen terhubung per label warna. Versi ringkas. */
function splitByColor(source) {
  const w = source.width;
  const h = source.height;
  const img = source.getContext('2d').getImageData(0, 0, w, h);
  const data = img.data;
  const n = w * h;

  const hist = new Map();
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    if (data[o + 3] <= 128) continue;
    const key = ((data[o] >> 4) << 8) | ((data[o + 1] >> 4) << 4) | (data[o + 2] >> 4);
    let slot = hist.get(key);
    if (!slot) { slot = { count: 0, r: 0, g: 0, b: 0 }; hist.set(key, slot); }
    slot.count++;
    slot.r += data[o]; slot.g += data[o + 1]; slot.b += data[o + 2];
  }
  if (!hist.size) return [];
  const palette = [...hist.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 10)
    .map((s) => [s.r / s.count, s.g / s.count, s.b / s.count]);

  const labelOf = new Map();
  const labels = new Int16Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    if (data[o + 3] <= 128) continue;
    const key = ((data[o] >> 4) << 8) | ((data[o + 1] >> 4) << 4) | (data[o + 2] >> 4);
    let label = labelOf.get(key);
    if (label === undefined) {
      let best = 0;
      let bestDist = Infinity;
      for (let p = 0; p < palette.length; p++) {
        const dr = data[o] - palette[p][0];
        const dg = data[o + 1] - palette[p][1];
        const db = data[o + 2] - palette[p][2];
        const dist = dr * dr + dg * dg + db * db;
        if (dist < bestDist) { bestDist = dist; best = p; }
      }
      label = best;
      labelOf.set(key, label);
    }
    labels[i] = label;
  }

  const parent = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;
  const find = (a) => {
    while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; }
    return a;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (labels[i] < 0) continue;
      if (x + 1 < w && labels[i + 1] === labels[i]) union(i, i + 1);
      if (y + 1 < h && labels[i + w] === labels[i]) union(i, i + w);
    }
  }

  const comps = new Map();
  for (let i = 0; i < n; i++) {
    if (labels[i] < 0) continue;
    const root = find(i);
    let comp = comps.get(root);
    if (!comp) {
      comp = { root, count: 0, top: h, minX: w, maxX: -1, maxY: -1 };
      comps.set(root, comp);
    }
    comp.count++;
    const x = i % w;
    const y = (i / w) | 0;
    if (y < comp.top) comp.top = y;
    if (y > comp.maxY) comp.maxY = y;
    if (x < comp.minX) comp.minX = x;
    if (x > comp.maxX) comp.maxX = x;
  }
  const sorted = [...comps.values()].sort((a, b) => b.count - a.count);
  const opaque = sorted.reduce((sum, c) => sum + c.count, 0);
  const minCount = Math.max(40, opaque * 0.0005);
  const kept = sorted
    .filter((c) => c.count >= minCount && c.maxX - c.minX >= 2 && c.maxY - c.top >= 2)
    .slice(0, 11);
  const keptRoots = new Set(kept.map((c) => c.root));
  const hasDetail = sorted.length > kept.length;
  const groupCount = kept.length + (hasDetail ? 1 : 0);
  const groupOfRoot = new Map(kept.map((c, idx) => [c.root, idx]));

  const outs = [];
  for (let g = 0; g < groupCount; g++) {
    outs.push(new ImageData(w, h));
  }
  for (let i = 0; i < n; i++) {
    if (labels[i] < 0) continue;
    const root = find(i);
    const g = keptRoots.has(root) ? groupOfRoot.get(root) : kept.length;
    const o = i * 4;
    const out = outs[g].data;
    out[o] = data[o]; out[o + 1] = data[o + 1];
    out[o + 2] = data[o + 2]; out[o + 3] = data[o + 3];
  }

  const result = outs.map((out, idx) => {
    const canvas = makeCanvas(w, h);
    canvas.getContext('2d').putImageData(out, 0, 0);
    const name = hasDetail && idx === kept.length ? 'Detail' : `Layer ${idx + 1}`;
    return { layer: newLayer(name, canvas, idx), top: idx < kept.length ? kept[idx].top : h };
  });
  result.sort((a, b) => a.top - b.top);
  let num = 0;
  result.forEach((r, idx) => {
    r.layer.phase = idx * 0.45;
    if (r.layer.name !== 'Detail') r.layer.name = `Layer ${++num}`;
  });
  return result.map((r) => r.layer);
}

function computeLayout() {
  const active = layers.filter((l) => l.on);
  if (!active.length) { layout = null; return; }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const l of active) {
    minX = Math.min(minX, l.bbox.x);
    minY = Math.min(minY, l.bbox.y);
    maxX = Math.max(maxX, l.bbox.x + l.bbox.w);
    maxY = Math.max(maxY, l.bbox.y + l.bbox.h);
  }
  const bw = Math.max(1, maxX - minX);
  const bh = Math.max(1, maxY - minY);
  const scale = Math.min((SIZE - 140) / bw, (SIZE - 140) / bh);
  layout = {
    scale,
    ox: (SIZE - bw * scale) / 2 - minX * scale,
    oy: (SIZE - bh * scale) / 2 - minY * scale,
  };
}

function patternMotion(layer, t) {
  const ph = layer.phase;
  switch (layer.pattern) {
    case 'sway':
      return { rot: 0.07 * amp * Math.sin(TAU * t / 2.8 + ph), dx: 0, dy: 0, sy: 1 };
    case 'nod':
      return {
        rot: 0.05 * amp * Math.sin(TAU * t / 2.2 + ph),
        dx: 0,
        dy: 4 * amp * Math.sin(TAU * t / 2.2 + ph + 0.6),
        sy: 1,
      };
    case 'float':
      return {
        rot: 0.02 * amp * Math.sin(TAU * t / 3.2 + ph),
        dx: 0,
        dy: -12 * amp * (0.5 + 0.5 * Math.sin(TAU * t / 3.2 + ph)),
        sy: 1,
      };
    case 'spin':
      return { rot: TAU * t / 12, dx: 0, dy: 0, sy: 1 };
    default:
      return { rot: 0, dx: 0, dy: 0, sy: 1 };
  }
}

function headLayer() {
  return layers.find((l) => l.on && l.rig === 'kepala');
}

function motionFor(layer, t) {
  const m = patternMotion(layer, t);
  if (layer.rig === 'kepala') {
    m.rot += 0.06 * amp * Math.sin(TAU * t / 2.4);
    m.dy += 3 * amp * Math.sin(TAU * t / 2.4 + 0.5);
  } else if (layer.rig === 'badan') {
    m.sy *= 1 + 0.012 * amp * Math.sin(TAU * t / 2.4);
  } else if (layer.rig === 'rambut') {
    const head = headLayer();
    const lag = 0.18;
    if (head && head !== layer) {
      const hm = motionFor(head, t - lag);
      m.rot += hm.rot * 1.25 + 0.03 * amp * Math.sin(TAU * (t - lag) / 2.4 - 0.7);
      m.dx += hm.dx;
      m.dy += hm.dy;
    } else {
      m.rot += 0.05 * amp * Math.sin(TAU * t / 2.4 - 0.7);
    }
  }
  return m;
}

function neckPivot(layer) {
  const b = layer.bbox;
  return {
    x: layout.ox + (b.x + b.w / 2) * layout.scale,
    y: layout.oy + (b.y + b.h) * layout.scale,
  };
}

function pivotFor(layer) {
  if (layer.rig === 'rambut') {
    const head = headLayer();
    if (head && head !== layer) return neckPivot(head);
  }
  if (layer.pattern === 'spin') {
    const b = layer.bbox;
    return {
      x: layout.ox + (b.x + b.w / 2) * layout.scale,
      y: layout.oy + (b.y + b.h / 2) * layout.scale,
    };
  }
  return neckPivot(layer);
}

function drawFrame(t) {
  sctx.fillStyle = bg;
  sctx.fillRect(0, 0, SIZE, SIZE);
  if (!layout) return;
  for (const layer of layers) {
    if (!layer.on) continue;
    const m = motionFor(layer, t);
    const p = pivotFor(layer);
    sctx.save();
    sctx.translate(p.x + m.dx, p.y + m.dy);
    sctx.rotate(m.rot);
    sctx.scale(1, m.sy);
    sctx.translate(-p.x, -p.y);
    sctx.drawImage(layer.canvas, layout.ox, layout.oy, srcW * layout.scale, srcH * layout.scale);
    sctx.restore();
  }
}

function nowT() {
  return playing || exporting ? (performance.now() - startAt) / 1000 : pausedT;
}

let scrubbing = false;
function loop() {
  if (playing && !exporting && layers.length && nowT() >= duration) {
    startAt += duration * 1000;
  }
  const t = nowT();
  if (layers.length) drawFrame(t);
  if (!scrubbing && layers.length) {
    const pos = Math.min(t, duration);
    $('scrub').value = Math.round((pos / duration) * 1000);
    $('scrub-out').textContent = `${pos.toFixed(1)} sec`;
  }
  requestAnimationFrame(loop);
}
$('scrub').addEventListener('pointerdown', () => { scrubbing = true; });
window.addEventListener('pointerup', () => { scrubbing = false; });
$('scrub').addEventListener('input', (e) => {
  if (exporting) return;
  pausedT = (Number(e.target.value) / 1000) * duration;
  playing = false;
  $('play-btn').textContent = 'Play';
  $('scrub-out').textContent = `${pausedT.toFixed(1)} sec`;
});
requestAnimationFrame(loop);

function buildLayerRows() {
  const list = $('layer-list');
  list.textContent = '';
  layers.forEach((layer) => {
    const row = document.createElement('div');
    row.className = 'layer-row' + (layer.on ? '' : ' layer-off');

    const head = document.createElement('div');
    head.className = 'layer-head';
    const thumb = document.createElement('div');
    thumb.className = 'layer-thumb';
    const tc = makeCanvas(88, 88);
    const b = layer.bbox;
    const s = Math.min(88 / b.w, 88 / b.h);
    tc.getContext('2d').drawImage(
      layer.canvas, b.x, b.y, b.w, b.h,
      (88 - b.w * s) / 2, (88 - b.h * s) / 2, b.w * s, b.h * s,
    );
    thumb.appendChild(tc);
    const name = document.createElement('span');
    name.className = 'layer-name';
    name.textContent = layer.name;
    const eye = document.createElement('label');
    eye.className = 'eye show-toggle';
    const eyeBox = document.createElement('input');
    eyeBox.type = 'checkbox';
    eyeBox.checked = layer.on;
    eyeBox.setAttribute('aria-label', 'Show layer');
    eye.append(eyeBox, document.createTextNode('Show'));
    eyeBox.addEventListener('change', () => {
      layer.on = eyeBox.checked;
      computeLayout();
      buildLayerRows();
    });
    head.append(thumb, name, eye);

    const ctl = document.createElement('div');
    ctl.className = 'layer-ctl';
    const mkSelect = (labelText, options, value, onChange) => {
      const label = document.createElement('label');
      label.textContent = labelText;
      const select = document.createElement('select');
      for (const [val, text] of options) {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = text;
        select.appendChild(opt);
      }
      select.value = value;
      select.addEventListener('change', () => onChange(select.value));
      label.appendChild(select);
      return label;
    };
    ctl.append(
      mkSelect('Pattern', PATTERNS, layer.pattern, (v) => { layer.pattern = v; }),
      mkSelect('Rig', RIGS, layer.rig, (v) => { layer.rig = v; }),
    );
    row.append(head, ctl);
    list.appendChild(row);
  });
}

function refreshChrome() {
  const has = layers.length > 0;
  stage.hidden = !has;
  $('stage-empty').hidden = has;
  $('layers-panel').hidden = !has;
  $('ctl-panel').hidden = !has;
  $('timeline').hidden = !has;
  $('clear-btn').disabled = !has;
  $('play-btn').disabled = !has;
  $('export-btn').disabled = !has || !pickMime();
  $('merge-btn').hidden = !(originalCanvas && layers.length > 1);
}

function afterLoad(statusText) {
  computeLayout();
  buildLayerRows();
  refreshChrome();
  startAt = performance.now();
  playing = true;
  $('play-btn').textContent = 'Pause';
  setStatus(statusText);
}

async function loadBitmap(file) {
  if (window.createImageBitmap) return createImageBitmap(file);
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function guessRig(name) {
  if (/rambut|hair/i.test(name)) return 'rambut';
  if (/kepala|head|wajah|face/i.test(name)) return 'kepala';
  if (/badan|body|tubuh/i.test(name)) return 'badan';
  return '';
}

async function loadFiles(fileList) {
  const all = [...fileList];
  const files = all.filter(
    (f) => f.type === 'image/png' || /\.png$/i.test(f.name),
  );
  const rejected = all.filter((f) => !files.includes(f));
  if (!files.length) {
    setStatus(`Ditolak: ${rejected.map((f) => f.name).join(', ')}. Pakai PNG.`, true);
    return;
  }
  setStatus('Memuat gambar…');
  try {
    const settled = await Promise.allSettled(files.map(loadBitmap));
    const bad = files.filter((f, i) => settled[i].status === 'rejected');
    if (bad.length) {
      setStatus(`Ditolak: ${bad.map((f) => f.name).join(', ')}. File rusak atau bukan PNG.`, true);
      return;
    }
    const bitmaps = settled.map((r) => r.value);
    if (bitmaps.length === 1) {
      const bmp = bitmaps[0];
      const s = Math.min(1, MAX_SRC / Math.max(bmp.width, bmp.height));
      srcW = Math.round(bmp.width * s);
      srcH = Math.round(bmp.height * s);
      const canvas = makeCanvas(srcW, srcH);
      canvas.getContext('2d').drawImage(bmp, 0, 0, srcW, srcH);
      originalCanvas = canvas;
      layers = splitByColor(canvas);
      if (!layers.length) {
        layers = [newLayer('Gambar', canvas, 0)];
        afterLoad('Gambar kosong atau transparan penuh.');
        return;
      }
      afterLoad(`${layers.length} layer dari pisah warna. Atur pola, lalu export.` + (rejected.length ? ` Ditolak: ${rejected.map((f) => f.name).join(', ')}.` : ''));
    } else {
      const rawW = Math.max(...bitmaps.map((b) => b.width));
      const rawH = Math.max(...bitmaps.map((b) => b.height));
      const s = Math.min(1, MAX_SRC / Math.max(rawW, rawH));
      srcW = Math.round(rawW * s);
      srcH = Math.round(rawH * s);
      originalCanvas = null;
      layers = bitmaps.map((bmp, idx) => {
        const canvas = makeCanvas(srcW, srcH);
        const w = bmp.width * s;
        const h = bmp.height * s;
        canvas.getContext('2d').drawImage(bmp, (srcW - w) / 2, (srcH - h) / 2, w, h);
        const name = files[idx].name.replace(/\.png$/i, '');
        const layer = newLayer(name, canvas, idx);
        layer.rig = guessRig(name);
        return layer;
      });
      afterLoad(`${layers.length} layer dimuat. Atur pola, lalu export.` + (rejected.length ? ` Ditolak: ${rejected.map((f) => f.name).join(', ')}.` : ''));
    }
  } catch (err) {
    setStatus('Gambar gagal dibaca. Coba PNG lain.', true);
  }
}

function pickMime() {
  if (!window.MediaRecorder || !stage.captureStream) return '';
  const candidates = [
    'video/mp4;codecs="avc1.42E01E"',
    'video/mp4',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c)) return c;
  }
  return '';
}

function exportLabel() {
  const mime = pickMime();
  if (!mime) return 'Export video';
  return mime.startsWith('video/mp4') ? 'Export MP4' : 'Export WebM';
}

function exportVideo() {
  const mime = pickMime();
  if (!mime || exporting) {
    if (!mime) setStatus('Browser ini tidak bisa merekam video.', true);
    return;
  }
  const ext = mime.startsWith('video/mp4') ? 'mp4' : 'webm';
  const btn = $('export-btn');
  exporting = true;
  $('scrub').disabled = true;
  if (!playing) startAt = performance.now() - pausedT * 1000;
  btn.disabled = true;
  setStatus(`Merekam ${duration} detik…`);

  const stream = stage.captureStream(30);
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6000000 });
  const chunks = [];
  rec.addEventListener('dataavailable', (e) => {
    if (e.data.size) chunks.push(e.data);
  });
  rec.addEventListener('stop', () => {
    exporting = false;
    $('scrub').disabled = false;
    btn.disabled = false;
    stream.getTracks().forEach((track) => track.stop());
    const blob = new Blob(chunks, { type: mime.split(';')[0] });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `motion2d.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    setStatus(`Video ${ext.toUpperCase()} ${duration} detik siap diunduh.`);
    toast('Video siap diunduh.');
  });
  rec.start(200);
  setTimeout(() => { if (rec.state !== 'inactive') rec.stop(); }, duration * 1000);
}

const input = $('file-input');
input.addEventListener('change', () => {
  if (input.files.length) loadFiles(input.files);
  input.value = '';
});
$('pick-btn').addEventListener('click', () => input.click());

const drop = $('drop');
for (const ev of ['dragenter', 'dragover']) {
  drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('drag'); });
}
for (const ev of ['dragleave', 'drop']) {
  drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('drag'); });
}
drop.addEventListener('drop', (e) => {
  if (e.dataTransfer.files.length) loadFiles(e.dataTransfer.files);
});

$('merge-btn').addEventListener('click', () => {
  if (!originalCanvas) return;
  layers = [newLayer('Gambar', originalCanvas, 0)];
  afterLoad('Satu layer utuh. Atur pola, lalu export.');
});

$('clear-btn').addEventListener('click', () => {
  layers = [];
  layout = null;
  originalCanvas = null;
  buildLayerRows();
  refreshChrome();
  setStatus('Pilih PNG transparan untuk mulai.');
});

$('play-btn').addEventListener('click', () => {
  if (playing) {
    pausedT = (performance.now() - startAt) / 1000;
    playing = false;
    $('play-btn').textContent = 'Play';
  } else {
    startAt = performance.now() - pausedT * 1000;
    playing = true;
    $('play-btn').textContent = 'Pause';
  }
});

$('amp').addEventListener('input', (e) => {
  amp = Number(e.target.value) / 100;
  $('amp-out').textContent = `${e.target.value}%`;
});

function segWire(id, apply) {
  $(id).addEventListener('change', (e) => apply(e.target.value));
}
segWire('dur-seg', (v) => { duration = Number(v); });
segWire('bg-seg', (v) => { bg = v; });

$('export-btn').textContent = exportLabel();
$('export-btn').addEventListener('click', exportVideo);
refreshChrome();

window.__tulungMotion = {
  get layers() {
    return layers.map((l) => ({
      name: l.name, pattern: l.pattern, rig: l.rig, on: l.on, bbox: l.bbox,
    }));
  },
  drawAt(t) { drawFrame(t); },
  mime: pickMime,
};
