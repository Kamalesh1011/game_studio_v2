# Auth Module: Roadmap

## Phase 1: Core Authentication (Weeks 1-4)
**Goal:** Establish secure, scalable baseline authentication using Email/Password.
*   **Week 1:** Initialize Golang Fiber project, configure MongoDB connection with indexes (`email`, `username`), implement Argon2id hashing.
*   **Week 2:** Implement JWT issuance (RS256) and validation middleware. Set up HashiCorp Vault for key management.
*   **Week 3:** Implement Refresh Token logic (rotation, hashing) and MongoDB `refresh_tokens` collection.
*   **Week 4:** Implement Logout (JTI blocklist), Rate Limiting (using MongoDB TTL indexes or Redis if configured), and comprehensive unit testing.
*   **Gate Criteria:** Sustains 1,000 concurrent logins with <100ms p99 latency. JWT signature validation works correctly via public key.

## Phase 2: Third-Party Identity Providers (Weeks 5-8)
**Goal:** Reduce signup friction by supporting OAuth2 providers.
*   **Week 5:** Implement generic OAuth2 callback handler and `oauth_accounts` linking logic.
*   **Week 6:** Integrate GitHub OAuth (focusing on developer/creator onboarding).
*   **Week 7:** Integrate Discord OAuth (focusing on gamer/community onboarding).
*   **Week 8:** Integrate Google OAuth. E2E testing of token exchanges and account collision handling.
*   **Gate Criteria:** OAuth round-trip completes in <500ms. Account linking works seamlessly without creating duplicate users.

## Phase 3: Enhanced Security & MFA (Weeks 9-12)
**Goal:** Protect high-value creator accounts and platform administrators.
*   **Week 9:** Implement TOTP (Time-Based One-Time Password) generation and validation (RFC 6238).
*   **Week 10:** Implement backup codes generation and consumption logic.
*   **Week 11:** Update login flows to require MFA challenges for users who have it enabled.
*   **Week 12:** Enforce MFA mandatory policies for `MODERATOR` and `ADMIN` roles.
*   **Gate Criteria:** MFA flow adds <50ms to total login latency. Backup codes correctly invalidate upon use.

## Phase 4: Passkeys & WebAuthn (Weeks 13-16)
**Goal:** Transition toward a passwordless, phishing-resistant future.
*   **Week 13-14:** Implement WebAuthn Level 3 registration and attestation flows.
*   **Week 15:** Implement passkey assertion (login) flows.
*   **Week 16:** Final security audits and rollback strategy formulation.

## Dependencies
*   **MongoDB Cluster:** Must be highly available and provisioned before Week 1.
*   **HashiCorp Vault:** Must be operational for RSA key management before Week 2.
*   **SSE Infrastructure:** Necessary for real-time authentication state updates (e.g., cross-tab login syncing) starting Phase 2.
