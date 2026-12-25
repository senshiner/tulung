// SVG -> scene XML. JS murni: tanpa WASM, jalan di browser dan Node (uji).
(function (root) {
  'use strict';

function attrsOf(tag) {
    var out = {};
    var re = /([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g, m;
    while ((m = re.exec(tag)) !== null) out[m[1].toLowerCase()] = m[2] !== undefined ? m[2] : m[3];
    return out;
  }

  function styleOf(attrs) {
    var out = {};
    String(attrs.style || '').split(';').forEach(function (part) {
      var i = part.indexOf(':');
      if (i > 0) out[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim();
    });
    return out;
  }

  function numAttr(attrs, name, fallback) {
    var v = parseFloat(attrs[name]);
    return isFinite(v) ? v : fallback;
  }

  // Bentuk dasar SVG jadi path d, supaya rect/circle/dll ikut jadi layer.
  function shapeToD(name, a) {
    function n(v) { return Math.round(v * 1000) / 1000; }
    if (name === 'rect') {
      var x = numAttr(a, 'x', 0), y = numAttr(a, 'y', 0);
      var w = numAttr(a, 'width', 0), h = numAttr(a, 'height', 0);
      if (!(w > 0) || !(h > 0)) return '';
      var rx = Math.min(numAttr(a, 'rx', numAttr(a, 'ry', 0)), w / 2);
      var ry = Math.min(numAttr(a, 'ry', numAttr(a, 'rx', 0)), h / 2);
      if (!(rx > 0) || !(ry > 0)) {
        return 'M ' + n(x) + ' ' + n(y) + ' H ' + n(x + w) + ' V ' + n(y + h) +
               ' H ' + n(x) + ' Z';
      }
      return 'M ' + n(x + rx) + ' ' + n(y) + ' H ' + n(x + w - rx) +
        ' A ' + n(rx) + ' ' + n(ry) + ' 0 0 1 ' + n(x + w) + ' ' + n(y + ry) +
        ' V ' + n(y + h - ry) +
        ' A ' + n(rx) + ' ' + n(ry) + ' 0 0 1 ' + n(x + w - rx) + ' ' + n(y + h) +
        ' H ' + n(x + rx) +
        ' A ' + n(rx) + ' ' + n(ry) + ' 0 0 1 ' + n(x) + ' ' + n(y + h - ry) +
        ' V ' + n(y + ry) +
        ' A ' + n(rx) + ' ' + n(ry) + ' 0 0 1 ' + n(x + rx) + ' ' + n(y) + ' Z';
    }
    if (name === 'circle' || name === 'ellipse') {
      var cx = numAttr(a, 'cx', 0), cy = numAttr(a, 'cy', 0);
      var erx = name === 'circle' ? numAttr(a, 'r', 0) : numAttr(a, 'rx', 0);
      var ery = name === 'circle' ? numAttr(a, 'r', 0) : numAttr(a, 'ry', 0);
      if (!(erx > 0) || !(ery > 0)) return '';
      return 'M ' + n(cx - erx) + ' ' + n(cy) +
        ' A ' + n(erx) + ' ' + n(ery) + ' 0 1 0 ' + n(cx + erx) + ' ' + n(cy) +
        ' A ' + n(erx) + ' ' + n(ery) + ' 0 1 0 ' + n(cx - erx) + ' ' + n(cy) + ' Z';
    }
    if (name === 'line') {
      return 'M ' + n(numAttr(a, 'x1', 0)) + ' ' + n(numAttr(a, 'y1', 0)) +
             ' L ' + n(numAttr(a, 'x2', 0)) + ' ' + n(numAttr(a, 'y2', 0));
    }
    if (name === 'polyline' || name === 'polygon') {
      var pts = String(a.points || '').trim().split(/[\s,]+/).map(Number)
        .filter(function (v) { return isFinite(v); });
      if (pts.length < 4) return '';
      var d = 'M ' + n(pts[0]) + ' ' + n(pts[1]);
      for (var i = 2; i + 1 < pts.length; i += 2) d += ' L ' + n(pts[i]) + ' ' + n(pts[i + 1]);
      return name === 'polygon' ? d + ' Z' : d;
    }
    return '';
  }

  // transform SVG jadi matriks [a,b,c,d,e,f].
  function parseTransform(text) {
    var m = [1, 0, 0, 1, 0, 0];
    if (!text) return m;
    var re = /(matrix|translate|scale|rotate|skewx|skewy)\s*\(([^)]*)\)/gi, hit;
    function mul(p, q) {
      return [p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1],
              p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3],
              p[0] * q[4] + p[2] * q[5] + p[4], p[1] * q[4] + p[3] * q[5] + p[5]];
    }
    while ((hit = re.exec(text)) !== null) {
      var v = hit[2].trim().split(/[\s,]+/).map(Number);
      var t = [1, 0, 0, 1, 0, 0], kind = hit[1].toLowerCase();
      if (kind === 'matrix' && v.length >= 6) t = v.slice(0, 6);
      else if (kind === 'translate') t = [1, 0, 0, 1, v[0] || 0, v[1] || 0];
      else if (kind === 'scale') t = [v[0] || 1, 0, 0, v.length > 1 ? v[1] : v[0] || 1, 0, 0];
      else if (kind === 'rotate') {
        var rad = (v[0] || 0) * Math.PI / 180;
        var cos = Math.cos(rad), sin = Math.sin(rad);
        t = [cos, sin, -sin, cos, 0, 0];
        if (v.length >= 3) {
          t = mul(mul([1, 0, 0, 1, v[1], v[2]], t), [1, 0, 0, 1, -v[1], -v[2]]);
        }
      } else if (kind === 'skewx') t = [1, 0, Math.tan((v[0] || 0) * Math.PI / 180), 1, 0, 0];
      else if (kind === 'skewy') t = [1, Math.tan((v[0] || 0) * Math.PI / 180), 0, 1, 0, 0];
      m = mul(m, t);
    }
    return m;
  }

  function applyTransform(sub, m) {
    if (!m || (m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 && !m[4] && !m[5])) return sub;
    return sub.map(function (seg) {
      var p = [];
      for (var i = 0; i + 1 < seg.p.length; i += 2) {
        p.push(m[0] * seg.p[i] + m[2] * seg.p[i + 1] + m[4]);
        p.push(m[1] * seg.p[i] + m[3] * seg.p[i + 1] + m[5]);
      }
      return { t: seg.t, p: p };
    });
  }

  function parseSvg(svgText) {
    if (typeof svgText !== 'string' || !/<svg[\s>]/i.test(svgText)) {
      throw new Error('File tidak terbaca. Pakai file SVG.');
    }
    var head = svgText.match(/<svg[^>]*>/i)[0];
    var headAttrs = attrsOf(head);
    var box = headAttrs.viewbox
      ? headAttrs.viewbox.trim().split(/[\s,]+/).map(Number) : null;
    var width = box ? box[2] : numAttr(headAttrs, 'width', 0);
    var height = box ? box[3] : numAttr(headAttrs, 'height', 0);
    var minX = box ? box[0] : 0;
    var minY = box ? box[1] : 0;
    if (!(width > 0) || !(height > 0)) throw new Error('Ukuran SVG tidak terbaca.');

    var drawable = { path: 1, rect: 1, circle: 1, ellipse: 1,
                     line: 1, polyline: 1, polygon: 1 };
    var unsupported = { text: 1, image: 1, use: 1 };
    var paths = [], skipped = 0, seen = 0, colorless = 0;
    // Tumpukan grup: fill/stroke/transform diwariskan dari <g>.
    var stack = [{ fill: undefined, stroke: undefined, strokeWidth: undefined,
                   transform: [1, 0, 0, 1, 0, 0], hidden: false }];
    var tagRe = /<(\/?)([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;
    var m;
    function compose(p, q) {
      return [p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1],
              p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3],
              p[0] * q[4] + p[2] * q[5] + p[4], p[1] * q[4] + p[3] * q[5] + p[5]];
    }
    while ((m = tagRe.exec(svgText)) !== null) {
      var closing = m[1] === '/', name = m[2].toLowerCase(), selfClose = m[4] === '/';
      if (name === 'svg' && !closing) continue;
      if (closing) {
        if ((name === 'g' || name === 'defs' || name === 'symbol') && stack.length > 1) stack.pop();
        continue;
      }
      var attrs = attrsOf(m[3] || '');
      var style = styleOf(attrs);
      var parent = stack[stack.length - 1];
      var ctx = {
        fill: style.fill !== undefined ? style.fill
          : attrs.fill !== undefined ? attrs.fill : parent.fill,
        stroke: style.stroke !== undefined ? style.stroke
          : attrs.stroke !== undefined ? attrs.stroke : parent.stroke,
        strokeWidth: style['stroke-width'] !== undefined ? style['stroke-width']
          : attrs['stroke-width'] !== undefined ? attrs['stroke-width'] : parent.strokeWidth,
        transform: compose(parent.transform, parseTransform(attrs.transform)),
        hidden: parent.hidden || name === 'defs' || name === 'symbol' ||
          style.display === 'none' || attrs.display === 'none' ||
          style.visibility === 'hidden' || attrs.visibility === 'hidden'
      };
      if ((name === 'g' || name === 'defs' || name === 'symbol') && !selfClose) {
        stack.push(ctx);
        continue;
      }
      if (ctx.hidden) continue;
      if (unsupported[name]) { skipped++; seen++; continue; }
      if (!drawable[name]) continue;
      seen++;
      var d = name === 'path' ? attrs.d : shapeToD(name, attrs);
      if (!d) { skipped++; continue; }
      var fillOpacity = parseFloat(style['fill-opacity'] || attrs['fill-opacity']);
      var strokeOpacity = parseFloat(style['stroke-opacity'] || attrs['stroke-opacity']);
      var fill = fillOpacity === 0 ? ''
        : normalizeColor(ctx.fill === undefined ? '#000000' : ctx.fill);
      var stroke = ctx.stroke === undefined || strokeOpacity === 0
        ? '' : normalizeColor(ctx.stroke);
      var strokeWidth = parseFloat(ctx.strokeWidth);
      if (!isFinite(strokeWidth) || strokeWidth <= 0) strokeWidth = 1;
      if (!fill && !stroke) { colorless++; continue; }
      paths.push({ d: d, fill: fill, stroke: stroke,
                   strokeWidth: strokeWidth, transform: ctx.transform });
    }
    if (!paths.length) {
      if (seen && colorless === seen) {
        throw new Error('Semua bentuk di SVG ini tanpa warna. Beri fill atau stroke.');
      }
      if (seen && skipped) {
        throw new Error('Isi SVG ini belum didukung. Pakai path atau bentuk dasar.');
      }
      throw new Error('Tidak ada bentuk di SVG ini.');
    }
    return { width: width, height: height, minX: minX, minY: minY,
             paths: paths, skipped: skipped };
  }

  function normalizeColor(c) {
    c = String(c).trim().toLowerCase();
    if (c === 'none' || c === 'transparent') return '';
    var named = { red: '#ff0000', green: '#008000', blue: '#0000ff',
      yellow: '#ffff00', orange: '#ffa500', purple: '#800080',
      pink: '#ffc0cb', brown: '#a52a2a', gray: '#808080', grey: '#808080',
      black: '#000000', white: '#ffffff', cyan: '#00ffff', magenta: '#ff00ff' };
    if (named[c]) return named[c];
    var hex = c.match(/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/);
    if (hex) {
      var s = hex[1];
      if (s.length <= 4) s = s.slice(0, 3).split('').map(function (x) { return x + x; }).join('');
      else s = s.slice(0, 6);
      return '#' + s;
    }
    var rgb = c.match(/^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/);
    if (rgb) {
      return '#' + [rgb[1], rgb[2], rgb[3]].map(function (v) {
        return Math.min(255, Number(v)).toString(16).padStart(2, '0');
      }).join('');
    }
    return '#000000';
  }

  // Nama warna Indonesia terdekat dari hex, untuk label layer yang rapi.
  function colorName(hex) {
    var r = parseInt(hex.slice(1, 3), 16);
    var g = parseInt(hex.slice(3, 5), 16);
    var b = parseInt(hex.slice(5, 7), 16);
    var max = Math.max(r, g, b), min = Math.min(r, g, b);
    if (max < 40) return 'Hitam';
    if (min > 220) return 'Putih';
    var d = max - min;
    if (d < 22) return 'Abu';
    // Kulit: terang, merah > hijau > biru, jarak merah-biru sedang.
    if (r > 180 && g > 110 && r > g && g > b && r - b > 35 && r - b < 115) return 'Krem';
    var hue;
    if (max === r) hue = ((g - b) / d) % 6;
    else if (max === g) hue = (b - r) / d + 2;
    else hue = (r - g) / d + 4;
    hue = hue * 60;
    if (hue < 0) hue += 360;
    if (hue < 15 || hue >= 345) return max > 170 && g > 90 ? 'Merah muda' : 'Merah';
    if (hue < 42) return max < 150 ? 'Cokelat' : 'Kuning';
    if (hue < 72) return 'Kuning';
    if (hue < 175) return 'Hijau';
    if (hue < 252) return 'Biru';
    if (hue < 322) return 'Ungu';
    return 'Merah muda';
  }

  // Path d -> subpath absolut. Segmen: {t:'M'|'L'|'C'|'Q', p:[...]}
  function parsePath(d) {
    var tokens = d.match(/[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) || [];
    var i = 0, cmd = null, cur = [0, 0], start = [0, 0];
    var prevC = null, prevQ = null;
    var subpaths = [], sub = null;

    function num() { return Number(tokens[i++]); }
    function point(rel) {
      var x = num(), y = num();
      return rel ? [cur[0] + x, cur[1] + y] : [x, y];
    }
    function ensure() { if (!sub) { sub = [{ t: 'M', p: cur.slice() }]; subpaths.push(sub); } }

    while (i < tokens.length) {
      if (/[A-Za-z]/.test(tokens[i])) { cmd = tokens[i++]; }
      if (!cmd) break;
      var rel = cmd === cmd.toLowerCase();
      var C = cmd.toUpperCase();
      if (C === 'Z') {
        if (sub) sub.push({ t: 'Z', p: [] });
        cur = start.slice(); cmd = null; prevC = prevQ = null;
        continue;
      }
      if (C === 'M') {
        cur = point(rel); start = cur.slice();
        sub = [{ t: 'M', p: cur.slice() }]; subpaths.push(sub);
        cmd = rel ? 'l' : 'L'; prevC = prevQ = null;
        continue;
      }
      ensure();
      if (C === 'L') {
        cur = point(rel); sub.push({ t: 'L', p: cur.slice() }); prevC = prevQ = null;
      } else if (C === 'H') {
        var hx = num(); cur = [rel ? cur[0] + hx : hx, cur[1]];
        sub.push({ t: 'L', p: cur.slice() }); prevC = prevQ = null;
      } else if (C === 'V') {
        var vy = num(); cur = [cur[0], rel ? cur[1] + vy : vy];
        sub.push({ t: 'L', p: cur.slice() }); prevC = prevQ = null;
      } else if (C === 'C') {
        var c1 = point(rel), c2 = point(rel), e = point(rel);
        sub.push({ t: 'C', p: c1.concat(c2, e) }); prevC = c2; prevQ = null; cur = e;
      } else if (C === 'S') {
        var s1 = prevC ? [2 * cur[0] - prevC[0], 2 * cur[1] - prevC[1]] : cur.slice();
        var s2 = point(rel), se = point(rel);
        sub.push({ t: 'C', p: s1.concat(s2, se) }); prevC = s2; prevQ = null; cur = se;
      } else if (C === 'Q') {
        var q1 = point(rel), qe = point(rel);
        sub.push({ t: 'Q', p: q1.concat(qe) }); prevQ = q1; prevC = null; cur = qe;
      } else if (C === 'T') {
        var t1 = prevQ ? [2 * cur[0] - prevQ[0], 2 * cur[1] - prevQ[1]] : cur.slice();
        var te = point(rel);
        sub.push({ t: 'Q', p: t1.concat(te) }); prevQ = t1; prevC = null; cur = te;
      } else if (C === 'A') {
        var rx = num(), ry = num(), rot = num(), laf = num(), sf = num();
        var ae = point(rel);
        arcToCubics(cur, rx, ry, rot, laf, sf, ae).forEach(function (seg) { sub.push(seg); });
        prevC = prevQ = null; cur = ae;
      } else {
        break;
      }
    }
    return subpaths.filter(function (s) { return s.length > 1; });
  }

  function arcToCubics(p0, rx, ry, rotDeg, laf, sf, p1) {
    if (!rx || !ry) return [{ t: 'L', p: p1.slice() }];
    rx = Math.abs(rx); ry = Math.abs(ry);
    var phi = rotDeg * Math.PI / 180, cosP = Math.cos(phi), sinP = Math.sin(phi);
    var dx = (p0[0] - p1[0]) / 2, dy = (p0[1] - p1[1]) / 2;
    var x1p = cosP * dx + sinP * dy, y1p = -sinP * dx + cosP * dy;
    var lam = x1p * x1p / (rx * rx) + y1p * y1p / (ry * ry);
    if (lam > 1) { var s = Math.sqrt(lam); rx *= s; ry *= s; }
    var numr = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
    var den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
    var co = Math.sqrt(Math.max(0, numr / den)) * (laf !== sf ? 1 : -1);
    var cxp = co * rx * y1p / ry, cyp = -co * ry * x1p / rx;
    var cx = cosP * cxp - sinP * cyp + (p0[0] + p1[0]) / 2;
    var cy = sinP * cxp + cosP * cyp + (p0[1] + p1[1]) / 2;
    function angle(ux, uy, vx, vy) {
      var d = Math.sqrt((ux * ux + uy * uy) * (vx * vx + vy * vy));
      var a = Math.acos(Math.min(1, Math.max(-1, (ux * vx + uy * vy) / d)));
      return (ux * vy - uy * vx < 0) ? -a : a;
    }
    var th = angle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
    var dth = angle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
    if (!sf && dth > 0) dth -= 2 * Math.PI;
    if (sf && dth < 0) dth += 2 * Math.PI;
    var segs = [], n = Math.max(1, Math.ceil(Math.abs(dth) / (Math.PI / 2)));
    var delta = dth / n, k = 4 / 3 * Math.tan(delta / 4);
    for (var j = 0; j < n; j++) {
      var a0 = th + j * delta, a1 = a0 + delta;
      function pt(a) {
        return [cx + rx * Math.cos(a) * cosP - ry * Math.sin(a) * sinP,
                cy + rx * Math.cos(a) * sinP + ry * Math.sin(a) * cosP];
      }
      function dv(a) {
        return [-rx * Math.sin(a) * cosP - ry * Math.cos(a) * sinP,
                -rx * Math.sin(a) * sinP + ry * Math.cos(a) * cosP];
      }
      var pa = pt(a0), pb = pt(a1), da = dv(a0), db = dv(a1);
      segs.push({ t: 'C', p: [pa[0] + k * da[0], pa[1] + k * da[1],
                               pb[0] - k * db[0], pb[1] - k * db[1], pb[0], pb[1]] });
    }
    segs[segs.length - 1].p[4] = p1[0]; segs[segs.length - 1].p[5] = p1[1];
    return segs;
  }

  function flatten(sub) {
    var pts = [], cur = sub[0].p.slice();
    pts.push(cur.slice());
    sub.forEach(function (seg) {
      if (seg.t === 'L') { cur = seg.p.slice(); pts.push(cur.slice()); }
      else if (seg.t === 'C') {
        for (var j = 1; j <= 16; j++) {
          var t = j / 16, u = 1 - t;
          pts.push([
            u*u*u*cur[0] + 3*u*u*t*seg.p[0] + 3*u*t*t*seg.p[2] + t*t*t*seg.p[4],
            u*u*u*cur[1] + 3*u*u*t*seg.p[1] + 3*u*t*t*seg.p[3] + t*t*t*seg.p[5]]);
        }
        cur = [seg.p[4], seg.p[5]];
      } else if (seg.t === 'Q') {
        for (var q = 1; q <= 12; q++) {
          var t2 = q / 12, u2 = 1 - t2;
          pts.push([
            u2*u2*cur[0] + 2*u2*t2*seg.p[0] + t2*t2*seg.p[2],
            u2*u2*cur[1] + 2*u2*t2*seg.p[1] + t2*t2*seg.p[3]]);
        }
        cur = [seg.p[2], seg.p[3]];
      }
    });
    return pts;
  }

  function area(pts) {
    var a = 0;
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i], q = pts[(i + 1) % pts.length];
      a += p[0] * q[1] - q[0] * p[1];
    }
    return a / 2;
  }

  function bbox(pts) {
    var xs = pts.map(function (p) { return p[0]; }), ys = pts.map(function (p) { return p[1]; });
    return { w: Math.max.apply(null, xs) - Math.min.apply(null, xs),
             h: Math.max.apply(null, ys) - Math.min.apply(null, ys) };
  }

  function inside(pt, pts) {
    var hit = false;
    for (var i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      var xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
      if ((yi > pt[1]) !== (yj > pt[1]) &&
          pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi) hit = !hit;
    }
    return hit;
  }

  function centroid(pts) {
    var x=0,y=0; pts.forEach(function(p){x+=p[0];y+=p[1];});
    return [x/pts.length, y/pts.length];
  }
  function fmt(n) {
    var s = (Math.round(n * 10000) / 10000).toString();
    return s === '-0' ? '0' : s;
  }

  function contourD(sub, tx) {
    var out = [];
    sub.forEach(function (seg) {
      if (seg.t === 'M') {
        var p = tx(seg.p); out.push('M ' + fmt(p[0]) + ' ' + fmt(p[1]));
      } else if (seg.t === 'L') {
        var l = tx(seg.p); out.push('L ' + fmt(l[0]) + ' ' + fmt(l[1]));
      } else if (seg.t === 'C') {
        var a = tx([seg.p[0], seg.p[1]]), b = tx([seg.p[2], seg.p[3]]), e = tx([seg.p[4], seg.p[5]]);
        out.push('C ' + fmt(a[0]) + ' ' + fmt(a[1]) + ', ' + fmt(b[0]) + ' ' + fmt(b[1]) +
                 ', ' + fmt(e[0]) + ' ' + fmt(e[1]));
      } else if (seg.t === 'Q') {
        var q = tx([seg.p[0], seg.p[1]]), qe = tx([seg.p[2], seg.p[3]]);
        out.push('Q ' + fmt(q[0]) + ' ' + fmt(q[1]) + ', ' + fmt(qe[0]) + ' ' + fmt(qe[1]));
      } else if (seg.t === 'Z') out.push('Z');
    });
    if (out[out.length - 1] !== 'Z') out.push('Z');
    return out.join(' ');
  }


  // Garis stroke jadi poligon pita selebar stroke-width, supaya stroke
  // tidak hilang diam-diam: layer isinya warna stroke.
  function simplifyPts(pts, closed) {
    var out = [];
    pts.forEach(function (p) {
      var last = out[out.length - 1];
      if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > 0.4) out.push(p);
    });
    if (closed && out.length > 1) {
      var first = out[0], lastPt = out[out.length - 1];
      if (Math.hypot(first[0] - lastPt[0], first[1] - lastPt[1]) <= 0.4) out.pop();
    }
    return out;
  }

  function offsetPts(pts, dist, closed) {
    var n = pts.length, out = [];
    function normal(a, b) {
      var dx = b[0] - a[0], dy = b[1] - a[1];
      var len = Math.hypot(dx, dy) || 1;
      return [-dy / len, dx / len];
    }
    for (var i = 0; i < n; i++) {
      var prev = pts[closed ? (i + n - 1) % n : Math.max(0, i - 1)];
      var next = pts[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
      if (!closed && (i === 0 || i === n - 1)) {
        var en = normal(prev, next);
        out.push([pts[i][0] + en[0] * dist, pts[i][1] + en[1] * dist]);
        continue;
      }
      var n1 = normal(prev, pts[i]), n2 = normal(pts[i], next);
      var mx = n1[0] + n2[0], my = n1[1] + n2[1];
      var mlen = Math.hypot(mx, my);
      if (mlen < 0.2) {
        // Sudut sangat tajam: bevel dua titik, bukan miter meledak.
        out.push([pts[i][0] + n1[0] * dist, pts[i][1] + n1[1] * dist]);
        out.push([pts[i][0] + n2[0] * dist, pts[i][1] + n2[1] * dist]);
        continue;
      }
      // Miter: skala 1/cos(setengah sudut), dibatasi 3x lebar stroke.
      var scale = Math.min(3, 2 / mlen);
      out.push([pts[i][0] + mx / mlen * dist * scale,
                pts[i][1] + my / mlen * dist * scale]);
    }
    return out;
  }

  function ptsToSub(pts) {
    var sub = [{ t: 'M', p: pts[0].slice() }];
    for (var i = 1; i < pts.length; i++) sub.push({ t: 'L', p: pts[i].slice() });
    sub.push({ t: 'Z', p: [] });
    return sub;
  }

  // Satu subpath -> {main, holes} pita stroke, atau null bila terlalu kecil.
  function strokeRibbon(sub, width) {
    var closed = sub.some(function (seg) { return seg.t === 'Z'; });
    var pts = simplifyPts(flatten(sub), closed);
    if (pts.length < 2) return null;
    var half = width / 2;
    if (closed && pts.length > 2) {
      var sign = area(pts) >= 0 ? 1 : -1;
      var outer = offsetPts(pts, -half * sign, true);
      var inner = offsetPts(pts, half * sign, true);
      return { main: ptsToSub(outer), holes: [ptsToSub(inner)] };
    }
    var left = offsetPts(pts, half, false);
    var right = offsetPts(pts, -half, false).reverse();
    return { main: ptsToSub(left.concat(right)), holes: [] };
  }

  // opts: {canvas:1080, duration:3, title:'Tulung'}
  function convert(svgText, opts) {
    opts = opts || {};
    var canvas = opts.canvas || 1080;
    var durationMs = Math.round((opts.duration || 3) * 1000);
    var title = String(opts.title || 'Tulung').replace(/[<>&"]/g, '');
    var svg = parseSvg(svgText);
    var scale = canvas / Math.max(svg.width, svg.height);
    var cx = svg.minX + svg.width / 2, cy = svg.minY + svg.height / 2;
    function tx(p) { return [(p[0] - cx) * scale, (p[1] - cy) * scale]; }

    var layers = [], excludes = 0, colors = {}, nameCount = {};
    svg.paths.forEach(function (path, pi) {
      var parsed = parsePath(path.d).map(function (sub) {
        return applyTransform(sub, path.transform);
      });
      if (path.stroke) {
        var det = path.transform
          ? Math.sqrt(Math.abs(path.transform[0] * path.transform[3] -
                               path.transform[1] * path.transform[2])) : 1;
        parsed.forEach(function (sub) {
          var ribbon = strokeRibbon(sub, path.strokeWidth * (det || 1));
          if (!ribbon) return;
          var bb = bbox(flatten(ribbon.main));
          if (bb.w * bb.h < 4) return;
          var sname = colorName(path.stroke);
          nameCount[sname] = (nameCount[sname] || 0) + 1;
          layers.push({ label: sname + ' ' + nameCount[sname],
            fill: path.stroke,
            main: { sub: ribbon.main },
            holes: ribbon.holes.map(function (hole) { return { sub: hole }; }) });
        });
      }
      if (!path.fill) return;
      var subs = parsed.map(function (sub) {
        var pts = flatten(sub), bb = bbox(pts);
        return { sub: sub, pts: pts, area: Math.abs(area(pts)),
                 bbArea: bb.w * bb.h };
      }).filter(function (s) { return s.bbArea >= 4; });
      subs.sort(function (a, b) { return b.area - a.area; });
      var made = [];
      subs.forEach(function (s) {
        var depth = 0, parent = null;
        subs.forEach(function (o) {
          if (o !== s && o.area > s.area && inside(centroid(s.pts), o.pts)) {
            depth++;
            if (!parent || o.area < parent.area) parent = o;
          }
        });
        s.depth = depth; s.parent = parent;
      });
      subs.forEach(function (s, si) {
        if (s.depth % 2 === 0) {
          var name = colorName(path.fill);
          nameCount[name] = (nameCount[name] || 0) + 1;
          var layer = { label: name + ' ' + nameCount[name],
                        fill: path.fill, main: s, holes: [] };
          s.layer = layer; made.push(layer); layers.push(layer);
        }
      });
      subs.forEach(function (s) {
        if (s.depth % 2 === 1) {
          var anc = s.parent;
          while (anc && anc.depth % 2 === 1) anc = anc.parent;
          if (anc && anc.layer) { anc.layer.holes.push(s); excludes++; }
        }
      });
    });
    if (!layers.length) throw new Error('Tidak ada layer yang bisa dibuat dari SVG ini.');
    layers.forEach(function (layer) { colors[layer.fill] = true; });

    var lines = [];
    lines.push("<?xml version='1.0' encoding='UTF-8' ?>");
    lines.push('<scene title="' + title + '" width="' + canvas + '" height="' + canvas +
      '" exportWidth="' + canvas + '" exportHeight="' + canvas +
      '" precompose="dynamicResolution" bgcolor="#ffffffff" totalTime="' + durationMs +
      '" fps="30" modifiedTime="0" amver="1028417" ffver="106" ' +
      'am="com.alightcreative.motion/5.0.273.1028417" amplatform="android" ' +
      'retime="freeze" retimeAdaptFPS="false">');
    layers.forEach(function (layer, i) {
      lines.push('  <shape id="' + (2000 + i) + '" label="' + layer.label +
        '" startTime="0" endTime="' + durationMs + '" fillType="color" mediaFillMode="fill">');
      lines.push('    <transform>');
      lines.push('      <location value="' + (canvas / 2).toFixed(6) + ',' +
                 (canvas / 2).toFixed(6) + ',0.000000" />');
      lines.push('    </transform>');
      lines.push('    <fillColor value="#ff' + layer.fill.slice(1) + '" />');
      lines.push('    <path d="' + contourD(layer.main.sub, tx) + '">');
      layer.holes.forEach(function (hole) {
        lines.push('      <contour exclude="true" d="' + contourD(hole.sub, tx) + '" />');
      });
      lines.push('    </path>');
      lines.push('  </shape>');
    });
    lines.push('</scene>');
    return { xml: lines.join('\n') + '\n', paths: svg.paths.length,
             colors: Object.keys(colors).length, layers: layers.length,
             excludes: excludes, skipped: svg.skipped || 0 };
  }

  var api = { convert: convert, parseSvg: parseSvg, parsePath: parsePath };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.TulungXml = api;
})(typeof window !== 'undefined' ? window : globalThis);
