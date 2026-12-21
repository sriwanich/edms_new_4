/**
 * ═══════════════════════════════════════════════════════════════
 *  UNIFIED THEME MANAGER  —  ระบบปฏิทินและนัดหมาย
 *  สำนักงานป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง
 *
 *  Features:
 *  - Shared theme across session via sessionStorage key 'appTheme'
 *  - Modes: 'light' | 'dark' | 'auto'
 *  - Auto mode: dark 18:00–06:00, light 06:00–18:00 (Bangkok time)
 *  - Updates theme icon on every page consistently
 *  - Broadcasts theme changes to other open tabs via BroadcastChannel
 *  - Exposes: ThemeManager.toggle(), ThemeManager.setMode(), ThemeManager.getMode()
 * ═══════════════════════════════════════════════════════════════
 */
(function () {
  'use strict';

  const STORAGE_KEY = 'appTheme';       // Single key shared by all pages
  const CHANNEL_NAME = 'theme-sync';   // BroadcastChannel name

  // ── Helpers ──────────────────────────────────────────────────
  function getBangkokHour() {
    try {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Bangkok',
        hour: '2-digit',
        hour12: false,
      }).formatToParts(new Date());
      const hh = Number((parts.find(function (p) { return p.type === 'hour'; }) || {}).value);
      if (!Number.isNaN(hh)) return hh === 24 ? 0 : hh;
    } catch (_) {}
    return new Date().getHours();
  }

  function isDayTime() {
    const h = getBangkokHour();
    return h >= 6 && h < 18;        // 06:00–17:59 = day
  }

  function resolveTheme(mode) {
    if (mode === 'auto') return isDayTime() ? 'light' : 'dark';
    return mode === 'dark' ? 'dark' : 'light';
  }

  function getStoredMode() {
    try {
      const val = sessionStorage.getItem(STORAGE_KEY) || localStorage.getItem(STORAGE_KEY);
      if (val === 'light' || val === 'dark' || val === 'auto') return val;
      return 'light';
    } catch (_) {
      return 'light';
    }
  }

  function persistMode(mode) {
    try {
      sessionStorage.setItem(STORAGE_KEY, mode);
    } catch (_) { /* storage disabled in sandboxed context */ }
    try {
      localStorage.setItem(STORAGE_KEY, mode);
    } catch (_) { /* storage disabled in sandboxed context */ }
  }

  // ── Badge style (keep hidden, no text label shown) ───────────────
  function injectBadgeStyle() {
    if (document.getElementById('__themeBadgeStyle')) return;
    var s = document.createElement('style');
    s.id = '__themeBadgeStyle';
    s.textContent = '#autoModeBadge{display:none !important;}';
    document.head.appendChild(s);
  }

  // ── Apply ─────────────────────────────────────────────────────
  function applyTheme(mode) {
    const forced = document.documentElement.getAttribute('data-forced-theme');
    const theme = (forced === 'light' || forced === 'dark') ? forced : resolveTheme(mode);
    const root = document.documentElement;
    root.setAttribute('data-theme', theme);
    root.setAttribute('data-bs-theme', theme);
    root.setAttribute('data-theme-mode', mode);
    root.classList.toggle('dark', theme === 'dark');
    root.style.colorScheme = theme;
    var metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'dark' ? '#000000' : '#ffffff');
    }
    updateAllIcons(mode, theme);
    try {
      window.dispatchEvent(new CustomEvent('themechange', { detail: { mode: mode, theme: theme } }));
    } catch (_) {}
  }

  function updateAllIcons(mode, theme) {
    // Update every theme icon on the page (pure icon, no text)
    document.querySelectorAll('#themeIcon, .theme-icon-el').forEach(function (icon) {
      if (mode === 'auto') {
        icon.className = 'bi bi-circle-half';
      } else if (theme === 'dark') {
        icon.className = 'bi bi-sun-fill';
      } else {
        icon.className = 'bi bi-moon-stars-fill';
      }
    });

    // Update theme-toggle button title (icon tooltip only, no visible text)
    document.querySelectorAll('#themeToggle, .theme-toggle-btn').forEach(function (btn) {
      const labels = {
        light: 'โหมดสว่าง (คลิกเพื่อเปลี่ยนเป็นโหมดมืด)',
        dark: 'โหมดมืด (คลิกเพื่อเปลี่ยนเป็นโหมดอัตโนมัติ)',
        auto: 'โหมดอัตโนมัติตามเวลา (คลิกเพื่อเปลี่ยนเป็นโหมดสว่าง)'
      };
      btn.title = labels[mode] || 'สลับธีม';
      btn.setAttribute('aria-label', labels[mode] || 'สลับธีม');
    });

    // Update segmented mode buttons (Light / Dark / Auto)
    document.querySelectorAll('[data-theme-mode-btn]').forEach(function (btn) {
      const btnMode = btn.getAttribute('data-theme-mode-btn');
      const isActive = btnMode === mode;
      btn.classList.toggle('is-active', isActive);
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    });

    const autoBadge = document.getElementById('autoModeBadge');
    if (autoBadge) {
      autoBadge.style.display = 'none';
    }
  }

  // ── Toggle cycle: light → dark → auto → light ────────────────
  function toggle() {
    const current = getStoredMode();
    const next = current === 'light' ? 'dark' : current === 'dark' ? 'auto' : 'light';
    setMode(next);
  }

  function setMode(mode) {
    const normalized = (mode === 'dark' || mode === 'auto') ? mode : 'light';
    persistMode(normalized);
    applyTheme(normalized);
    // Broadcast to other tabs
    try {
      const bc = new BroadcastChannel(CHANNEL_NAME);
      bc.postMessage({ type: 'theme-change', mode: normalized });
      bc.close();
    } catch (e) { /* BroadcastChannel not supported in some browsers */ }
  }

  function getMode() { return getStoredMode(); }

  // ── Init: apply immediately (before paint) ───────────────────
  applyTheme(getStoredMode());

  // ── Auto-mode: re-evaluate every minute ─────────────────────
  setInterval(function () {
    if (getStoredMode() === 'auto') applyTheme('auto');
  }, 60000);

  // ── Listen for changes from other tabs ───────────────────────
  try {
    const bc = new BroadcastChannel(CHANNEL_NAME);
    bc.onmessage = function (e) {
      if (e.data && e.data.type === 'theme-change') {
        persistMode(e.data.mode);
        applyTheme(e.data.mode);
      }
    };
  } catch (e) { /* fallback: no cross-tab sync */ }

  // ── DOM ready: wire up buttons ───────────────────────────────
  function wireButtons() {
    injectBadgeStyle();   // must be first — appends to <head> last in cascade
    document.querySelectorAll('#themeToggle, .theme-toggle-btn').forEach(function (btn) {
      if (!btn.parentNode) return;
      // Remove old listeners by cloning
      const fresh = btn.cloneNode(true);
      btn.parentNode.replaceChild(fresh, btn);
      fresh.addEventListener('click', toggle);
    });
    document.querySelectorAll('[data-theme-mode-btn]').forEach(function (btn) {
      if (!btn.parentNode) return;
      const fresh = btn.cloneNode(true);
      btn.parentNode.replaceChild(fresh, btn);
      fresh.addEventListener('click', function () {
        const nextMode = fresh.getAttribute('data-theme-mode-btn');
        if (nextMode) setMode(nextMode);
      });
    });
    // Re-apply now that DOM + badge style are both ready
    applyTheme(getStoredMode());
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', wireButtons);
  } else {
    wireButtons();
  }

  // ── Expose public API ────────────────────────────────────────
  window.ThemeManager = { toggle: toggle, setMode: setMode, getMode: getMode };
})();
