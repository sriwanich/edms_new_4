# Security Audit

## 1. Hardening Controls Implemented & Verified

### File Access & Path Traversal Protection
- Added `resolveSafeUploadPath()` in `server.ts`, enforcing strict trailing `path.sep` confinement inside `uploads/`, rejecting null bytes (`\0`), and blocking internal operational files (`db_store.json`, `db_store.json.bak`, `dedup_index.json`).
- Applied to both `GET /api/files/download` and `GET /api/files/view`.
- Forced `Content-Disposition: attachment` for `.svg` assets served from `/api/files/view` to prevent embedded script execution.
- **Verified**: `../../package.json`, `db_store.json`, and `../../etc/passwd` all return `HTTP 404`.

### Secret Protection
- `GET /api/settings` passes responses through `sanitizeSettingsForResponse()`, replacing stored `geminiApiKey` and `smtpPassword` values with `'••••••••'` and exposing boolean flags (`hasGeminiApiKey`, `hasSmtpPassword`).
- `PUT /api/settings` preserves existing stored secrets whenever the client submits `'••••••••'`, preventing accidental overwrite when saving unrelated settings.
- **Verified**: `GET /api/settings` returns `hasGeminiApiKey: true` with `geminiApiKey: "••••••••"`.

### Role-Based Access Control (RBAC)
- Removed 6 duplicate unprotected `/api/scheduled-backups*` route handlers in `server.ts` that previously shadowed the canonical `hasServerPermission(role, 'backup_restore')` handlers.
- **Verified**: `GET /api/scheduled-backups` without `backup_restore` privileges now returns `HTTP 403`.

### Safe HTML & URL Handling
- Added `/src/utils/sanitize.ts` implementing allowlist-based HTML sanitization (`sanitizeHtml`), protocol-checked URL sanitization (`sanitizeUrl`), and `escapeHtml`.
- Wrapped all `dangerouslySetInnerHTML` sites in `src/components/A4PaperPreview.tsx` and `src/components/views/drafts/DraftLettersView.tsx` (including the `buildOfficialDoc` A4 preview).
- Replaced string-interpolated `<img>` markup inside `src/components/qr/QrLivePreview.tsx` print popup with DOM node creation (`createElement('img')`) and `sanitizeUrl`.

### Dynamic SQL Identifier Validation
- Enforced `ALLOWED_NUMBERING_RULE_COLUMNS` allowlist and backtick escaping in `PUT /api/numbering-rules/:id`.
- Enforced `/^[a-zA-Z0-9_]+$/` key validation in `restoreTableData()`.

### Transport, Origin & Abuse Controls
- Replaced wildcard `app.use(cors())` with origin-aware CORS validating against `ALLOWED_ORIGINS`, `localhost`/`127.0.0.1`, `https://*.run.app`, and same-origin requests.
  - **Verified**: Untrusted `Origin: https://evil.example` does not receive `Access-Control-Allow-Origin`; `http://localhost:3000` is permitted with credentials.
- Added response headers middleware:
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `X-DNS-Prefetch-Control: off`
  - `Permissions-Policy: camera=(), microphone=(), geolocation=()`
  - Intentionally omits `X-Frame-Options` to support embedded preview iframe rendering.
- Added HMAC-SHA256 session token helpers (`createSessionToken`, `verifySessionToken`) using `JWT_SECRET` (when >= 16 chars) with CSPRNG per-process fallback, returning `token` on `POST /api/login`.
- Added in-memory login rate limiter (`25` attempts per `15` minutes per IP) returning `HTTP 429` when exceeded and clearing on successful login.

---

## 2. Residual Items (Backlog)
- **Full Token Enforcement**: Enforce `verifySessionToken` middleware globally on all protected mutating `/api/*` endpoints once frontend API wrappers attach `Authorization: Bearer <token>` on every request.
- **Strong Production Secret**: Set a persistent `JWT_SECRET` (>= 32 random bytes) in production so tokens survive server restarts and horizontal scaling.
- **Seed Credentials**: Rotate legacy plaintext seed passwords in `database.sql` before production go-live (existing accounts upgrade to Argon2id automatically upon login).
- **Dependency Lockfile**: Commit `package-lock.json` so automated dependency vulnerability audits can run cleanly in CI.
