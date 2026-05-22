# Auth Module — Index

**Service Name:** `auth-service`  
**Domain:** 01-platform-core  
**Revision:** 1.0.0  
**Status:** In Progress  
**Owner:** Core Platform Team  
**Deployment Target:** Kubernetes namespace `platform-core`  
**Internal DNS:** `auth-service.platform-core.svc.cluster.local`

---

## Purpose

The Auth module is the single source of truth for all identity and access management on the platform. It issues, validates, and revokes JWTs; manages OAuth2 provider integrations; and enforces role-based access control across all downstream services. No user or service request that touches authenticated resources bypasses this module's token lifecycle.

---

## API Surface Summary

| Method | Path | Auth Required | Description |
|---|---|---|---|
| POST | `/v1/auth/register` | None | Register a new user account |
| POST | `/v1/auth/login` | None | Authenticate with email + password |
| POST | `/v1/auth/refresh` | None (refresh token) | Rotate access + refresh token pair |
| DELETE | `/v1/auth/logout` | Bearer access token | Invalidate current session |
| POST | `/v1/auth/oauth/callback` | None | Handle OAuth2 provider callback |
| GET | `/v1/auth/me` | Bearer access token | Return current user's profile |
| POST | `/v1/auth/mfa/setup` | Bearer access token | Initiate TOTP setup (Phase 3) |
| POST | `/v1/auth/mfa/verify` | Bearer access token | Verify TOTP code (Phase 3) |
| POST | `/v1/auth/passkey/register` | Bearer access token | Register WebAuthn credential (Phase 4) |
| POST | `/v1/auth/passkey/authenticate` | None | Authenticate via passkey (Phase 4) |

Full request/response schemas are documented in [architecture.md](./architecture.md).

---

## Dependency Graph

```
auth-service
  ├── PostgreSQL (users, oauth_accounts, refresh_tokens)
  ├── Redis (session store, token blocklist, rate limiter counters)
  ├── HashiCorp Vault (RSA private key for JWT signing)
  ├── NATS JetStream (publishes: user.created, user.logged_in, user.logged_out)
  └── OAuth Providers (Google, GitHub, Discord) [external HTTPS]
```

---

## Spec Files

| File | Description |
|---|---|
| [mission.md](./mission.md) | Mission, success criteria, SLOs, failure modes |
| [architecture.md](./architecture.md) | JWT architecture, schemas, sequence diagrams, API contracts |
| [tech-stack.md](./tech-stack.md) | Technology choices, versions, rationale |
| [workflows.md](./workflows.md) | Registration, login, OAuth, refresh, logout flows |
| [roadmap.md](./roadmap.md) | Phased delivery plan |
| [testing.md](./testing.md) | Test specifications across all test types |

---

## Key Design Decisions

1. **RS256 over HS256**: Asymmetric signing allows any service to validate tokens using the public key without access to the signing secret. This is critical for zero-trust: services never need to call back to auth-service for inline token validation.

2. **Opaque refresh tokens**: Refresh tokens are not JWTs — they are random 256-bit values stored SHA-256 hashed in PostgreSQL. This allows immediate revocation without blocklist lookups.

3. **Redis blocklist for access token revocation**: Access tokens are short-lived (15 min). For immediate revocation (logout, account suspension), the JTI (JWT ID) is stored in Redis with TTL equal to the remaining token lifetime. Blocklist check adds ~1ms to gateway validation.

4. **No server-side session for API access**: Access tokens are stateless. Session state (device info, last seen) is stored in Redis only for security monitoring, not for request authorization.
