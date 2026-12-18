# Authentication

Login, registration, OAuth, and token management.

Paths on this page are relative to `https://makapix.club/api/v1` unless a full path is shown.

## Registration

Create a new account with email. The example below uses the website flow (no chosen password). Native clients can supply a password and receive `verification_method: "otp"`; use the verification method returned by the server. See the [OpenAPI contract](../../api/openapi.json) for the OTP request schemas.

### POST /auth/register

```json
{
  "email": "user@example.com"
}
```

**Response (201):**

```json
{
  "message": "Please check your email to verify your account",
  "user_id": 42,
  "email": "user@example.com",
  "handle": "makapix-user-42",
  "verification_method": "link"
}
```

**Notes:**

- Generates a default handle (`makapix-user-X`)
- When no password is supplied, generates a random password and sends it by email
- Sends the corresponding verification link or OTP email
- Account cannot login until email is verified
- Rate limited: 30 registrations/hour/IP

**Errors:**

| Status | Detail |
|--------|--------|
| 409 | `pending_verification` - Account exists, not verified |
| 409 | `An account with this email already exists` |
| 429 | Rate limited |

## Email Verification

### GET /auth/verify-email

```
GET /auth/verify-email?token={verification_token}
```

**Response (200):**

```json
{
  "message": "Email verified successfully. You can now log in.",
  "verified": true,
  "handle": "makapix-user-42",
  "can_change_password": true,
  "can_change_handle": true,
  "needs_welcome": true,
  "public_sqid": "k5fNx"
}
```

### POST /auth/request-verification

Request verification email (unauthenticated).

```json
{
  "email": "user@example.com"
}
```

**Response (200):**

```json
{
  "message": "If an unverified account exists with this email, a verification link has been sent.",
  "email": "user@example.com"
}
```

Always returns success to prevent email enumeration.

## Login

### POST /auth/login

```json
{
  "email": "user@example.com",
  "password": "password123"
}
```

**Response (200):**

```json
{
  "token": "eyJhbGciOiJIUzI1NiIs...",
  "refresh_token": null,
  "user_id": 42,
  "user_key": "550e8400-e29b-41d4-a716-446655440000",
  "public_sqid": "k5fNx",
  "user_handle": "artist",
  "expires_at": "2024-01-15T11:00:00Z",
  "needs_welcome": false
}
```

**Notes:**

- Refresh token is set as HttpOnly cookie (web); native clients use `POST /api/v1/auth/token` and receive the refresh token in the body
- Access token expires in 60 minutes by default (`JWT_ACCESS_TOKEN_EXPIRE_MINUTES`); rely on the `expires_in`/`expires_at` field, not a hardcoded value
- Rate limited: 20 attempts/5 min/IP

**Errors:**

| Status | Detail |
|--------|--------|
| 401 | Invalid email or password |
| 403 | Email not verified |
| 429 | Rate limited |

## Token Refresh

### POST /auth/refresh

No request body. Refresh token is read from HttpOnly cookie.

**Response (200):**

```json
{
  "token": "eyJhbGciOiJIUzI1NiIs...",
  "refresh_token": null,
  "user_id": 42,
  "user_key": "550e8400-e29b-41d4-a716-446655440000",
  "public_sqid": "k5fNx",
  "user_handle": "artist",
  "expires_at": "2024-01-15T11:15:00Z",
  "needs_welcome": false
}
```

**Notes:**

- Old refresh token remains valid for 60 seconds (grace period)
- New refresh token set in HttpOnly cookie

## Logout

### POST /auth/logout

Requires authentication.

**Response (204):** No content

Revokes refresh token and clears cookie.

## Current User

### GET /auth/me

Requires authentication.

**Response (200):**

```json
{
  "user": {
    "id": "123e4567-e89b-12d3-a456-426614174000",
    "user_key": "550e8400-e29b-41d4-a716-446655440000",
    "public_sqid": "k5fNx",
    "handle": "artist",
    "bio": "Pixel artist",
    "avatar_url": "https://...",
    "email": "user@example.com",
    "email_verified": true,
    "created_at": "2024-01-01T00:00:00Z"
  },
  "roles": ["user"]
}
```

## GitHub OAuth

### GET /auth/github/login

Redirects to GitHub for authentication.

### GET /auth/github/callback

GitHub redirects here after authentication. Sets tokens and redirects to app.

Native (server-brokered) flow failures redirect to the app's registered redirect
URI with `error` (an OAuth value: `access_denied` or `server_error`),
`error_description` (human text), `state` (the app's state, when known), and,
when the server knows the specific cause, `error_code`: `email_taken`,
`oauth_state_invalid`, or `github_failed`.

### POST /auth/github/exchange

Exchange GitHub code for tokens (SPA flow).

```json
{
  "code": "github_auth_code",
  "redirect_uri": "https://makapix.club/auth/callback"
}
```

**Response (201):**

Same as login response.

## Password Management

### POST /auth/change-password

Requires authentication.

```json
{
  "current_password": "oldpassword",
  "new_password": "newpassword123"
}
```

**Response (200):**

```json
{
  "message": "Password changed successfully"
}
```

**Password Requirements:**

- Minimum 8 characters
- At least one letter
- At least one number

### POST /auth/forgot-password

```json
{
  "email": "user@example.com"
}
```

**Response (200):**

```json
{
  "message": "If an account exists with this email, a password reset link has been sent."
}
```

Always returns success to prevent email enumeration.

### POST /auth/reset-password

```json
{
  "token": "reset_token_from_email",
  "new_password": "newpassword123"
}
```

**Response (200):**

```json
{
  "message": "Password reset successfully. You can now log in with your new password."
}
```

## Handle Management

### POST /auth/change-handle

Requires authentication.

```json
{
  "new_handle": "newhandle"
}
```

**Response (200):**

```json
{
  "message": "Handle changed successfully",
  "handle": "newhandle"
}
```

**Handle Rules:**

- 3-32 characters (Unicode code points), after Unicode **NFC** normalization
- Allowed: letters of **any script**, digits, combining marks, plus hyphen (`-`)
  and underscore (`_`)
- At most **4 combining marks in a row** (general category Mn/Mc/Me, counted
  after NFC); `max_combining_marks` on `GET /config` carries the limit
- Must contain at least one letter or digit; cannot start or end with `-`/`_`
- Not allowed: whitespace, emoji, symbols, or other punctuation
- Uniqueness is **case-insensitive and confusable-folded**. Visually identical
  handles, including cross-script look-alikes (e.g. Latin `paypal` vs Cyrillic
  `pаypаl`), are treated as the same handle. Original casing/script is preserved
  for display; URLs use the `public_sqid`, not the handle.

### POST /auth/check-handle-availability

```json
{
  "handle": "desired_handle"
}
```

**Response (200):**

```json
{
  "handle": "desired_handle",
  "available": true,
  "message": "This handle is available"
}
```

When `available` is false, `reason` says why: `taken`, `reserved`, or a
`handle_invalid` reason (`empty`, `too_short`, `too_long`, `bad_edge`,
`bad_char`, `no_alnum`, `too_many_marks`). It is `null` when the handle is available.

## Welcome Flow

### POST /auth/complete-welcome

Requires authentication. Marks welcome flow as completed.

**Response (204):** No content

## Auth Providers

### GET /auth/providers

Requires authentication. Lists linked authentication methods.

**Response (200):**

```json
{
  "identities": [
    {
      "id": "identity-uuid",
      "provider": "password",
      "email": "user@example.com",
      "created_at": "2024-01-01T00:00:00Z"
    },
    {
      "id": "identity-uuid-2",
      "provider": "github",
      "email": "user@example.com",
      "provider_metadata": {
        "username": "github_user",
        "avatar_url": "https://..."
      },
      "created_at": "2024-01-02T00:00:00Z"
    }
  ]
}
```

### DELETE /auth/providers/{provider}/{identity_id}

Unlink an authentication provider.

**Response (204):** No content

**Errors:**

| Status | Detail |
|--------|--------|
| 400 | Cannot unlink the last authentication method |
| 404 | Identity not found |
