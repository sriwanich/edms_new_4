import React from 'react';
import { Loader2 } from 'lucide-react';

// ============================================================================
// VERCEL × OBSIDIAN DESIGN SYSTEM — REUSABLE UI PRIMITIVES
// ============================================================================

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
}

const BUTTON_VARIANT_MAP: Record<ButtonVariant, string> = {
  primary:
    'bg-[var(--primary-color)] text-[var(--primary-foreground)] border border-transparent hover:opacity-90 active:opacity-80',
  secondary:
    'bg-[var(--bg-card)] text-[var(--text-primary)] border border-[var(--border-light)] hover:bg-[var(--bg-elevated)] hover:border-[var(--border-medium)]',
  ghost:
    'bg-transparent text-[var(--text-secondary)] border border-transparent hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]',
  danger:
    'bg-red-600 text-white border border-transparent hover:bg-red-700 active:bg-red-800 dark:bg-red-600 dark:hover:bg-red-500',
};

const BUTTON_SIZE_MAP: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-xs gap-1.5',
  md: 'h-9 px-4 text-sm gap-2',
  lg: 'h-11 px-5 text-sm gap-2',
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ variant = 'primary', size = 'md', loading = false, leftIcon, rightIcon, disabled, className = '', children, ...rest }, ref) => {
    return (
      <button
        ref={ref}
        disabled={disabled || loading}
        className={`inline-flex items-center justify-center rounded-lg font-medium whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-50 disabled:pointer-events-none cursor-pointer ${BUTTON_VARIANT_MAP[variant]} ${BUTTON_SIZE_MAP[size]} ${className}`}
        {...rest}
      >
        {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" /> : leftIcon}
        {children}
        {!loading && rightIcon}
      </button>
    );
  }
);
Button.displayName = 'Button';

interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  interactive?: boolean;
  padding?: 'none' | 'sm' | 'md' | 'lg';
}

const CARD_PADDING_MAP = {
  none: '',
  sm: 'p-4',
  md: 'p-5',
  lg: 'p-6',
};

export const Card: React.FC<CardProps> = ({ interactive = false, padding = 'md', className = '', children, ...rest }) => {
  return (
    <div
      className={`bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] ${
        interactive ? 'hover:border-[var(--border-medium)] transition-colors duration-150' : ''
      } ${CARD_PADDING_MAP[padding]} ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
};

interface KpiCardProps {
  label: string;
  value: string | number;
  sublabel?: string;
  icon?: React.ReactNode;
  trend?: string;
  onClick?: () => void;
}

export const KpiCard: React.FC<KpiCardProps> = ({ label, value, sublabel, icon, trend, onClick }) => {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`text-left w-full bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] p-5 flex flex-col gap-3 ${
        onClick ? 'hover:border-[var(--border-medium)] transition-colors duration-150 cursor-pointer' : ''
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-[var(--text-secondary)] truncate">{label}</span>
        {icon && <span className="text-[var(--text-muted)] shrink-0">{icon}</span>}
      </div>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-2xl font-semibold tracking-tight text-[var(--text-primary)] tabular-nums">
          {typeof value === 'number' ? value.toLocaleString('th-TH') : value}
        </span>
        {trend && <span className="text-xs font-medium text-[var(--text-secondary)] tabular-nums">{trend}</span>}
      </div>
      {sublabel && <span className="text-xs text-[var(--text-muted)] truncate">{sublabel}</span>}
    </Tag>
  );
};

export const SectionHeader: React.FC<{
  title: string;
  description?: string;
  action?: React.ReactNode;
}> = ({ title, description, action }) => (
  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
    <div className="min-w-0">
      <h2 className="text-lg font-semibold tracking-tight text-[var(--text-primary)]">{title}</h2>
      {description && <p className="text-sm text-[var(--text-secondary)] mt-0.5">{description}</p>}
    </div>
    {action && <div className="flex items-center gap-2 shrink-0">{action}</div>}
  </div>
);

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className = '', ...rest }, ref) => (
    <input
      ref={ref}
      className={`w-full h-9 px-3 rounded-lg text-sm bg-[var(--bg-card)] text-[var(--text-primary)] border border-[var(--border-light)] placeholder:text-[var(--text-muted)] hover:border-[var(--border-medium)] focus:border-[var(--primary-color)] focus:outline-none transition-colors duration-150 ${className}`}
      {...rest}
    />
  )
);
Input.displayName = 'Input';

export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className = '', children, ...rest }, ref) => (
    <select
      ref={ref}
      className={`h-9 px-3 rounded-lg text-sm bg-[var(--bg-card)] text-[var(--text-primary)] border border-[var(--border-light)] hover:border-[var(--border-medium)] focus:border-[var(--primary-color)] focus:outline-none transition-colors duration-150 cursor-pointer ${className}`}
      {...rest}
    >
      {children}
    </select>
  )
);
Select.displayName = 'Select';

export const EmptyState: React.FC<{
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
}> = ({ icon, title, description, action }) => (
  <div className="flex flex-col items-center justify-center text-center py-12 px-6 border border-dashed border-[var(--border-light)] rounded-[10px] bg-[var(--bg-secondary)]">
    {icon && <div className="text-[var(--text-muted)] mb-3">{icon}</div>}
    <p className="text-sm font-medium text-[var(--text-primary)]">{title}</p>
    {description && <p className="text-xs text-[var(--text-secondary)] mt-1 max-w-sm">{description}</p>}
    {action && <div className="mt-4">{action}</div>}
  </div>
);

export const Skeleton: React.FC<{ className?: string }> = ({ className = 'h-4 w-full' }) => (
  <div className={`animate-pulse rounded-md bg-[var(--bg-elevated)] ${className}`} aria-hidden="true" />
);

export const ModalShell: React.FC<{
  title: string;
  subtitle?: string;
  onClose: () => void;
  footer?: React.ReactNode;
  maxWidthClass?: string;
  children: React.ReactNode;
}> = ({ title, subtitle, onClose, footer, maxWidthClass = 'max-w-lg', children }) => (
  <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-[2px]">
    <div
      className={`w-full ${maxWidthClass} bg-[var(--bg-card)] border border-[var(--border-light)] rounded-xl overflow-hidden flex flex-col max-h-[90vh]`}
      role="dialog"
      aria-modal="true"
    >
      <div className="px-5 py-4 border-b border-[var(--border-light)] flex items-center justify-between gap-4">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-[var(--text-primary)] truncate">{title}</h3>
          {subtitle && <p className="text-xs text-[var(--text-secondary)] mt-0.5 truncate">{subtitle}</p>}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="h-8 w-8 rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
          aria-label="ปิดหน้าต่าง"
        >
          ×
        </button>
      </div>
      <div className="p-5 overflow-y-auto custom-scrollbar flex-1">{children}</div>
      {footer && (
        <div className="px-5 py-3 border-t border-[var(--border-light)] bg-[var(--bg-secondary)] flex items-center justify-end gap-2">
          {footer}
        </div>
      )}
    </div>
  </div>
);

export const DataTable: React.FC<{
  children: React.ReactNode;
  className?: string;
}> = ({ children, className = '' }) => (
  <div className={`w-full overflow-x-auto border border-[var(--border-light)] rounded-[10px] bg-[var(--bg-card)] ${className}`}>
    <table className="w-full text-sm text-left border-collapse">{children}</table>
  </div>
);

export const Th: React.FC<React.ThHTMLAttributes<HTMLTableCellElement>> = ({ className = '', ...rest }) => (
  <th
    className={`h-10 px-4 text-xs font-medium text-[var(--text-secondary)] bg-[var(--bg-secondary)] border-b border-[var(--border-light)] whitespace-nowrap ${className}`}
    {...rest}
  />
);

export const Td: React.FC<React.TdHTMLAttributes<HTMLTableCellElement>> = ({ className = '', ...rest }) => (
  <td
    className={`h-11 px-4 text-sm text-[var(--text-primary)] border-b border-[var(--border-lighter)] align-middle ${className}`}
    {...rest}
  />
);

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  count?: number;
  icon?: React.ReactNode;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  className = '',
}: {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <div
      role="tablist"
      className={`inline-flex items-center gap-1 p-1 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-light)] overflow-x-auto max-w-full ${className}`}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.value)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors duration-150 cursor-pointer ${
              active
                ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-card)]/60'
            }`}
          >
            {opt.icon}
            <span>{opt.label}</span>
            {typeof opt.count === 'number' && (
              <span
                className={`tabular-nums font-mono text-[11px] ${
                  active ? 'opacity-80' : 'text-[var(--text-muted)]'
                }`}
              >
                {opt.count.toLocaleString('th-TH')}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

