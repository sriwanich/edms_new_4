# Enterprise Smart Update Engine — Installation & Maintenance Guide

**Application:** DPMPRY Schedule (`sriwanich/schedule_new_22`)
**Architecture:** Express 4 + EJS + TypeScript + Vite Static/SPA Artifacts + Modular Runtime Plugins (`.mjs`)

---

## 1. Phase 1 Project Analysis & File Classification (Categories A–F)

| Category | Classification | Scope / Files | Update Strategy | Node.js Restart |
| :--- | :--- | :--- | :--- | :--- |
| **A** | Static / Templates (No Build) | `public/*`, `views/**/*.ejs`, `dist/assets/*`, `data/holidays/*.json` | Incremental Differential Sync + SHA256 verify + Atomic release overlay + `ejs.clearCache()` | **No** |
| **B** | Partial Build Artifacts | `index.html`, `src/App.tsx`, `src/main.tsx`, `src/index.css`, `vite.config.ts` | Build `dist/` on CI/CD or dev workstation, then push production artifacts via Category A sync | **No** |
| **C** | Backend Runtime Plugins | `plugins/<id>/index.mjs`, `plugins/<id>/plugin.manifest.json` | Dynamic ES Module import with cache-bust query, `healthCheck()` gate, atomic handler swap, request drain | **No** |
| **D** | Backend Core Modules | `server.ts`, `src/routes/*`, `src/db/*`, `src/middleware/*`, `src/services/*`, `package.json` | Isolated Worker B staging + 4-Gate Readiness Probe + Blue-Green Proxy switch (or Plesk `tmp/restart.txt`) | **Zero-Downtime Switch** |
| **E** | Reloadable Config | `smart-updates/state/*`, `system_settings`, `role_permissions` | Atomic JSON/DB reload & policy API | **No** |
| **F** | Protected (Never Auto-Edited) | `.env*`, `uploads/*`, `data/schedule_store.json`, `data/backups/*`, `smart-updates/keys/*`, `node_modules/*` | Blocked by `isProtectedPath()` + path confinement guard | **Protected** |

---

## 2. Smart Frontend Update Engine (Zero Node.js Restart)

- **Admin UI:** `/smart-updates` (aliases: `/hot_updates`, `/hot-updates`, `/m_smart_updates`), requires Admin + `manage_system_settings`.
- **Differential File Sync:** Compares SHA256 hashes against the active release and only stages modified/added files (`smart-updates/releases/frontend/<release_id>`).
- **Zero-Blank-Page Retention:** Static overlay middleware checks the active release plus the previous 2 releases, serving hashed files with `Cache-Control: public, max-age=31536000, immutable` and HTML/JSON/Service Worker manifests with `no-cache, must-revalidate`.
- **View Cache Clearing:** `res.render` resolves views from the active overlay directory first (with base `views/` seeded beneath to preserve relative `<%- include('partials/...') %>` paths), followed by `ejs.clearCache()`.
- **Client Notification:** `/public/smart-update-client.js` polls `/api/smart-update/client-version` every 45 seconds (and on window focus) and displays a non-intrusive reload/maintenance banner when `frontendReleaseId` changes.

---

## 3. Backend Runtime Update Engine (Dynamic `.mjs` Plugins)

- Plugins live under `plugins/<plugin-id>/` with `plugin.manifest.json` and `index.mjs` exporting `registerPlugin()` and `healthCheck()`.
- Included sample plugins:
  - `plugins/agenda-health-insights` (`/api/plugins/agenda-health-insights/summary`)
  - `plugins/smart-webhook-relay` (`/api/plugins/smart-webhook-relay/status`)
- **Pre-Activation Validation:**
  1. Verifies SHA256 of the staged module file.
  2. Checks semver/module dependencies (`express`, Node.js version range).
  3. Imports the staged module cleanly (`import(pathToFileURL(...) + '?v=...')`) and executes `healthCheck()`.
  4. Tracks `activeRequests` per plugin; drains in-flight requests before retiring the old handler.
  5. Automatically rolls back to the previous handler and logs an error entry if validation, `healthCheck()`, or runtime startup fails.

---

## 4. Blue-Green Worker A/B & Plesk Linux Hosting Compatibility

### Standalone / Reverse-Proxy Blue-Green Mode (`npm run dev:bluegreen` / `npm run start:bluegreen`)
- `src/smartUpdate/clusterSupervisor.ts` binds the public port (`PORT`, e.g., `3000`) and spawns Worker A (`127.0.0.1:4101`) and Worker B (`127.0.0.1:4102`).
- Core updates deploy code to an isolated directory, boot Worker B, run all **4 readiness gates** against `/api/smart-update/worker-probe` and `/healthz` (`httpHealth`, `dbConnectivity`, `apiCompatibility`, `authSystem`), switch the HTTP proxy target atomically, drain existing connections, and retain Worker A on standby for instant rollback.

### Plesk Linux Hosting (Phusion Passenger)
- When running under Plesk Phusion Passenger (`PhusionPassenger` global or `PASSENGER_APP_ENV`), Passenger owns the listening socket directly and Nginx does not allow unprivileged Node.js apps to switch external ports live.
- **How Plesk deployments work honestly & safely:**
  - **Frontend (`public/`, `views/`, `dist/assets/`) and Runtime Plugins (`.mjs`)** reload **immediately inside Passenger with zero process restart**.
  - **Core Backend (`server.ts`, `src/routes/`, `src/db/`)** stages an isolated Worker B release, boots an ephemeral loopback probe (`127.0.0.1:0`), validates all 4 readiness gates (`HTTP`, `DB`, `API`, `Auth`), saves the Worker A snapshot for instant rollback, and touches `tmp/restart.txt` so Passenger performs a graceful rolling switch on the next request.
  - Sessions remain shared across Worker A / Worker B via `/tmp/schedule_sessions.json` and `data/schedule_store.json`.

---

## 5. Security Controls

- **Access Control:** Protected by `requireAdmin` + `requirePermission('manage_system_settings')`.
- **CSRF & Rate Limiting:** All mutating endpoints require a session-bound `X-Smart-Update-Csrf` header and sliding-window rate limiting.
- **Signed Manifests:** Manifests are signed and verified using `HMAC-SHA256` (`SMART_UPDATE_SIGNING_SECRET` environment variable or auto-generated `0600` local key at `smart-updates/keys/manifest.hmac.key`).
- **Path & Permission Guards:** Strict `path.resolve` + `path.sep` confinement rejects traversal; Category F paths are immutable; pre-update `.tar.gz` snapshots are saved to `smart-updates/backups/`.

---

## 6. Database Migrations (Expand & Contract)

- Managed via `src/smartUpdate/migrationManager.ts` and `/smart-updates`.
- Every run creates a pre-migration `.tar.gz` backup automatically, executes additive expand steps first, validates `store.getData()` integrity, and stores a rollback plan (`POST /api/smart-update/migrations/rollback`).

---

## 7. Failure Recovery & Rollback Checklist

1. **Frontend UI regression:** Click **Rollback** next to any previous release in `/smart-updates` (takes effect immediately via `ejs.clearCache()`, zero restart).
2. **Plugin error:** Automatic rollback occurs immediately on failed `healthCheck()`; manual rollback is also available on each plugin card (`POST /api/smart-update/rollback` with `{ target: "plugin", pluginId }`).
3. **Core / Worker B failure:** Any failed readiness gate aborts switching before traffic touches Worker B; if already switched, click **Rollback Worker** (`{ target: "core" }`).
4. **Restore full filesystem/data backup:** Extract the matching pre-update `.tar.gz` archive from `smart-updates/backups/` or use `/backup`.
