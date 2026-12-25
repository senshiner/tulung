const ENDPOINT = 'https://tulung-web-zip.vercel.app/api/archive';
const urlInput = document.getElementById('url');
const archiveBtn = document.getElementById('archive');
const downloadBtn = document.getElementById('download');
const resultEl = document.getElementById('result');
const fileNameEl = document.getElementById('file-name');
const statusEl = document.getElementById('status');
const statsEl = document.getElementById('stats');
let resultUrl = '';
let resultName = '';

function setStatus(msg, isError) {
  statusEl.textContent = msg;
  statusEl.classList.toggle('err', Boolean(isError));
}
function fmtSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
function clearResult() {
  if (resultUrl) URL.revokeObjectURL(resultUrl);
  resultUrl = '';
  resultName = '';
  resultEl.style.display = 'none';
  statsEl.style.display = 'none';
  fileNameEl.textContent = '';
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

async function archive() {
  const url = validUrl(urlInput.value);
  if (url === null) { setStatus('Isi URL website dulu.', true); urlInput.focus(); return; }
  if (url === false) {
    setStatus('URL tidak valid. Contoh: https://example.com', true);
    urlInput.focus();
    return;
  }
  archiveBtn.disabled = true;
  clearResult();
  setStatus('Mengambil halaman dan asetnya…');
  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || 'Gagal mengarsipkan. Coba lagi.');
    }
    const blob = await res.blob();
    const assets = res.headers.get('X-Asset-Count') || '0';
    const skipped = Number(res.headers.get('X-Skipped-Count') || 0);
    const failed = Number(res.headers.get('X-Failed-Count') || 0);
    const stubCss = Number(res.headers.get('X-Stub-Css-Count') || 0);
    const disp = res.headers.get('Content-Disposition') || '';
    resultName = (disp.match(/filename="([^"]+)"/) || [])[1] || 'website.zip';
    resultUrl = URL.createObjectURL(blob);
    fileNameEl.textContent = resultName;
    document.getElementById('stat-assets').textContent = assets;
    document.getElementById('stat-size').textContent = fmtSize(blob.size);
    statsEl.style.display = 'flex';
    resultEl.style.display = 'block';
    const notes = [];
    if (failed) notes.push(`${failed} aset gagal diambil.`);
    if (skipped) notes.push(`${skipped} aset dilewati karena batas ukuran.`);
    if (stubCss) notes.push(`${stubCss} file CSS dari situs kosong, tampilan offline bisa tanpa gaya.`);
    setStatus(['ZIP selesai dibuat.', ...notes].join(' '));
  } catch (e) {
    setStatus(e.message || 'Gagal mengarsipkan. Coba lagi.', true);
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
urlInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') archive(); });
urlInput.addEventListener('input', () => { clearResult(); setStatus(''); });
