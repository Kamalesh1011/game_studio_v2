# 09 — Infrastructure

**Platform-Specs · Infrastructure Layer**

This directory contains the engineering specifications for every infrastructure concern of the AI-native Game Creation Operating System. All specs are written to production-grade depth — no placeholders, no hand-waving.

---

## Directory Map

```
09-infrastructure/
├── INDEX.md                           ← this file
├── deployment/
│   ├── mission.md
│   ├── architecture.md
│   ├── tech-stack.md
│   ├── workflows.md
│   ├── roadmap.md
│   └── testing.md
├── observability/
│   ├── mission.md
│   ├── architecture.md
│   ├── tech-stack.md
│   ├── workflows.md
│   ├── roadmap.md
│   └── testing.md
├── autoscaling/
│   ├── mission.md
│   ├── architecture.md
│   ├── tech-stack.md
│   ├── workflows.md
│   ├── roadmap.md
│   └── testing.md
└── infrastructure-as-code/
    ├── mission.md
    ├── architecture.md
    ├── tech-stack.md
    ├── workflows.md
    ├── roadmap.md
    └── testing.md
```

---

## Module Summaries

### [Deployment](./deployment/)
Manages the full lifecycle of deploying, updating, and rolling back platform services.
- **Mission:** Any service deployed or rolled back within 10 minutes.
- **Key SLOs:** Pipeline end-to-end <15 min · Zero HTTP 5xx during deploy · Rollback <5 min.
- **Core tech:** Kubernetes 1.29, Helm 3.14, ArgoCD 2.10, GitHub Actions, Trivy 0.49.

### [Observability](./observability/)
Provides full-stack visibility into platform health, performance, and reliability.
- **Mission:** Every production issue detected before users report it.
- **Key SLOs:** Alert within 2 min of SLO breach · 100% trace coverage on critical paths · Dashboard staleness <30 s.
- **Core tech:** OpenTelemetry Go SDK 1.24, Jaeger 1.55, Prometheus 2.51, Grafana 10.4, Loki 2.9.

### [Autoscaling](./autoscaling/)
Matches compute capacity to demand automatically, balancing performance against cost.
- **Mission:** Handle 10× traffic spikes within 3 minutes with no service degradation.
- **Key SLOs:** Scale-up <3 min · Scale-down <10 min · Cold-start overhead <300 ms.
- **Core tech:** Kubernetes HPA, KEDA 2.13, Cluster Autoscaler 1.29, Prometheus Adapter 0.11, VPA 0.15.

### [Infrastructure as Code](./infrastructure-as-code/)
Ensures every cloud resource is defined in version-controlled Terraform, applied automatically.
- **Mission:** Every infrastructure change requires a PR, passes automated validation, and is applied without manual steps.
- **Key SLOs:** `terraform plan` <5 min · `terraform apply` <20 min · Drift alert within 1 hr.
- **Core tech:** Terraform 1.7, Terraform Cloud, HashiCorp Vault 1.16, Terratest, GCP, Cloudflare.

---

## Cross-Cutting Concerns

| Concern | Owner | Details |
|---|---|---|
| Secrets management | IaC module | HashiCorp Vault, never plaintext in state |
| Network isolation | Deployment + IaC | GKE private cluster, VPC-native, namespace NetworkPolicy |
| Cost governance | Autoscaling + IaC | Spot instances for batch, VPA recommendations, monthly review |
| Compliance | All modules | Binary Authorization, Trivy scanning, audit logs in GCS |
| Disaster recovery | Deployment + IaC | Multi-region Phase 8, PITR on all databases |

---

## Engineering Principles

1. **GitOps-first.** No human applies infrastructure manually in production. Every change flows through a PR → review → automated-apply pipeline.
2. **Observability by default.** Every new service ships with metrics, structured logs, and distributed traces on day one — not as a follow-up.
3. **Fail safe, not fail closed.** Autoscaling prefers over-provisioning to under-provisioning. Canary deployments stop at the first error signal.
4. **Least privilege everywhere.** Workload Identity replaces service account key files. NetworkPolicies default-deny. Vault leases are short-lived.
5. **Cost is a feature.** Spot instances, scale-to-zero for idle sandboxes, VPA right-sizing — cost efficiency is tracked on the same roadmap as reliability.

---

## Status Legend (used in all roadmaps)

| Symbol | Meaning |
|---|---|
| 🔴 | Not started |
| 🟡 | In progress |
| 🟢 | Complete |
| ⚫ | Blocked |

---

*Last updated: 2026-05-20 · Platform version: 0.1.0-alpha*
