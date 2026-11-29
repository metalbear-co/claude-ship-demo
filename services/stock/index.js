// stock: keeps the number of units for each SKU in Postgres and reserves
// units for orders.
import http from "node:http";
import pg from "pg";

const PORT = Number(process.env.PORT || 8080);
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });

// The catalog that a new database starts with. The quantities are large, so
// the demo test does not run out of stock.
const SEED = [
  ["mug", 100000],
  ["t-shirt", 100000],
  ["sticker", 100000],
];

async function migrate() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS stock (
      sku TEXT PRIMARY KEY,
      available INTEGER NOT NULL CHECK (available >= 0)
    )`);
  for (const [sku, available] of SEED) {
    await db.query(
      "INSERT INTO stock (sku, available) VALUES ($1, $2) ON CONFLICT (sku) DO NOTHING",
      [sku, available],
    );
  }
}

function send(res, status, body) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  return raw ? JSON.parse(raw) : {};
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    if (req.method === "GET" && url.pathname === "/health") return send(res, 200, { ok: true });

    const get = url.pathname.match(/^\/stock\/([^/]+)$/);
    if (req.method === "GET" && get) {
      const { rows } = await db.query("SELECT sku, available FROM stock WHERE sku = $1", [
        decodeURIComponent(get[1]),
      ]);
      if (rows.length === 0) return send(res, 404, { error: "unknown sku" });
      return send(res, 200, rows[0]);
    }

    const reserve = url.pathname.match(/^\/stock\/([^/]+)\/reserve$/);
    if (req.method === "POST" && reserve) {
      const sku = decodeURIComponent(reserve[1]);
      const { quantity } = await readJson(req);
      if (!Number.isInteger(quantity) || quantity < 1) {
        return send(res, 400, { error: "quantity must be a positive integer" });
      }
      const { rows } = await db.query(
        `UPDATE stock SET available = available - $2
          WHERE sku = $1 AND available >= $2
          RETURNING sku, available`,
        [sku, quantity],
      );
      if (rows.length === 0) {
        const known = await db.query("SELECT 1 FROM stock WHERE sku = $1", [sku]);
        return known.rows.length === 0
          ? send(res, 404, { error: "unknown sku" })
          : send(res, 409, { error: "not enough stock" });
      }
      return send(res, 200, rows[0]);
    }

    send(res, 404, { error: "not found" });
  } catch (err) {
    console.error(err);
    send(res, 500, { error: err.message });
  }
});

await migrate();
server.listen(PORT, () => console.log(`stock listening on ${PORT}`));
