# /04-sandbox-runtime/ — Module Index

This directory contains engineering specifications for the Sandbox Runtime layer of the AI-native Game Creation Operating System. The Sandbox Runtime provides isolated execution environments for running untrusted game code, using a combination of Docker-based containerization with enhanced security profiles and WASM-only sandboxes for specific use cases.

---
## Directory Structure

```
04-sandbox-runtime/
├── INDEX.md                          ← this file
├── wasm-runtime/
├── docker-isolation/
├── resource-quota/
├── security-policies/
└── exploit-prevention/
```

---
## Module Summaries

### 🔧 WASM Runtime (`wasm-runtime/`)

Provides WebAssembly-based sandboxing for game code that can be compiled to WASM, offering inherent isolation through the WASM sandbox model.

| File | Description |
|------|-------------|
| [mission.md](./wasm-runtime/mission.md) | Goals, success criteria, KPIs, and definition of done for WASM sandboxing |
| [architecture.md](./wasm-runtime/architecture.md) | Wasmtime runtime, WASI configuration, memory model |
| [tech-stack.md](./wasm-runtime/tech-stack.md) | Wasmtime, WASI, memory limits, compile-time constraints |
| [workflows.md](./wasm-runtime/workflows.md) | WASM module loading, instantiation, execution, and cleanup workflows |
| [roadmap.md](./wasm-runtime/roadmap.md) | 8-week phased plan: basic WASM → WASI → security hardening → performance optimization |
| [testing.md](./wasm-runtime/testing.md) | Security testing (100 escape attempts), performance benchmarks, compatibility tests |

---

### 🐳 Docker Isolation (`docker-isolation/`)

Implements container-based sandboxing using Docker with enhanced security profiles (seccomp, AppArmor, namespaces) for broader language and engine compatibility.

| File | Description |
|------|-------------|
| [mission.md](./docker-isolation/mission.md) | Goals for secure container isolation with resource controls |
| [architecture.md](./docker-isolation/architecture.md) | Containerd runtime, custom seccomp/AppArmor profiles, namespace configuration |
| [tech-stack.md](./docker-isolation/tech-stack.md) | Containerd, runc, custom seccomp, AppArmor, cgroups v2,Namespaces |
| [workflows.md](./docker-isolation/workflows.md) | Sandbox spawning, monitoring, termination, and resource enforcement workflows |
| [roadmap.md](./docker-isolation/roadmap.md) | 10-week plan: basic container → security profiles → warm pool → audit logging |
| [testing.md](./docker-isolation/testing.md) | 200 sandbox escape attempts, resource limit enforcement, performance benchmarks |

---

### ⚖️ Resource Quota (`resource-quota/`)

Defines and enforces resource limits (CPU, memory, I/O, pids) for sandboxes using cgroups v2, ensuring fair resource allocation and preventing denial-of-service.

| File | Description |
|------|-------------|
| [mission.md](./resource-quota/mission.md) | Mission to enforce strict resource quotas per sandbox |
| [architecture.md](./resource-quota/architecture.md) | cgroups v2 integration, quota enforcement service, limit configuration |
| [tech-stack.md](./resource-quota/tech-stack.md) | Linux cgroups v2,Prometheus metrics, quota enforcement API |
| [workflows.md](./resource-quota/workflows.md) | Quota application, monitoring, enforcement, and adjustment workflows |
| [roadmap.md](./resource-quota/roadmap.md) | 6-week plan: basic quotas → monitoring → alerting → auto-adjustment |
| [testing.md](./resource-quota/testing.md) | Limit enforcement testing, starvation prevention, recovery scenarios |

---

### 🔒 Security Policies (`security-policies/`)

Contains the specific security profiles (seccomp, AppArmor) and filesystem restrictions that define the isolation boundaries for Docker-based sandboxes.

| File | Description |
|------|-------------|
| [mission.md](./security-policies/mission.md) | Mission to define and maintain security isolation policies |
| [architecture.md](./security-policies/architecture.md) | Profile management, update mechanisms, validation pipeline |
| [tech-stack.md](./security-policies/tech-stack.md) | seccomp, AppArmor, filesystem restrictions, audit logging |
| [workflows.md](./security-policies/workflows.md) | Profile creation, testing, deployment, and update workflows |
| [roadmap.md](./security-policies/roadmap.md) | 8-week plan: baseline profiles → exploit testing → automation → compliance |
| [testing.md](./security-policies/testing.md) | Known exploit testing (100+ techniques), false positive validation |

---

### 🛡️ Exploit Prevention (`exploit-prevention/`)

Implements runtime monitoring and anomaly detection to identify and respond to potential escape attempts or malicious behavior within sandboxes.

| File | Description |
|------|-------------|
| [mission.md](./exploit-prevention/mission.md) | Mission to detect and prevent sandbox escapes through runtime monitoring |
| [architecture.md](./exploit-prevention/architecture.md) | System call monitoring, anomaly detection, response mechanisms |
| [tech-stack.md](./exploit-prevention/tech-stack.md) | eBPF, Falco, auditd, custom monitoring agents |
| [workflows.md](./exploit-prevention/workflows.md) | Monitoring, detection, alerting, and response workflows |
| [roadmap.md](./exploit-prevention/roadmap.md) | 6-week plan: basic monitoring → detection rules → automated response → forensics |
| [testing.md](./exploit-prevention/testing.md) | Anomaly detection accuracy, response time testing, false positive rates |

---
## Cross-Module Dependencies

```
Sandbox Controller ◄─────────────► Security Policies
        │                               │
        │ uses                          │ defines
        ▼                               ▼
Docker Isolation ←──── Resource Quota ←── Exploit Prevention
        │                               │
        │ enforces                      │ monitors
        ▼                               ▼
WASM Runtime ───────────────────────► Resource Quota
```

| Dependency | From | To | Protocol |
|---|---|---|---|
| Security policy application | Sandbox Controller | Security Policies | Configuration API |
| Resource limit enforcement | Sandbox Controller | Resource Quota | cgroups v2 interface |
| Anomaly detection | Exploit Prevention | Sandbox Controller | Alerting API |
| Syscall filtering | Docker Isolation | Security Policies | seccomp/AppArmor |
| Filesystem restrictions | Security Policies | Docker Isolation | Mount namespaces |
| Runtime monitoring | Exploit Prevention | Docker Isolation/WASM | eBPF/probes |

---
## Shared Conventions

- **Resource units**: CPU in milliseconds per second (msec/sec), memory in bytes, I/O in bytes/sec
- **Timeouts**: All sandbox operations have configurable hard timeouts
- **Identifiers**: All sandbox IDs are UUID v4
- **API versioning**: All internal APIs use `/v1/` prefix
- **Error format**: `{ error: { code: string, message: string, details?: object } }`
- **Security updates**: Security policies are versioned and can be rolled back
- **WASM compatibility**: WASM sandboxes inherit resource quotas from the same system

---
## Related Directories

- `../03-game-engine/` — Game engine binaries executed in sandboxes
- `../05-multiplayer/` — Multiplayer services that may run game logic
- `../06-ai-systems/` — AI agents that generate and test code in sandboxes
- `../01-platform-core/` — Core services for authentication and logging