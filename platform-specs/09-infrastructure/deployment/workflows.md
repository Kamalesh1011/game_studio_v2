# Deployment — Workflows

This document defines the exact sequence of steps for every deployment scenario. Each workflow specifies who does what, in what order, using which tools.

---

## 1. Standard Deploy Workflow

**Trigger:** Engineer merges a PR to `main`.
**Expected duration:** ≤ 15 minutes end-to-end (SLO-D1).
**Who:** Any engineer with merge access.

```
┌─────────────────────────────────────────────────────────────────────────────┐
│  STANDARD DEPLOY WORKFLOW                                                    │
│                                                                              │
│  1. Engineer creates PR                                                      │
│     ├─ CI runs: unit tests, lint, `helm lint`, `helm template`               │
│     └─ PR review by ≥1 CODEOWNER required before merge                       │
│                                                                              │
│  2. Merge to main                                                             │
│     └─ GitHub Actions workflow triggered                                      │
│                                                                              │
│  3. [0:00] CI Stage 1 — detect-changes job                                  │
│     └─ Identifies which services changed (git diff vs HEAD~1)                │
│                                                                              │
│  4. [0:30] CI Stage 2 — build job (parallel per changed service)             │
│     ├─ docker build (multi-stage, BuildKit)                                  │
│     ├─ Trivy scan (CRITICAL/HIGH block)                                      │
│     ├─ Image size check (<50MB target, <100MB hard limit)                    │
│     └─ docker push to Artifact Registry                                      │
│                                                                              │
│  5. [4:00] CI Stage 3 — integration-tests job                               │
│     ├─ Runs against staging cluster                                           │
│     └─ Full integration test suite (go test ./... -tags=integration)         │
│                                                                              │
│  6. [8:00] CI Stage 4 — update-image-tag job                                │
│     ├─ Updates values-prod.yaml: image.tag = <git-sha>                       │
│     ├─ git commit + push to gitops repository                                │
│     └─ ArgoCD detects git change (3min polling interval)                     │
│                                                                              │
│  7. [8:30] ArgoCD sync                                                       │
│     ├─ ArgoCD computes diff between current cluster state and git            │
│     ├─ Applies Helm chart with new image tag                                 │
│     ├─ Kubernetes performs RollingUpdate (maxSurge 25%, maxUnavailable 0%)   │
│     └─ Health checks gate pod promotion                                      │
│                                                                              │
│  8. [12:00] CI Stage 5 — verify-deployment job                              │
│     ├─ Polls ArgoCD API for Healthy status at new revision                   │
│     └─ Reports ✓ or ✗ in GitHub Actions summary                              │
│                                                                              │
│  TOTAL: ~13 minutes (well within 15-minute SLO)                              │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Health Check Requirements

Every service **must** implement two HTTP endpoints:

| Endpoint | Path | Purpose | Expected response |
|---|---|---|---|
| Liveness | `GET /healthz/live` | Kubernetes kills and restarts the pod if this fails 3× | `200 OK` `{"status":"ok"}` |
| Readiness | `GET /healthz/ready` | Kubernetes stops sending traffic to the pod until this passes | `200 OK` `{"status":"ready","checks":{...}}` |

The readiness probe must check:
1. Database connection (can execute `SELECT 1`).
2. Downstream critical dependencies (e.g., auth service → Vault is reachable).
3. Internal queue processor is not blocked.

A pod that passes liveness but fails readiness continues running (it's not killed) but receives no traffic. This is the mechanism that ensures zero-downtime during rolling deploys — new pods only receive traffic after proving they are ready.

---

## 2. Canary Deploy Workflow

**Applies to:** `auth-service`, `game-engine` (services with `argoproj.io/v1alpha1 Rollout`).
**Trigger:** Same as standard deploy (PR → merge → CI → GitOps update).
**Expected duration:** ~25 minutes for full promotion.

```
┌─────────────────────────────────────────────────────────────────────────────┐
│  CANARY DEPLOY WORKFLOW                                                      │
│                                                                              │
│  Steps 1–4 (PR, build, scan, push) identical to standard workflow           │
│                                                                              │
│  [8:30] ArgoCD detects new image tag in git                                  │
│         Creates new ReplicaSet (canary) while keeping stable ReplicaSet     │
│                                                                              │
│  [8:30] Step 1: setWeight: 5                                                 │
│    ├─ 5% of traffic routed to canary pods via NGINX Ingress weight           │
│    └─ 95% remains on stable pods                                             │
│                                                                              │
│  [8:30 → 13:30] pause: 5 minutes                                            │
│    ├─ Canary pods serve real production traffic (5% slice)                   │
│    └─ Engineers can monitor in Grafana: canary dashboard                     │
│                                                                              │
│  [13:30] AnalysisRun executes:                                               │
│    ├─ Query: canary error rate over last 5min                                 │
│    ├─ Query: canary p99 latency over last 5min                               │
│    ├─ PASS: error_rate ≤ 1% AND p99 ≤ 500ms                                 │
│    └─ FAIL: either metric breaches → automatic rollback (see §4)             │
│                                                                              │
│  [14:00] Step 2: setWeight: 25                                               │
│    └─ 25% of traffic to canary                                               │
│                                                                              │
│  [14:00 → 24:00] pause: 10 minutes                                          │
│                                                                              │
│  [24:00] AnalysisRun #2 (same metrics, same thresholds)                     │
│                                                                              │
│  [24:30] Step 3: setWeight: 100                                              │
│    ├─ All traffic moves to canary pods                                       │
│    └─ Stable ReplicaSet scales down to 0                                     │
│                                                                              │
│  Promotion complete. canary is now stable.                                   │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Manual Canary Interaction

Engineers can interact with an in-progress canary:

```bash
# Check canary status
argocd app get auth-service --grpc-web

# Manually advance to next step (skip pause)
kubectl argo rollouts promote auth-service -n platform-core

# Manually abort and roll back
kubectl argo rollouts abort auth-service -n platform-core
kubectl argo rollouts undo auth-service -n platform-core

# View real-time rollout progress
kubectl argo rollouts get rollout auth-service -n platform-core --watch
```

### Canary Analysis Failure — Automatic Rollback

If an `AnalysisRun` fails (error rate > 1% or p99 > 500ms):

1. ArgoCD Rollouts sets the Rollout phase to `Degraded`.
2. Traffic weight is immediately set back to 0% on canary.
3. Canary ReplicaSet is scaled down.
4. Stable ReplicaSet continues serving 100% of traffic.
5. PagerDuty P2 alert fires: `CanaryDeploymentFailed` with link to AnalysisRun details.
6. The failed image tag is recorded in the deploy audit log (GCS bucket).

---

## 3. Emergency Rollback Workflow

**Trigger:** Production incident caused by a recent deployment.
**Target:** Complete rollback within 5 minutes (SLO-D3).
**Who:** On-call engineer.

```
┌─────────────────────────────────────────────────────────────────────────────┐
│  EMERGENCY ROLLBACK WORKFLOW                                                 │
│                                                                              │
│  Prerequisites:                                                              │
│    • On-call engineer has ArgoCD `admin` role (via Okta group)               │
│    • VPN connection active (ArgoCD is on private endpoint)                   │
│    • Incident declared in PagerDuty (creates incident channel in Slack)      │
│                                                                              │
│  Option A: ArgoCD UI Rollback (preferred — no CLI required)                 │
│  ──────────────────────────────────────────────────────────────────────────  │
│  [0:00] Open https://argocd.internal.game-studio.com                         │
│  [0:30] Locate the affected Application                                      │
│  [1:00] Click "History and Rollback" → select previous healthy revision      │
│  [1:30] Click "Rollback" → confirm in dialog                                 │
│  [2:00] ArgoCD begins rolling back (RollingUpdate with previous image tag)   │
│  [4:00] Rollout complete, health check passes                                │
│  [4:30] Verify in Grafana: error rate drops to 0                             │
│                                                                              │
│  Option B: ArgoCD CLI Rollback                                               │
│  ──────────────────────────────────────────────────────────────────────────  │
│  $ argocd login argocd.internal.game-studio.com --sso                        │
│  $ argocd app history auth-service                                            │
│  (lists revisions with timestamps and git SHAs)                              │
│  $ argocd app rollback auth-service <previous-revision-id>                   │
│  $ argocd app wait auth-service --health --timeout 300                       │
│                                                                              │
│  Option C: Git revert (if rollback via ArgoCD is not available)             │
│  ──────────────────────────────────────────────────────────────────────────  │
│  $ git revert <bad-commit-sha> --no-edit                                     │
│  $ git push origin main                                                      │
│  (CI/ArgoCD pipeline triggers deploy of reverted state)                     │
│  NOTE: This adds ~10 minutes due to CI pipeline execution.                  │
│        Use Options A or B for SLO-D3 compliance.                            │
│                                                                              │
│  Post-Rollback Actions (required within 1 hour):                            │
│    1. Confirm error rate is back to baseline in Grafana                      │
│    2. Update PagerDuty incident: "Mitigated via rollback to <sha>"           │
│    3. Create GitHub issue: "Post-mortem: <service> rollback <date>"          │
│    4. Schedule post-mortem within 5 business days                            │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## 4. Hotfix Workflow

**Trigger:** Critical bug in production requires immediate fix without going through the full canary progression.
**Who:** On-call engineer + on-call lead approval.

```
┌─────────────────────────────────────────────────────────────────────────────┐
│  HOTFIX WORKFLOW                                                              │
│                                                                              │
│  1. Declare incident in PagerDuty (P0 or P1)                                 │
│                                                                              │
│  2. Create hotfix branch from the last known-good tag                        │
│     $ git checkout -b hotfix/auth-jwt-validation-fix v1.2.3                  │
│     (cherry-pick or write minimal fix)                                       │
│                                                                              │
│  3. PR targets main, not a feature branch                                    │
│     ├─ CI runs: unit tests + Trivy (required — no security bypass)           │
│     └─ One approver required (reduced from standard two-reviewer policy)     │
│        Approver must be an on-call lead or service owner                     │
│                                                                              │
│  4. Merge to main                                                             │
│     └─ CI pipeline runs (same as standard: build, scan, push)                │
│                                                                              │
│  5. Bypass canary: ArgoCD ApplicationSet override                            │
│     └─ For auth-service and game-engine (which normally canary):             │
│        The on-call engineer sets a temporary ArgoCD parameter override:      │
│        argocd app set auth-service -p rollout.skipCanary=true                │
│        This causes ArgoCD Rollout to use a direct RollingUpdate strategy     │
│        instead of the canary steps for this single revision.                 │
│        Override is automatically removed after Healthy status confirmed.     │
│                                                                              │
│  6. Monitor for 10 minutes post-deploy                                       │
│     ├─ Grafana: error rate, latency                                          │
│     └─ If degraded: execute emergency rollback workflow (§3)                 │
│                                                                              │
│  7. Post-hotfix actions (required within 24 hours):                          │
│     ├─ Cherry-pick hotfix commit to any relevant release branches            │
│     ├─ Add regression test covering the bug                                  │
│     └─ Post-mortem: why did this bug reach production?                       │
│                                                                              │
│  Audit trail: PagerDuty incident ID links to:                                │
│    • GitHub PR (hotfix commit)                                               │
│    • ArgoCD rollout history (deploy event)                                   │
│    • Grafana incident annotation (marks the deploy + recovery time)          │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## 5. Blue-Green Workflow for Database Migrations

Database schema migrations require special handling because:
1. The new schema may be incompatible with the old application version.
2. Rolling back a migration mid-deployment could corrupt data.

The blue-green pattern ensures the old application version runs alongside the new during the migration window.

```
┌─────────────────────────────────────────────────────────────────────────────┐
│  BLUE-GREEN DATABASE MIGRATION WORKFLOW                                      │
│                                                                              │
│  Prerequisites:                                                              │
│    • Migration must be backward-compatible (expand-contract pattern):        │
│      Phase 1: ADD new column (nullable, no default)     — backward-compat   │
│      Phase 2: Deploy new app version (reads both old+new column)            │
│      Phase 3: Backfill data to new column               — data migration     │
│      Phase 4: Make new column required                  — forward-compat     │
│      Phase 5: Remove old column in a future release                         │
│                                                                              │
│  Workflow:                                                                   │
│  ─────────────────────────────────────────────────────────────────────────  │
│  [T-30 min] Pre-migration:                                                   │
│    • Announce migration window in #deploy-notifications                      │
│    • Take database snapshot (Cloud SQL automated backup)                     │
│    • Verify replication lag on read replicas < 100ms                         │
│                                                                              │
│  [T+0] Deploy v2 application (blue-green, no traffic yet):                  │
│    • Deploy new app version as a separate Kubernetes Deployment              │
│      (named: auth-service-v2, same namespace, different label selector)      │
│    • v1 (blue) continues serving 100% of traffic                             │
│    • v2 (green) starts with 0% traffic weight                               │
│                                                                              │
│  [T+2] Run migration on the database:                                        │
│    • Execute schema migration via a Kubernetes Job:                          │
│      kubectl create job --from=cronjob/db-migrate db-migrate-<timestamp>     │
│    • Monitor migration progress in Job logs                                  │
│    • v1 (old app) works fine: new column is nullable, ignored by old code    │
│                                                                              │
│  [T+10] Verify migration success:                                            │
│    • Run smoke test against v2 pod directly (via port-forward)               │
│    • Check application logs for any migration-related errors                 │
│                                                                              │
│  [T+12] Traffic cutover (fast — <1 minute):                                  │
│    • Update NGINX Ingress weight: v1→0%, v2→100%                             │
│    • OR update Kubernetes Service selector: app=auth-service-v2              │
│                                                                              │
│  [T+15] Validation:                                                          │
│    • Monitor error rate for 5 minutes                                        │
│    • If OK: scale v1 Deployment to 0 replicas                                │
│    • If NOT OK: reverse traffic cutover (restore to v1 in <1 minute)         │
│                                                                              │
│  [T+30] Cleanup:                                                             │
│    • Delete v1 Deployment (keep for 24h as emergency fallback)               │
│    • Update GitOps repo: remove blue-green override, normalize to            │
│      single Deployment pointing to v2                                        │
│                                                                              │
│  Approved latency tolerance during cutover: ≤ 2 seconds of elevated latency │
│  (not errors) on the migrating service. All other services unaffected.      │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## 6. New Service Onboarding Workflow

**When:** A new microservice is added to the platform.

```
1. Create service repository from the platform template
   (includes: Dockerfile, basic Helm chart, GitHub Actions workflow, go.mod)

2. Platform Engineering creates:
   a. Kubernetes namespace (added to IaC Terraform module)
   b. ArgoCD Application (added to gitops/apps/ directory)
   c. Artifact Registry repository for the new service
   d. Vault path for service secrets
   e. ServiceMonitor for Prometheus scraping
   f. PodDisruptionBudget

3. Service team implements:
   a. /healthz/live and /healthz/ready endpoints
   b. Prometheus metrics (minimum: http_requests_total, http_request_duration_seconds)
   c. Structured JSON logging (see observability module)
   d. Integration test suite (minimum: health check, happy path, error path)
   e. Helm values-prod.yaml with production resource requests

4. First deployment to dev environment (auto-apply from main)

5. Load test in staging: verify HPA triggers correctly

6. Production deployment: standard workflow (§1)
```

---

*Module: Deployment · File: workflows.md · Last updated: 2026-05-20*
