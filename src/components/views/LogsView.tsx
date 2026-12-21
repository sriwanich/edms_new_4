import React, { useState, useEffect } from 'react';
import { 
  ShieldCheck, Search, RefreshCw, Trash2, Database, Clock, 
  User, HardDrive, Key, FileText, Settings, AlertTriangle, 
  Globe, X, ChevronLeft, ChevronRight, Filter, ShieldAlert, CheckCircle2, FileEdit, Send, Sparkles, Printer, LogOut, Compass, Monitor
} from 'lucide-react';
import { SystemLog } from '../../types';
import { useConfirm } from '../../context/ConfirmContext';
import { useRealtimeSync } from '../../utils/realtimeSync';

export default function LogsView({ user }: { user?: any }) {
  const { confirm } = useConfirm();
  const [logs, setLogs] = useState<SystemLog[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedFilter, setSelectedFilter] = useState<string>('ALL');
  const [showClearConfirmModal, setShowClearConfirmModal] = useState(false);
  const [toastMessage, setToastMessage] = useState<{ type: 'success' | 'error', text: string } | null>(null);
  
  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const fetchLogs = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/logs');
      if (res.ok) {
        const data = await res.json();
        setLogs(data);
      }
    } catch (err) {
      console.error('Error fetching system logs:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchLogs();
  }, []);

  // Real-time synchronization: automatically updates logs when any user navigates or performs actions
  useRealtimeSync(['LOGS_UPDATED', 'ACTIVE_USERS_UPDATED'], () => {
    fetchLogs();
  });

  // Reset to page 1 when search or filter changes
  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, selectedFilter, pageSize]);

  const confirmClearLogs = async () => {
    setShowClearConfirmModal(false);
    try {
      setLoading(true);
      const userNameToPass = user ? `${user.firstName || ''} ${user.lastName || ''}`.trim() : 'ผู้ดูแลระบบ';
      const res = await fetch('/api/logs', { 
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: userNameToPass })
      });
      if (res.ok) {
        await fetchLogs();
        setCurrentPage(1);
        setToastMessage({ type: 'success', text: 'ล้างประวัติการใช้งานระบบเรียบร้อยแล้ว' });
        setTimeout(() => setToastMessage(null), 4000);
      } else {
        setToastMessage({ type: 'error', text: 'เกิดข้อผิดพลาดในการล้างประวัติ' });
        setTimeout(() => setToastMessage(null), 4000);
        await fetchLogs();
      }
    } catch (err) {
      console.error('Error clearing logs:', err);
      setToastMessage({ type: 'error', text: 'เกิดข้อผิดพลาดในการติดต่อเซิร์ฟเวอร์' });
      setTimeout(() => setToastMessage(null), 4000);
    } finally {
      setLoading(false);
    }
  };

  const getActionBadge = (action: string) => {
    switch (action) {
      case 'LOGIN_SUCCESS':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> เข้าสู่ระบบสำเร็จ
          </span>
        );
      case 'LOGIN_FAILED':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-700 dark:text-rose-400">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> เข้าสู่ระบบไม่สำเร็จ
          </span>
        );
      case 'CREATE_DOCUMENT':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
            <FileText className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" /> ลงทะเบียนเอกสาร
          </span>
        );
      case 'UPDATE_DOCUMENT':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
            <FileText className="w-3.5 h-3.5 shrink-0" /> แก้ไขเอกสาร
          </span>
        );
      case 'DELETE_DOCUMENT':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-700 dark:text-rose-400">
            <Trash2 className="w-3.5 h-3.5 shrink-0" /> ลบเอกสาร
          </span>
        );
      case 'TRACKING_UPDATE':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
            <Clock className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" /> อัปเดตสถานะ
          </span>
        );
      case 'UPDATE_SETTINGS':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
            <Settings className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" /> ตั้งค่าระบบ
          </span>
        );
      case 'BACKUP_DATABASE':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
            <Database className="w-3.5 h-3.5 shrink-0" /> สำรองข้อมูล
          </span>
        );
      case 'RESTORE_DATABASE':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
            <RefreshCw className="w-3.5 h-3.5 shrink-0" /> คืนค่าข้อมูล
          </span>
        );
      case 'CREATE_USER':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
            <User className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" /> เพิ่มผู้ใช้ใหม่
          </span>
        );
      case 'UPDATE_USER':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
            <User className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" /> แก้ไขข้อมูลผู้ใช้
          </span>
        );
      case 'DELETE_USER':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-700 dark:text-rose-400">
            <User className="w-3.5 h-3.5 shrink-0" /> ลบผู้ใช้งาน
          </span>
        );
      case 'UPLOAD_FILE':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
            <FileText className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" /> อัปโหลดไฟล์แนบ
          </span>
        );
      case 'VIEW_FILE':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
            <FileText className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" /> เปิดดูไฟล์แนบ
          </span>
        );
      case 'DOWNLOAD_FILE':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
            <FileText className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" /> ดาวน์โหลดไฟล์
          </span>
        );
      case 'CREATE_DEPARTMENT':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
            <Database className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" /> เพิ่มแผนก/กลุ่มงาน
          </span>
        );
      case 'UPDATE_DEPARTMENT':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
            <Database className="w-3.5 h-3.5 shrink-0" /> แก้ไขแผนก/กลุ่มงาน
          </span>
        );
      case 'DELETE_DEPARTMENT':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-700 dark:text-rose-400">
            <Database className="w-3.5 h-3.5 shrink-0" /> ลบแผนก/กลุ่มงาน
          </span>
        );
      case 'CREATE_POSITION':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
            <Settings className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" /> เพิ่มตำแหน่งงาน
          </span>
        );
      case 'UPDATE_POSITION':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
            <Settings className="w-3.5 h-3.5 shrink-0" /> แก้ไขตำแหน่งงาน
          </span>
        );
      case 'DELETE_POSITION':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-700 dark:text-rose-400">
            <Settings className="w-3.5 h-3.5 shrink-0" /> ลบตำแหน่งงาน
          </span>
        );
      case 'CREATE_URGENT_INCIDENT':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-700 dark:text-rose-400">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> สร้างรายงานเหตุด่วน
          </span>
        );
      case 'UPDATE_URGENT_INCIDENT':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> แก้ไขรายงานเหตุด่วน
          </span>
        );
      case 'DELETE_URGENT_INCIDENT':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-700 dark:text-rose-400">
            <Trash2 className="w-3.5 h-3.5 shrink-0" /> ลบรายงานเหตุด่วน
          </span>
        );
      case 'SCAN_URGENT_INCIDENT':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
            <Sparkles className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" /> AI สแกนเหตุด่วน
          </span>
        );
      case 'PRINT_URGENT_INCIDENT':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
            <Printer className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" /> พิมพ์/ส่งออกเหตุด่วน
          </span>
        );
      case 'CLEAR_LOGS':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
            <Trash2 className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" /> ล้างบันทึกระบบ
          </span>
        );
      case 'CREATE_DRAFT':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
            <FileEdit className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" /> บันทึกร่างเอกสาร
          </span>
        );
      case 'UPDATE_DRAFT':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
            <FileEdit className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" /> แก้ไขร่างเอกสาร
          </span>
        );
      case 'DELETE_DRAFT':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-700 dark:text-rose-400">
            <Trash2 className="w-3.5 h-3.5 shrink-0" /> ลบร่างเอกสาร
          </span>
        );
      case 'SEND_DRAFT_TO_SIGN':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
            <Send className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" /> เสนอร่างลงนาม
          </span>
        );
      case 'PAGE_VIEW':
      case 'NAVIGATE_VIEW':
      case 'VIEW_ACTIVITY':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
            <Globe className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" /> เข้าใช้งานหน้า/เมนู
          </span>
        );
      case 'LOGOUT':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted)]">
            <LogOut className="w-3.5 h-3.5 shrink-0" /> ออกจากระบบ
          </span>
        );
      case 'AI_SCAN_DRAFT':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
            <Sparkles className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" /> สแกน AI ร่างเอกสาร
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
            <Database className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" /> {action}
          </span>
        );
    }
  };

  const formatThaiDateTime = (dateStr: string) => {
    try {
      const date = new Date(dateStr);
      if (isNaN(date.getTime())) return dateStr;
      
      const months = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
      const day = date.getDate();
      const month = months[date.getMonth()];
      const year = date.getFullYear() + 543;
      const hours = String(date.getHours()).padStart(2, '0');
      const minutes = String(date.getMinutes()).padStart(2, '0');
      const seconds = String(date.getSeconds()).padStart(2, '0');
      
      return `${day} ${month} ${year} - ${hours}:${minutes}:${seconds} น.`;
    } catch (e) {
      return dateStr;
    }
  };

  const getFirstName = (fullName?: string) => {
    if (!fullName) return 'System';
    const trimmed = fullName.trim();
    if (!trimmed) return 'System';
    return trimmed.split(/\s+/)[0];
  };

  const filteredLogs = logs.filter(log => {
    const term = searchTerm.trim().toLowerCase();
    const matchesSearch = !term || 
      (log.details || '').toLowerCase().includes(term) ||
      (log.username || '').toLowerCase().includes(term) ||
      (log.action || '').toLowerCase().includes(term) ||
      (log.ipAddress || '').includes(term);

    if (!matchesSearch) return false;

    if (selectedFilter === 'LOGIN') {
      return log.action === 'LOGIN_SUCCESS' || log.action === 'LOGIN_FAILED' || log.action === 'LOGOUT';
    } else if (selectedFilter === 'PAGE_VIEW') {
      return log.action === 'PAGE_VIEW' || log.action === 'NAVIGATE_VIEW' || log.action === 'VIEW_ACTIVITY';
    } else if (selectedFilter === 'DOCS') {
      return log.action.includes('DOCUMENT') || log.action.includes('TRACKING') || log.action.includes('DRAFT');
    } else if (selectedFilter === 'DRAFT') {
      return log.action.includes('DRAFT');
    } else if (selectedFilter === 'SETTINGS') {
      return log.action.includes('SETTINGS') || log.action.includes('USER') || log.action.includes('DATABASE');
    }

    return true;
  });

  // Calculate pagination
  const totalItems = filteredLogs.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const startIndex = (currentPage - 1) * pageSize;
  const paginatedLogs = filteredLogs.slice(startIndex, startIndex + pageSize);

  return (
    <div className="space-y-5 max-w-full overflow-hidden font-sans pb-10">
      {/* Header Banner */}
      <div className="p-5 sm:p-6 bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-light)] text-[var(--text-primary)] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl lg:text-2xl font-semibold text-[var(--text-primary)] tracking-tight">
                บันทึกประวัติการใช้งาน <span className="text-[var(--text-muted)] font-normal text-base">System Logs</span>
              </h1>
              <p className="text-xs sm:text-sm text-[var(--text-secondary)] mt-1 leading-relaxed">
                ติดตามตรวจสอบประวัติการเข้าใช้งานและกิจกรรมในระบบสารบรรณอย่างละเอียดและปลอดภัย
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 self-end sm:self-center shrink-0">
            <button
              type="button"
              onClick={fetchLogs}
              disabled={loading}
              className="h-9 inline-flex items-center gap-2 px-3.5 bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] text-[var(--text-primary)] text-xs font-medium rounded-lg border border-[var(--border-light)] transition-colors disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>รีเฟรชข้อมูล</span>
            </button>
            {(!user || user?.role === 'admin' || user?.role === 'ผู้ดูแลระบบ') && (
              <button
                type="button"
                onClick={() => setShowClearConfirmModal(true)}
                className="h-9 inline-flex items-center gap-2 px-3.5 bg-rose-600 hover:bg-rose-500 text-white text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>ล้างประวัติ</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Toast Notification */}
      {toastMessage && (
        <div className={`px-4 py-3 rounded-[10px] border flex items-center justify-between transition-colors ${
          toastMessage.type === 'success'
            ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-600 dark:text-emerald-400'
            : 'bg-rose-500/10 border-rose-500/20 text-rose-600 dark:text-rose-400'
        }`}>
          <div className="flex items-center gap-2.5">
            {toastMessage.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span className="text-xs sm:text-sm font-medium">{toastMessage.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setToastMessage(null)}
            className="p-1 hover:bg-black/5 dark:hover:bg-white/10 rounded-md transition-colors cursor-pointer"
            aria-label="ปิดการแจ้งเตือน"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Quick Stats Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 sm:gap-4">
        <div className="p-4 bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] flex items-center justify-between gap-3 hover:border-[var(--border-medium)] transition-colors">
          <div className="min-w-0">
            <p className="text-xs font-medium text-[var(--text-secondary)] truncate">บันทึกทั้งหมด</p>
            <p className="text-2xl font-semibold text-[var(--text-primary)] mt-1 font-mono tabular-nums tracking-tight">{logs.length}</p>
          </div>
          <Database className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
        </div>

        <div className="p-4 bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] flex items-center justify-between gap-3 hover:border-[var(--border-medium)] transition-colors">
          <div className="min-w-0">
            <p className="text-xs font-medium text-[var(--text-secondary)] truncate">เข้าใช้งานหน้า</p>
            <p className="text-2xl font-semibold text-[var(--text-primary)] mt-1 font-mono tabular-nums tracking-tight">
              {logs.filter(l => l.action === 'PAGE_VIEW' || l.action === 'NAVIGATE_VIEW' || l.action === 'VIEW_ACTIVITY').length}
            </p>
          </div>
          <Globe className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
        </div>

        <div className="p-4 bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] flex items-center justify-between gap-3 hover:border-[var(--border-medium)] transition-colors">
          <div className="min-w-0">
            <p className="text-xs font-medium text-[var(--text-secondary)] truncate">เข้า/ออกระบบ</p>
            <p className="text-2xl font-semibold text-[var(--text-primary)] mt-1 font-mono tabular-nums tracking-tight">
              {logs.filter(l => l.action.startsWith('LOGIN') || l.action === 'LOGOUT').length}
            </p>
          </div>
          <Key className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
        </div>

        <div className="p-4 bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] flex items-center justify-between gap-3 hover:border-[var(--border-medium)] transition-colors">
          <div className="min-w-0">
            <p className="text-xs font-medium text-[var(--text-secondary)] truncate">งานเอกสาร</p>
            <p className="text-2xl font-semibold text-[var(--text-primary)] mt-1 font-mono tabular-nums tracking-tight">
              {logs.filter(l => l.action.includes('DOCUMENT') || l.action.includes('TRACKING')).length}
            </p>
          </div>
          <FileText className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
        </div>

        <div className="p-4 bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] flex items-center justify-between gap-3 hover:border-[var(--border-medium)] transition-colors">
          <div className="min-w-0">
            <p className="text-xs font-medium text-[var(--text-secondary)] truncate">ร่างเอกสาร</p>
            <p className="text-2xl font-semibold text-[var(--text-primary)] mt-1 font-mono tabular-nums tracking-tight">
              {logs.filter(l => l.action.includes('DRAFT')).length}
            </p>
          </div>
          <FileEdit className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
        </div>

        <div className="p-4 bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] flex items-center justify-between gap-3 hover:border-[var(--border-medium)] transition-colors">
          <div className="min-w-0">
            <p className="text-xs font-medium text-[var(--text-secondary)] truncate">ตั้งค่าระบบ</p>
            <p className="text-2xl font-semibold text-[var(--text-primary)] mt-1 font-mono tabular-nums tracking-tight">
              {logs.filter(l => l.action.includes('SETTINGS') || l.action.includes('USER') || l.action.includes('DATABASE')).length}
            </p>
          </div>
          <Settings className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
        </div>
      </div>

      {/* Controls Bar: Search & Filter Tabs */}
      <div className="p-4 bg-[var(--bg-card)] rounded-[10px] border border-[var(--border-light)] space-y-3">
        <div className="flex flex-col lg:flex-row gap-3 lg:items-center justify-between">
          {/* Search Bar */}
          <div className="relative w-full lg:w-96">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="text"
              placeholder="ค้นหาข้อความ, ผู้ใช้, กิจกรรม, หน้าจอ หรือ IP..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full h-9 pl-9 pr-8 bg-[var(--bg-elevated)] border border-[var(--border-light)] rounded-lg text-xs sm:text-sm focus:outline-none focus:border-[var(--border-strong)] text-[var(--text-primary)] transition-colors placeholder:text-[var(--text-muted)]"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                aria-label="ล้างคำค้นหา"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Filter Grid Menu */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:flex lg:flex-wrap gap-1.5 w-full lg:w-auto shrink-0">
            {[
              { id: 'ALL', label: `ทั้งหมด (${logs.length})`, icon: Database },
              { id: 'PAGE_VIEW', label: 'เข้าใช้งานหน้า', icon: Globe },
              { id: 'LOGIN', label: 'เข้า/ออกระบบ', icon: Key },
              { id: 'DOCS', label: 'งานเอกสาร', icon: FileText },
              { id: 'DRAFT', label: 'ร่างเอกสาร', icon: FileEdit },
              { id: 'SETTINGS', label: 'ตั้งค่า/ผู้ใช้', icon: Settings }
            ].map(f => {
              const Icon = f.icon;
              const isActive = selectedFilter === f.id;
              return (
                <button
                  type="button"
                  key={f.id}
                  onClick={() => setSelectedFilter(f.id)}
                  className={`h-9 inline-flex items-center justify-center gap-1.5 px-3 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    isActive
                      ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)] border-[var(--primary-color)]'
                      : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] border-[var(--border-light)]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{f.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Status count summary */}
        <div className="flex items-center justify-between text-xs text-[var(--text-secondary)] pt-2 border-t border-[var(--border-light)]">
          <span className="font-mono tabular-nums">
            แสดงรายการที่ {totalItems > 0 ? startIndex + 1 : 0} - {Math.min(startIndex + pageSize, totalItems)} จากทั้งหมด {totalItems} รายการ
          </span>

          <div className="flex items-center gap-2">
            <span className="hidden sm:inline">ต่อหน้า:</span>
            <select
              value={pageSize}
              onChange={(e) => setPageSize(Number(e.target.value))}
              className="bg-[var(--bg-elevated)] border border-[var(--border-light)] rounded-md px-2 py-1 text-xs font-mono tabular-nums text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)] cursor-pointer"
            >
              <option value={15}>15</option>
              <option value={25}>25</option>
              <option value={50}>50</option>
              <option value={100}>100</option>
            </select>
          </div>
        </div>
      </div>

      {/* MOBILE VIEW (Card Stack Layout for screens < md) */}
      <div className="block md:hidden space-y-3">
        {loading ? (
          <div className="py-12 text-center bg-[var(--bg-card)] rounded-[10px] border border-[var(--border-light)]">
            <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-[var(--text-secondary)]" />
            <p className="text-xs text-[var(--text-secondary)]">กำลังโหลดประวัติระบบ...</p>
          </div>
        ) : paginatedLogs.length === 0 ? (
          <div className="py-12 text-center bg-[var(--bg-card)] rounded-[10px] border border-[var(--border-light)]">
            <Database className="w-10 h-10 mx-auto mb-2 opacity-30 text-[var(--text-muted)]" />
            <p className="text-xs text-[var(--text-secondary)]">
              {searchTerm ? 'ไม่พบประวัติการใช้งานที่ค้นหา' : 'ยังไม่มีประวัติการใช้งานในระบบ'}
            </p>
          </div>
        ) : (
          paginatedLogs.map((log, index) => (
            <div
              key={log.id || index}
              className="p-4 bg-[var(--bg-card)] rounded-[10px] border border-[var(--border-light)] space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2 border-b border-[var(--border-light)] pb-2">
                <div className="shrink-0">
                  {getActionBadge(log.action)}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-[var(--text-muted)] flex items-center gap-1 shrink-0">
                  <Clock className="w-3 h-3 text-[var(--text-muted)]" />
                  <span>{formatThaiDateTime(log.createdAt)}</span>
                </div>
              </div>

              <div className="text-xs sm:text-sm text-[var(--text-primary)] leading-relaxed break-words">
                {log.details}
              </div>

              <div className="flex items-center justify-between text-[11px] pt-1 text-[var(--text-secondary)]">
                <div className="flex items-center gap-1.5 font-medium">
                  <User className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                  <span>{getFirstName(log.username)}</span>
                </div>
                <div className="flex items-center gap-1 font-mono tabular-nums text-[var(--text-muted)] bg-[var(--bg-elevated)] px-2 py-0.5 rounded-md border border-[var(--border-light)]">
                  <Globe className="w-3 h-3 text-[var(--text-muted)]" />
                  <span>{log.ipAddress || '127.0.0.1'}</span>
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      {/* DESKTOP VIEW (Data Grid Table for screens >= md) */}
      <div className="hidden md:block bg-[var(--bg-card)] rounded-[10px] border border-[var(--border-light)] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[var(--bg-elevated)] border-b border-[var(--border-light)] text-xs font-medium text-[var(--text-secondary)]">
                <th className="py-3 px-4 w-12 text-center font-mono">#</th>
                <th className="py-3 px-4 w-48">วัน-เวลา</th>
                <th className="py-3 px-4 w-44">ประเภทกิจกรรม</th>
                <th className="py-3 px-4 min-w-[280px]">รายละเอียดกิจกรรม</th>
                <th className="py-3 px-4 w-40">ผู้ดำเนินการ</th>
                <th className="py-3 px-4 w-36 text-right">IP Address</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-light)] text-xs sm:text-sm">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-[var(--text-secondary)]">
                    <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-[var(--text-secondary)]" />
                    กำลังโหลดข้อมูลบันทึกระบบ...
                  </td>
                </tr>
              ) : paginatedLogs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-[var(--text-secondary)]">
                    <Database className="w-10 h-10 mx-auto mb-2 opacity-30 text-[var(--text-muted)]" />
                    {searchTerm ? 'ไม่พบข้อมูลบันทึกตามเงื่อนไขที่ค้นหา' : 'ยังไม่มีประวัติการใช้งานในระบบ'}
                  </td>
                </tr>
              ) : (
                paginatedLogs.map((log, index) => (
                  <tr key={log.id || index} className="hover:bg-[var(--bg-elevated)]/60 transition-colors">
                    <td className="py-3 px-4 text-xs font-mono tabular-nums text-[var(--text-muted)] text-center">
                      {startIndex + index + 1}
                    </td>
                    <td className="py-3 px-4 text-xs font-mono tabular-nums text-[var(--text-secondary)] whitespace-nowrap">
                      {formatThaiDateTime(log.createdAt)}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      {getActionBadge(log.action)}
                    </td>
                    <td className="py-3 px-4 text-[var(--text-primary)] break-words max-w-xl leading-relaxed">
                      {log.details}
                    </td>
                    <td className="py-3 px-4 text-xs font-medium text-[var(--text-primary)] whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <div className="w-6 h-6 rounded-md bg-[var(--bg-elevated)] text-[var(--text-primary)] flex items-center justify-center font-mono text-[11px] shrink-0 border border-[var(--border-light)]">
                          {getFirstName(log.username).slice(0, 1).toUpperCase()}
                        </div>
                        <span className="truncate">{getFirstName(log.username)}</span>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs text-right whitespace-nowrap">
                      <div className="flex items-center justify-end gap-2">
                        <span className="font-mono tabular-nums text-[11px] text-[var(--text-muted)] bg-[var(--bg-elevated)] px-2 py-0.5 rounded-md border border-[var(--border-light)] inline-flex items-center gap-1">
                          <Globe className="w-3 h-3 text-[var(--text-muted)]" />
                          {log.ipAddress || '127.0.0.1'}
                        </span>
                        {(user?.role === 'admin' || user?.role === 'ผู้ดูแลระบบ') && (
                          <button
                            type="button"
                            onClick={async () => {
                              const confirmed = await confirm({
                                title: 'ยืนยันการลบรายการประวัติ',
                                message: `คุณต้องการลบรายการประวัติ "${log.action}" (${log.details || ''}) ใช่หรือไม่?`,
                                type: 'delete',
                                confirmText: 'ยืนยันการลบ',
                                cancelText: 'ยกเลิก'
                              });
                              if (!confirmed) return;
                              try {
                                const res = await fetch(`/api/logs/${log.id}`, { method: 'DELETE' });
                                if (res.ok) {
                                  fetchLogs();
                                  setToastMessage({ type: 'success', text: 'ลบรายการเรียบร้อยแล้ว' });
                                  setTimeout(() => setToastMessage(null), 4000);
                                } else {
                                  setToastMessage({ type: 'error', text: 'เกิดข้อผิดพลาดในการลบรายการ' });
                                }
                              } catch (err) {
                                setToastMessage({ type: 'error', text: 'เกิดข้อผิดพลาดในการเชื่อมต่อ' });
                              }
                            }}
                            className="p-1.5 text-[var(--text-muted)] hover:text-rose-500 hover:bg-rose-500/10 rounded-md transition-colors cursor-pointer"
                            title="ลบรายการนี้"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pagination Bar */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between pt-2">
          <div className="text-xs font-mono tabular-nums text-[var(--text-secondary)]">
            หน้า {currentPage} / {totalPages}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
              disabled={currentPage === 1}
              className="w-8 h-8 inline-flex items-center justify-center bg-[var(--bg-elevated)] border border-[var(--border-light)] rounded-lg text-[var(--text-primary)] disabled:opacity-40 hover:border-[var(--border-strong)] transition-colors cursor-pointer"
              title="หน้าก่อนหน้า"
              aria-label="หน้าก่อนหน้า"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <div className="hidden sm:flex items-center gap-1">
              {Array.from({ length: totalPages }, (_, i) => i + 1)
                .filter(p => p === 1 || p === totalPages || Math.abs(p - currentPage) <= 1)
                .map((page, idx, arr) => {
                  const prevPage = arr[idx - 1];
                  const showEllipsis = prevPage && page - prevPage > 1;
                  return (
                    <React.Fragment key={page}>
                      {showEllipsis && <span className="px-1 text-xs text-[var(--text-muted)]">...</span>}
                      <button
                        type="button"
                        onClick={() => setCurrentPage(page)}
                        className={`min-w-8 h-8 px-2.5 text-xs font-mono tabular-nums font-medium rounded-lg border transition-colors cursor-pointer ${
                          currentPage === page
                            ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)] border-[var(--primary-color)]'
                            : 'bg-[var(--bg-elevated)] border-[var(--border-light)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {page}
                      </button>
                    </React.Fragment>
                  );
                })}
            </div>

            <button
              type="button"
              onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages}
              className="w-8 h-8 inline-flex items-center justify-center bg-[var(--bg-elevated)] border border-[var(--border-light)] rounded-lg text-[var(--text-primary)] disabled:opacity-40 hover:border-[var(--border-strong)] transition-colors cursor-pointer"
              title="หน้าถัดไป"
              aria-label="หน้าถัดไป"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Confirmation Modal for Clearing Logs */}
      {showClearConfirmModal && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fade-in">
          <div className="bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] p-6 max-w-md w-full space-y-5">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-rose-500/10 border border-rose-500/20 text-rose-500 rounded-lg flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-[var(--text-primary)]">ยืนยันการล้างประวัติระบบ</h3>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">การกระทำนี้ไม่สามารถย้อนกลับได้</p>
              </div>
            </div>

            <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed bg-[var(--bg-elevated)] p-3.5 rounded-lg border border-[var(--border-light)]">
              คุณต้องการล้างประวัติการบันทึกระบบทั้งหมด (
              <strong className="text-[var(--text-primary)] font-mono tabular-nums">{logs.length}</strong>{' '}
              รายการ) ใช่หรือไม่? ประวัติในระบบจะถูกลบออกอย่างถาวร
            </p>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setShowClearConfirmModal(false)}
                className="h-9 px-4 bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] border border-[var(--border-light)] text-xs sm:text-sm font-medium rounded-lg transition-colors cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                onClick={confirmClearLogs}
                disabled={loading}
                className="h-9 inline-flex items-center gap-2 px-4 bg-rose-600 hover:bg-rose-500 text-white text-xs sm:text-sm font-medium rounded-lg transition-colors disabled:opacity-50 cursor-pointer"
              >
                {loading ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Trash2 className="w-4 h-4" />
                )}
                <span>ยืนยันล้างประวัติ</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

