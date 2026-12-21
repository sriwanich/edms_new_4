import React, { useState, useMemo } from 'react';
import {
  Bell,
  CheckCircle2,
  AlertCircle,
  Clock,
  Search,
  Filter,
  Trash2,
  CheckCheck,
  Volume2,
  VolumeX,
  ExternalLink,
  ShieldAlert,
  Flame,
  FileText,
  FileEdit,
  RotateCcw,
  Sparkles,
  Building2,
  User,
  ArrowRight,
  Eye,
  Check,
  Send,
  HelpCircle,
  SlidersHorizontal,
  Bookmark,
  BellRing
} from 'lucide-react';
import { DocumentItem } from '../../types';

interface NotificationItem {
  id: string;
  docId?: string;
  docType?: string;
  type: 'urgent' | 'sla_warning' | 'status_change' | 'completed' | 'assignment' | 'system';
  category?: string;
  priority?: string;
  secrecy?: string;
  docNumber?: string;
  docTitle?: string;
  title: string;
  message: string;
  comments?: string;
  department?: string;
  assignee?: string;
  time: string;
  timeFormatted?: string;
  updater?: string;
  status?: string;
  read: boolean;
}

interface Props {
  user: any;
  notifications: NotificationItem[];
  documents: DocumentItem[];
  onViewDoc: (doc: DocumentItem | string) => void;
  onMarkAsRead: (id: string) => void;
  onMarkAllAsRead: () => void;
  onRefresh: () => void;
  onNavigateToAi?: (prompt?: string, doc?: DocumentItem) => void;
  onDismiss?: (id: string) => void;
  onClearRead?: () => void;
}

type TabCategory = 'all' | 'unread' | 'urgent' | 'sla' | 'workflow' | 'assigned';

export default function NotificationsView({
  user,
  notifications,
  documents,
  onViewDoc,
  onMarkAsRead,
  onMarkAllAsRead,
  onRefresh,
  onNavigateToAi,
  onDismiss,
  onClearRead
}: Props) {
  const [activeTab, setActiveTab] = useState<TabCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedDeptFilter, setSelectedDeptFilter] = useState('all');
  const [dismissedIds, setDismissedIds] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('dismissed_notifications') || '[]');
    } catch {
      return [];
    }
  });
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('moi_notif_sound') !== 'disabled';
    } catch {
      return true;
    }
  });
  const [pushFeedback, setPushFeedback] = useState<{ type: 'success' | 'info' | 'error'; text: string } | null>(null);

  // Toggle Sound Setting
  const toggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    localStorage.setItem('moi_notif_sound', next ? 'enabled' : 'disabled');
    if (next) {
      playChime();
    }
  };

  // Pleasant notification chime using Web Audio API
  const playChime = () => {
    try {
      const AudioContext = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioContext) return;
      const ctx = new AudioContext();
      
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, ctx.currentTime); // D5
      osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.15); // A5
      
      gain.gain.setValueAtTime(0.15, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
      
      osc.connect(gain);
      gain.connect(ctx.destination);
      
      osc.start();
      osc.stop(ctx.currentTime + 0.4);
    } catch (e) {
      // AudioContext not allowed or muted
    }
  };

  // Request Browser Push Permission
  const requestBrowserPermission = async () => {
    if (!('Notification' in window)) {
      setPushFeedback({ type: 'error', text: 'เบราว์เซอร์นี้ไม่รองรับการแจ้งเตือนแบบ Push Notifications' });
      return;
    }
    if (Notification.permission === 'granted') {
      new Notification('ระบบสารบรรณอิเล็กทรอนิกส์ (e-Saraban)', {
        body: 'การแจ้งเตือนแบบ Push Notification เปิดใช้งานเรียบร้อยแล้ว',
        icon: '/favicon.ico'
      });
      playChime();
      setPushFeedback({ type: 'success', text: 'ส่งการแจ้งเตือนทดสอบสำเร็จ การแจ้งเตือนบนเบราว์เซอร์เปิดใช้งานอยู่' });
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      new Notification('ระบบสารบรรณอิเล็กทรอนิกส์ (e-Saraban)', {
        body: 'เปิดรับการแจ้งเตือนสำเร็จแล้ว! ระบบจะแจ้งเตือนเมื่อมีหนังสือด่วนหรือมอบหมายงานใหม่',
        icon: '/favicon.ico'
      });
      playChime();
      setPushFeedback({ type: 'success', text: 'เปิดรับการแจ้งเตือนบนเบราว์เซอร์เรียบร้อยแล้ว' });
    } else {
      setPushFeedback({ type: 'info', text: 'การแจ้งเตือนบนเบราว์เซอร์ไม่ได้รับอนุญาตในขณะนี้' });
    }
  };

  // Dismiss notification single
  const handleDismiss = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const updated = [...dismissedIds, id];
    setDismissedIds(updated);
    localStorage.setItem('dismissed_notifications', JSON.stringify(updated));
    if (onDismiss) onDismiss(id);
  };

  // Clear all read notifications
  const handleClearRead = () => {
    const readItemIds = notifications.filter(n => n.read).map(n => n.id);
    const updated = Array.from(new Set([...dismissedIds, ...readItemIds]));
    setDismissedIds(updated);
    localStorage.setItem('dismissed_notifications', JSON.stringify(updated));
    if (onClearRead) onClearRead();
  };

  // Filter Active Notifications
  const activeNotifications = useMemo(() => {
    return notifications.filter(n => !dismissedIds.includes(n.id));
  }, [notifications, dismissedIds]);

  // Statistics calculation
  const stats = useMemo(() => {
    const total = activeNotifications.length;
    const unread = activeNotifications.filter(n => !n.read).length;
    const urgent = activeNotifications.filter(n => n.type === 'urgent' || n.priority === 'ด่วนที่สุด' || n.priority === 'ด่วนมาก').length;
    const sla = activeNotifications.filter(n => n.type === 'sla_warning').length;
    const completed = activeNotifications.filter(n => n.type === 'completed' || n.status === 'เสร็จสิ้น').length;

    return { total, unread, urgent, sla, completed };
  }, [activeNotifications]);

  // Filtered List based on Search & Tabs
  const filteredList = useMemo(() => {
    return activeNotifications.filter(item => {
      // 1. Tab category filter
      if (activeTab === 'unread' && item.read) return false;
      if (activeTab === 'urgent' && item.type !== 'urgent' && item.priority !== 'ด่วนที่สุด' && item.priority !== 'ด่วนมาก') return false;
      if (activeTab === 'sla' && item.type !== 'sla_warning') return false;
      if (activeTab === 'workflow' && item.category !== 'workflow' && item.type !== 'status_change') return false;
      if (activeTab === 'assigned') {
        const fullName = `${user?.firstName || ''} ${user?.lastName || ''}`.trim();
        const isAssigned = item.assignee?.includes(fullName) || item.message?.includes(fullName);
        if (!isAssigned) return false;
      }

      // 2. Department filter
      if (selectedDeptFilter !== 'all' && item.department !== selectedDeptFilter) return false;

      // 3. Search query filter
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchTitle = item.title?.toLowerCase().includes(q);
        const matchMsg = item.message?.toLowerCase().includes(q);
        const matchDocNo = item.docNumber?.toLowerCase().includes(q);
        const matchComments = item.comments?.toLowerCase().includes(q);
        const matchUpdater = item.updater?.toLowerCase().includes(q);
        if (!matchTitle && !matchMsg && !matchDocNo && !matchComments && !matchUpdater) return false;
      }

      return true;
    });
  }, [activeNotifications, activeTab, selectedDeptFilter, searchQuery, user]);

  const getNotificationIcon = (type: string, priority?: string) => {
    if (type === 'urgent' || priority === 'ด่วนที่สุด' || priority === 'ด่วนมาก') {
      return (
        <div className="w-8 h-8 rounded-lg bg-transparent text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
          <Flame className="w-4 h-4" />
        </div>
      );
    }
    if (type === 'sla_warning') {
      return (
        <div className="w-8 h-8 rounded-lg bg-transparent text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
          <Clock className="w-4 h-4" />
        </div>
      );
    }
    if (type === 'completed') {
      return (
        <div className="w-8 h-8 rounded-lg bg-transparent text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
          <CheckCircle2 className="w-4 h-4" />
        </div>
      );
    }
    return (
      <div className="w-8 h-8 rounded-lg bg-transparent text-[var(--text-muted)] flex items-center justify-center shrink-0">
        <FileText className="w-4 h-4" />
      </div>
    );
  };

  return (
    <div className="space-y-6 animate-fade-in pb-12 font-sans text-[var(--text-primary)]">
      {/* Header Banner */}
      <div className="bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] p-5 lg:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-light)] text-[var(--text-primary)] flex items-center justify-center shrink-0">
              <Bell className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-baseline gap-2.5 mb-0.5 flex-wrap">
                <h2 className="text-xl lg:text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
                  ศูนย์การแจ้งเตือนงานสารบรรณ
                </h2>
                {stats.unread > 0 && (
                  <span className="text-xs text-rose-600 dark:text-rose-400 font-mono tabular-nums font-medium">
                    {stats.unread} ใหม่
                  </span>
                )}
              </div>
              <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed">
                ติดตามความเคลื่อนไหวหนังสือราชการ หนังสือด่วน การมอบหมายงาน และกำหนดเวลา SLA ทันที
              </p>
            </div>
          </div>

          {/* Quick Global Action Controls */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleSound}
              className={`h-9 inline-flex items-center gap-1.5 px-3 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                soundEnabled
                  ? 'bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--text-primary)]'
                  : 'bg-[var(--bg-elevated)] border-[var(--border-light)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
              title={soundEnabled ? 'ปิดเสียงแจ้งเตือน' : 'เปิดเสียงแจ้งเตือน'}
            >
              {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              <span>{soundEnabled ? 'เปิดเสียงเตือน' : 'ปิดเสียงเตือน'}</span>
            </button>

            <button
              type="button"
              onClick={requestBrowserPermission}
              className="h-9 inline-flex items-center gap-1.5 px-3 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-light)] hover:border-[var(--border-strong)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer whitespace-nowrap"
              title="เปิดการแจ้งเตือนบนเบราว์เซอร์"
            >
              <BellRing className="w-4 h-4 text-[var(--text-secondary)]" />
              <span className="hidden sm:inline">การแจ้งเตือนเบราว์เซอร์</span>
            </button>

            {stats.unread > 0 && (
              <button
                type="button"
                onClick={onMarkAllAsRead}
                className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-lg bg-[var(--primary-color)] hover:bg-[var(--primary-hover)] text-[var(--primary-foreground)] text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
              >
                <CheckCheck className="w-4 h-4" />
                <span>อ่านทั้งหมดแล้ว</span>
              </button>
            )}

            <button
              type="button"
              onClick={onRefresh}
              className="h-9 w-9 inline-flex items-center justify-center rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-light)] hover:border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
              title="รีเฟรชข้อมูลการแจ้งเตือน"
              aria-label="รีเฟรช"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          </div>
        </div>

        {pushFeedback && (
          <div className={`mt-4 px-3.5 py-2.5 rounded-lg border text-xs font-medium flex items-center justify-between gap-2 ${
            pushFeedback.type === 'error'
              ? 'bg-rose-500/10 border-rose-500/20 text-rose-600 dark:text-rose-400'
              : pushFeedback.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-600 dark:text-emerald-400'
              : 'bg-[var(--bg-elevated)] border-[var(--border-light)] text-[var(--text-secondary)]'
          }`}>
            <span>{pushFeedback.text}</span>
            <button
              type="button"
              onClick={() => setPushFeedback(null)}
              className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer text-xs px-1"
            >
              ปิด
            </button>
          </div>
        )}
      </div>

      {/* KPI Stats Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4">
        <button
          type="button"
          onClick={() => setActiveTab('all')}
          className={`p-4 rounded-[10px] border text-left transition-colors cursor-pointer ${
            activeTab === 'all'
              ? 'bg-[var(--bg-elevated)] border-[var(--border-strong)]'
              : 'bg-[var(--bg-card)] border-[var(--border-light)] hover:border-[var(--border-medium)]'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--text-secondary)]">ทั้งหมด</span>
            <Bell className="w-4 h-4 text-[var(--text-muted)]" />
          </div>
          <div className="text-2xl font-semibold font-mono tabular-nums tracking-tight mt-2 text-[var(--text-primary)]">
            {stats.total}
          </div>
          <span className="text-[11px] text-[var(--text-muted)] mt-1 block">รายการแจ้งเตือนในระบบ</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('unread')}
          className={`p-4 rounded-[10px] border text-left transition-colors cursor-pointer ${
            activeTab === 'unread'
              ? 'bg-[var(--bg-elevated)] border-[var(--border-strong)]'
              : 'bg-[var(--bg-card)] border-[var(--border-light)] hover:border-[var(--border-medium)]'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-rose-600 dark:text-rose-400">ยังไม่อ่าน</span>
            <AlertCircle className="w-4 h-4 text-rose-500" />
          </div>
          <div className="text-2xl font-semibold font-mono tabular-nums tracking-tight mt-2 text-rose-600 dark:text-rose-400">
            {stats.unread}
          </div>
          <span className="text-[11px] text-[var(--text-muted)] mt-1 block">ต้องเปิดดู/ดำเนินการ</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('urgent')}
          className={`p-4 rounded-[10px] border text-left transition-colors cursor-pointer ${
            activeTab === 'urgent'
              ? 'bg-[var(--bg-elevated)] border-[var(--border-strong)]'
              : 'bg-[var(--bg-card)] border-[var(--border-light)] hover:border-[var(--border-medium)]'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-rose-600 dark:text-rose-400">ด่วนมาก/ด่วนที่สุด</span>
            <Flame className="w-4 h-4 text-rose-500" />
          </div>
          <div className="text-2xl font-semibold font-mono tabular-nums tracking-tight mt-2 text-rose-600 dark:text-rose-400">
            {stats.urgent}
          </div>
          <span className="text-[11px] text-[var(--text-muted)] mt-1 block">ความเร่งด่วนสูงสุด</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('sla')}
          className={`p-4 rounded-[10px] border text-left transition-colors cursor-pointer ${
            activeTab === 'sla'
              ? 'bg-[var(--bg-elevated)] border-[var(--border-strong)]'
              : 'bg-[var(--bg-card)] border-[var(--border-light)] hover:border-[var(--border-medium)]'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-amber-600 dark:text-amber-400">เตือนเวลา SLA</span>
            <Clock className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-2xl font-semibold font-mono tabular-nums tracking-tight mt-2 text-amber-600 dark:text-amber-400">
            {stats.sla}
          </div>
          <span className="text-[11px] text-[var(--text-muted)] mt-1 block">ค้างเกิน 2 วัน</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('workflow')}
          className={`p-4 rounded-[10px] border text-left transition-colors cursor-pointer ${
            activeTab === 'workflow'
              ? 'bg-[var(--bg-elevated)] border-[var(--border-strong)]'
              : 'bg-[var(--bg-card)] border-[var(--border-light)] hover:border-[var(--border-medium)]'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">สถานะเสร็จสิ้น</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-2xl font-semibold font-mono tabular-nums tracking-tight mt-2 text-emerald-600 dark:text-emerald-400">
            {stats.completed}
          </div>
          <span className="text-[11px] text-[var(--text-muted)] mt-1 block">ปิดเรื่องเรียบร้อย</span>
        </button>
      </div>

      {/* Control Bar: Search & Filter Tabs */}
      <div className="bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] p-4 space-y-3">
        {/* Top Controls Row */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          {/* Search Box */}
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ค้นหาตามเลขที่หนังสือ, ชื่อเรื่อง, หมายเหตุ, หรือผู้ดำเนินการ..."
              className="w-full h-9 pl-9 pr-4 text-xs sm:text-sm bg-[var(--bg-elevated)] border border-[var(--border-light)] rounded-lg text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-[var(--border-strong)] transition-colors"
            />
          </div>

          {/* Department Filter Selector */}
          <div className="flex items-center gap-2 shrink-0">
            <Building2 className="w-4 h-4 text-[var(--text-muted)] hidden sm:inline" />
            <select
              value={selectedDeptFilter}
              onChange={(e) => setSelectedDeptFilter(e.target.value)}
              className="h-9 px-3 text-xs bg-[var(--bg-elevated)] border border-[var(--border-light)] rounded-lg text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-strong)] cursor-pointer"
            >
              <option value="all">ทุกฝ่ายงาน / กองงาน</option>
              <option value="ฝ่ายยุทธศาสตร์และการจัดการ">ฝ่ายยุทธศาสตร์และการจัดการ</option>
              <option value="ฝ่ายป้องกันและปฏิบัติการ">ฝ่ายป้องกันและปฏิบัติการ</option>
              <option value="ฝ่ายสงเคราะห์ผู้ประสบภัย">ฝ่ายสงเคราะห์ผู้ประสบภัย</option>
            </select>

            {activeNotifications.some(n => n.read) && (
              <button
                type="button"
                onClick={handleClearRead}
                className="h-9 inline-flex items-center gap-1.5 px-3 rounded-lg bg-rose-500/10 hover:bg-rose-500/15 border border-rose-500/20 text-rose-600 dark:text-rose-400 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                title="ล้างการแจ้งเตือนที่อ่านแล้วออกจากรายการ"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">ล้างที่อ่านแล้ว</span>
              </button>
            )}
          </div>
        </div>

        {/* Grid Navigation Menu */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 border-t border-[var(--border-light)] pt-3">
          {[
            { id: 'all', label: 'ทั้งหมด', count: stats.total, icon: Sparkles },
            { id: 'unread', label: 'ยังไม่อ่าน', count: stats.unread, icon: AlertCircle },
            { id: 'urgent', label: 'ด่วนที่สุด/ลับ', count: stats.urgent, icon: Flame },
            { id: 'sla', label: 'เตือนเวลา SLA', count: stats.sla, icon: Clock },
            { id: 'workflow', label: 'เคลื่อนไหว/ส่งต่อ', count: activeNotifications.filter(n => n.category === 'workflow').length, icon: RotateCcw },
            { id: 'assigned', label: 'มอบหมายถึงฉัน', count: activeNotifications.filter(n => n.assignee?.includes(user?.firstName || '')).length, icon: User }
          ].map(tab => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                type="button"
                key={tab.id}
                onClick={() => setActiveTab(tab.id as TabCategory)}
                className={`flex items-center justify-between px-2.5 py-2 rounded-lg border transition-colors cursor-pointer text-left ${
                  isActive
                    ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)] border-[var(--primary-color)] font-medium'
                    : 'bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-[var(--border-light)]'
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="text-xs tracking-tight truncate">{tab.label}</span>
                </div>
                <span className={`text-[11px] font-mono tabular-nums ml-1 shrink-0 ${
                  isActive ? 'opacity-80' : 'text-[var(--text-muted)]'
                }`}>
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Notification List Container */}
      <div className="bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] overflow-hidden">
        {filteredList.length === 0 ? (
          <div className="p-14 text-center text-[var(--text-secondary)] flex flex-col items-center justify-center gap-3">
            <div className="w-12 h-12 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-light)] flex items-center justify-center text-[var(--text-muted)]">
              <Bell className="w-6 h-6 opacity-50" />
            </div>
            <div className="space-y-1">
              <h4 className="text-sm font-semibold text-[var(--text-primary)]">ไม่มีรายการแจ้งเตือนตามเงื่อนไขที่เลือก</h4>
              <p className="text-xs text-[var(--text-muted)] max-w-sm mx-auto">
                {searchQuery ? `ไม่พบผลการค้นหาสำหรับ "${searchQuery}"` : 'คุณไม่มีการแจ้งเตือนค้างดำเนินการในหมวดหมู่นี้ในขณะนี้'}
              </p>
            </div>
          </div>
        ) : (
          <div className="divide-y divide-[var(--border-light)]">
            {filteredList.map((item) => {
              const realDoc = documents.find(d => d.id === item.docId || d.docNumber === item.docNumber);

              return (
                <div
                  key={item.id}
                  onClick={() => {
                    onMarkAsRead(item.id);
                    if (realDoc || item.docId) {
                      onViewDoc(realDoc || item.docId!);
                    }
                  }}
                  className={`p-4 sm:p-5 cursor-pointer transition-colors group flex flex-col sm:flex-row sm:items-start justify-between gap-4 ${
                    item.read
                      ? 'hover:bg-[var(--bg-elevated)]'
                      : 'bg-[var(--bg-elevated)]/60 hover:bg-[var(--bg-elevated)]'
                  }`}
                >
                  {/* Left Side: Icon & Details */}
                  <div className="flex items-start gap-3.5 min-w-0 flex-1">
                    {getNotificationIcon(item.type, item.priority)}

                    <div className="space-y-1 min-w-0 flex-1">
                      {/* Meta Tags Row */}
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--text-muted)]">
                        {!item.read && (
                          <span className="font-semibold text-[var(--text-primary)]">ยังไม่อ่าน</span>
                        )}
                        {!item.read && item.docNumber && <span aria-hidden="true">·</span>}
                        {item.docNumber && (
                          <span className="font-mono tabular-nums font-medium text-[var(--text-primary)]">
                            {item.docNumber}
                          </span>
                        )}
                        {item.priority && item.priority !== 'ปกติ' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-medium text-rose-600 dark:text-rose-400">
                              {item.priority}
                            </span>
                          </>
                        )}
                        {item.department && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-[var(--text-secondary)]">{item.department}</span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-[11px] inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {item.timeFormatted || item.time}
                        </span>
                      </div>

                      {/* Notification Title & Body */}
                      <h4 className={`text-sm tracking-tight ${item.read ? 'text-[var(--text-primary)] font-medium' : 'text-[var(--text-primary)] font-semibold'}`}>
                        {item.title}
                      </h4>
                      <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed line-clamp-2">
                        {item.message}
                      </p>

                      {item.updater && (
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)] pt-0.5">
                          <span>โดย: <strong className="text-[var(--text-primary)] font-medium">{item.updater}</strong></span>
                          {item.assignee && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>ผู้รับมอบหมาย: <strong className="text-[var(--text-primary)] font-medium">{item.assignee}</strong></span>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Right Side: Quick Action Buttons */}
                  <div className="flex items-center gap-1.5 sm:self-center shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-[var(--border-light)] justify-end">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onMarkAsRead(item.id);
                        if (realDoc || item.docId) {
                          onViewDoc(realDoc || item.docId!);
                        }
                      }}
                      className="h-8 px-3 rounded-lg bg-[var(--primary-color)] hover:bg-[var(--primary-hover)] text-[var(--primary-foreground)] text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>เปิดเอกสาร</span>
                    </button>

                    {onNavigateToAi && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onMarkAsRead(item.id);
                          onNavigateToAi(`สรุปสาระสำคัญของหนังสือ "${item.docTitle || item.title}" (${item.docNumber || 'หนังสือรับ'})`, realDoc);
                        }}
                        className="h-8 px-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-light)] hover:border-[var(--border-strong)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                        title="สั่ง Smart AI สรุปเรื่องนี้"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span className="hidden md:inline">สรุปด้วย AI</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={(e) => handleDismiss(item.id, e)}
                      className="h-8 w-8 inline-flex items-center justify-center rounded-lg hover:bg-rose-500/10 text-[var(--text-muted)] hover:text-rose-500 transition-colors cursor-pointer"
                      title="ซ่อนการแจ้งเตือนนี้"
                      aria-label="ซ่อน"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
