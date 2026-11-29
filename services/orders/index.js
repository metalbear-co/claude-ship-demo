// orders: takes an order, reserves the stock in the stock service, saves the
// order in Postgres and publishes an "order placed" event to Kafka. The
// shipping service consumes that event.
//
// The incoming `baggage` header goes on every outgoing call and on the Kafka
// message. A mirrord session filters on the `mirrord-session=<key>` member of
// that header, so one request can be followed through all three services.
import http from "node:http";
import pg from "pg";
import { Kafka } from "kafkajs";

const PORT = Number(process.env.PORT || 8080);
const STOCK_URL = process.env.STOCK_URL || "http://stock";
const TOPIC = process.env.ORDERS_TOPIC || "orders";

const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const kafka = new Kafka({
  clientId: "orders",
  brokers: (process.env.KAFKA_BROKERS || "kafka:9092").split(","),
});
const producer = kafka.producer();

async function migrate() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS orders (
      id SERIAL PRIMARY KEY,
      sku TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
  // shipping writes to this table. orders creates it too, so either service
  // can start first.
  await db.query(`
    CREATE TABLE IF NOT EXISTS shipments (
      order_id INTEGER PRIMARY KEY,
      shipped_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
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

// Reserves the whole cart in one call. The stock service reserves all items
// in one transaction, so a cart is never half reserved. It answers 409 when
// a SKU does not have enough units.
//
// `stock` deploys separately, so an older `stock` may not have the cart
// endpoint yet. It then answers 404 "not found" (an unrouted path), and we
// reserve one item at a time, as before.
async function reserve(items, baggage) {
  const res = await fetch(`${STOCK_URL}/stock/reserve`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(baggage && { baggage }) },
    body: JSON.stringify({ items }),
  });
  if (res.ok) return { ok: true };
  const body = await res.json().catch(() => ({}));
  if (res.status === 404 && body.error === "not found") return reserveEach(items, baggage);
  return { ok: false, status: res.status, error: body.error || `stock answered ${res.status}`, sku: body.sku };
}

// Reserves `quantity` units of each item with one call for each item.
async function reserveEach(items, baggage) {
  for (const { sku, quantity } of items) {
    const res = await fetch(`${STOCK_URL}/stock/${encodeURIComponent(sku)}/reserve`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(baggage && { baggage }) },
      body: JSON.stringify({ quantity }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      return { ok: false, status: res.status, error: body.error || `stock answered ${res.status}`, sku };
    }
  }
  return { ok: true };
}

async function createOrder(req, res) {
  const baggage = req.headers["baggage"];
  const { items } = await readJson(req);
  if (!Array.isArray(items) || items.length === 0) {
    return send(res, 400, { error: "items required" });
  }
  for (const item of items) {
    if (typeof item.sku !== "string" || !Number.isInteger(item.quantity) || item.quantity < 1) {
      return send(res, 400, { error: "each item needs a sku and a positive integer quantity" });
    }
  }

  const reserved = await reserve(items, baggage);
  if (!reserved.ok) {
    return send(res, reserved.status === 409 ? 409 : 502, { error: reserved.error, sku: reserved.sku });
  }

  const ids = [];
  for (const { sku, quantity } of items) {
    const { rows } = await db.query(
      "INSERT INTO orders (sku, quantity) VALUES ($1, $2) RETURNING id",
      [sku, quantity],
    );
    ids.push(rows[0].id);
  }

  await producer.send({
    topic: TOPIC,
    messages: ids.map((id, i) => ({
      key: String(id),
      value: JSON.stringify({ orderId: id, sku: items[i].sku, quantity: items[i].quantity }),
      headers: baggage ? { baggage } : {},
    })),
  });

  console.log(`placed orders ${ids.join(", ")} (baggage=${baggage ?? "none"})`);
  send(res, 201, { orderIds: ids });
}

async function getOrder(res, id) {
  const { rows } = await db.query(
    `SELECT o.id, o.sku, o.quantity, s.shipped_at
       FROM orders o LEFT JOIN shipments s ON s.order_id = o.id
      WHERE o.id = $1`,
    [id],
  );
  if (rows.length === 0) return send(res, 404, { error: "order not found" });
  const o = rows[0];
  send(res, 200, {
    id: o.id,
    sku: o.sku,
    quantity: o.quantity,
    status: o.shipped_at ? "shipped" : "placed",
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    if (req.method === "GET" && url.pathname === "/health") return send(res, 200, { ok: true });
    if (req.method === "POST" && url.pathname === "/orders") return await createOrder(req, res);
    const m = url.pathname.match(/^\/orders\/(\d+)$/);
    if (req.method === "GET" && m) return await getOrder(res, Number(m[1]));
    send(res, 404, { error: "not found" });
  } catch (err) {
    console.error(err);
    send(res, 500, { error: err.message });
  }
});

await migrate();
await producer.connect();
server.listen(PORT, () => console.log(`orders listening on ${PORT}`));
