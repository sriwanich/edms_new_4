import React, { createContext, useContext, useState, useCallback, useRef } from 'react';
import { AlertTriangle, Trash2, Info, CheckCircle2, X } from 'lucide-react';

export interface ConfirmOptions {
  title?: string;
  message?: string;
  description?: string;
  itemDetail?: string;
  confirmText?: string;
  cancelText?: string;
  type?: 'danger' | 'delete' | 'warning' | 'info' | 'success' | 'edit' | 'save' | 'send' | (string & {});
  variant?: 'danger' | 'warning' | 'info' | 'primary';
  requireInput?: string;
  showCancel?: boolean;
}

interface ConfirmContextValue {
  confirm: (options: ConfirmOptions | string) => Promise<boolean>;
  alert: (options: ConfirmOptions | string) => Promise<void>;
}

const ConfirmContext = createContext<ConfirmContextValue>({
  confirm: async () => false,
  alert: async () => {},
});

export function useConfirm(): ConfirmContextValue {
  return useContext(ConfirmContext);
}

interface DialogState {
  options: ConfirmOptions;
  isAlert: boolean;
}

export const ConfirmProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const resolverRef = useRef<((value: boolean) => void) | null>(null);

  const confirm = useCallback((input: ConfirmOptions | string): Promise<boolean> => {
    const options: ConfirmOptions = typeof input === 'string' ? { message: input } : input;
    return new Promise<boolean>((resolve) => {
      resolverRef.current = resolve;
      setDialog({ options, isAlert: false });
    });
  }, []);

  const alert = useCallback((input: ConfirmOptions | string): Promise<void> => {
    const options: ConfirmOptions = typeof input === 'string' ? { message: input } : input;
    return new Promise<void>((resolve) => {
      resolverRef.current = () => resolve();
      setDialog({ options, isAlert: true });
    });
  }, []);

  const handleClose = useCallback((result: boolean) => {
    const resolver = resolverRef.current;
    resolverRef.current = null;
    setDialog(null);
    if (resolver) resolver(result);
  }, []);

  const renderIcon = () => {
    const t = dialog?.options.type || dialog?.options.variant || 'warning';
    if (t === 'delete' || t === 'danger') {
      return <Trash2 className="w-5 h-5 text-red-600 dark:text-red-400" />;
    }
    if (t === 'success') {
      return <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />;
    }
    if (t === 'info' || t === 'primary') {
      return <Info className="w-5 h-5 text-blue-600 dark:text-blue-400" />;
    }
    return <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400" />;
  };

  const t = dialog?.options.type || dialog?.options.variant || 'warning';
  const isDanger = t === 'delete' || t === 'danger';

  return (
    <ConfirmContext.Provider value={{ confirm, alert }}>
      {children}
      {dialog && (
        <div
          className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
          onClick={() => handleClose(false)}
        >
          <div
            className="w-full max-w-md rounded-xl border border-[var(--border-light)] bg-[var(--bg-card)] shadow-2xl p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="shrink-0 mt-0.5">{renderIcon()}</div>
              <div className="flex-1 min-w-0">
                <h3 className="text-base font-semibold text-[var(--text-primary)]">
                  {dialog.options.title || (dialog.isAlert ? 'แจ้งเตือน' : 'ยืนยันการดำเนินการ')}
                </h3>
                <p className="mt-1.5 text-sm text-[var(--text-secondary)] whitespace-pre-line break-words">
                  {dialog.options.message || dialog.options.description}
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleClose(false)}
                className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-secondary)]"
                aria-label="ปิด"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="mt-5 flex items-center justify-end gap-2">
              {!dialog.isAlert && dialog.options.showCancel !== false && (
                <button
                  type="button"
                  onClick={() => handleClose(false)}
                  className="px-4 py-2 rounded-lg border border-[var(--border-light)] bg-[var(--bg-secondary)] text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors"
                >
                  {dialog.options.cancelText || 'ยกเลิก'}
                </button>
              )}
              <button
                type="button"
                onClick={() => handleClose(true)}
                className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                  isDanger
                    ? 'bg-red-600 hover:bg-red-700 text-white'
                    : 'bg-[var(--primary-color)] hover:opacity-90 text-[var(--primary-foreground)]'
                }`}
              >
                {dialog.options.confirmText || 'ตกลง'}
              </button>
            </div>
          </div>
        </div>
      )}
    </ConfirmContext.Provider>
  );
};
