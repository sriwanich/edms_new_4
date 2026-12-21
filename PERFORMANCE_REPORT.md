# Performance Report

## 1. Improvements Implemented
- **Database Retry Elimination**: Added an environment-variable guard inside `tryConnectCandidatePorts()` in `server.ts` so local fallback deployments without MySQL credentials do not waste CPU/socket cycles retrying `localhost:3306` every 15 seconds.
- **Database Query Indexing (`migrations/001_enterprise_integrity_and_indexes.sql`)**: Added 11 targeted indexes across high-frequency lookup columns (`folderId`, `docNumber`, `admin_documents.department`, `reserved_numbers(status, year)`, etc.) to eliminate full table scans on document listings and numbering lookups.
- **Removed Duplicate Index Overhead**: Cleaned duplicate standalone `CREATE INDEX` declarations on `user_activity` in `database.sql` to reduce write amplification and storage overhead.
- **Rendering & Paint Overhead Reduction**: Removed full-screen animated CSS blur orbs (`blur-3xl` layers) and continuous `animate-pulse` badges across `Login.tsx`, `Dashboard.tsx`, and `Overview.tsx`, reducing GPU compositing pressure on lower-powered office workstations.
- **Rate Limiter Memory Safety**: In-memory login attempt tracking uses a periodic cleanup interval marked with `.unref?.()` to avoid unbounded map growth and allow clean Node.js shutdowns.

## 2. Build Verification Notes
- `vite build` completed cleanly via `compile_applet`.
- TypeScript type checking (`tsc --noEmit`) passed with zero errors via `lint_applet`.
- Informational note: `src/index.css` lists `/fonts/THSarabunNew*.woff2` alongside `.woff`; only `.woff` font assets are present in `public/fonts/`. The `.woff` fallback renders cleanly at runtime. Removing unused `.woff2` URL declarations would eliminate minor 404 font requests in browser DevTools.

## 3. Recommended Next Optimizations
- Add server-side pagination defaults and `Cache-Control` headers for immutable static assets under `/public/fonts` and `/public/icons`.
- Lazy-split remaining heavy admin/survey chart bundles where not already wrapped with `lazyWithRetry`.
- Consider moving `uploads/db_store.json` cache reads to debounced writes if fallback mode is ever used under concurrent load.
