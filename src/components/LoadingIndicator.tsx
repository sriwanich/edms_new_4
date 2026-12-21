import React, { useState, useEffect } from 'react';
import { RefreshCw, ShieldCheck, Sparkles, Building2, Cpu, Server } from 'lucide-react';

interface LoadingIndicatorProps {
  message?: string;
  subMessage?: string;
  fullScreen?: boolean;
  showOrgLogo?: boolean;
}

export const LoadingIndicator: React.FC<LoadingIndicatorProps> = ({
  message = 'กำลังโหลดข้อมูลระบบ...',
  subMessage,
  fullScreen = true,
  showOrgLogo = true,
}) => {
  const [logoUrl, setLogoUrl] = useState<string>(() => {
    try {
      const savedLogo = localStorage.getItem('moi_logo') || localStorage.getItem('moi_schoolLogo');
      if (savedLogo) return savedLogo;
      const settingsStr = localStorage.getItem('moi_settings');
      if (settingsStr) {
        const parsed = JSON.parse(settingsStr);
        if (parsed?.logoUrl) return parsed.logoUrl;
      }
    } catch (_) {}
    return '/saraban/ddpm-logo.svg';
  });

  const [orgName, setOrgName] = useState<string>(() => {
    try {
      const settingsStr = localStorage.getItem('moi_settings');
      if (settingsStr) {
        const parsed = JSON.parse(settingsStr);
        if (parsed?.orgName) return parsed.orgName;
      }
    } catch (_) {}
    return 'สำนักงานป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง';
  });

  const [loadingStep, setLoadingStep] = useState(0);
  const [showSlowNotice, setShowSlowNotice] = useState(false);

  const loadingSteps = [
    'กำลังเชื่อมต่อฐานข้อมูลและความปลอดภัย...',
    'กำลังตรวจสอบสิทธิ์และการเข้ารหัส...',
    'กำลังเตรียมความพร้อมโมดูลระบบสารบรรณ...',
    'กำลังประมวลผลอินเทอร์เฟซผู้ใช้งาน...',
  ];

  useEffect(() => {
    // Dynamic loading messages
    const stepInterval = setInterval(() => {
      setLoadingStep((prev) => (prev + 1) % loadingSteps.length);
    }, 1800);

    // If loading takes > 4.5 seconds, display reload helper button
    const slowTimeout = setTimeout(() => {
      setShowSlowNotice(true);
    }, 4500);

    // Try fetching fresh logo/settings if not yet available
    if (!logoUrl) {
      fetch('/api/settings')
        .then((res) => res.json())
        .then((data) => {
          if (data?.logoUrl) {
            setLogoUrl(data.logoUrl);
            localStorage.setItem('moi_logo', data.logoUrl);
          }
          if (data?.orgName) {
            setOrgName(data.orgName);
          }
        })
        .catch(() => {});
    }

    return () => {
      clearInterval(stepInterval);
      clearTimeout(slowTimeout);
    };
  }, [logoUrl]);

  const handleForceReload = () => {
    window.location.reload();
  };

  const containerClasses = fullScreen
    ? 'fixed inset-0 z-50 flex flex-col items-center justify-center p-6 bg-[var(--bg-base)] text-[var(--text-primary)] overflow-hidden select-none'
    : 'w-full py-12 flex flex-col items-center justify-center p-6 bg-transparent text-[var(--text-primary)] select-none';

  return (
    <div className={containerClasses} id="edms-app-loading-indicator">
      {fullScreen && (
        <div className="absolute inset-0 pointer-events-none cyber-grid-bg opacity-50" />
      )}

      <div className="relative z-10 flex flex-col items-center max-w-sm w-full text-center">
        <div className="w-16 h-16 rounded-xl bg-[var(--bg-card)] border border-[var(--border-light)] p-2.5 flex items-center justify-center mb-5 shadow-card">
          {showOrgLogo && logoUrl ? (
            <img
              src={logoUrl}
              alt="Organization Logo"
              referrerPolicy="no-referrer"
              className="w-full h-full object-contain"
              onError={(e) => {
                if ((e.target as HTMLImageElement).src.indexOf('ddpm-logo.svg') === -1) {
                  (e.target as HTMLImageElement).src = '/saraban/ddpm-logo.svg';
                }
              }}
            />
          ) : (
            <img
              src="/saraban/ddpm-logo.svg"
              alt="Organization Logo"
              className="w-full h-full object-contain"
            />
          )}
        </div>

        <div className="mb-4 space-y-1">
          <div className="text-[11px] font-mono font-medium tracking-wider uppercase text-[var(--text-muted)]">
            EDMS Smart Saraban
          </div>
          <h3 className="text-sm font-semibold text-[var(--text-primary)] line-clamp-1 tracking-tight">
            {orgName}
          </h3>
        </div>

        <div className="w-48 h-1 bg-[var(--bg-elevated)] border border-[var(--border-light)] rounded-full overflow-hidden mb-3.5 relative">
          <div
            className="absolute inset-y-0 w-1/2 bg-[var(--primary-color)] rounded-full"
            style={{
              animation: 'indeterminate 1.5s ease-in-out infinite'
            }}
          />
        </div>

        <p className="text-sm font-medium text-[var(--text-primary)] mb-1">
          {message}
        </p>

        <p className="text-xs text-[var(--text-secondary)] min-h-[18px]">
          {subMessage || loadingSteps[loadingStep]}
        </p>

        {showSlowNotice && fullScreen && (
          <div className="mt-5 pt-4 border-t border-[var(--border-light)] w-full animate-fade-in flex flex-col items-center">
            <p className="text-[11px] text-[var(--text-muted)] mb-2.5">
              ใช้เวลานานกว่าปกติ? ท่านสามารถสั่งรีเฟรชระบบใหม่ได้ทันที
            </p>
            <button
              type="button"
              id="btn-force-reload-loading"
              onClick={handleForceReload}
              className="inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-[var(--primary-color)] text-[var(--primary-foreground)] hover:opacity-90 transition-opacity cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              รีเฟรชหน้าต่างระบบใหม่
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export default LoadingIndicator;
