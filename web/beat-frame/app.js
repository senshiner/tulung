// Beat Frame UI: 3 slot foto, pratinjau canvas 9:16, ekspor video + XML.
// Gerak terkunci di beat.js; di sini hanya mengganti foto dan merender.
(function () {
  'use strict';
  var B = window.TulungBeat;
  var $ = function (id) { return document.getElementById(id); };

  var presetId = 'jedag';
  var playing = true;
  var exporting = false;
  var startAt = performance.now();
  var pausedT = 0;
  var scrubbing = false;

  // Placeholder tiap slot: gradasi + nomor, supaya pratinjau langsung jalan
  // sebelum foto diganti. Warna beda per slot agar pergantian terlihat.
  var PLACEHOLDER = [
    ['#3B3355', '#6C4CF1'], ['#2A2438', '#D9C58A'], ['#26222E', '#3F6647']
  ];
  var slots = [];
  for (var i = 0; i < B.SLOTS; i++) {
    slots.push({ img: null, url: null, name: 'Foto contoh ' + (i + 1), fit: 'cover' });
  }

  function setStatus(text, isError) {
    var el = $('status');
    el.textContent = text;
    el.classList.toggle('error', !!isError);
  }
  var toastTimer = 0;
  function toast(text) {
    var el = $('toast');
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2400);
  }

  function total() { return B.timing(B.findPreset(presetId)).total; }
  function nowT() {
    if (playing || exporting) {
      return ((performance.now() - startAt) / 1000) % total();
    }
    return pausedT;
  }

  function drawPlaceholder(ctx, slot, w, h) {
    var g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, PLACEHOLDER[slot][0]);
    g.addColorStop(1, PLACEHOLDER[slot][1]);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(247,243,236,.92)';
    ctx.font = '800 ' + Math.round(w * 0.34) + 'px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(slot + 1), w / 2, h / 2);
  }

  function drawSlot(ctx, slot, w, h) {
    var s = slots[slot];
    if (!s.img) { drawPlaceholder(ctx, slot, w, h); return; }
    if (s.fit === 'contain') {
      // Latar: foto yang sama diburamkan memenuhi layar.
      var bg = B.fitRect(s.img.naturalWidth, s.img.naturalHeight, w, h, 'cover');
      ctx.save();
      try { ctx.filter = 'blur(' + Math.round(w * 0.04) + 'px) brightness(.72)'; } catch (e) { /* filter opsional */ }
      ctx.drawImage(s.img, bg.x - w * 0.06, bg.y - h * 0.06, bg.w + w * 0.12, bg.h + h * 0.12);
      ctx.restore();
    }
    var r = B.fitRect(s.img.naturalWidth, s.img.naturalHeight, w, h, s.fit);
    ctx.drawImage(s.img, r.x, r.y, r.w, r.h);
  }

  // Satu frame template pada detik t ke ctx ukuran w x h (9:16).
  function drawFrame(ctx, w, h, t) {
    var f = B.sample(presetId, t);
    ctx.fillStyle = '#2A2438';
    ctx.fillRect(0, 0, w, h);
    ctx.save();
    ctx.translate(w / 2 + f.dx * w, h / 2 + f.dy * h);
    ctx.rotate(f.rotation * Math.PI / 180);
    ctx.scale(f.scale, f.scale);
    ctx.translate(-w / 2, -h / 2);
    drawSlot(ctx, f.slot, w, h);
    ctx.restore();

    if (f.flash > 0.003) {
      ctx.fillStyle = 'rgba(255,255,255,' + Math.min(1, f.flash).toFixed(3) + ')';
      ctx.fillRect(0, 0, w, h);
    }

    var text = $('text').value.trim();
    if (text && f.textOpacity > 0.01) {
      ctx.save();
      ctx.globalAlpha = f.textOpacity;
      ctx.translate(w / 2, h * 0.82);
      ctx.scale(f.textScale, f.textScale);
      var size = Math.round(w * 0.085);
      ctx.font = '800 ' + size + 'px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = Math.max(2, size * 0.16);
      ctx.strokeStyle = 'rgba(38,34,46,.9)';
      ctx.strokeText(text, 0, 0);
      ctx.fillStyle = '#F7F3EC';
      ctx.fillText(text, 0, 0);
      ctx.restore();
    }
    return f;
  }

  var preview = $('preview');
  var pctx = preview.getContext('2d');

  function loop() {
    var t = nowT();
    drawFrame(pctx, preview.width, preview.height, t);
    if (!scrubbing && !exporting) {
      $('scrub').value = Math.round((t / total()) * 1000);
      $('scrub-out').textContent = t.toFixed(1) + ' sec';
    }
    requestAnimationFrame(loop);
  }

  // --- Preset ---
  var list = $('preset-list');
  B.PRESETS.forEach(function (p) {
    var label = document.createElement('label');
    label.className = 'preset-btn';
    label.title = p.desc + ' ' + p.bpm + ' BPM.';
    var radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'preset';
    radio.value = p.id;
    radio.checked = p.id === presetId;
    radio.addEventListener('change', function () {
      presetId = p.id;
      startAt = performance.now();
      pausedT = 0;
      refreshExportLabel();
      setStatus('Preset ' + p.name + ' · ' + p.bpm + ' BPM · ' +
        total().toFixed(1) + ' detik. ' + p.desc);
    });
    label.append(radio, document.createTextNode(p.name));
    list.appendChild(label);
  });

  // --- Slot foto ---
  var slotList = $('slot-list');
  slots.forEach(function (s, idx) {
    var row = document.createElement('div');
    row.className = 'slot-row';

    var thumb = document.createElement('span');
    thumb.className = 'slot-thumb';
    thumb.textContent = String(idx + 1);

    var mid = document.createElement('span');
    var name = document.createElement('span');
    name.className = 'slot-name';
    name.textContent = 'Foto ' + (idx + 1);
    var file = document.createElement('span');
    file.className = 'slot-file';
    file.textContent = ' · ' + s.name;
    var br = document.createElement('br');
    var pick = document.createElement('label');
    pick.className = 'btn btn-ghost';
    pick.style.padding = '6px 14px';
    pick.style.fontSize = '13px';
    pick.textContent = 'Choose Photo';
    var input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/webp';
    input.className = 'visually-hidden';
    input.setAttribute('aria-label', 'Pilih foto ' + (idx + 1));
    pick.appendChild(input);
    mid.append(name, file, br, pick);

    var fit = document.createElement('span');
    fit.className = 'slot-fit';
    fit.setAttribute('role', 'group');
    fit.setAttribute('aria-label', 'Fit foto ' + (idx + 1));
    ['cover', 'contain'].forEach(function (mode) {
      var lab = document.createElement('label');
      var radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'fit-' + idx;
      radio.value = mode;
      radio.checked = s.fit === mode;
      radio.addEventListener('change', function () { s.fit = mode; });
      lab.append(radio, document.createTextNode(mode === 'cover' ? 'Cover' : 'Contain'));
      fit.appendChild(lab);
    });

    input.addEventListener('change', function () {
      var f = input.files && input.files[0];
      input.value = '';
      if (!f) return;
      var url = URL.createObjectURL(f);
      var img = new Image();
      img.onload = function () {
        if (s.url) URL.revokeObjectURL(s.url);
        s.img = img;
        s.url = url;
        s.name = f.name;
        file.textContent = ' · ' + f.name;
        thumb.textContent = '';
        var timg = document.createElement('img');
        timg.src = url;
        timg.alt = '';
        thumb.appendChild(timg);
        setStatus('Foto ' + (idx + 1) + ' diganti: ' + f.name + '.');
        toast('Foto ' + (idx + 1) + ' diganti');
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        setStatus('Foto ' + (idx + 1) + ' tidak bisa dibaca. Coba PNG, JPG, atau WebP.', true);
      };
      img.src = url;
    });

    row.append(thumb, mid, fit);
    slotList.appendChild(row);
  });

  // --- Transport ---
  $('play-btn').addEventListener('click', function () {
    if (exporting) return;
    if (playing) {
      pausedT = nowT();
      playing = false;
      this.textContent = 'Play';
    } else {
      startAt = performance.now() - pausedT * 1000;
      playing = true;
      this.textContent = 'Pause';
    }
  });
  $('scrub').addEventListener('pointerdown', function () { scrubbing = true; });
  window.addEventListener('pointerup', function () { scrubbing = false; });
  $('scrub').addEventListener('input', function () {
    if (exporting) return;
    pausedT = (Number(this.value) / 1000) * total();
    playing = false;
    $('play-btn').textContent = 'Play';
    $('scrub-out').textContent = pausedT.toFixed(1) + ' sec';
  });
  $('text').addEventListener('input', function () { /* frame berikutnya membaca nilai baru */ });

  // --- Ekspor video ---
  // MP4 bila browser mendukungnya, selain itu WebM dan labelnya jujur.
  function pickMime() {
    if (!window.MediaRecorder) return null;
    var candidates = [
      'video/mp4;codecs="avc1.42E01E,mp4a.40.2"',
      'video/mp4',
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm'
    ];
    for (var i = 0; i < candidates.length; i++) {
      try {
        if (MediaRecorder.isTypeSupported(candidates[i])) return candidates[i];
      } catch (e) { /* lanjut kandidat berikut */ }
    }
    return null;
  }
  function refreshExportLabel() {
    var mime = pickMime();
    var btn = $('export-btn');
    if (!mime) {
      btn.disabled = true;
      btn.textContent = 'Export Video';
      setStatus('Browser ini tidak mendukung perekaman video. Export XML tetap bisa.', true);
      return;
    }
    btn.disabled = exporting;
    btn.textContent = mime.indexOf('mp4') >= 0 ? 'Export MP4' : 'Export WebM';
  }

  function download(blob, filename) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
  }

  $('export-btn').addEventListener('click', function () {
    var mime = pickMime();
    if (!mime || exporting) return;
    exporting = true;
    refreshExportLabel();
    $('play-btn').disabled = true;

    // Render ekspor 720x1280 terpisah dari pratinjau.
    var canvas = document.createElement('canvas');
    canvas.width = 720;
    canvas.height = 1280;
    var ctx = canvas.getContext('2d');
    var stream = canvas.captureStream(30);
    var recorder = new MediaRecorder(stream, {
      mimeType: mime, videoBitsPerSecond: 8000000
    });
    var chunks = [];
    recorder.ondataavailable = function (e) {
      if (e.data && e.data.size) chunks.push(e.data);
    };
    var dur = total();
    var ext = mime.indexOf('mp4') >= 0 ? 'mp4' : 'webm';
    recorder.onstop = function () {
      exporting = false;
      $('play-btn').disabled = false;
      refreshExportLabel();
      var blob = new Blob(chunks, { type: mime.split(';')[0] });
      if (!blob.size) {
        setStatus('Ekspor video kosong. Coba lagi, atau pakai Export XML.', true);
        return;
      }
      download(blob, 'beat-frame-' + presetId + '.' + ext);
      setStatus('Video ' + ext.toUpperCase() + ' ' + dur.toFixed(1) + ' detik terunduh (' +
        Math.round(blob.size / 1024) + ' KB), tanpa audio.');
      toast('Video terunduh');
    };

    setStatus('Merekam video ' + dur.toFixed(1) + ' detik…');
    var t0 = performance.now();
    recorder.start(200);
    (function frame() {
      var t = (performance.now() - t0) / 1000;
      if (t >= dur) {
        drawFrame(ctx, canvas.width, canvas.height, dur - 0.001);
        recorder.stop();
        return;
      }
      drawFrame(ctx, canvas.width, canvas.height, t);
      $('scrub-out').textContent = t.toFixed(1) + ' sec';
      requestAnimationFrame(frame);
    })();
  });

  $('export-xml-btn').addEventListener('click', function () {
    try {
      var out = B.generate({ preset: presetId, text: $('text').value });
      download(new Blob([out.xml], { type: 'application/xml' }),
        'beat-frame-' + presetId + '.xml');
      setStatus('XML ' + out.bpm + ' BPM terunduh: ' + out.layers + ' layer, ' +
        out.keyframes + ' keyframe. Ganti Image 1 sampai 3 dengan foto kamu.');
      toast('XML terunduh');
    } catch (e) {
      setStatus(e.message, true);
    }
  });

  refreshExportLabel();
  requestAnimationFrame(loop);

  // Kait uji headless: mengganti foto dan membaca frame tanpa klik UI.
  window.__beatFrame = {
    drawFrame: drawFrame, slots: slots, sample: B.sample,
    setPreset: function (id) { presetId = id; },
    pickMime: pickMime
  };
})();
