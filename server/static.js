'use strict';
/* Statik fayllarni tez berish: brotli/gzip siqish (bir marta siqilib xotirada saqlanadi), ETag, uzoq muddatli kesh.
   Tashqi paket kerak emas. */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
  '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8',
};
const COMPRESSIBLE = /^(text\/|application\/(json|javascript|xml|manifest\+json)|image\/svg)/;

/* Siqilgan nusxalar keshi: kalit = fayl yo'li + o'zgarish vaqti + usul. Umumiy hajm cheklangan. */
const cache = new Map(); let cacheBytes = 0; const CACHE_LIMIT = 48 * 1024 * 1024;
function remember(key, promise, size) {
  cache.set(key, promise); cacheBytes += size;
  while (cacheBytes > CACHE_LIMIT && cache.size > 1) {
    const k = cache.keys().next().value; const v = cache.get(k); cache.delete(k);
    if (v && v.size) cacheBytes -= v.size;
  }
}
function pickEncoding(req) {
  const raw = req.headers['accept-encoding'];
  /* Ba'zi hosting proxylari (nginx) Accept-Encoding'ni olib tashlaydi; bunda deyarli barcha mijozlar gzip'ni qo'llaydi */
  const a = raw === undefined && (process.env.TRUST_PROXY || req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || req.headers['x-forwarded-proto']) ? 'gzip' : String(raw || '');
  if (/\bbr\b/.test(a)) return 'br';
  if (/\bgzip\b/.test(a)) return 'gzip';
  return '';
}
function compress(buf, enc) {
  return new Promise((resolve, reject) => {
    const done = (e, out) => (e ? reject(e) : resolve(out));
    if (enc === 'br') zlib.brotliCompress(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length } }, done);
    else zlib.gzip(buf, { level: 9 }, done);
  });
}
async function compressed(key, buf, enc) {
  const k = enc + '|' + key;
  let p = cache.get(k);
  if (!p) {
    p = compress(buf, enc).then((out) => { p.size = out.length; cacheBytes += out.length; return out; });
    p.size = 0; remember(k, p, 0);
    p.catch(() => cache.delete(k));
  }
  return p;
}

function cacheControl(kind, versioned) {
  if (kind === 'immutable') return 'public, max-age=31536000, immutable';
  if (kind === 'font') return 'public, max-age=31536000, immutable';
  if (kind === 'image') return 'public, max-age=604800, stale-while-revalidate=86400';
  if (kind === 'asset') return versioned ? 'public, max-age=31536000, immutable' : 'no-cache';
  return 'no-cache';
}

/* Tayyor bufer (masalan, o'zgartirilgan HTML) yuborish */
async function sendBuffer(req, res, buf, type, opts) {
  opts = opts || {};
  const etag = opts.etag || '"' + require('crypto').createHash('sha1').update(buf).digest('base64url').slice(0, 20) + '"';
  const headers = { 'Content-Type': type, ETag: etag, 'Cache-Control': opts.cacheControl || 'no-cache', Vary: 'Accept-Encoding' };
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }
  let out = buf;
  const enc = COMPRESSIBLE.test(type) && buf.length > 600 ? pickEncoding(req) : '';
  if (enc) {
    try { out = await compressed(opts.key || etag, buf, enc); headers['Content-Encoding'] = enc; } catch { out = buf; }
  }
  headers['Content-Length'] = out.length;
  res.writeHead(opts.status || 200, headers);
  if (req.method === 'HEAD') return res.end();
  res.end(out);
}

/* Fayl yuborish. opts.kind: 'asset' | 'image' | 'font' | 'immutable' | 'page' */
function serveFile(req, res, file, opts, notFound) {
  opts = opts || {};
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return notFound ? notFound() : (res.writeHead(404, { 'Content-Type': 'text/plain' }), res.end('Topilmadi'));
    const ext = path.extname(file).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    const etag = `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
    let kind = opts.kind;
    if (!kind) kind = ext === '.woff2' ? 'font' : /^\.(webp|png|jpe?g|gif|svg|ico)$/.test(ext) ? 'image' : /^\.(js|css)$/.test(ext) ? 'asset' : 'page';
    const headers = { 'Content-Type': type, ETag: etag, 'Cache-Control': cacheControl(kind, opts.versioned), 'Last-Modified': st.mtime.toUTCString(), Vary: 'Accept-Encoding' };
    if (opts.extra) Object.assign(headers, opts.extra);
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }
    const enc = COMPRESSIBLE.test(type) && st.size > 600 ? pickEncoding(req) : '';
    if (enc) {
      fs.readFile(file, (e, buf) => {
        if (e) { res.writeHead(500); return res.end(); }
        compressed(file + '|' + etag, buf, enc).then((out) => {
          headers['Content-Encoding'] = enc; headers['Content-Length'] = out.length;
          res.writeHead(200, headers); if (req.method === 'HEAD') return res.end(); res.end(out);
        }).catch(() => { headers['Content-Length'] = buf.length; res.writeHead(200, headers); res.end(req.method === 'HEAD' ? undefined : buf); });
      });
      return;
    }
    headers['Content-Length'] = st.size;
    // Video: Range qo'llab-quvvatlash (telefonlarda oldinga surish uchun)
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (range && /^\.(mp4|webm|mov)$/.test(ext)) {
      let start = range[1] === '' ? Math.max(0, st.size - Number(range[2])) : Number(range[1]);
      let end = range[1] !== '' && range[2] !== '' ? Math.min(Number(range[2]), st.size - 1) : st.size - 1;
      if (start > end || start >= st.size) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end(); }
      headers['Content-Range'] = `bytes ${start}-${end}/${st.size}`; headers['Accept-Ranges'] = 'bytes'; headers['Content-Length'] = end - start + 1;
      res.writeHead(206, headers);
      if (req.method === 'HEAD') return res.end();
      return fs.createReadStream(file, { start, end }).pipe(res);
    }
    if (/^\.(mp4|webm|mov)$/.test(ext)) headers['Accept-Ranges'] = 'bytes';
    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

/* Siqish uchun eng muhim fayllarni server ishga tushganda fonda tayyorlab qo'yamiz */
function warm(files) {
  setTimeout(() => {
    files.forEach((f, i) => setTimeout(() => {
      fs.stat(f, (e, st) => {
        if (e || !st.isFile()) return;
        const type = MIME[path.extname(f).toLowerCase()] || '';
        if (!COMPRESSIBLE.test(type)) return;
        const etag = `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
        fs.readFile(f, (er, buf) => { if (!er) { compressed(f + '|' + etag, buf, 'br').catch(() => {}); } });
      });
    }, i * 400));
  }, 3000);
}

module.exports = { MIME, serveFile, sendBuffer, pickEncoding, warm };
