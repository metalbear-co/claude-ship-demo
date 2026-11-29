// End-to-end test for one order. It places the order through the public
// orders endpoint with this run's session key in the baggage header, then
// waits until the order is shipped.
//
// With `mirrord up --key <key>` running, the request goes to the local
// orders process, and the Kafka event goes to the local shipping process.
// Without mirrord, the same test checks the deployed services.
//
//   ORDERS_URL=http://<ip> SESSION_KEY=<key> node test/e2e.mjs
const base = process.env.ORDERS_URL;
const key = process.env.SESSION_KEY;
if (!base || !key) {
  console.error("Set ORDERS_URL and SESSION_KEY.");
  process.exit(2);
}
const headers = { "content-type": "application/json", baggage: `mirrord-session=${key}` };

function fail(step, detail) {
  console.error(`FAIL: ${step}\n${detail}`);
  process.exit(1);
}

const placed = await fetch(`${base}/orders`, {
  method: "POST",
  headers,
  body: JSON.stringify({ items: [{ sku: "mug", quantity: 1 }, { sku: "sticker", quantity: 2 }] }),
});
const placedBody = await placed.text();
if (placed.status !== 201) {
  fail("place the order", `POST /orders answered ${placed.status}: ${placedBody}`);
}
const { orderIds } = JSON.parse(placedBody);
console.log(`placed orders ${orderIds.join(", ")}`);

// shipping consumes the event from Kafka. Give it up to 60 seconds.
for (const id of orderIds) {
  let status;
  for (let i = 0; i < 30; i++) {
    const res = await fetch(`${base}/orders/${id}`, { headers });
    if (!res.ok) fail(`read order ${id}`, `GET /orders/${id} answered ${res.status}: ${await res.text()}`);
    ({ status } = await res.json());
    if (status === "shipped") break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  if (status !== "shipped") {
    fail(`ship order ${id}`, `order ${id} is still "${status}" after 60 seconds`);
  }
  console.log(`order ${id} shipped`);
}
console.log("PASS");
