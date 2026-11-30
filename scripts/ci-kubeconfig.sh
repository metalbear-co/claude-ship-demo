#!/bin/bash
# Prints a base64 kubeconfig for the service account github-ci, for the
# repository secret KUBECONFIG_DATA:
#   scripts/ci-kubeconfig.sh | gh secret set KUBECONFIG_DATA
# Run it with your own kubectl context on the staging cluster, after
# kubectl apply -f k8s/ci/github-ci.yaml.
set -euo pipefail

SERVER=$(kubectl config view --minify -o jsonpath='{.clusters[0].cluster.server}')
CA=$(kubectl -n shop get secret github-ci-token -o jsonpath='{.data.ca\.crt}')
TOKEN=$(kubectl -n shop get secret github-ci-token -o jsonpath='{.data.token}' | base64 -d)

cat <<KUBECONFIG | base64 | tr -d '\n'
apiVersion: v1
kind: Config
clusters:
- name: staging
  cluster:
    server: ${SERVER}
    certificate-authority-data: ${CA}
users:
- name: github-ci
  user:
    token: ${TOKEN}
contexts:
- name: staging
  context:
    cluster: staging
    user: github-ci
    namespace: shop
current-context: staging
KUBECONFIG
