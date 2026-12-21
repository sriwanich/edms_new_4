import React, { useEffect, useState } from 'react';
import {
  Zap,
  Shield,
  ShieldCheck,
  ShieldX,
  X,
  CheckCircle2,
  XCircle,
  RotateCcw,
  Info,
} from 'lucide-react';

const CONSENT_KEY = 'dpmpry_cache_consent';
const CLIENT_ID_KEY = 'dpmpry_consent_client_id';

type ConsentStatus = 'accepted' | 'declined' | null;

interface ScheduleFooterProps {
  footerText?: string;
  version?: string;
  className?: string;
}

function getDefaultFooterText(): string {
  const yearBE = new Date().getFullYear() + 543;
  return `© ${yearBE} สำนักงานป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง`;
}

function readCachedFooterText(): string {
  try {
    const raw = localStorage.getItem('moi_settings');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.footerText === 'string' && parsed.footerText.trim()) {
        return parsed.footerText.trim();
      }
    }
  } catch {
    // ignore storage errors
  }
  return getDefaultFooterText();
}

function readStoredConsent(): ConsentStatus {
  try {
    const value = localStorage.getItem(CONSENT_KEY);
    if (value === 'accepted' || value === 'declined') return value;
  } catch {
    // ignore storage errors
  }
  return null;
}

function getConsentClientId(): string {
  try {
    let cid = localStorage.getItem(CLIENT_ID_KEY);
    if (!cid) {
      cid = `cid_${Math.random().toString(36).substring(2, 10)}${Date.now().toString(36)}`;
      localStorage.setItem(CLIENT_ID_KEY, cid);
    }
    return cid;
  } catch {
    return 'cid_anonymous';
  }
}

function reportConsentToServer(status: 'accepted' | 'declined' | 'revoked') {
  try {
    fetch('/api/cache-consent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: getConsentClientId(),
        status,
      }),
    }).catch(() => {});
  } catch {
    // ignore network errors
  }
}

function clearBrowserCaches() {
  try {
    if (typeof caches !== 'undefined' && caches.keys) {
      caches
        .keys()
        .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
        .catch(() => {});
    }
  } catch {
    // ignore cache clear errors
  }
}

function normalizeVersion(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/^v/i, '');
}

function readBootstrapField(field: 'version' | 'footerText'): string {
  if (typeof window === 'undefined') return '';
  try {
    const boot = (window as any).__SARABAN_SSO_BOOTSTRAP__;
    const val = boot?.[field];
    if (typeof val === 'string' && val.trim()) {
      return field === 'version' ? normalizeVersion(val) : val.trim();
    }
  } catch {
    // ignore
  }
  return '';
}

function readCachedVersion(): string {
  const bootVer = readBootstrapField('version');
  if (bootVer) return bootVer;
  try {
    const cached = localStorage.getItem('dpmpry_app_version');
    if (cached && cached.trim()) return normalizeVersion(cached);
    const settingsRaw = localStorage.getItem('moi_settings');
    if (settingsRaw) {
      const parsed = JSON.parse(settingsRaw);
      if (parsed && typeof parsed.appVersion === 'string' && parsed.appVersion.trim()) {
        return normalizeVersion(parsed.appVersion);
      }
    }
  } catch {
    // ignore storage errors
  }
  return '';
}

function saveCachedVersion(clean: string) {
  try {
    if (clean) localStorage.setItem('dpmpry_app_version', clean);
  } catch {
    // ignore storage errors
  }
}

function measurePageGenerationTime(): string {
  if (typeof window === 'undefined' || typeof performance === 'undefined') {
    return '0.001';
  }
  try {
    const navEntries = performance.getEntriesByType?.('navigation') as PerformanceNavigationTiming[] | undefined;
    const nav = navEntries && navEntries[0];
    if (nav) {
      const end = nav.responseEnd > 0 ? nav.responseEnd : nav.domInteractive > 0 ? nav.domInteractive : performance.now();
      const elapsedSec = Math.max(0.001, (end - nav.startTime) / 1000);
      return elapsedSec.toFixed(3);
    }
    return Math.max(0.001, performance.now() / 1000).toFixed(3);
  } catch {
    return '0.001';
  }
}

export default function ScheduleFooter({
  footerText: propFooterText,
  version: propVersion,
  className = '',
}: ScheduleFooterProps) {
  const [footerText, setFooterText] = useState<string>(() =>
    propFooterText?.trim()
      ? propFooterText.trim()
      : readBootstrapField('footerText') || readCachedFooterText()
  );
  const [version, setVersion] = useState<string>(() =>
    propVersion ? normalizeVersion(propVersion) : readCachedVersion()
  );
  const [genTime, setGenTime] = useState<string>(() => measurePageGenerationTime());
  const [consent, setConsent] = useState<ConsentStatus>(() => readStoredConsent());
  const [isConsentModalOpen, setIsConsentModalOpen] = useState(false);

  useEffect(() => {
    const updateGenTime = () => setGenTime(measurePageGenerationTime());
    updateGenTime();
    if (document.readyState !== 'complete') {
      window.addEventListener('load', updateGenTime, { once: true });
      return () => window.removeEventListener('load', updateGenTime);
    }
  }, []);

  useEffect(() => {
    if (propFooterText?.trim()) {
      setFooterText(propFooterText.trim());
    }
  }, [propFooterText]);

  useEffect(() => {
    if (propVersion?.trim()) {
      const clean = normalizeVersion(propVersion);
      setVersion(clean);
      saveCachedVersion(clean);
    }
  }, [propVersion]);

  useEffect(() => {
    let active = true;

    const loadFooterMeta = async () => {
      let resolvedVersion = propVersion?.trim() ? normalizeVersion(propVersion) : readBootstrapField('version');
      if (resolvedVersion && active) {
        setVersion(resolvedVersion);
        saveCachedVersion(resolvedVersion);
      }

      if (!propFooterText?.trim() || !resolvedVersion) {
        try {
          const res = await fetch('/api/settings', { cache: 'no-store' });
          if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
            const data = await res.json();
            if (active && data) {
              if (!propFooterText?.trim() && typeof data.footerText === 'string' && data.footerText.trim()) {
                setFooterText(data.footerText.trim());
              }
              if (!resolvedVersion && typeof data.appVersion === 'string' && data.appVersion.trim()) {
                resolvedVersion = normalizeVersion(data.appVersion);
                setVersion(resolvedVersion);
                saveCachedVersion(resolvedVersion);
              }
            }
          }
        } catch {
          // keep cached/default footerText
        }
      }

      if (!resolvedVersion) {
        try {
          const res = await fetch('/api/health', { cache: 'no-store' });
          if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
            const data = await res.json();
            if (active && data && data.version) {
              resolvedVersion = normalizeVersion(data.version);
              setVersion(resolvedVersion);
              saveCachedVersion(resolvedVersion);
              return;
            }
          }
        } catch {
          // fallback to /api/changelogs/latest
        }

        try {
          const res = await fetch('/api/changelogs/latest', { cache: 'no-store' });
          if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
            const data = await res.json();
            if (active && data && data.version) {
              resolvedVersion = normalizeVersion(data.version);
              setVersion(resolvedVersion);
              saveCachedVersion(resolvedVersion);
            }
          }
        } catch {
          // keep cached version
        }
      }
    };

    loadFooterMeta();
    return () => {
      active = false;
    };
  }, [propFooterText, propVersion]);

  useEffect(() => {
    const syncConsent = () => setConsent(readStoredConsent());
    window.addEventListener('storage', syncConsent);
    window.addEventListener('focus', syncConsent);
    return () => {
      window.removeEventListener('storage', syncConsent);
      window.removeEventListener('focus', syncConsent);
    };
  }, []);

  const handleOpenConsent = () => {
    try {
      if (
        typeof window !== 'undefined' &&
        window.parent &&
        window.parent !== window &&
        typeof (window.parent as any).openCacheConsentModal === 'function'
      ) {
        (window.parent as any).openCacheConsentModal();
        return;
      }
    } catch {
      // fall through to local modal if cross-origin
    }
    setConsent(readStoredConsent());
    setIsConsentModalOpen(true);
  };

  const applyConsent = (next: 'accepted' | 'declined' | 'revoked') => {
    try {
      if (next === 'revoked') {
        localStorage.removeItem(CONSENT_KEY);
        clearBrowserCaches();
        setConsent(null);
      } else {
        localStorage.setItem(CONSENT_KEY, next);
        if (next === 'declined') clearBrowserCaches();
        setConsent(next);
      }
    } catch {
      // ignore storage errors
    }
    reportConsentToServer(next);
    setIsConsentModalOpen(false);
  };

  const consentTitle =
    consent === 'accepted'
      ? 'จัดการความยินยอมการจัดเก็บแคช (สถานะ: ยอมรับแล้ว - คลิกเพื่อแก้ไขหรือถอนความยินยอม)'
      : consent === 'declined'
      ? 'จัดการความยินยอมการจัดเก็บแคช (สถานะ: ไม่ยอมรับ - คลิกเพื่อแก้ไขหรือเปิดใช้งาน)'
      : 'จัดการความยินยอมการจัดเก็บแคช';

  const consentColorClass =
    consent === 'accepted'
      ? 'text-[#047857] dark:text-emerald-400 hover:opacity-80'
      : consent === 'declined'
      ? 'text-[#b91c1c] dark:text-red-400 hover:opacity-80'
      : 'text-[var(--vc-text-muted,var(--text-muted))] hover:text-[var(--vc-text,var(--text-primary))] hover:opacity-85';

  const ConsentIcon =
    consent === 'accepted' ? ShieldCheck : consent === 'declined' ? ShieldX : Shield;

  return (
    <>
      <footer
        className={`w-full shrink-0 mt-auto print:hidden bg-[var(--vc-surface,var(--bg-card))] text-[var(--vc-text-muted,var(--text-muted))] text-center border-t border-[var(--vc-border,var(--border-light))] px-6 py-[1.15rem] max-md:px-3 max-md:py-4 text-[0.8125rem] max-md:text-[0.75rem] font-normal leading-[1.6] max-md:leading-[1.55] ${className}`}
      >
        <span className="text-[var(--vc-text,var(--text-primary))] font-normal text-[0.8125rem] max-md:text-[0.75rem] leading-[1.5]">
          {footerText}
        </span>
        <br />
        <span className="inline-flex items-center justify-center flex-wrap gap-[5px] max-md:gap-1 mt-1 max-md:mt-[3px] text-[var(--vc-text-subtle,var(--text-muted))] text-[0.74rem] max-md:text-[0.70rem] font-normal tabular-nums">
          <Zap className="w-3 h-3 fill-current shrink-0" aria-hidden="true" />
          <span>สร้างหน้าในเวลา {genTime} วินาที</span>
          <button
            type="button"
            onClick={handleOpenConsent}
            title={consentTitle}
            aria-label="จัดการความยินยอมการจัดเก็บแคช"
            className={`inline-flex items-center justify-center bg-transparent border-0 rounded px-[3px] mx-[2px] cursor-pointer transition-colors leading-none align-middle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--vc-text,var(--text-primary))] ${consentColorClass}`}
          >
            <ConsentIcon className="w-[0.85rem] h-[0.85rem]" aria-hidden="true" />
          </button>
          <span>เวอร์ชัน {version || '—'}</span>
        </span>
        <div className="flex items-center justify-center flex-wrap gap-x-[10px] gap-y-[6px] max-md:gap-x-2 max-md:gap-y-1 mt-[6px] max-md:mt-[5px] text-[0.74rem] max-md:text-[0.70rem] text-[var(--vc-text-muted,var(--text-muted))]">
          <a
            href="/privacy"
            target="_top"
            className="text-inherit no-underline hover:text-[var(--vc-text,var(--text-primary))] hover:underline underline-offset-[3px] transition-colors"
          >
            นโยบายคุ้มครองข้อมูลส่วนบุคคล
          </a>
          <span aria-hidden="true">·</span>
          <a
            href="/terms"
            target="_top"
            className="text-inherit no-underline hover:text-[var(--vc-text,var(--text-primary))] hover:underline underline-offset-[3px] transition-colors"
          >
            ข้อกำหนดการใช้งาน
          </a>
          <span aria-hidden="true">·</span>
          <a
            href="/cookie"
            target="_top"
            className="text-inherit no-underline hover:text-[var(--vc-text,var(--text-primary))] hover:underline underline-offset-[3px] transition-colors"
          >
            ประกาศการใช้คุกกี้
          </a>
        </div>
      </footer>

      {isConsentModalOpen && (
        <div
          className="fixed inset-0 z-[10950] flex items-center justify-center p-4 bg-black/55 backdrop-blur-[4px]"
          onClick={() => setIsConsentModalOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="sarabanCacheManageTitle"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[480px] bg-[var(--vc-surface,var(--bg-card))] text-[var(--vc-text,var(--text-primary))] rounded-[12px] border border-[var(--vc-border,var(--border-light))] shadow-2xl overflow-hidden text-left"
          >
            <div className="px-[18px] py-[14px] border-b border-[var(--vc-border,var(--border-light))] bg-[var(--vc-surface-subtle,var(--bg-secondary))] flex items-center justify-between">
              <div
                id="sarabanCacheManageTitle"
                className="flex items-center gap-2 font-bold text-base"
              >
                <Shield className="w-5 h-5 text-amber-500" />
                <span>การตั้งค่าความเป็นส่วนตัว &amp; แคช</span>
              </div>
              <button
                type="button"
                onClick={() => setIsConsentModalOpen(false)}
                aria-label="ปิด"
                className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-[18px] py-4 text-[0.84rem] leading-[1.45] space-y-3">
              {consent === 'accepted' ? (
                <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30">
                  <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400 font-bold">
                    <CheckCircle2 className="w-5 h-5 shrink-0" />
                    <span>สถานะปัจจุบัน: ยอมรับการจัดเก็บแคชแล้ว</span>
                  </div>
                  <div className="text-xs text-[var(--text-muted)] mt-1">
                    ระบบเปิดใช้งานการจัดเก็บแคชเพื่อความรวดเร็วในการแสดงผล
                  </div>
                </div>
              ) : consent === 'declined' ? (
                <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30">
                  <div className="flex items-center gap-2 text-red-700 dark:text-red-400 font-bold">
                    <XCircle className="w-5 h-5 shrink-0" />
                    <span>สถานะปัจจุบัน: ไม่ยอมรับการจัดเก็บแคช</span>
                  </div>
                  <div className="text-xs text-[var(--text-muted)] mt-1">
                    ระบบปิดการจัดเก็บแคชบนอุปกรณ์นี้
                  </div>
                </div>
              ) : (
                <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30">
                  <div className="flex items-center gap-2 text-amber-700 dark:text-amber-400 font-bold">
                    <Info className="w-5 h-5 shrink-0" />
                    <span>สถานะปัจจุบัน: ยังไม่ได้ระบุ หรือถอนความยินยอมแล้ว</span>
                  </div>
                  <div className="text-xs text-[var(--text-muted)] mt-1">
                    คุณสามารถเลือกความยินยอมได้จากปุ่มด้านล่างนี้
                  </div>
                </div>
              )}

              <p className="text-[var(--text-muted)] text-[0.82rem] leading-[1.5] flex items-start gap-1.5">
                <Info className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  การเปิดใช้งานแคช (Cache) จะช่วยให้ระบบโหลดข้อมูลวาระงาน ปฏิทิน และรูปภาพได้รวดเร็วขึ้น หากเลือกปฏิเสธหรือถอนความยินยอม ระบบจะลบข้อมูลแคชออกจากเบราว์เซอร์นี้ทันที
                </span>
              </p>

              <div className="flex flex-col gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => applyConsent('accepted')}
                  className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-[10px] bg-[#18181b] dark:bg-[#ededed] text-white dark:text-[#0a0a0a] font-bold text-[0.86rem] hover:opacity-90 transition-opacity cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                  <span>ยอมรับการจัดเก็บแคช (เปิดใช้งาน)</span>
                </button>
                <button
                  type="button"
                  onClick={() => applyConsent('declined')}
                  className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-[10px] border border-[var(--border-medium)] text-[var(--text-primary)] font-semibold text-[0.86rem] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
                >
                  <XCircle className="w-4 h-4 text-red-500" />
                  <span>ไม่ยอมรับการจัดเก็บแคช (ปิดการจัดเก็บ)</span>
                </button>
                <button
                  type="button"
                  onClick={() => applyConsent('revoked')}
                  className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-[10px] border border-red-500/40 text-red-600 dark:text-red-400 font-semibold text-[0.86rem] hover:bg-red-500/10 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>ถอนความยินยอม (Revoke Consent) &amp; ล้างแคช</span>
                </button>
              </div>
            </div>

            <div className="px-[18px] py-3 border-t border-[var(--vc-border,var(--border-light))] bg-[var(--vc-surface-subtle,var(--bg-secondary))] flex items-center justify-end">
              <button
                type="button"
                onClick={() => setIsConsentModalOpen(false)}
                className="px-4 py-2 text-[0.82rem] rounded-lg border border-[var(--border-medium)] bg-[var(--bg-card)] text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
              >
                ปิด
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
