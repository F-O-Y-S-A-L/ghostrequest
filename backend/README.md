# Ghost Request Backend (Phase 2)

Modular monolith built with **NestJS**, **TypeScript**, **MongoDB/Mongoose**, **JWT**, **Argon2id**, **Swagger/OpenAPI**, and **class-validator**.

## Modules

- `AuthModule` — Register, login, refresh token rotation, logout, and `/auth/me`
- `UsersModule` — User schema and safe profile projections
- `ProjectsModule` — Owner-scoped CRUD and soft archiving
- `ApiKeysModule` — CSPRNG key generation, Argon2id hashing, masked listing, and instant revocation
- `DatabaseModule` — Environment-configured Mongoose connection
- `CommonModule` — Global exception filter, consistent JSON response envelope, `ParseObjectIdPipe`, and `CurrentUser` decorator

## Setup

1. Install dependencies:
   ```bash
   cd backend
   npm install
   ```

2. Configure environment variables:
   ```bash
   cp .env.example .env
   ```
   Fill in `MONGODB_URI`, `CORS_ORIGINS`, `JWT_ACCESS_SECRET`, and `JWT_REFRESH_SECRET` (generate strong secrets with `openssl rand -base64 48`).

3. Start MongoDB locally or provide a MongoDB Atlas URI in `MONGODB_URI`.
   Example local MongoDB via Docker:
   ```bash
   docker run -d --name ghost-mongo -p 27017:27017 mongo:7
   ```

4. Run the API server:
   ```bash
   npm run start:dev
   ```
   API base URL: `http://localhost:4000/api/v1`  
   Swagger docs: `http://localhost:4000/api/docs` (when `SWAGGER_ENABLED=true`)

## Endpoints (`/api/v1`)

### Auth
- `POST /auth/register` — Register a new user (Argon2id password hash, returns access token, sets HttpOnly refresh cookie)
- `POST /auth/login` — Authenticate and issue access token + HttpOnly refresh cookie
- `POST /auth/refresh` — Rotate refresh cookie and issue new access token
- `POST /auth/logout` — Revoke stored refresh session and clear cookie (Bearer auth required)
- `GET /auth/me` — Fetch current authenticated user (Bearer auth required)

### Projects (Bearer auth required)
- `POST /projects` — Create a project owned by current user
- `GET /projects?page=1&limit=20&status=active` — Paginated list of owned projects
- `GET /projects/:id` — Fetch single owned project
- `PATCH /projects/:id` — Update name or description
- `DELETE /projects/:id` — Archive project (soft delete)

### API Keys (Bearer auth required)
- `POST /projects/:projectId/api-keys` — Generate API key (full secret returned **only once**)
- `GET /projects/:projectId/api-keys` — List masked API keys
- `DELETE /projects/:projectId/api-keys/:keyId` — Revoke API key immediately

## Security Notes

- Passwords, refresh tokens, and API keys are hashed with **Argon2id** and excluded from default Mongoose queries (`select: false`).
- Access tokens are short-lived JWTs held in browser memory only (never `localStorage`).
- Refresh tokens are sent only via `HttpOnly` cookies scoped to `/api/v1/auth` and rotated on every refresh; mismatch clears the stored session immediately.
- Strict owner checks run on every project and API key operation; malformed IDs are rejected by `ParseObjectIdPipe`.
- `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true })` blocks unexpected fields such as `ownerId`.
- Helmet headers, explicit CORS allowlist, Origin checks on cookie-authenticated routes, and `@nestjs/throttler` rate limiting on auth endpoints are enabled.

## Tests & Build

```bash
npm run typecheck
npm test
npm run build
```
