# System Audit — EDMS Saraban (`sriwanich/saraban2570`)

## Executive Summary
This audit covers the imported full-stack Thai Government Electronic Document Management System (**EDMS Saraban**, v2.6.0) across Frontend (React + Vite + TypeScript + Tailwind CSS), Backend (Node.js + Express + `server.ts`), Database (MySQL `disaster_saraban70` with local JSON fallback `uploads/db_store.json`), Security, and Build/Deployment configuration.

All critical build blockers, duplicate route conflicts, path traversal risks, secret leaks in API responses, HTML injection sinks, and database schema gaps discovered during the audit have been remediated while preserving all existing API contracts, official Thai government typography (`TH Sarabun New` / `TH SarabunPSK`), and preview iframe compatibility.

---

## 1. Repository Architecture Overview
- **Runtime**: Node.js `v22.24.0`, port `3000` (Express serving API routes + Vite middleware in dev / static `dist/` in production).
- **Frontend**: React SPA (`src/App.tsx`, ~60+ components/views under `src/components/`), Tailwind CSS v3 (`darkMode: 'class'`), TypeScript (`tsc --noEmit`).
- **Backend**: Monolithic Express server (`server.ts`, ~21,700 lines, 200+ API routes) with MySQL connection pool (`mysql2/promise`) and resilient JSON fallback (`uploads/db_store.json`).
- **Database**: MySQL (`database.sql` canonical schema + `disaster_office69.sql` legacy dump, 32,769 lines) plus new idempotent forward/rollback migrations in `migrations/`.

---

## 2. Prioritized Findings Register

| ID | Severity | Area | Finding | Status |
|---|---|---|---|---|
| SYS-01 | **Critical** | Build / Deps | `vite.config.ts` aliased `echarts-for-react` to `echarts-for-react/esm/index.js`, breaking `vite build` on `echarts-for-react@3.1.0` | **Fixed** |
| SYS-02 | **Critical** | Backend Routing | `startServer()` was invoked before `/api/surveys*` and `/api/visitors`, shadowing them behind the SPA fallback in production | **Fixed** |
| SYS-03 | **Critical** | Security / Files | `/api/files/download` and `/api/files/view` lacked strict `path.sep` confinement, null-byte filtering, internal file denylist (`db_store.json`), and safe SVG disposition | **Fixed** |
| SYS-04 | **Critical** | Security / AuthZ | Duplicate `/api/scheduled-backups*` routes (6 handlers) lacked RBAC checks and shadowed the canonical `backup_restore` permission-checked routes | **Fixed** |
| SYS-05 | **High** | Security / Secrets | `GET /api/settings` returned stored `geminiApiKey` and `smtpPassword` in plaintext | **Fixed** |
| SYS-06 | **High** | Security / XSS | Unsanitized `dangerouslySetInnerHTML` sinks in `A4PaperPreview.tsx`, `DraftLettersView.tsx` (including `buildOfficialDoc`), and unescaped `img` interpolation in `QrLivePreview.tsx` print popup | **Fixed** |
| SYS-07 | **High** | Security / SQL | Dynamic column names in `PUT /api/numbering-rules/:id` and table keys in `restoreTableData()` lacked strict identifier allowlists | **Fixed** |
| SYS-08 | **High** | Security / Network | Wildcard `app.use(cors())`, missing standard security headers, and missing login rate limiting | **Fixed** |
| SYS-09 | **Medium** | Database | `database.sql` missed 15 runtime tables, `infographics` lacked explicit `InnoDB`/`utf8mb4`, duplicate indexes on `user_activity`, and missing lookup indexes on high-traffic columns | **Fixed** |
| SYS-10 | **Medium** | Runtime Stability | `tryConnectCandidatePorts()` retried `localhost:3306` every 15s even when no DB env vars were provided | **Fixed** |
| SYS-11 | **Medium** | UI / Design System | Inconsistent glassmorphism/blur orbs, nested gradients, and pulsing indicators across Login, Dashboard, and Overview | **Fixed** |
| SYS-12 | **Medium** | Security / Auth | Session token signing (`createSessionToken` / `verifySessionToken`) added, but legacy endpoints do not yet universally require `Authorization: Bearer` tokens to maintain backward compatibility | **Open (Backlog)** |
| SYS-13 | **Medium** | Security / Seeds | Legacy plaintext seed passwords (`'admin'`, `'password'`) remain in `database.sql` (auto-upgraded to Argon2id on login by `server.ts`) | **Open (Backlog)** |
| SYS-14 | **Low** | Build / Assets | `src/index.css` references `.woff2` files under `/fonts/THSarabunNew*.woff2` alongside `.woff`; only `.woff` files exist in `public/fonts/` | **Informational** |
| SYS-15 | **Low** | Dependencies | No `package-lock.json` committed after removing `bun.lock`; lockfile should be regenerated during CI/production release | **Open (Backlog)** |

---

## 3. Recommended Next Milestones
1. Regenerate and commit `package-lock.json` for deterministic production installs.
2. Gradually enforce `verifySessionToken` middleware across all mutating `/api/*` endpoints once all client fetches attach `Authorization: Bearer <token>`.
3. Rotate all seed/default database credentials and configure a strong `JWT_SECRET` (>= 32 chars) in production environment variables.
4. Decompose monolithic `server.ts` into domain routers (`routes/auth.ts`, `routes/documents.ts`, `routes/surveys.ts`, `routes/backups.ts`, `routes/files.ts`) in a dedicated refactor sprint.
