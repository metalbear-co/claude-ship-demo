# Setup

How the demo cluster and this repository are set up. Do these steps once.

## The cluster

- A GCP project for the demo only, with one zonal GKE Standard cluster:
  `demo-cluster`, two `e2-standard-4` nodes.
- An Artifact Registry repository `demo` for the service images.
- A service account `github-ci` with `roles/container.developer` on the
  project and `roles/artifactregistry.writer` on the registry. The project
  holds only this demo, so these roles reach nothing else.
- A Workload Identity pool `github` with an OIDC provider that accepts only
  tokens from this repository. Only this repository can impersonate
  `github-ci`.
- The namespace `shop` and the Secret `postgres` (key `password`), made by
  hand.

## mirrord

1. Start a trial and install the operator:

   ```sh
   mirrord operator signup
   mirrord operator install --from-signup
   ```

2. Turn on Kafka splitting with the Helm chart. Keep the API key in a
   Secret (`mirrord-operator-cloud-api-key`, key `apiKey`) in the `mirrord`
   namespace, and use these values:

   ```yaml
   cloud:
     apiKey:
       keyRef: mirrord-operator-cloud-api-key
   operator:
     kafkaSplitting: true
   roleNamespaces:
     - shop
   ```

3. Make a CI API key and store it as the repository secret
   `MIRRORD_CI_API_KEY`:

   ```sh
   MIRRORD_PROGRESS_MODE=dumb mirrord ci api-key
   ```

## The repository

- Variables: `GCP_PROJECT`, `GCP_WIF_PROVIDER`, `GCP_SERVICE_ACCOUNT`,
  `GKE_CLUSTER`, `GKE_LOCATION`.
- Secret: `MIRRORD_CI_API_KEY`.
- A ruleset on `main`: pull requests only, and the status check
  `E2E (mirrord up)` must pass.

## Claude Ship

In the Claude organization settings:

1. Turn on the GitHub connector.
2. Give the Claude GitHub App access to this repository only.
3. In Claude Ship, add this repository. Set PR Steward to "Manual"
   (`@claude steward`).
4. Set spend caps for Code Review and PR Steward.
