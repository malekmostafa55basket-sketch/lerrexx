# Lerrex backend

Node.js server + a simple database file for the green and black jacket store.

## Run it
1. Install Node.js 18 or newer (version 20 is a good choice).
2. In this folder run: `node server.js`
3. Open http://localhost:3000

The terminal prints a link to the orders page. To keep the same admin key every time:
`ADMIN_KEY=my-secret node server.js`

## Files
- `server.js` – the backend
- `public/index.html` – the website (plain HTML and CSS)
- `database.json` – the database (products and orders), created on first run. Back it up to keep your orders.

## Endpoints
- `GET /api/products` – list the jackets
- `POST /api/orders` – place an order (HTML form or JSON)
- `GET /api/orders` and `GET /admin` – see orders (need the admin key)
