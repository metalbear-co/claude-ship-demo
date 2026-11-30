# claude-ship-demo

A small shop: three Node.js services in `services/`, deployed to the staging
cluster from `main` by `.github/workflows/deploy.yml`.

- `orders` takes an order, reserves the stock in `stock` over HTTP, saves the
  order in Postgres, and publishes an event to the Kafka topic `orders`.
- `stock` keeps the stock for each SKU in Postgres.
- `shipping` consumes `orders` and saves a shipment in Postgres.

Every service forwards the incoming `baggage` header on its HTTP calls and
on its Kafka messages. mirrord routes traffic by the `mirrord-session=<key>`
member of that header.

## The E2E check

`.github/workflows/e2e.yml` runs on each pull request. It starts the pull
request's `orders` and `shipping` on the runner with `mirrord up`
(`.mirrord/mirrord-up.yaml`), attached to the deployed services in the
cluster, and runs `test/e2e.mjs`. The deployed `stock` service answers the
calls of the local `orders`. So a change to `orders` must work with the
`stock` API that is deployed now, which is the API in `services/stock` on
`main`.

When the check fails, read the step "Place an order and wait until it
ships" for the failed request, and the step "Show the output of mirrord up
and the services" for the service logs.

## Rules

- Do not change `k8s/`, `kustomization.yaml`, `.github/` or `.mirrord/` to make
  the check pass.
  Fix the service code.
- A change to the `stock` API must stay compatible with the deployed
  `orders`, because `stock` deploys separately.
