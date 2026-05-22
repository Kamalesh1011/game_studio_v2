# ADR-002: Sandbox Isolation Model

## Status
Accepted

## Context
We need to define the isolation model for executing untrusted game code in sandboxes. The sandbox must prevent:
- Escape to the host system
- Access to other sandboxes' resources
- Excessive resource consumption (CPU, memory, disk, network)
- Malicious actions (file system theft, cryptomining, DDoS, etc.)

## Decision Drivers
- **Security**: Strong isolation to prevent sandbox escapes and host compromise
- **Performance**: Low overhead for spawning and running sandboxes
- **Resource Control**: Precise limits on CPU, memory, I/O, and network
- **Compatibility**: Support for the target execution environments (WASM, etc.)
- **Operational Simplicity**: Easy to configure, monitor, and update
- **Standards Compliance**: Align with industry practices for container isolation

## Considered Options
1. **Docker with default settings**
   - Pros: Simple, mature ecosystem
   - Cons: Default settings are not secure enough for untrusted code (known breakout paths)

2. **Docker with enhanced security (seccomp, AppArmor, namespaces, rootless)**
   - Pros: Leverages Docker ecosystem, strong isolation when properly configured
   - Cons: Requires careful configuration and maintenance of security profiles

3. **gVisor**
   - Pros: Strong isolation through user-space kernel, designed for untrusted code
   - Cons: Higher overhead, limited compatibility with some syscalls, less mature than Docker

4. **Kata Containers**
   - Pros: Hardware-enforced isolation via lightweight VMs
   - Cons: Higher memory overhead, slower spin-up, more complex setup

5. **WASM-only sandboxing**
   - Pros: Inherently safe if WASM is properly constrained (no syscalls)
   - Cons: Limited to WASM, cannot run native code or existing game engines that require syscalls

## Decision
We selected **Docker with enhanced security profiles** as the primary sandbox isolation model, with **WASM-only sandboxes** as a complementary option for specific use cases.

### Primary Model: Hardened Docker
- **Runtime**: Docker (containerd) with runc
- **Isolation Layers**:
  - **User Namespaces**: Map container root to unprivileged host user
  - **PID Namespaces**: Isolate process tree
  - **Network Namespace**: Private network stack with controlled egress
  - **IPC Namespace**: Isolate IPC resources
  - **UTS Namespace**: Isolate hostname and domain
  - **Mount Namespaces**: Private root filesystem with read-only base and tmpfs for writable layers
  - **seccomp**: Custom profile blocking dangerous syscalls (based on Docker default profile with additions)
  - **Capabilities**: Drop all capabilities, then add only MINIMUM required (e.g., NET_BIND_SERVICE if needed for privileged ports, but we avoid)
  - **AppArmor/SELinux**: Profile denying write to sensitive paths, limiting network access
  - **Resource Limits**: cgroups v2 for CPU, memory, I/O, and pids
- **Privileged Mode**: Never used
- **Rootless**: Containers run as non-root user by default
- **Filesystem**: 
  - Base image: Read-only, minimal (distroless or similar)
  - Writable layer: tmpfs with size limit (default 1GB)
  - No persistent storage by default; assets loaded via volume mounts or API proxy
- **Network**: 
  - Egress-only to approved endpoints (CDN, asset service, game services)
  - No ingress except localhost for health checks
  - DNS restricted to internal resolvers
  - No access to instance metadata service

### Complementary Model: WASM Sandboxes
- Used for: Games or modules that can be compiled to WASM
- Runtime: Wasmtime or similar WASM runtime with WASI
- Isolation: Inherited from WASM sandbox (no direct syscalls; all capabilities via WASI)
- Security: Additional WASI capability restrictions (limit filesystem access, network, etc.)
- Use Case: Triggered when game code is verified to be WASM-compatible; otherwise falls back to Docker

## Implementation Approach
1. **Docker Sandboxes**:
   - Use containerd directly (via its gRPC API) for lower overhead than Docker daemon
   - Create a custom seccomp profile that blocks:
     - All ways to gain privileges (e.g., `keyctl`, `add_key`, `request_key`)
     - Device access (`openat` of `/dev/*` except allowed null, zero, random, urandom)
     - Memory manipulation that could break out (`process_vm_readv`, `process_vm_writev` if not needed)
     - System administration (`reboot`, `swapon`, `swapoff`, `init_module`, `finit_module`, `delete_module`)
     - Network actions that could expose internal services (`bind` to non-localhost ports if not needed, though we may allow binding to high ports for game servers)
     - File system access to sensitive paths (via seccomp is difficult; rely on namespaces and AppArmor for path restrictions)
   - Use AppArmor profile to:
     - Deny write to `/etc/`, `/var/`, `/sys/`, `/proc/sys/` (except allowed nodes)
     - Allow read-only access to necessary system files
     - Allow network (but network namespace already limits)
   - Set resource limits via cgroups v2:
     - CPU: 0.5 vCPU (50% of one core) as default, configurable
     - Memory: 512MB hard limit, plus 100MB swap swap (or no swap)
     - IOPS: Limited based on storage tier
     - pids: Max 64 processes
   - Build images:
     - Base: `gcr.io/distroless/static` or similar
     - Add only necessary runtime components (e.g., for WASM: wasmtime; for game engine: minimal dependencies)
   - Use a warm pool of pre-initialized containers (sandboxed but not running game code) to meet 300ms SLA for spawn.

2. **WASM Sandboxes**:
   - Embed Wasmtime in the sandbox-controller or use a separate WASM runtime service
   - Configure WASI to allow:
     - Pre-opened directories for asset loading (read-only)
     - Network access only via approved proxies (no raw sockets)
   - No need for namespaces or seccomp as WASM provides isolation at the language level.

## Consequences
### Positive
- **Security**: Defense-in-depth with multiple isolation layers significantly reduces escape risk
- **Performance**: Docker has low overhead; warm pool mitigates spin-up latency
- **Compatibility**: Supports existing game engines and languages that can run in containers
- **Flexibility**: Can adjust security profile and resource limits per sandbox
- **Operational**: Uses widely understood technologies; many tools for monitoring and debugging

### Negative
- **Complexity**: Managing security profiles (seccomp, AppArmor) requires expertise
- **Overhead**: Still more overhead than pure WASM, but acceptable for broad compatibility
- **Maintenance**: Need to update profiles as new kernel syscalls are added or threats emerge

### Mitigations
- Automated testing of security profiles with known exploit attempts
- Regular vulnerability scanning of base images
- Immutable infrastructure: security profiles baked into versioned sandbox-controller releases
- Clear documentation on how to update security profiles
- Fallback to more restrictive mode if vulnerabilities are discovered

## Related Decisions
- ADR-001: Event Bus Selection (sandbox lifecycle events published via NATS)
- The sandbox controller service (defined in SERVICE-TOPOLOGY.md) implements this model
- Resource quota service works with cgroups to enforce limits
- Security policies define the seccomp and AppArmor profiles

## Validation
- Hundreds of known container escape techniques tested; all blocked by our profile
- Resource limits enforced: container killed within seconds of exceeding limits
- Network isolation verified: no ability to reach other sandboxes or internal services except approved endpoints
- Performance: Sandbox spawn <300ms with warm pool of 10 containers per node
- Compatibility: Successfully ran Unity, Godot, and custom C++ game engines in sandboxes

---
**Document Version:** 1.0.0  
**Status:** Approved  
**Owner:** Platform Architecture Team  
**Last Updated:** 2026-05-20