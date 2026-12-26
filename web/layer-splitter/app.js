'use strict';

var fileInput = document.getElementById('file');
var drop = document.getElementById('drop');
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

// Nama warna dari hue: cokelat, navy, ungu gelap tetap terbaca warnanya,
// bukan semua Hitam hanya karena gelap.
function colorName(r, g, b) {
  var max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (max < 34 && d < 26) return 'Hitam';
  if (min > 222) return 'Putih';
  if (d < 20) return max < 60 ? 'Hitam' : 'Abu';
  if (r > 175 && g > 105 && r > g && g > b && r - b > 32 && r - b < 120) return 'Krem';
  var hue;
  if (max === r) hue = ((g - b) / d) % 6;
  else if (max === g) hue = (b - r) / d + 2;
  else hue = (r - g) / d + 4;
  hue *= 60;
  if (hue < 0) hue += 360;
  if (hue < 14 || hue >= 345) return max > 165 && g > 85 ? 'Merah muda' : 'Merah';
  if (hue < 45) return max < 165 ? 'Cokelat' : 'Kuning';
  if (hue < 72) return 'Kuning';
  if (hue < 175) return 'Hijau';
  if (hue < 200) return 'Biru';
  if (hue < 255) return max < 120 ? 'Biru tua' : 'Biru';
  if (hue < 322) return 'Ungu';
  return 'Merah muda';
}

// Palet median-cut berbobot dari histogram 5 bit per kanal (32768 bin).
// Tidak ada array per piksel, jadi foto besar tetap ringan.
function buildPalette(data, target, minAlpha, semantic, wantSubject) {
  var counts = new Float64Array(32768);
  var sumR = new Float64Array(32768);
  var sumG = new Float64Array(32768);
  var sumB = new Float64Array(32768);
  for (var i = 0; i < data.length; i += 4) {
    if (data[i + 3] < minAlpha) continue;
    if (semantic && ((semantic[i / 4] > 0) !== wantSubject)) continue;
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
  return { lut: lut, palette: palette };
}

async function splitLayers(colorTarget, minRegion, report, semanticSource) {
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
  // Peta semantik dari remove background + model bagian orang. Label:
  // 0 latar, 1 rambut, 2 kulit badan, 3 muka, 4 baju, 5 aksesori,
  // 6 subjek lain. Wilayah tidak pernah menyeberang label ini, jadi
  // latar dan karakter tidak tercampur walau warnanya mirip.
  var semantic = null;
  if (semanticSource && semanticSource.labels) {
    semantic = new Uint8Array(n);
    for (var sy = 0; sy < h; sy++) {
      var srcY = Math.min(semanticSource.height - 1,
        Math.floor((sy + 0.5) * semanticSource.height / h));
      for (var sx = 0; sx < w; sx++) {
        var srcX = Math.min(semanticSource.width - 1,
          Math.floor((sx + 0.5) * semanticSource.width / w));
        semantic[sy * w + sx] =
          semanticSource.labels[srcY * semanticSource.width + srcX];
      }
    }
  }
  var palette, bgLut = null, subjectLut = null, subjectOffset = 0;
  if (semantic) {
    var bgPal = buildPalette(data, colorTarget,
      minAlpha, semantic, false);
    var subjectPal = buildPalette(data, colorTarget, minAlpha, semantic, true);
    if (!bgPal && !subjectPal) return null;
    palette = (bgPal ? bgPal.palette : []).concat(subjectPal ? subjectPal.palette : []);
    bgLut = bgPal ? bgPal.lut : null;
    subjectLut = subjectPal ? subjectPal.lut : null;
    subjectOffset = bgPal ? bgPal.palette.length : 0;
  } else {
    var pal = buildPalette(data, colorTarget, minAlpha);
    if (!pal) return null;
    palette = pal.palette;
    subjectLut = pal.lut;
  }

  // Tiap piksel masuk warna palet terdekat, per baris agar UI bernapas.
  var assign = new Uint16Array(n).fill(65535);
  var assignColor = new Uint8Array(n).fill(255);
  var edgePixels = [];
  for (var y = 0; y < h; y++) {
    var row = y * w;
    for (var x = 0; x < w; x++) {
      var i = row + x, o = i * 4, alpha = data[o + 3];
      if (alpha >= minAlpha) {
        var bin = ((data[o] >> 3) << 10) | ((data[o + 1] >> 3) << 5) | (data[o + 2] >> 3);
        var label = semantic ? semantic[i] : 7;
        var colorIndex = semantic && label === 0
          ? (bgLut ? bgLut[bin] : 0)
          : subjectOffset + (subjectLut ? subjectLut[bin] : 0);
        assignColor[i] = colorIndex;
        assign[i] = label * 64 + colorIndex;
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
  var regionColor = [];
  var regionSemantic = [];
  var stack = new Int32Array(n);
  for (var s = 0; s < n; s++) {
    if (assign[s] === 65535 || region[s] >= 0) continue;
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
    regionColor.push(assignColor[s]);
    regionSemantic.push(semantic ? semantic[s] : 7);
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
  // Warna rata-rata tiap akar wilayah, untuk memilih tetangga paling mirip.
  var sumR = new Float64Array(regionCount);
  var sumG = new Float64Array(regionCount);
  var sumB = new Float64Array(regionCount);
  for (var ci = 0; ci < regionCount; ci++) {
    var pc = palette[regionColor[ci]];
    sumR[ci] = pc[0] * counts[ci];
    sumG[ci] = pc[1] * counts[ci];
    sumB[ci] = pc[2] * counts[ci];
  }
  function colorDist(a, b) {
    var dr = sumR[a] / counts[a] - sumR[b] / counts[b];
    var dg = sumG[a] / counts[a] - sumG[b] / counts[b];
    var db = sumB[a] / counts[a] - sumB[b] / counts[b];
    return Math.sqrt(dr * dr + dg * dg + db * db);
  }
  // Latar dominan tepi + hitungan tepi per wilayah, untuk baji terkurung
  // kecil: digabung ke latar sebelum merge wilayah kecil menempelkannya
  // ke satu-satunya tetangga (kulit).
  var borderCount = new Int32Array(regionCount);
  for (var bx = 0; bx < w; bx++) {
    if (region[bx] >= 0) borderCount[region[bx]]++;
    if (region[(h - 1) * w + bx] >= 0) borderCount[region[(h - 1) * w + bx]]++;
  }
  for (var by = 0; by < h; by++) {
    if (region[by * w] >= 0) borderCount[region[by * w]]++;
    if (region[by * w + w - 1] >= 0) borderCount[region[by * w + w - 1]]++;
  }
  var bgRoot0 = -1, bgBorder0 = 0;
  for (var bi = 0; bi < regionCount; bi++) {
    if (borderCount[bi] > bgBorder0) { bgBorder0 = borderCount[bi]; bgRoot0 = bi; }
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
      // Tetangga dipilih dari warna paling mirip, bukan paling besar,
      // supaya wilayah kecil tidak menempel ke warna yang jauh.
      var bestRoot = -1, bestDist = Infinity;
      neighbors[rid].forEach(function (sharedEdge, other) {
        var root = find(other);
        if (root === rid) return;
        if (semantic && regionSemantic[root] !== regionSemantic[rid]) return;
        var dist = colorDist(rid, root) - Math.min(12, sharedEdge / 40);
        if (dist < bestDist) { bestDist = dist; bestRoot = root; }
      });
      // Wilayah besar pun digabung bila warnanya sangat mirip tetangga:
      // pita gradasi latar tidak pecah jadi banyak layer.
      var similar = bestRoot >= 0 && colorDist(rid, bestRoot) < 34 &&
        !(semantic && regionSemantic[rid] === 0 && counts[rid] >= minRegion);
      // Baji latar terkurung (termasuk di bawah ambang Detail) ke latar.
      if (!semantic && bgRoot0 >= 0 && rid !== bgRoot0 && borderCount[rid] === 0 &&
          counts[rid] <= 0.03 * n && bgBorder0 > 0.3 * 2 * (w + h) &&
          colorDist(rid, find(bgRoot0)) < 16) {
        bestRoot = find(bgRoot0); similar = true;
      }
      if (counts[rid] >= minRegion && alive <= MAX_LAYERS && !similar) continue;
      if (bestRoot < 0 && alive > MAX_LAYERS && !semantic) {
        bestRoot = rid === largestRoot ? secondRoot : largestRoot;
        if (bestRoot >= 0) bestRoot = find(bestRoot);
        if (bestRoot === rid) bestRoot = -1;
      }
      if (bestRoot < 0) continue;
      parent[rid] = bestRoot;
      counts[bestRoot] += counts[rid];
      sumR[bestRoot] += sumR[rid];
      sumG[bestRoot] += sumG[rid];
      sumB[bestRoot] += sumB[rid];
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

  // Baji latar yang terkurung karakter (sisi leher, dahi) tidak menyentuh
  // tepi gambar, jadi tidak jadi Latar dan bocor ke layer kulit. Region
  // kecil terkurung yang warnanya nyaris sama dengan latar digabung ke latar.
  (function mergeEnclosedBackground() {
    if (semantic) return; // batas latar sudah dari remove background
    var rootStats = new Map();
    for (var wp = 0; wp < n; wp++) {
      if (region[wp] < 0) continue;
      var wroot = find(region[wp]);
      var wst = rootStats.get(wroot);
      if (!wst) {
        wst = { count: 0, border: 0, r: 0, g: 0, b: 0 };
        rootStats.set(wroot, wst);
      }
      var wx = wp % w, wy = Math.floor(wp / w), wo = wp * 4;
      wst.count++;
      wst.r += data[wo]; wst.g += data[wo + 1]; wst.b += data[wo + 2];
      if (wx === 0 || wy === 0 || wx === w - 1 || wy === h - 1) wst.border++;
    }
    var bgRoot = -1, bgBorder = 0;
    rootStats.forEach(function (st, root) {
      if (st.border > bgBorder) { bgBorder = st.border; bgRoot = root; }
    });
    if (bgRoot < 0 || bgBorder <= 0.3 * 2 * (w + h)) return;
    var bg = rootStats.get(bgRoot);
    var bgR = bg.r / bg.count, bgG = bg.g / bg.count, bgB = bg.b / bg.count;
    rootStats.forEach(function (st, root) {
      if (root === bgRoot || st.border > 0) return;
      if (st.count > 0.03 * n) return;
      var dr = st.r / st.count - bgR;
      var dg = st.g / st.count - bgG;
      var db = st.b / st.count - bgB;
      if (Math.sqrt(dr * dr + dg * dg + db * db) < 16) parent[root] = bgRoot;
    });
  })();

  // Fragmen sewarna yang terpisah (huruf teks, garis tipis, serpihan abu)
  // digabung ke wilayah sewarna terbesar, bukan jadi layer sendiri-sendiri.
  // Wilayah besar hanya digabung bila warnanya nyaris sama, dan tidak ada
  // yang digabung ke latar di sini.
  (function mergeSameColorFragments() {
    var roots = [];
    var seen = {};
    for (var rpi = 0; rpi < regionCount; rpi++) {
      var rroot = find(rpi);
      if (!seen[rroot]) { seen[rroot] = true; roots.push(rroot); }
    }
    if (roots.length < 2) return;
    var palCount = {};
    var border = {};
    for (var ppi = 0; ppi < n; ppi++) {
      if (region[ppi] < 0) continue;
      var proot = find(region[ppi]);
      if (assignColor[ppi] !== 255) {
        var pkey = proot + ':' + assignColor[ppi];
        palCount[pkey] = (palCount[pkey] || 0) + 1;
      }
      var px2 = ppi % w, py2 = Math.floor(ppi / w);
      if (px2 === 0 || py2 === 0 || px2 === w - 1 || py2 === h - 1) {
        border[proot] = (border[proot] || 0) + 1;
      }
    }
    var bgRoot2 = -1, bgBorder2 = 0;
    roots.forEach(function (root) {
      if ((border[root] || 0) > bgBorder2) {
        bgBorder2 = border[root] || 0; bgRoot2 = root;
      }
    });
    var hasBg = bgBorder2 > 0.3 * 2 * (w + h);
    function rootName(root) {
      var bestIdx = -1, bestN = -1;
      Object.keys(palCount).forEach(function (key) {
        var parts = key.split(':');
        if (Number(parts[0]) === root && palCount[key] > bestN) {
          bestN = palCount[key]; bestIdx = Number(parts[1]);
        }
      });
      var c = bestIdx >= 0 ? palette[bestIdx]
        : [sumR[root] / counts[root], sumG[root] / counts[root],
           sumB[root] / counts[root]];
      return colorName(Math.round(c[0]), Math.round(c[1]), Math.round(c[2]));
    }
    roots.sort(function (a, b) { return counts[b] - counts[a]; });
    var names = {};
    roots.forEach(function (root) { names[root] = rootName(root); });
    roots.forEach(function (root) {
      if (find(root) !== root) return;
      if (semantic && regionSemantic[root] === 0) return;
      if (hasBg && root === bgRoot2) return;
      for (var ti = 0; ti < roots.length; ti++) {
        var target = roots[ti];
        if (target === root || find(target) !== target) continue;
        if (semantic && regionSemantic[target] !== regionSemantic[root]) continue;
        if (hasBg && target === bgRoot2) continue;
        if (names[target] !== names[root]) continue;
        var small = counts[root] < 0.06 * n;
        if (!small && colorDist(root, target) >= 20) continue;
        if (counts[target] < counts[root] && !small) continue;
        parent[root] = target;
        counts[target] += counts[root];
        sumR[target] += sumR[root];
        sumG[target] += sumG[root];
        sumB[target] += sumB[root];
        break;
      }
    });
  })();

  // Mode Standard/Smooth: satu layer per bagian orang, bukan per warna.
  // Detailed (Colors >= 16) mempertahankan pecahan warna di tiap bagian.
  // Serpihan latar sangat kecil digabung ke latar utama agar daftar rapi.
  if (semantic && colorTarget < 16) {
    var semanticRoots = {};
    for (var sri = 0; sri < regionCount; sri++) {
      var sroot = find(sri);
      if (!semanticRoots[sroot]) semanticRoots[sroot] = true;
    }
    var largestBySemantic = {};
    Object.keys(semanticRoots).forEach(function (key) {
      var root = Number(key), label = regionSemantic[root];
      if (!largestBySemantic[label] ||
          counts[root] > counts[largestBySemantic[label]]) {
        largestBySemantic[label] = root;
      }
    });
    Object.keys(semanticRoots).forEach(function (key) {
      var root = Number(key), label = regionSemantic[root];
      var target = largestBySemantic[label];
      if (root === target) return;
      if (label === 0 && counts[root] >= 0.0015 * n) return;
      parent[root] = target;
      counts[target] += counts[root];
      sumR[target] += sumR[root];
      sumG[target] += sumG[root];
      sumB[target] += sumB[root];
    });
  }

  // Serpihan di bawah 0,1% gambar digabung ke tetangga dominan
  // (tepi bersama terpanjang), di semua mode termasuk Detailed.
  // Tanpa ini serpihan 16x18 jadi layer sendiri bernama warna.
  (function mergeTinyFragments() {
    var tinyLimit = Math.max(24, 0.001 * n);
    for (var round = 0; round < 3; round++) {
      var roots = [];
      var seen = {};
      for (var i = 0; i < regionCount; i++) {
        var r = find(i);
        if (!seen[r]) { seen[r] = true; roots.push(r); }
      }
      if (roots.length < 2) return;
      var merged = false;
      roots.sort(function (a, b) { return counts[a] - counts[b]; });
      roots.forEach(function (root) {
        if (find(root) !== root || counts[root] >= tinyLimit) return;
        var best = -1, bestEdge = -1;
        if (neighbors[root]) {
          neighbors[root].forEach(function (sharedEdge, other) {
            var oroot = find(other);
            if (oroot === root) return;
            if (sharedEdge > bestEdge) { bestEdge = sharedEdge; best = oroot; }
          });
        }
        if (best < 0) {
          // Pulau tanpa tetangga: gabung ke wilayah terbesar se-label.
          roots.forEach(function (cand) {
            if (cand === root || find(cand) !== cand) return;
            if (semantic && regionSemantic[cand] !== regionSemantic[root]) return;
            if (best < 0 || counts[cand] > counts[best]) best = cand;
          });
        }
        if (best < 0) return;
        parent[root] = best;
        counts[best] += counts[root];
        sumR[best] += sumR[root];
        sumG[best] += sumG[root];
        sumB[best] += sumB[root];
        merged = true;
      });
      if (!merged) return;
    }
  })();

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

  // Ketetanggaan antar wilayah akhir, untuk tambalan di bawah tetangga.
  var rootNeighbors = new Map();
  for (var ani = 0; ani < regionCount; ani++) {
    if (!neighbors[ani]) continue;
    var aroot = find(ani);
    neighbors[ani].forEach(function (sharedEdge, other) {
      var oroot = find(other);
      if (oroot === aroot) return;
      if (!rootNeighbors.has(aroot)) rootNeighbors.set(aroot, new Set());
      rootNeighbors.get(aroot).add(oroot);
    });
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
        fin = { root: root, count: 0, border: 0, r: 0, g: 0, b: 0, pal: {},
                semantic: regionSemantic[root],
                minX: w, minY: h, maxX: 0, maxY: 0 };
        finals.set(root, fin);
      }
      var fo = fp * 4;
      if (assignColor[fp] !== 255) fin.pal[assignColor[fp]] = (fin.pal[assignColor[fp]] || 0) + 1;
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
  var hasBackground = semantic
    ? list.some(function (f) { return f.semantic === 0; })
    : background && background.border > 0.3 * 2 * (w + h);
  if (semantic) {
    // Urutan gambar: latar, baju, kulit, muka, rambut, aksesori, subjek lain.
    var drawOrder = { 0: 0, 4: 1, 2: 2, 3: 3, 1: 4, 5: 5, 6: 6 };
    list.sort(function (a, b) {
      return drawOrder[a.semantic] - drawOrder[b.semantic] || b.count - a.count;
    });
  } else if (hasBackground) {
    list = [background].concat(list.filter(function (f) { return f !== background; }));
  }
  var semanticCounts = {};
  list.forEach(function (f) {
    semanticCounts[f.semantic] = (semanticCounts[f.semantic] || 0) + 1;
  });

  // Medan jarak bertanda dari batas wilayah: positif di dalam wilayah
  // sendiri, negatif di luar. Dipakai untuk feather tepi yang halus dan
  // menambal area di bawah layer tetangga, supaya layer yang digeser
  // tidak meninggalkan lubang transparan kasar.
  report(58, 'Menghaluskan tepi.');
  await nextFrame();
  var rootAt = new Int32Array(n).fill(-1);
  for (var ri = 0; ri < n; ri++) {
    if (region[ri] >= 0) rootAt[ri] = find(region[ri]);
  }
  var queue = new Int32Array(n);
  // Voronoi: wilayah terdekat + piksel sumber terdekat untuk tiap piksel.
  var nearRoot = new Int32Array(n).fill(-1);
  var nearSrc = new Int32Array(n).fill(-1);
  var distOut = new Float32Array(n).fill(1e9);
  var qh = 0, qt = 0;
  for (var vi = 0; vi < n; vi++) {
    if (rootAt[vi] >= 0) {
      nearRoot[vi] = rootAt[vi]; nearSrc[vi] = vi; distOut[vi] = 0;
      queue[qt++] = vi;
    }
  }
  while (qh < qt) {
    var cur2 = queue[qh++];
    var cx2 = cur2 % w;
    var nd = distOut[cur2] + 1;
    if (nd > 26) continue;
    var nb = [cx2 > 0 ? cur2 - 1 : -1, cx2 < w - 1 ? cur2 + 1 : -1,
              cur2 >= w ? cur2 - w : -1, cur2 < n - w ? cur2 + w : -1];
    for (var nbi = 0; nbi < 4; nbi++) {
      var np = nb[nbi];
      if (np >= 0 && distOut[np] > nd) {
        distOut[np] = nd; nearRoot[np] = nearRoot[cur2];
        nearSrc[np] = nearSrc[cur2]; queue[qt++] = np;
      }
    }
  }
  // Jarak ke dalam: dari piksel batas menyebar di wilayah sendiri saja.
  var distIn = new Float32Array(n).fill(1e9);
  qh = 0; qt = 0;
  for (var bi2 = 0; bi2 < n; bi2++) {
    if (rootAt[bi2] < 0) continue;
    var bx3 = bi2 % w;
    if ((bx3 > 0 && rootAt[bi2 - 1] !== rootAt[bi2]) ||
        (bx3 < w - 1 && rootAt[bi2 + 1] !== rootAt[bi2]) ||
        (bi2 >= w && rootAt[bi2 - w] !== rootAt[bi2]) ||
        (bi2 < n - w && rootAt[bi2 + w] !== rootAt[bi2])) {
      distIn[bi2] = 0; queue[qt++] = bi2;
    }
  }
  while (qh < qt) {
    var cur3 = queue[qh++];
    var cx3 = cur3 % w;
    var nd3 = distIn[cur3] + 1;
    if (nd3 > 26) continue;
    var nb3 = [cx3 > 0 ? cur3 - 1 : -1, cx3 < w - 1 ? cur3 + 1 : -1,
               cur3 >= w ? cur3 - w : -1, cur3 < n - w ? cur3 + w : -1];
    for (var nbj = 0; nbj < 4; nbj++) {
      var np3 = nb3[nbj];
      if (np3 >= 0 && rootAt[np3] === rootAt[cur3] && distIn[np3] > nd3) {
        distIn[np3] = nd3; queue[qt++] = np3;
      }
    }
  }
  queue = null;
  // Jarak bertanda relatif ke satu wilayah, disampel bilinear saat
  // membangun layer: positif di dalam wilayah itu, negatif di luarnya.
  function signedAt(root, p) {
    if (rootAt[p] === root) return Math.min(distIn[p], 6) + 0.5;
    if (nearRoot[p] === root) return -(Math.min(distOut[p], 26) - 0.5);
    return -26;
  }
  function sampleSigned(root, fx2, fy2) {
    var x0 = Math.max(0, Math.min(w - 1, Math.floor(fx2)));
    var y0 = Math.max(0, Math.min(h - 1, Math.floor(fy2)));
    var x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
    var tx = Math.max(0, Math.min(1, fx2 - x0));
    var ty = Math.max(0, Math.min(1, fy2 - y0));
    var top = signedAt(root, y0 * w + x0) * (1 - tx) +
              signedAt(root, y0 * w + x1) * tx;
    var bot = signedAt(root, y1 * w + x0) * (1 - tx) +
              signedAt(root, y1 * w + x1) * tx;
    return top * (1 - ty) + bot * ty;
  }

  // Bangun PNG layer terpotong seukuran isi, di resolusi sumber.
  var srcW = src.width, srcH = src.height;
  var srcData = src.getContext('2d', { willReadFrequently: true })
    .getImageData(0, 0, srcW, srcH).data;
  // Piksel Latar terdekat untuk tiap piksel: tambalan Latar di bawah
  // subjek memakai warna jalanan setempat, bukan rata-rata seluruh
  // latar. Rata-rata latar foto jalanan adalah abu, dan tambalan abu
  // itu tampil sebagai garis abu-abu mengelilingi karakter.
  var bgRoots = new Set();
  list.forEach(function (fin) {
    if (semantic ? fin.semantic === 0
        : hasBackground && fin === background) bgRoots.add(fin.root);
  });
  var nearBgSrc = new Int32Array(n).fill(-1);
  var distBg = new Float32Array(n).fill(1e9);
  if (bgRoots.size) {
    var bq = new Int32Array(n), bqh = 0, bqt = 0;
    for (var bgi = 0; bgi < n; bgi++) {
      if (bgRoots.has(rootAt[bgi])) {
        nearBgSrc[bgi] = bgi; distBg[bgi] = 0; bq[bqt++] = bgi;
      }
    }
    while (bqh < bqt) {
      var bcur = bq[bqh++], bcx = bcur % w, bnd = distBg[bcur] + 1;
      if (bnd > 26) continue;
      var bnb = [bcx > 0 ? bcur - 1 : -1, bcx < w - 1 ? bcur + 1 : -1,
                 bcur >= w ? bcur - w : -1, bcur < n - w ? bcur + w : -1];
      for (var bnbi = 0; bnbi < 4; bnbi++) {
        var bnp = bnb[bnbi];
        if (bnp >= 0 && distBg[bnp] > bnd) {
          distBg[bnp] = bnd; nearBgSrc[bnp] = nearBgSrc[bcur];
          bq[bqt++] = bnp;
        }
      }
    }
  }
  // Warna sumber resolusi penuh dari piksel analisis terdekat.
  function srcColorAt(analysisP) {
    var axx = analysisP % w, ayy = Math.floor(analysisP / w);
    var sx2 = Math.max(0, Math.min(srcW - 1,
      Math.round((axx + 0.5) * srcW / w - 0.5)));
    var sy2 = Math.max(0, Math.min(srcH - 1,
      Math.round((ayy + 0.5) * srcH / h - 0.5)));
    return (sy2 * srcW + sx2) * 4;
  }
  var nameCounts = {};
  var result = [];
  for (var li = 0; li < list.length; li++) {
    var fin2 = list[li];
    var isBg = semantic ? fin2.semantic === 0
      : hasBackground && fin2 === background;
    var name;
    if (isBg && !semantic) {
      name = 'Latar';
    } else {
      var domIdx = -1, domCount = -1;
      Object.keys(fin2.pal).forEach(function (idx) {
        if (fin2.pal[idx] > domCount) { domCount = fin2.pal[idx]; domIdx = idx; }
      });
      var dom = domIdx >= 0 ? palette[domIdx]
        : [fin2.r / fin2.count, fin2.g / fin2.count, fin2.b / fin2.count];
      var color = colorName(Math.round(dom[0]), Math.round(dom[1]), Math.round(dom[2]));
      if (semantic) {
        // Nama bagian, bukan warna: "Kulit", "Kulit 2", bukan "Kulit Merah".
        var groupNames = { 0: 'Latar', 1: 'Rambut', 2: 'Kulit', 3: 'Muka',
          4: 'Baju', 5: 'Aksesori', 6: 'Karakter lainnya' };
        var group = groupNames[fin2.semantic] || 'Karakter lainnya';
        nameCounts[group] = (nameCounts[group] || 0) + 1;
        name = semanticCounts[fin2.semantic] > 1 && nameCounts[group] > 1
          ? group + ' ' + nameCounts[group] : group;
      } else {
        // Tanpa model bagian, nama jujur wilayah, bukan tebakan bagian.
        nameCounts.Wilayah = (nameCounts.Wilayah || 0) + 1;
        name = 'Wilayah ' + nameCounts.Wilayah;
      }
    }
    // Tambalan di bawah tetangga: Latar lebih jauh, layer lain secukupnya.
    var fillRadius = isBg ? 24 : 3;
    var padX = Math.ceil(fillRadius * srcW / w) + 2;
    var padY = Math.ceil(fillRadius * srcH / h) + 2;
    var bx = Math.max(0, Math.floor(fin2.minX * srcW / w) - padX);
    var by = Math.max(0, Math.floor(fin2.minY * srcH / h) - padY);
    var bx2 = Math.min(srcW, Math.ceil((fin2.maxX + 1) * srcW / w) + padX);
    var by2 = Math.min(srcH, Math.ceil((fin2.maxY + 1) * srcH / h) + padY);
    var bw = Math.max(1, bx2 - bx), bh = Math.max(1, by2 - by);
    var meanR = fin2.r / fin2.count;
    var meanG = fin2.g / fin2.count;
    var meanB = fin2.b / fin2.count;
    var layerCanvas = document.createElement('canvas');
    layerCanvas.width = bw; layerCanvas.height = bh;
    var lctx = layerCanvas.getContext('2d');
    var out = lctx.createImageData(bw, bh);
    for (var ly = by; ly < by2; ly++) {
      var fy3 = (ly + 0.5) * h / srcH - 0.5;
      var ay = Math.max(0, Math.min(h - 1, Math.round(fy3)));
      for (var lx = bx; lx < bx2; lx++) {
        var fx3 = (lx + 0.5) * w / srcW - 0.5;
        var ax = Math.max(0, Math.min(w - 1, Math.round(fx3)));
        var ap = ay * w + ax;
        var own = rootAt[ap] === fin2.root;
        var so = (ly * srcW + lx) * 4;
        var oo = ((ly - by) * bw + (lx - bx)) * 4;
        if (own) {
          // Feather tipis saja, warna tepi tetap warna asli subjek.
          // Menarik tepi ke warna rata-rata layer membuat cincin abu
          // pada karakter gelas, yang rata-ratanya campuran jalanan.
          var cov = 0.5 + sampleSigned(fin2.root, fx3, fy3) / 1.8;
          cov = Math.max(0.97, Math.min(1, cov));
          out.data[oo] = srcData[so];
          out.data[oo + 1] = srcData[so + 1];
          out.data[oo + 2] = srcData[so + 2];
          out.data[oo + 3] = srcData[so + 3] * cov;
        } else if (isBg && rootAt[ap] >= 0 && rootAt[ap] !== fin2.root &&
                   rootNeighbors.has(fin2.root) &&
                   rootNeighbors.get(fin2.root).has(rootAt[ap]) &&
                   distBg[ap] <= fillRadius && nearBgSrc[ap] >= 0) {
          // Tambalan Latar di bawah layer tetangga: warna piksel latar
          // terdekat setempat, memudar menjauhi batas, supaya layer
          // tetangga digeser tidak meninggalkan lubang transparan dan
          // tidak ada cincin abu rata-rata latar di sekeliling subjek.
          var underFade = Math.min(0.85, (fillRadius - distBg[ap]) / 5 + 0.2);
          if (underFade <= 0) continue;
          var bgO = srcColorAt(nearBgSrc[ap]);
          out.data[oo] = srcData[bgO];
          out.data[oo + 1] = srcData[bgO + 1];
          out.data[oo + 2] = srcData[bgO + 2];
          out.data[oo + 3] = 255 * underFade;
        } else if (nearRoot[ap] === fin2.root && distOut[ap] <= fillRadius) {
          // Di bawah layer tetangga atau tepi transparan: isi warna
          // asli piksel sendiri terdekat di resolusi sumber, bukan
          // warna analisis yang sudah tercampur tetangga jadi abu.
          var inTransparency = rootAt[ap] < 0;
          if (inTransparency && distOut[ap] > 1.6) continue;
          var ownO = srcColorAt(nearSrc[ap]);
          var fade = inTransparency
            ? Math.max(0, 0.35 - (distOut[ap] - 0.5) / 1.8)
            : Math.min(1, (fillRadius - distOut[ap]) / 5 + 0.15);
          if (fade <= 0) continue;
          out.data[oo] = srcData[ownO];
          out.data[oo + 1] = srcData[ownO + 1];
          out.data[oo + 2] = srcData[ownO + 2];
          out.data[oo + 3] = srcData[ownO + 3] * fade;
        }
      }
    }
    lctx.putImageData(out, 0, 0);
    result.push({
      name: name, canvas: layerCanvas, count: fin2.count,
      bbox: [bx, by, bw, bh], isBackground: isBg, visible: true,
      group: semantic ? fin2.semantic : null
    });
    if ((li & 7) === 7) {
      report(62 + Math.round(34 * li / list.length), 'Menyiapkan layer.');
      await nextFrame();
    }
  }
  // Layer kosong/hampir kosong dibuang, tidak masuk daftar unduhan.
  result = result.filter(function (layer) {
    if (layer.count < Math.max(12, 0.0002 * n)) return false;
    var c = layer.canvas;
    var d = c.getContext('2d', { willReadFrequently: true })
      .getImageData(0, 0, c.width, c.height).data;
    var solid = 0;
    for (var i = 3; i < d.length; i += 16) if (d[i] > 24) solid++;
    return solid >= 4;
  });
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

// Masking manual: pilih layer, usap pratinjau untuk menambah area dari
// gambar asal atau menghapus area layer, dengan Undo per usapan.
var editLayer = null;
var brushMode = 'add';
var brushUndo = [];
var painting = false;
var lastPaint = null;

function setEditLayer(layer) {
  editLayer = layer;
  brushUndo = [];
  var panel = document.getElementById('edit-panel');
  panel.hidden = !layer;
  previewBox.classList.toggle('editing', !!layer);
  document.getElementById('brush-undo').disabled = true;
  if (layer) {
    document.getElementById('edit-name').textContent = layer.name;
    say('Edit mask ' + layer.name + '. Usap pratinjau untuk mengubah area.');
    previewBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  updatePreview();
}

function snapshotLayer(layer) {
  var copy = document.createElement('canvas');
  copy.width = layer.canvas.width;
  copy.height = layer.canvas.height;
  copy.getContext('2d').drawImage(layer.canvas, 0, 0);
  brushUndo.push({ canvas: copy, bbox: layer.bbox.slice() });
  if (brushUndo.length > 20) brushUndo.shift();
  document.getElementById('brush-undo').disabled = false;
}

function expandLayerTo(layer, x, y, radius) {
  var minX = Math.min(layer.bbox[0], Math.floor(x - radius));
  var minY = Math.min(layer.bbox[1], Math.floor(y - radius));
  var maxX = Math.max(layer.bbox[0] + layer.bbox[2], Math.ceil(x + radius));
  var maxY = Math.max(layer.bbox[1] + layer.bbox[3], Math.ceil(y + radius));
  minX = Math.max(0, minX); minY = Math.max(0, minY);
  maxX = Math.min(sourceCanvas.width, maxX);
  maxY = Math.min(sourceCanvas.height, maxY);
  if (minX === layer.bbox[0] && minY === layer.bbox[1] &&
      maxX === layer.bbox[0] + layer.bbox[2] &&
      maxY === layer.bbox[1] + layer.bbox[3]) return;
  var grown = document.createElement('canvas');
  grown.width = Math.max(1, maxX - minX);
  grown.height = Math.max(1, maxY - minY);
  grown.getContext('2d').drawImage(layer.canvas,
    layer.bbox[0] - minX, layer.bbox[1] - minY);
  layer.canvas = grown;
  layer.bbox = [minX, minY, grown.width, grown.height];
}

function paintAt(x, y) {
  var layer = editLayer;
  if (!layer || !sourceCanvas) return;
  var radius = Number(document.getElementById('brush-size').value) / 2 *
    sourceCanvas.width / Math.max(1, previewCanvas.clientWidth);
  expandLayerTo(layer, x, y, radius);
  var ctx = layer.canvas.getContext('2d');
  var lx = x - layer.bbox[0], ly = y - layer.bbox[1];
  ctx.save();
  ctx.beginPath();
  ctx.arc(lx, ly, radius, 0, Math.PI * 2);
  ctx.clip();
  if (brushMode === 'add') {
    ctx.drawImage(sourceCanvas, -layer.bbox[0], -layer.bbox[1]);
  } else {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = '#000';
    ctx.fillRect(lx - radius, ly - radius, radius * 2, radius * 2);
  }
  ctx.restore();
}

function paintLine(from, to) {
  var dist = Math.hypot(to[0] - from[0], to[1] - from[1]);
  var radius = sourceCanvas ? Number(document.getElementById('brush-size').value) / 2 *
    sourceCanvas.width / Math.max(1, previewCanvas.clientWidth) : 6;
  var steps = Math.max(1, Math.ceil(dist / Math.max(1, radius)));
  for (var i = 0; i <= steps; i++) {
    paintAt(from[0] + (to[0] - from[0]) * i / steps,
            from[1] + (to[1] - from[1]) * i / steps);
  }
}

function previewPoint(event) {
  var rect = previewCanvas.getBoundingClientRect();
  return [
    (event.clientX - rect.left) * sourceCanvas.width / rect.width,
    (event.clientY - rect.top) * sourceCanvas.height / rect.height
  ];
}

previewCanvas.addEventListener('pointerdown', function (event) {
  if (!editLayer) return;
  event.preventDefault();
  previewCanvas.setPointerCapture(event.pointerId);
  snapshotLayer(editLayer);
  painting = true;
  lastPaint = previewPoint(event);
  paintAt(lastPaint[0], lastPaint[1]);
  updatePreview();
});
previewCanvas.addEventListener('pointermove', function (event) {
  if (!painting || !editLayer) return;
  var point = previewPoint(event);
  paintLine(lastPaint, point);
  lastPaint = point;
  updatePreview();
});
['pointerup', 'pointercancel'].forEach(function (name) {
  previewCanvas.addEventListener(name, function () {
    if (!painting) return;
    painting = false;
    renderLayers();
    say('Mask ' + editLayer.name + ' diperbarui.');
  });
});
document.querySelectorAll('input[name="brush-mode"]').forEach(function (radio) {
  radio.addEventListener('change', function () { brushMode = radio.value; });
});
document.getElementById('brush-size').addEventListener('input', function () {
  document.getElementById('brush-out').textContent = this.value + ' px';
});
document.getElementById('brush-undo').addEventListener('click', function () {
  var snap = brushUndo.pop();
  if (!snap || !editLayer) return;
  editLayer.canvas = snap.canvas;
  editLayer.bbox = snap.bbox;
  this.disabled = brushUndo.length === 0;
  renderLayers();
  updatePreview();
  say('Usapan dibatalkan.');
});
document.getElementById('brush-done').addEventListener('click', function () {
  var name = editLayer ? editLayer.name : '';
  setEditLayer(null);
  say('Mask ' + name + ' selesai.');
});

// Pratinjau gabungan layer yang terlihat, pola panel layer editor.
// Saat masking, alasnya gambar asli yang diredupkan dan layer terpilih
// digambar penuh di atasnya. Meredupkan layer lain di atas pola checker
// membuat feather tepi subjek menampakkan abu checker sebagai garis
// abu-abu mengelilingi karakter.
function updatePreview() {
  if (!sourceCanvas || !layers.length) return;
  previewCanvas.width = sourceCanvas.width;
  previewCanvas.height = sourceCanvas.height;
  var ctx = previewCanvas.getContext('2d');
  if (editLayer) {
    ctx.drawImage(sourceCanvas, 0, 0);
    ctx.fillStyle = 'rgba(38,34,46,0.45)';
    ctx.fillRect(0, 0, previewCanvas.width, previewCanvas.height);
    ctx.drawImage(editLayer.canvas, editLayer.bbox[0], editLayer.bbox[1]);
  } else {
    layers.forEach(function (l) {
      if (!l.visible) return;
      ctx.drawImage(l.canvas, l.bbox[0], l.bbox[1]);
    });
  }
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
    var scale = Math.min(160 / layer.bbox[2], 110 / layer.bbox[3], 1);
    tc.width = Math.max(1, Math.round(layer.bbox[2] * scale));
    tc.height = Math.max(1, Math.round(layer.bbox[3] * scale));
    tc.getContext('2d').drawImage(layer.canvas, 0, 0, tc.width, tc.height);
    thumb.appendChild(tc);
    if (!layer.visible) row.className = 'layer off';
    var eye = document.createElement('label');
    eye.className = 'eye';
    var eyeBox = document.createElement('input');
    eyeBox.type = 'checkbox';
    eyeBox.checked = layer.visible;
    eyeBox.setAttribute('aria-label', 'Show layer');
    eye.appendChild(eyeBox);
    eye.appendChild(document.createTextNode('Show'));
    eyeBox.addEventListener('change', function () {
      layer.visible = eyeBox.checked;
      row.className = layer.visible ? 'layer' : 'layer off';
      characterBtn.disabled = !layers.some(function (l) {
        return !l.isBackground && l.visible;
      });
      updatePreview();
    });
    thumb.appendChild(eye);
    var info = document.createElement('div');
    info.className = 'info';
    var nameEl = document.createElement('input');
    nameEl.className = 'name';
    nameEl.value = layer.name;
    nameEl.setAttribute('aria-label', 'Nama layer');
    nameEl.title = 'Ketuk untuk mengganti nama layer';
    nameEl.addEventListener('change', function () {
      var clean = nameEl.value.replace(/[\\/:*?"<>|]/g, '-').trim();
      layer.name = clean || layer.name;
      nameEl.value = layer.name;
      say('Nama layer jadi ' + layer.name + '.');
    });
    var meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = layer.bbox[2] + '×' + layer.bbox[3] + ' PNG';
    var detail = document.createElement('details');
    var summary = document.createElement('summary');
    summary.textContent = 'Position';
    var pos = document.createElement('div');
    pos.textContent = 'x ' + layer.bbox[0] + ', y ' + layer.bbox[1] + ' px';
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
      exportCanvas(layer).toBlob(function (blob) {
        if (blob) saveBlob(blob, layer.name.replace(/\s+/g, '-') + '.png');
      }, 'image/png');
    });
    var editBtn = document.createElement('button');
    editBtn.className = 'ghost';
    editBtn.type = 'button';
    editBtn.textContent = 'Edit Mask';
    editBtn.style.marginTop = '8px';
    editBtn.addEventListener('click', function () { setEditLayer(layer); });
    row.appendChild(thumb);
    row.appendChild(info);
    row.appendChild(btn);
    row.appendChild(editBtn);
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
  var semanticNote = '';
  try {
    var semantic = null;
    try {
      semantic = await getSemanticMap(function (pct, text) {
        if (token !== runToken) return;
        progressBar.style.width = pct + '%';
        say(text + ' ' + pct + '%');
      });
    } catch (modelErr) {
      semanticNote = ' Model pintar gagal dimuat, hasil memakai wilayah warna.';
    }
    if (token !== runToken) return;
    var result = await splitLayers(
      Number(colorsInput.value), Number(detailInput.value),
      function (pct, text) {
        if (token !== runToken) return;
        var mapped = 30 + Math.round(pct * 0.7);
        progressBar.style.width = mapped + '%';
        say(text + ' ' + mapped + '%');
      }, semantic);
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
      say(layers.length + ' layer siap diunduh. ' + seconds + ' detik.' + semanticNote);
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
  document.getElementById('char-preview').hidden = true;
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
    setEditLayer(null);
    renderLayers();
    previewImg.src = url;
    previewImg.hidden = false;
    previewCanvas.hidden = true;
    previewBox.style.display = 'block';
    clearBtn.hidden = false;
    splitBtn.disabled = false;
    say('Gambar siap. Tekan Split Layers.');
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


// Kanvas export satu layer: potongan isi, atau full-canvas seukuran gambar
// asal dengan layer di posisi aslinya bila pilihan Full canvas aktif.
function exportCanvas(layer) {
  var full = document.getElementById('full-canvas');
  if (!full || !full.checked || !sourceCanvas) return layer.canvas;
  var c = document.createElement('canvas');
  c.width = sourceCanvas.width;
  c.height = sourceCanvas.height;
  c.getContext('2d').drawImage(layer.canvas, layer.bbox[0], layer.bbox[1]);
  return c;
}

function layersJson() {
  var full = document.getElementById('full-canvas');
  return JSON.stringify({
    canvas: { width: sourceCanvas.width, height: sourceCanvas.height },
    fullCanvas: !!(full && full.checked),
    layers: layers.map(function (layer) {
      return {
        name: layer.name,
        file: layer.name.replace(/\s+/g, '-') + '.png',
        x: layer.bbox[0], y: layer.bbox[1],
        width: layer.bbox[2], height: layer.bbox[3],
        visible: layer.visible, background: layer.isBackground
      };
    })
  }, null, 2);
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
      exportCanvas(layer).toBlob(function (blob) {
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
    files.push({ name: 'layers.json',
      bytes: new TextEncoder().encode(layersJson()) });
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

// Karakter dipratinjau dulu, tidak langsung diunduh.
var charPreview = document.getElementById('char-preview');
var charCanvasEl = document.getElementById('char-canvas');
characterBtn.addEventListener('click', function () {
  characterCanvas = buildCharacter();
  if (!characterCanvas) {
    say('Tidak ada layer karakter terlihat.', true);
    return;
  }
  charCanvasEl.width = characterCanvas.width;
  charCanvasEl.height = characterCanvas.height;
  charCanvasEl.getContext('2d').drawImage(characterCanvas, 0, 0);
  document.getElementById('char-info').textContent =
    characterCanvas.width + '×' + characterCanvas.height +
    ' PNG transparan, tanpa latar.';
  charPreview.hidden = false;
  say('Pratinjau karakter. Periksa dulu, lalu unduh.');
});
document.getElementById('char-download').addEventListener('click', function () {
  if (!characterCanvas) return;
  characterCanvas.toBlob(function (blob) {
    if (blob) {
      saveBlob(blob, baseName + '-karakter.png');
      say('Karakter PNG diunduh.');
      showToast('Karakter PNG diunduh.');
    }
  }, 'image/png');
});
document.getElementById('char-close').addEventListener('click', function () {
  charPreview.hidden = true;
});
charPreview.addEventListener('click', function (event) {
  if (event.target === charPreview) charPreview.hidden = true;
});

fileInput.addEventListener('change', function () {
  loadFile(fileInput.files[0]);
  fileInput.value = '';
});
clearBtn.addEventListener('click', function () {
  runToken++;
  loadToken++;
  clearTimeout(debounceTimer);
  sourceCanvas = null;
  baseName = 'gambar';
  layers = [];
  characterCanvas = null;
  hasSplit = false;
  setEditLayer(null);
  previewImg.removeAttribute('src');
  previewBox.style.display = 'none';
  clearBtn.hidden = true;
  splitBtn.disabled = true;
  progressBox.style.display = 'none';
  renderLayers();
  document.getElementById('char-preview').hidden = true;
  say('Belum ada gambar.');
});
splitBtn.addEventListener('click', runSplit);

document.querySelectorAll('#presets input[type="radio"]').forEach(function (btn) {
  btn.addEventListener('change', function () {
    clearTimeout(debounceTimer);
    colorsInput.value = btn.dataset.colors;
    detailInput.value = btn.dataset.detail;
    document.getElementById('colors-out').textContent = colorsInput.value;
    document.getElementById('detail-out').textContent = detailInput.value + ' px';
    if (sourceCanvas && hasSplit) runSplit();
  });
});

function onSlider() {
  document.querySelectorAll('#presets input[type="radio"]').forEach(function (b) {
    b.checked = b.dataset.colors === colorsInput.value &&
      b.dataset.detail === detailInput.value;
  });
  document.getElementById('colors-out').textContent = colorsInput.value;
  document.getElementById('detail-out').textContent = detailInput.value + ' px';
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


// refineMatte(data, width, height)
// Post-process matte MODNet in-place pada RGBA Uint8ClampedArray (ImageData.data).
// 1) Levels+gamma alpha: buang halo semi-transparan latar.
// 2) Erosi alpha 1px (min-filter 3x3) hanya pada piksel semi-transparan,
//    supaya interior solid dan helai rambut solid 1-2px tidak bolong/hilang.
// 3) Dekontaminasi warna tepi: unmix C = a*F + (1-a)*B terhadap warna
//    latar dominan di tepi subjek (median piksel alpha rendah yang
//    bersebelahan dengan subjek), F = (C - (1-a)*B) / a.
// Asumsi: RGB output model adalah warna asli gambar (bukan premultiplied /
// di-nol-kan), seperti output pipeline background-removal transformers.js.
// O(width*height), 3 pass, tanpa library.
function refineMatte(data, width, height) {
  var n = width * height;
  if (!data || data.length < n * 4 || width < 3 || height < 3) return data;

  var LO = 18, HI = 235, GAMMA = 1.35, SOLID = 242;

  // --- Pass 1: estimasi warna latar dominan tepi (median per kanal) ---
  var hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  var bgCount = 0;
  var x, y, i, p;
  for (y = 0; y < height; y++) {
    for (x = 0; x < width; x++) {
      p = y * width + x;
      i = p * 4;
      if (data[i + 3] > 10) continue;
      // Hanya latar yang menempel tepi subjek (tetangga 4-arah alpha > 40).
      var nearSubject =
        (x > 0 && data[i - 4 + 3] > 40) ||
        (x < width - 1 && data[i + 4 + 3] > 40) ||
        (y > 0 && data[i - width * 4 + 3] > 40) ||
        (y < height - 1 && data[i + width * 4 + 3] > 40);
      if (!nearSubject) continue;
      hist[0][data[i]]++; hist[1][data[i + 1]]++; hist[2][data[i + 2]]++;
      bgCount++;
    }
  }
  if (bgCount < 32) { // Subjek memenuhi frame: pakai semua piksel alpha rendah.
    hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
    bgCount = 0;
    for (p = 0; p < n; p++) {
      i = p * 4;
      if (data[i + 3] > 10) continue;
      hist[0][data[i]]++; hist[1][data[i + 1]]++; hist[2][data[i + 2]]++;
      bgCount++;
    }
  }
  var bg = null;
  if (bgCount >= 16) {
    bg = [0, 0, 0];
    for (var c = 0; c < 3; c++) {
      var half = bgCount >> 1, acc = 0;
      for (var v = 0; v < 256; v++) {
        acc += hist[c][v];
        if (acc > half) { bg[c] = v; break; }
      }
    }
  }

  // --- Pass 2: levels + gamma alpha ---
  var origA = new Uint8Array(n);
  var alpha = new Uint8Array(n);
  var range = HI - LO;
  for (p = 0; p < n; p++) {
    var a = data[p * 4 + 3];
    origA[p] = a;
    if (a <= LO) alpha[p] = 0;
    else if (a >= HI) alpha[p] = 255;
    else alpha[p] = Math.round(Math.pow((a - LO) / range, GAMMA) * 255);
  }

  // --- Pass 3: erosi 1px + dekontaminasi warna tepi ---
  for (y = 0; y < height; y++) {
    for (x = 0; x < width; x++) {
      p = y * width + x;
      i = p * 4;
      var a2 = alpha[p];
      if (a2 > 0 && a2 < SOLID) {
        var m = a2;
        for (var dy = -1; dy <= 1; dy++) {
          var yy = y + dy;
          if (yy < 0 || yy >= height) continue;
          var row = yy * width;
          for (var dx = -1; dx <= 1; dx++) {
            var xx = x + dx;
            if (xx < 0 || xx >= width) continue;
            var na = alpha[row + xx];
            if (na < m) m = na;
          }
        }
        a2 = m;
      }
      data[i + 3] = a2;
      if (a2 === 0) { // Cegah fringe RGB saat PNG di-scale/dikomposit.
        data[i] = 0; data[i + 1] = 0; data[i + 2] = 0;
      } else if (bg && a2 < 250 && origA[p] > 10) {
        var af = origA[p] / 255;
        // Redam koreksi pada alpha sangat kecil (pembagian /a mengamplifikasi noise).
        var k = (af - 0.04) / 0.2;
        if (k > 1) k = 1; else if (k < 0) k = 0;
        if (k > 0) {
          for (c = 0; c < 3; c++) {
            var unmixed = (data[i + c] - (1 - af) * bg[c]) / af;
            data[i + c] = data[i + c] + k * (unmixed - data[i + c]);
          }
        }
      }
    }
  }
  return data;
}

// Hapus background pintar: model matting ringan jalan di browser.
// Model diunduh sekali lalu cache browser, gambar tidak ke server.
var removeBgBtn = document.getElementById('remove-bg');
var removeBgPipe = null;
var personSegmenter = null;
var semanticCache = { source: null, promise: null, map: null };
function syncRemoveBg() {
  removeBgBtn.disabled = !sourceCanvas;
}
new MutationObserver(syncRemoveBg).observe(splitBtn,
  { attributes: true, attributeFilter: ['disabled'] });

async function loadRemoveBgPipe(report) {
  if (removeBgPipe) return removeBgPipe;
  var lib = await import(
    'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js');
  removeBgPipe = await lib.pipeline('background-removal', 'Xenova/modnet', {
    dtype: 'fp32',
    progress_callback: function (info) {
      if (info && info.status === 'progress' && info.total && report) {
        var pct = Math.round(info.loaded / info.total * 100);
        report(Math.max(2, Math.round(pct * 0.16)),
          'Mengunduh model subjek ' + pct + '%.');
      }
    }
  });
  return removeBgPipe;
}

// Kanvas subjek transparan hasil remove background, dipakai tombol
// Remove Background dan sebagai batas subjek/latar Split Layers.
async function getMatteCanvas(report) {
  var src = sourceCanvas;
  if (!src) throw new Error('no-source');
  var data = src.getContext('2d', { willReadFrequently: true })
    .getImageData(0, 0, src.width, src.height).data;
  var transparent = 0;
  for (var i = 3; i < data.length; i += 4) {
    if (data[i] < 250) transparent++;
  }
  // Gambar yang sudah transparan tidak perlu remove background lagi.
  if (transparent > src.width * src.height * 0.02) {
    var copy = document.createElement('canvas');
    copy.width = src.width; copy.height = src.height;
    copy.getContext('2d').drawImage(src, 0, 0);
    return copy;
  }
  if (report) report(4, 'Menyiapkan model subjek.');
  var pipe = await loadRemoveBgPipe(report);
  if (report) report(18, 'Memisahkan subjek dari latar.');
  var output = await pipe(src.toDataURL('image/png'));
  var raw = Array.isArray(output) ? output[0] : output;
  var out = document.createElement('canvas');
  out.width = raw.width;
  out.height = raw.height;
  var imageData = new ImageData(
    new Uint8ClampedArray(raw.data), raw.width, raw.height);
  refineMatte(imageData.data, raw.width, raw.height);
  out.getContext('2d').putImageData(imageData, 0, 0);
  return out;
}

// Model bagian orang Apache-2.0: 0 latar, 1 rambut, 2 kulit badan,
// 3 muka, 4 baju, 5 aksesori. Jalan di browser, model sekitar 16 MB.
async function loadPersonSegmenter(report) {
  if (personSegmenter) return personSegmenter;
  if (report) report(20, 'Menyiapkan model bagian orang.');
  var lib = await import(
    'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/+esm');
  var vision = await lib.FilesetResolver.forVisionTasks(
    'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm');
  var options = {
    baseOptions: {
      modelAssetPath: 'https://huggingface.co/litert-community/MediaPipe-ImageSegmenter-Selfie-Multiclass/resolve/main/selfie_multiclass_256x256.tflite',
      delegate: 'GPU'
    },
    runningMode: 'IMAGE',
    outputCategoryMask: false,
    outputConfidenceMasks: true
  };
  try {
    personSegmenter = await lib.ImageSegmenter.createFromOptions(vision, options);
  } catch (gpuErr) {
    options = {
      baseOptions: {
        modelAssetPath: options.baseOptions.modelAssetPath,
        delegate: 'CPU'
      },
      runningMode: 'IMAGE',
      outputCategoryMask: false,
      outputConfidenceMasks: true
    };
    personSegmenter = await lib.ImageSegmenter.createFromOptions(vision, options);
  }
  return personSegmenter;
}

async function getPersonLabels(report, matte) {
  var segmenter = await loadPersonSegmenter(report);
  if (report) report(26, 'Mengenali rambut, muka, kulit, dan baju.');
  var w = sourceCanvas.width, h = sourceCanvas.height;
  // Kotak subjek dari matte, untuk crop persegi di sepanjang badan.
  // Foto full-body yang tinggi tidak dipaksa masuk model selfie sekaligus.
  var mdata = matte.getContext('2d', { willReadFrequently: true })
    .getImageData(0, 0, matte.width, matte.height).data;
  var minX = matte.width, minY = matte.height, maxX = -1, maxY = -1;
  for (var my = 0; my < matte.height; my++) {
    for (var mx = 0; mx < matte.width; mx++) {
      if (mdata[(my * matte.width + mx) * 4 + 3] >= 128) {
        if (mx < minX) minX = mx;
        if (mx > maxX) maxX = mx;
        if (my < minY) minY = my;
        if (my > maxY) maxY = my;
      }
    }
  }
  if (maxX < 0) throw new Error('subject-not-found');
  minX = Math.floor(minX * w / matte.width);
  maxX = Math.ceil((maxX + 1) * w / matte.width);
  minY = Math.floor(minY * h / matte.height);
  maxY = Math.ceil((maxY + 1) * h / matte.height);
  var bw = Math.max(1, maxX - minX), bh = Math.max(1, maxY - minY);
  var side = Math.round(Math.max(bw, bh / 2.2));
  side = Math.max(64, Math.min(Math.max(w, h), side));
  var tiles = [];
  if (bh >= bw) {
    var stepY = Math.max(1, Math.round(side * 0.62));
    for (var ty = minY; ; ty += stepY) {
      var cy = Math.min(ty, Math.max(0, maxY - side));
      tiles.push({ x: Math.round((minX + maxX - side) / 2), y: cy });
      if (cy + side >= maxY || tiles.length >= 5) break;
    }
  } else {
    var stepX = Math.max(1, Math.round(side * 0.62));
    for (var tx = minX; ; tx += stepX) {
      var cx = Math.min(tx, Math.max(0, maxX - side));
      tiles.push({ x: cx, y: Math.round((minY + maxY - side) / 2) });
      if (cx + side >= maxX || tiles.length >= 5) break;
    }
  }
  var labels = new Uint8Array(w * h);
  var best = new Float32Array(w * h);
  for (var t = 0; t < tiles.length; t++) {
    var tile = tiles[t];
    var input = document.createElement('canvas');
    input.width = side;
    input.height = side;
    var ictx = input.getContext('2d');
    ictx.fillStyle = '#fff';
    ictx.fillRect(0, 0, side, side);
    // Komposit ke putih supaya piksel transparan tidak dibaca hitam.
    ictx.drawImage(sourceCanvas, -tile.x, -tile.y);
    var masks = await new Promise(function (resolve, reject) {
      var done = false;
      var timer = setTimeout(function () {
        if (!done) { done = true; reject(new Error('segment-timeout')); }
      }, 60000);
      try {
        segmenter.segment(input, function (result) {
          if (done) return;
          done = true;
          clearTimeout(timer);
          try {
            var out = (result.confidenceMasks || []).map(function (mask) {
              var item = {
                width: mask.width, height: mask.height,
                values: new Float32Array(mask.getAsFloat32Array())
              };
              if (mask.close) mask.close();
              return item;
            });
            if (!out.length) throw new Error('segment-empty');
            resolve(out);
          } catch (err) { reject(err); }
        });
      } catch (err) {
        clearTimeout(timer);
        reject(err);
      }
    });
    for (var label = 0; label < masks.length; label++) {
      var mask = masks[label];
      for (var y = 0; y < side; y++) {
        var sy = tile.y + y;
        if (sy < 0 || sy >= h) continue;
        var maskY = Math.min(mask.height - 1,
          Math.floor((y + 0.5) * mask.height / side));
        for (var x = 0; x < side; x++) {
          var sx = tile.x + x;
          if (sx < 0 || sx >= w) continue;
          var maskX = Math.min(mask.width - 1,
            Math.floor((x + 0.5) * mask.width / side));
          var score = mask.values[maskY * mask.width + maskX];
          var at = sy * w + sx;
          if (score > best[at]) {
            best[at] = score;
            labels[at] = label;
          }
        }
      }
    }
  }
  return { width: w, height: h, labels: labels };
}

// Peta akhir: batas subjek/latar dari remove background, label bagian
// orang hanya di dalam subjek. Piksel latar tidak bisa jadi baju/rambut,
// piksel subjek yang tidak dikenali jadi Karakter lainnya.
async function getSemanticMap(report) {
  var src = sourceCanvas;
  if (!src) return null;
  if (semanticCache.source === src && semanticCache.map) {
    return semanticCache.map;
  }
  if (semanticCache.source === src && semanticCache.promise) {
    return semanticCache.promise;
  }
  semanticCache = { source: src, promise: null, map: null };
  semanticCache.promise = (async function () {
    var matte = await getMatteCanvas(report);
    var person = await getPersonLabels(report, matte);
    var w = src.width, h = src.height, n = w * h;
    var matteData = matte.getContext('2d', { willReadFrequently: true })
      .getImageData(0, 0, matte.width, matte.height).data;
    var labels = new Uint8Array(n);
    var subject = 0, recognized = 0;
    for (var y = 0; y < h; y++) {
      var my = Math.min(matte.height - 1, Math.floor((y + 0.5) * matte.height / h));
      var py = Math.min(person.height - 1, Math.floor((y + 0.5) * person.height / h));
      for (var x = 0; x < w; x++) {
        var mx = Math.min(matte.width - 1, Math.floor((x + 0.5) * matte.width / w));
        var px = Math.min(person.width - 1, Math.floor((x + 0.5) * person.width / w));
        var alpha = matteData[(my * matte.width + mx) * 4 + 3];
        if (alpha < 128) continue;
        subject++;
        var part = person.labels[py * person.width + px];
        if (part >= 1 && part <= 5) recognized++;
        labels[y * w + x] = part >= 1 && part <= 5 ? part : 6;
      }
    }
    var subjectFraction = subject / n;
    if (subjectFraction < 0.005 || subjectFraction > 0.98) {
      throw new Error('subject-not-found');
    }
    var map = { width: w, height: h, labels: labels,
      subjectFraction: subjectFraction,
      recognizedFraction: subject ? recognized / subject : 0 };
    if (semanticCache.source === src) semanticCache.map = map;
    if (report) report(30, 'Subjek dan latar terpisah.');
    return map;
  })();
  try {
    return await semanticCache.promise;
  } catch (err) {
    if (semanticCache.source === src) semanticCache.promise = null;
    throw err;
  }
}

removeBgBtn.addEventListener('click', async function () {
  if (!sourceCanvas) return;
  var started = performance.now();
  removeBgBtn.disabled = true;
  progressBox.style.display = 'block';
  progressBar.style.width = '4%';
  say('Menyiapkan model hapus background, unduhan pertama sekitar 26 MB.');
  try {
    var out = await getMatteCanvas(function (pct, text) {
      progressBar.style.width = Math.max(4, pct * 4) + '%';
      say(text);
    });
    characterCanvas = out;
    var charCanvas = document.getElementById('char-canvas');
    charCanvas.width = out.width;
    charCanvas.height = out.height;
    charCanvas.getContext('2d').drawImage(out, 0, 0);
    document.getElementById('char-info').textContent =
      out.width + ' × ' + out.height + ' px, PNG transparan.';
    document.getElementById('char-preview').hidden = false;
    progressBar.style.width = '100%';
    var secs = ((performance.now() - started) / 1000).toFixed(1);
    say('Background terhapus dalam ' + secs + ' detik. Periksa tepi, lalu Download PNG.');
  } catch (err) {
    say('Hapus background gagal. Periksa koneksi untuk unduhan model, lalu coba lagi.', true);
  } finally {
    setTimeout(function () {
      progressBox.style.display = 'none';
      progressBar.style.width = '0';
    }, 600);
    syncRemoveBg();
  }
});
