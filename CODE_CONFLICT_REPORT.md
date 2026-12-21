# Code Conflict Report

This report documents duplicate routes, conflicting configurations, lockfile mismatches, and unsafe patterns resolved across `sriwanich/saraban2570`.

## 1. Duplicate Express Route Handlers (Resolved)
- **Conflict**: Six `/api/scheduled-backups*` routes were registered twice in `server.ts`:
  - First block (lines ~7419–7649): lacked role/permission validation.
  - Second block (lines ~16623–16937): enforced `hasServerPermission(role, 'backup_restore')`.
- **Impact**: Because Express matches routes in registration order, the unprotected first block shadowed the RBAC-protected canonical block.
- **Resolution**: Removed the duplicate unprotected block so all requests route strictly to the canonical permission-checked handlers.
- **Verification**: `GET /api/scheduled-backups` without admin permissions now returns `HTTP 403` with `{"success":false,"error":"ขออภัย คุณไม่มีสิทธิ์เข้าถึงระบบตั้งเวลาสำรองข้อมูล (backup_restore)"}`.

## 2. Server Initialization & Route Ordering Conflict (Resolved)
- **Conflict**: `startServer()` was invoked before `/api/surveys*` and `/api/visitors` handlers were registered at the bottom of `server.ts`.
- **Impact**: In production builds, static/SPA catch-all routing (`app.get('*all', ...)`) would intercept `/api/surveys*` and `/api/visitors`.
- **Resolution**: Moved `startServer();` to the very end of `server.ts` after all API routes are registered.
- **Verification**: `GET /api/visitors` returns `HTTP 200` (`{"success":true,"count":34}`) and `GET /api/surveys` returns `HTTP 200` with 18 survey records.

## 3. Package Manager & Bundler Alias Conflicts (Resolved)
- **Lockfile Conflict**: `bun.lock` was present in a Node.js/npm environment. Removed `/bun.lock` to standardize on `npm`.
- **Vite Alias Conflict**: `vite.config.ts` mapped `'echarts-for-react'` to `'echarts-for-react/esm/index.js'`, which is not exported by `echarts-for-react@3.1.0`'s `exports` map. Removed the broken alias; `vite build` succeeds cleanly.

## 4. Duplicate & Missing SQL Index Definitions (Resolved)
- **Conflict**: `database.sql` declared `CREATE INDEX idx_ua_username` and `CREATE INDEX idx_ua_action` even though both indexes were already declared inline inside `CREATE TABLE user_activity`.
- **Resolution**: Removed duplicate standalone `CREATE INDEX` statements and added missing idempotent lookup indexes inside `migrations/001_enterprise_integrity_and_indexes.sql`.

## 5. HTML Injection & Unsafe DOM Construction (Resolved)
- **Consolidation**: Created centralized `/src/utils/sanitize.ts` exporting `sanitizeHtml`, `sanitizeUrl`, and `escapeHtml` using native `DOMParser` allowlists.
- **Applied To**:
  - `src/components/A4PaperPreview.tsx` (`dangerouslySetInnerHTML` wrapped with `sanitizeHtml`)
  - `src/components/views/drafts/DraftLettersView.tsx` (all 5 `dangerouslySetInnerHTML` sites wrapped with `sanitizeHtml`, including `buildOfficialDoc(...)` preview)
  - `src/components/qr/QrLivePreview.tsx` (print popup replaced raw string-interpolated `<img>` HTML with `doc.createElement('img')` + `sanitizeUrl`)

## 6. Design System Token Conflicts (Resolved)
- **Conflict**: Legacy navy glassmorphism tokens, blur orbs, nested gradients, and inline pulsing badges competed across components.
- **Resolution**: Centralized Light and Dark Obsidian tokens in `src/index.css` and added reusable UI primitives in `src/components/ui/index.tsx`. Updated `Dashboard.tsx`, `Login.tsx`, and `Overview.tsx` to consume unified flat hairline tokens.
