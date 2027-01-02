# Account Setup

This guide covers creating and managing your GhostRequest account at `https://ghostrequest.vercel.app`.

## Supported Sign-In Methods

Verified against the backend auth controller (`backend/src/modules/auth/auth.controller.ts`):

- **Email & Password** (`POST /api/v1/auth/register`, `POST /api/v1/auth/login`)
- **Email Verification** (`POST /api/v1/auth/verify-email`, `POST /api/v1/auth/resend-verification`)
- **Password Reset** (`POST /api/v1/auth/forgot-password`, `GET /api/v1/auth/reset-password/validate`, `POST /api/v1/auth/reset-password`)
- **OAuth Providers** (when configured on the backend): discovered dynamically via `GET /api/v1/auth/oauth/providers`; callbacks land on `GET /auth/callback` (outside `/api/v1`).

## Step-by-Step Registration

1. Visit `https://ghostrequest.vercel.app/#/auth/register`.
2. Enter your name, email address, and password.
3. Submit the form. If SMTP verification is enabled on the backend, open the link sent to your email (`https://ghostrequest.vercel.app/#/auth/verify-email`).
4. Sign in at `https://ghostrequest.vercel.app/#/auth/login`.

## How Sessions Work

- Short-lived Bearer **JWT access tokens** authorize dashboard API calls.
- Refresh tokens are stored in **HttpOnly cookies** scoped to `/api/v1/auth` and rotated via `POST /api/v1/auth/refresh` (with CSRF protection).
- Sign out cleanly via the UI or `POST /api/v1/auth/logout`.

## Account Deletion & Recovery

GhostRequest uses a **30-day grace period** for account deletion:

- **Request deletion**: `POST /api/v1/auth/account/request-deletion` (JWT + CSRF). Immediately revokes active sessions and project API keys.
- **Cancel deletion**: Within 30 days, visit `https://ghostrequest.vercel.app/#/account/recover` (calls `GET /api/v1/auth/account/recovery/validate` and `POST /api/v1/auth/account/cancel-deletion`). Revoked API keys remain revoked and must be regenerated.
- **Permanent deletion**: Executed after the grace period (or via `DELETE /api/v1/auth/account` with proper re-authentication).

## Next Step

- [Create a Project](./create-project.md)
