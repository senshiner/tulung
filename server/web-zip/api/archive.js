// Endpoint arsip satu halaman web menjadi ZIP: HTML + asetnya.
// Tanpa dependensi. Batas ukuran, jumlah aset, dan timeout dijaga di sini.
// URL internal/private ditolak (anti SSRF), redirect divalidasi ulang.
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { deflateRawSync } from 'node:zlib';

const MAX_HTML = 2 * 1024 * 1024;
const MAX_ASSET = 5 * 1024 * 1024;
const MAX_TOTAL = 25 * 1024 * 1024;
const MAX_ASSETS = 100;
const ALLOWED_ORIGINS = new Set([
  'https://senshiner.github.io',
  'http://localhost:8000',
  'http://127.0.0.1:8000',
]);

function isPrivateIp(ip) {
  if (ip.includes(':')) {
    const low = ip.toLowerCase().replace(/^\[|\]$/g, '');
    if (low === '::' || low === '::1') return true;
    const head = low.split(':')[0];
    const first = parseInt(head || '0', 16);
    // fe80::/10 link-local, fc00::/7 unique-local, ff00::/8 multicast
    if ((first & 0xffc0) === 0xfe80 || (first & 0xfe00) === 0xfc00 ||
        (first & 0xff00) === 0xff00) return true;
    // IPv4-mapped ::ffff:a.b.c.d dan bentuk heksadesimal ::ffff:7f00:1
    const mapped = low.match(/^::ffff:(.+)$/);
    if (mapped) {
      const rest = mapped[1];
      if (rest.includes('.')) return isPrivateIp(rest);
      const g = rest.split(':').map((x) => parseInt(x, 16));
      if (g.length === 2 && g.every((n) => Number.isFinite(n))) {
        return isPrivateIp(`${g[0] >> 8}.${g[0] & 255}.${g[1] >> 8}.${g[1] & 255}`);
      }
      return true;
    }
    return false;
  }
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => Number.isNaN(n))) return true;
  const [a, b] = p;
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) ||
    (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19));
}

async function validateUrl(raw) {
  let url;
  try { url = new URL(raw); } catch {
    throw new Error('URL tidak valid. Contoh: https://example.com');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('URL harus diawali https:// atau http://');
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!isIP(host) && host !== 'localhost' && !host.includes('.')) {
    throw new Error('URL tidak valid. Contoh: https://example.com');
  }
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('URL internal tidak diizinkan.');
  }
  if (isIP(host)) {
    if (isPrivateIp(host)) throw new Error('URL internal tidak diizinkan.');
  } else {
    const addrs = await lookup(host, { all: true }).catch(() => []);
    if (!addrs.length) throw new Error('Domain tidak ditemukan.');
    if (addrs.some((a) => isPrivateIp(a.address))) {
      throw new Error('URL internal tidak diizinkan.');
    }
  }
  url.hash = '';
  return url;
}

async function fetchCapped(rawUrl, maxBytes, timeoutMs) {
  let url = await validateUrl(rawUrl);
  for (let hop = 0; hop <= 5; hop++) {
    const res = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { 'user-agent': 'Tulung-WebToZIP/1.0 (+https://senshiner.github.io/tulung/)' },
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      url = await validateUrl(new URL(res.headers.get('location'), url).href);
      continue;
    }
    if (!res.ok) throw new Error(`Situs menjawab ${res.status}.`);
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error('File terlalu besar untuk diarsipkan.');
      }
      chunks.push(value);
    }
    return {
      url,
      body: Buffer.concat(chunks),
      type: (res.headers.get('content-type') || '').split(';')[0].trim(),
    };
  }
  throw new Error('Terlalu banyak pengalihan.');
}

// --- ZIP writer (deflate) ---
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function buildZip(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const data = deflateRawSync(f.data, { level: 6 });
    const crc = crc32(f.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // nama UTF-8
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(f.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    parts.push(local, name, data);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(0x0800, 8);
    cen.writeUInt16LE(8, 10);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(data.length, 20);
    cen.writeUInt32LE(f.data.length, 24);
    cen.writeUInt16LE(name.length, 28);
    cen.writeUInt32LE(offset, 42);
    central.push(cen, name);
    offset += local.length + name.length + data.length;
  }
  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, centralBuf, end]);
}

// --- Pengumpulan aset ---
const ASSET_RE = /<(?:link|script|img|source|video|audio|track)\b[^>]*>/gi;
const ATTR_RE = /\b(href|src|poster|data-src)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
const SRCSET_RE = /\bsrcset\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
const CSS_URL_RE = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"]*))\)/gi;
const CSS_IMPORT_RE = /@import\s+(?:"([^"]*)"|'([^']*)')/gi;

function extFromType(type) {
  const map = {
    'text/css': '.css', 'text/javascript': '.js', 'application/javascript': '.js',
    'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif',
    'image/webp': '.webp', 'image/svg+xml': '.svg', 'image/x-icon': '.ico',
    'text/html': '.html', 'font/woff2': '.woff2', 'font/woff': '.woff', 'font/ttf': '.ttf',
  };
  return map[type] || '';
}

const MEDIA_EXT_RE = /\.(png|jpe?g|gif|webp|svg|ico|avif|bmp|woff2?|ttf|otf|eot)$/i;
function isMedia(url, type) {
  return MEDIA_EXT_RE.test(url.pathname) ||
    (type && (type.startsWith('image/') || type.startsWith('font/') ||
      type.includes('font')));
}

function assetName(url, type, used, rename, seq) {
  let base = decodeURIComponent(url.pathname.split('/').pop() || 'asset');
  base = base.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'asset';
  const want = extFromType(type);
  if (!/\.[A-Za-z0-9]{1,8}$/.test(base)) base += want || '.bin';
  else if ((want === '.css' || want === '.js') && !base.toLowerCase().endsWith(want)) {
    base = base.replace(/\.[A-Za-z0-9]{1,8}$/, want);
  }
  if (rename) {
    const dot = base.lastIndexOf('.');
    base = `asset-${seq + 1}${dot > 0 ? base.slice(dot).toLowerCase() : ''}`;
  }
  let name = base;
  let i = 2;
  while (used.has(name.toLowerCase())) {
    const dot = base.lastIndexOf('.');
    name = dot > 0 ? `${base.slice(0, dot)}-${i}${base.slice(dot)}` : `${base}-${i}`;
    i++;
  }
  used.add(name.toLowerCase());
  return name;
}

function collectRefs(html) {
  const refs = new Set();
  // url() di <style> inline dan atribut style, misalnya logo latar Google.
  for (const m of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
    for (const r of cssRefs(m[1])) refs.add(r);
  }
  for (const m of html.matchAll(/\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    for (const r of cssRefs(m[1] ?? m[2])) refs.add(r);
  }
  // Gambar pratinjau di meta, sering root-relative.
  for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
    if (!/(?:property|name|itemprop)\s*=\s*["'](?:og:image|twitter:image|image)["']/i.test(tag)) continue;
    const c = tag.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if (c) refs.add(c[1] ?? c[2]);
  }
  for (const tag of html.match(ASSET_RE) || []) {
    if (/^<link/i.test(tag) &&
        !/rel\s*=\s*["'][^"']*(stylesheet|icon|preload|modulepreload|manifest)/i.test(tag)) continue;
    for (const m of tag.matchAll(ATTR_RE)) refs.add(m[2] ?? m[3]);
    for (const m of tag.matchAll(SRCSET_RE)) {
      for (const part of (m[1] ?? m[2]).split(',')) {
        const u = part.trim().split(/\s+/)[0];
        if (u) refs.add(u);
      }
    }
  }
  return [...refs];
}

function cssRefs(css) {
  const refs = new Set();
  for (const m of css.matchAll(CSS_URL_RE)) refs.add((m[1] ?? m[2] ?? m[3] ?? '').trim());
  for (const m of css.matchAll(CSS_IMPORT_RE)) refs.add(m[1] ?? m[2]);
  return [...refs];
}

const SKIP_RE = /^(data:|blob:|javascript:|mailto:|tel:|#)/i;

// href di HTML menulis & sebagai &amp;. Tanpa didekode, query CSS rusak
// (amp;modules=...) dan server membalas stub kosong, bukan CSS asli.
function decodeEntities(s) {
  return s.replace(/&amp;/gi, '&').replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'").replace(/&lt;/gi, '<').replace(/&gt;/gi, '>');
}

function isStubCss(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').trim() === '';
}

async function archive(rawUrl, opts = {}) {
  const page = await fetchCapped(rawUrl, MAX_HTML, 12000);
  if (!page.type.includes('html') && !page.type.includes('xml') && page.type !== '') {
    throw new Error('URL itu bukan halaman web HTML.');
  }
  let html = page.body.toString('utf8');
  const base = page.url;
  const files = [];
  const used = new Set(opts.flatten ? ['index.html'] : []);
  const localOf = new Map(); // URL absolut -> nama lokal di assets/
  const inFlight = new Map(); // URL absolut -> Promise, cegah unduh dobel balapan
  let total = page.body.length;
  let skipped = 0;
  let failed = 0;
  let removed = 0;
  let seq = 0;

  async function grab(ref, fromUrl) {
    if (!ref || SKIP_RE.test(ref)) return null;
    let abs;
    try { abs = new URL(decodeEntities(ref), fromUrl); } catch { return null; }
    if (abs.protocol !== 'https:' && abs.protocol !== 'http:') return null;
    abs.hash = '';
    if (opts.removeMedia && isMedia(abs, '')) { removed++; return null; }
    if (localOf.has(abs.href)) return localOf.get(abs.href);
    if (inFlight.has(abs.href)) return inFlight.get(abs.href);
    if (files.length + inFlight.size >= MAX_ASSETS || total >= MAX_TOTAL) {
      skipped++;
      return null;
    }
    const order = seq++;
    const job = (async () => {
      let got = null;
      for (let attempt = 0; attempt < 2 && !got; attempt++) {
        try {
          got = await fetchCapped(abs.href, MAX_ASSET, 9000);
        } catch {
          if (attempt === 0) await new Promise((r) => setTimeout(r, 300));
        }
      }
      if (!got) { failed++; return null; }
      if (opts.removeMedia && isMedia(got.url, got.type)) { removed++; return null; }
      if (total + got.body.length > MAX_TOTAL) { skipped++; return null; }
      total += got.body.length;
      const name = assetName(got.url, got.type, used, opts.renameAssets, order);
      localOf.set(abs.href, name);
      files.push({
        name: opts.flatten ? name : `assets/${name}`,
        data: got.body, url: got.url, type: got.type, order,
      });
      return name;
    })();
    inFlight.set(abs.href, job);
    try { return await job; } finally { inFlight.delete(abs.href); }
  }

  // Aset dari HTML, enam sekaligus.
  const refs = collectRefs(html);
  for (let i = 0; i < refs.length; i += 6) {
    await Promise.all(refs.slice(i, i + 6).map((r) => grab(r, base)));
  }
  // Aset di dalam CSS (font, gambar latar, @import), berantai: CSS yang
  // baru masuk lewat @import ikut diproses, jadi font di dalamnya tidak hilang.
  const processedCss = new Set();
  let stubCss = 0;
  for (;;) {
    const f = files.find((x) => !processedCss.has(x) &&
      (x.type.includes('css') || x.name.endsWith('.css')));
    if (!f) break;
    processedCss.add(f);
    let css = f.data.toString('utf8');
    if (isStubCss(css)) stubCss++;
    for (const ref of cssRefs(css)) {
      const local = await grab(ref, f.url);
      if (local) css = css.split(ref).join(local);
    }
    f.data = Buffer.from(css, 'utf8');
  }
  // Tulis ulang referensi di HTML ke file lokal.
  const prefix = opts.flatten ? '' : 'assets/';
  for (const [abs, name] of localOf) {
    html = html.split(abs).join(`${prefix}${name}`);
  }
  for (const ref of refs) {
    if (!ref || SKIP_RE.test(ref)) continue;
    let abs;
    try { abs = new URL(decodeEntities(ref), base); } catch { continue; }
    abs.hash = '';
    const name = localOf.get(abs.href);
    if (name) html = html.split(ref).join(`${prefix}${name}`);
  }
  files.sort((a, b) => a.order - b.order);
  const zip = buildZip([
    { name: 'index.html', data: Buffer.from(html, 'utf8') },
    ...files.map((f) => ({ name: f.name, data: f.data })),
  ]);
  const slug = base.pathname.replace(/\/+$/, '').replace(/^\/+/, '')
    .replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  const zipName = slug ? `${base.hostname}-${slug}.zip` : `${base.hostname}.zip`;
  const contents = [{ name: 'index.html', size: Buffer.byteLength(html) },
    ...files.map((f) => ({ name: f.name, size: f.data.length }))];
  return { zip, zipName, contents, assets: files.length, skipped, failed, stubCss, removed };
}

export default async function handler(req, res) {
  const origin = req.headers.origin || '';
  if (ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Expose-Headers',
      'X-Asset-Count, X-Skipped-Count, X-Failed-Count, X-Stub-Css-Count, X-Removed-Count, X-Archive-Files, Content-Disposition');
  }
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    return res.status(204).end();
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Pakai POST.' });
  const body = typeof req.body === 'string'
    ? (() => { try { return JSON.parse(req.body); } catch { return null; } })()
    : req.body;
  const url = body?.url;
  const opts = {
    renameAssets: body?.renameAssets === true,
    removeMedia: body?.removeMedia === true,
    flatten: body?.flatten === true,
  };
  if (!url) return res.status(400).json({ error: 'Isi URL website dulu.' });
  try {
    const { zip, zipName, contents, assets, skipped, failed, stubCss, removed } = await archive(String(url), opts);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${zipName}"`);
    res.setHeader('X-Archive-Files', encodeURIComponent(JSON.stringify(contents)));
    res.setHeader('X-Asset-Count', String(assets));
    res.setHeader('X-Skipped-Count', String(skipped));
    res.setHeader('X-Failed-Count', String(failed));
    res.setHeader('X-Stub-Css-Count', String(stubCss));
    res.setHeader('X-Removed-Count', String(removed));
    return res.status(200).send(zip);
  } catch (e) {
    const msg = e?.name === 'TimeoutError' ? 'Situs terlalu lama menjawab.' : (e?.message || 'Gagal mengarsipkan.');
    return res.status(422).json({ error: msg });
  }
}
