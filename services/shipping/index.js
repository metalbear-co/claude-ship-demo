// shipping: consumes "order placed" events from Kafka and records a shipment
// for each order in Postgres. orders reports an order as "shipped" once its
// shipment row exists.
import http from "node:http";
import pg from "pg";
import { Kafka } from "kafkajs";

const PORT = Number(process.env.PORT || 8080);
const TOPIC = process.env.ORDERS_TOPIC || "orders";
const GROUP_ID = process.env.KAFKA_GROUP_ID || "shipping";

const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const kafka = new Kafka({
  clientId: "shipping",
  brokers: (process.env.KAFKA_BROKERS || "kafka:9092").split(","),
});
const consumer = kafka.consumer({ groupId: GROUP_ID });

async function migrate() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS shipments (
      order_id INTEGER PRIMARY KEY,
      shipped_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
}

async function handle({ message }) {
  const event = JSON.parse(message.value.toString());
  const baggage = message.headers?.baggage?.toString();
  await db.query(
    "INSERT INTO shipments (order_id) VALUES ($1) ON CONFLICT (order_id) DO NOTHING",
    [event.orderId],
  );
  console.log(`shipped order ${event.orderId} (baggage=${baggage ?? "none"})`);
}

// A health endpoint only, so the deployment has a readiness probe.
http
  .createServer((req, res) => {
    res.writeHead(req.url === "/health" ? 200 : 404, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: req.url === "/health" }));
  })
  .listen(PORT);

await migrate();
await consumer.connect();
await consumer.subscribe({ topic: TOPIC, fromBeginning: false });
await consumer.run({ eachMessage: handle });
console.log(`shipping consumes ${TOPIC} as group ${GROUP_ID}`);
