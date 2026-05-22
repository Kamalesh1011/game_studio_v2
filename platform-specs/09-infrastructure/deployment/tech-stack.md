# Deployment — Tech Stack

## Technology Selection

Every tool in the deployment stack was chosen for a specific reason. This document records both the version pinned and the rationale, so future engineers can make informed upgrade or replacement decisions.

---

## Core Components

### Kubernetes — v1.29

| Field | Detail |
|---|---|
| **Version** | 1.29 (GKE Rapid channel; GKE patch releases auto-applied within 2 weeks) |
| **Provider** | Google Kubernetes Engine (GKE), regional cluster in `us-east1` |
| **Why Kubernetes** | Industry standard for container orchestration. Provides the primitives (HPA, PDB, RollingUpdate) that make our zero-downtime deployment SLO achievable without custom tooling. The GKE-managed control plane eliminates etcd operational burden. |
| **Why v1.29** | Stable autoscaling/v2 HPA API (graduated in 1.23, but widely stable by 1.27+). Native `topology.kubernetes.io/zone` spread constraints. Mature sidecar injection via init containers. |
| **Why GKE over self-managed** | GKE manages the control plane, upgrades, and node repairs. This frees the platform team from Kubernetes admin work. GKE Autopilot was evaluated and rejected — Autopilot does not support custom node pool taints for sandbox isolation. |
| **Upgrade policy** | Track Rapid channel. When GKE releases 1.30, migrate staging within 2 weeks, production within 4 weeks (after staging validation). Use `blue-green` cluster upgrade (new node pool, cordon old) for zero-downtime. |

---

### Helm — v3.14

| Field | Detail |
|---|---|
| **Version** | 3.14.x (latest patch at time of writing: 3.14.2) |
| **Why Helm** | The de facto Kubernetes templating tool. Every public operator (Prometheus, Jaeger, ArgoCD itself) ships a Helm chart, meaning we can pin operator versions and upgrade them through our standard chart upgrade process. |
| **Why v3 (not v2)** | Helm 2 used Tiller (a cluster-side component with broad RBAC permissions). Tiller was a security liability. Helm 3 eliminates Tiller; charts are applied client-side using the operator's own RBAC permissions. Helm 2 reached EOL in November 2020. |
| **Key features used** | `helm diff` (pre-deploy diff review in PRs), `helm test` (post-deploy smoke test hooks), `helm rollback` (emergency rollback mechanism), Library charts for shared template helpers across services. |
| **Linting** | All chart changes run `helm lint` and `helm template` in CI to catch syntax errors before they reach ArgoCD. |
| **Not used for** | Secret management. Secrets never live in Helm values. They are injected by the External Secrets Operator from HashiCorp Vault. |

---

### ArgoCD — v2.10

| Field | Detail |
|---|---|
| **Version** | 2.10.x (latest stable: 2.10.3 at time of writing) |
| **Why ArgoCD** | GitOps controller. Continuously reconciles the cluster state to the desired state declared in git. Eliminates the category of "the cluster diverged from what we thought we deployed" incidents. |
| **Why ArgoCD over Flux v2** | Two primary reasons: (1) **Operational UI**: ArgoCD provides a production-grade web UI showing sync status, health, and resource diffs for all applications. During incidents, on-call engineers can diagnose deployment state and trigger rollbacks from the UI without CLI access. Flux v2 is CLI-only, increasing incident response friction. (2) **ApplicationSets**: ArgoCD `ApplicationSets` allow generating ArgoCD `Application` resources from a template + a list of services, meaning adding a new service to the platform creates a new ArgoCD-managed deployment with zero manual ArgoCD configuration. |
| **Why ArgoCD over plain kubectl in CI** | `kubectl apply` in CI creates an implicit dependency on CI having cluster credentials at apply time. GitOps inverts this: the cluster pulls from git. The cluster's ArgoCD service account has the minimum permissions needed to apply its own namespaces. CI only needs write access to the git repository. |
| **Deployment** | ArgoCD is itself deployed via Helm and managed by a bootstrap ArgoCD application (the "App of Apps" pattern). |
| **RBAC** | ArgoCD RBAC is configured with two roles: `admin` (Platform Engineering team, can sync/rollback any app) and `readonly` (all engineers, can view app status but not modify). |
| **SSO** | ArgoCD authentication is delegated to the company identity provider via OIDC (Okta). No local ArgoCD user accounts except for the CI bot service account. |
| **Auto-sync policy** | `automated: {prune: true, selfHeal: true}`. Any manual `kubectl apply` not reflected in git is overwritten within 3 minutes (the ArgoCD sync interval). |
| **Rollback** | `argocd app rollback <app-name> <revision>` reverts to any prior git revision. Because Helm values contain the image tag, this restores the previous Docker image as well. |

---

### GitHub Actions

| Field | Detail |
|---|---|
| **Version** | GitHub-hosted runners (ubuntu-22.04), Actions runner controller v0.7 for self-hosted runners |
| **Why GitHub Actions** | Code already lives in GitHub; Actions is natively integrated (no separate CI server to operate). Secrets are stored in GitHub Secrets and injected as environment variables without any additional secret plumbing. Workload Identity Federation eliminates the need for GCP service account JSON key files in CI. |
| **Self-hosted runners** | Integration tests (Stage 3) run on self-hosted runners within the GKE cluster (via Actions Runner Controller) to avoid egress charges and to access private cluster endpoints. |
| **Workflow file location** | `.github/workflows/deploy.yml` in the application repository. |
| **Reusable workflows** | Common steps (Trivy scan, Artifact Registry push, ArgoCD sync wait) are extracted into reusable workflows at `.github/workflows/reusable-*.yml`, called by service-specific workflows with `uses:`. This avoids copy-paste across 20+ service CI files. |
| **Why not Jenkins** | Jenkins requires significant ongoing operational maintenance (plugin updates, agent management). GitHub Actions eliminates the CI server operations burden for a team focused on platform development, not CI infrastructure. |
| **Why not Cloud Build** | Cloud Build's YAML syntax is Google-proprietary. GitHub Actions workflows are broadly understood and portable. Cloud Build integration with GitHub is less seamless than native GitHub Actions. |

---

### Docker — v25.0

| Field | Detail |
|---|---|
| **Version** | 25.0.x (BuildKit enabled by default in 23.0+) |
| **Why Docker** | OCI-compatible image format, universal support across GKE, Artifact Registry, and local development. |
| **BuildKit** | Enabled by default in Docker 23.0+. BuildKit provides parallel layer building, inline cache mounts (`--mount=type=cache`), and `--secret` mount for build-time secrets (avoiding secrets in image layers). |
| **Base images** | `golang:1.22-alpine` for the builder stage (small Alpine base, official Go toolchain). `gcr.io/distroless/static:nonroot` for the final stage. |
| **Why distroless** | Eliminates shell, package managers, and unnecessary binaries from the final image. Attack surface is reduced to the application binary and its direct dependencies. CVE scan results are dramatically cleaner than debian-based images. Image size is typically 8–25 MB for a Go binary. |
| **Why not scratch** | `scratch` requires manually copying CA certificates and timezone data. `distroless/static:nonroot` provides these plus the nonroot user definition, without introducing any attack surface. |

---

### Google Artifact Registry

| Field | Detail |
|---|---|
| **Region** | `us-east1` (same region as GKE cluster — eliminates inter-region image pull egress costs) |
| **Repository format** | Docker (`us-east1-docker.pkg.dev/game-studio-prod/platform/`) |
| **Why Artifact Registry over Docker Hub** | Docker Hub has rate limits (100 pulls/6hr for unauthenticated, 200/6hr for free accounts). In a large cluster with many nodes pulling images simultaneously, rate limits cause pod scheduling failures. Artifact Registry is GCP-native, has no rate limits, and integrates natively with GKE via Workload Identity — no pull secret required. |
| **Why Artifact Registry over Container Registry (GCR)** | Google Cloud Container Registry (GCR) was deprecated in May 2023. Artifact Registry is the supported replacement with per-repository IAM, multi-format support (Docker, Helm, Maven, npm), and vulnerability scanning built in. |
| **Retention policy** | Images older than 30 days and not tagged as `latest` or a semver tag are automatically cleaned up (gcr.io cleanup policy). |
| **Access control** | CI service account has `roles/artifactregistry.writer`. GKE nodes have `roles/artifactregistry.reader` via Workload Identity. No human has write access to the production registry — only CI can push. |

---

### Trivy — v0.49

| Field | Detail |
|---|---|
| **Version** | 0.49.x (latest: 0.49.1 at time of writing) |
| **Why Trivy** | Open-source vulnerability scanner by Aqua Security. Scans container images, filesystems, and git repositories for CVEs, misconfigurations, and secret exposure. Updates its vulnerability database daily from NVD, GHSA, and OS-specific advisories. |
| **Scan scope** | OS packages, Go module dependencies (parsed from `go.sum`), and filesystem secrets (accidentally committed API keys). |
| **CI integration** | Runs after `docker build`, before `docker push`. Exit code 1 on CRITICAL findings blocks the pipeline. SARIF output is uploaded to GitHub's Security tab for tracking. |
| **Why Trivy over Snyk** | Snyk requires a paid subscription for containerized CI usage beyond 200 scans/month. Trivy is fully open-source with no rate limits. Snyk is used for developer-side IDE scanning (separate concern). |
| **Why Trivy over Clair** | Clair requires a persistent database deployment (PostgreSQL). Trivy is a standalone binary with an embedded database cache — simpler to operate in ephemeral CI runners. |
| **False positive management** | Trivy `.trivyignore` file in the repository root. Every ignored CVE requires a comment explaining the rationale and a review date (maximum 90 day deferral). Ignored CVEs are audited monthly by Security. |

---

## Version Compatibility Matrix

| Component | Version | Compatible with | Notes |
|---|---|---|---|
| Kubernetes | 1.29 | Helm 3.14, ArgoCD 2.10 | GKE Rapid channel |
| Helm | 3.14 | Kubernetes 1.24–1.30 | Requires Helm 3.x (not 2.x) |
| ArgoCD | 2.10 | Kubernetes 1.25–1.30 | Rollouts extension v0.3+ |
| ArgoCD Rollouts | 1.6 | ArgoCD 2.9+ | Canary deployment controller |
| Docker | 25.0 | BuildKit 0.12+ | BuildKit enabled by default |
| Trivy | 0.49 | Docker 20.10+, GKE images | Daily DB update required |
| GitHub Actions | N/A (SaaS) | ubuntu-22.04 runners | Actions Runner Controller v0.7 for self-hosted |

---

## Dependency Update Policy

| Component | Update frequency | Approval required |
|---|---|---|
| Kubernetes patch (e.g., 1.29.3 → 1.29.4) | Auto (GKE Rapid channel) | None |
| Kubernetes minor (e.g., 1.29 → 1.30) | Within 4 weeks of GKE release | SRE lead review |
| Helm | Within 30 days of new stable release | Platform team PR |
| ArgoCD | Within 30 days of new stable release | Platform team PR |
| Docker base images (`golang`, `distroless`) | Weekly automated PR (Dependabot) | CODEOWNERS auto-merge if CI passes |
| Trivy | Weekly automated update in CI (fetches latest binary) | None |

---

*Module: Deployment · File: tech-stack.md · Last updated: 2026-05-20*
