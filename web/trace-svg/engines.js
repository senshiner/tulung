// Mesin trace alternatif murni JS: Polygon dan Mono.
// Smooth memakai WASM di app.js. Keduanya menerima ImageData
// dan mengembalikan teks SVG.
(function (root) {
  'use strict';

  function palette(data, maxColors) {
    var bins = {};
    for (var i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 16) continue;
      var key = ((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3);
      var b = bins[key] || (bins[key] = { n: 0, r: 0, g: 0, b: 0 });
      b.n++; b.r += data[i]; b.g += data[i + 1]; b.b += data[i + 2];
    }
    var pts = Object.values(bins).map(function (b) {
      return { c: [b.r / b.n, b.g / b.n, b.b / b.n], n: b.n };
    }).sort(function (a, b) { return b.n - a.n; });
    if (pts.length <= maxColors) return pts.map(function (p) { return p.c; });
    // K-means berbobot, inisialisasi dari bin terpopuler yang berjauhan.
    var centers = [pts[0].c.slice()];
    while (centers.length < maxColors) {
      var best = null, bestScore = -1;
      pts.forEach(function (p) {
        var d = Math.min.apply(null, centers.map(function (c) {
          return (p.c[0] - c[0]) ** 2 + (p.c[1] - c[1]) ** 2 + (p.c[2] - c[2]) ** 2;
        }));
        if (d * Math.sqrt(p.n) > bestScore) { bestScore = d * Math.sqrt(p.n); best = p; }
      });
      centers.push(best.c.slice());
    }
    for (var iter = 0; iter < 12; iter++) {
      var sums = centers.map(function () { return [0, 0, 0, 0]; });
      pts.forEach(function (p) {
        var bi = 0, bd = Infinity;
        centers.forEach(function (c, ci) {
          var d = (p.c[0] - c[0]) ** 2 + (p.c[1] - c[1]) ** 2 + (p.c[2] - c[2]) ** 2;
          if (d < bd) { bd = d; bi = ci; }
        });
        sums[bi][0] += p.c[0] * p.n; sums[bi][1] += p.c[1] * p.n;
        sums[bi][2] += p.c[2] * p.n; sums[bi][3] += p.n;
      });
      centers = sums.map(function (s, ci) {
        return s[3] ? [s[0] / s[3], s[1] / s[3], s[2] / s[3]] : centers[ci];
      });
    }
    return centers;
  }

  function hex(c) {
    return '#' + c.map(function (v) {
      return Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
    }).join('');
  }

  // Label wilayah terhubung per warna kuantisasi.
  function regions(img, colors, mono, threshold) {
    var w = img.width, h = img.height, data = img.data;
    var pal = mono ? [[23, 21, 31]] : palette(data, colors);
    var label = new Int32Array(w * h).fill(-1);
    var colorOf = new Int16Array(w * h).fill(-1);
    for (var i = 0; i < w * h; i++) {
      var a = data[i * 4 + 3];
      if (a < 16) continue;
      if (mono) {
        var lum = 0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2];
        if (lum > 255 - threshold * 2.55) continue;
        colorOf[i] = 0;
      } else {
        var bi = 0, bd = Infinity;
        for (var ci = 0; ci < pal.length; ci++) {
          var d = (data[i * 4] - pal[ci][0]) ** 2 + (data[i * 4 + 1] - pal[ci][1]) ** 2 +
                  (data[i * 4 + 2] - pal[ci][2]) ** 2;
          if (d < bd) { bd = d; bi = ci; }
        }
        colorOf[i] = bi;
      }
    }
    var regs = [];
    var stack = [];
    for (var s = 0; s < w * h; s++) {
      if (colorOf[s] < 0 || label[s] >= 0) continue;
      var id = regs.length, c = colorOf[s], pixels = [];
      stack.length = 0; stack.push(s); label[s] = id;
      while (stack.length) {
        var p = stack.pop(); pixels.push(p);
        var x = p % w, y = (p / w) | 0;
        var nb = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1,
                  y > 0 ? p - w : -1, y < h - 1 ? p + w : -1];
        for (var k = 0; k < 4; k++) {
          var q = nb[k];
          if (q >= 0 && label[q] < 0 && colorOf[q] === c) { label[q] = id; stack.push(q); }
        }
      }
      regs.push({ color: pal[c], pixels: pixels });
    }
    return { regs: regs, label: label, w: w, h: h };
  }

  // Kontur wilayah sebagai loop sisi piksel, lalu sederhanakan.
  function contours(reg, label, id, w, h) {
    var edges = new Map();
    function addEdge(x1, y1, x2, y2) {
      var key = x1 + ',' + y1;
      if (!edges.has(key)) edges.set(key, []);
      edges.get(key).push([x2, y2]);
    }
    reg.pixels.forEach(function (p) {
      var x = p % w, y = (p / w) | 0;
      if (y === 0 || label[p - w] !== id) addEdge(x, y, x + 1, y);
      if (x === w - 1 || label[p + 1] !== id) addEdge(x + 1, y, x + 1, y + 1);
      if (y === h - 1 || label[p + w] !== id) addEdge(x + 1, y + 1, x, y + 1);
      if (x === 0 || label[p - 1] !== id) addEdge(x, y + 1, x, y);
    });
    var loops = [];
    while (edges.size) {
      var startKey = edges.keys().next().value;
      var start = startKey.split(',').map(Number);
      var loop = [start], cur = start, guard = 0;
      while (guard++ < 1000000) {
        var key = cur[0] + ',' + cur[1];
        var nexts = edges.get(key);
        if (!nexts || !nexts.length) break;
        var nxt = nexts.pop();
        if (!nexts.length) edges.delete(key);
        if (nxt[0] === start[0] && nxt[1] === start[1]) break;
        loop.push(nxt); cur = nxt;
      }
      if (loop.length > 2) loops.push(loop);
    }
    return loops;
  }

  function simplify(pts, eps) {
    if (pts.length < 4 || eps <= 0) return pts;
    // Buang titik segaris dulu.
    var clean = pts.filter(function (p, i) {
      var a = pts[(i + pts.length - 1) % pts.length], b = pts[(i + 1) % pts.length];
      return (p[0] - a[0]) * (b[1] - p[1]) !== (p[1] - a[1]) * (b[0] - p[0]);
    });
    if (clean.length < 4) return clean.length ? clean : pts;
    function dp(list) {
      if (list.length < 3) return list;
      var a = list[0], b = list[list.length - 1], bi = -1, bd = 0;
      var dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
      for (var i = 1; i < list.length - 1; i++) {
        var d = Math.abs(dy * list[i][0] - dx * list[i][1] + b[0] * a[1] - b[1] * a[0]) / len;
        if (d > bd) { bd = d; bi = i; }
      }
      if (bd <= eps) return [a, b];
      return dp(list.slice(0, bi + 1)).slice(0, -1).concat(dp(list.slice(bi)));
    }
    var half = Math.floor(clean.length / 2);
    var out = dp(clean.slice(0, half + 1)).slice(0, -1)
      .concat(dp(clean.slice(half).concat([clean[0]])).slice(0, -1));
    return out.length > 2 ? out : clean;
  }

  function trace(img, opts) {
    opts = opts || {};
    var mono = opts.engine === 'mono';
    var colors = Math.max(2, Math.min(64, opts.colors || 16));
    var detail = opts.detail == null ? 1 : opts.detail;
    var threshold = opts.threshold == null ? 60 : opts.threshold;
    var minArea = [24, 10, 3][detail] || 10;
    var eps = mono ? [2.2, 1.4, 0.8][detail] : [3.2, 2.0, 1.1][detail];
    eps *= 0.4 + threshold / 100;
    var r = regions(img, colors, mono, threshold);
    var paths = [];
    r.regs.forEach(function (reg, id) {
      if (reg.pixels.length < minArea) return;
      var loops = contours(reg, r.label, id, r.w, r.h);
      var d = loops.map(function (loop) {
        var pts = simplify(loop, eps);
        return 'M' + pts.map(function (p) { return p[0] + ' ' + p[1]; }).join('L') + 'Z';
      }).join('');
      if (d) paths.push('<path d="' + d + '" fill="' + hex(reg.color) + '"/>');
    });
    if (!paths.length) throw new Error('Tidak ada bentuk yang bisa di-trace. Coba atur Threshold.');
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + r.w + '" height="' + r.h +
      '" viewBox="0 0 ' + r.w + ' ' + r.h + '">' + paths.join('') + '</svg>';
  }

  var api = { trace: trace };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.TulungEngines = api;
})(typeof window !== 'undefined' ? window : globalThis);
