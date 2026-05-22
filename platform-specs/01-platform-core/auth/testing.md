# Auth Module: Testing Strategy

## 1. Unit Testing
Target code coverage: **95%+** for the `auth` domain logic.

*   **JWT Issuance/Validation:** Verify claims (`sub`, `roles`, `exp`) are perfectly encoded. Verify that tampering with the payload fails signature validation. Verify expired tokens fail validation.
*   **Password Hashing:** Ensure Argon2id salt generation is random per user. Verify `ComparePasswordAndHash` operates in constant time.
*   **Token Rotation:** Mock MongoDB responses to test refresh token chaining. Specifically test the "Replay Attack" scenario where an old, revoked refresh token is submitted.
*   **Rate Limiting:** Simulate rapid failed login attempts and verify state transitions (Allowed -> Lockout).

## 2. Integration Testing
Testing interactions between the Go service and the MongoDB database.

*   **Complete Lifecycle:** Execute a programmatic flow: Register -> Login -> Refresh -> Logout -> attempt to use old JWT (must fail) -> attempt to use old Refresh Token (must fail).
*   **OAuth Callback Mocking:** Use HTTP test servers to mock GitHub/Google OAuth responses to ensure account linking works flawlessly when users have matching emails but different providers.
*   **Concurrency / Race Conditions:** Spawn 10 simultaneous Go routines attempting to use the same refresh token concurrently. Verify that the database constraints/locks ensure only **one** routine receives a new token pair, and the other 9 receive `401 Unauthorized`.

## 3. Load Testing
Using `k6` to validate performance SLOs.

*   **Login Endpoint Stress Test:** 10,000 sustained requests/second to `/v1/auth/login` for 5 minutes.
    *   *Target:* p99 latency < 200ms. Error rate < 0.01%.
*   **Validation Middleware Stress Test:** 50,000 sustained requests/second simulating internal microservices verifying a JWT.
    *   *Target:* CPU utilization remains below 70% across cluster; p99 latency < 5ms.

## 4. Security Testing
*   **Algorithm Confusion:** Attempt to pass an HMAC (HS256) signed token using the public RSA key as the secret. The validator must strictly enforce that the algorithm is RS256.
*   **Brute Force:** Automate 100 logins a second. Verify the IP/Email block engages exactly at the threshold.
*   **NoSQL Injection:** Pass malicious MongoDB operators (e.g., `{"$gt": ""}`) in the username and password fields to ensure the Go driver properly sanitizes inputs.
*   **CSRF on OAuth:** Submit an OAuth callback without the corresponding `state` cookie. Must immediately reject with `400 Bad Request`.

## 5. Chaos Engineering
Simulating infrastructure failures to ensure graceful degradation.

*   **MongoDB Outage:** Take the primary MongoDB node offline.
    *   *Expectation:* New logins/registrations fail gracefully (`503 Service Unavailable` with `Retry-After` headers). Existing users with valid JWTs **continue to function normally**, as JWT validation is stateless and requires only the public key.
*   **Vault Outage:** Disconnect HashiCorp Vault.
    *   *Expectation:* The Auth service continues operating using keys cached in memory. It alerts on failure to rotate keys, but avoids downtime.
