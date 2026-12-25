'use strict';

var fileInput = document.getElementById('file');
var drop = document.getElementById('drop');
var pickBtn = document.getElementById('pick');
var clearBtn = document.getElementById('clear');
var splitBtn = document.getElementById('split');
var downloadAllBtn = document.getElementById('download-all');
var characterBtn = document.getElementById('character');
var previewBox = document.getElementById('preview');
var previewImg = document.getElementById('preview-img');
var previewCanvas = document.getElementById('preview-canvas');
var statsBox = document.getElementById('stats');
var layersBox = document.getElementById('layers');
var layerList = document.getElementById('layer-list');
var statusEl = document.getElementById('status');
var toastEl = document.getElementById('toast');
var colorsInput = document.getElementById('colors');
var detailInput = document.getElementById('detail');
var progressBox = document.getElementById('progress');
var progressBar = document.getElementById('progress-bar');

var MAX_SOURCE_SIDE = 2048;   // ukuran PNG hasil
var MAX_ANALYSIS_SIDE = 1024; // ukuran analisis wilayah, mask dinaikkan lagi
var MAX_LAYERS = 32;          // wilayah terkecil digabung sampai batas ini

var sourceCanvas = null;
var baseName = 'gambar';
var layers = [];
var characterCanvas = null;
var toastTimer = null;
var runToken = 0;
var loadToken = 0;
var hasSplit = false;
var debounceTimer = null;

function say(text, isError) {
  statusEl.textContent = text;
  statusEl.className = 'status' + (isError ? ' err' : '');
}

function showToast(text) {
  toastEl.textContent = text;
  toastEl.className = 'toast show';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { toastEl.className = 'toast'; }, 2200);
}

function saveBlob(blob, name) {
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
}

function nextFrame() {
  return new Promise(function (resolve) {
    var done = false;
    function finish() { if (!done) { done = true; resolve(); } }
    requestAnimationFrame(finish);
    setTimeout(finish, 50);
  });
}

var COLOR_NAMES = [
  ['Hitam', 20, 18, 28], ['Putih', 246, 244, 238], ['Abu', 128, 128, 134],
  ['Kulit', 255, 214, 178], ['Pink', 255, 150, 180], ['Merah', 220, 50, 60],
  ['Cokelat', 130, 84, 50], ['Kuning', 245, 200, 60], ['Hijau', 70, 175, 90],
  ['Biru', 60, 130, 220], ['Ungu', 110, 80, 200]
];

function colorName(r, g, b) {
  if (Math.max(r, g, b) - Math.min(r, g, b) < 18) {
    return Math.max(r, g, b) < 45 ? 'Hitam' : Math.min(r, g, b) > 225 ? 'Putih' : 'Abu';
  }
  var best = 'Warna';
  var bestDist = Infinity;
  for (var i = 0; i < COLOR_NAMES.length; i++) {
    var e = COLOR_NAMES[i];
    var d = (r - e[1]) * (r - e[1]) + (g - e[2]) * (g - e[2]) + (b - e[3]) * (b - e[3]);
    if (d < bestDist) { bestDist = d; best = e[0]; }
  }
  return best;
}

// Palet median-cut berbobot dari histogram 5 bit per kanal (32768 bin).
// Tidak ada array per piksel, jadi foto besar tetap ringan.
function buildPalette(data, target, minAlpha) {
  var counts = new Float64Array(32768);
  var sumR = new Float64Array(32768);
  var sumG = new Float64Array(32768);
  var sumB = new Float64Array(32768);
  for (var i = 0; i < data.length; i += 4) {
    if (data[i + 3] < minAlpha) continue;
    var bin = ((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3);
    var weight = data[i + 3] / 255;
    counts[bin] += weight;
    sumR[bin] += data[i] * weight;
    sumG[bin] += data[i + 1] * weight;
    sumB[bin] += data[i + 2] * weight;
  }
  var bins = [];
  for (var b = 0; b < 32768; b++) if (counts[b]) bins.push(b);
  if (!bins.length) return null;

  function binChannel(bin, c) {
    return c === 0 ? bin >> 10 : c === 1 ? (bin >> 5) & 31 : bin & 31;
  }
  var boxes = [bins];
  while (boxes.length < target) {
    var splitIdx = -1, splitRange = 0, splitChannel = 0;
    for (var bi = 0; bi < boxes.length; bi++) {
      var box = boxes[bi];
      if (box.length < 2) continue;
      for (var c = 0; c < 3; c++) {
        var lo = 31, hi = 0;
        for (var j = 0; j < box.length; j++) {
          var v = binChannel(box[j], c);
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
        if (hi - lo > splitRange) {
          splitRange = hi - lo; splitIdx = bi; splitChannel = c;
        }
      }
    }
    if (splitIdx < 0) break;
    var chosen = boxes.splice(splitIdx, 1)[0];
    chosen.sort(function (a, b2) {
      return binChannel(a, splitChannel) - binChannel(b2, splitChannel);
    });
    var total = 0;
    for (var k = 0; k < chosen.length; k++) total += counts[chosen[k]];
    var acc = 0, mid = 1;
    for (var m = 0; m < chosen.length - 1; m++) {
      acc += counts[chosen[m]];
      if (acc >= total / 2) { mid = m + 1; break; }
    }
    boxes.push(chosen.slice(0, mid));
    boxes.push(chosen.slice(mid));
  }

  var palette = boxes.map(function (box) {
    var r = 0, g = 0, bl = 0, n = 0;
    box.forEach(function (bin) {
      r += sumR[bin]; g += sumG[bin]; bl += sumB[bin]; n += counts[bin];
    });
    return [Math.round(r / n), Math.round(g / n), Math.round(bl / n)];
  });

  // LUT bin -> warna palet terdekat, penugasan piksel tinggal lookup.
  var lut = new Uint8Array(32768);
  for (var q = 0; q < 32768; q++) {
    var cr = ((q >> 10) << 3) + 4, cg = (((q >> 5) & 31) << 3) + 4, cb = ((q & 31) << 3) + 4;
    var best = 0, bestDist = Infinity;
    for (var p = 0; p < palette.length; p++) {
      var d = (cr - palette[p][0]) * (cr - palette[p][0]) +
              (cg - palette[p][1]) * (cg - palette[p][1]) +
              (cb - palette[p][2]) * (cb - palette[p][2]);
      if (d < bestDist) { bestDist = d; best = p; }
    }
    lut[q] = best;
  }
  return lut;
}

async function splitLayers(colorTarget, minRegion, report) {
  // Snapshot sumber: ganti gambar di tengah proses tidak mencampur hasil.
  var src = sourceCanvas;
  // Analisis di ukuran kecil, hasil PNG tetap ukuran sumber.
  var scaleA = Math.min(1, MAX_ANALYSIS_SIDE /
    Math.max(src.width, src.height));
  var w = Math.max(1, Math.round(src.width * scaleA));
  var h = Math.max(1, Math.round(src.height * scaleA));
  var ana = document.createElement('canvas');
  ana.width = w; ana.height = h;
  var actx = ana.getContext('2d', { willReadFrequently: true });
  actx.drawImage(src, 0, 0, w, h);
  var data = actx.getImageData(0, 0, w, h).data;
  var n = w * h;

  // Gambar alpha tipis tetap diproses, bukan dianggap kosong.
  var maxAlpha = 0;
  for (var ai = 3; ai < data.length; ai += 4) {
    if (data[ai] > maxAlpha) maxAlpha = data[ai];
  }
  if (!maxAlpha) return null;
  var minAlpha = Math.min(16, maxAlpha);

  report(8, 'Membaca warna.');
  await nextFrame();
  var lut = buildPalette(data, colorTarget, minAlpha);
  if (!lut) return null;

  // Tiap piksel masuk warna palet terdekat, per baris agar UI bernapas.
  var assign = new Uint8Array(n).fill(255);
  var edgePixels = [];
  for (var y = 0; y < h; y++) {
    var row = y * w;
    for (var x = 0; x < w; x++) {
      var i = row + x, o = i * 4, alpha = data[o + 3];
      if (alpha >= minAlpha) {
        assign[i] = lut[((data[o] >> 3) << 10) | ((data[o + 1] >> 3) << 5) | (data[o + 2] >> 3)];
      } else if (alpha > 0) {
        edgePixels.push(i);
      }
    }
    if ((y & 127) === 127) {
      report(8 + Math.round(22 * y / h), 'Memetakan warna.');
      await nextFrame();
    }
  }

  // Wilayah terhubung: flood fill tumpukan typed array.
  report(32, 'Mencari wilayah.');
  await nextFrame();
  var region = new Int32Array(n).fill(-1);
  var counts = [];
  var stack = new Int32Array(n);
  for (var s = 0; s < n; s++) {
    if (assign[s] === 255 || region[s] >= 0) continue;
    var id = counts.length;
    var color = assign[s];
    var sp = 0, count = 0;
    stack[sp++] = s;
    region[s] = id;
    while (sp > 0) {
      var cur = stack[--sp];
      count++;
      var cx = cur % w;
      if (cx > 0 && region[cur - 1] < 0 && assign[cur - 1] === color) {
        region[cur - 1] = id; stack[sp++] = cur - 1;
      }
      if (cx < w - 1 && region[cur + 1] < 0 && assign[cur + 1] === color) {
        region[cur + 1] = id; stack[sp++] = cur + 1;
      }
      if (cur >= w && region[cur - w] < 0 && assign[cur - w] === color) {
        region[cur - w] = id; stack[sp++] = cur - w;
      }
      if (cur < n - w && region[cur + w] < 0 && assign[cur + w] === color) {
        region[cur + w] = id; stack[sp++] = cur + w;
      }
    }
    counts.push(count);
  }
  var regionCount = counts.length;
  if (!regionCount) return null;

  // Ketetanggaan wilayah dari piksel batas saja.
  report(48, 'Menggabung wilayah kecil.');
  await nextFrame();
  var edgeKeys = [];
  for (var ey = 0; ey < h; ey++) {
    var erow = ey * w;
    for (var ex = 0; ex < w; ex++) {
      var ep = erow + ex, er = region[ep];
      if (er < 0) continue;
      if (ex < w - 1 && region[ep + 1] >= 0 && region[ep + 1] !== er) {
        edgeKeys.push(Math.min(er, region[ep + 1]) * regionCount +
                      Math.max(er, region[ep + 1]));
      }
      if (ey < h - 1 && region[ep + w] >= 0 && region[ep + w] !== er) {
        edgeKeys.push(Math.min(er, region[ep + w]) * regionCount +
                      Math.max(er, region[ep + w]));
      }
    }
  }
  edgeKeys.sort(function (a, b) { return a - b; });
  var neighbors = new Array(regionCount);
  for (var ni = 0; ni < regionCount; ni++) neighbors[ni] = new Map();
  for (var ek = 0; ek < edgeKeys.length; ek++) {
    var key = edgeKeys[ek];
    var shared = 1;
    while (ek + 1 < edgeKeys.length && edgeKeys[ek + 1] === key) { ek++; shared++; }
    var ra = Math.floor(key / regionCount), rb = key % regionCount;
    neighbors[ra].set(rb, shared);
    neighbors[rb].set(ra, shared);
  }
  edgeKeys = null;

  // Gabung wilayah terkecil ke tetangga terbesar, di tingkat wilayah saja.
  var parent = new Int32Array(regionCount);
  for (var pi = 0; pi < regionCount; pi++) parent[pi] = pi;
  function find(a) {
    while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; }
    return a;
  }
  var alive = regionCount;
  var order = counts.map(function (c, idx) { return idx; })
    .sort(function (a, b) { return counts[a] - counts[b]; });
  for (var pass = 0; pass < 4 && alive > 1; pass++) {
    var mergedAny = false;
    // Wilayah pulau tanpa tetangga digabung ke wilayah terbesar
    // agar batas layer tetap berlaku.
    var largestRoot = -1, secondRoot = -1;
    for (var li2 = 0; li2 < regionCount; li2++) {
      if (find(li2) !== li2) continue;
      if (largestRoot < 0 || counts[li2] > counts[largestRoot]) {
        secondRoot = largestRoot; largestRoot = li2;
      } else if (secondRoot < 0 || counts[li2] > counts[secondRoot]) {
        secondRoot = li2;
      }
    }
    for (var oi = 0; oi < order.length; oi++) {
      var rid = order[oi];
      if (find(rid) !== rid) continue;
      if (counts[rid] >= minRegion && alive <= MAX_LAYERS) continue;
      var bestRoot = -1, bestCount = -1;
      neighbors[rid].forEach(function (sharedEdge, other) {
        var root = find(other);
        if (root !== rid && counts[root] > bestCount) {
          bestCount = counts[root]; bestRoot = root;
        }
      });
      if (bestRoot < 0 && alive > MAX_LAYERS) {
        bestRoot = rid === largestRoot ? secondRoot : largestRoot;
        if (bestRoot >= 0) bestRoot = find(bestRoot);
        if (bestRoot === rid) bestRoot = -1;
      }
      if (bestRoot < 0) continue;
      parent[rid] = bestRoot;
      counts[bestRoot] += counts[rid];
      alive--;
      mergedAny = true;
      neighbors[rid].forEach(function (sharedEdge, other) {
        var root = find(other);
        if (root === bestRoot || root === rid) return;
        neighbors[bestRoot].set(root,
          (neighbors[bestRoot].get(root) || 0) + sharedEdge);
        neighbors[root].delete(rid);
        neighbors[root].set(bestRoot,
          (neighbors[root].get(bestRoot) || 0) + sharedEdge);
      });
      neighbors[rid] = null;
      if ((oi & 2047) === 2047) await nextFrame();
    }
    if (!mergedAny) break;
    order = order.filter(function (idx) { return find(idx) === idx; })
      .sort(function (a, b) { return counts[a] - counts[b]; });
  }

  // Piksel tepi semi-transparan ikut wilayah tetangganya.
  var pending = edgePixels;
  for (var epPass = 0; epPass < 8 && pending.length; epPass++) {
    var rest = [];
    for (var qi = 0; qi < pending.length; qi++) {
      var qp = pending[qi], qx = qp % w, found = -1;
      if (qx > 0 && region[qp - 1] >= 0) found = region[qp - 1];
      else if (qx < w - 1 && region[qp + 1] >= 0) found = region[qp + 1];
      else if (qp >= w && region[qp - w] >= 0) found = region[qp - w];
      else if (qp < n - w && region[qp + w] >= 0) found = region[qp + w];
      if (found >= 0) region[qp] = found; else rest.push(qp);
    }
    if (rest.length === pending.length) break;
    pending = rest;
  }

  // Kumpulkan wilayah akhir: jumlah, tepi, kotak, warna rata-rata.
  report(62, 'Menyiapkan layer.');
  await nextFrame();
  var finals = new Map();
  for (var fy = 0; fy < h; fy++) {
    for (var fx = 0; fx < w; fx++) {
      var fp = fy * w + fx;
      if (region[fp] < 0) continue;
      var root = find(region[fp]);
      var fin = finals.get(root);
      if (!fin) {
        fin = { root: root, count: 0, border: 0, r: 0, g: 0, b: 0,
                minX: w, minY: h, maxX: 0, maxY: 0 };
        finals.set(root, fin);
      }
      var fo = fp * 4;
      fin.count++;
      fin.r += data[fo]; fin.g += data[fo + 1]; fin.b += data[fo + 2];
      if (fx === 0 || fy === 0 || fx === w - 1 || fy === h - 1) fin.border++;
      if (fx < fin.minX) fin.minX = fx;
      if (fy < fin.minY) fin.minY = fy;
      if (fx > fin.maxX) fin.maxX = fx;
      if (fy > fin.maxY) fin.maxY = fy;
    }
  }
  var list = Array.from(finals.values())
    .sort(function (a, b) { return b.count - a.count; });
  var background = null;
  list.forEach(function (fin) {
    if (!background || fin.border > background.border) background = fin;
  });
  var hasBackground = background && background.border > 0.3 * 2 * (w + h);
  if (hasBackground) {
    list = [background].concat(list.filter(function (f) { return f !== background; }));
  }

  // Bangun PNG layer terpotong seukuran isi, di resolusi sumber.
  var srcW = src.width, srcH = src.height;
  var srcData = src.getContext('2d', { willReadFrequently: true })
    .getImageData(0, 0, srcW, srcH).data;
  var nameCounts = {};
  var result = [];
  for (var li = 0; li < list.length; li++) {
    var fin2 = list[li];
    var isBg = hasBackground && fin2 === background;
    var name;
    if (isBg) {
      name = 'Latar';
    } else {
      var base = colorName(Math.round(fin2.r / fin2.count),
        Math.round(fin2.g / fin2.count), Math.round(fin2.b / fin2.count));
      nameCounts[base] = (nameCounts[base] || 0) + 1;
      name = base + ' ' + nameCounts[base];
    }
    var bx = Math.floor(fin2.minX * srcW / w);
    var by = Math.floor(fin2.minY * srcH / h);
    var bx2 = Math.min(srcW, Math.ceil((fin2.maxX + 1) * srcW / w));
    var by2 = Math.min(srcH, Math.ceil((fin2.maxY + 1) * srcH / h));
    var bw = Math.max(1, bx2 - bx), bh = Math.max(1, by2 - by);
    var layerCanvas = document.createElement('canvas');
    layerCanvas.width = bw; layerCanvas.height = bh;
    var lctx = layerCanvas.getContext('2d');
    var out = lctx.createImageData(bw, bh);
    for (var ly = by; ly < by2; ly++) {
      var ay = Math.min(h - 1, Math.floor(ly * h / srcH));
      for (var lx = bx; lx < bx2; lx++) {
        var ax = Math.min(w - 1, Math.floor(lx * w / srcW));
        var ap = ay * w + ax;
        if (region[ap] < 0 || find(region[ap]) !== fin2.root) continue;
        var so = (ly * srcW + lx) * 4;
        var oo = ((ly - by) * bw + (lx - bx)) * 4;
        out.data[oo] = srcData[so];
        out.data[oo + 1] = srcData[so + 1];
        out.data[oo + 2] = srcData[so + 2];
        out.data[oo + 3] = srcData[so + 3];
      }
    }
    lctx.putImageData(out, 0, 0);
    result.push({
      name: name, canvas: layerCanvas, count: fin2.count,
      bbox: [bx, by, bw, bh], isBackground: isBg, visible: true
    });
    if ((li & 7) === 7) {
      report(62 + Math.round(34 * li / list.length), 'Menyiapkan layer.');
      await nextFrame();
    }
  }
  report(100, 'Selesai.');
  return result;
}

// Satu PNG transparan berisi semua layer selain Latar.
function buildCharacter() {
  var parts = layers.filter(function (l) { return !l.isBackground && l.visible; });
  if (!parts.length) return null;
  var minX = Infinity, minY = Infinity, maxX = 0, maxY = 0;
  parts.forEach(function (l) {
    minX = Math.min(minX, l.bbox[0]); minY = Math.min(minY, l.bbox[1]);
    maxX = Math.max(maxX, l.bbox[0] + l.bbox[2]);
    maxY = Math.max(maxY, l.bbox[1] + l.bbox[3]);
  });
  var c = document.createElement('canvas');
  c.width = Math.max(1, maxX - minX);
  c.height = Math.max(1, maxY - minY);
  var ctx = c.getContext('2d');
  parts.forEach(function (l) {
    ctx.drawImage(l.canvas, l.bbox[0] - minX, l.bbox[1] - minY);
  });
  return c;
}

// Pratinjau gabungan layer yang terlihat, pola panel layer editor.
function updatePreview() {
  if (!sourceCanvas || !layers.length) return;
  previewCanvas.width = sourceCanvas.width;
  previewCanvas.height = sourceCanvas.height;
  var ctx = previewCanvas.getContext('2d');
  layers.forEach(function (l) {
    if (l.visible) ctx.drawImage(l.canvas, l.bbox[0], l.bbox[1]);
  });
  previewImg.hidden = true;
  previewCanvas.hidden = false;
  characterCanvas = buildCharacter();
}

function renderLayers() {
  layerList.innerHTML = '';
  layers.forEach(function (layer) {
    var row = document.createElement('div');
    row.className = 'layer';
    var thumb = document.createElement('div');
    thumb.className = 'thumb';
    var tc = document.createElement('canvas');
    var scale = Math.min(160 / layer.bbox[2], 84 / layer.bbox[3], 1);
    tc.width = Math.max(1, Math.round(layer.bbox[2] * scale));
    tc.height = Math.max(1, Math.round(layer.bbox[3] * scale));
    tc.getContext('2d').drawImage(layer.canvas, 0, 0, tc.width, tc.height);
    thumb.appendChild(tc);
    if (!layer.visible) row.className = 'layer off';
    var eye = document.createElement('button');
    eye.className = 'eye';
    eye.type = 'button';
    eye.textContent = layer.visible ? 'Sembunyikan' : 'Tampilkan';
    eye.setAttribute('aria-pressed', layer.visible ? 'true' : 'false');
    eye.title = 'Tampilkan atau sembunyikan layer';
    eye.addEventListener('click', function () {
      layer.visible = !layer.visible;
      row.className = layer.visible ? 'layer' : 'layer off';
      eye.textContent = layer.visible ? 'Sembunyikan' : 'Tampilkan';
      eye.setAttribute('aria-pressed', layer.visible ? 'true' : 'false');
      characterBtn.disabled = !layers.some(function (l) {
        return !l.isBackground && l.visible;
      });
      updatePreview();
    });
    thumb.appendChild(eye);
    var info = document.createElement('div');
    info.className = 'info';
    var nameEl = document.createElement('div');
    nameEl.className = 'name';
    nameEl.textContent = layer.name;
    var meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = layer.bbox[2] + '×' + layer.bbox[3] + ' PNG';
    var detail = document.createElement('details');
    var summary = document.createElement('summary');
    summary.textContent = 'Detail';
    var pos = document.createElement('div');
    pos.textContent = 'Posisi ' + layer.bbox[0] + ',' + layer.bbox[1];
    detail.appendChild(summary);
    detail.appendChild(pos);
    info.appendChild(nameEl);
    info.appendChild(meta);
    info.appendChild(detail);
    var btn = document.createElement('button');
    btn.className = 'ghost';
    btn.type = 'button';
    btn.textContent = 'Download';
    btn.addEventListener('click', function () {
      layer.canvas.toBlob(function (blob) {
        if (blob) saveBlob(blob, layer.name.replace(/\s+/g, '-') + '.png');
      }, 'image/png');
    });
    row.appendChild(thumb);
    row.appendChild(info);
    row.appendChild(btn);
    layerList.appendChild(row);
  });
  layersBox.style.display = layers.length ? 'block' : 'none';
  statsBox.style.display = layers.length ? 'flex' : 'none';
  document.getElementById('st-layer').textContent = String(layers.length);
  if (sourceCanvas) {
    document.getElementById('st-size').textContent =
      sourceCanvas.width + '×' + sourceCanvas.height;
  }
  downloadAllBtn.disabled = layers.length === 0;
  characterBtn.disabled = !layers.some(function (l) {
    return !l.isBackground && l.visible;
  });
}

async function runSplit() {
  if (!sourceCanvas) return;
  var token = ++runToken;
  splitBtn.disabled = true;
  downloadAllBtn.disabled = true;
  characterBtn.disabled = true;
  progressBox.style.display = 'block';
  progressBar.style.width = '4%';
  say('Memisahkan layer.');
  var started = performance.now();
  try {
    var result = await splitLayers(
      Number(colorsInput.value), Number(detailInput.value),
      function (pct, text) {
        if (token !== runToken) return;
        progressBar.style.width = pct + '%';
        say(text + ' ' + pct + '%');
      });
    if (token !== runToken) return;
    if (!result || !result.length) {
      layers = [];
      characterCanvas = null;
      hasSplit = true;
      renderLayers();
      say('Gambar kosong. Pakai gambar lain.', true);
    } else {
      layers = result;
      characterCanvas = buildCharacter();
      hasSplit = true;
      renderLayers();
      updatePreview();
      var seconds = ((performance.now() - started) / 1000).toFixed(1);
      say(layers.length + ' layer siap diunduh. ' + seconds + ' detik.');
      showToast(layers.length + ' layer siap.');
    }
  } catch (err) {
    if (token === runToken) {
      renderLayers();
      say('Gagal memisahkan. Coba gambar lebih kecil.', true);
    }
  }
  if (token === runToken) {
    progressBox.style.display = 'none';
    splitBtn.disabled = false;
  }
}

function loadFile(file) {
  if (!file) return;
  var name = file.name || '';
  if (!/\.(png|jpe?g)$/i.test(name) &&
      file.type !== 'image/png' && file.type !== 'image/jpeg') {
    say('File tidak terbaca. Pakai PNG atau JPG.', true);
    return;
  }
  if (file.size > 64 * 1024 * 1024) {
    say('File terlalu besar. Maks 64 MiB.', true);
    return;
  }
  // Batalkan proses yang jalan; hasil lama tidak boleh menimpa gambar baru.
  var token = ++loadToken;
  runToken++;
  clearTimeout(debounceTimer);
  progressBox.style.display = 'none';
  splitBtn.disabled = true;
  say('Memuat gambar.');
  var url = URL.createObjectURL(file);
  var img = new Image();
  img.onload = function () {
    if (token !== loadToken) { URL.revokeObjectURL(url); return; }
    runToken++;
    baseName = name.replace(/\.[^.]+$/, '') || 'gambar';
    var scale = Math.min(1, MAX_SOURCE_SIDE /
      Math.max(img.naturalWidth, img.naturalHeight));
    sourceCanvas = document.createElement('canvas');
    sourceCanvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    sourceCanvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    sourceCanvas.getContext('2d', { willReadFrequently: true })
      .drawImage(img, 0, 0, sourceCanvas.width, sourceCanvas.height);
    layers = [];
    characterCanvas = null;
    hasSplit = false;
    renderLayers();
    previewImg.src = url;
    previewImg.hidden = false;
    previewCanvas.hidden = true;
    previewBox.style.display = 'block';
    clearBtn.hidden = false;
    splitBtn.disabled = false;
    say('Gambar siap. Tekan Split.');
  };
  img.onerror = function () {
    URL.revokeObjectURL(url);
    if (token !== loadToken) return;
    splitBtn.disabled = !sourceCanvas;
    say('File tidak terbaca. Pakai PNG atau JPG.', true);
  };
  img.src = url;
}

var crcTable = null;
function crc32(bytes) {
  if (!crcTable) {
    crcTable = [];
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  var crc = 0xffffffff;
  for (var i = 0; i < bytes.length; i++) {
    crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function zipStore(files) {
  var encoder = new TextEncoder();
  var chunks = [];
  var directory = [];
  var offset = 0;
  files.forEach(function (entry) {
    var nameBytes = encoder.encode(entry.name);
    var crc = crc32(entry.bytes);
    var local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(8, 0, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, entry.bytes.length, true);
    local.setUint32(22, entry.bytes.length, true);
    local.setUint16(26, nameBytes.length, true);
    chunks.push(new Uint8Array(local.buffer), nameBytes, entry.bytes);
    var dir = new DataView(new ArrayBuffer(46));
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
  });
  var dirSize = directory.reduce(function (sum, c) { return sum + c.length; }, 0);
  var end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, dirSize, true);
  end.setUint32(16, offset, true);
  return new Blob(chunks.concat(directory, [new Uint8Array(end.buffer)]),
    { type: 'application/zip' });
}

downloadAllBtn.addEventListener('click', function () {
  if (!layers.length) return;
  var zipName = baseName + '-layers.zip';
  var zipToken = loadToken;
  var snapshot = layers.slice();
  downloadAllBtn.disabled = true;
  say('Membuat ZIP.');
  var pending = snapshot.map(function (layer) {
    return new Promise(function (resolve, reject) {
      layer.canvas.toBlob(function (blob) {
        if (!blob) { reject(new Error('png')); return; }
        blob.arrayBuffer().then(function (buf) {
          resolve({
            name: layer.name.replace(/\s+/g, '-') + '.png',
            bytes: new Uint8Array(buf)
          });
        }, reject);
      }, 'image/png');
    });
  });
  Promise.all(pending).then(function (files) {
    saveBlob(zipStore(files), zipName);
    if (zipToken !== loadToken) return;
    say('ZIP siap diunduh.');
    showToast('ZIP siap diunduh.');
    downloadAllBtn.disabled = layers.length === 0;
  }).catch(function () {
    if (zipToken !== loadToken) return;
    downloadAllBtn.disabled = layers.length === 0;
    say('Gagal membuat ZIP. Coba lagi.', true);
  });
});

characterBtn.addEventListener('click', function () {
  if (!characterCanvas) {
    say('Tidak ada layer karakter terlihat.', true);
    return;
  }
  characterCanvas.toBlob(function (blob) {
    if (blob) {
      saveBlob(blob, baseName + '-karakter.png');
      say('Karakter siap diunduh.');
      showToast('Karakter siap diunduh.');
    }
  }, 'image/png');
});

fileInput.addEventListener('change', function () {
  loadFile(fileInput.files[0]);
  fileInput.value = '';
});
pickBtn.addEventListener('click', function () { fileInput.click(); });
clearBtn.addEventListener('click', function () {
  runToken++;
  loadToken++;
  clearTimeout(debounceTimer);
  sourceCanvas = null;
  baseName = 'gambar';
  layers = [];
  characterCanvas = null;
  hasSplit = false;
  previewImg.removeAttribute('src');
  previewBox.style.display = 'none';
  clearBtn.hidden = true;
  splitBtn.disabled = true;
  progressBox.style.display = 'none';
  renderLayers();
  say('Belum ada gambar.');
});
splitBtn.addEventListener('click', runSplit);

document.querySelectorAll('#presets button').forEach(function (btn) {
  btn.addEventListener('click', function () {
    document.querySelectorAll('#presets button').forEach(function (b) {
      b.classList.toggle('active', b === btn);
    });
    clearTimeout(debounceTimer);
    colorsInput.value = btn.dataset.colors;
    detailInput.value = btn.dataset.detail;
    document.getElementById('colors-out').textContent = colorsInput.value;
    document.getElementById('detail-out').textContent = detailInput.value;
    if (sourceCanvas && hasSplit) runSplit();
  });
});

function onSlider() {
  document.querySelectorAll('#presets button').forEach(function (b) {
    b.classList.toggle('active',
      b.dataset.colors === colorsInput.value &&
      b.dataset.detail === detailInput.value);
  });
  document.getElementById('colors-out').textContent = colorsInput.value;
  document.getElementById('detail-out').textContent = detailInput.value;
  if (!sourceCanvas || !hasSplit) return;
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(runSplit, 600);
}
colorsInput.addEventListener('input', onSlider);
detailInput.addEventListener('input', onSlider);
['dragenter', 'dragover'].forEach(function (eventName) {
  drop.addEventListener(eventName, function (event) {
    event.preventDefault();
    drop.classList.add('over');
  });
});
['dragleave', 'drop'].forEach(function (eventName) {
  drop.addEventListener(eventName, function (event) {
    event.preventDefault();
    drop.classList.remove('over');
  });
});
drop.addEventListener('drop', function (event) {
  loadFile(event.dataTransfer.files[0]);
});
