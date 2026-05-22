# 00-foundation — Engineering Foundation

This directory contains the engineering foundation specifications that govern the entire platform. These documents establish the source of truth for spec governance, module ownership, dependency management, workflows, and key architectural decisions.

## Files

| File | Description |
|------|-------------|
| [spec-system.md](./spec-system.md) | How specs are written, versioned, and enforced |
| [module-ownership.md](./module-ownership.md) | Owner map: every module → team → on-call |
| [dependency-graph.md](./dependency-graph.md) | Full module dependency tree |
| [workflow-map.md](./workflow-map.md) | Cross-system workflow index |
| [adr/ADR-001](./adr/ADR-001-event-bus-selection.md) | Event bus selection rationale |
| [adr/ADR-002](./adr/ADR-002-sandbox-isolation-model.md) | Sandbox isolation model |
| [adr/ADR-003](./adr/ADR-003-multiplayer-sync-strategy.md) | Multiplayer sync strategy |
| [adr/ADR-004](./adr/ADR-004-concept-graph-storage.md) | Concept graph storage decision |

## Specification Requirements

Every file in this directory MUST contain:
- Clear purpose and scope
- Version tracking (if applicable)
- Ownership and maintenance responsibility
- References to related specifications where appropriate
- Compliance validation criteria