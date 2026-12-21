import React, { useState, useEffect, Suspense } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ConfirmProvider } from './context/ConfirmContext';
import { LoadingIndicator } from './components/LoadingIndicator';
import { lazyWithRetry } from './utils/lazyWithRetry';
import { useRealtimeSync } from './utils/realtimeSync';
import { clearAuthToken, saveAuthToken } from './utils/authFetch';

// Structurally optimize initial bundle by lazy loading top-level views on demand
const Dashboard = lazyWithRetry(() => import('./components/Dashboard'));
const SurveysModuleShell = lazyWithRetry(() => import('./components/SurveysModuleShell'));
const PublicSurveyViewer = lazyWithRetry(() => 
  import('./components/views/PublicSurveyViewer').then(m => ({ default: m.PublicSurveyViewer }))
);

export type ThemeMode = 'light' | 'dark' | 'auto';

const getInitialSsoBootstrap = (): { authenticated?: boolean; unifiedShell?: boolean; moduleMode?: string; user?: any } | null => {
  if (typeof window === 'undefined') return null;
  const boot = (window as any).__SARABAN_SSO_BOOTSTRAP__;
  if (boot && boot.authenticated && boot.user && boot.user.username) {
    return boot;
  }
  return null;
};

export default function App() {
  const initialBootstrap = getInitialSsoBootstrap();
  const isSurveysModule =
    typeof document !== 'undefined' &&
    (Boolean(document.getElementById('surveys-root')) ||
      document.getElementById('surveys-root')?.dataset?.moduleMode === 'surveys' ||
      initialBootstrap?.moduleMode === 'surveys');
  const isUnifiedShell =
    typeof document !== 'undefined' &&
    (isSurveysModule ||
      document.getElementById('saraban-root')?.dataset?.unifiedShell === '1' ||
      Boolean(initialBootstrap?.unifiedShell));

  const [isLoggedIn, setIsLoggedIn] = useState(() => Boolean(initialBootstrap));
  const [isCheckingAuth, setIsCheckingAuth] = useState(() => !initialBootstrap);
  const [user, setUser] = useState<any>(() => initialBootstrap?.user || null);
  const [systemFlash, setSystemFlash] = useState<{ title: string; message: string; type: 'warning' | 'info' } | null>(null);
  const [theme, setTheme] = useState<ThemeMode>(() => {
    if (isUnifiedShell && typeof document !== 'undefined') {
      const hostMode = document.documentElement.getAttribute('data-theme-mode');
      if (hostMode === 'light' || hostMode === 'dark' || hostMode === 'auto') return hostMode;
    }
    const shared = localStorage.getItem('appTheme') || localStorage.getItem('theme');
    if (shared === 'light' || shared === 'dark' || shared === 'auto') return shared;
    return 'auto';
  });
  const [hostDarkFlag, setHostDarkFlag] = useState<boolean>(() => {
    if (typeof document !== 'undefined') {
      return document.documentElement.getAttribute('data-theme') === 'dark';
    }
    return false;
  });

  const rawPathname = typeof window !== 'undefined' ? window.location.pathname : '';
  const pathname = rawPathname.replace(/^\/saraban(?=\/|$)/, '') || '/';
  const hash = typeof window !== 'undefined' ? window.location.hash : '';
  const searchParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : new URLSearchParams();

  const redirectToPath = (targetPath: string) => {
    if (!targetPath.startsWith('/') || targetPath.startsWith('//') || targetPath.startsWith('/\\')) return;
    window.location.replace(targetPath);
  };

  const isPublicSurvey = 
    pathname.startsWith('/survey/') ||
    pathname.startsWith('/public/survey/') ||
    pathname.startsWith('/view/survey/') ||
    hash.includes('/survey/') ||
    searchParams.has('surveyId') ||
    searchParams.has('survey') ||
    (searchParams.has('id') && (searchParams.get('view') === 'survey' || searchParams.get('view') === 'public_survey')) ||
    searchParams.get('view') === 'survey' ||
    searchParams.get('view') === 'public_survey';

  useEffect(() => {
    const verifyInitialSession = async () => {
      if (isPublicSurvey) {
        setIsCheckingAuth(false);
        return;
      }

      // Preload Dashboard chunk immediately in parallel with session sync
      void import('./components/Dashboard');

      const hasBootstrap = Boolean(getInitialSsoBootstrap());
      const savedLocal = localStorage.getItem('edms_user_data');
      const savedSession = sessionStorage.getItem('edms_user_data');
      const hadCachedUser = Boolean(savedLocal || savedSession);

      const attemptVerify = async (attempt = 0): Promise<void> => {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 4000);
        try {
          const res = await fetch('/api/auth/session', {
            method: 'GET',
            credentials: 'include',
            cache: 'no-store',
            signal: controller.signal,
            headers: { 'X-Requested-With': 'XMLHttpRequest' },
          });
          clearTimeout(timeoutId);
          if (res.ok) {
            const data = await res.json();
            if (data?.authenticated && data?.user) {
              if (data.token) saveAuthToken(data.token);
              setUser(data.user);
              setIsLoggedIn(true);
              if (savedLocal) {
                localStorage.setItem('edms_user_data', JSON.stringify(data.user));
              } else {
                sessionStorage.setItem('edms_user_data', JSON.stringify(data.user));
              }
              return;
            }
          }

          if (res.status === 401 || (!res.ok && !hasBootstrap)) {
            localStorage.removeItem('edms_user_data');
            sessionStorage.removeItem('edms_user_data');
            clearAuthToken();
            setUser(null);
            setIsLoggedIn(false);
            if (hadCachedUser) {
              setSystemFlash({
                title: 'กรุณาเข้าสู่ระบบใหม่อีกครั้ง',
                message: 'เซสชันจากระบบปฏิทินนัดหมายหมดอายุแล้ว กำลังพากลับไปยังหน้าเข้าสู่ระบบกลาง...',
                type: 'warning',
              });
            }
            redirectToPath('/login');
          }
        } catch {
          clearTimeout(timeoutId);
          // If server already bootstrapped a verified Schedule session, keep UI responsive
          if (hasBootstrap) return;
          if (attempt < 1) {
            await new Promise((r) => setTimeout(r, 300));
            return attemptVerify(attempt + 1);
          }
          localStorage.removeItem('edms_user_data');
          sessionStorage.removeItem('edms_user_data');
          clearAuthToken();
          setUser(null);
          setIsLoggedIn(false);
          redirectToPath('/login');
        }
      };

      await attemptVerify();
      setIsCheckingAuth(false);
    };

    verifyInitialSession();
    
    // Fetch global settings for Favicon & Title with strict timeout and cached fallback
    const fetchGlobalSettings = async () => {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 4000);
      try {
        const res = await fetch('/api/settings', { signal: controller.signal });
        clearTimeout(timeoutId);
        if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
          const data = await res.json();
          localStorage.setItem('moi_settings', JSON.stringify(data));
          if (data.logoUrl) {
            localStorage.setItem('moi_logo', data.logoUrl);
            localStorage.setItem('moi_schoolLogo', data.logoUrl);
          }
          if (data.garuda15Url) {
            localStorage.setItem('moi_garuda15', data.garuda15Url);
            localStorage.setItem('moi_garudaCustom', data.garuda15Url);
          }
          if (data.garuda30Url) {
            localStorage.setItem('moi_garuda30', data.garuda30Url);
            if (!data.garuda15Url) localStorage.setItem('moi_garudaCustom', data.garuda30Url);
          }
          if (data.orgName && !isUnifiedShell) {
            document.title = `ระบบสารบรรณอิเล็กทรอนิกส์ — EDMS (${data.orgName})`;
          }
          if (data.faviconUrl && !isUnifiedShell) {
            let link = document.querySelector("link[rel~='icon']") as HTMLLinkElement;
            if (!link) {
              link = document.createElement('link');
              link.rel = 'icon';
              document.head.appendChild(link);
            }
            link.href = data.faviconUrl;
          }
        }
      } catch {
        clearTimeout(timeoutId);
        // Graceful fallback to local cache
        try {
          const cached = localStorage.getItem('moi_settings');
          if (cached && !isUnifiedShell) {
            const data = JSON.parse(cached);
            if (data.orgName) document.title = `ระบบสารบรรณอิเล็กทรอนิกส์ — EDMS (${data.orgName})`;
          }
        } catch (_) {}
      }
    };
    fetchGlobalSettings();
  }, []);

  const [isSystemDark, setIsSystemDark] = useState(() => {
    try {
      return window.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch (_) {
      return false;
    }
  });

  useEffect(() => {
    try {
      const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
      const handleChange = (e: MediaQueryListEvent | MediaQueryList) => {
        setIsSystemDark(e.matches);
      };
      
      if (mediaQuery.addEventListener) {
        mediaQuery.addEventListener('change', handleChange);
        return () => mediaQuery.removeEventListener('change', handleChange);
      } else if (mediaQuery.addListener) {
        mediaQuery.addListener(handleChange);
        return () => mediaQuery.removeListener(handleChange);
      }
    } catch (err) {
      console.error('Failed to bind media query listener:', err);
    }
  }, []);

  const handleSetTheme = async (newTheme: ThemeMode) => {
    setTheme(newTheme);
    if (isUnifiedShell && (window as any).ThemeManager?.setMode) {
      (window as any).ThemeManager.setMode(newTheme);
      return;
    }
    localStorage.setItem('theme', newTheme);
    localStorage.setItem('appTheme', newTheme === 'auto' ? (isSystemDark ? 'dark' : 'light') : newTheme);
  };

  const isActualDark = isUnifiedShell
    ? hostDarkFlag
    : (theme === 'dark' || (theme === 'auto' && isSystemDark));

  // Standalone theme DOM sync (unified shell defers directly to Schedule's /theme.js)
  useEffect(() => {
    if (isUnifiedShell) return;
    const root = window.document.documentElement;
    root.classList.remove('light', 'dark');
    if (isActualDark) {
      root.classList.add('dark');
      root.setAttribute('data-theme', 'dark');
      root.setAttribute('data-bs-theme', 'dark');
    } else {
      root.classList.add('light');
      root.setAttribute('data-theme', 'light');
      root.setAttribute('data-bs-theme', 'light');
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', isActualDark ? '#000000' : '#fafafa');
    localStorage.setItem('theme', theme);
    localStorage.setItem('appTheme', isActualDark ? 'dark' : 'light');
  }, [isUnifiedShell, theme, isActualDark]);

  // Direct observation of Schedule's /theme.js (#themeToggle) in unified shell
  useEffect(() => {
    if (!isUnifiedShell) return;
    const syncFromHostRoot = () => {
      const root = document.documentElement;
      const darkNow = root.getAttribute('data-theme') === 'dark';
      const modeNow = root.getAttribute('data-theme-mode');
      setHostDarkFlag(darkNow);
      if (modeNow === 'light' || modeNow === 'dark' || modeNow === 'auto') {
        setTheme(modeNow);
      } else {
        setTheme(darkNow ? 'dark' : 'light');
      }
    };
    syncFromHostRoot();
    window.addEventListener('themechange', syncFromHostRoot);
    let observer: MutationObserver | null = null;
    try {
      observer = new MutationObserver(syncFromHostRoot);
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-theme', 'data-theme-mode'],
      });
    } catch (_) {}
    return () => {
      window.removeEventListener('themechange', syncFromHostRoot);
      if (observer) observer.disconnect();
    };
  }, [isUnifiedShell]);

  // Listen for admin force logout and instant flash messages
  useRealtimeSync(['FORCE_LOGOUT', 'USER_FLASH_MESSAGE'], (data) => {
    if (!user) return;
    const currentId = String(user.id || user.username).toLowerCase();
    const targetId = String(data?.userId || data?.username || '').toLowerCase();

    if (data?.type === 'FORCE_LOGOUT' || data?.reason) {
      if (!targetId || targetId === currentId) {
        setSystemFlash({
          title: 'แจ้งเตือนจากระบบ',
          message: data.reason || 'ผู้ดูแลระบบได้สิ้นสุดเซสชันการทำงานของคุณ',
          type: 'warning'
        });
        handleLogout();
      }
    } else if (data?.type === 'USER_FLASH_MESSAGE' || data?.message) {
      if (!targetId || targetId === currentId) {
        setSystemFlash({
          title: `ข้อความแจ้งเตือนด่วนจาก ${data.senderName || 'ผู้ดูแลระบบ'}`,
          message: data.message,
          type: 'info'
        });
      }
    }
  });

  // Clean presence session on browser tab close
  useEffect(() => {
    if (!isLoggedIn || !user) return;

    const handleBeforeUnload = () => {
      try {
        const payload = JSON.stringify({
          action: 'logout',
          userId: user.id || user.username,
          username: user.username
        });
        if (navigator.sendBeacon) {
          navigator.sendBeacon('/api/user-presence', new Blob([payload], { type: 'application/json' }));
        }
      } catch (_) {}
    };

    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [isLoggedIn, user]);

  const handleLogout = async () => {
    if (user) {
      try {
        await fetch('/api/user-presence', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'logout',
            userId: user.id || user.username,
            username: user.username
          })
        });
      } catch (_) {}
    }
    try {
      await fetch('/api/logout', { method: 'POST', credentials: 'include' });
    } catch (_) {}
    localStorage.removeItem('edms_user_data');
    sessionStorage.removeItem('edms_user_data');
    clearAuthToken();
    setUser(null);
    setIsLoggedIn(false);
    // Log out of the unified Schedule platform simultaneously
    redirectToPath('/logout');
  };

  if (isPublicSurvey) {
    return (
      <ErrorBoundary fallbackTitle="เกิดข้อผิดพลาดในการแสดงผลหน้าแบบสำรวจ">
        <Suspense fallback={<LoadingIndicator message="กำลังโหลดแบบสำรวจประเมินผล..." />}>
          <PublicSurveyViewer />
        </Suspense>
      </ErrorBoundary>
    );
  }

  if (isCheckingAuth) {
    return <LoadingIndicator fullScreen={!isUnifiedShell} message="กำลังตรวจสอบความปลอดภัยและสิทธิ์การเข้าใช้งาน..." />;
  }

  const flashBanner = systemFlash ? (
    <div className="fixed top-4 right-4 z-[99999] max-w-md w-[calc(100%-2rem)] bg-[var(--bg-card)] border border-[var(--border-medium)] rounded-[10px] p-4 flex items-start justify-between gap-3 animate-fade-in">
      <div className="space-y-1 min-w-0">
        <div className={`text-xs font-semibold ${systemFlash.type === 'warning' ? 'text-amber-500' : 'text-[var(--text-primary)]'}`}>
          {systemFlash.title}
        </div>
        <div className="text-xs text-[var(--text-secondary)] whitespace-pre-line leading-relaxed">
          {systemFlash.message}
        </div>
      </div>
      <button
        type="button"
        onClick={() => setSystemFlash(null)}
        className="px-2 py-1 text-xs rounded-md border border-[var(--border-light)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] shrink-0 cursor-pointer"
      >
        ปิด
      </button>
    </div>
  ) : null;

  if (isLoggedIn) {
    return (
      <ErrorBoundary fallbackTitle="เกิดข้อผิดพลาดในการโหลดหน้าจอการทำงาน">
        <ConfirmProvider>
          {flashBanner}
          <Suspense fallback={<LoadingIndicator fullScreen={!isUnifiedShell} message="กำลังเตรียมหน้าจอการทำงานหลัก..." />}>
            {isSurveysModule ? (
              <SurveysModuleShell user={user} />
            ) : (
              <Dashboard onLogout={handleLogout} theme={theme} setTheme={handleSetTheme} user={user} isSystemDark={isSystemDark} isUnifiedShell={isUnifiedShell} />
            )}
          </Suspense>
        </ConfirmProvider>
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary fallbackTitle="กำลังเชื่อมต่อไปยังหน้าเข้าสู่ระบบกลาง">
      <div className="min-h-screen bg-[var(--bg-base)] text-[var(--text-primary)] flex items-center justify-center p-6">
        <div className="text-center space-y-3">
          <LoadingIndicator message="กำลังพาท่านไปยังหน้าเข้าสู่ระบบกลางของระบบปฏิทินนัดหมาย..." />
          <div>
            <a
              href="/login"
              className="inline-flex items-center justify-center px-4 py-2 rounded-md border border-[var(--border-medium)] bg-[var(--bg-card)] text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors"
            >
              เข้าสู่ระบบ
            </a>
          </div>
        </div>
      </div>
    </ErrorBoundary>
  );
}
