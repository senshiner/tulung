// Beat Frame: template JJ terkunci -> frame math + scene XML.
// JS murni: jalan di browser dan Node (uji). User hanya mengganti foto;
// timing beat, zoom, shake, flash, velocity, dan teks terkunci di preset.
(function (root) {
  'use strict';

  var SLOTS = 3;

  // bpm: ketukan per menit. beatsPerSlot: ketukan tiap foto sebelum ganti.
  // zoom: denyut skala di tiap ketukan. push: zoom lambat selama satu foto.
  // shake: amplitudo guncang (pecahan lebar). flash: putih di ketukan.
  // velocity: zoom masuk cepat saat foto berganti (skala awal di atas 1).
  var PRESETS = [
    {
      id: 'jedag', name: 'Jedag', desc: 'Denyut tegas tiap ketukan.',
      bpm: 140, beatsPerSlot: 4, zoom: 0.16, push: 0.07,
      shake: 0.014, flash: 0.55, velocity: 0.34, tilt: 1.6
    },
    {
      id: 'velocity', name: 'Velocity', desc: 'Zoom masuk cepat, gerak halus.',
      bpm: 150, beatsPerSlot: 4, zoom: 0.10, push: 0.16,
      shake: 0.006, flash: 0.30, velocity: 0.55, tilt: 0.8
    },
    {
      id: 'flash-shake', name: 'Flash Shake', desc: 'Kedip dan guncang keras.',
      bpm: 128, beatsPerSlot: 4, zoom: 0.20, push: 0.04,
      shake: 0.026, flash: 0.85, velocity: 0.26, tilt: 2.6
    }
  ];

  function findPreset(id) {
    for (var i = 0; i < PRESETS.length; i++) {
      if (PRESETS[i].id === id) return PRESETS[i];
    }
    throw new Error('Preset tidak dikenal.');
  }

  function timing(preset) {
    var beat = 60 / preset.bpm;
    var slot = beat * preset.beatsPerSlot;
    return { beat: beat, slot: slot, total: slot * SLOTS };
  }

  function clamp01(x) { return Math.min(1, Math.max(0, x)); }

  // Keadaan frame pada detik t. Pergantian foto tepat di kelipatan slot,
  // denyut zoom/flash tepat di kelipatan beat: itulah sinkron JJ-nya.
  function sample(presetId, t) {
    var p = findPreset(presetId);
    var tm = timing(p);
    var tt = ((t % tm.total) + tm.total) % tm.total;
    var slot = Math.min(SLOTS - 1, Math.floor(tt / tm.slot));
    var slotT = tt - slot * tm.slot;
    var slotPhase = slotT / tm.slot;
    var beatIndex = Math.floor(slotT / tm.beat);
    var beatPhase = (slotT - beatIndex * tm.beat) / tm.beat;
    var firstBeat = beatIndex === 0;

    // Denyut: puncak persis di ketukan, meluruh eksponensial sesudahnya.
    var pulse = Math.exp(-beatPhase * 5.5);
    // Velocity: foto masuk dari skala besar, menetap dalam satu ketukan.
    var enter = firstBeat ? p.velocity * Math.exp(-beatPhase * 4.2) : 0;
    var scale = 1 + p.push * slotPhase + p.zoom * pulse + enter;

    // Shake deterministik dari indeks ketukan: sama di pratinjau dan ekspor.
    var seed = slot * p.beatsPerSlot + beatIndex;
    var decay = Math.exp(-beatPhase * 4.5);
    var dx = p.shake * decay * Math.sin(beatPhase * 34 + seed * 2.39);
    var dy = p.shake * 0.7 * decay * Math.cos(beatPhase * 29 + seed * 1.71);
    var rotation = p.tilt * decay * Math.sin(beatPhase * 26 + seed * 3.1) *
      (seed % 2 === 0 ? 1 : -1);

    // Flash penuh saat foto berganti, separuh di ketukan lain.
    var flash = p.flash * (firstBeat ? 1 : 0.45) * Math.exp(-beatPhase * 6.5);

    // Teks memantul masuk di awal tiap foto, lalu diam.
    var textIn = clamp01(slotT / (tm.beat * 0.9));
    var textScale = 0.6 + 0.4 * (1 - Math.pow(1 - textIn, 3)) +
      0.08 * Math.sin(textIn * Math.PI);
    var textOpacity = clamp01(slotT / (tm.beat * 0.35));

    return {
      slot: slot, slotPhase: slotPhase, beatIndex: beatIndex,
      beatPhase: beatPhase, scale: scale, dx: dx, dy: dy,
      rotation: rotation, flash: flash,
      textScale: textScale, textOpacity: textOpacity,
      time: tt, total: tm.total, beat: tm.beat, slotDur: tm.slot
    };
  }

  // Persegi gambar di dalam bingkai w x h untuk fit contain/cover.
  function fitRect(imgW, imgH, w, h, fit) {
    if (!(imgW > 0) || !(imgH > 0)) throw new Error('Ukuran gambar tidak valid.');
    var s = fit === 'cover'
      ? Math.max(w / imgW, h / imgH)
      : Math.min(w / imgW, h / imgH);
    var dw = imgW * s, dh = imgH * s;
    return { x: (w - dw) / 2, y: (h - dh) / 2, w: dw, h: dh };
  }

  function escText(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  function escAttr(s) { return escText(s).replace(/"/g, '&quot;'); }
  function f6(n) { return Number(n).toFixed(6); }

  var OUT = 'cubicBezier 0.22 1 0.36 1';
  var INOUT = 'cubicBezier 0.42 0 0.58 1';

  // Keyframe satu layer foto: disampel di tiap ketukan + titik luruh,
  // supaya XML mengikuti denyut yang sama dengan pratinjau.
  function layerKfs(p, slot, width, height) {
    var tm = timing(p);
    var loc = [], scale = [], rot = [], op = [];
    var steps = p.beatsPerSlot * 2;
    for (var i = 0; i <= steps; i++) {
      var local = i / steps;
      var f = sample(p.id, slot * tm.slot + Math.min(local, 0.999) * tm.slot);
      var e = i < steps ? (i % 2 === 0 ? OUT : INOUT) : null;
      loc.push([local, width / 2 + f.dx * width, height / 2 + f.dy * height, e]);
      scale.push([local, f.scale, e]);
      rot.push([local, f.rotation, e]);
      op.push([local, 1, e]);
    }
    return { location: loc, scale: scale, rotation: rot, opacity: op };
  }

  function kfBlock(track, indent) {
    var lines = [indent + '<transform>'];
    lines.push(indent + '  <location>');
    track.location.forEach(function (kf, i) {
      var e = i < track.location.length - 1 && kf[3] ? ' e="' + kf[3] + '"' : '';
      lines.push(indent + '    <kf t="' + f6(kf[0]) + '" v="' + f6(kf[1]) + ',' +
        f6(kf[2]) + ',0.000000"' + e + ' />');
    });
    lines.push(indent + '  </location>');
    lines.push(indent + '  <scale>');
    track.scale.forEach(function (kf, i) {
      var e = i < track.scale.length - 1 && kf[2] ? ' e="' + kf[2] + '"' : '';
      lines.push(indent + '    <kf t="' + f6(kf[0]) + '" v="' + f6(kf[1]) + ',' +
        f6(kf[1]) + '"' + e + ' />');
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

  // opts: {preset, text, width, height}
  // XML adalah resep gerak: foto tidak ikut, layer Image 1-3 diganti foto
  // sendiri lewat Color & Fill sesudah impor, sama seperti tool Preset.
  function generate(opts) {
    opts = opts || {};
    var p = findPreset(opts.preset || 'jedag');
    var width = Math.round(opts.width || 1080);
    var height = Math.round(opts.height || 1920);
    if (!(width > 0) || !(height > 0)) throw new Error('Ukuran canvas tidak valid.');
    var tm = timing(p);
    var totalMs = Math.round(tm.total * 1000);
    var slotMs = Math.round(tm.slot * 1000);
    var text = String(opts.text == null ? '' : opts.text).trim();
    var cx = width / 2, cy = height / 2;
    var title = 'Beat Frame ' + p.name;

    var lines = [];
    lines.push("<?xml version='1.0' encoding='UTF-8' ?>");
    lines.push('<scene title="' + escAttr(title) + '" width="' + width + '" height="' + height +
      '" exportWidth="' + width + '" exportHeight="' + height +
      '" precompose="dynamicResolution" bgcolor="#ff2A2438" totalTime="' + totalMs +
      '" fps="30" modifiedTime="0" amver="1028417" ffver="106" ' +
      'am="com.alightcreative.motion/5.0.273.1028417" amplatform="android" ' +
      'retime="freeze" retimeAdaptFPS="false">');

    lines.push('  <shape id="3000" label="Background" s=".rect" startTime="0" endTime="' +
      totalMs + '" fillType="color" mediaFillMode="fill">');
    lines.push('    <transform>');
    lines.push('      <location value="' + f6(cx) + ',' + f6(cy) + ',0.000000" />');
    lines.push('    </transform>');
    lines.push('    <fillColor value="#ff2A2438" />');
    lines.push('    <property name="size" type="vec2" value="' +
      f6(width) + ',' + f6(height) + '" />');
    lines.push('  </shape>');

    for (var s = 0; s < SLOTS; s++) {
      var start = s * slotMs;
      var end = s === SLOTS - 1 ? totalMs : start + slotMs;
      lines.push('  <shape id="' + (3001 + s) + '" label="Image ' + (s + 1) +
        '" s=".rect" startTime="' + start + '" endTime="' + end +
        '" fillType="color" mediaFillMode="fill">');
      lines = lines.concat(kfBlock(layerKfs(p, s, width, height), '    '));
      lines.push('    <fillColor value="#ffE3DEE8" />');
      lines.push('    <property name="size" type="vec2" value="' +
        f6(width) + ',' + f6(height) + '" />');
      lines.push('  </shape>');
    }

    // Flash: satu layer putih, opacity memuncak di tiap ketukan.
    var flashTrack = { location: [[0, cx, cy, INOUT], [1, cx, cy]],
      scale: [[0, 1, INOUT], [1, 1]], rotation: [[0, 0, INOUT], [1, 0]],
      opacity: [] };
    var beats = SLOTS * p.beatsPerSlot;
    for (var b = 0; b < beats; b++) {
      var t0 = b / beats;
      var peak = sample(p.id, b * tm.beat + 0.001).flash;
      flashTrack.opacity.push([t0, peak, OUT]);
      flashTrack.opacity.push([Math.min(1, t0 + 0.5 / beats), peak * 0.08, INOUT]);
    }
    flashTrack.opacity.push([1, 0]);
    lines.push('  <shape id="3004" label="Flash" s=".rect" startTime="0" endTime="' +
      totalMs + '" fillType="color" mediaFillMode="fill">');
    lines = lines.concat(kfBlock(flashTrack, '    '));
    lines.push('    <fillColor value="#ffFFFFFF" />');
    lines.push('    <property name="size" type="vec2" value="' +
      f6(width) + ',' + f6(height) + '" />');
    lines.push('  </shape>');

    var layers = 2 + SLOTS;
    if (text) {
      layers += 1;
      lines.push('  <text id="3005" label="' + escAttr(text.slice(0, 24)) +
        '" startTime="0" endTime="' + totalMs + '">');
      lines.push('    <transform>');
      lines.push('      <location value="' + f6(cx) + ',' + f6(height * 0.82) +
        ',0.000000" />');
      lines.push('    </transform>');
      lines.push('    <fillColor value="#ffF7F3EC" />');
      lines.push('    <content>' + escText(text) + '</content>');
      lines.push('  </text>');
    }

    lines.push('</scene>');
    var xml = lines.join('\n') + '\n';
    return { xml: xml, layers: layers, keyframes: (xml.match(/<kf /g) || []).length,
             title: title, totalMs: totalMs, bpm: p.bpm };
  }

  var api = { PRESETS: PRESETS, SLOTS: SLOTS, timing: timing, sample: sample,
              fitRect: fitRect, generate: generate, findPreset: findPreset };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.TulungBeat = api;
})(typeof window !== 'undefined' ? window : globalThis);
