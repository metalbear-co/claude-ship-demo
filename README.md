# Claude Ship + mirrord demo

A demo of [Claude Ship](https://code.claude.com/docs) with a pull request
check that runs the change against a real cluster with
[mirrord](https://metalbear.com/mirrord/).

Claude Code Review reads the diff. It does not run it. The `E2E (mirrord up)`
check runs the pull request's services on the CI runner, attached to the
deployed services, Postgres and Kafka in the cluster, and places a real
order. When the check fails, PR Steward reads the failure and pushes a fix.
Claude Approvals (`.claude/approvals.yml`, observe mode) shows what it would
approve. The E2E check and the approvals are two separate gates.

## The app

| Service | What it does |
|---|---|
| `orders` | `POST /orders`: reserves stock in `stock`, saves the order, publishes to Kafka `orders`. `GET /orders/:id`: the order and its status. |
| `stock` | `GET /stock/:sku`, `POST /stock/:sku/reserve`. |
| `shipping` | Consumes Kafka `orders` and records a shipment. |

## The files

| Path | Purpose |
|---|---|
| `services/` | The three services. |
| `k8s/app/` | Deployments, Postgres and Kafka. |
| `k8s/mirrord/` | Kafka queue splitting for `shipping`. |
| `.mirrord/mirrord-up.yaml` | The `mirrord up` sessions that the E2E check starts. |
| `test/e2e.mjs` | The test: place an order and wait until it ships. |
| `.github/workflows/` | `deploy.yml` (main to the cluster), `e2e.yml` (the check). |
| `.claude/approvals.yml` | The Claude Approvals starter policy, in observe mode. |
| `docs/setup.md` | How the cluster and the repository are set up. |

## Run the check on your machine

You need access to the cluster and the mirrord CLI.

```sh
npm ci --prefix services/orders && npm ci --prefix services/shipping
mirrord up -f .mirrord/mirrord-up.yaml --key my-test &
ORDERS_URL=http://$(kubectl -n shop get svc orders -o jsonpath='{.status.loadBalancer.ingress[0].ip}') \
  SESSION_KEY=my-test node test/e2e.mjs
```
