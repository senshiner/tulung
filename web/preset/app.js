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
    var btn = document.createElement('label');
    btn.className = 'preset-btn';
    var radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'preset';
    radio.value = preset.id;
    radio.checked = preset.id === current;
    btn.appendChild(radio);
    btn.appendChild(document.createTextNode(preset.name));
    radio.addEventListener('change', function () {
      current = preset.id;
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
    ctx.fillStyle = '#2A2438';
    ctx.fillRect(0, 0, w, h);

    var a = frame.accent;
    ctx.save();
    ctx.globalAlpha = Math.min(1, Math.max(0, a.opacity));
    ctx.translate(w / 2 + a.dx * w, h / 2 + a.dy * h);
    ctx.scale(a.scale, a.scale);
    ctx.fillStyle = '#3B3355';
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
    ctx.fillStyle = '#EDE6DA';
    roundRect(-cardW / 2, -cardH / 2, cardW, cardH, cardH * 0.16);
    ctx.fill();
    var text = $('text').value.trim() || 'Teks kamu';
    var fontSize = cardH * 0.34;
    ctx.fillStyle = '#26222E';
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

  var scrubbing = false;
  function loop(now) {
    var t = playing
      ? ((now - startAt) / (duration() * 1000)) % 1
      : pausedAt;
    draw(t);
    if (!scrubbing) {
      $('scrub').value = Math.round(t * 1000);
      $('scrub-out').textContent = (t * duration()).toFixed(1) + ' sec';
    }
    requestAnimationFrame(loop);
  }
  $('scrub').addEventListener('pointerdown', function () { scrubbing = true; });
  window.addEventListener('pointerup', function () { scrubbing = false; });
  $('scrub').addEventListener('input', function () {
    pausedAt = Number(this.value) / 1000;
    playing = false;
    $('play-btn').textContent = 'Play';
    $('scrub-out').textContent = (pausedAt * duration()).toFixed(1) + ' sec';
  });

  $('play-btn').textContent = playing ? 'Pause' : 'Play';
  $('play-btn').addEventListener('click', function () {
    if (playing) {
      pausedAt = ((performance.now() - startAt) / (duration() * 1000)) % 1;
      playing = false;
      this.textContent = 'Play';
    } else {
      startAt = performance.now() - pausedAt * duration() * 1000;
      playing = true;
      this.textContent = 'Pause';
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
