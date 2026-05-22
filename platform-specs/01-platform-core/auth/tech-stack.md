# Auth Module: Tech Stack

## Component Technologies

| Component | Technology | Version | Rationale |
|-----------|------------|---------|-----------|
| **Core Service** | Golang + Fiber | 1.22+ / 2.52+ | Fiber provides an Express-like router with extreme low-latency performance required for Auth endpoints. Go's concurrency model handles massive auth spikes efficiently. |
| **Database** | MongoDB | 7.0+ | Official Go Driver (`go.mongodb.org/mongo-driver`). Provides flexible schemas while enforcing uniqueness constraints on critical fields (email, username). |
| **JWT Generation** | `golang-jwt/jwt/v5` | v5.2+ | Industry standard implementation for robust RS256 signing and claim validation. |
| **OAuth2 Client** | `golang.org/x/oauth2` | v0.18+ | Standard library extended package for handling stateful OAuth flows securely. |
| **Password Hashing** | `crypto/argon2` | stdlib | Argon2id is the current industry standard, resistant to GPU cracking and side-channel attacks. Configured for 64MB memory, 3 iterations, 4 parallelism. |
| **Secrets Engine** | HashiCorp Vault | 1.16+ | Securely stores and dynamically provides the RSA private keys used for JWT signing and database credentials. |

## Alternatives Considered

*   **Keycloak**: Evaluated for out-of-the-box identity management. Rejected due to its heavy JVM footprint (minimum 2GB memory baseline) and complex operational overhead for a small, agile infrastructure team.
*   **Auth0 / Clerk**: Evaluated for managed auth. Rejected due to cost at scale (e.g., $0.023/MAU translates to exorbitant monthly fees at 1M+ players) and strict vendor lock-in that complicates custom RBAC integration for our unique `CREATOR` and `PRO_CREATOR` tierings.
*   **PostgreSQL**: Originally planned, but superseded by MongoDB to align the entire platform's database layer onto a single, horizontally scalable document store, minimizing operational surface area. Unique constraints in MongoDB provide equivalent integrity for Auth data.
