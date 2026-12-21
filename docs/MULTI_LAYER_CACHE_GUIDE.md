# Enterprise Multi-Layer Cache Guide (`schedule.dpmpry.online`)

คู่มือการตั้งค่าและตรวจสอบระบบ Cache 5 ชั้น สำหรับสถาปัตยกรรม Node.js / Express + EJS + MySQL + Nginx + Cloudflare

---

## สรุปการปรับปรุงที่ติดตั้งใน Codebase (Layer 1, 4, 5 & Code/DB)

1. **Core Cache Service (`src/cache/cacheManager.ts`, `src/cache/index.ts`)**:
   - **Bounded LRU Memory Cache**: รองรับ TTL, Tag-based & Prefix-based Invalidation, Hit/Miss/Eviction/Memory Metrics
   - **Single-Flight Stampede Protection (`getOrSet`)**: รวมคำขอที่เข้ามาพร้อมกันช่วง Cache Miss ให้คำนวณเพียง 1 ครั้ง
   - **Optional Redis Adapter (Layer 5)**: ทำงานอัตโนมัติเมื่อตั้ง `REDIS_URL` และติดตั้ง `ioredis` พร้อม Circuit-Breaker Fallback กลับ Memory หาก Redis ขัดข้อง
2. **Domain Version Isolation (`src/db/store.ts`, `src/middleware/session.ts`, `src/middleware/auth.ts`)**:
   - เพิ่ม `contentVersion` แยกจาก `dataVersion` และเพิ่ม `store.saveSessionsSnapshot()` เพื่อไม่ให้ Heartbeat / Session persistence ไปทำลาย `cachedProfileContext` และ `appCache`
3. **Hot-Path & ViewModel Caching (`src/routes/public.ts`, `src/routes/api.ts`, `src/services/notificationService.ts`)**:
   - Cache ViewModels สำหรับ `/desktop`, `/mobile` (แยก Key ตามสิทธิ์ RBAC), `/calendar`, `/cards`, `/shows` (แยก Key `public` vs `private`)
   - Cache `buildSharedNotificationsBase()` (TTL 20 วินาที + Event-driven invalidation)
   - Cache `/api/leaves`, `/api/checkdate-leave`, `/api/server-status` (TTL 10 วินาที), และ `/api` (พร้อมกรอง `is_private` ออกจาก `scope=public`)
   - Pre-index `gcalSyncedIds` Set ลดการสแกน $O(N \times M)$ ใน `/shows` และ `/api/events/:id`
4. **Static Assets, Uploads & PWA (`src/smartUpdate/frontendEngine.ts`, `server.ts`, `src/utils/uploads.ts`, `public/sw.js`)**:
   - Cache `frontendEngine` manifest และ Overlay resolution ลด `fs.statSync` บนทุก Static/Render request
   - รวม Upload path & size cache ใน `resolveUploadedFileMeta()` (TTL 5 นาที)
   - กำหนด `Cache-Control: no-cache, must-revalidate` สำหรับ `service-worker.js`, `sw.js`, `manifest.json` และ `max-age=604800` สำหรับ Static assets
5. **Google Calendar & MySQL Optimization (`src/services/googleCalendarService.ts`, `src/db/mysqlSync.ts`, `data/mysql_migration.sql`)**:
   - ปรับ `GCAL_FULL_RECONCILE_INTERVAL_MS` จาก 30 วินาที เป็นค่าเริ่มต้น **10 นาที (600000 ms)** (Event ที่แก้ไขยังคงซิงค์ทันทีตามเดิม)
   - ปรับ `fetchMysqlEventsSignature()` ให้ใช้ Metadata query เบาในรอบ 60 วินาที และตรวจ `SUM(CRC32(...))` ทุก 15 นาที (`MYSQL_FULL_CHECKSUM_INTERVAL_MS`) พร้อมเพิ่ม Index ตาราง `events` ใน `data/mysql_migration.sql`

---

## การตั้งค่า Layer 2: Cloudflare CDN (Cache Rules)

> ตรวจสอบ Cache Rules / Page Rules เดิมใน Cloudflare Dashboard ของ `schedule.dpmpry.online` ก่อนเพิ่มกติกาใหม่ทุกครั้ง

### Rule 1 — Bypass Dynamic, Auth, API, Private & Session Requests (Priority สูงสุด / ลำดับที่ 1)
ตั้งเงื่อนไข (`Edit expression` ใน Cloudflare Cache Rules):
```text
(http.host eq "schedule.dpmpry.online") and (
  starts_with(http.request.uri.path, "/api") or
  starts_with(http.request.uri.path, "/login") or
  starts_with(http.request.uri.path, "/logout") or
  starts_with(http.request.uri.path, "/forgot_password") or
  starts_with(http.request.uri.path, "/auth") or
  starts_with(http.request.uri.path, "/dashboard") or
  starts_with(http.request.uri.path, "/manage") or
  starts_with(http.request.uri.path, "/integrations") or
  starts_with(http.request.uri.path, "/line_settings") or
  starts_with(http.request.uri.path, "/google_calendar") or
  starts_with(http.request.uri.path, "/shows") or
  starts_with(http.request.uri.path, "/previews") or
  starts_with(http.request.uri.path, "/uploads/events") or
  ends_with(http.request.uri.path, ".php") or
  (http.request.uri.path in {"/service-worker.js" "/sw.js" "/manifest.json" "/offline.html" "/smart-update-client.js" "/healthz"}) or
  (http.cookie contains "dpmpry_sid") or
  (http.cookie contains "schedule_remember_token") or
  (http.cookie contains "schedule_remember_user")
)
```

Action: **Bypass cache**

### Rule 2 — Cache Public Static Assets (ลำดับที่ 2)
ตั้งเงื่อนไข (`Edit expression` ใน Cloudflare Cache Rules):
```text
(http.host eq "schedule.dpmpry.online") and (
  starts_with(http.request.uri.path, "/assets/") or
  starts_with(http.request.uri.path, "/images/") or
  starts_with(http.request.uri.path, "/vendor/") or
  starts_with(http.request.uri.path, "/fonts/") or
  (http.request.uri.path.extension in {"css" "js" "png" "jpg" "jpeg" "webp" "avif" "gif" "svg" "woff" "woff2" "ttf" "eot" "ico"})
)
```

Action: **Eligible for cache**
- Edge TTL: **Use cache-control header if present, bypass cache if not** (หรือ Respect Origin)
- Browser TTL: **Respect existing headers**

---

## การตั้งค่า Layer 3: Nginx บน Plesk Obsidian

ดูตัวอย่างคำสั่งพร้อมใช้งานใน `deploy/plesk-nginx-cache.conf` (วางใน **Additional nginx directives** เฉพาะโดเมน)

---

## การเปิดใช้ Layer 5: Redis (กรณีเปิด Multi-Worker Passenger หรือต้องการ External Cache)

1. ติดตั้ง Redis Server บน AlmaLinux:
   ```bash
   sudo dnf install -y redis
   sudo systemctl enable --now redis
   ```
2. ติดตั้ง `ioredis` ในโปรเจกต์:
   ```bash
   npm install ioredis
   ```
3. ตั้งค่าใน `.env`:
   ```env
   REDIS_URL=redis://127.0.0.1:6379
   REDIS_KEY_PREFIX=dpmpry:cache:
   ```
4. ตรวจสอบสถานะผ่าน `/api/server-status` ในฟิลด์ `cacheStats.details.appCache`

---

## การตรวจสอบการทำงานหลังติดตั้ง

- ตรวจดู Metrics (`hits`, `misses`, `hitRatePercent`, `dedupedInflight`, `entries`) ได้ที่ `/api/server-status` (`cacheStats.details.appCache`)
- ล้าง Cache ทั้งหมด (Application Cache + Store + GCal + Upload lookup) ได้ที่ปุ่ม Clear Cache ในหน้า Admin หรือ `POST /api/cache-clear`
- รัน SQL Migration เพื่อเพิ่ม Index ตาราง `events` จาก `data/mysql_migration.sql` (ส่วนที่ 21)
