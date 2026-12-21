(function () {
  'use strict';
  if (window.DeviceRouter) return;

  var MOBILE_UA_RE = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|Tablet/i;
  var BREAKPOINT = 900;

  var PAIRS = [
    { d: '/core', m: '/m_core', aliases: ['/core', '/edms-core', '/m_core'] },
    { d: '/schedule', m: '/m_schedule', aliases: ['/schedule', '/desktop', '/index_desktop.php', '/m_schedule', '/mobile', '/index_mobile.php'] },
    { d: '/dashboard', m: '/m_dashboard', aliases: ['/dashboard', '/dashboard.php', '/m_dashboard', '/dashboard_mobile.php'] },
    { d: '/manage', m: '/m_manage', aliases: ['/manage', '/manage.php', '/m_manage', '/manage_mobile.php'] },
    { d: '/old_events', m: '/m_old_events', aliases: ['/old_events', '/old_events.php', '/m_old_events', '/m_old_events.php'] },
    { d: '/system-settings', m: '/m_system_settings', aliases: ['/system-settings', '/system_settings', '/system_setting', '/m_system_settings', '/m_system_setting'] },
    { d: '/setting', m: '/m_setting', aliases: ['/setting', '/settings', '/setting.php', '/m_setting', '/m_setting.php'] },
    { d: '/permissions', m: '/m_permissions', aliases: ['/permissions', '/permissions.php', '/m_permissions', '/m_permissions.php'] },
    { d: '/audit', m: '/m_audit', aliases: ['/audit', '/audit.php', '/m_audit', '/m_audit.php'] },
    { d: '/edms', m: '/m_edms', aliases: ['/edms', '/saraban-system', '/m_edms'] }
  ];

  function getCaptureVpOverride() {
    try {
      var v = new URLSearchParams(window.location.search).get('capture_vp');
      if (v === 'desktop' || v === 'mobile') return v;
    } catch (_) {}
    return '';
  }

  function isUaMobile() {
    return MOBILE_UA_RE.test(navigator.userAgent || '');
  }

  function isMobileDevice() {
    var ov = getCaptureVpOverride();
    if (ov === 'desktop') return false;
    if (ov === 'mobile') return true;
    return isUaMobile() || window.innerWidth <= BREAKPOINT;
  }

  function findPair(pathname) {
    var lower = String(pathname || '').toLowerCase();
    for (var i = 0; i < PAIRS.length; i++) {
      if (PAIRS[i].aliases.indexOf(lower) !== -1) return PAIRS[i];
    }
    return null;
  }

  function clearSidStorageOnLogout() {
    try {
      var sp = new URLSearchParams(window.location.search);
      if (sp.get('logged_out') === '1') {
        sessionStorage.removeItem('dpmpry_sid');
      }
    } catch (_) {}
  }

  clearSidStorageOnLogout();

  function resolveUrl(rawUrl, forceMobile) {
    var wantMobile = typeof forceMobile === 'boolean' ? forceMobile : isMobileDevice();
    var u;
    try {
      u = new URL(rawUrl, window.location.origin);
    } catch (_) {
      return rawUrl;
    }
    if (u.origin !== window.location.origin) return rawUrl;

    var pair = findPair(u.pathname);
    if (pair) {
      u.pathname = wantMobile ? pair.m : pair.d;
    }

    var activeCapOv = getCaptureVpOverride();
    if (activeCapOv) {
      u.searchParams.set('capture_vp', activeCapOv);
      u.searchParams.delete('vp');
    } else if (!isUaMobile() && wantMobile) {
      u.searchParams.set('vp', 'mobile');
    } else {
      u.searchParams.delete('vp');
    }

    u.searchParams.delete('_sid');
    u.searchParams.delete('sid');

    var qs = u.searchParams.toString();
    return u.pathname + (qs ? '?' + qs : '') + (u.hash || '');
  }

  var currentScript =
    document.currentScript ||
    document.querySelector('script[data-page-mode="desktop"], script[data-page-mode="mobile"]') ||
    document.querySelector('script[data-page-mode]');
  var pageMode = (currentScript && currentScript.getAttribute('data-page-mode')) || window.__DEVICE_PAGE_MODE__ || 'shared';

  function switchIfNeeded() {
    if (pageMode !== 'desktop' && pageMode !== 'mobile') return false;
    var wantMobile = isMobileDevice();
    if ((pageMode === 'desktop' && wantMobile) || (pageMode === 'mobile' && !wantMobile)) {
      var curSearch = new URLSearchParams(window.location.search);
      // Avoid re-triggering destructive GET delete during automatic viewport switch
      curSearch.delete('delete');
      curSearch.delete('delete_user');
      curSearch.delete('_sid');
      curSearch.delete('sid');
      var cleanSearch = curSearch.toString();
      var nextUrl = resolveUrl(window.location.pathname + (cleanSearch ? '?' + cleanSearch : '') + (window.location.hash || ''), wantMobile);
      if (nextUrl && nextUrl !== (window.location.pathname + window.location.search + window.location.hash)) {
        document.documentElement.style.visibility = 'hidden';
        window.location.replace(nextUrl);
        return true;
      }
    }
    return false;
  }

  // Run immediately before body paint if already on wrong device page
  if (switchIfNeeded()) return;

  function syncLinksAndForms() {
    var wantMobile = isMobileDevice();
    var narrowDesktop = !isUaMobile() && wantMobile;

    document.querySelectorAll('a[href]').forEach(function (a) {
      var href = a.getAttribute('href');
      if (!href || href.charAt(0) === '#' || href.indexOf('javascript:') === 0) return;
      if (a.hasAttribute('data-no-device-rewrite')) return;
      try {
        var parsed = new URL(href, window.location.origin);
        if (parsed.origin !== window.location.origin) return;
        var pair = findPair(parsed.pathname);
        if (parsed.searchParams.has('delete') || parsed.searchParams.has('delete_user')) {
          return;
        }
        if (pair) {
          a.setAttribute('href', resolveUrl(href, wantMobile));
        }
      } catch (_) {}
    });

    document.querySelectorAll('form').forEach(function (form) {
      var vpInput = form.querySelector('input[name="vp"][data-auto-vp="1"]');
      if (narrowDesktop) {
        if (!vpInput) {
          vpInput = document.createElement('input');
          vpInput.type = 'hidden';
          vpInput.name = 'vp';
          vpInput.setAttribute('data-auto-vp', '1');
          form.appendChild(vpInput);
        }
        vpInput.value = 'mobile';
      } else if (vpInput) {
        vpInput.remove();
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', syncLinksAndForms);
  } else {
    syncLinksAndForms();
  }

  var resizeTimer = null;
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      var hasOpenOverlay = document.querySelector('.modal.show, .modal-overlay.open, .sheet-overlay.open');
      if (!hasOpenOverlay) {
        if (switchIfNeeded()) return;
      }
      syncLinksAndForms();
    }, 220);
  }, { passive: true });

  window.DeviceRouter = {
    isUaMobile: isUaMobile,
    isMobile: isMobileDevice,
    resolveUrl: resolveUrl,
    syncLinksAndForms: syncLinksAndForms,
    switchIfNeeded: switchIfNeeded
  };
})();
