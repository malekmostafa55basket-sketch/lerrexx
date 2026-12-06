// Lerrex backend: plain Node.js, nothing to install (works on Node 18 or newer).
// Orders are saved in a simple database file called database.json
// Run it with:  node server.js

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = __dirname;
const DB_FILE = path.join(__dirname, 'database.json');

// Admin key: set ADMIN_KEY yourself, or a random one is made each time the server starts.
const ADMIN_KEY = process.env.ADMIN_KEY || crypto.randomBytes(12).toString('hex');

// ---------- Database (database.json) ----------
// It looks like this:  { "products": [ ... ], "orders": [ ... ] }
function loadDb() {
  if (!fs.existsSync(DB_FILE)) {
    // First run: start with the two jackets and no orders.
    return {
      products: [
        { id: 1, name: 'Camo Zip Jacket · Green', price_le: 600 },
        { id: 2, name: 'Camo Zip Jacket · Black', price_le: 600 },
      ],
      orders: [],
    };
  }
  try {
    return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  } catch {
    console.log('database.json is broken. Fix it or delete it, then start again.');
    process.exit(1);
  }
}

// Saves to a temporary file first, then renames it, so the file is never half-written.
function saveDb() {
  const temp = DB_FILE + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(db, null, 2));
  fs.renameSync(temp, DB_FILE);
}

const db = loadDb();
saveDb();

// ---------- Helpers ----------
const SIZES = ['S', 'M', 'L', 'XL'];

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function sendText(res, status, text) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(text);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function isAdmin(key) {
  if (!key) return false;
  const a = crypto.createHash('sha256').update(String(key)).digest();
  const b = crypto.createHash('sha256').update(ADMIN_KEY).digest();
  return crypto.timingSafeEqual(a, b);
}

// Reads the request body (max 10 KB). Works for HTML forms and for JSON.
function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 10000) {
        reject(new Error('Request too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        const type = req.headers['content-type'] || '';
        resolve(type.includes('application/json') ? JSON.parse(raw || '{}') : Object.fromEntries(new URLSearchParams(raw)));
      } catch {
        reject(new Error('Bad request body'));
      }
    });
  });
}

// Orders with the jacket name added, newest first.
function listOrders() {
  return db.orders
    .map((order) => {
      const product = db.products.find((p) => p.id === order.product_id);
      return { ...order, jacket: product ? product.name : 'Unknown' };
    })
    .reverse();
}

// ---------- Routes ----------
async function createOrder(req, res) {
  const wantsJson = (req.headers['content-type'] || '').includes('application/json');
  const fail = (message) => (wantsJson ? sendJson(res, 400, { error: message }) : sendText(res, 400, message));

  let body;
  try {
    body = await readBody(req);
  } catch (err) {
    return fail(err.message);
  }

  const name = String(body.name || '').trim();
  const phone = String(body.phone || '').trim();
  const address = String(body.address || '').trim();
  const size = String(body.size || '').trim();
  const product = db.products.find((p) => p.id === Number(body.product));

  if (!product) return fail('Please choose a jacket.');
  if (!SIZES.includes(size)) return fail('Please choose a size.');
  if (name.length < 2 || name.length > 80) return fail('Please enter your name.');
  if (!/^\+?[0-9\s-]{8,15}$/.test(phone)) return fail('Please enter a valid phone number.');
  if (address.length < 5 || address.length > 300) return fail('Please enter your address.');

  const lastOrder = db.orders[db.orders.length - 1];
  const order = {
    id: lastOrder ? lastOrder.id + 1 : 1,
    code: crypto.randomBytes(4).toString('hex'), // secret code, so only the customer can open their thank-you page
    created_at: new Date().toISOString(),
    product_id: product.id,
    size,
    name,
    phone,
    address,
    total_le: product.price_le, // The price always comes from the database, never from the browser.
    status: 'new',
  };
  db.orders.push(order);
  saveDb();
  console.log('New order #' + order.id);

  if (wantsJson) return sendJson(res, 201, { id: order.id, code: order.code, total_le: order.total_le });
  res.writeHead(303, { Location: '/thanks?code=' + order.code });
  res.end();
}

function adminPage(res) {
  const rows = listOrders().map((o) => `
    <tr>
      <td>${o.id}</td><td>${escapeHtml(o.created_at)}</td><td>${escapeHtml(o.jacket)}</td>
      <td>${escapeHtml(o.size)}</td><td>${escapeHtml(o.name)}</td><td>${escapeHtml(o.phone)}</td>
      <td>${escapeHtml(o.address)}</td><td>${o.total_le} LE</td><td>${escapeHtml(o.status)}</td>
    </tr>`).join('');

  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><meta charset="utf-8"><title>Lerrex orders</title>
    <style>body{font-family:system-ui,sans-serif;margin:2rem}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:.4rem .7rem;text-align:left}</style>
    <h1>Lerrex orders</h1>
    <table><tr><th>#</th><th>Date (UTC)</th><th>Jacket</th><th>Size</th><th>Name</th><th>Phone</th><th>Address</th><th>Total</th><th>Status</th></tr>${rows}</table>`);
}

function thanksPage(res, code) {
  const order = db.orders.find((o) => code && o.code === code);
  if (!order) return sendText(res, 404, 'Order not found');
  const product = db.products.find((p) => p.id === order.product_id);

  const rows = [
    ['Order number', '#' + order.id],
    ['Jacket', product ? product.name : ''],
    ['Size', order.size],
    ['Name', order.name],
    ['Phone', order.phone],
    ['Address', order.address],
    ['Total', order.total_le + ' LE'],
  ].map(([label, value]) => `<tr><th>${label}</th><td>${escapeHtml(value)}</td></tr>`).join('');

  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><html lang="en"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1"><title>Order received</title>
    <style>
      body{font-family:system-ui,sans-serif;background:#000;color:#fff;margin:0;padding:2rem 1rem}
      main{max-width:30rem;margin:0 auto}
      h1{font-size:2.4rem;margin:1rem 0 .3rem}
      table{width:100%;border-collapse:collapse;margin:1.5rem 0}
      th,td{text-align:left;padding:.6rem 0;border-bottom:1px solid #333}
      th{color:#aaa;font-weight:500;width:40%}
      a.button{display:inline-block;background:#b6ff3b;color:#000;padding:.8rem 1.8rem;border-radius:999px;font-weight:700;text-decoration:none}
    </style>
    <main>
      <img src="/images/logo.png" alt="Lerrex" height="40">
      <h1>You’re in!</h1>
      <p>Your order is received. Welcome to the Lerrex side.</p>
      <table>${rows}</table>
      <a class="button" href="/">Back to the shop</a>
    </main>`);
}

function serveFile(req, res) {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const clean = urlPath.replace(/^\/images\//, '/');
  const file = path.join(PUBLIC_DIR, clean === '/' ? 'index.html' : clean);

  // Stop requests like /../server.js
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return sendText(res, 403, 'Forbidden');
  // Never serve the source or the orders database
  if (/(server\.js|database\.json|package\.json|README\.md)$/i.test(file)) return sendText(res, 404, 'Not found');

  const types = { '.html': 'text/html; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png', '.css': 'text/css', '.svg': 'image/svg+xml' };
  fs.readFile(file, (err, data) => {
    if (err) return sendText(res, 404, 'Not found');
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' });
    res.end(data);
  });
}

// ---------- Server ----------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const adminKey = req.headers['x-admin-key'] || url.searchParams.get('key');

  if (req.method === 'GET' && url.pathname === '/api/products') return sendJson(res, 200, db.products);
  if (req.method === 'POST' && url.pathname === '/api/orders') return createOrder(req, res);
  if (req.method === 'GET' && url.pathname === '/thanks') return thanksPage(res, url.searchParams.get('code'));

  if (req.method === 'GET' && url.pathname === '/api/orders') {
    return isAdmin(adminKey) ? sendJson(res, 200, listOrders()) : sendJson(res, 401, { error: 'Wrong admin key' });
  }
  if (req.method === 'GET' && url.pathname === '/admin') {
    return isAdmin(adminKey) ? adminPage(res) : sendText(res, 401, 'Wrong admin key');
  }

  if (req.method === 'GET') return serveFile(req, res);
  sendText(res, 405, 'Method not allowed');
});

server.listen(PORT, () => {
  console.log('Lerrex running at http://localhost:' + PORT);
  console.log('Orders page: http://localhost:' + PORT + '/admin?key=' + ADMIN_KEY);
});
