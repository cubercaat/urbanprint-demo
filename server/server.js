'use strict';
/* 3D UrbanPrint server: do'kon API, admin panel API, Payme/Click, promokod, rasm yuklash, Telegram xabarnoma.
   Tashqi paket kerak emas (Node.js 22.5+).
   Ishga tushirish:  node server/server.js   (ADMIN_PASSWORD ixtiyoriy: faqat birinchi kirish paroli)  */
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const D = require('./db');
const pay = require('./payments');
const shared = require('../assets/js/shared.js');
const ST = require('./static');
const zlib = require('zlib');

const { ROOT, DATA_DIR } = D;
const UPLOADS = path.join(DATA_DIR, 'uploads');
const PORT = Number(process.env.PORT) || 3000;
const ADMIN_PASSWORD_ENV = process.env.ADMIN_PASSWORD || '';
const TG_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const TG_CHAT = process.env.TELEGRAM_CHAT_ID || '';
// Hosting (Passenger) serverni require() orqali yuklaydi, shuning uchun ishga tushirish sharti kengaytirilgan
const AUTOSTART = require.main === module || typeof PhusionPassenger !== 'undefined' || !!process.env.PASSENGER_APP_ENV;

/* Sessiya kaliti: SESSION_SECRET berilmasa, bir marta yaratilib DATA_DIR/session.key ga saqlanadi
   (server qayta ishga tushganda adminlar qayta kirib chiqmaydi) */
function loadSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const file = path.join(DATA_DIR, 'session.key');
  try { const s = fs.readFileSync(file, 'utf8').trim(); if (s.length >= 32) return s; } catch { /* hali yoʻq */ }
  const s = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(file, s, { mode: 0o600 });
  return s;
}
const SECRET = loadSecret();

/* ---------- Yordamchilar ---------- */
const { clean, normPhone, money, priceOrder, ORDER_STATUS, REQUEST_STATUS, BADGES } = shared;
const IMG_PATH = /^(assets\/img\/|uploads\/)[\w.-]+$/;
const MODELS = ['lamp', 'lampTall', 'pawn', 'keychain'];
const LANGS = ['', '_ru', '_en'];
class HttpError extends Error { constructor(status, m) { super(m); this.status = status; } }
const fail = (status, m) => { throw new HttpError(status, m); };

function sanitizeProduct(b, prev) {
  const p = Object.assign({}, prev || {});
  LANGS.forEach((s) => {
    if ('title' + s in b) p['title' + s] = clean(b['title' + s], 120);
    if ('description' + s in b) p['description' + s] = clean(b['description' + s], 2000);
  });
  if ('category' in b) p.category = clean(b.category, 40);
  if ('price' in b) p.price = Math.max(0, Math.round(Number(b.price) || 0));
  if ('oldPrice' in b) p.oldPrice = Math.max(0, Math.round(Number(b.oldPrice) || 0));
  if ('specs' in b) p.specs = clean(b.specs, 200);
  if ('badges' in b) p.badges = (Array.isArray(b.badges) ? b.badges : []).filter((x) => x in BADGES);
  if ('images' in b) p.images = (Array.isArray(b.images) ? b.images : []).map((x) => clean(x, 300)).filter((x) => IMG_PATH.test(x)).slice(0, 8);
  if ('colors' in b) p.colors = (Array.isArray(b.colors) ? b.colors : []).map((x) => clean(x, 40)).filter(Boolean).slice(0, 12);
  if ('model' in b) p.model = MODELS.includes(b.model) ? b.model : '';
  if ('modelColor' in b) p.modelColor = /^#[0-9a-f]{6}$/i.test(b.modelColor || '') ? b.modelColor : '';
  if ('instagram' in b) p.instagram = /^https:\/\/(www\.)?instagram\.com\//.test(b.instagram || '') ? clean(b.instagram, 300) : '';
  if ('active' in b) p.active = !!b.active;
  if ('featured' in b) p.featured = !!b.featured;
  if ('stock' in b) p.stock = b.stock === null || b.stock === '' ? null : Math.max(0, Math.round(Number(b.stock) || 0));
  if (!p.title || p.title.length < 2) fail(400, 'Mahsulot nomini yozing');
  if (!D.listCategories().some((c) => c.id === p.category)) fail(400, 'Turkumni tanlang');
  return p;
}
function sanitizeReel(b, prev) {
  const r = Object.assign({}, prev || {});
  if ('code' in b) r.code = /^[\w-]{5,40}$/.test(b.code || '') ? b.code : '';
  if ('title' in b) r.title = clean(b.title, 100);
  if ('cover' in b) r.cover = IMG_PATH.test(b.cover || '') ? b.cover : '';
  if ('active' in b) r.active = !!b.active;
  if (!r.code) fail(400, 'Instagram havolasi notoʻgʻri');
  return r;
}
function sanitizePromo(b, prev) {
  const p = Object.assign({ uses: 0 }, prev || {});
  if ('code' in b) p.code = clean(b.code, 30).toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if ('kind' in b) p.kind = b.kind === 'sum' ? 'sum' : 'percent';
  if ('value' in b) p.value = Math.max(0, Math.round(Number(b.value) || 0));
  if ('minOrder' in b) p.minOrder = Math.max(0, Math.round(Number(b.minOrder) || 0));
  if ('maxUses' in b) p.maxUses = Math.max(0, Math.round(Number(b.maxUses) || 0));
  if ('expires' in b) p.expires = /^\d{4}-\d{2}-\d{2}$/.test(b.expires || '') ? b.expires : '';
  if ('active' in b) p.active = !!b.active;
  if (p.code.length < 3) fail(400, 'Promokod kamida 3 belgi boʻlsin');
  if (!p.value || (p.kind === 'percent' && p.value > 90)) fail(400, 'Chegirma qiymatini toʻgʻri kiriting (foiz 1–90)');
  const other = D.findPromo(p.code);
  if (other && other.id !== p.id) fail(400, 'Bunday promokod bor');
  return p;
}

/* Integratsiyalar (Telegram, Yandex Metrika, Google Analytics): admin paneldan saqlanadi (bazada), env esa zaxira */
function getIntegrations() {
  const x = D.getKv('integrations', {}) || {};
  return { tgToken: x.tgToken || TG_TOKEN, tgChat: x.tgChat || TG_CHAT, metrika: x.metrika || '', ga: x.ga || '' };
}
async function tgSend(text) {
  const c = getIntegrations();
  if (!c.tgToken || !c.tgChat) return { ok: false, error: 'Telegram sozlanmagan' };
  try {
    const r = await fetch(`https://api.telegram.org/bot${c.tgToken}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: c.tgChat, text, disable_web_page_preview: true }), signal: AbortSignal.timeout(10000) });
    const j = await r.json().catch(() => ({}));
    return j.ok ? { ok: true } : { ok: false, error: j.description || 'Telegram javob bermadi' };
  } catch (e) { return { ok: false, error: e.message }; }
}
async function notify(text) { const r = await tgSend(text); if (!r.ok && r.error !== 'Telegram sozlanmagan') console.error('Telegram xabar yuborilmadi:', r.error); }
const orderText = (o, head) => `${head} ${o.code}\n${o.name}, +${o.phone}\n${o.delivery === 'pickup' ? 'Olib ketadi' : o.address}${o.location ? `\nhttps://maps.google.com/?q=${o.location.lat},${o.location.lng}` : ''}\n\n${o.items.map((i) => `• ${i.title}${i.color ? ` (${i.color})` : ''} × ${i.qty}`).join('\n')}\n\n${o.discount ? `Chegirma: −${money(o.discount)} (${o.promo})\n` : ''}${o.fee ? `Yetkazish: ${money(o.fee)}\n` : ''}Jami: ${money(o.total)} · ${({ cash: 'admin bilan kelishilgan', payme: 'Payme', click: 'Click' })[o.payment]}${o.note ? `\nIzoh: ${o.note}` : ''}`;
pay.setOnPaid((o) => notify(orderText(o, '✅ Toʻlandi:')));

/* ---------- Admin sessiyasi: imzolangan cookie ----------
   Egasi "admin" login va ADMIN_PASSWORD bilan kiradi. Xodimlar (menejer, operator) o'z login/paroli bilan.
   Token: <foydalanuvchi>.<parol versiyasi>.<muddat>.<imzo> — parol o'zgarsa yoki xodim o'chirilsa, eski sessiya darhol yaroqsiz. */
const COOKIE = 'up_admin';
const sign = (v) => crypto.createHmac('sha256', SECRET).update(v).digest('hex');
function makeToken(uid, ver) { const v = `${uid}.${ver || 0}.${Date.now() + 7 * 864e5}`; return `${v}.${sign(v)}`; }
function parseToken(t) {
  const parts = String(t || '').split('.');
  if (parts.length !== 4) return null;
  const good = Buffer.from(sign(parts.slice(0, 3).join('.'))), got = Buffer.from(parts[3]);
  if (good.length !== got.length || !crypto.timingSafeEqual(good, got) || Number(parts[2]) < Date.now()) return null;
  return { uid: parts[0], ver: Number(parts[1]) };
}
function hashPassword(pw, salt) { salt = salt || crypto.randomBytes(16).toString('hex'); return { salt, hash: crypto.scryptSync(String(pw), salt, 32).toString('hex') }; }
function checkPassword(pw, u) { const h = Buffer.from(hashPassword(pw, u.salt).hash, 'hex'), g = Buffer.from(u.hash || '', 'hex'); return h.length === g.length && crypto.timingSafeEqual(h, g); }

/* ---------- Egasi hisobi ----------
   Login va parol bazada (kv: owner), admin panelning “Sozlamalar → Egasi hisobi” bo'limidan o'zgartiriladi.
   Birinchi ishga tushishda: ADMIN_PASSWORD berilgan bo'lsa shu, bo'lmasa tasodifiy parol yaratilib DATA_DIR/BIRINCHI-PAROL.txt ga yoziladi
   (parol o'zgartirilgach fayl o'chiriladi). Parol esdan chiqsa: ADMIN_RESET=1 va ADMIN_PASSWORD bilan qayta ishga tushiring. */
const INITIAL_FILE = path.join(DATA_DIR, 'BIRINCHI-PAROL.txt');
function ensureOwner() {
  let o = D.getKv('owner', null);
  const envOk = ADMIN_PASSWORD_ENV.length >= 8;
  if (o && o.hash && !(process.env.ADMIN_RESET === '1' && envOk)) return o;
  let pw = ADMIN_PASSWORD_ENV, generated = false;
  if (!envOk) { pw = crypto.randomBytes(9).toString('base64url'); generated = true; }
  o = Object.assign({ login: 'admin', ver: ((o && o.ver) || 0) + 1, initial: generated }, hashPassword(pw));
  D.setKv('owner', o);
  if (generated) {
    try { fs.writeFileSync(INITIAL_FILE, `Admin panel: /admin\nLogin: ${o.login}\nParol: ${pw}\n\nBirinchi kirgach, Sozlamalar -> Egasi hisobi orqali loginni va parolni almashtiring. Bu fayl shundan keyin oʻchadi.\n`, { mode: 0o600 }); } catch (e) { console.error('Birinchi parol fayli yozilmadi:', e.message); }
    console.log(`Birinchi admin paroli ${INITIAL_FILE} faylida`);
  }
  if (process.env.ADMIN_RESET === '1') D.setKv('lockouts', {});
  return o;
}
let OWNER_REC = ensureOwner();
const ownerUser = () => ({ id: 'owner', name: 'Egasi', role: 'owner', login: OWNER_REC.login });

/* ---------- Kirishga urinishlarni cheklash ----------
   Bir IP dan 3 ta xato → 10 daqiqa blok; yana 3 ta xato → 1 soat; keyin 1 kun, 1 hafta, 1 oy (1 oyda qoladi).
   Muvaffaqiyatli kirishda hisoblagich tozalanadi. Holat bazada saqlanadi — server qayta ishga tushsa ham saqlanib qoladi.
   Qo'shimcha himoya: barcha IP lardan soatiga 20 tadan ortiq xato bo'lsa, hamma uchun 15 daqiqa tanaffus
   (IP manzilni soxtalashtirib, ko'p urinish qilishning oldini oladi). */
const LOCK_STEPS = [10 * 60e3, 60 * 60e3, 24 * 3600e3, 7 * 24 * 3600e3, 30 * 24 * 3600e3];
const MAX_FAILS = 3, GLOBAL_MAX = 20, GLOBAL_WINDOW = 3600e3, GLOBAL_PAUSE = 15 * 60e3;
const humanSpan = (ms) => { const m = Math.max(1, Math.ceil(ms / 60e3)); if (m < 60) return `${m} daqiqa`; const hr = Math.ceil(m / 60); if (hr < 24) return `${hr} soat`; return `${Math.ceil(hr / 24)} kun`; };
const guard = {
  load() { const s = D.getKv('lockouts', {}); return s && typeof s === 'object' ? s : {}; },
  check(ip) {
    const st = this.load(), now = Date.now(), s = st[ip];
    if (s && s.until > now) fail(429, `Koʻp marta xato kiritildi. ${humanSpan(s.until - now)}dan keyin urinib koʻring`);
    const g = st.__g;
    if (g && g.until > now) fail(429, `Xavfsizlik uchun kirish vaqtincha toʻxtatildi. ${humanSpan(g.until - now)}dan keyin urinib koʻring`);
  },
  fail(ip) {
    const st = this.load(), now = Date.now();
    const s = st[ip] || (st[ip] = { fails: 0, level: 0, until: 0, last: 0 });
    s.fails += 1; s.last = now;
    const g = st.__g || (st.__g = { times: [], until: 0 });
    g.times = g.times.filter((t) => now - t < GLOBAL_WINDOW); g.times.push(now);
    if (g.times.length >= GLOBAL_MAX) { g.until = now + GLOBAL_PAUSE; g.times = []; }
    let msg;
    if (s.fails >= MAX_FAILS) {
      const ms = LOCK_STEPS[Math.min(s.level, LOCK_STEPS.length - 1)];
      s.until = now + ms; s.level += 1; s.fails = 0;
      msg = `Koʻp marta xato kiritildi. ${humanSpan(ms)} davomida bloklandingiz`;
    } else msg = `Login yoki parol notoʻgʻri. Qolgan urinish: ${MAX_FAILS - s.fails}`;
    for (const k of Object.keys(st)) { if (k !== '__g' && st[k].until < now && now - st[k].last > 90 * 864e5) delete st[k]; }
    try { D.setKv('lockouts', st); } catch (e) { console.error('Bloklash holati saqlanmadi:', e.message); }
    return msg;
  },
  ok(ip) { const st = this.load(); if (st[ip]) { delete st[ip]; try { D.setKv('lockouts', st); } catch { /* muhim emas */ } } },
};

function currentUser(req) {
  const t = parseToken(cookies(req)[COOKIE]); if (!t) return null;
  if (t.uid === 'owner') return t.ver === (OWNER_REC.ver || 0) ? ownerUser() : null;
  const m = /^s(\d+)$/.exec(t.uid); if (!m) return null;
  const u = D.getStaff(Number(m[1]));
  if (!u || u.active === false || (u.ver || 0) !== t.ver) return null;
  return { id: u.id, name: u.name, role: u.role, login: u.login };
}
const publicStaff = (u) => ({ id: u.id, login: u.login, name: u.name, role: u.role, active: u.active !== false, created: u.created, lastLogin: u.lastLogin || 0 });
function cookies(req) {
  const o = {};
  (req.headers.cookie || '').split(';').forEach((c) => { const i = c.indexOf('='); if (i > 0) o[c.slice(0, i).trim()] = decodeURIComponent(c.slice(i + 1).trim()); });
  return o;
}
function limiter(max, windowMs, m) {
  const hits = new Map();
  return (req) => {
    const now = Date.now(), a = (hits.get(req.ip) || []).filter((t) => now - t < windowMs);
    if (a.length >= max) fail(429, m);
    a.push(now); hits.set(req.ip, a); if (hits.size > 5000) hits.clear();
  };
}
const formLimit = limiter(8, 60e3, 'Biroz kuting va qayta yuboring');
const trackLimit = limiter(20, 60e3, 'Biroz kuting va qayta urinib koʻring');

/* ---------- So'rov tanasi ---------- */
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new HttpError(413, 'Fayl juda katta')); req.destroy(); return; } chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function readJson(req) {
  const buf = await readBody(req, 1024 * 1024);
  if (!buf.length) return {};
  const type = req.headers['content-type'] || '';
  if (type.includes('application/x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(buf.toString('utf8')));
  try { return JSON.parse(buf.toString('utf8')); } catch { fail(400, 'Notoʻgʻri soʻrov'); }
}
async function readMultipart(req, limit) {
  const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(req.headers['content-type'] || '');
  if (!m) fail(400, 'Notoʻgʻri soʻrov');
  const boundary = Buffer.from('--' + (m[1] || m[2]));
  const buf = await readBody(req, limit);
  const fields = {}, files = [];
  let pos = buf.indexOf(boundary);
  while (pos !== -1) {
    pos += boundary.length;
    if (buf[pos] === 45 && buf[pos + 1] === 45) break;
    pos += 2;
    const headEnd = buf.indexOf('\r\n\r\n', pos); if (headEnd === -1) break;
    const head = buf.slice(pos, headEnd).toString('utf8');
    const next = buf.indexOf(boundary, headEnd + 4); if (next === -1) break;
    const data = buf.slice(headEnd + 4, next - 2);
    const name = (/name="([^"]*)"/i.exec(head) || [])[1], filename = (/filename="([^"]*)"/i.exec(head) || [])[1];
    const type = ((/content-type:\s*([^\r\n]+)/i.exec(head) || [])[1] || '').trim().toLowerCase();
    if (name != null) { if (filename != null) { if (data.length) files.push({ field: name, filename, type, data }); } else fields[name] = data.toString('utf8'); }
    pos = next;
  }
  return { fields, files };
}
const IMG_TYPES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' };
const VID_TYPES = { 'video/mp4': '.mp4', 'video/quicktime': '.mov', 'video/webm': '.webm' };
function sniffOk(f) {
  const b = f.data;
  if (f.type === 'image/jpeg') return b[0] === 0xff && b[1] === 0xd8;
  if (f.type === 'image/png') return b.slice(0, 4).toString('hex') === '89504e47';
  if (f.type === 'image/gif') return b.slice(0, 3).toString() === 'GIF';
  if (f.type === 'image/webp') return b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP';
  return !!VID_TYPES[f.type];
}
async function storeFile(f) {
  const ext = IMG_TYPES[f.type] || VID_TYPES[f.type];
  if (!ext || !sniffOk(f)) fail(400, 'Faqat rasm (JPG, PNG, WEBP, GIF) yoki video (MP4, MOV, WEBM)');
  const name = crypto.randomBytes(12).toString('hex') + ext;
  await fs.promises.writeFile(path.join(UPLOADS, name), f.data);
  return 'uploads/' + name;
}

/* ---------- Javoblar va statik fayllar ---------- */
function send(res, status, obj, type) {
  const body = Buffer.from(type ? obj : JSON.stringify(obj));
  const headers = { 'Content-Type': type || 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Vary: 'Accept-Encoding' };
  const enc = res.req && body.length > 1024 ? ST.pickEncoding(res.req) : '';
  if (enc === 'br' || enc === 'gzip') {
    try { const out = enc === 'br' ? zlib.brotliCompressSync(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } }) : zlib.gzipSync(body, { level: 6 }); headers['Content-Encoding'] = enc; headers['Content-Length'] = out.length; res.writeHead(status, headers); return res.end(out); } catch { /* siqilmagan holda yuboramiz */ }
  }
  headers['Content-Length'] = body.length;
  res.writeHead(status, headers);
  res.end(body);
}
const serveFile = (req, res, file, opts) => ST.serveFile(req, res, file, opts, () => send(res, 404, { error: 'Topilmadi' }));
function safeJoin(base, rel) { const p = path.resolve(base, '.' + path.sep + rel); return p.startsWith(base + path.sep) ? p : null; }

/* ---------- Marshrutlar ---------- */
const routes = [];
const route = (method, pattern, handler, opts) => {
  const keys = []; const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, handler, admin: opts && opts.admin, raw: !!(opts && opts.raw), audit: opts && opts.audit });
};

const publicSettings = () => { const s = D.getSettings(); return s; };
route('GET', '/api/health', (req) => ({ ok: true, ae: req.headers['accept-encoding'] || null, h: Object.keys(req.headers) }));
route('GET', '/api/catalog', () => ({
  settings: publicSettings(),
  categories: D.listCategories(),
  products: D.listProducts().filter((p) => p.active !== false),
  reels: D.listReels().filter((r) => r.active !== false),
  payments: pay.availability(),
  ...reviewsPublic(),
}));
function reviewsPublic() {
  const all = D.listReviews();
  return { ratings: shared.ratings(all), reviews: all.filter((r) => r.status === 'approved').slice(0, 300).map(shared.publicReview) };
}

route('POST', '/api/promo', async (req) => {
  trackLimit(req);
  const b = await readJson(req);
  const p = D.findPromo(b.code);
  const r = shared.applyPromo(p, Math.max(0, Number(b.subtotal) || 0));
  if (r.error) fail(400, r.error);
  return { code: p.code, discount: r.discount, kind: p.kind, value: p.value };
});

function newCode() {
  for (let i = 0; i < 20; i++) { const c = 'UP' + crypto.randomInt(10000, 99999); if (!D.getOrderByCode(c)) return c; }
  return 'UP' + Date.now().toString().slice(-7);
}
route('POST', '/api/orders', async (req) => {
  formLimit(req);
  const b = await readJson(req);
  const settings = D.getSettings();
  const avail = pay.availability();
  const payment = ['payme', 'click'].includes(b.payment) && avail[b.payment] ? b.payment : 'cash';
  const products = new Map(D.listProducts().map((p) => [p.id, p]));
  let result;
  D.tx(() => {
    const priced = priceOrder({ input: b, settings, getProduct: (id) => products.get(id), findPromo: D.findPromo });
    if (priced.error) fail(400, priced.error);
    const now = Date.now();
    const order = Object.assign(priced.order, { code: newCode(), payment, status: payment === 'cash' ? 'new' : 'pending_payment', created: now, lang: ['ru', 'en'].includes(b.lang) ? b.lang : 'uz' });
    order.history = [{ status: order.status, at: now }];
    // Ombordagi qoldiqni kamaytiramiz
    order.items.forEach((i) => { const p = products.get(i.id); if (p && p.stock != null) { p.stock = Math.max(0, p.stock - i.qty); D.saveProduct(p); } });
    if (order.promo) { const pr = D.findPromo(order.promo); pr.uses = (pr.uses || 0) + 1; D.savePromo(pr); }
    result = D.insertOrder(order);
  });
  if (result.status === 'new') notify(orderText(result, '🛒 Yangi buyurtma'));
  const low = result.items.map((i) => products.get(i.id)).filter((p) => p && p.stock != null && p.stock <= 3);
  if (low.length) notify('⚠️ Omborda qoldiq kam:\n' + low.map((p) => `${p.title} — ${p.stock} dona`).join('\n'));
  return { id: result.id, code: result.code, total: result.total, status: result.status, payUrl: result.status === 'pending_payment' ? pay.checkoutUrl(result.payment, result) : null };
});

route('GET', '/api/track', (req) => {
  trackLimit(req);
  const q = new URL(req.url, 'http://x').searchParams;
  const o = D.getOrderByCode(q.get('code'));
  if (!o || o.phone !== normPhone(q.get('phone'))) fail(404, 'Buyurtma topilmadi. Raqam va telefonni tekshiring');
  return shared.publicOrder(o);
});

/* Mijoz buyurtma bo'yicha do'konga yozadi */
const msgLimit = limiter(12, 60e3, 'Biroz kuting va qayta yozing');
route('POST', '/api/messages', async (req) => {
  msgLimit(req);
  const b = await readJson(req);
  const o = D.getOrderByCode(b.code);
  if (!o || o.phone !== normPhone(b.phone)) fail(404, 'Buyurtma topilmadi. Raqam va telefonni tekshiring');
  const r = shared.addMessage(o, 'customer', b.text);
  if (r.error) fail(400, r.error);
  D.updateOrder(o);
  notify(`💬 ${o.code} · ${o.name}, +${o.phone}\n\n${r.order.messages[r.order.messages.length - 1].text}`);
  return shared.publicOrder(o);
});

/* Yetkazilgan buyurtmadagi mahsulotga baho */
route('POST', '/api/reviews', async (req) => {
  formLimit(req);
  const b = await readJson(req);
  const o = D.getOrderByCode(b.code);
  const r = shared.checkReview({ order: o, phone: b.phone, productId: b.productId, rating: b.rating, text: b.text, name: b.name });
  if (r.error) fail(400, r.error);
  let saved;
  D.tx(() => { saved = D.insertReview(r.review); o.reviewed = (o.reviewed || []).concat(r.review.productId); D.updateOrder(o); });
  notify(`⭐ Yangi sharh (${saved.rating}/5) — ${saved.productTitle}\n${saved.name}: ${saved.text}\n\nAdmin paneldan tasdiqlang`);
  return { id: saved.id, status: saved.status };
});

route('POST', '/api/requests', async (req) => {
  formLimit(req);
  const { fields: b, files: raw } = await readMultipart(req, 80 * 1024 * 1024);
  const name = clean(b.name, 80), phone = normPhone(b.phone), title = clean(b.title, 120), description = clean(b.description, 3000);
  if (name.length < 2) fail(400, 'Ismingizni yozing');
  if (!phone) fail(400, 'Telefon raqamni toʻgʻri yozing');
  if (title.length < 3) fail(400, 'Nima kerakligini qisqa yozing');
  if (description.length < 10) fail(400, 'Tushuntirishni kamida 10 belgi bilan yozing');
  const list = raw.filter((f) => f.field === 'files');
  if (list.length > 5) fail(400, 'Eng koʻpi bilan 5 ta fayl');
  if (list.some((f) => f.data.length > 40 * 1024 * 1024)) fail(400, 'Har bir fayl 40 MB gacha boʻlsin');
  const files = [];
  for (const f of list) files.push({ name: clean(f.filename, 120), url: await storeFile(f) });
  const r = D.insertRequest({ name, phone, title, description, link: clean(b.link, 300), qty: clean(b.qty, 20), files, status: 'new', reply: '', created: Date.now() });
  notify(`✨ Maxsus buyurtma soʻrovi #${r.id}\n${name}, +${phone}\n${title}${r.qty ? ` — ${r.qty} dona` : ''}\n\n${description}${r.link ? `\n${r.link}` : ''}${files.length ? `\n📎 ${files.length} ta fayl` : ''}`);
  return { id: r.id };
});

/* To'lov tizimlari */
route('POST', '/api/payme', async (req) => pay.payme(await readJson(req), req.headers.authorization), { raw: true });
route('POST', '/api/click/prepare', async (req) => pay.clickPrepare(await readJson(req)), { raw: true });
route('POST', '/api/click/complete', async (req) => pay.clickComplete(await readJson(req)), { raw: true });

/* Admin */
const sessionCookie = (req, token) => `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${7 * 86400}${req.secure ? '; Secure' : ''}`;
const DUMMY_USER = { salt: '00'.repeat(16), hash: '' };
route('POST', '/api/admin/login', async (req, prm, res) => {
  guard.check(req.ip);
  const b = await readJson(req);
  const login = clean(b.login || OWNER_REC.login, 40).toLowerCase(), pw = String(b.password || '');
  let token, user;
  if (login === OWNER_REC.login) {
    if (!checkPassword(pw, OWNER_REC)) fail(401, guard.fail(req.ip));
    token = makeToken('owner', OWNER_REC.ver || 0); user = ownerUser();
  } else {
    const u = D.findStaffByLogin(login);
    const good = u ? checkPassword(pw, u) : (checkPassword(pw, DUMMY_USER), false);
    if (!u || u.active === false || !good) fail(401, guard.fail(req.ip));
    u.lastLogin = Date.now(); D.saveStaff(u);
    token = makeToken('s' + u.id, u.ver || 0); user = { id: u.id, name: u.name, role: u.role };
  }
  guard.ok(req.ip);
  req.user = user; req.auditNote = 'Kirdi';
  res.setHeader('Set-Cookie', sessionCookie(req, token));
  return { ok: true };
}, { audit: 'Kirish' });
/* Egasi o'z login va parolini o'zgartiradi (joriy parol talab qilinadi; xato bo'lsa ham bloklash hisoblanadi) */
route('POST', '/api/admin/account', async (req, prm, res) => {
  if (req.user.role !== 'owner') fail(403, 'Bu boʻlim faqat egasi uchun');
  guard.check(req.ip);
  const b = await readJson(req);
  if (!checkPassword(String(b.current || ''), OWNER_REC)) fail(401, guard.fail(req.ip).replace('Login yoki parol', 'Joriy parol'));
  guard.ok(req.ip);
  const next = Object.assign({}, OWNER_REC);
  const newLogin = clean(b.login || '', 30).toLowerCase();
  if (newLogin && newLogin !== OWNER_REC.login) {
    if (!/^[a-z0-9._-]{3,30}$/.test(newLogin)) fail(400, 'Login 3–30 ta lotin harf, raqam yoki . _ - boʻlsin');
    if (D.findStaffByLogin(newLogin)) fail(400, 'Bunday login xodimda bor');
    next.login = newLogin;
  }
  const newPw = String(b.password || '');
  if (newPw) {
    if (newPw.length < 8) fail(400, 'Yangi parol kamida 8 belgi boʻlsin');
    if (newPw === String(b.current || '')) fail(400, 'Yangi parol joriy paroldan farq qilsin');
    Object.assign(next, hashPassword(newPw));
  }
  if (next.login === OWNER_REC.login && !newPw) fail(400, 'Hech narsa oʻzgartirilmadi');
  next.ver = (OWNER_REC.ver || 0) + 1; next.initial = false;
  D.setKv('owner', next); OWNER_REC = next;
  try { fs.unlinkSync(INITIAL_FILE); } catch { /* fayl yoʻq */ }
  req.user = ownerUser(); req.auditNote = `login: ${next.login}${newPw ? ', parol yangilandi' : ''}`;
  res.setHeader('Set-Cookie', sessionCookie(req, makeToken('owner', next.ver)));
  return { ok: true, login: next.login };
}, { admin: true, audit: 'Egasi login/paroli oʻzgardi' });
route('POST', '/api/admin/logout', (req, prm, res) => { res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`); return { ok: true }; });
route('GET', '/api/admin/me', (req) => ({ ok: true, ...req.user, perms: shared.PERMS[req.user.role] }), { admin: true });
route('GET', '/api/admin/data', (req) => {
  const d = Object.assign(D.dump(), { payments: pay.availability(), telegram: !!(getIntegrations().tgToken && getIntegrations().tgChat), me: { ...req.user, perms: shared.PERMS[req.user.role] } });
  if (!shared.can(req.user.role, 'promos')) delete d.promos;
  if (req.user.role === 'owner') { d.staff = D.listStaff().map(publicStaff); d.audit = D.listAudit(300); }
  return d;
}, { admin: true });

route('POST', '/api/admin/products', async (req) => {
  const p = sanitizeProduct(Object.assign({ active: true, badges: [], images: [], colors: [], stock: null }, await readJson(req)));
  delete p.id; p.created = Date.now(); req.auditNote = p.title;
  return D.saveProduct(p);
}, { admin: 'products', audit: 'Mahsulot qoʻshildi' });
route('PUT', '/api/admin/products/:id', async (req, prm) => {
  const prev = D.getProduct(Number(prm.id)); if (!prev) fail(404, 'Mahsulot topilmadi');
  const next = sanitizeProduct(await readJson(req), prev); req.auditNote = next.title;
  return D.saveProduct(Object.assign(next, { id: prev.id }));
}, { admin: 'products', audit: 'Mahsulot tahrirlandi' });
route('DELETE', '/api/admin/products/:id', (req, prm) => { const p = D.getProduct(Number(prm.id)); req.auditNote = p ? p.title : ''; D.deleteProduct(Number(prm.id)); return { ok: true }; }, { admin: 'products', audit: 'Mahsulot oʻchirildi' });

route('PUT', '/api/admin/categories', async (req) => {
  const body = await readJson(req);
  const list = (Array.isArray(body) ? body : []).slice(0, 40).map((c, i) => {
    const o = { id: clean(c.id, 40).toLowerCase().replace(/[^a-z0-9-]/g, '') || 'turkum-' + (i + 1), cover: IMG_PATH.test(c.cover || '') ? c.cover : '', color: /^#[0-9a-f]{6}$/i.test(c.color || '') ? c.color : '#FF7A1A' };
    LANGS.forEach((s) => { o['name' + s] = clean(c['name' + s], 60); o['blurb' + s] = clean(c['blurb' + s], 160); });
    return o;
  }).filter((c) => c.name);
  if (new Set(list.map((c) => c.id)).size !== list.length) fail(400, 'Turkum kodlari takrorlanmasin');
  return D.replaceCategories(list);
}, { admin: 'categories', audit: 'Turkumlar saqlandi' });

route('POST', '/api/admin/reels', async (req) => D.saveReel(sanitizeReel(Object.assign({ active: true }, await readJson(req))), true), { admin: 'reels', audit: 'Video qoʻshildi' });
route('PUT', '/api/admin/reels/:id', async (req, prm) => {
  const prev = D.listReels().find((x) => x.id === Number(prm.id)); if (!prev) fail(404, 'Video topilmadi');
  return D.saveReel(Object.assign(sanitizeReel(await readJson(req), prev), { id: prev.id }));
}, { admin: 'reels', audit: 'Video tahrirlandi' });
route('POST', '/api/admin/reels/:id/move', async (req, prm) => { D.moveReel(Number(prm.id), Number((await readJson(req)).dir) < 0 ? -1 : 1); return { ok: true }; }, { admin: 'reels' });
route('DELETE', '/api/admin/reels/:id', (req, prm) => { D.deleteReel(Number(prm.id)); return { ok: true }; }, { admin: 'reels', audit: 'Video oʻchirildi' });

route('POST', '/api/admin/promos', async (req) => { const p = sanitizePromo(Object.assign({ active: true, kind: 'percent', minOrder: 0, maxUses: 0, expires: '' }, await readJson(req))); delete p.id; return D.savePromo(p); }, { admin: 'promos', audit: 'Promokod qoʻshildi' });
route('PUT', '/api/admin/promos/:id', async (req, prm) => {
  const prev = D.listPromos().find((x) => x.id === Number(prm.id)); if (!prev) fail(404, 'Promokod topilmadi');
  return D.savePromo(Object.assign(sanitizePromo(await readJson(req), prev), { id: prev.id }));
}, { admin: 'promos', audit: 'Promokod tahrirlandi' });
route('DELETE', '/api/admin/promos/:id', (req, prm) => { D.deletePromo(Number(prm.id)); return { ok: true }; }, { admin: 'promos', audit: 'Promokod oʻchirildi' });

route('PATCH', '/api/admin/orders/:id', async (req, prm) => {
  const o = D.getOrder(Number(prm.id)); if (!o) fail(404, 'Buyurtma topilmadi');
  const b = await readJson(req);
  return D.tx(() => {
    if ('status' in b && b.status !== o.status) {
      if (!(b.status in ORDER_STATUS)) fail(400, 'Holat notoʻgʻri');
      if (b.status === 'cancelled' && !o.stockReturned) {
        o.items.forEach((i) => { const p = D.getProduct(i.id); if (p && p.stock != null) { p.stock += i.qty; D.saveProduct(p); } });
        o.stockReturned = true;
      }
      o.status = b.status; o.history = (o.history || []).concat({ status: b.status, at: Date.now() });
    }
    if ('adminNote' in b) o.adminNote = clean(b.adminNote, 1000);
    if (b.read) o.unread = false;
    req.auditNote = `${o.code}${b.status ? ' → ' + (ORDER_STATUS[b.status] || [b.status])[0] : ''}`;
    return D.updateOrder(o);
  });
}, { admin: 'orders', audit: 'Buyurtma oʻzgardi' });
route('DELETE', '/api/admin/orders/:id', (req, prm) => { D.deleteOrder(Number(prm.id)); return { ok: true }; }, { admin: 'orders', audit: 'Buyurtma oʻchirildi' });
route('GET', '/api/admin/orders.csv', () => ({ __csv: shared.ordersCsv(D.listOrders()) }), { admin: 'orders' });

route('PATCH', '/api/admin/requests/:id', async (req, prm) => {
  const r = D.getRequest(Number(prm.id)); if (!r) fail(404, 'Soʻrov topilmadi');
  const b = await readJson(req);
  if ('status' in b) { if (!(b.status in REQUEST_STATUS)) fail(400, 'Holat notoʻgʻri'); r.status = b.status; }
  if ('reply' in b) r.reply = clean(b.reply, 2000);
  if ('price' in b) r.price = Math.max(0, Math.round(Number(b.price) || 0));
  return D.updateRequest(r);
}, { admin: 'requests', audit: 'Soʻrov oʻzgardi' });
route('POST', '/api/admin/orders/:id/messages', async (req, prm) => {
  const o = D.getOrder(Number(prm.id)); if (!o) fail(404, 'Buyurtma topilmadi');
  const r = shared.addMessage(o, 'shop', (await readJson(req)).text, req.user.name);
  if (r.error) fail(400, r.error);
  req.auditNote = o.code;
  return D.updateOrder(o);
}, { admin: 'orders', audit: 'Mijozga yozildi' });

route('PATCH', '/api/admin/reviews/:id', async (req, prm) => {
  const r = D.getReview(Number(prm.id)); if (!r) fail(404, 'Sharh topilmadi');
  const b = await readJson(req);
  if ('status' in b) { if (!(b.status in shared.REVIEW_STATUS)) fail(400, 'Holat notoʻgʻri'); r.status = b.status; }
  if ('reply' in b) r.reply = clean(b.reply, 1000);
  req.auditNote = `${r.productTitle} (${r.rating}/5)${b.status ? ' → ' + shared.REVIEW_STATUS[b.status][0] : ''}`;
  return D.updateReview(r);
}, { admin: 'reviews', audit: 'Sharh oʻzgardi' });
route('DELETE', '/api/admin/reviews/:id', (req, prm) => { D.deleteReview(Number(prm.id)); return { ok: true }; }, { admin: 'reviews', audit: 'Sharh oʻchirildi' });

/* Xodimlar: faqat egasi boshqaradi */
function sanitizeStaff(b, prev) {
  const u = Object.assign({ active: true, ver: 0 }, prev || {});
  if ('login' in b) u.login = clean(b.login, 30).toLowerCase();
  if ('name' in b) u.name = clean(b.name, 60);
  if ('role' in b) { if (!['manager', 'operator'].includes(b.role)) fail(400, 'Rol notoʻgʻri'); u.role = b.role; }
  if ('active' in b) { u.active = !!b.active; u.ver = (u.ver || 0) + 1; }
  if (b.password) {
    if (String(b.password).length < 8) fail(400, 'Parol kamida 8 belgi boʻlsin');
    Object.assign(u, hashPassword(b.password)); u.ver = (u.ver || 0) + 1;
  }
  if (!/^[a-z0-9._-]{3,30}$/.test(u.login || '') || u.login === OWNER_REC.login) fail(400, `Login 3–30 ta lotin harf yoki raqam boʻlsin (“${OWNER_REC.login}” emas — u egasiniki)`);
  if (!u.name || u.name.length < 2) fail(400, 'Ismni yozing');
  if (!u.hash) fail(400, 'Parol kiriting');
  const other = D.findStaffByLogin(u.login); if (other && other.id !== u.id) fail(400, 'Bunday login bor');
  return u;
}
route('POST', '/api/admin/staff', async (req) => { const u = sanitizeStaff(Object.assign({ role: 'operator' }, await readJson(req))); delete u.id; u.created = Date.now(); req.auditNote = u.login; return publicStaff(D.saveStaff(u)); }, { admin: 'staff', audit: 'Xodim qoʻshildi' });
route('PUT', '/api/admin/staff/:id', async (req, prm) => {
  const prev = D.getStaff(Number(prm.id)); if (!prev) fail(404, 'Xodim topilmadi');
  const u = Object.assign(sanitizeStaff(await readJson(req), prev), { id: prev.id }); req.auditNote = u.login;
  return publicStaff(D.saveStaff(u));
}, { admin: 'staff', audit: 'Xodim tahrirlandi' });
route('DELETE', '/api/admin/staff/:id', (req, prm) => { const u = D.getStaff(Number(prm.id)); D.deleteStaff(Number(prm.id)); req.auditNote = u ? u.login : ''; return { ok: true }; }, { admin: 'staff', audit: 'Xodim oʻchirildi' });

route('DELETE', '/api/admin/requests/:id', (req, prm) => { D.deleteRequest(Number(prm.id)); return { ok: true }; }, { admin: 'requests', audit: 'Soʻrov oʻchirildi' });

route('PUT', '/api/admin/settings', async (req) => {
  const b = await readJson(req); const s = D.getSettings();
  shared.SETTINGS_TEXT.forEach((k) => { if (k in b) s[k] = clean(b[k], k.startsWith('heroText') ? 400 : 200); });
  ['deliveryFee', 'freeFrom'].forEach((k) => { if (k in b) s[k] = Math.max(0, Math.round(Number(b[k]) || 0)); });
  return D.setSettings(s);
}, { admin: 'settings', audit: 'Sozlamalar saqlandi' });
route('POST', '/api/admin/upload', async (req) => {
  const { files } = await readMultipart(req, 9 * 1024 * 1024);
  const f = files.find((x) => x.field === 'file');
  if (!f) fail(400, 'Rasm tanlang');
  if (!IMG_TYPES[f.type]) fail(400, 'Faqat JPG, PNG, WEBP yoki GIF rasm');
  return { url: await storeFile(f) };
}, { admin: 'products' });

/* ---------- Integratsiyalar, zaxira, ommaviy tahrir ---------- */
const ownerOnly = (req) => { if (req.user.role !== 'owner') fail(403, 'Bu boʻlim faqat egasi uchun'); };
const maskToken = (t) => (t ? `${String(t).split(':')[0]}:••••${String(t).slice(-4)}` : '');
route('GET', '/api/admin/integrations', (req) => {
  ownerOnly(req);
  const c = getIntegrations(), x = D.getKv('integrations', {}) || {};
  return { tgTokenSet: !!c.tgToken, tgTokenHint: maskToken(c.tgToken), tgChat: c.tgChat, metrika: c.metrika, ga: c.ga, tgFromEnv: !x.tgToken && !!TG_TOKEN };
}, { admin: true });
route('PUT', '/api/admin/integrations', async (req) => {
  ownerOnly(req);
  const b = await readJson(req), x = Object.assign({}, D.getKv('integrations', {}) || {});
  if (typeof b.tgToken === 'string' && b.tgToken.trim()) {
    const t = b.tgToken.trim();
    if (!/^\d{6,12}:[\w-]{30,60}$/.test(t)) fail(400, 'Bot tokeni notoʻgʻri koʻrinishda (BotFather bergan tokenni toʻliq kiriting)');
    x.tgToken = t;
  }
  if (b.tgClear === true) x.tgToken = '';
  if ('tgChat' in b) {
    const c = String(b.tgChat || '').trim();
    if (c && !/^(-?\d{5,20}|@[A-Za-z][\w]{4,31})$/.test(c)) fail(400, 'Chat ID raqam (masalan 123456789 yoki -100123456789) yoki @kanal_nomi boʻlsin');
    x.tgChat = c;
  }
  if ('metrika' in b) { const m = String(b.metrika || '').trim(); if (m && !/^\d{5,12}$/.test(m)) fail(400, 'Yandex Metrika raqami notoʻgʻri (faqat raqam)'); x.metrika = m; }
  if ('ga' in b) { const g = String(b.ga || '').trim().toUpperCase(); if (g && !/^G-[A-Z0-9]{4,15}$/.test(g)) fail(400, 'Google Analytics ID "G-XXXXXXXXXX" koʻrinishida boʻlsin'); x.ga = g; }
  D.setKv('integrations', x); pageCache.clear();
  return { ok: true };
}, { admin: true, audit: 'Integratsiyalar saqlandi' });
route('POST', '/api/admin/integrations/test', async (req) => {
  ownerOnly(req);
  const r = await tgSend('✅ 3D UrbanPrint: Telegram ulandi. Endi yangi buyurtmalar shu yerga keladi.');
  if (!r.ok) fail(400, r.error === 'Telegram sozlanmagan' ? 'Avval bot tokeni va chat ID ni saqlang' : `Yuborilmadi: ${r.error}. Botga avval /start yozganingizni tekshiring`);
  return { ok: true };
}, { admin: true });

route('GET', '/api/admin/backup', (req) => {
  ownerOnly(req);
  const d = new Date(), stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
  const file = path.join(DATA_DIR, 'backups', `tmp-${Date.now()}.db`);
  D.backupTo(file);
  return { __file: file, name: `urbanprint-${stamp}.db`, remove: true };
}, { admin: true, audit: 'Zaxira nusxa yuklab olindi' });

/* Har kuni avtomatik zaxira: DATA_DIR/backups, oxirgi 7 tasi saqlanadi */
function autoBackup() {
  try {
    const dir = path.join(DATA_DIR, 'backups');
    const day = new Date().toISOString().slice(0, 10);
    const f = path.join(dir, `auto-${day}.db`);
    if (!fs.existsSync(f)) D.backupTo(f);
    fs.readdirSync(dir).filter((n) => /^auto-\d{4}-\d{2}-\d{2}\.db$/.test(n)).sort().slice(0, -7).forEach((n) => { try { fs.unlinkSync(path.join(dir, n)); } catch { /* muhim emas */ } });
    fs.readdirSync(dir).filter((n) => /^tmp-\d+\.db$/.test(n) && Date.now() - Number(n.slice(4, -3)) > 3600e3).forEach((n) => { try { fs.unlinkSync(path.join(dir, n)); } catch { /* muhim emas */ } });
  } catch (e) { console.error('Avto zaxira:', e.message); }
}

route('PATCH', '/api/admin/products-bulk', async (req) => {
  const b = await readJson(req);
  const ids = (Array.isArray(b.ids) ? b.ids : []).map(Number).filter((n) => Number.isInteger(n)).slice(0, 500);
  if (!ids.length) fail(400, 'Mahsulotlarni tanlang');
  const act = String(b.action || ''), val = b.value;
  const ACTS = ['activate', 'deactivate', 'feature', 'unfeature', 'category', 'price_percent', 'stock_set'];
  if (!ACTS.includes(act)) fail(400, 'Nomaʻlum amal');
  let pct = 0, stock = null, cat = '';
  if (act === 'price_percent') { pct = Number(val); if (!Number.isFinite(pct) || pct === 0 || pct < -90 || pct > 500) fail(400, 'Foiz -90 dan 500 gacha, nolga teng emas'); }
  if (act === 'stock_set') { if (val === null || val === '') stock = null; else { stock = Math.round(Number(val)); if (!Number.isFinite(stock) || stock < 0) fail(400, 'Qoldiq 0 yoki undan katta boʻlsin'); } }
  if (act === 'category') { cat = String(val || ''); if (!D.listCategories().some((c) => c.id === cat)) fail(400, 'Turkumni tanlang'); }
  let n = 0;
  D.tx(() => {
    ids.forEach((id) => {
      const p = D.getProduct(id); if (!p) return;
      if (act === 'activate') p.active = true;
      else if (act === 'deactivate') p.active = false;
      else if (act === 'feature') p.featured = true;
      else if (act === 'unfeature') p.featured = false;
      else if (act === 'category') p.category = cat;
      else if (act === 'stock_set') p.stock = stock;
      else if (act === 'price_percent') {
        const next = (v) => Math.max(0, Math.round((Number(v) || 0) * (1 + pct / 100) / 100) * 100);
        p.price = next(p.price); if (p.oldPrice) p.oldPrice = next(p.oldPrice);
      }
      D.saveProduct(p); n += 1;
    });
  });
  req.auditNote = `${act}${act === 'price_percent' ? ' ' + pct + '%' : ''}: ${n} ta`;
  return { ok: true, updated: n };
}, { admin: 'products', audit: 'Mahsulotlar ommaviy oʻzgartirildi' });

/* ---------- SEO: bosh sahifa, mahsulot sahifalari, sitemap ---------- */
const pageCache = new Map();
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const jsonLd = (o) => JSON.stringify(o).replace(/</g, '\\u003c');
function baseUrl(req) {
  const env = String(process.env.PUBLIC_URL || '').replace(/\/+$/, '');
  if (env) return env;
  return `${req.secure ? 'https' : 'http'}://${req.headers.host || 'localhost'}`;
}
const absUrl = (base, u) => (/^https?:\/\//.test(u || '') ? u : `${base}/${String(u || 'assets/img/lamp-orange.webp').replace(/^\//, '')}`);
function analyticsSnippet() {
  const c = getIntegrations(); let out = '';
  if (c.metrika) out += `ym=${JSON.stringify(Number(c.metrika))};`;
  if (c.ga) out += `ga=${JSON.stringify(c.ga)};`;
  if (!out) return '';
  /* Statistika sahifa to'liq yuklangandan keyin, bo'sh vaqtda yuklanadi: tezlikka ta'sir qilmaydi */
  return `<script>(function(){var ym,ga;${out}function go(){if(ga){var s=document.createElement('script');s.async=1;s.src='https://www.googletagmanager.com/gtag/js?id='+ga;document.head.appendChild(s);window.dataLayer=window.dataLayer||[];window.gtag=function(){dataLayer.push(arguments)};gtag('js',new Date());gtag('config',ga)}if(ym){(function(m,e,t,r,i,k,a){m[i]=m[i]||function(){(m[i].a=m[i].a||[]).push(arguments)};m[i].l=1*new Date();k=e.createElement(t);a=e.getElementsByTagName(t)[0];k.async=1;k.src=r;a.parentNode.insertBefore(k,a)})(window,document,'script','https://mc.yandex.ru/metrika/tag.js','ymetrika');ymetrika(ym,'init',{clickmap:true,trackLinks:true,accurateTrackBounce:true})}}addEventListener('load',function(){(window.requestIdleCallback||function(f){setTimeout(f,1500)})(go)})})()</script>`;
}
function homeHead(base) {
  const s = D.getSettings();
  const tel = String(s.phone || '').replace(/\D/g, '');
  const ld = { '@context': 'https://schema.org', '@type': 'LocalBusiness', name: s.brand || '3D UrbanPrint', url: base + '/', image: absUrl(base, 'assets/img/lamp-orange.webp'), description: 'Toshkentdagi 3D bosma studiyasi: dizayn svetilniklar, breloklar, figuralar, logotipli sovgʻalar va maxsus buyurtmalar.', areaServed: 'UZ', priceRange: 'UZS' };
  if (tel) ld.telephone = '+' + tel;
  if (s.city) ld.address = { '@type': 'PostalAddress', addressLocality: s.city, addressCountry: 'UZ' };
  if (s.instagram) ld.sameAs = [String(s.instagram).startsWith('http') ? s.instagram : 'https://instagram.com/' + String(s.instagram).replace(/^@/, '')];
  return `<link rel="canonical" href="${esc(base)}/">\n<meta property="og:type" content="website">\n<meta property="og:site_name" content="3D UrbanPrint">\n<meta property="og:url" content="${esc(base)}/">\n<meta property="og:locale" content="uz_UZ">\n<meta name="twitter:card" content="summary_large_image">\n<script type="application/ld+json">${jsonLd(ld)}</script>\n${analyticsSnippet()}\n`;
}
function servePage(req, res, name) {
  const file = path.join(ROOT, name + '.html');
  let st; try { st = fs.statSync(file); } catch { return send(res, 404, { error: 'Topilmadi' }); }
  const base = baseUrl(req);
  const integ = D.getKv('integrations', {}) || {};
  const key = `${name}|${base}|${st.mtimeMs}|${integ.metrika || ''}|${integ.ga || ''}|${D.getSettings().brand || ''}`;
  let html = pageCache.get(key);
  if (!html) {
    html = fs.readFileSync(file, 'utf8')
      .replace(/(<meta property="og:image" content=")([^"]+)(")/, (m, a, u, z) => a + absUrl(base, u) + z)
      .replace('</head>', homeHead(base) + '</head>');
    if (pageCache.size > 20) pageCache.clear();
    pageCache.set(key, html);
  }
  return ST.sendBuffer(req, res, Buffer.from(html), 'text/html; charset=utf-8', { key, cacheControl: 'no-cache' });
}
function serveSitemap(req, res) {
  const base = baseUrl(req);
  const day = new Date().toISOString().slice(0, 10);
  const urls = [`<url><loc>${base}/</loc><lastmod>${day}</lastmod><changefreq>weekly</changefreq><priority>1.0</priority></url>`]
    .concat(D.listProducts().filter((p) => p.active !== false).map((p) => `<url><loc>${base}/p/${p.id}</loc><changefreq>weekly</changefreq><priority>0.7</priority></url>`));
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
  return ST.sendBuffer(req, res, Buffer.from(xml), 'application/xml; charset=utf-8', { cacheControl: 'public, max-age=3600' });
}
/* Mahsulot sahifasi: Telegram/Instagram/Google havolani chiroyli koʻrsatishi uchun; odamlar darhol asosiy saytdagi oynaga oʻtadi */
function serveProductPage(req, res, id) {
  const pr = D.getProduct(id);
  if (!pr || pr.active === false) { res.writeHead(302, { Location: '/', 'Cache-Control': 'no-cache' }); return res.end(); }
  const base = baseUrl(req), s = D.getSettings(), brand = s.brand || '3D UrbanPrint';
  const img = absUrl(base, (pr.images || [])[0]);
  const desc = String(pr.description || `${pr.title} — ${brand}`).replace(/\s+/g, ' ').slice(0, 180);
  const url = `${base}/p/${pr.id}`;
  const ld = { '@context': 'https://schema.org', '@type': 'Product', name: pr.title, image: (pr.images || []).slice(0, 4).map((x) => absUrl(base, x)), description: desc, brand: { '@type': 'Brand', name: brand },
    offers: { '@type': 'Offer', url, priceCurrency: 'UZS', price: String(pr.price || 0), availability: pr.stock === 0 ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock' } };
  const html = `<!doctype html><html lang="uz"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(pr.title)} — ${esc(brand)}</title><meta name="description" content="${esc(desc)}"><link rel="canonical" href="${esc(url)}">
<meta property="og:type" content="product"><meta property="og:site_name" content="${esc(brand)}"><meta property="og:title" content="${esc(pr.title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:url" content="${esc(url)}"><meta property="og:image" content="${esc(img)}">
<meta property="product:price:amount" content="${esc(pr.price || 0)}"><meta property="product:price:currency" content="UZS"><meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#0E1218"><script type="application/ld+json">${jsonLd(ld)}</script>
<style>body{margin:0;background:#0E1218;color:#f2efe9;font:17px/1.6 system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;text-align:center;padding:24px}a{color:#FF7A1A}img{max-width:min(420px,90vw);border-radius:16px}</style>
<script>location.replace('/#p-${pr.id}')</script></head><body><main><img src="${esc(img)}" alt="${esc(pr.title)}"><h1>${esc(pr.title)}</h1><p>${esc(desc)}</p><p><a href="/#p-${pr.id}">${esc(brand)} saytida koʻrish →</a></p></main></body></html>`;
  return ST.sendBuffer(req, res, Buffer.from(html), 'text/html; charset=utf-8', { cacheControl: 'no-cache' });
}

/* ---------- Server ---------- */
const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), payment=()');
  /* Proksi ortida (TRUST_PROXY): haqiqiy IP — proksi X-Forwarded-For ning OXIRIGA qo'shgan qiymat; birinchi qiymatni mijozning o'zi soxtalashtirishi mumkin.
     Tekshirilgan: ahost (Passenger) "soxta, haqiqiy" ko'rinishida beradi. Zaxira: X-Real-IP. */
  const trust = !!process.env.TRUST_PROXY;
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',').map((x) => x.trim()).filter(Boolean).pop() || String(req.headers['x-real-ip'] || '').trim();
  req.ip = ((trust ? fwd : '') || req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',').pop().trim();
  req.secure = !!(req.socket.encrypted || (trust && proto === 'https'));
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
  let url;
  try { url = new URL(req.url, 'http://x'); } catch { return send(res, 400, { error: 'Notoʻgʻri manzil' }); }
  let p;
  try { p = decodeURIComponent(url.pathname); } catch { return send(res, 400, { error: 'Notoʻgʻri manzil' }); }

  if (p.startsWith('/api/')) {
    for (const r of routes) {
      if (r.method !== req.method) continue;
      const m = r.re.exec(p); if (!m) continue;
      // Brauzerdan boshqa saytlardan kelgan o'zgartiruvchi so'rovlarni rad etamiz (to'lov tizimlaridan tashqari)
      if (!r.raw && req.method !== 'GET' && req.headers.origin) {
        let host = ''; try { host = new URL(req.headers.origin).host; } catch { /* noto'g'ri */ }
        if (host !== req.headers.host) return send(res, 403, { error: 'Ruxsat yoʻq' });
      }
      const prm = {}; r.keys.forEach((k, i) => { prm[k] = m[i + 1]; });
      try {
        if (r.admin) {
          req.user = currentUser(req);
          if (!req.user) fail(401, 'Avval tizimga kiring');
          if (r.admin !== true && !shared.can(req.user.role, r.admin)) fail(403, 'Bu boʻlim uchun ruxsatingiz yoʻq');
        }
        const out = await r.handler(req, prm, res);
        if (r.audit && req.user) {
          try { D.addAudit({ at: Date.now(), user: req.user.name, role: req.user.role, action: r.audit, target: prm.id || '', note: clean(req.auditNote || '', 200), ip: req.ip }); } catch (e) { console.error('Jurnal:', e.message); }
        }
        if (out && out.__csv != null) {
          res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="buyurtmalar.csv"', 'Cache-Control': 'no-store' });
          return res.end('﻿' + out.__csv);
        }
        if (out && out.__file) {
          const st = fs.statSync(out.__file);
          res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': st.size, 'Content-Disposition': `attachment; filename="${out.name}"`, 'Cache-Control': 'no-store' });
          const rs = fs.createReadStream(out.__file); rs.pipe(res);
          rs.on('close', () => { if (out.remove) { try { fs.unlinkSync(out.__file); } catch { /* muhim emas */ } } });
          return;
        }
        return send(res, 200, out);
      } catch (e) {
        const status = e.status || 500;
        if (status >= 500) console.error(e);
        return send(res, status, { error: status >= 500 ? 'Serverda xatolik' : e.message });
      }
    }
    return send(res, 404, { error: 'Topilmadi' });
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'Ruxsat etilmagan' });
  if (p === '/' || p === '/index.html') return servePage(req, res, 'index');
  if (p === '/admin' || p === '/admin.html') { res.setHeader('X-Robots-Tag', 'noindex, nofollow'); return serveFile(req, res, path.join(ROOT, 'admin.html')); }
  if (p === '/robots.txt') return ST.sendBuffer(req, res, Buffer.from(`User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /api/\n\nSitemap: ${baseUrl(req)}/sitemap.xml\n`), 'text/plain; charset=utf-8', { cacheControl: 'public, max-age=3600' });
  if (p === '/sitemap.xml') return serveSitemap(req, res);
  const pm = /^\/p\/(\d+)\/?$/.exec(p);
  if (pm) return serveProductPage(req, res, Number(pm[1]));
  if (p === '/data/seed.json') return serveFile(req, res, path.join(ROOT, 'data', 'seed.json'));
  if (p === '/sw.js') return serveFile(req, res, path.join(ROOT, 'sw.js'), { kind: 'page', extra: { 'Service-Worker-Allowed': '/' } });
  if (p === '/manifest.webmanifest') return serveFile(req, res, path.join(ROOT, 'manifest.webmanifest'), { kind: 'page' });
  if (p === '/favicon.ico') { res.writeHead(302, { Location: '/assets/img/icon-192.png', 'Cache-Control': 'public, max-age=86400' }); return res.end(); }
  if (p.startsWith('/uploads/')) { const f = safeJoin(UPLOADS, p.slice(9)); return f ? serveFile(req, res, f, { kind: 'immutable' }) : send(res, 404, { error: 'Topilmadi' }); }
  if (p.startsWith('/assets/')) { const f = safeJoin(path.join(ROOT, 'assets'), p.slice(8)); return f ? serveFile(req, res, f, { versioned: /[?&]v=\d+/.test(url.search) }) : send(res, 404, { error: 'Topilmadi' }); }
  return send(res, 404, { error: 'Topilmadi' });
});

if (AUTOSTART) {
  server.listen(PORT, () => console.log(`3D UrbanPrint ishlayapti: http://localhost:${PORT}   Admin panel: http://localhost:${PORT}/admin`));
  setTimeout(autoBackup, 20e3); setInterval(autoBackup, 6 * 3600e3).unref();
  const A = (f) => path.join(ROOT, 'assets', f);
  ST.warm([path.join(ROOT, 'index.html'), A('js/three.min.js'), A('js/site.js'), A('js/printer3d.js'), A('js/admin.js'), A('js/i18n.js'), A('js/store.js'), A('js/ui.js'), A('js/shared.js'), A('css/site.css'), A('css/fonts.css')].map((f) => f));
}
module.exports = { server };
