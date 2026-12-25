// Vector Editor: edit path SVG hasil trace, semua di browser.
(function () {
  'use strict';

  var MAX_BYTES = 10 * 1024 * 1024;
  var MAX_UNDO = 50;
  var DANGEROUS_TAGS = {
    script: 1, foreignobject: 1, iframe: 1, object: 1, embed: 1, link: 1,
    meta: 1, base: 1, form: 1, input: 1, button: 1, textarea: 1, select: 1,
    audio: 1, video: 1, source: 1, track: 1, animate: 1, animatetransform: 1,
    animatemotion: 1, set: 1, handler: 1, listener: 1
  };
  var SAFE_STYLE_PROPS = {
    fill: 1, stroke: 1, opacity: 1, 'fill-opacity': 1, 'stroke-opacity': 1,
    'stroke-width': 1, 'stroke-linecap': 1, 'stroke-linejoin': 1,
    'fill-rule': 1, 'clip-rule': 1, visibility: 1, display: 1
  };

  var fileInput = document.getElementById('file-input');
  var drop = document.getElementById('drop');
  var canvas = document.getElementById('canvas');
  var stats = document.getElementById('stats');
  var panel = document.getElementById('panel');
  var pathList = document.getElementById('path-list');
  var selectedName = document.getElementById('selected-name');
  var colorInput = document.getElementById('color-input');
  var deleteBtn = document.getElementById('delete-btn');
  var undoBtn = document.getElementById('undo-btn');
  var clearBtn = document.getElementById('clear-btn');
  var exportSvgBtn = document.getElementById('export-svg-btn');
  var exportXmlBtn = document.getElementById('export-xml-btn');
  var status = document.getElementById('status');
  var toast = document.getElementById('toast');

  var svgRoot = null;
  var paths = [];
  var selected = -1;
  var undoStack = [];
  var fileName = 'tulung';
  var pendingColorSnapshot = null;
  var toastTimer = null;

  function say(msg, isError) {
    status.textContent = msg;
    status.className = 'status-line' + (isError ? ' error' : '');
  }

  function showToast(msg) {
    toast.textContent = msg;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toast.classList.remove('show'); }, 2200);
  }

  function rgbToHex(r, g, b) {
    return '#' + [r, g, b].map(function (v) {
      return Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
    }).join('');
  }

  // Warna fill path sebagai hex, atau '' untuk none/gradasi.
  function fillHex(path) {
    var fill = (path.getAttribute('fill') || '').trim().toLowerCase();
    if (!fill || fill === 'none' || fill === 'transparent') return '';
    if (/^#[0-9a-f]{6}$/.test(fill)) return fill;
    if (/^#[0-9a-f]{3}$/.test(fill)) {
      return '#' + fill.slice(1).split('').map(function (c) { return c + c; }).join('');
    }
    var rgb = fill.match(/^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/);
    if (rgb) return rgbToHex(+rgb[1], +rgb[2], +rgb[3]);
    return '';
  }

  function colorNameId(hex) {
    var r = parseInt(hex.slice(1, 3), 16);
    var g = parseInt(hex.slice(3, 5), 16);
    var b = parseInt(hex.slice(5, 7), 16);
    var max = Math.max(r, g, b), min = Math.min(r, g, b);
    if (max < 40) return 'Hitam';
    if (min > 220) return 'Putih';
    var d = max - min;
    if (d < 22) return 'Abu';
    if (r > 180 && g > 110 && r > g && g > b && r - b > 35 && r - b < 115) return 'Krem';
    var hue;
    if (max === r) hue = ((g - b) / d) % 6;
    else if (max === g) hue = (b - r) / d + 2;
    else hue = (r - g) / d + 4;
    hue *= 60;
    if (hue < 0) hue += 360;
    if (hue < 15 || hue >= 345) return max > 170 && g > 90 ? 'Merah muda' : 'Merah';
    if (hue < 42) return max < 150 ? 'Cokelat' : 'Oranye';
    if (hue < 72) return 'Kuning';
    if (hue < 175) return 'Hijau';
    if (hue < 252) return 'Biru';
    if (hue < 322) return 'Ungu';
    return 'Merah muda';
  }

  function pathInfo(path) {
    var fill = (path.getAttribute('fill') || '').trim().toLowerCase();
    if (fill.indexOf('url(') === 0) return { base: 'Gradasi', hex: '', text: 'gradasi' };
    var hex = fillHex(path);
    if (!hex) return { base: 'Tanpa isi', hex: '', text: 'none' };
    return { base: colorNameId(hex), hex: hex, text: hex };
  }

  function pathNames() {
    var infos = paths.map(pathInfo);
    var totals = {}, seen = {};
    infos.forEach(function (info) { totals[info.base] = (totals[info.base] || 0) + 1; });
    return infos.map(function (info) {
      seen[info.base] = (seen[info.base] || 0) + 1;
      return {
        name: totals[info.base] > 1 ? info.base + ' ' + seen[info.base] : info.base,
        hex: info.hex,
        text: info.text
      };
    });
  }

  function cleanStyle(styleText) {
    var kept = [];
    styleText.split(';').forEach(function (decl) {
      var idx = decl.indexOf(':');
      if (idx < 0) return;
      var prop = decl.slice(0, idx).trim().toLowerCase();
      var value = decl.slice(idx + 1).trim();
      if (!SAFE_STYLE_PROPS[prop]) return;
      if (/url\s*\(|expression|javascript:|[<>]/i.test(value)) return;
      kept.push(prop + ':' + value);
    });
    return kept.join(';');
  }

  // Buang script, event handler, dan href berbahaya sebelum SVG masuk halaman.
  function sanitize(root) {
    var elements = [root].concat(Array.prototype.slice.call(root.querySelectorAll('*')));
    elements.forEach(function (el) {
      var tag = el.localName ? el.localName.toLowerCase() : '';
      if (DANGEROUS_TAGS[tag]) { el.remove(); return; }
      if (tag === 'style') {
        // <style> dibuang sesudah fill terbaca; cegah request eksternal dulu.
        el.textContent = el.textContent
          .replace(/@import[^;]+;/gi, '')
          .replace(/url\s*\([^)]*\)/gi, 'none');
      }
      if (tag === 'image' || tag === 'use') {
        var ref = (el.getAttribute('href') || el.getAttribute('xlink:href') || '').trim();
        var okRef = ref.charAt(0) === '#' ||
          (tag === 'image' && /^data:image\//i.test(ref));
        if (!okRef) { el.remove(); return; }
      }
      Array.prototype.slice.call(el.attributes || []).forEach(function (attr) {
        var name = attr.name.toLowerCase();
        var value = attr.value.trim();
        if (name.indexOf('on') === 0) { el.removeAttribute(attr.name); return; }
        if (name === 'formaction' || name === 'action' || name === 'poster' ||
            name === 'background' || name === 'ping' || name === 'manifest') {
          el.removeAttribute(attr.name); return;
        }
        if (name === 'href' || name === 'xlink:href') {
          var ok = value.charAt(0) === '#' ||
            (tag === 'image' && /^data:image\//i.test(value));
          if (!ok) el.removeAttribute(attr.name);
          return;
        }
        if (name === 'style') {
          var cleaned = cleanStyle(attr.value);
          if (cleaned) el.setAttribute('style', cleaned);
          else el.removeAttribute('style');
          return;
        }
        if (/^javascript:/i.test(value) || /^data:text\/html/i.test(value) ||
            /url\s*\(\s*['"]?(?!#)/i.test(value)) {
          el.removeAttribute(attr.name);
        }
      });
    });
  }

  function parseSvg(text) {
    var doc = new DOMParser().parseFromString(text, 'image/svg+xml');
    if (doc.querySelector('parsererror') || !doc.documentElement ||
        doc.documentElement.localName !== 'svg') {
      throw new Error('File tidak terbaca. Pakai file SVG.');
    }
    return doc.documentElement;
  }

  // Fill dari CSS/inherit ditulis jadi atribut, lalu <style> dibuang.
  function normalizeFills(root) {
    var holder = document.createElement('div');
    holder.style.cssText = 'position:absolute;left:-99999px;top:0;visibility:hidden';
    holder.appendChild(root);
    document.body.appendChild(holder);
    try {
      root.querySelectorAll('path').forEach(function (path) {
        var fill = (path.getAttribute('fill') || '').trim().toLowerCase();
        if (fill.indexOf('url(') === 0) return;
        var computed = window.getComputedStyle(path).fill;
        if (!computed || computed === 'none' || computed === 'transparent') {
          path.setAttribute('fill', 'none');
        } else {
          var rgb = computed.match(/^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/);
          if (rgb) path.setAttribute('fill', rgbToHex(+rgb[1], +rgb[2], +rgb[3]));
        }
        var style = path.getAttribute('style');
        if (style) {
          var rest = style.split(';').filter(function (decl) {
            return decl.split(':')[0].trim().toLowerCase() !== 'fill';
          }).join(';');
          if (rest) path.setAttribute('style', rest);
          else path.removeAttribute('style');
        }
      });
    } finally {
      root.querySelectorAll('style').forEach(function (el) { el.remove(); });
      holder.remove();
    }
  }

  function serialize() {
    var clone = svgRoot.cloneNode(true);
    clone.querySelectorAll('[data-selected]').forEach(function (el) {
      el.removeAttribute('data-selected');
    });
    clone.removeAttribute('data-selected');
    if (!clone.getAttribute('xmlns')) {
      clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    }
    return new XMLSerializer().serializeToString(clone);
  }

  function refresh() {
    paths = svgRoot ? Array.prototype.slice.call(svgRoot.querySelectorAll('path')) : [];
    if (selected >= paths.length) selected = paths.length - 1;
    var names = pathNames();
    var colors = {};
    names.forEach(function (n) { if (n.hex) colors[n.hex] = 1; });
    document.getElementById('stat-path').textContent = paths.length;
    document.getElementById('stat-color').textContent = Object.keys(colors).length;

    var scrollTop = pathList.scrollTop;
    pathList.textContent = '';
    var frag = document.createDocumentFragment();
    names.forEach(function (info, i) {
      var li = document.createElement('li');
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'path-item';
      btn.dataset.index = i;
      btn.setAttribute('aria-pressed', i === selected ? 'true' : 'false');
      var swatch = document.createElement('span');
      swatch.className = 'swatch';
      swatch.style.background = info.hex ||
        'repeating-conic-gradient(#4a4468 0% 25%,#221e31 0% 50%) 0 0/10px 10px';
      var name = document.createElement('span');
      name.className = 'path-name';
      name.textContent = info.name;
      var hex = document.createElement('span');
      hex.className = 'path-hex';
      hex.textContent = info.text;
      btn.appendChild(swatch);
      btn.appendChild(name);
      btn.appendChild(hex);
      li.appendChild(btn);
      frag.appendChild(li);
    });
    pathList.appendChild(frag);
    pathList.scrollTop = scrollTop;

    paths.forEach(function (path, i) {
      if (i === selected) path.setAttribute('data-selected', 'true');
      else path.removeAttribute('data-selected');
    });

    var hasSelection = selected >= 0 && paths[selected];
    colorInput.disabled = !hasSelection;
    deleteBtn.disabled = !hasSelection;
    undoBtn.disabled = undoStack.length === 0;
    exportSvgBtn.disabled = paths.length === 0;
    exportXmlBtn.disabled = paths.length === 0;
    if (hasSelection) {
      var info = names[selected];
      selectedName.textContent = 'Terpilih: ' + info.name + ' (' + info.text + ').';
      if (info.hex) colorInput.value = info.hex;
    } else {
      selectedName.textContent = paths.length ? 'Pilih path dulu.' : 'Semua path terhapus.';
    }
  }

  function select(i) {
    if (i < 0 || i >= paths.length) return;
    selected = i;
    refresh();
  }

  function pushUndo(snapshot) {
    undoStack.push(snapshot);
    if (undoStack.length > MAX_UNDO) undoStack.shift();
  }

  function clearAll(msg, isError) {
    svgRoot = null;
    paths = [];
    selected = -1;
    undoStack = [];
    pendingColorSnapshot = null;
    canvas.textContent = '';
    var empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = 'Belum ada SVG.';
    canvas.appendChild(empty);
    stats.hidden = true;
    panel.hidden = true;
    pathList.textContent = '';
    clearBtn.disabled = true;
    exportSvgBtn.disabled = true;
    exportXmlBtn.disabled = true;
    toast.classList.remove('show');
    say(msg, isError);
  }

  function mount(root) {
    svgRoot = root;
    canvas.textContent = '';
    canvas.appendChild(root);
    stats.hidden = false;
    panel.hidden = false;
    clearBtn.disabled = false;
    refresh();
  }

  function load(file) {
    if (!file) return;
    clearAll('Membaca file…');
    if (!/\.svg$/i.test(file.name) && file.type !== 'image/svg+xml') {
      clearAll('File tidak terbaca. Pakai file SVG.', true);
      return;
    }
    if (file.size > MAX_BYTES) {
      clearAll('File terlalu besar. Maksimal 10 MB.', true);
      return;
    }
    fileName = file.name.replace(/\.svg$/i, '') || 'tulung';
    file.text().then(function (text) {
      try {
        var root = parseSvg(text);
        sanitize(root);
        if (!root.querySelector('path')) {
          throw new Error('Tidak ada path di SVG ini.');
        }
        if (!root.getAttribute('viewBox')) {
          var w = parseFloat(root.getAttribute('width'));
          var h = parseFloat(root.getAttribute('height'));
          if (!(w > 0) || !(h > 0)) throw new Error('Ukuran SVG tidak terbaca.');
          root.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
        }
        root.removeAttribute('width');
        root.removeAttribute('height');
        root.setAttribute('role', 'img');
        root.setAttribute('aria-label', 'Pratinjau SVG');
        normalizeFills(root);
        mount(root);
        say(paths.length + ' path siap diedit.');
      } catch (e) {
        clearAll(e.message, true);
      }
    }).catch(function () {
      clearAll('File tidak terbaca. Pakai file SVG.', true);
    });
  }

  function download(blob, name) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
  }

  document.getElementById('pick-btn').addEventListener('click', function () {
    fileInput.click();
  });
  fileInput.addEventListener('change', function () {
    load(fileInput.files[0]);
    fileInput.value = '';
  });
  clearBtn.addEventListener('click', function () {
    clearAll('Belum ada SVG.');
  });
  ['dragenter', 'dragover'].forEach(function (ev) {
    drop.addEventListener(ev, function (e) {
      e.preventDefault();
      drop.classList.add('drag');
    });
  });
  ['dragleave', 'drop'].forEach(function (ev) {
    drop.addEventListener(ev, function (e) {
      e.preventDefault();
      drop.classList.remove('drag');
    });
  });
  drop.addEventListener('drop', function (e) {
    load(e.dataTransfer.files[0]);
  });
  document.addEventListener('dragover', function (e) { e.preventDefault(); });
  document.addEventListener('drop', function (e) { e.preventDefault(); });

  pathList.addEventListener('click', function (e) {
    var btn = e.target.closest('.path-item');
    if (btn) select(Number(btn.dataset.index));
  });
  canvas.addEventListener('click', function (e) {
    if (!svgRoot) return;
    var path = e.target.closest ? e.target.closest('path') : null;
    if (path && svgRoot.contains(path)) select(paths.indexOf(path));
  });

  colorInput.addEventListener('focus', function () {
    if (svgRoot && !pendingColorSnapshot) pendingColorSnapshot = serialize();
  });
  colorInput.addEventListener('input', function () {
    if (!paths[selected]) return;
    if (!pendingColorSnapshot) pendingColorSnapshot = serialize();
    paths[selected].setAttribute('fill', colorInput.value);
    refresh();
  });
  colorInput.addEventListener('change', function () {
    if (pendingColorSnapshot && svgRoot && serialize() !== pendingColorSnapshot) {
      pushUndo(pendingColorSnapshot);
      say('Warna diubah.');
    }
    pendingColorSnapshot = null;
    refresh();
  });

  deleteBtn.addEventListener('click', function () {
    if (!paths[selected]) return;
    pushUndo(serialize());
    paths[selected].remove();
    refresh();
    say(paths.length ? 'Path dihapus. Sisa ' + paths.length + ' path.'
      : 'Semua path terhapus. Undo untuk kembali.');
  });

  function undo() {
    if (!undoStack.length) return;
    var snapshot = undoStack.pop();
    var keepSelected = selected;
    var root = parseSvg(snapshot);
    selected = keepSelected;
    mount(root);
    say('Perubahan dibatalkan.');
  }
  undoBtn.addEventListener('click', undo);
  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      undo();
    }
  });

  exportSvgBtn.addEventListener('click', function () {
    if (!svgRoot || !paths.length) return;
    var text = '<?xml version="1.0" encoding="UTF-8"?>\n' + serialize() + '\n';
    download(new Blob([text], { type: 'image/svg+xml' }), fileName + '-edit.svg');
    say('SVG siap diunduh.');
    showToast('SVG siap diunduh.');
  });

  exportXmlBtn.addEventListener('click', function () {
    if (!svgRoot || !paths.length) return;
    if (!window.TulungXml) {
      say('Converter XML tidak termuat.', true);
      return;
    }
    try {
      var result = window.TulungXml.convert(serialize(), { title: fileName });
      download(new Blob([result.xml], { type: 'text/xml' }), fileName + '.xml');
      say('XML siap diunduh. ' + result.layers + ' layer.');
      showToast('XML siap diunduh.');
    } catch (e) {
      say(e.message, true);
    }
  });
})();
