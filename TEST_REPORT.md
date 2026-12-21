# Test Report

All checks below were actually executed against the running application on `http://127.0.0.1:3000` (Node.js `v22.24.0`, MySQL `disaster_saraban70` connected).

## 1. Static & Build Checks
| Check | Command / Tool | Result | Notes |
|---|---|---|---|
| Production build | `compile_applet` | **PASS** | `Build succeeded - the applet is compiled` |
| TypeScript check | `lint_applet` (`tsc --noEmit`) | **PASS** | `Linting completed successfully` (0 errors) |
| Server restart | `restart_dev_server` | **PASS** | `Dev server restarted successfully` |

## 2. Live Runtime & Security Verification (`curl`)
| # | Test Case | Expected | Observed | Result |
|---|---|---|---|---|
| 1 | `GET /api/health` | `200 OK` + security headers, no `X-Frame-Options` | `HTTP 200`, `database.status: "connected"`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-DNS-Prefetch-Control: off`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, no `X-Frame-Options` | **PASS** |
| 2 | `GET /api/settings` | Secrets masked | `hasGeminiApiKey: true`, `geminiApiKey: "••••••••"`, `hasSmtpPassword: false`, `smtpPassword: ""` | **PASS** |
| 3 | `GET /api/files/download?url=../../package.json` | Blocked (`404`) | `HTTP 404` | **PASS** |
| 4 | `GET /api/files/download?url=db_store.json` | Blocked (`404`) | `HTTP 404` | **PASS** |
| 5 | `GET /api/files/view?url=../../etc/passwd` | Blocked (`404`) | `HTTP 404` | **PASS** |
| 6 | `GET /api/scheduled-backups` (no admin permission) | Rejected (`403`) | `HTTP 403` (`ขออภัย คุณไม่มีสิทธิ์เข้าถึงระบบตั้งเวลาสำรองข้อมูล (backup_restore)`) | **PASS** |
| 7 | `GET /` (SPA entry point) | `200 OK` | `HTTP 200` | **PASS** |
| 8 | `GET /api/visitors` | `200 OK` | `HTTP 200` (`{"success":true,"count":34}`) | **PASS** |
| 9 | `GET /api/surveys` | `200 OK` | `HTTP 200` (array with `18` survey records) | **PASS** |
| 10 | CORS with untrusted `Origin: https://evil.example` | No `Access-Control-Allow-Origin` echoed | Header absent; security headers present | **PASS** |
| 11 | CORS with trusted `Origin: http://localhost:3000` | Allowed with credentials | `Access-Control-Allow-Origin: http://localhost:3000`, `Access-Control-Allow-Credentials: true` | **PASS** |
| 12 | `POST /api/login` invalid credentials | `401 Unauthorized` | `HTTP 401` (`ชื่อผู้ใช้งานหรืออีเมล หรือรหัสผ่านไม่ถูกต้อง`) | **PASS** |

## 3. Scope Notes
- Destructive tests (write/delete against live MySQL records) were intentionally skipped to preserve production/preview data integrity.
- Login rate-limit burst testing (25+ rapid POSTs) was not executed against the shared instance to avoid locking out active sessions.
