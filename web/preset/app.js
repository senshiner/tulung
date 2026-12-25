// Preset: pratinjau animasi di canvas, ekspor XML dari preset.js.
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var list = $('preset-list'), status = $('status'), canvas = $('preview');
  var ctx = canvas.getContext('2d');
  var current = 'zoom-beat';
  var content = 'both';
  var fitMode = 'contain';
  var imageTransparent = false;
  var imageEl = null, imageUrl = null;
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
    var cardW = Math.min(w * 0.78, h * 0.95);
    var cardH = cardW * (content === 'text' ? 0.42 : content === 'image' ? 0.78 : 0.92);
    ctx.save();
    ctx.globalAlpha = Math.min(1, Math.max(0, m.opacity));
    ctx.translate(w / 2 + m.dx * w, h / 2 + m.dy * h);
    ctx.rotate(m.rotation * Math.PI / 180);
    ctx.scale(m.scale, m.scale);
    ctx.fillStyle = content === 'text' ? '#EDE6DA'
      : imageTransparent ? '#2A2438' : '#E3DEE8';
    roundRect(-cardW / 2, -cardH / 2, cardW, cardH, cardH * 0.08);
    ctx.fill();
    if (content !== 'text') {
      ctx.save();
      roundRect(-cardW / 2, -cardH / 2, cardW, cardH, cardH * 0.08);
      ctx.clip();
      if (imageEl) {
        if (imageTransparent) {
          var sq = Math.max(8, cardW / 18);
          for (var yy = -cardH / 2; yy < cardH / 2; yy += sq) {
            for (var xx = -cardW / 2; xx < cardW / 2; xx += sq) {
              var odd = (Math.round((xx + cardW / 2) / sq) +
                Math.round((yy + cardH / 2) / sq)) % 2;
              ctx.fillStyle = odd ? '#2A2438' : '#453B63';
              ctx.fillRect(xx, yy, sq, sq);
            }
          }
        }
        var fitScale = fitMode === 'cover'
          ? Math.max(cardW / imageEl.naturalWidth, cardH / imageEl.naturalHeight)
          : Math.min(cardW / imageEl.naturalWidth, cardH / imageEl.naturalHeight);
        var iw = imageEl.naturalWidth * fitScale, ih = imageEl.naturalHeight * fitScale;
        ctx.drawImage(imageEl, -iw / 2, -ih / 2, iw, ih);
      } else {
        ctx.fillStyle = '#655E70';
        ctx.font = '700 ' + Math.max(13, cardW * 0.055) + 'px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('Image', 0, content === 'both' ? -cardH * 0.14 : 0);
      }
      ctx.restore();
    }
    if (content !== 'image') {
      var text = $('text').value.trim() || 'Teks kamu';
      var textY = content === 'both' ? cardH * 0.36 : 2;
      if (content === 'both') {
        ctx.fillStyle = '#EDE6DA';
        roundRect(-cardW * 0.44, textY - cardH * 0.09, cardW * 0.88, cardH * 0.18,
          cardH * 0.05);
        ctx.fill();
      }
      var fontSize = cardH * (content === 'both' ? 0.11 : 0.34);
      ctx.fillStyle = '#26222E';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      do {
        ctx.font = '800 ' + fontSize + 'px system-ui, sans-serif';
        if (ctx.measureText(text).width <= cardW * 0.8 || fontSize <= 10) break;
        fontSize *= 0.92;
      } while (fontSize > 10);
      ctx.fillText(text, 0, textY);
    }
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
  document.querySelectorAll('input[name="content"]').forEach(function (radio) {
    radio.addEventListener('change', function () {
      content = this.value;
      $('image-field').hidden = content === 'text';
      $('text-field').hidden = content === 'image';
      say(content === 'text' ? 'Preset teks siap diekspor.'
        : 'Preset gambar siap diekspor.');
    });
  });
  $('image-input').addEventListener('change', function () {
    var file = this.files && this.files[0];
    this.value = '';
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type) &&
        !/\.(png|jpe?g|webp)$/i.test(file.name)) {
      say('File tidak terbaca. Pakai PNG, JPG, atau WebP.', true);
      return;
    }
    var url = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function () {
      if (imageUrl) URL.revokeObjectURL(imageUrl);
      imageUrl = url;
      imageEl = img;
      imageTransparent = false;
      try {
        var probe = document.createElement('canvas');
        probe.width = Math.min(64, img.naturalWidth);
        probe.height = Math.max(1, Math.round(probe.width *
          img.naturalHeight / img.naturalWidth));
        var pctx = probe.getContext('2d');
        pctx.drawImage(img, 0, 0, probe.width, probe.height);
        var data = pctx.getImageData(0, 0, probe.width, probe.height).data;
        for (var i = 3; i < data.length; i += 4) {
          if (data[i] < 250) { imageTransparent = true; break; }
        }
      } catch (e) { imageTransparent = false; }
      if (imageTransparent) {
        fitMode = 'contain';
        document.querySelector('input[name="fit"][value="contain"]').checked = true;
      }
      $('image-name').textContent = file.name;
      $('remove-image').disabled = false;
      say(imageTransparent ? 'Gambar transparan tampil utuh, Contain aktif.' : 'Gambar masuk pratinjau.');
    };
    img.onerror = function () {
      URL.revokeObjectURL(url);
      say('Gambar rusak atau bukan gambar.', true);
    };
    img.src = url;
  });
  $('remove-image').addEventListener('click', function () {
    imageEl = null;
    imageTransparent = false;
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    imageUrl = null;
    $('image-name').textContent = 'Belum ada gambar.';
    this.disabled = true;
    say('Gambar dihapus dari pratinjau.');
  });

  document.querySelectorAll('input[name="fit"]').forEach(function (radio) {
    radio.addEventListener('change', function () { fitMode = this.value; });
  });
  $('canvas-size').addEventListener('change', fitCanvas);
  $('duration').addEventListener('change', function () { startAt = performance.now(); });

  $('export-btn').addEventListener('click', function () {
    try {
      var size = canvasSize();
      var result = TulungPreset.generate({
        preset: current,
        content: content,
        text: $('text').value,
        width: size.width,
        height: size.height,
        duration: duration(),
        fit: fitMode,
        imageWidth: imageEl ? imageEl.naturalWidth : 0,
        imageHeight: imageEl ? imageEl.naturalHeight : 0
      });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([result.xml], { type: 'text/xml' }));
      a.download = 'preset-' + current + '.xml';
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
      var msg = content === 'text' ? 'XML siap diunduh.'
        : 'XML siap. Ganti layer Image di Color & Fill.';
      say(msg);
      toast(msg);
    } catch (err) {
      say(err && err.message ? err.message : 'Ekspor gagal. Coba lagi.', true);
    }
  });

  fitCanvas();
  requestAnimationFrame(loop);
})();
