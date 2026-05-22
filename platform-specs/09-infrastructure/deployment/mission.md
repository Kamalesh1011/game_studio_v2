# Deployment — Mission

## Mission Statement

**Ensure reliable, repeatable, zero-downtime deployments of all platform services.**

Any engineer on the team can deploy any service to production in under ten minutes — or roll it back in under five — without memorizing procedure docs, acquiring elevated access, or causing user-visible disruption. The deployment system is itself reliable: it is not a source of incidents.

---

## Problem Statement

Without a principled deployment system, the following failure modes emerge and compound:

| Failure Mode | Consequence |
|---|---|
| Manual shell commands applied to production | Unreviewed, unaudited changes; no rollback path |
| Long deployment windows (>30 min) | Extended blast radius; engineers afraid to deploy → deploys become rare and risky |
| Per-service ad-hoc CI scripts | Inconsistent build artefacts; image provenance unknown |
| No canary mechanism | A broken release hits 100% of users immediately |
| Missing health checks post-deploy | A broken deployment is not detected until users complain |
| Image vulnerabilities | Supply-chain attack surface; compliance failure |

This module eliminates all of the above through GitOps, standardized pipelines, and automated health verification.

---

## Service-Level Objectives (SLOs)

These are contractual targets. Breaching any SLO triggers a P2 alert and a root-cause review.

### SLO-D1 — Deployment Pipeline End-to-End Duration

| Field | Value |
|---|---|
| **Definition** | Wall-clock time from the moment a commit is merged to `main` until ArgoCD reports the new revision as `Healthy` in production. |
| **Target** | ≤ 15 minutes (P99 over rolling 30-day window) |
| **Measurement** | GitHub Actions workflow duration + ArgoCD sync duration, recorded as `platform_deploy_pipeline_duration_seconds` Prometheus metric. |
| **Breach threshold** | Any single deployment exceeding 20 minutes triggers investigation. Three consecutive breaches in 7 days → team retrospective. |

### SLO-D2 — Zero-Downtime During Deploy

| Field | Value |
|---|---|
| **Definition** | The HTTP 5xx error rate (measured at the load balancer) must remain at 0.00% throughout any rolling deployment. Transient connection resets (TCP RST, HTTP 502) must also be zero. |
| **Target** | 0 HTTP 5xx responses during any rolling deployment window. |
| **Measurement** | Synthetic load test (500 req/s via `k6`) running continuously against the production ingress during every deploy. 5xx count exported as `platform_deploy_error_count_total`. |
| **Exception** | A pre-approved blue-green database migration cutover may tolerate up to 2 seconds of elevated latency (not errors) on the affected service only. |

### SLO-D3 — Rollback Capability

| Field | Value |
|---|---|
| **Definition** | Time from an on-call engineer issuing a rollback command (ArgoCD UI or CLI) to the previous revision being `Healthy` and serving traffic. |
| **Target** | ≤ 5 minutes (P99) |
| **Measurement** | Rollback exercises in staging (monthly), timing recorded manually. Production rollback times logged in incident reports. |
| **Automation** | ArgoCD auto-rollback is enabled for services with an `Application` health check configured — if the new revision degrades to `Degraded` within 5 minutes of promotion, ArgoCD reverts automatically. |

### SLO-D4 — Image Vulnerability Gate

| Field | Value |
|---|---|
| **Definition** | No container image with CRITICAL or HIGH CVEs (CVSS ≥ 7.0) is deployed to production. |
| **Target** | 100% compliance (zero exemptions without Security team approval). |
| **Measurement** | Trivy scan exit code in CI pipeline. Failed scans block the `build` job. |

---

## Success Metrics

Beyond SLOs, the following metrics indicate the deployment system is healthy:

| Metric | Target | Review cadence |
|---|---|---|
| Deployment frequency (deploys/week, per service) | ≥ 5 deploys/week per active service | Monthly |
| Change Failure Rate (% of deploys requiring rollback) | < 5% | Monthly |
| Mean Time To Restore (MTTR for deploy-caused incidents) | < 15 min | Per incident |
| Deployment coverage (% of services using standardized pipeline) | 100% | Quarterly |
| Stale image age (days since last deploy to prod) | < 14 days for any service | Weekly alert |

---

## Non-Goals

This module explicitly does **not** own:

- **Feature flags**: Managed by the application layer (LaunchDarkly integration is out of scope for the deployment module itself).
- **Database schema migrations**: Ownership lives with each service team; the deployment module provides the blue-green migration *pattern* only.
- **CDN cache invalidation**: Post-deploy CDN purging is the responsibility of the Cloudflare Terraform module in the IaC module.
- **End-to-end functional testing**: Smoke tests are owned by each service's own test suite. The deployment module invokes them but does not define them.

---

## Stakeholders

| Role | Responsibility |
|---|---|
| Platform Engineering | Own and maintain deployment infrastructure, CI templates, Helm chart standards |
| All service teams | Adopt standard Dockerfile format, write health check endpoints, define smoke tests |
| Security | Approve Trivy CVE exemptions, review base image changes |
| On-call engineers | Execute rollbacks, follow runbooks in incidents |
| SRE | Define and review SLOs, run monthly rollback exercises |

---

*Module: Deployment · Last updated: 2026-05-20*
