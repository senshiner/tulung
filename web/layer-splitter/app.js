'use strict';

var fileInput = document.getElementById('file');
var drop = document.getElementById('drop');
var pickBtn = document.getElementById('pick');
var clearBtn = document.getElementById('clear');
var splitBtn = document.getElementById('split');
var downloadAllBtn = document.getElementById('download-all');
var previewBox = document.getElementById('preview');
var previewImg = document.getElementById('preview-img');
var statsBox = document.getElementById('stats');
var layersBox = document.getElementById('layers');
var layerList = document.getElementById('layer-list');
var statusEl = document.getElementById('status');
var toastEl = document.getElementById('toast');
var colorsInput = document.getElementById('colors');
var detailInput = document.getElementById('detail');

var sourceCanvas = null;
var baseName = 'gambar';
var layers = [];
var toastTimer = null;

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

var COLOR_NAMES = [
  ['Hitam', 20, 18, 28], ['Putih', 246, 244, 238], ['Abu', 128, 128, 134],
  ['Kulit', 255, 214, 178], ['Pink', 255, 150, 180], ['Merah', 220, 50, 60],
  ['Cokelat', 130, 84, 50], ['Kuning', 245, 200, 60], ['Hijau', 70, 175, 90],
  ['Biru', 60, 130, 220], ['Ungu', 110, 80, 200]
];

function colorName(r, g, b) {
  var best = 'Warna';
  var bestDist = Infinity;
  COLOR_NAMES.forEach(function (entry) {
    var d = (r - entry[1]) * (r - entry[1]) +
            (g - entry[2]) * (g - entry[2]) +
            (b - entry[3]) * (b - entry[3]);
    if (d < bestDist) { bestDist = d; best = entry[0]; }
  });
  return best;
}

// Median cut: kelompokkan warna gambar jadi palet sejumlah target.
function buildPalette(data, target) {
  var samples = [];
  var stride = Math.max(1, Math.floor(data.length / 4 / 60000));
  for (var i = 0; i < data.length; i += 4 * stride) {
    if (data[i + 3] >= 128) samples.push([data[i], data[i + 1], data[i + 2]]);
  }
  if (!samples.length) return [];
  var boxes = [samples];
  while (boxes.length < target) {
    var splitIdx = -1;
    var splitRange = -1;
    var splitChannel = 0;
    boxes.forEach(function (box, idx) {
      if (box.length < 2) return;
      for (var c = 0; c < 3; c++) {
        var lo = 255, hi = 0;
        box.forEach(function (p) {
          if (p[c] < lo) lo = p[c];
          if (p[c] > hi) hi = p[c];
        });
        if (hi - lo > splitRange) {
          splitRange = hi - lo;
          splitIdx = idx;
          splitChannel = c;
        }
      }
    });
    if (splitIdx < 0 || splitRange === 0) break;
    var box = boxes.splice(splitIdx, 1)[0];
    box.sort(function (a, b) { return a[splitChannel] - b[splitChannel]; });
    var mid = Math.floor(box.length / 2);
    boxes.push(box.slice(0, mid));
    boxes.push(box.slice(mid));
  }
  return boxes.map(function (box) {
    var r = 0, g = 0, b = 0;
    box.forEach(function (p) { r += p[0]; g += p[1]; b += p[2]; });
    var n = Math.max(1, box.length);
    return [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
  });
}

function splitLayers(canvas, colorTarget, minRegion) {
  var w = canvas.width;
  var h = canvas.height;
  var ctx = canvas.getContext('2d');
  var image = ctx.getImageData(0, 0, w, h);
  var data = image.data;
  var palette = buildPalette(data, colorTarget);
  if (!palette.length) return [];

  // Tiap piksel masuk warna palet terdekat.
  var assign = new Int32Array(w * h).fill(-1);
  var cache = new Map();
  for (var i = 0; i < w * h; i++) {
    var o = i * 4;
    if (data[o + 3] < 128) continue;
    var key = (data[o] << 16) | (data[o + 1] << 8) | data[o + 2];
    var idx = cache.get(key);
    if (idx === undefined) {
      idx = 0;
      var bestDist = Infinity;
      palette.forEach(function (p, pi) {
        var d = (data[o] - p[0]) * (data[o] - p[0]) +
                (data[o + 1] - p[1]) * (data[o + 1] - p[1]) +
                (data[o + 2] - p[2]) * (data[o + 2] - p[2]);
        if (d < bestDist) { bestDist = d; idx = pi; }
      });
      cache.set(key, idx);
    }
    assign[i] = idx;
  }

  // Wilayah terhubung: union-find piksel sewarna yang bersebelahan.
  var parent = new Int32Array(w * h);
  for (var j = 0; j < w * h; j++) parent[j] = j;
  function find(x) {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  }
  function union(a, b) {
    a = find(a); b = find(b);
    if (a !== b) parent[b] = a;
  }
  for (var y = 0; y < h; y++) {
    for (var x = 0; x < w; x++) {
      var p = y * w + x;
      if (assign[p] < 0) continue;
      if (x + 1 < w && assign[p + 1] === assign[p]) union(p, p + 1);
      if (y + 1 < h && assign[p + w] === assign[p]) union(p, p + w);
    }
  }

  // Wilayah kecil digabung ke tetangga terbesar, berulang sampai bersih.
  var regionOf = new Int32Array(w * h).fill(-1);
  for (var pass = 0; pass < 24; pass++) {
    var counts = new Map();
    for (var k = 0; k < w * h; k++) {
      if (assign[k] < 0) { regionOf[k] = -1; continue; }
      var root = find(k);
      regionOf[k] = root;
      counts.set(root, (counts.get(root) || 0) + 1);
    }
    var small = [];
    counts.forEach(function (count, root) {
      if (count < minRegion) small.push(root);
    });
    if (!small.length || counts.size <= 1) break;
    var neighbors = new Map();
    function noteNeighbor(a, b) {
      if (a < 0 || b < 0 || a === b) return;
      if (!neighbors.has(a)) neighbors.set(a, new Map());
      var m = neighbors.get(a);
      m.set(b, (m.get(b) || 0) + 1);
    }
    for (var yy = 0; yy < h; yy++) {
      for (var xx = 0; xx < w; xx++) {
        var pp = yy * w + xx;
        if (xx + 1 < w) {
          noteNeighbor(regionOf[pp], regionOf[pp + 1]);
          noteNeighbor(regionOf[pp + 1], regionOf[pp]);
        }
        if (yy + 1 < h) {
          noteNeighbor(regionOf[pp], regionOf[pp + w]);
          noteNeighbor(regionOf[pp + w], regionOf[pp]);
        }
      }
    }
    var merged = 0;
    small.forEach(function (root) {
      var m = neighbors.get(root);
      if (!m || !m.size) return;
      var bestRoot = -1;
      var bestCount = -1;
      m.forEach(function (shared, other) {
        var score = (counts.get(other) || 0) + shared;
        if (score > bestCount) { bestCount = score; bestRoot = other; }
      });
      if (bestRoot >= 0) { union(root, bestRoot); merged++; }
    });
    if (!merged) break;
  }

  // Piksel tepi semi-transparan ikut wilayah tetangganya.
  for (var s = 0; s < w * h; s++) {
    regionOf[s] = assign[s] < 0 ? -1 : find(s);
  }
  var queue = [];
  for (var t = 0; t < w * h; t++) {
    if (regionOf[t] >= 0) queue.push(t);
  }
  for (var qi = 0; qi < queue.length; qi++) {
    var cur = queue[qi];
    var cx = cur % w;
    var cy = Math.floor(cur / w);
    var around = [];
    if (cx > 0) around.push(cur - 1);
    if (cx + 1 < w) around.push(cur + 1);
    if (cy > 0) around.push(cur - w);
    if (cy + 1 < h) around.push(cur + w);
    around.forEach(function (nb) {
      if (regionOf[nb] < 0 && data[nb * 4 + 3] > 0) {
        regionOf[nb] = regionOf[cur];
        assign[nb] = assign[cur];
        queue.push(nb);
      }
    });
  }

  // Kumpulkan wilayah akhir.
  var regions = new Map();
  for (var m2 = 0; m2 < w * h; m2++) {
    if (assign[m2] < 0) continue;
    var r2 = regionOf[m2];
    var region = regions.get(r2);
    if (!region) {
      region = { root: r2, count: 0, border: 0, r: 0, g: 0, b: 0,
                 minX: w, minY: h, maxX: 0, maxY: 0 };
      regions.set(r2, region);
    }
    var px = m2 % w;
    var py = Math.floor(m2 / w);
    var oo = m2 * 4;
    region.count++;
    region.r += data[oo]; region.g += data[oo + 1]; region.b += data[oo + 2];
    if (px === 0 || py === 0 || px === w - 1 || py === h - 1) region.border++;
    if (px < region.minX) region.minX = px;
    if (py < region.minY) region.minY = py;
    if (px > region.maxX) region.maxX = px;
    if (py > region.maxY) region.maxY = py;
  }

  var list = Array.from(regions.values());
  list.sort(function (a, b) { return b.count - a.count; });
  // Wilayah yang paling menyentuh tepi gambar adalah latar.
  var background = null;
  list.forEach(function (region) {
    if (!background || region.border > background.border) background = region;
  });
  // Latar hanya bila wilayah menutupi sebagian besar tepi gambar.
  if (background && background.border > 0.3 * 2 * (w + h)) {
    list = [background].concat(list.filter(function (r) { return r !== background; }));
  }

  var nameCounts = {};
  return list.map(function (region, index) {
    var avgR = Math.round(region.r / region.count);
    var avgG = Math.round(region.g / region.count);
    var avgB = Math.round(region.b / region.count);
    var name;
    if (index === 0 && background && region === background &&
        background.border > 0.3 * 2 * (w + h)) {
      name = 'Latar';
    } else {
      var base = colorName(avgR, avgG, avgB);
      nameCounts[base] = (nameCounts[base] || 0) + 1;
      name = base + ' ' + nameCounts[base];
    }
    var layerCanvas = document.createElement('canvas');
    layerCanvas.width = w;
    layerCanvas.height = h;
    var lctx = layerCanvas.getContext('2d');
    var out = lctx.createImageData(w, h);
    for (var q = 0; q < w * h; q++) {
      if (regionOf[q] !== region.root) continue;
      var qo = q * 4;
      out.data[qo] = data[qo];
      out.data[qo + 1] = data[qo + 1];
      out.data[qo + 2] = data[qo + 2];
      out.data[qo + 3] = data[qo + 3];
    }
    lctx.putImageData(out, 0, 0);
    return {
      name: name,
      canvas: layerCanvas,
      count: region.count,
      bbox: [region.minX, region.minY,
             region.maxX - region.minX + 1, region.maxY - region.minY + 1]
    };
  });
}

function renderLayers() {
  layerList.innerHTML = '';
  layers.forEach(function (layer) {
    var row = document.createElement('div');
    row.className = 'layer';
    var thumb = document.createElement('div');
    thumb.className = 'thumb';
    var tc = document.createElement('canvas');
    var bw = layer.bbox[2];
    var bh = layer.bbox[3];
    var scale = Math.min(56 / bw, 56 / bh, 1);
    tc.width = Math.max(1, Math.round(bw * scale));
    tc.height = Math.max(1, Math.round(bh * scale));
    tc.getContext('2d').drawImage(layer.canvas,
      layer.bbox[0], layer.bbox[1], bw, bh, 0, 0, tc.width, tc.height);
    thumb.appendChild(tc);
    var info = document.createElement('div');
    info.className = 'info';
    var nameEl = document.createElement('div');
    nameEl.className = 'name';
    nameEl.textContent = layer.name;
    var meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = bw + '×' + bh + ' · ' +
      layer.canvas.width + '×' + layer.canvas.height + ' PNG';
    info.appendChild(nameEl);
    info.appendChild(meta);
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
}

function runSplit() {
  if (!sourceCanvas) return;
  say('Memisahkan layer.');
  splitBtn.disabled = true;
  setTimeout(function () {
    try {
      layers = splitLayers(sourceCanvas,
        Number(colorsInput.value), Number(detailInput.value));
      if (!layers.length) {
        say('Gambar kosong. Pakai gambar lain.', true);
      } else {
        renderLayers();
        say(layers.length + ' layer siap diunduh.');
        showToast(layers.length + ' layer siap.');
      }
    } catch (err) {
      say('Gagal memisahkan. Coba gambar lebih kecil.', true);
    }
    splitBtn.disabled = false;
  }, 30);
}

function loadFile(file) {
  if (!file) return;
  var name = file.name || '';
  if (!/\.(png|jpe?g)$/i.test(name) &&
      file.type !== 'image/png' && file.type !== 'image/jpeg') {
    say('File tidak terbaca. Pakai PNG atau JPG.', true);
    return;
  }
  baseName = name.replace(/\.[^.]+$/, '') || 'gambar';
  var url = URL.createObjectURL(file);
  var img = new Image();
  img.onload = function () {
    var maxSide = 2048;
    var scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    sourceCanvas = document.createElement('canvas');
    sourceCanvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    sourceCanvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    sourceCanvas.getContext('2d').drawImage(img, 0, 0,
      sourceCanvas.width, sourceCanvas.height);
    previewImg.src = url;
    previewBox.style.display = 'block';
    clearBtn.hidden = false;
    splitBtn.disabled = false;
    say('Gambar siap. Tekan Split.');
  };
  img.onerror = function () {
    URL.revokeObjectURL(url);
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
  downloadAllBtn.disabled = true;
  say('Membuat ZIP.');
  var pending = layers.map(function (layer) {
    return new Promise(function (resolve) {
      layer.canvas.toBlob(function (blob) {
        blob.arrayBuffer().then(function (buf) {
          resolve({
            name: layer.name.replace(/\s+/g, '-') + '.png',
            bytes: new Uint8Array(buf)
          });
        });
      }, 'image/png');
    });
  });
  Promise.all(pending).then(function (files) {
    saveBlob(zipStore(files), baseName + '-layers.zip');
    say('ZIP siap diunduh.');
    showToast('ZIP siap diunduh.');
    downloadAllBtn.disabled = false;
  });
});

fileInput.addEventListener('change', function () {
  loadFile(fileInput.files[0]);
  fileInput.value = '';
});
pickBtn.addEventListener('click', function () { fileInput.click(); });
clearBtn.addEventListener('click', function () {
  sourceCanvas = null;
  layers = [];
  previewBox.style.display = 'none';
  clearBtn.hidden = true;
  splitBtn.disabled = true;
  renderLayers();
  say('Belum ada gambar.');
});
splitBtn.addEventListener('click', runSplit);
colorsInput.addEventListener('input', function () {
  document.getElementById('colors-out').textContent = colorsInput.value;
});
detailInput.addEventListener('input', function () {
  document.getElementById('detail-out').textContent = detailInput.value;
});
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
