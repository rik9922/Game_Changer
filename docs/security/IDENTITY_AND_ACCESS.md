# Identity, Authentication, and Workspace Access (`M03`)

## 1. Authentication & Sessions

- **Password hashing:** `crypto.scrypt` (`N=16384`, `r=8`, `p=1`, `keylen=64`, 16-byte random salt) verified with `crypto.timingSafeEqual`.
- **Session storage:** Random 32-byte session tokens are issued via `HttpOnly; SameSite=Lax` cookie (`ci_session`) and stored in `user_sessions` only as `sha256(token)`.
- **CSRF protection:** Every state-changing request (`POST`, `PUT`, `PATCH`, `DELETE`) requires `x-csrf-token` matching the session's `csrf_token` in constant time (`403 CSRF_INVALID`).
- **Session inspection & revocation:**
  - `GET /api/v1/auth/sessions` — lists active non-expired sessions for the current user.
  - `DELETE /api/v1/auth/sessions/:sessionId` — revokes a specific session owned by the user (`404` for other users' sessions).
  - `POST /api/v1/auth/sessions/revoke-all` — revokes all sessions for the current user and clears the cookie.
- **Account status & expiry:** `resolveSession` rejects expired (`expires_at <= NOW()`), revoked (`revoked_at IS NOT NULL`), and disabled (`users.status !== 'active'`) accounts with `401 UNAUTHORIZED`.

## 2. Workspace Roles & Permissions (`apps/api/src/modules/workspaces/workspaces.policy.ts`)

| Action | `owner` | `admin` | `member` | `viewer` |
| :--- | :---: | :---: | :---: | :---: |
| List/view workspace & projects | Yes | Yes | Yes | Yes |
| List active workspace members | Yes | Yes | Yes | Yes |
| Create projects | Yes | Yes | Yes | No (`403`) |
| Add/modify/revoke `member` or `viewer` | Yes | Yes | No (`403`) | No (`403`) |
| Modify/revoke `admin` | Yes | No (`403`) | No (`403`) | No (`403`) |
| Modify/revoke workspace `owner` | No (`409`) | No (`409`) | No (`409`) | No (`409`) |
| Inspect workspace `audit_events` | Yes | Yes | No (`403`) | No (`403`) |

## 3. Workspace Isolation

Requests targeting workspaces or projects where the caller has no active membership return `404 RESOURCE_NOT_FOUND` (not `403`) so cross-workspace resource existence is never disclosed.

## 4. Local-Owner Bootstrap & Password Recovery

- **Bootstrap:** `RECOVERY_EMAIL=... RECOVERY_PASSWORD=... pnpm auth:bootstrap` idempotently creates the local owner account, `Local Lab` workspace, and `Default Inspection` project.
- **Password reset:** `RECOVERY_EMAIL=... RECOVERY_PASSWORD=... pnpm auth:reset-password` updates the password hash, reactivates the account, **revokes all existing user sessions**, and records an `auth.password.reset` audit event.
- **Production guard:** Production mode (`NODE_ENV=production`) requires `>= 12` character passwords and rejects `'local-dev-change-me'`.
