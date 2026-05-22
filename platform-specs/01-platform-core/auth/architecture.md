# Auth Module: Architecture

## System Design
The authentication system is built around a stateless JWT access model coupled with stateful, revocable refresh tokens. It acts as the gateway identity provider for all microservices in the cluster.

### Token Architecture
- **Access Token**: RS256 signed JWT. 
  - *TTL*: 15 minutes.
  - *Claims*: `sub` (User ID), `email`, `roles` (array), `permissions` (array), `session_id`, `iat`, `exp`.
- **Refresh Token**: Cryptographically secure opaque string (SHA-256 hashed in MongoDB).
  - *TTL*: 30 days rolling.
  - *Security*: Rotation on use. Using a refresh token invalidates the old one and issues a new pair.

### Role Model
Role-Based Access Control (RBAC) with the following hierarchies:
1. `VIEWER`: Can play games and browse library.
2. `CREATOR`: Can access the Game Builder and publish games.
3. `PRO_CREATOR`: Access to premium builder features and expanded sandbox limits.
4. `MODERATOR`: Can review and ban content/users.
5. `ADMIN`: Full platform control.
6. `PLATFORM_SERVICE`: Machine-to-machine internal role.

## Data Models (MongoDB)

### `users` Collection
```json
{
  "_id": "ObjectId",
  "email": "user@example.com",
  "username": "creator123",
  "password_hash": "$argon2id$v=19$m=65536,t=3,p=4$...",
  "status": "active", // active | suspended | deleted
  "roles": ["CREATOR"],
  "created_at": "ISODate",
  "updated_at": "ISODate",
  "last_login_at": "ISODate"
}
```

### `oauth_accounts` Collection
```json
{
  "_id": "ObjectId",
  "user_id": "ObjectId(users._id)",
  "provider": "github",
  "provider_user_id": "12345678",
  "provider_email": "user@github.com",
  "created_at": "ISODate"
}
```

### `refresh_tokens` Collection
```json
{
  "_id": "ObjectId",
  "user_id": "ObjectId(users._id)",
  "token_hash": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  "session_id": "UUID",
  "rotation_id": "UUID",
  "expires_at": "ISODate",
  "revoked_at": null
}
```

## API Contracts

### `POST /v1/auth/register`
**Request:**
```json
{
  "email": "user@example.com",
  "username": "creator123",
  "password": "SecurePassword123!"
}
```
**Response (200 OK):**
```json
{
  "access_token": "eyJhbG...",
  "refresh_token": "opaque_string_here",
  "user": {
    "id": "60d5ecb8b3112a2b8c9d4b56",
    "username": "creator123",
    "roles": ["VIEWER", "CREATOR"]
  }
}
```
**Errors:**
- `400 Bad Request`: Invalid payload format.
- `409 Conflict`: Email or username already exists.

### `POST /v1/auth/login`
**Request:**
```json
{
  "email": "user@example.com",
  "password": "SecurePassword123!"
}
```
**Response (200 OK):** Same as `/register`.
**Errors:**
- `401 Unauthorized`: Invalid credentials.
- `403 Forbidden`: Account suspended.
- `429 Too Many Requests`: Rate limit exceeded (5 failed attempts).

### `POST /v1/auth/refresh`
**Request:**
```json
{
  "refresh_token": "opaque_string_here"
}
```
**Response (200 OK):** New token pair.
**Errors:**
- `401 Unauthorized`: Invalid, expired, or revoked refresh token.

### `DELETE /v1/auth/logout`
Requires `Authorization: Bearer <access_token>`.
**Response (204 No Content)**

## Decision Log
*   **Rationale for RS256 over HS256**: RS256 allows internal microservices (like the Game Engine or Sandbox Orchestrator) to verify JWTs using only the public key, ensuring the private signing key never leaves the Auth service.
*   **Rationale for MongoDB over PostgreSQL for Auth**: While PostgreSQL is standard for auth, aligning the entire platform on MongoDB simplifies infrastructure. The `users` collection utilizes unique indexes on `email` and `username` to enforce constraints natively, achieving parity with relational integrity for this specific use case.
*   **Revocation Mechanism**: Handled via an in-memory blocklist using Redis or a highly-optimized MongoDB TTL collection for JTI (JWT ID) tracking. A token revoked before its 15-minute expiration is placed here.
