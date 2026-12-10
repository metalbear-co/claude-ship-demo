# Claude Ship + mirrord example

An example repository for the guide
[Test Claude Ship Pull Requests Against Staging](https://metalbear.com/mirrord/docs/using-mirrord-with-ai/claude-ship).

Claude Code Review reads the diff of a pull request. It does not run the
code. This repository adds a pull request check, `E2E (mirrord up)`, that
runs the changed services against a real staging cluster with
[mirrord](https://metalbear.com/mirrord/). When the check fails, PR Steward
reads the failure and pushes a fix, and the check runs again on the fix.

## The shop

| Service | What it does |
|---|---|
| `orders` | `POST /orders` reserves the items in `stock`, writes the order to Postgres, and sends an event to the Kafka topic `orders`. `GET /orders/:id` gives the order and its status. |
| `stock` | `GET /stock/:sku` and `POST /stock/:sku/reserve`. It keeps the units of each SKU in Postgres. |
| `shipping` | Consumes the topic `orders` and writes a shipment to Postgres. |

The services forward the `baggage` header on their HTTP calls and on their
Kafka messages, so the session key of a check reaches every hop.

The check runs the pull request's `orders` and `shipping` on the GitHub
runner with `mirrord up`. They use the deployed `stock`, Postgres, and Kafka
in the cluster.

## The files

| Path | Purpose |
|---|---|
| `services/` | The three services. |
| `kustomization.yaml`, `k8s/app/` | The shop: `kubectl apply -k .` deploys it. The code of each service goes in a ConfigMap, so there is no image to build. |
| `k8s/mirrord/` | Kafka queue splitting for `shipping`. |
| `k8s/ci/` | The Kubernetes identity of the workflows. |
| `scripts/ci-kubeconfig.sh` | Prints the kubeconfig of that identity for the repository secret. |
| `.mirrord/mirrord-up.yaml` | The services that the check runs from the pull request. |
| `test/e2e.mjs` | The test: place an order, and wait until it ships. |
| `.github/workflows/e2e.yml` | The check. |
| `.github/workflows/deploy.yml` | Deploys the shop to the cluster. Run it from the Actions tab, or add a `push` trigger. |
| `CLAUDE.md` | Tells Code Review and PR Steward what the check does. |
| `.claude/approvals.yml` | The Claude Approvals starter policy, in observe mode. |
| `demo/reserve-cart-in-one-call.patch` | A change that passes review and fails the check. |

## Try it

You need:

- A Kubernetes cluster that GitHub-hosted runners can reach, and `kubectl`
  access to it as a cluster admin. Use a cluster for tests only.
- The [mirrord CLI](https://metalbear.com/mirrord/docs/getting-started/install-mirrord),
  `helm`, and the [GitHub CLI](https://cli.github.com/) (`gh`).
- A Claude Team or Enterprise organization with Claude Ship.

### 1. Make your copy of this repository

Click **Use this template** on GitHub, or run:

```sh
gh repo create my-claude-ship-demo --template metalbear-co/claude-ship-demo --private --clone
cd my-claude-ship-demo
```

Run all commands that follow from the root of your copy.

### 2. Install the mirrord Operator

The check needs the Operator and a CI API key. A CI API key needs the
Enterprise plan. The 7-day trial has it.

1. Start a trial, and install the Operator:

   ```sh
   mirrord operator signup
   mirrord operator install --from-signup
   ```

   `signup` prints a link. Open it to claim the trial organization.

2. Turn on Kafka queue splitting. The install command uses the default values
   of the Helm chart, so upgrade the release with `operator.kafkaSplitting`.
   See [Enabling Kafka splitting](https://metalbear.com/mirrord/docs/sharing-the-cluster/queue-splitting/kafka#enabling-kafka-splitting-in-your-cluster).

3. Make a CI API key, and store it as a repository secret:

   ```sh
   MIRRORD_PROGRESS_MODE=dumb mirrord ci api-key | gh secret set MIRRORD_CI_API_KEY
   ```

### 3. Deploy the shop

```sh
kubectl create namespace shop
kubectl -n shop create secret generic postgres --from-literal=password="$(openssl rand -hex 16)"
kubectl apply -k .
kubectl apply -f k8s/mirrord
for svc in orders stock shipping; do kubectl -n shop rollout status deployment/$svc --timeout=300s; done
```

### 4. Give the workflows access to the cluster

```sh
kubectl apply -f k8s/ci/github-ci.yaml
scripts/ci-kubeconfig.sh | gh secret set KUBECONFIG_DATA
```

The service account `github-ci` can change the namespace `shop` and start
mirrord sessions for CI. It cannot change other namespaces. The runners
connect to the API server that is in your kubeconfig, so it must accept
connections from GitHub-hosted runners.

### 5. Make the check required

A private repository needs a paid GitHub plan for rulesets.

```sh
gh api -X POST "repos/{owner}/{repo}/rulesets" --input - <<'JSON'
{
  "name": "main",
  "target": "branch",
  "enforcement": "active",
  "conditions": {"ref_name": {"include": ["~DEFAULT_BRANCH"], "exclude": []}},
  "rules": [
    {"type": "pull_request", "parameters": {"required_approving_review_count": 0, "dismiss_stale_reviews_on_push": false, "require_code_owner_review": false, "require_last_push_approval": false, "required_review_thread_resolution": false}},
    {"type": "required_status_checks", "parameters": {"strict_required_status_checks_policy": false, "required_status_checks": [{"context": "E2E (mirrord up)"}]}}
  ]
}
JSON
```

### 6. Turn on Claude Ship for the repository

Follow [Set up Claude Ship](https://code.claude.com/docs/en/claude-ship#set-up-claude-ship)
for your copy. Set PR Steward to start manually (`@claude steward`), so you
can watch the check fail first.

### 7. Open a pull request that breaks

The patch changes `orders` to reserve the whole cart with one call to a new
`stock` endpoint. The diff looks correct. But the check runs the new `orders`
against the deployed `stock`, which does not have the endpoint yet.

```sh
git switch -c reserve-cart-in-one-call
git apply demo/reserve-cart-in-one-call.patch
git commit -am "Reserve the whole cart in one call"
git push -u origin reserve-cart-in-one-call
gh pr create --fill
```

1. Wait for the check `E2E (mirrord up)`. It fails with
   `POST /orders answered 502: {"error":"not found"}`.
2. Comment `@claude steward` on the pull request. PR Steward reads the failed
   check and pushes a fix.
3. The check runs again on the fix, and passes.

## Run the check on your machine

```sh
npm ci --prefix services/orders && npm ci --prefix services/shipping
mirrord up -f .mirrord/mirrord-up.yaml --key my-test &
kubectl -n shop port-forward service/orders 18080:80 &
ORDERS_URL=http://localhost:18080 SESSION_KEY=my-test node test/e2e.mjs
```

## Clean up

```sh
kubectl delete namespace shop
kubectl delete clusterrolebinding github-ci-mirrord-operator-ci
```
