'use strict';
// Lerrex backend: no npm packages needed. Requires Node.js 22 or newer.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT) || 3000;
const CUR = process.env.CURRENCY || 'LE';
const money = n => n + ' ' + CUR;
const SIZES = ['XS', 'S', 'M', 'L', 'XL'];
const PUBLIC = path.join(__dirname, 'public');
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(DATA, { recursive: true });

// ---------- optional Google Sheets link (see README) ----------
let cfg = {};
try { cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8')); } catch { /* no config.json: fine */ }
let SHEET_URL = process.env.SHEETS_WEBHOOK_URL || cfg.sheetsWebhookUrl || '';
const SHEET_SECRET = process.env.SHEETS_SECRET || cfg.sheetsSecret || '';
if (SHEET_URL && !SHEET_SECRET) { console.warn('Google Sheets link is OFF: please also set sheetsSecret in config.json'); SHEET_URL = ''; }

// ---------- admin password (set ADMIN_PASSWORD, or one is generated once) ----------
let ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
if (!ADMIN_PASSWORD) {
  const f = path.join(DATA, 'admin-password.txt');
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(9).toString('base64url'), { mode: 0o600 });
  ADMIN_PASSWORD = fs.readFileSync(f, 'utf8').trim();
  console.log('Admin password (saved in data/admin-password.txt):', ADMIN_PASSWORD);
}

// ---------- database ----------
const db = new DatabaseSync(path.join(DATA, 'lerrex.db'));
db.exec(`
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS products(
  id TEXT PRIMARY KEY, name TEXT NOT NULL, price INTEGER NOT NULL, image TEXT NOT NULL, sort INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS orders(
  id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL DEFAULT (datetime('now')),
  name TEXT NOT NULL, phone TEXT NOT NULL, email TEXT NOT NULL, address TEXT NOT NULL,
  total INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'new');
CREATE TABLE IF NOT EXISTS order_items(
  id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL REFERENCES orders(id),
  product_id TEXT NOT NULL, product_name TEXT NOT NULL, size TEXT NOT NULL, price INTEGER NOT NULL);
`);
if (db.prepare('SELECT COUNT(*) AS c FROM products').get().c === 0) {
  const ins = db.prepare('INSERT INTO products(id,name,price,image,sort) VALUES(?,?,?,?,?)');
  ins.run('p1', 'Camo Zip Hoodie · Woodland', 800, '/images/camo-woodland.jpg', 1);
  ins.run('p2', 'Camo Zip Hoodie · Grey', 800, '/images/camo-grey.jpg', 2);
}
try { db.exec('ALTER TABLE orders ADD COLUMN synced INTEGER NOT NULL DEFAULT 0'); } catch { /* column already exists */ }
const products = () => db.prepare('SELECT * FROM products ORDER BY sort').all();

// ---------- helpers ----------
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const SEC = {
  'Content-Security-Policy': "default-src 'self'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin'
};
function send(res, code, type, body, extra = {}) {
  res.writeHead(code, { 'Content-Type': type, ...SEC, ...extra });
  res.end(body);
}
const html = (res, code, body, extra) => send(res, code, 'text/html; charset=utf-8', body, extra);
const redirect = (res, to) => { res.writeHead(303, { Location: to, ...SEC }); res.end(); };

function shell(title, inner) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title><style>${BASE_CSS}</style></head><body>${inner}</body></html>`;
}
function message(res, code, title, text) {
  html(res, code, shell(title, `<div class="msg"><h2>${esc(title)}</h2><p>${esc(text)}</p><a class="btn" href="/">Back to the shop</a></div>`));
}

function readBody(req, limit = 20000) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > limit) { reject(new Error('too big')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(new URLSearchParams(Buffer.concat(chunks).toString('utf8'))));
    req.on('error', reject);
  });
}

// simple rate limit for orders: 5 per 10 minutes per IP
const hits = new Map();
function limited(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter(t => now - t < 600000);
  arr.push(now); hits.set(ip, arr);
  return arr.length > 5;
}

// ---------- pages built from the database ----------
const template = fs.readFileSync(path.join(PUBLIC, 'template.html'), 'utf8');
// the page's CSS lives inside template.html (one file for HTML + CSS); reuse it for the small pages
const BASE_CSS = (template.match(/<style>([\s\S]*?)\/\* product rules/) || [, ''])[1];
function homePage() {
  const ps = products();
  const cards = ps.map(p => `    <article class="card">
      <div class="img"><img src="${esc(p.image)}" alt="${esc(p.name)}"></div>
      <h3>${esc(p.name)}</h3><p class="price">${esc(money(p.price))}</p>
      <fieldset class="sizes"><legend class="vh">Size for ${esc(p.name)}</legend>${SIZES.map(s =>
        `<input class="vh" type="radio" name="size_${p.id}" id="s-${p.id}-${s}" value="${s}" form="checkout"${s === 'M' ? ' checked' : ''}><label for="s-${p.id}-${s}">${s}</label>`).join('')}</fieldset>
      <input class="vh pick" type="checkbox" id="a-${p.id}" name="item" value="${p.id}" form="checkout">
      <label class="btn add" for="a-${p.id}"><span class="off">Add to cart</span><span class="on">Added ✓ Remove</span></label>
    </article>`).join('\n');
  const lines = ps.map(p => `  <div class="line l-${p.id}"><strong>${esc(p.name)}</strong><span>${esc(money(p.price))}</span><small>${SIZES.map(s =>
    `<span class="sz sz-${s}">Size ${s}</span>`).join('')}</small><label for="a-${p.id}" class="rm">Remove</label></div>`).join('\n');
  return template.replace('{{PRODUCT_CSS}}', () => productsCss()).replace('{{CARDS}}', () => cards).replace('{{LINES}}', () => lines);
}
function productsCss() {
  // The cart counter and total are pure CSS, so prices come from the database here.
  let css = `.total strong::after{content:counter(total) " ${CUR.replace(/["\\]/g, '')}"}\n`;
  for (const p of products()) {
    css += `#a-${p.id}:checked{counter-increment:items 1 total ${p.price}}\nbody:has(#a-${p.id}:checked) .l-${p.id}{display:grid}\n`;
    for (const s of SIZES) css += `body:has(#s-${p.id}-${s}:checked) .l-${p.id} .sz-${s}{display:inline}\n`;
  }
  return css;
}

// ---------- Google Sheets sync ----------
// Each order is sent to a small Google Apps Script that adds a row to your sheet.
// If sending fails (no internet, etc.) the order stays "unsynced" and is retried every minute.
async function syncOrder(id) {
  if (!SHEET_URL) return;
  const o = db.prepare('SELECT * FROM orders WHERE id=?').get(id);
  if (!o || o.synced) return;
  const items = db.prepare('SELECT * FROM order_items WHERE order_id=?').all(id)
    .map(i => `${i.product_name} (${i.size})`).join(', ');
  const r = await fetch(SHEET_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ secret: SHEET_SECRET, id: o.id, created_at: o.created_at, name: o.name, phone: o.phone, email: o.email, address: o.address, items, total: o.total }),
    signal: AbortSignal.timeout(20000)
  });
  const text = (await r.text()).trim();
  if (r.ok && text === 'ok') db.prepare('UPDATE orders SET synced=1 WHERE id=?').run(id);
  else throw new Error(`sheet replied ${r.status}: ${text.slice(0, 80)}`);
}
async function syncPending() {
  if (!SHEET_URL) return;
  for (const { id } of db.prepare('SELECT id FROM orders WHERE synced=0 ORDER BY id').all()) {
    try { await syncOrder(id); } catch (e) { console.error(`Sheet sync failed for order #${id}:`, e.message); break; }
  }
}
if (SHEET_URL) { console.log('Google Sheets link: ON'); syncPending(); setInterval(syncPending, 60000); }

// ---------- orders ----------
async function placeOrder(req, res) {
  const ip = req.socket.remoteAddress || 'x';
  if (limited(ip)) return message(res, 429, 'Slow down', 'Too many orders from your connection. Please try again in a few minutes.');
  let b; try { b = await readBody(req); } catch { return message(res, 413, 'Too large', 'That request was too large.'); }
  const name = (b.get('name') || '').trim(), phone = (b.get('phone') || '').trim();
  const email = (b.get('email') || '').trim(), address = (b.get('address') || '').trim();
  const ok = name && name.length <= 100 && /^[0-9+()\-\s]{6,20}$/.test(phone) &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 120 && address.length >= 5 && address.length <= 300;
  if (!ok) return message(res, 400, 'Check your details', 'Please go back and fill in name, phone, email and address correctly.');
  const byId = new Map(products().map(p => [p.id, p]));
  const chosen = [...new Set(b.getAll('item'))].filter(id => byId.has(id));
  if (!chosen.length) return message(res, 400, 'Cart is empty', 'Please add at least one hoodie before ordering.');
  const lines = chosen.map(id => {
    const p = byId.get(id), s = b.get('size_' + id);
    return { p, size: SIZES.includes(s) ? s : 'M' };
  });
  const total = lines.reduce((t, l) => t + l.p.price, 0); // price always comes from the database
  let orderId;
  db.exec('BEGIN');
  try {
    orderId = Number(db.prepare('INSERT INTO orders(name,phone,email,address,total) VALUES(?,?,?,?,?)').run(name, phone, email, address, total).lastInsertRowid);
    const ins = db.prepare('INSERT INTO order_items(order_id,product_id,product_name,size,price) VALUES(?,?,?,?,?)');
    for (const l of lines) ins.run(orderId, l.p.id, l.p.name, l.size, l.p.price);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); console.error(e); return message(res, 500, 'Error', 'Something went wrong. Please try again.'); }
  syncOrder(orderId).catch(e => console.error(`Sheet sync failed for order #${orderId} (will retry):`, e.message));
  redirect(res, '/thanks?order=' + orderId);
}

// ---------- admin ----------
function authed(req) {
  const h = req.headers.authorization || '';
  if (!h.startsWith('Basic ')) return false;
  const pass = Buffer.from(h.slice(6), 'base64').toString().split(':').slice(1).join(':');
  const a = crypto.createHash('sha256').update(pass).digest();
  const b = crypto.createHash('sha256').update(ADMIN_PASSWORD).digest();
  return crypto.timingSafeEqual(a, b);
}
function sameOrigin(req) {
  const o = req.headers.origin;
  if (!o) return true;
  try { return new URL(o).host === req.headers.host; } catch { return false; }
}
function adminPage() {
  const orders = db.prepare('SELECT * FROM orders ORDER BY id DESC LIMIT 200').all();
  const items = db.prepare('SELECT * FROM order_items WHERE order_id=?');
  const statuses = ['new', 'confirmed', 'shipped', 'delivered', 'cancelled'];
  const rows = orders.map(o => `<tr><td>#${o.id}<br>${esc(o.created_at)} UTC</td>
<td>${esc(o.name)}<br>${esc(o.phone)}<br>${esc(o.email)}</td><td>${esc(o.address)}</td>
<td>${items.all(o.id).map(i => `${esc(i.product_name)} (${esc(i.size)})`).join('<br>')}</td>
<td>${esc(money(o.total))}</td>
<td><form class="inline" method="post" action="/admin/status"><input type="hidden" name="id" value="${o.id}">
<select name="status">${statuses.map(s => `<option${s === o.status ? ' selected' : ''}>${s}</option>`).join('')}</select>
<button class="btn" type="submit">Save</button></form></td></tr>`).join('');
  const prices = products().map(p => `<form class="inline" method="post" action="/admin/price"><input type="hidden" name="id" value="${esc(p.id)}">
<span style="flex:1">${esc(p.name)}</span><input class="t" style="width:6rem" name="price" type="number" min="1" max="100000" value="${p.price}"> ${esc(CUR)}
<button class="btn" type="submit">Save</button></form>`).join('');
  return shell('Lerrex admin', `<div class="admin"><h2>Orders</h2>
<table><thead><tr><th>Order</th><th>Customer</th><th>Address</th><th>Items</th><th>Total</th><th>Status</th></tr></thead>
<tbody>${rows || '<tr><td colspan="6">No orders yet.</td></tr>'}</tbody></table>
<h2 style="margin-top:2rem">Prices</h2><div class="prices">${prices}</div><a class="btn" href="/">View shop</a></div>`);
}
async function admin(req, res, url) {
  if (!authed(req)) return html(res, 401, shell('Login required', '<div class="msg"><h2>Login required</h2></div>'), { 'WWW-Authenticate': 'Basic realm="Lerrex admin"' });
  if (req.method === 'GET' && url.pathname === '/admin') return html(res, 200, adminPage(), { 'Cache-Control': 'no-store' });
  if (req.method === 'POST' && sameOrigin(req)) {
    const b = await readBody(req);
    if (url.pathname === '/admin/status') {
      const s = b.get('status'), id = Number(b.get('id'));
      if (['new', 'confirmed', 'shipped', 'delivered', 'cancelled'].includes(s) && Number.isInteger(id))
        db.prepare('UPDATE orders SET status=? WHERE id=?').run(s, id);
      return redirect(res, '/admin');
    }
    if (url.pathname === '/admin/price') {
      const price = Number(b.get('price'));
      if (Number.isInteger(price) && price > 0 && price <= 100000)
        db.prepare('UPDATE products SET price=? WHERE id=?').run(price, b.get('id'));
      return redirect(res, '/admin');
    }
  }
  message(res, 404, 'Not found', 'Nothing here.');
}

// ---------- static files ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webp': 'image/webp' };
function serveStatic(res, pathname) {
  const file = path.normalize(path.join(PUBLIC, decodeURIComponent(pathname)));
  if (!file.startsWith(PUBLIC + path.sep) || path.basename(file) === 'template.html') return message(res, 404, 'Not found', 'That page does not exist.');
  fs.readFile(file, (err, data) => {
    if (err) return message(res, 404, 'Not found', 'That page does not exist.');
    send(res, 200, MIME[path.extname(file)] || 'application/octet-stream', data, { 'Cache-Control': 'public, max-age=3600' });
  });
}

// ---------- server ----------
http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (req.method === 'GET' && url.pathname === '/') return html(res, 200, homePage(), { 'Cache-Control': 'no-store' });
    if (req.method === 'POST' && url.pathname === '/order') return await placeOrder(req, res);
    if (req.method === 'GET' && url.pathname === '/thanks') {
      const id = Number(url.searchParams.get('order'));
      return message(res, 200, 'Order received', `Thanks for ordering from Lerrex. Your order number is #${Number.isInteger(id) ? id : ''}. We will contact you soon to confirm.`);
    }
    if (url.pathname === '/admin' || url.pathname.startsWith('/admin/')) return await admin(req, res, url);
    if (req.method === 'GET') return serveStatic(res, url.pathname);
    message(res, 405, 'Not allowed', 'That action is not allowed.');
  } catch (e) { console.error(e); if (!res.headersSent) message(res, 500, 'Error', 'Something went wrong.'); }
}).listen(PORT, () => console.log(`Lerrex running: http://localhost:${PORT}  (admin: http://localhost:${PORT}/admin, user: any name)`));
