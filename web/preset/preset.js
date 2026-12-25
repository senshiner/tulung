// Preset gerak -> scene XML. JS murni: jalan di browser dan Node (uji).
// Keyframe: t ternormalisasi 0-1, easing cubicBezier pada kf awal segmen.
(function (root) {
  'use strict';

  var OUT = 'cubicBezier 0.22 1 0.36 1';
  var INOUT = 'cubicBezier 0.42 0 0.58 1';
  var IN = 'cubicBezier 0.55 0 1 0.45';

  // Track: location [t, dx, dy, easing] dx/dy pecahan lebar/tinggi canvas.
  // scale [t, s, easing], rotation [t, derajat, easing], opacity [t, o, easing].
  var PRESETS = [
    {
      id: 'zoom-beat', name: 'Zoom Beat', desc: 'Denyut mengikuti ketukan.',
      main: {
        location: [[0, 0, 0, INOUT], [1, 0, 0]],
        scale: [[0, 0.55, OUT], [0.16, 1.16, INOUT], [0.3, 1, INOUT],
          [0.46, 1.13, INOUT], [0.6, 1, INOUT], [0.76, 1.1, INOUT], [1, 1]],
        rotation: [[0, 0, INOUT], [1, 0]],
        opacity: [[0, 0, OUT], [0.14, 1, INOUT], [1, 1]]
      },
      accent: {
        location: [[0, 0.3, -0.3, INOUT], [0.5, 0.34, -0.26, INOUT], [1, 0.3, -0.3]],
        scale: [[0, 0.6, OUT], [0.3, 1.25, INOUT], [0.6, 0.9, INOUT], [1, 1.1]],
        rotation: [[0, 0, INOUT], [1, 0]],
        opacity: [[0, 0, OUT], [0.2, 1, INOUT], [1, 1]]
      }
    },
    {
      id: 'shake', name: 'Shake', desc: 'Guncangan cepat dan tegas.',
      main: {
        location: [[0, 0, 0, INOUT], [0.08, -0.035, 0.012, INOUT],
          [0.16, 0.032, -0.014, INOUT], [0.24, -0.028, -0.01, INOUT],
          [0.32, 0.026, 0.012, INOUT], [0.42, -0.018, 0.006, INOUT],
          [0.52, 0.014, -0.006, INOUT], [0.64, -0.008, 0.003, INOUT],
          [0.78, 0.004, 0, INOUT], [1, 0, 0]],
        scale: [[0, 1.04, INOUT], [0.5, 1.02, INOUT], [1, 1]],
        rotation: [[0, 0, INOUT], [0.12, -2.6, INOUT], [0.24, 2.4, INOUT],
          [0.38, -1.8, INOUT], [0.54, 1.2, INOUT], [0.72, -0.6, INOUT], [1, 0]],
        opacity: [[0, 1, INOUT], [1, 1]]
      },
      accent: {
        location: [[0, -0.32, 0.3, INOUT], [0.2, -0.29, 0.27, INOUT],
          [0.4, -0.34, 0.32, INOUT], [0.65, -0.31, 0.29, INOUT], [1, -0.32, 0.3]],
        scale: [[0, 1, INOUT], [1, 1]],
        rotation: [[0, 0, INOUT], [1, 0]],
        opacity: [[0, 1, INOUT], [1, 1]]
      }
    },
    {
      id: 'slide-in', name: 'Slide In', desc: 'Masuk meluncur dari kiri.',
      main: {
        location: [[0, -0.85, 0, OUT], [0.55, 0.025, 0, INOUT],
          [0.72, -0.008, 0, INOUT], [1, 0, 0]],
        scale: [[0, 1, INOUT], [1, 1]],
        rotation: [[0, -4, OUT], [0.55, 1, INOUT], [1, 0]],
        opacity: [[0, 0, OUT], [0.3, 1, INOUT], [1, 1]]
      },
      accent: {
        location: [[0, 0.85, -0.3, OUT], [0.6, 0.3, -0.3, INOUT], [1, 0.32, -0.28]],
        scale: [[0, 0.7, OUT], [0.6, 1.1, INOUT], [1, 1]],
        rotation: [[0, 0, INOUT], [1, 0]],
        opacity: [[0, 0, OUT], [0.35, 1, INOUT], [1, 1]]
      }
    },
    {
      id: 'flash', name: 'Flash', desc: 'Kedipan cahaya beruntun.',
      main: {
        location: [[0, 0, 0, INOUT], [1, 0, 0]],
        scale: [[0, 0.92, OUT], [0.12, 1.05, INOUT], [0.3, 0.98, INOUT],
          [0.48, 1.04, INOUT], [0.7, 1, INOUT], [1, 1]],
        rotation: [[0, 0, INOUT], [1, 0]],
        opacity: [[0, 0, IN], [0.1, 1, IN], [0.2, 0.15, IN], [0.32, 1, IN],
          [0.44, 0.25, IN], [0.58, 1, INOUT], [1, 1]]
      },
      accent: {
        location: [[0, 0, 0, INOUT], [1, 0, 0]],
        scale: [[0, 0.4, OUT], [0.35, 2.6, OUT], [1, 3.4]],
        rotation: [[0, 0, INOUT], [1, 0]],
        opacity: [[0, 0.85, IN], [0.35, 0.35, IN], [1, 0]]
      }
    },
    {
      id: 'spin', name: 'Spin', desc: 'Berputar masuk ke tengah.',
      main: {
        location: [[0, 0, 0.06, OUT], [0.6, 0, -0.01, INOUT], [1, 0, 0]],
        scale: [[0, 0.35, OUT], [0.6, 1.08, INOUT], [0.8, 0.98, INOUT], [1, 1]],
        rotation: [[0, -360, OUT], [0.7, 12, INOUT], [1, 0]],
        opacity: [[0, 0, OUT], [0.25, 1, INOUT], [1, 1]]
      },
      accent: {
        location: [[0, 0.36, 0.28, INOUT], [0.5, -0.36, -0.28, INOUT], [1, 0.36, 0.28]],
        scale: [[0, 0.8, INOUT], [0.5, 1.2, INOUT], [1, 0.8]],
        rotation: [[0, 0, INOUT], [1, 0]],
        opacity: [[0, 0, OUT], [0.2, 1, INOUT], [1, 1]]
      }
    }
  ];

  function findPreset(id) {
    for (var i = 0; i < PRESETS.length; i++) {
      if (PRESETS[i].id === id) return PRESETS[i];
    }
    throw new Error('Preset tidak dikenal.');
  }

  function escText(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  function escAttr(s) {
    return escText(s).replace(/"/g, '&quot;');
  }
  function f6(n) { return Number(n).toFixed(6); }

  // Easing cubicBezier x1 y1 x2 y2 -> y untuk x 0..1 (bisection).
  function bezierY(easing, x) {
    if (!easing || x <= 0) return x <= 0 ? 0 : x;
    if (x >= 1) return 1;
    var p = easing.split(/\s+/).slice(1).map(Number);
    if (p.length !== 4 || p.some(isNaN)) return x;
    function bx(t) {
      var u = 1 - t;
      return 3 * u * u * t * p[0] + 3 * u * t * t * p[2] + t * t * t;
    }
    function by(t) {
      var u = 1 - t;
      return 3 * u * u * t * p[1] + 3 * u * t * t * p[3] + t * t * t;
    }
    var lo = 0, hi = 1, t = x;
    for (var i = 0; i < 40; i++) {
      t = (lo + hi) / 2;
      if (bx(t) < x) lo = t; else hi = t;
    }
    return by(t);
  }

  // Interpolasi satu track pada t. values: jumlah komponen nilai per kf.
  function sampleKfs(kfs, t, values) {
    if (t <= kfs[0][0]) return kfs[0].slice(1, 1 + values);
    var last = kfs[kfs.length - 1];
    if (t >= last[0]) return last.slice(1, 1 + values);
    for (var i = 0; i < kfs.length - 1; i++) {
      var a = kfs[i], b = kfs[i + 1];
      if (t >= a[0] && t <= b[0]) {
        var span = b[0] - a[0] || 1;
        var k = bezierY(a[1 + values], (t - a[0]) / span);
        var out = [];
        for (var j = 0; j < values; j++) out.push(a[1 + j] + (b[1 + j] - a[1 + j]) * k);
        return out;
      }
    }
    return last.slice(1, 1 + values);
  }

  function sampleTrack(track, t) {
    var loc = sampleKfs(track.location, t, 2);
    return {
      dx: loc[0], dy: loc[1],
      scale: sampleKfs(track.scale, t, 1)[0],
      rotation: sampleKfs(track.rotation, t, 1)[0],
      opacity: sampleKfs(track.opacity, t, 1)[0]
    };
  }

  function sample(presetId, t) {
    var preset = findPreset(presetId);
    var clamped = Math.min(1, Math.max(0, t));
    return { main: sampleTrack(preset.main, clamped),
             accent: sampleTrack(preset.accent, clamped) };
  }

  function kfLines(track, cx, cy, width, height, indent) {
    var lines = [indent + '<transform>'];
    lines.push(indent + '  <location>');
    track.location.forEach(function (kf, i) {
      var e = i < track.location.length - 1 && kf[3] ? ' e="' + kf[3] + '"' : '';
      lines.push(indent + '    <kf t="' + f6(kf[0]) + '" v="' +
        f6(cx + kf[1] * width) + ',' + f6(cy + kf[2] * height) + ',0.000000"' + e + ' />');
    });
    lines.push(indent + '  </location>');
    lines.push(indent + '  <scale>');
    track.scale.forEach(function (kf, i) {
      var e = i < track.scale.length - 1 && kf[2] ? ' e="' + kf[2] + '"' : '';
      lines.push(indent + '    <kf t="' + f6(kf[0]) + '" v="' +
        f6(kf[1]) + ',' + f6(kf[1]) + '"' + e + ' />');
    });
    lines.push(indent + '  </scale>');
    lines.push(indent + '  <rotation>');
    track.rotation.forEach(function (kf, i) {
      var e = i < track.rotation.length - 1 && kf[2] ? ' e="' + kf[2] + '"' : '';
      lines.push(indent + '    <kf t="' + f6(kf[0]) + '" v="' + f6(kf[1]) + '"' + e + ' />');
    });
    lines.push(indent + '  </rotation>');
    lines.push(indent + '  <opacity>');
    track.opacity.forEach(function (kf, i) {
      var e = i < track.opacity.length - 1 && kf[2] ? ' e="' + kf[2] + '"' : '';
      lines.push(indent + '    <kf t="' + f6(kf[0]) + '" v="' + f6(kf[1]) + '"' + e + ' />');
    });
    lines.push(indent + '  </opacity>');
    lines.push(indent + '</transform>');
    return lines;
  }

  // opts: {preset, content: image|text|both, text, width, height, duration}
  // XML preset adalah resep gerak: media gambar tidak ikut, layer Image
  // diganti gambar sendiri lewat Color & Fill sesudah impor.
  function generate(opts) {
    opts = opts || {};
    var preset = findPreset(opts.preset || 'zoom-beat');
    var content = ['image', 'text', 'both'].indexOf(opts.content) >= 0
      ? opts.content : 'both';
    var width = Math.round(opts.width || 1080);
    var height = Math.round(opts.height || 1920);
    if (!(width > 0) || !(height > 0)) throw new Error('Ukuran canvas tidak valid.');
    var durationMs = Math.round((opts.duration || 3) * 1000);
    if (!(durationMs > 0)) throw new Error('Durasi tidak valid.');
    var text = String(opts.text == null ? '' : opts.text).trim() || 'Teks kamu';
    var cx = width / 2, cy = height / 2;
    var unit = Math.min(width, height);
    var cardW = Math.min(width * 0.78, height * 0.95);
    var cardH = cardW * (content === 'text' ? 0.42 : content === 'image' ? 0.78 : 0.92);
    var imgW = cardW, imgH = cardH;
    if (content !== 'text' && opts.imageWidth > 0 && opts.imageHeight > 0) {
      var fitScale = opts.fit === 'cover'
        ? Math.max(cardW / opts.imageWidth, cardH / opts.imageHeight)
        : Math.min(cardW / opts.imageWidth, cardH / opts.imageHeight);
      imgW = opts.imageWidth * fitScale;
      imgH = opts.imageHeight * fitScale;
    }
    var circleD = unit * 0.34;
    var title = 'Preset ' + preset.name;

    var lines = [];
    lines.push("<?xml version='1.0' encoding='UTF-8' ?>");
    lines.push('<scene title="' + escAttr(title) + '" width="' + width + '" height="' + height +
      '" exportWidth="' + width + '" exportHeight="' + height +
      '" precompose="dynamicResolution" bgcolor="#ff2A2438" totalTime="' + durationMs +
      '" fps="30" modifiedTime="0" amver="1028417" ffver="106" ' +
      'am="com.alightcreative.motion/5.0.273.1028417" amplatform="android" ' +
      'retime="freeze" retimeAdaptFPS="false">');

    lines.push('  <shape id="2000" label="Background" s=".rect" startTime="0" endTime="' +
      durationMs + '" fillType="color" mediaFillMode="fill">');
    lines.push('    <transform>');
    lines.push('      <location value="' + f6(cx) + ',' + f6(cy) + ',0.000000" />');
    lines.push('    </transform>');
    lines.push('    <fillColor value="#ff2A2438" />');
    lines.push('    <property name="size" type="vec2" value="' +
      f6(width) + ',' + f6(height) + '" />');
    lines.push('  </shape>');

    lines.push('  <shape id="2001" label="Accent" s=".circle" startTime="0" endTime="' +
      durationMs + '" fillType="color" mediaFillMode="fill">');
    lines = lines.concat(kfLines(preset.accent, cx, cy, width, height, '    '));
    lines.push('    <fillColor value="#ff6c4cf1" />');
    lines.push('    <property name="size" type="vec2" value="' +
      f6(circleD) + ',' + f6(circleD) + '" />');
    lines.push('  </shape>');

    var isImage = content !== 'text';
    lines.push('  <shape id="2002" label="' + (isImage ? 'Image' : 'Card') +
      '" s=".rect" startTime="0" endTime="' +
      durationMs + '" fillType="color" mediaFillMode="fill">');
    lines = lines.concat(kfLines(preset.main, cx, cy, width, height, '    '));
    lines.push('    <fillColor value="' + (isImage ? '#ffE3DEE8' : '#fff4efe5') + '" />');
    lines.push('    <property name="size" type="vec2" value="' +
      f6(isImage ? imgW : cardW) + ',' + f6(isImage ? imgH : cardH) + '" />');
    lines.push('    <property name="cornerRadius" type="float" value="' +
      f6(cardH * 0.08) + '" />');
    lines.push('  </shape>');

    var layers = 3;
    if (content !== 'image') {
      layers = 4;
      lines.push('  <text id="2003" label="' + escAttr(text.slice(0, 24)) +
        '" startTime="0" endTime="' + durationMs + '">');
      lines = lines.concat(kfLines(preset.main, cx,
        content === 'both' ? cy + cardH * 0.36 : cy, width, height, '    '));
      lines.push('    <fillColor value="#ff2A2438" />');
      lines.push('    <content>' + escText(text) + '</content>');
      lines.push('  </text>');
    }

    lines.push('</scene>');
    var xml = lines.join('\n') + '\n';
    return { xml: xml, layers: layers, keyframes: (xml.match(/<kf /g) || []).length,
             title: title, content: content };
  }

  var api = { PRESETS: PRESETS, generate: generate, sample: sample };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.TulungPreset = api;
})(typeof window !== 'undefined' ? window : globalThis);
