// Preset: pratinjau animasi di canvas, ekspor XML dari preset.js.
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var list = $('preset-list'), status = $('status'), canvas = $('preview');
  var ctx = canvas.getContext('2d');
  var current = 'zoom-beat';
  var playing = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var startAt = performance.now(), pausedAt = 0.65, toastTimer = null;

  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2600);
  }
  function say(msg, error) {
    status.textContent = msg;
    status.classList.toggle('error', !!error);
  }
  function canvasSize() {
    var parts = $('canvas-size').value.split('x').map(Number);
    return { width: parts[0], height: parts[1] };
  }
  function duration() { return Number($('duration').value); }

  TulungPreset.PRESETS.forEach(function (preset) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'preset-btn';
    btn.textContent = preset.name;
    btn.dataset.preset = preset.id;
    btn.setAttribute('aria-pressed', preset.id === current ? 'true' : 'false');
    btn.addEventListener('click', function () {
      current = preset.id;
      list.querySelectorAll('.preset-btn').forEach(function (b) {
        b.setAttribute('aria-pressed', b.dataset.preset === current ? 'true' : 'false');
      });
      startAt = performance.now();
      say(preset.desc);
    });
    list.appendChild(btn);
  });

  function fitCanvas() {
    var size = canvasSize();
    var scale = 540 / Math.max(size.width, size.height);
    canvas.width = Math.round(size.width * scale);
    canvas.height = Math.round(size.height * scale);
    canvas.style.width = canvas.width + 'px';
    canvas.style.height = canvas.height + 'px';
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function draw(t) {
    var w = canvas.width, h = canvas.height, unit = Math.min(w, h);
    var frame = TulungPreset.sample(current, t);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#221e31';
    ctx.fillRect(0, 0, w, h);

    var a = frame.accent;
    ctx.save();
    ctx.globalAlpha = Math.min(1, Math.max(0, a.opacity));
    ctx.translate(w / 2 + a.dx * w, h / 2 + a.dy * h);
    ctx.scale(a.scale, a.scale);
    ctx.fillStyle = '#6C4CF1';
    ctx.beginPath();
    ctx.arc(0, 0, unit * 0.17, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    var m = frame.main;
    var cardW = Math.min(w * 0.78, h * 0.95), cardH = cardW * 0.42;
    ctx.save();
    ctx.globalAlpha = Math.min(1, Math.max(0, m.opacity));
    ctx.translate(w / 2 + m.dx * w, h / 2 + m.dy * h);
    ctx.rotate(m.rotation * Math.PI / 180);
    ctx.scale(m.scale, m.scale);
    ctx.fillStyle = '#F4EFE5';
    roundRect(-cardW / 2, -cardH / 2, cardW, cardH, cardH * 0.16);
    ctx.fill();
    var text = $('text').value.trim() || 'Teks kamu';
    var fontSize = cardH * 0.34;
    ctx.fillStyle = '#17151F';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    do {
      ctx.font = '800 ' + fontSize + 'px system-ui, sans-serif';
      if (ctx.measureText(text).width <= cardW * 0.86 || fontSize <= 10) break;
      fontSize *= 0.92;
    } while (fontSize > 10);
    ctx.fillText(text, 0, 2);
    ctx.restore();
  }

  function loop(now) {
    var t = playing
      ? ((now - startAt) / (duration() * 1000)) % 1
      : pausedAt;
    draw(t);
    requestAnimationFrame(loop);
  }

  $('play-btn').textContent = playing ? 'Jeda' : 'Putar';
  $('play-btn').addEventListener('click', function () {
    if (playing) {
      pausedAt = ((performance.now() - startAt) / (duration() * 1000)) % 1;
      playing = false;
      this.textContent = 'Putar';
    } else {
      startAt = performance.now() - pausedAt * duration() * 1000;
      playing = true;
      this.textContent = 'Jeda';
    }
  });
  $('canvas-size').addEventListener('change', fitCanvas);
  $('duration').addEventListener('change', function () { startAt = performance.now(); });

  $('export-btn').addEventListener('click', function () {
    try {
      var size = canvasSize();
      var result = TulungPreset.generate({
        preset: current,
        text: $('text').value,
        width: size.width,
        height: size.height,
        duration: duration()
      });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([result.xml], { type: 'text/xml' }));
      a.download = 'preset-' + current + '.xml';
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
      say('XML siap diunduh.');
      toast('XML siap diunduh.');
    } catch (err) {
      say(err && err.message ? err.message : 'Ekspor gagal. Coba lagi.', true);
    }
  });

  fitCanvas();
  requestAnimationFrame(loop);
})();
