# Auth Service

This service implements the authentication and authorization module for the AI-native Game Creation Operating System.

## Features

- User registration with email, username, and password
- Secure password hashing using Argon2id
- JWT-based authentication (RS256) with 15-minute access tokens
- Refresh token rotation with 30-day expiry
- Role-based access control (VIEWER, CREATOR, PRO_CREATOR, MODERATOR, ADMIN, PLATFORM_SERVICE)
- OAuth2 support (Google, GitHub, Discord) - stubbed for future implementation
- Account status management (active, suspended, deleted)
- Secure logout by revoking refresh tokens

## API Endpoints

- `POST /v1/auth/register` - Register a new user
- `POST /v1/auth/login` - Log in and receive tokens
- `POST /v1/auth/refresh` - Refresh access token using refresh token
- `DELETE /v1/auth/logout` - Log out (revoke refresh token)

## Running the Service

1. Ensure MongoDB is running on `mongodb://localhost:27017`
2. Run `go run main.go`
3. The service will be available on port 8080

## Configuration

In production, load the following from environment variables or a secrets manager:
- MongoDB URI
- JWT private and public keys (from HashiCorp Vault)
- OAuth2 client secrets

## Testing

Run `go test ./...` to execute unit tests.

## Implementation Details

This service follows the specifications outlined in:
- `platform-specs/01-platform-core/auth/mission.md`
- `platform-specs/01-platform-core/auth/architecture.md`
- `platform-specs/01-platform-core/auth/tech-stack.md`
- `platform-specs/01-platform-core/auth/workflows.md`
- `platform-specs/01-platform-core/auth/testing.md`

The service uses:
- Go 1.22+
- Fiber v2 web framework
- MongoDB Go driver
- argon2 for password hashing
- golang-jwt/jwt for JWT handling