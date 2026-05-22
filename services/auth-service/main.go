package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/golang-jwt/jwt/v5"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
	"golang.org/x/crypto/argon2"
)

// Config (in production, load from environment/vault)
const (
	accessTokenValidity  = 15 * time.Minute
	refreshTokenValidity = 30 * 24 * time.Hour // 30 days
	mongoURI             = "mongodb://localhost:27017"
	dbName               = "auth_db"
	jwtPrivateKeyPEM     = "" // Should be loaded from Vault in production
	jwtPublicKeyPEM      = "" // Should be loaded from Vault in production
)

// Claims struct for JWT (matches spec)
type Claims struct {
	jwt.RegisteredClaims
	Email      string   `json:"email"`
	Username   string   `json:"username"`
	Roles      []string `json:"roles"`
	SessionID  string   `json:"session_id"`
	Permissions []string `json:"permissions,omitempty"`
}

// User represents the user document in MongoDB
type User struct {
	ID        primitive.ObjectID `bson:"_id,omitempty" json:"id,omitempty"`
	Email     string             `bson:"email" json:"email" validate:"required,email"`
	Username  string             `bson:"username" json:"username" validate:"required,alphanum,min=3,max=20"`
	PasswordHash string          `bson:"password_hash" json:"-"`
	Status    string             `bson:"status" json:"status"` // active | suspended | deleted
	Roles     []string           `bson:"roles" json:"roles"`
	CreatedAt time.Time          `bson:"created_at" json:"created_at"`
	UpdatedAt time.Time          `bson:"updated_at" json:"updated_at"`
	LastLoginAt time.Time        `bson:"last_login_at" json:"last_login_at"`
}

// OAuthAccount represents the oauth_accounts document
type OAuthAccount struct {
	ID           primitive.ObjectID `bson:"_id,omitempty" json:"id,omitempty"`
	UserID       primitive.ObjectID `bson:"user_id" json:"user_id"`
	Provider     string             `bson:"provider" json:"provider"`
	ProviderUserID string           `bson:"provider_user_id" json:"provider_user_id"`
	ProviderEmail string            `bson:"provider_email" json:"provider_email"`
	CreatedAt    time.Time          `bson:"created_at" json:"created_at"`
}

// RefreshToken represents the refresh_tokens document
type RefreshToken struct {
	ID         primitive.ObjectID `bson:"_id,omitempty" json:"id,omitempty"`
	UserID     primitive.ObjectID `bson:"user_id" json:"user_id"`
	TokenHash  string             `bson:"token_hash" json:"-"`
	SessionID  string             `bson:"session_id" json:"session_id"`
	RotationID string             `bson:"rotation_id" json:"rotation_id"`
	ExpiresAt  time.Time          `bson:"expires_at" json:"expires_at"`
	RevokedAt  time.Time          `bson:"revoked_at" json:"revoked_at,omitempty"`
}

var (
	mongoClient *mongo.Client
	usersColl     *mongo.Collection
	oauthColl     *mongo.Collection
	refreshColl   *mongo.Collection
)

func main() {
	app := fiber.New(fiber.Config{
		ErrorHandler: func(ctx *fiber.Ctx, err error) error {
			code := fiber.StatusInternalServerError
			var e *fiber.Error
			if errors.As(err, &e) {
				code = e.Code
			}
			return ctx.Status(code).JSON(fiber.Map{
				"error": err.Error(),
			})
		},
	})

	// Connect to MongoDB
	var err error
	mongoClient, err = mongo.Connect(context.Background(), options.Client().ApplyURI(mongoURI))
	if err != nil {
		panic(err)
	}
	defer mongoClient.Disconnect(context.Background())

	db := mongoClient.Database(dbName)
	usersColl = db.Collection("users")
	oauthColl = db.Collection("oauth_accounts")
	refreshColl = db.Collection("refresh_tokens")

	// Public routes (no auth required)
	app.Post("/v1/auth/register", registerHandler)
	app.Post("/v1/auth/login", loginHandler)
	app.Post("/v1/auth/refresh", refreshHandler)
	app.Delete("/v1/auth/logout", logoutHandler)

	// Start server
	app.Listen(":8080")
}

// Helper functions
func hashPassword(password string) string {
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		panic(err)
	}
	// Using parameters from spec: 64MB memory, 3 iterations, 4 parallelism
	hash := argon2.Key([]byte(password), salt, 3, 64*1024*1024, uint8(4), 32)
	return "$argon2id$v=19$m=65536,t=3,p=4$" + hex.EncodeToString(salt) + "$" + hex.EncodeToString(hash)
}

func checkPasswordHash(password, hash string) bool {
	// Extract parameters from hash string: $argon2id$v=19$m=65536,t=3,p=4$salt$hash
	var salt, hashValue []byte
	var m, t, p32 uint32
	_, err := fmt.Sscanf(hash, "$argon2id$v=19$m=%d,t=%d,p=%d$%x$%x", &m, &t, &p32, &salt, &hashValue)
	if err != nil {
		return false
	}
	p := uint8(p32)
	computedHash := argon2.Key([]byte(password), salt, t, m*1024, p, 32)
	return hex.EncodeToString(computedHash) == hex.EncodeToString(hashValue)
}

// RegisterHandler handles user registration
func registerHandler(c *fiber.Ctx) error {
	var req RegisterRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid payload"})
	}

	// Validate input (basic validation - in production use validator)
	if req.Email == "" || req.Username == "" || req.Password == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Missing required fields"})
	}

	// Check if user already exists
	var existing User
	err := usersColl.FindOne(context.Background(), bson.M{
		"$or": bson.A{
			bson.M{"email": req.Email},
			bson.M{"username": req.Username},
		},
	}).Decode(&existing)
	if err == nil {
		return c.Status(fiber.StatusConflict).JSON(fiber.Map{"error": "Email or username already exists"})
	} else if err != mongo.ErrNoDocuments {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Database error"})
	}

	// Hash password
	passwordHash := hashPassword(req.Password)

	// Create user
	user := User{
		Email:        req.Email,
		Username:     req.Username,
		PasswordHash: passwordHash,
		Status:       "active",
		Roles:        []string{"VIEWER"}, // Default role per spec
		CreatedAt:    time.Now(),
		UpdatedAt:    time.Now(),
	}

	insertResult, err := usersColl.InsertOne(context.Background(), user)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to create user"})
	}
	user.ID = insertResult.InsertedID.(primitive.ObjectID)

	// Generate tokens
	accessToken, refreshToken, err := generateTokenPair(user.ID.Hex(), user.Email, user.Username, user.Roles, []string{})
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to generate tokens"})
	}

	// Store refresh token
	refreshTokenHash := hashPassword(refreshToken)
	refreshTokenDoc := RefreshToken{
		UserID:   user.ID,
		TokenHash: refreshTokenHash,
		SessionID: randomHex(16),
		RotationID: randomHex(16),
		ExpiresAt: time.Now().Add(refreshTokenValidity),
	}
	_, err = refreshColl.InsertOne(context.Background(), refreshTokenDoc)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to store refresh token"})
	}

	// Return response (matching spec)
	return c.Status(fiber.StatusOK).JSON(fiber.Map{
		"access_token":  accessToken,
		"refresh_token": refreshToken,
		"user": fiber.Map{
			"id":       user.ID.Hex(),
			"email":    user.Email,
			"username": user.Username,
			"roles":    user.Roles,
		},
	})
}

// LoginHandler handles user login
func loginHandler(c *fiber.Ctx) error {
	var req LoginRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid payload"})
	}

	// Find user by email (do not reveal existence)
	var user User
	err := usersColl.FindOne(context.Background(), bson.M{"email": req.Email}).Decode(&user)
	if err != nil {
		// Simulate same delay to prevent user enumeration
		time.Sleep(100 * time.Millisecond)
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Invalid credentials"})
	}

	// Check password
	if !checkPasswordHash(req.Password, user.PasswordHash) {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Invalid credentials"})
	}

	// Check status
	if user.Status != "active" {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "Account suspended"})
	}

	// Generate tokens
	accessToken, refreshToken, err := generateTokenPair(user.ID.Hex(), user.Email, user.Username, user.Roles, []string{})
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to generate tokens"})
	}

	// Store refresh token
	refreshTokenHash := hashPassword(refreshToken)
	refreshTokenDoc := RefreshToken{
		UserID:   user.ID,
		TokenHash: refreshTokenHash,
		SessionID: randomHex(16),
		RotationID: randomHex(16),
		ExpiresAt: time.Now().Add(refreshTokenValidity),
	}
	_, err = refreshColl.InsertOne(context.Background(), refreshTokenDoc)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to store refresh token"})
	}

	// Update last login
	_, err = usersColl.UpdateOne(context.Background(),
		bson.M{"_id": user.ID},
		bson.M{"$set": bson.M{"last_login_at": time.Now(), "updated_at": time.Now()}},
	)
	if err != nil {
		// Log error but don't fail the login
	}

	// Return response
	return c.Status(fiber.StatusOK).JSON(fiber.Map{
		"access_token":  accessToken,
		"refresh_token": refreshToken,
		"user": fiber.Map{
			"id":       user.ID.Hex(),
			"email":    user.Email,
			"username": user.Username,
			"roles":    user.Roles,
		},
	})
}

// RefreshHandler handles refreshing access token
func refreshHandler(c *fiber.Ctx) error {
	var req RefreshRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid payload"})
	}

	// Hash the provided refresh token to find in DB
	tokenHash := hashPassword(req.RefreshToken)

	// Find the refresh token document
	var rt RefreshToken
	err := refreshColl.FindOne(context.Background(), bson.M{
		"token_hash": tokenHash,
		"revoked_at": nil,
	}).Decode(&rt)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Invalid or expired refresh token"})
	}

	// Check expiration
	if time.Now().After(rt.ExpiresAt) {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Refresh token expired"})
	}

	// Fetch user
	var user User
	err = usersColl.FindOne(context.Background(), bson.M{"_id": rt.UserID}).Decode(&user)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "User not found"})
	}

	// Rotate refresh token: revoke old one
	_, err = refreshColl.UpdateOne(context.Background(),
		bson.M{"_id": rt.ID},
		bson.M{"$set": bson.M{"revoked_at": time.Now()}},
	)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to revoke old refresh token"})
	}

	// Generate new token pair
	accessToken, newRefreshToken, err := generateTokenPair(user.ID.Hex(), user.Email, user.Username, user.Roles, []string{})
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to generate new tokens"})
	}

	// Store new refresh token
	newRefreshTokenHash := hashPassword(newRefreshToken)
	newRT := RefreshToken{
		UserID:   user.ID,
		TokenHash: newRefreshTokenHash,
		SessionID: rt.SessionID, // Keep same session
		RotationID: randomHex(16),
		ExpiresAt: time.Now().Add(refreshTokenValidity),
	}
	_, err = refreshColl.InsertOne(context.Background(), newRT)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to store new refresh token"})
	}

	// Return new token pair
	return c.Status(fiber.StatusOK).JSON(fiber.Map{
		"access_token":  accessToken,
		"refresh_token": newRefreshToken,
	})
}

// LogoutHandler handles user logout
func logoutHandler(c *fiber.Ctx) error {
	// Extract token from Authorization header
	authHeader := c.Get("Authorization")
	if authHeader == "" {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Missing authorization token"})
	}
	// Bearer <token>
	parts := strings.Split(authHeader, " ")
	if len(parts) != 2 || parts[0] != "Bearer" {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Invalid authorization format"})
	}
	tokenString := parts[1]

	// Parse JWT to get claims
	token, err := jwt.Parse(tokenString, func(t *jwt.Token) (interface{}, error) {
		// Since we are using RS256, we need the public key to validate.
		// For simplicity in this example, we'll return a dummy public key.
		// In production, load the public key from Vault or environment variable.
		return []byte(`-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA...
-----END PUBLIC KEY-----`), nil
	})
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Invalid token"})
	}

	claims, ok := token.Claims.(jwt.MapClaims)
	if !ok {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Invalid token claims"})
	}

	// Extract session_id and user_id from claims
	sessionID, ok := claims["session_id"].(string)
	if !ok || sessionID == "" {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Invalid session"})
	}

	userIDStr, ok := claims["sub"].(string)
	if !ok || userIDStr == "" {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Invalid user ID"})
	}
	userID, err := primitive.ObjectIDFromHex(userIDStr)
	if err != nil {
		return c.Status(fiber.StatusUnauthorized).JSON(fiber.Map{"error": "Invalid user ID"})
	}

	// Revoke refresh tokens for this user and session
	_, err = refreshColl.UpdateMany(context.Background(),
		bson.M{
			"user_id":   userID,
			"session_id": sessionID,
			"revoked_at": nil,
		},
		bson.M{"$set": bson.M{"revoked_at": time.Now()}},
	)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Failed to logout"})
	}

	// In a full implementation, we would also add the JTI to a token blocklist
	// to invalidate the access token immediately. For simplicity, we rely on
	// refresh token revocation and the short access token lifetime.

	return c.Status(fiber.StatusNoContent).SendString("")
}

// Token generation helper
func generateTokenPair(userID, email, username string, roles, permissions []string) (accessToken string, refreshToken string, err error) {
	// Create a new session ID
	sessionID := randomHex(16)

	// Set JWT claims (matching spec)
	claims := Claims{
		RegisteredClaims: jwt.RegisteredClaims{
			ExpiresAt: jwt.NewNumericDate(time.Now().Add(accessTokenValidity)),
			IssuedAt:  jwt.NewNumericDate(time.Now()),
			Subject:   userID,
		},
		Email:      email,
		Username:   username,
		Roles:      roles,
		SessionID:  sessionID,
		Permissions: permissions,
	}

	// Generate access token (RS256)
	token := jwt.NewWithClaims(jwt.SigningMethodRS256, claims)
	// In production, load private key from Vault or environment variable
	// For this example, we'll use a dummy key (INSECURE - for demonstration only)
	privateKey := []byte(`-----BEGIN RSA PRIVATE KEY-----
MIIEpAIBAAKCAQEA...
-----END RSA PRIVATE KEY-----`)
	accessToken, err = token.SignedString(privateKey)
	if err != nil {
		return "", "", err
	}

	// Generate refresh token (opaque string)
	refreshTokenBytes := make([]byte, 32)
	if _, err := rand.Read(refreshTokenBytes); err != nil {
		return "", "", err
	}
	refreshToken = hex.EncodeToString(refreshTokenBytes)

	return accessToken, refreshToken, nil
}

// Helper to generate random hex string
func randomHex(n int) string {
	bytes := make([]byte, n)
	if _, err := rand.Read(bytes); err != nil {
		panic(err)
	}
	return hex.EncodeToString(bytes)
}

// Request structs
type RegisterRequest struct {
	Email    string `json:"email"`
	Username string `json:"username"`
	Password string `json:"password"`
}

type LoginRequest struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

type RefreshRequest struct {
	RefreshToken string `json:"refresh_token"`
}