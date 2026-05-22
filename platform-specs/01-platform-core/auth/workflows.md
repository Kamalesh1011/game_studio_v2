# Auth Module: Workflows

## 1. Registration Flow
1. **Client Submission:** Client submits email, username, and password to `/v1/auth/register`.
2. **Validation:** System validates email format, username constraints (alphanumeric, 3-20 chars), and password strength (min 8 chars, 1 uppercase, 1 number).
3. **Collision Check:** System queries MongoDB: `db.users.findOne({ $or: [{email: req.email}, {username: req.username}] })`. If a match is found, return `409 Conflict`.
4. **Hashing:** Password is hashed using Argon2id (`crypto/argon2`).
5. **Database Insertion:** New user document inserted into `users` MongoDB collection.
6. **Token Issuance:** 
    *   RS256 JWT Access Token generated.
    *   SHA-256 Refresh Token generated and stored in `refresh_tokens`.
7. **Event Emission:** Async event `user.registered` pushed (via SSE to admin dashboards or to internal message bus).
8. **Response:** Tokens and user metadata returned to client.

## 2. Login Flow
1. **Client Submission:** Client submits email and password to `/v1/auth/login`.
2. **Rate Limiting:** Check MongoDB TTL collection for failed attempts against this email. If > 5, return `429 Too Many Requests`.
3. **Lookup:** Fetch user by email. If not found, return `401 Unauthorized` (do not reveal user existence).
4. **Verification:** Constant-time comparison of submitted password hash vs stored Argon2id hash. If mismatch, increment failed attempts and return `401`.
5. **Status Check:** If user `status` is `suspended`, return `403 Forbidden`.
6. **Token Issuance:** Generate new Access Token and Refresh Token.
7. **Update:** Update `last_login_at` in user document.
8. **Response:** Tokens returned to client.

## 3. OAuth2 Callback Flow
1. **Redirection:** Client redirected back from provider (e.g., GitHub) with an authorization `code`.
2. **State Validation:** Verify the CSRF `state` parameter matches the cookie set during the initial OAuth redirect.
3. **Exchange:** Server exchanges `code` for provider access token.
4. **Profile Fetch:** Server uses provider access token to fetch user profile (email, id).
5. **Lookup/Linking:** 
    *   Check `oauth_accounts` for provider ID. If found, proceed to step 6.
    *   If not found, check `users` for matching email. If found, link the `oauth_account` to this user.
    *   If neither found, create a new user document (marking email as verified) and link the `oauth_account`.
6. **Token Issuance:** Issue platform JWT and Refresh Token.

## 4. Token Refresh Flow
1. **Submission:** Client submits opaque refresh token.
2. **Validation:** Verify token format. Hash the token using SHA-256.
3. **Lookup:** Query `refresh_tokens` collection. If not found, return `401`.
4. **Security Checks:** 
    *   Check `expires_at`. If expired, return `401`.
    *   Check `revoked_at`. If not null, the token was previously used or explicitly revoked. Return `401` and potentially flag the account for suspicious activity (Token Reuse Detection).
5. **Rotation:** 
    *   Set `revoked_at` on the old token to `NOW()`.
    *   Generate a completely new refresh token (and new `rotation_id` if maintaining device sessions).
    *   Generate new JWT Access Token.
6. **Response:** Return new token pair.

## 5. Logout Flow
1. **Submission:** Client sends request to `/v1/auth/logout` with Bearer token.
2. **Revocation:** 
    *   Extract JTI (JWT ID) from access token.
    *   Add JTI to MongoDB TTL blocklist collection (`expiresAt` set to token's original expiration).
    *   Find associated active refresh token and set `revoked_at`.
3. **Response:** Return `204 No Content`.
