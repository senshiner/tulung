const ENDPOINT = 'https://tulung-web-zip.vercel.app/api/archive';
const urlInput = document.getElementById('url');
const archiveBtn = document.getElementById('archive');
const downloadBtn = document.getElementById('download');
const shareBtn = document.getElementById('share');
const resultEl = document.getElementById('result');
const fileNameEl = document.getElementById('file-name');
const metaEl = document.getElementById('meta');
const statusEl = document.getElementById('status');
const panelEl = document.getElementById('panel');
const panelStateEl = document.getElementById('panel-state');
const elapsedEl = document.getElementById('elapsed');
const logEl = document.getElementById('log');
const optRename = document.getElementById('opt-rename');
const optRemove = document.getElementById('opt-remove');
const optFlatten = document.getElementById('opt-flatten');
const contentsEl = document.getElementById('contents');
const contentsEmptyEl = document.getElementById('contents-empty');
let resultUrl = '';
let resultName = '';
let resultFile = null;
let timer = null;
let startedAt = 0;

function setStatus(msg, isError) {
  statusEl.textContent = msg;
  statusEl.classList.toggle('err', Boolean(isError));
}
function fmtSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
function elapsed() {
  return ((performance.now() - startedAt) / 1000).toFixed(1);
}
function logLine(text) {
  const li = document.createElement('li');
  const t = document.createElement('span');
  t.className = 't';
  t.textContent = `[${elapsed()}s] `;
  li.append(t, document.createTextNode(text));
  logEl.appendChild(li);
}
function startPanel() {
  panelEl.style.display = 'block';
  panelStateEl.textContent = 'PROCESSING';
  panelStateEl.className = 'panel-state';
  logEl.textContent = '';
  startedAt = performance.now();
  elapsedEl.textContent = '0.0s';
  clearInterval(timer);
  timer = setInterval(() => { elapsedEl.textContent = `${elapsed()}s`; }, 100);
}
function endPanel(state, cls) {
  clearInterval(timer);
  elapsedEl.textContent = `${elapsed()}s`;
  panelStateEl.textContent = state;
  panelStateEl.className = `panel-state ${cls}`;
}
function clearResult() {
  if (resultUrl) URL.revokeObjectURL(resultUrl);
  resultUrl = '';
  resultName = '';
  resultFile = null;
  resultEl.style.display = 'none';
  fileNameEl.textContent = '';
  metaEl.textContent = '';
  contentsEl.textContent = '';
  contentsEmptyEl.hidden = false;
}

function validUrl(raw) {
  let url = raw.trim();
  if (!url) return null;
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  let parsed;
  try { parsed = new URL(url); } catch { return false; }
  const host = parsed.hostname.toLowerCase();
  const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':');
  if (!isIp && host !== 'localhost' && !host.includes('.')) return false;
  return url;
}

function failWith(msg) {
  clearResult();
  setStatus('');
  startPanel();
  endPanel('FAILED', 'fail');
  logLine(msg);
  urlInput.focus();
}

async function archive() {
  const url = validUrl(urlInput.value);
  if (url === null) { failWith('Isi URL website dulu.'); return; }
  if (url === false) {
    failWith('URL tidak valid. Contoh: https://example.com');
    return;
  }
  archiveBtn.disabled = true;
  clearResult();
  setStatus('');
  startPanel();
  // Langkah di panel hanya yang benar-benar terjadi: kirim, tunggu server,
  // terima ZIP, selesai. Server mengerjakan ambil halaman, aset, dan kemas
  // dalam satu request, jadi tahap itu disebut apa adanya sebagai menunggu.
  logLine('Mengirim URL ke server…');
  try {
    const pending = fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url,
        renameAssets: optRename.checked,
        removeMedia: optRemove.checked,
        flatten: optFlatten.checked,
      }),
    });
    logLine('Server mengambil halaman dan asetnya…');
    const res = await pending;
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || 'Gagal mengarsipkan. Coba lagi.');
    }
    const blob = await res.blob();
    const assets = Number(res.headers.get('X-Asset-Count') || 0);
    const skipped = Number(res.headers.get('X-Skipped-Count') || 0);
    const failed = Number(res.headers.get('X-Failed-Count') || 0);
    const removed = Number(res.headers.get('X-Removed-Count') || 0);
    const stubCss = Number(res.headers.get('X-Stub-Css-Count') || 0);
    const disp = res.headers.get('Content-Disposition') || '';
    resultName = (disp.match(/filename="([^"]+)"/) || [])[1] || 'website.zip';
    resultUrl = URL.createObjectURL(blob);
    resultFile = new File([blob], resultName, { type: 'application/zip' });
    logLine(`ZIP diterima: ${assets} aset, ${fmtSize(blob.size)}.`);
    if (removed) logLine(`${removed} gambar/font dibuang.`);
    if (failed) logLine(`${failed} aset gagal diambil.`);
    if (skipped) logLine(`${skipped} aset dilewati karena batas arsip.`);
    if (stubCss) logLine(`${stubCss} file CSS dari situs kosong.`);
    endPanel('COMPLETED', 'done');
    logLine(`Selesai dalam ${elapsed()} detik.`);
    fileNameEl.textContent = resultName;
    const date = new Date().toLocaleDateString('id-ID',
      { day: 'numeric', month: 'long', year: 'numeric' });
    const meta = [`${date} · ${fmtSize(blob.size)} · ${assets} aset`];
    if (removed) meta.push(`${removed} gambar/font dibuang`);
    if (failed) meta.push(`${failed} gagal`);
    if (skipped) meta.push(`${skipped} dilewati`);
    metaEl.textContent = meta.join(' · ');
    let contents = [];
    try {
      contents = JSON.parse(decodeURIComponent(res.headers.get('X-Archive-Files') || '[]'));
    } catch { contents = []; }
    contentsEl.textContent = '';
    for (const f of contents) {
      const li = document.createElement('li');
      li.textContent = `${f.name} · ${fmtSize(f.size)}`;
      contentsEl.appendChild(li);
    }
    contentsEmptyEl.hidden = contents.length > 0;
    shareBtn.hidden = !(navigator.share && navigator.canShare &&
      navigator.canShare({ files: [resultFile] }));
    resultEl.style.display = 'block';
    setStatus('ZIP siap. Tekan Download ZIP untuk menyimpan.');
  } catch (e) {
    endPanel('FAILED', 'fail');
    logLine(e.message || 'Gagal mengarsipkan. Coba lagi.');
    setStatus('');
  } finally {
    archiveBtn.disabled = false;
  }
}

archiveBtn.addEventListener('click', archive);
downloadBtn.addEventListener('click', () => {
  if (!resultUrl) return;
  const a = document.createElement('a');
  a.href = resultUrl;
  a.download = resultName;
  document.body.appendChild(a);
  a.click();
  a.remove();
});
shareBtn.addEventListener('click', async () => {
  if (!resultFile) return;
  try {
    await navigator.share({ files: [resultFile], title: resultName });
  } catch (e) {
    if (e.name !== 'AbortError') setStatus('Berbagi gagal. Pakai Download ZIP.', true);
  }
});
urlInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') archive(); });
function onInputChange() { clearResult(); setStatus(''); panelEl.style.display = 'none'; }
urlInput.addEventListener('input', onInputChange);
for (const opt of [optRename, optRemove, optFlatten]) {
  opt.addEventListener('change', onInputChange);
}
