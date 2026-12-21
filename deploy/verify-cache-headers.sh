#!/usr/bin/env bash
set -euo pipefail

BASE_URL="${1:-https://schedule.dpmpry.online}"

echo "=== Verifying Multi-Layer Cache Headers on ${BASE_URL} ==="
echo ""

check_header() {
  local label="$1"
  local path="$2"
  echo "--- ${label} (${BASE_URL}${path}) ---"
  curl -sSI "${BASE_URL}${path}" | grep -iE "^(HTTP/|cache-control:|cf-cache-status:|content-encoding:|vary:|x-frontend-release:)" || true
  echo ""
}

check_header "1. Static Image (Should be cached 7d + CF HIT)" "/images/logo.webp"
check_header "2. Service Worker (Must be no-cache + CF BYPASS/DYNAMIC)" "/service-worker.js"
check_header "3. Legacy SW (Must be no-cache)" "/sw.js"
check_header "4. Manifest (Must be no-cache)" "/manifest.json"
check_header "5. Public Desktop HTML (Must NOT be cached by CF when session active)" "/desktop"
check_header "6. API Notifications (Must be private, no-store + CF BYPASS)" "/api/notifications"
check_header "7. API Leaves Public (Short browser cache / CF BYPASS)" "/api/leaves?scope=public"
check_header "8. Login Page (Must bypass Cloudflare)" "/login"
