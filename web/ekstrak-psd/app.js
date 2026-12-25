(function () {
  var MAX_BYTES = 64 * 1024 * 1024;
  var file = document.getElementById('file');
  var drop = document.getElementById('drop');
  var status = document.getElementById('status');
  var toast = document.getElementById('toast');
  var clear = document.getElementById('clear');
  var downloadAll = document.getElementById('download-all');
  var layersBox = document.getElementById('layers');
  var layerList = document.getElementById('layer-list');
  var stats = document.getElementById('stats');
  var layers = [];
  var baseName = 'tulung';

  function say(msg, err) {
    status.textContent = msg;
    status.className = 'status' + (err ? ' err' : '');
  }
  function showToast(msg) {
    toast.textContent = msg;
    toast.classList.add('show');
    setTimeout(function () { toast.classList.remove('show'); }, 2200);
  }
  function safeName(name, fallback) {
    var clean = String(name || '').replace(/[\\/:*?"<>|]/g, '-').trim();
    return clean || fallback;
  }
  function checkHeader(buffer) {
    var view = new DataView(buffer);
    if (buffer.byteLength < 26 ||
        view.getUint8(0) !== 0x38 || view.getUint8(1) !== 0x42 ||
        view.getUint8(2) !== 0x50 || view.getUint8(3) !== 0x53) {
      throw new Error('File tidak terbaca. Pakai file PSD.');
    }
    if (view.getUint16(4) !== 1) {
      throw new Error('File tidak terbaca. Pakai PSD, bukan PSB.');
    }
    if (view.getUint16(22) !== 8 || view.getUint16(24) !== 3) {
      throw new Error('PSD belum didukung. Pakai RGB 8-bit.');
    }
  }
  function collect(children, prefix, out, parentHidden) {
    (children || []).forEach(function (layer) {
      var name = safeName(layer.name, 'layer');
      if (layer.children && layer.children.length) {
        collect(layer.children, prefix ? prefix + '-' + name : name, out, parentHidden || !!layer.hidden);
      } else if (layer.canvas && layer.canvas.width > 0 && layer.canvas.height > 0) {
        out.push({
          name: prefix ? prefix + '-' + name : name,
          canvas: layer.canvas,
          hidden: parentHidden || !!layer.hidden,
          left: layer.left || 0,
          top: layer.top || 0
        });
      }
    });
    return out;
  }
  function uniqueNames(list) {
    var used = {};
    list.forEach(function (layer, i) {
      var base = safeName(layer.name, 'layer-' + (i + 1)).slice(0, 180);
      var name = base;
      var n = 2;
      while (used[name.toLowerCase()]) { name = base + '-' + n; n += 1; }
      used[name.toLowerCase()] = true;
      layer.fileName = name + '.png';
    });
  }
  function canvasBlob(canvas) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (blob) {
        if (blob) resolve(blob);
        else reject(new Error('PNG gagal dibuat. Coba lagi.'));
      }, 'image/png');
    });
  }
  function saveBlob(blob, name) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
  }
  function render(psd) {
    layerList.textContent = '';
    layers.forEach(function (layer) {
      var row = document.createElement('div');
      row.className = 'layer';
      var thumb = document.createElement('span');
      thumb.className = 'thumb';
      var mini = document.createElement('canvas');
      var scale = Math.min(56 / layer.canvas.width, 56 / layer.canvas.height, 1);
      mini.width = Math.max(1, Math.round(layer.canvas.width * scale));
      mini.height = Math.max(1, Math.round(layer.canvas.height * scale));
      mini.getContext('2d').drawImage(layer.canvas, 0, 0, mini.width, mini.height);
      thumb.appendChild(mini);
      var info = document.createElement('span');
      info.className = 'info';
      var name = document.createElement('div');
      name.className = 'name';
      name.textContent = layer.name;
      name.title = layer.name;
      var meta = document.createElement('div');
      meta.className = 'meta';
      meta.textContent = layer.canvas.width + ' x ' + layer.canvas.height +
        (layer.hidden ? ' · tersembunyi' : '');
      info.appendChild(name);
      info.appendChild(meta);
      var btn = document.createElement('button');
      btn.className = 'ghost';
      btn.type = 'button';
      btn.textContent = 'Download';
      btn.addEventListener('click', function () {
        canvasBlob(layer.canvas).then(function (blob) {
          saveBlob(blob, layer.fileName);
          say('PNG siap diunduh.');
          showToast('PNG siap diunduh.');
        }).catch(function (e) { say(e.message, true); });
      });
      row.appendChild(thumb);
      row.appendChild(info);
      row.appendChild(btn);
      layerList.appendChild(row);
    });
    document.getElementById('st-layer').textContent = layers.length;
    document.getElementById('st-size').textContent = psd.width + 'x' + psd.height;
    stats.style.display = 'flex';
    layersBox.style.display = 'block';
    downloadAll.disabled = layers.length === 0;
    clear.hidden = false;
  }
  function reset() {
    layers = [];
    layerList.textContent = '';
    stats.style.display = 'none';
    layersBox.style.display = 'none';
    downloadAll.disabled = true;
    clear.hidden = true;
    say('Belum ada PSD.');
  }
  function load(f) {
    if (!f) return;
    reset();
    if (!/\.psd$/i.test(f.name)) {
      say('File tidak terbaca. Pakai file PSD.', true);
      return;
    }
    if (f.size > MAX_BYTES) {
      say('File terlalu besar. Maks 64 MiB.', true);
      return;
    }
    baseName = safeName(f.name.replace(/\.psd$/i, ''), 'tulung');
    say('Membaca PSD.');
    f.arrayBuffer().then(function (buffer) {
      checkHeader(buffer);
      var psd = agPsd.readPsd(buffer, {
        skipCompositeImageData: true,
        skipThumbnail: true
      });
      layers = collect(psd.children, '', []);
      if (!layers.length) {
        throw new Error('Tidak ada layer gambar di PSD ini.');
      }
      uniqueNames(layers);
      render(psd);
      say(layers.length + ' layer siap diunduh.');
    }).catch(function (e) {
      reset();
      say(e && e.message ? e.message : 'File tidak terbaca. Pakai PSD RGB 8-bit.', true);
    });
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
    var central = [];
    var offset = 0;
    files.forEach(function (entry) {
      var name = encoder.encode(entry.name);
      var crc = crc32(entry.bytes);
      var local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(6, 0x0800, true);
      local.setUint32(14, crc, true);
      local.setUint32(18, entry.bytes.length, true);
      local.setUint32(22, entry.bytes.length, true);
      local.setUint16(26, name.length, true);
      chunks.push(new Uint8Array(local.buffer), name, entry.bytes);

      var dir = new DataView(new ArrayBuffer(46));
      dir.setUint32(0, 0x02014b50, true);
      dir.setUint16(4, 20, true);
      dir.setUint16(6, 20, true);
      dir.setUint16(8, 0x0800, true);
      dir.setUint32(16, crc, true);
      dir.setUint32(20, entry.bytes.length, true);
      dir.setUint32(24, entry.bytes.length, true);
      dir.setUint16(28, name.length, true);
      dir.setUint32(42, offset, true);
      central.push(new Uint8Array(dir.buffer), name);
      offset += 30 + name.length + entry.bytes.length;
    });
    var centralSize = central.reduce(function (sum, part) { return sum + part.length; }, 0);
    var end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, centralSize, true);
    end.setUint32(16, offset, true);
    return new Blob(chunks.concat(central, [new Uint8Array(end.buffer)]),
      { type: 'application/zip' });
  }

  document.getElementById('pick').addEventListener('click', function () { file.click(); });
  file.addEventListener('change', function () { load(file.files[0]); file.value = ''; });
  ['dragover', 'dragenter'].forEach(function (ev) {
    drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('over'); });
  });
  ['dragleave', 'drop'].forEach(function (ev) {
    drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('over'); });
  });
  drop.addEventListener('drop', function (e) { load(e.dataTransfer.files[0]); });
  clear.addEventListener('click', reset);
  downloadAll.addEventListener('click', function () {
    if (!layers.length) return;
    downloadAll.disabled = true;
    say('Membuat ZIP.');
    Promise.all(layers.map(function (layer) {
      return canvasBlob(layer.canvas)
        .then(function (blob) { return blob.arrayBuffer(); })
        .then(function (buffer) {
          return { name: layer.fileName, bytes: new Uint8Array(buffer) };
        });
    })).then(function (files) {
      saveBlob(zipStore(files), baseName + '-layers.zip');
      say('ZIP siap diunduh.');
      showToast('ZIP siap diunduh.');
    }).catch(function (e) {
      say(e.message, true);
    }).then(function () {
      downloadAll.disabled = layers.length === 0;
    });
  });
})();
