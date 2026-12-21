# Changelog

## [2.6.1-enterprise] — 2026-12-19
### Added
- **Vercel × Obsidian Design System** (`src/index.css`): Centralized Light (`#FFFFFF` / `#FAFAFA` / `#171717` / `#E5E5E5`) and Dark Obsidian (`#09090B` / `#0F0F12` / `#111113` / `#18181B` / `#27272A`) design tokens, monochrome primary buttons, tabular numerals, focus-visible rings, and reduced-motion support while preserving Thai official A4 print styles.
- **Reusable UI Primitives** (`src/components/ui/index.tsx`): `Button`, `Card`, `KpiCard`, `SectionHeader`, `Input`, `Select`, `EmptyState`, `Skeleton`, `ModalShell`, `DataTable`, `Th`, `Td`.
- **HTML & URL Sanitizer** (`src/utils/sanitize.ts`): Native `DOMParser` allowlist sanitizer (`sanitizeHtml`, `sanitizeUrl`, `escapeHtml`).
- **Safe Database Migrations**:
  - `migrations/001_enterprise_integrity_and_indexes.sql` (idempotent `InnoDB`/`utf8mb4` alignment, 15 missing runtime tables, 11 targeted indexes, `schema_migrations` tracking).
  - `migrations/001_rollback.sql` (non-destructive rollback of added indexes and migration marker).
- **Security Hardening** (`server.ts`):
  - Standard response headers (`X-Content-Type-Options`, `Referrer-Policy`, `X-DNS-Prefetch-Control`, `Permissions-Policy`; iframe-compatible).
  - Origin-aware CORS policy replacing wildcard `cors()`.
  - HMAC-SHA256 session token helpers returned on login (`createSessionToken`, `verifySessionToken`).
  - In-memory login rate limiter (25 attempts / 15 min per IP, HTTP 429).
  - `resolveSafeUploadPath()` confinement + internal file denylist + attachment disposition for `.svg` in `/api/files/download` and `/api/files/view`.
  - Secret masking in `GET /api/settings` (`••••••••`) with safe preservation on `PUT /api/settings`.
  - Allowlist validation for dynamic column/table keys in `PUT /api/numbering-rules/:id` and `restoreTableData()`.
- **Enterprise Audit Documentation**: `SYSTEM_AUDIT.md`, `CODE_CONFLICT_REPORT.md`, `DATABASE_INTEGRITY_REPORT.md`, `DATABASE_MIGRATION_PLAN.md`, `DESIGN_SYSTEM.md`, `SECURITY_AUDIT.md`, `PERFORMANCE_REPORT.md`, `TEST_REPORT.md`, `DEPLOYMENT_GUIDE.md`, `ROLLBACK_GUIDE.md`, `CHANGELOG.md`.

### Changed
- Redesigned `Login.tsx`, `Dashboard.tsx`, and `Overview.tsx` to align with the flat, hairline-bordered Vercel × Obsidian Design System.
- Updated `database.sql` to align `infographics` engine/charset, remove duplicate `user_activity` index statements, and include all runtime tables.
- Wrapped `dangerouslySetInnerHTML` sinks in `A4PaperPreview.tsx` and `DraftLettersView.tsx` (including `buildOfficialDoc`) with `sanitizeHtml`, and replaced raw HTML `<img>` interpolation in `QrLivePreview.tsx` with `createElement('img')` + `sanitizeUrl`.
- Moved `startServer()` to the bottom of `server.ts` so `/api/surveys*` and `/api/visitors` register before SPA catch-all routing.
- Guarded `tryConnectCandidatePorts()` in `server.ts` when no MySQL env vars are set.

### Fixed
- Removed broken `echarts-for-react` alias from `vite.config.ts`.
- Removed `/bun.lock` to standardize on npm.
- Removed 6 duplicate unprotected `/api/scheduled-backups*` route handlers in `server.ts` that previously shadowed the canonical RBAC-protected handlers.
