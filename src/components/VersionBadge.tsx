import React, { useState, useEffect } from 'react';
import { Sparkles, Tag, GitBranch, History } from 'lucide-react';
import { ChangelogItem } from '../types';

interface VersionBadgeProps {
  onClick?: () => void;
  variant?: 'header' | 'sidebar' | 'footer' | 'pill' | 'button';
  className?: string;
  showIcon?: boolean;
}

export default function VersionBadge({
  onClick,
  variant = 'header',
  className = '',
  showIcon = true
}: VersionBadgeProps) {
  const [version, setVersion] = useState<string>(() => {
    try {
      const bootVer = (window as any).__SARABAN_SSO_BOOTSTRAP__?.version;
      if (typeof bootVer === 'string' && bootVer.trim()) {
        return `v${bootVer.trim().replace(/^v/i, '')}`;
      }
      const cached = localStorage.getItem('dpmpry_app_version');
      if (cached && cached.trim()) {
        return `v${cached.trim().replace(/^v/i, '')}`;
      }
    } catch {}
    return '—';
  });
  const [releaseTitle, setReleaseTitle] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(false);

  useEffect(() => {
    let isMounted = true;
    const fetchLatestVersion = async () => {
      try {
        const res = await fetch('/api/changelogs/latest', { cache: 'no-store' });
        if (res.ok) {
          const data: ChangelogItem = await res.json();
          if (isMounted && data && data.version) {
            const clean = String(data.version).trim().replace(/^v/i, '');
            setVersion(`v${clean}`);
            try { localStorage.setItem('dpmpry_app_version', clean); } catch {}
            setReleaseTitle(data.title || '');
          }
        }
      } catch (e) {
        // Keep cached version
      }
    };

    fetchLatestVersion();
    // Re-fetch occasionally or on focus
    const handleFocus = () => fetchLatestVersion();
    window.addEventListener('focus', handleFocus);
    return () => {
      isMounted = false;
      window.removeEventListener('focus', handleFocus);
    };
  }, []);

  if (variant === 'header') {
    return (
      <button
        type="button"
        onClick={onClick}
        title={`ระบบเวอร์ชัน ${version}: ${releaseTitle || 'คลิกเพื่อดูรายละเอียดประวัติการอัปเดต (Changelog)'}`}
        className={`group flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)] border border-[var(--border-light)] hover:border-[var(--border-medium)] text-[var(--text-primary)] transition-colors cursor-pointer select-none ${className}`}
      >
        <History className="w-3.5 h-3.5 text-[var(--text-muted)] group-hover:text-[var(--text-primary)]" />
        <span className="font-mono tabular-nums text-xs font-medium text-[var(--text-primary)]">
          {version}
        </span>
      </button>
    );
  }

  if (variant === 'sidebar') {
    return (
      <button
        type="button"
        onClick={onClick}
        title="คลิกเพื่อดูบันทึกประวัติเวอร์ชันและฟังก์ชันใหม่ทั้งหมด"
        className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)] border border-[var(--border-light)] hover:border-[var(--border-medium)] text-xs transition-colors cursor-pointer group select-none ${className}`}
      >
        <div className="flex items-center gap-2">
          <History className="w-3.5 h-3.5 text-[var(--text-muted)] group-hover:text-[var(--text-primary)]" />
          <span className="font-medium text-[var(--text-secondary)] group-hover:text-[var(--text-primary)]">
            ประวัติระบบ
          </span>
        </div>
        <span className="font-mono tabular-nums text-[11px] font-medium px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-light)]">
          {version}
        </span>
      </button>
    );
  }

  if (variant === 'footer') {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`inline-flex items-center gap-1 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer font-mono tabular-nums font-medium ${className}`}
        title="คลิกเพื่อดูบันทึกประวัติการเปลี่ยนแปลง (Changelog)"
      >
        <GitBranch className="w-3 h-3" />
        <span>{version}</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-mono tabular-nums font-medium bg-[var(--bg-elevated)] hover:border-[var(--border-medium)] border border-[var(--border-light)] text-[var(--text-primary)] transition-colors cursor-pointer ${className}`}
    >
      <Tag className="w-3 h-3 text-[var(--text-muted)]" />
      <span>{version}</span>
    </button>
  );
}
