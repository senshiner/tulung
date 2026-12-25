const ENDPOINT = 'https://tulung-web-zip.vercel.app/api/archive';
const urlInput = document.getElementById('url');
const archiveBtn = document.getElementById('archive');
const statusEl = document.getElementById('status');
const statsEl = document.getElementById('stats');
const toastEl = document.getElementById('toast');
let toastTimer = 0;

function toast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2600);
}
function setStatus(msg, isError) {
  statusEl.textContent = msg;
  statusEl.classList.toggle('err', Boolean(isError));
}
function fmtSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

async function archive() {
  let url = urlInput.value.trim();
  if (!url) { setStatus('Isi URL website dulu.', true); urlInput.focus(); return; }
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  archiveBtn.disabled = true;
  statsEl.style.display = 'none';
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
    const disp = res.headers.get('Content-Disposition') || '';
    const name = (disp.match(/filename="([^"]+)"/) || [])[1] || 'website.zip';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    document.getElementById('stat-assets').textContent = assets;
    document.getElementById('stat-size').textContent = fmtSize(blob.size);
    statsEl.style.display = 'flex';
    setStatus(skipped
      ? `ZIP siap diunduh. ${skipped} aset dilewati karena batas ukuran.`
      : 'ZIP siap diunduh.');
    toast('ZIP siap diunduh');
  } catch (e) {
    setStatus(e.message || 'Gagal mengarsipkan. Coba lagi.', true);
  } finally {
    archiveBtn.disabled = false;
  }
}

archiveBtn.addEventListener('click', archive);
urlInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') archive(); });
urlInput.addEventListener('input', () => setStatus(''));
