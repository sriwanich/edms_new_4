import React, { useState, useEffect, useMemo, useRef } from 'react';
import { 
  Users, Activity, Radio, RefreshCw, Search, Filter, X, 
  Globe, Monitor, Smartphone, Tablet, Laptop, Clock, ShieldCheck, 
  Eye, FileText, Send, Briefcase, FileEdit, Image, Files, 
  Bookmark, Database, Settings as SettingsIcon, AlertTriangle, 
  Sparkles, Hash, Layers, CheckCircle2, User as UserIcon, Crown, 
  ArrowRight, LogOut, MessageSquare, ExternalLink, Zap, Trash2, 
  Check, Info, UserCheck, ShieldAlert, Wifi, Cpu, Workflow,
  Copy, Building2
} from 'lucide-react';
import { useRealtimeSync, realtimeSync } from '../../utils/realtimeSync';
import { useConfirm } from '../../context/ConfirmContext';

export interface ActiveUser {
  userId: string;
  username: string;
  fullName: string;
  position?: string;
  department?: string;
  departmentId?: number | string;
  role?: string;
  avatar?: string;
  currentView?: string;
  viewTitle?: string;
  activeDetails?: string;
  documentId?: string | number;
  device?: string;
  browser?: string;
  ip?: string;
  ipAddress?: string;
  status?: string;
  loginAt?: number;
  loginTime?: number;
  lastActive: number;
}

interface ActiveUsersRealtimeViewProps {
  currentUser?: any;
  onNavigateToLogs?: () => void;
  onNavigateTab?: (tab: string, subTab?: string, docId?: string | number) => void;
  departments?: any[];
}

export default function ActiveUsersRealtimeView({ 
  currentUser: propUser, 
  onNavigateToLogs, 
  onNavigateTab, 
  departments = [] 
}: ActiveUsersRealtimeViewProps) {
  // Retrieve current user from props or fallback to localStorage
  const activeCurrentUser = useMemo(() => {
    if (propUser) return propUser;
    try {
      const saved = localStorage.getItem('edms_user_data') || sessionStorage.getItem('edms_user_data');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  }, [propUser]);

  const [users, setUsers] = useState<ActiveUser[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [selectedDept, setSelectedDept] = useState<string>('ALL');
  const [selectedScreen, setSelectedScreen] = useState<string>('ALL');
  const [selectedStatus, setSelectedStatus] = useState<'ALL' | 'active' | 'idle'>('ALL');
  const [isAutoRefresh, setIsAutoRefresh] = useState<boolean>(true);
  const [lastRefreshed, setLastRefreshed] = useState<Date>(new Date());
  const [now, setNow] = useState<number>(Date.now());
  const [pingLatency, setPingLatency] = useState<number | null>(null);

  // Modals state
  const [inspectUser, setInspectUser] = useState<ActiveUser | null>(null);
  const [messageTarget, setMessageTarget] = useState<ActiveUser | null>(null);
  const [flashMessageText, setFlashMessageText] = useState<string>('');
  const [isSendingMessage, setIsSendingMessage] = useState<boolean>(false);
  const [messageAlert, setMessageAlert] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const { confirm } = useConfirm();
  const [sessionFeedback, setSessionFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [copiedText, setCopiedText] = useState<string | null>(null);

  // Clipboard copy with feedback
  const handleCopyText = (text: string, label: string) => {
    if (!text) return;
    try {
      navigator.clipboard.writeText(text);
      setCopiedText(label);
      setTimeout(() => setCopiedText(null), 2000);
    } catch (e) {
      console.error('Clipboard copy error:', e);
    }
  };

  // Humanized session duration
  const getOnlineDuration = (loginTimestamp?: number) => {
    if (!loginTimestamp) return 'เซสชันต่อเนื่อง';
    const diffMs = Math.max(0, now - loginTimestamp);
    const totalMinutes = Math.floor(diffMs / 60000);
    if (totalMinutes < 1) return 'ออนไลน์น้อยกว่า 1 นาที';
    if (totalMinutes < 60) return `ออนไลน์ต่อเนื่อง ${totalMinutes} นาที`;
    const hours = Math.floor(totalMinutes / 60);
    const mins = totalMinutes % 60;
    return `ออนไลน์ต่อเนื่อง ${hours} ชม. ${mins} นาที`;
  };

  // Clear any legacy simulation setting from storage
  useEffect(() => {
    localStorage.removeItem('edms_active_users_simulation');
  }, []);

  // Update relative time tickers every second
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Helper to create current user presence record
  const createSelfUser = (): ActiveUser | null => {
    if (!activeCurrentUser) return null;
    return {
      userId: String(activeCurrentUser.id || activeCurrentUser.username),
      username: activeCurrentUser.username,
      fullName: `${activeCurrentUser.firstName || ''} ${activeCurrentUser.lastName || ''}`.trim() || activeCurrentUser.username,
      position: activeCurrentUser.position || 'เจ้าหน้าที่',
      department: activeCurrentUser.department || 'สำนักงาน ปภ. ระยอง',
      departmentId: activeCurrentUser.departmentId,
      role: activeCurrentUser.role || 'admin',
      avatar: activeCurrentUser.avatar,
      currentView: 'active_users',
      viewTitle: 'ติดตามผู้ใช้งานและหน้าจอที่เปิดใช้งานสด',
      activeDetails: 'กำลังตรวจสอบผู้ใช้ออนไลน์สดและหน้าจอที่เปิดอยู่',
      status: 'active',
      ip: '127.0.0.1 (เครื่องนี้)',
      ipAddress: '127.0.0.1 (เครื่องนี้)',
      device: 'คอมพิวเตอร์ (เครื่องปัจจุบัน)',
      browser: 'เว็บเบราว์เซอร์',
      loginAt: Date.now(),
      loginTime: Date.now(),
      lastActive: Date.now()
    };
  };

  // Fetch active users from backend API
  const fetchActiveUsers = async () => {
    setIsLoading(true);
    const startT = performance.now();
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);
      const res = await fetch('/api/active-users', { signal: controller.signal }).catch(() => null);
      clearTimeout(timeoutId);

      if (res && res.ok) {
        const data = await res.json().catch(() => null);
        setPingLatency(Math.round(performance.now() - startT));
        
        let serverUsers: ActiveUser[] = (data && Array.isArray(data.users)) ? data.users : [];
        
        // Ensure current authenticated user is present in the list
        if (activeCurrentUser) {
          const currentKey = String(activeCurrentUser.id || activeCurrentUser.username).toLowerCase();
          const hasSelf = serverUsers.some(u => String(u.userId || u.username).toLowerCase() === currentKey);
          
          if (!hasSelf) {
            // Heartbeat might have delayed or server just rebooted: trigger an immediate presence registration
            try {
              fetch('/api/user-presence', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  userId: activeCurrentUser.id || activeCurrentUser.username,
                  username: activeCurrentUser.username,
                  fullName: `${activeCurrentUser.firstName || ''} ${activeCurrentUser.lastName || ''}`.trim(),
                  position: activeCurrentUser.position || '',
                  department: activeCurrentUser.department || '',
                  departmentId: activeCurrentUser.departmentId,
                  role: activeCurrentUser.role || 'user',
                  avatar: activeCurrentUser.avatar || '',
                  currentView: 'active_users',
                  viewTitle: 'ติดตามผู้ใช้งานและหน้าจอที่เปิดใช้งานสด',
                  activeDetails: 'กำลังตรวจสอบผู้ใช้ออนไลน์สดและหน้าจอที่เปิดอยู่',
                  status: 'active'
                })
              }).catch(() => {});
            } catch {}

            // Preemptively add self to UI so it's never empty
            const selfUser = createSelfUser();
            if (selfUser) {
              serverUsers = [selfUser, ...serverUsers];
            }
          }
        }

        setUsers(serverUsers);
        setLastRefreshed(new Date());
      } else {
        // Fallback gracefully if server is momentarily unreachable
        setPingLatency(null);
        setUsers(prev => {
          if (prev.length > 0) return prev;
          const selfUser = createSelfUser();
          return selfUser ? [selfUser] : [];
        });
      }
    } catch {
      // Fallback gracefully without logging uncaught error
      setUsers(prev => {
        if (prev.length > 0) return prev;
        const selfUser = createSelfUser();
        return selfUser ? [selfUser] : [];
      });
    } finally {
      setIsLoading(false);
    }
  };

  // Immediate fetch on mount & send heartbeat
  useEffect(() => {
    fetchActiveUsers();
  }, [activeCurrentUser]);

  // SSE Real-time sync listener
  useRealtimeSync(['ACTIVE_USERS_UPDATED', 'ONLINE_USERS_COUNT'], (data) => {
    if (data?.users && Array.isArray(data.users)) {
      let incomingUsers: ActiveUser[] = data.users;
      if (activeCurrentUser) {
        const currentKey = String(activeCurrentUser.id || activeCurrentUser.username).toLowerCase();
        const hasSelf = incomingUsers.some(u => String(u.userId || u.username).toLowerCase() === currentKey);
        if (!hasSelf) {
          incomingUsers = [{
            userId: String(activeCurrentUser.id || activeCurrentUser.username),
            username: activeCurrentUser.username,
            fullName: `${activeCurrentUser.firstName || ''} ${activeCurrentUser.lastName || ''}`.trim() || activeCurrentUser.username,
            position: activeCurrentUser.position || '',
            department: activeCurrentUser.department || '',
            departmentId: activeCurrentUser.departmentId,
            role: activeCurrentUser.role || 'user',
            avatar: activeCurrentUser.avatar,
            currentView: 'active_users',
            viewTitle: 'ติดตามผู้ใช้งานและหน้าจอที่เปิดใช้งานสด',
            activeDetails: 'กำลังตรวจสอบผู้ใช้ออนไลน์สดและหน้าจอที่เปิดอยู่',
            status: 'active',
            ip: '127.0.0.1',
            ipAddress: '127.0.0.1',
            loginAt: Date.now(),
            loginTime: Date.now(),
            lastActive: Date.now()
          }, ...incomingUsers];
        }
      }
      setUsers(incomingUsers);
      setLastRefreshed(new Date());
    } else {
      fetchActiveUsers();
    }
  });

  // Auto polling fallback interval (every 4 seconds)
  useEffect(() => {
    if (!isAutoRefresh) return;
    const interval = setInterval(fetchActiveUsers, 4000);
    return () => clearInterval(interval);
  }, [isAutoRefresh, activeCurrentUser]);

  // Only real active users from server presence (simulated data removed)
  const combinedUsers = users;

  // Module meta with friendly names, icons and color themes
  const getViewMeta = (viewKey?: string) => {
    const neutral = 'text-[var(--text-secondary)] border-transparent bg-transparent';
    switch (viewKey) {
      case 'overview':
        return { label: 'ภาพรวมระบบ (Overview)', icon: Activity, bg: neutral };
      case 'inbox':
        return { label: 'ทะเบียนหนังสือรับ (Inbox)', icon: FileText, bg: neutral };
      case 'outbox':
        return { label: 'ทะเบียนหนังสือส่ง (Outbox)', icon: Send, bg: neutral };
      case 'admin_docs':
        return { label: 'ระบบงานธุรการ (Admin Docs)', icon: Briefcase, bg: neutral };
      case 'favorites':
        return { label: 'เอกสารสำคัญปักหมุด', icon: Bookmark, bg: neutral };
      case 'folders':
        return { label: 'แฟ้มเอกสารดิจิทัล (Folders)', icon: Files, bg: neutral };
      case 'workflow_sla':
        return { label: 'ผังการเดินเอกสาร & SLA', icon: Workflow, bg: neutral };
      case 'recycle_bin':
        return { label: 'คลังกู้คืนเอกสาร (Recycle Bin)', icon: Trash2, bg: neutral };
      case 'ai_assistant':
        return { label: 'ผู้ช่วย AI Smart Assistant', icon: Sparkles, bg: neutral };
      case 'logs':
        return { label: 'บันทึกประวัติระบบ (System Logs)', icon: Database, bg: neutral };
      case 'settings':
        return { label: 'ตั้งค่าระบบและผู้ดูแล', icon: SettingsIcon, bg: neutral };
      case 'active_users':
        return { label: 'ติดตามผู้ใช้งานและหน้าจอสด', icon: Radio, bg: neutral };
      case 'settings_users':
        return { label: 'จัดการข้อมูลเจ้าหน้าที่ & สิทธิ์', icon: Users, bg: neutral };
      case 'settings_permissions':
        return { label: 'กำหนดสิทธิ์การใช้งาน (Permissions)', icon: ShieldCheck, bg: neutral };
      case 'settings_departments':
        return { label: 'โครงสร้างฝ่ายงาน ปภ.ระยอง', icon: Briefcase, bg: neutral };
      case 'settings_health':
        return { label: 'ตรวจสอบสถานะระบบ (Health)', icon: Cpu, bg: neutral };
      case 'settings_backup':
        return { label: 'สำรองและกู้คืนฐานข้อมูล', icon: Database, bg: neutral };
      default:
        return { label: viewKey || 'กำลังใช้งานระบบ', icon: Globe, bg: neutral };
    }
  };

  const getDeviceIcon = (device?: string) => {
    if (!device) return <Monitor className="w-3.5 h-3.5" />;
    const d = device.toLowerCase();
    if (d.includes('mobile') || d.includes('iphone') || d.includes('android') || d.includes('มือถือ')) {
      return <Smartphone className="w-3.5 h-3.5 text-blue-500" />;
    }
    if (d.includes('tablet') || d.includes('ipad') || d.includes('แท็บเล็ต')) {
      return <Tablet className="w-3.5 h-3.5 text-purple-500" />;
    }
    if (d.includes('mac') || d.includes('laptop')) {
      return <Laptop className="w-3.5 h-3.5 text-emerald-500" />;
    }
    return <Monitor className="w-3.5 h-3.5 text-slate-500" />;
  };

  const getRoleBadge = (role?: string) => {
    switch (role) {
      case 'admin':
        return (
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-primary)]">
            <Crown className="w-3 h-3 shrink-0 text-[var(--text-muted)]" /> แอดมิน (Admin)
          </span>
        );
      case 'moderator':
        return (
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-primary)]">
            <ShieldCheck className="w-3 h-3 shrink-0 text-[var(--text-muted)]" /> นายทะเบียน (Moderator)
          </span>
        );
      case 'officer':
        return (
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-secondary)]">
            <Briefcase className="w-3 h-3 shrink-0 text-[var(--text-muted)]" /> เจ้าหน้าที่ (Officer)
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-muted)]">
            <UserIcon className="w-3 h-3 shrink-0" /> ผู้ใช้งาน (User)
          </span>
        );
    }
  };

  const formatTimeAgo = (timestamp?: number) => {
    if (!timestamp) return 'กำลังใช้งาน';
    const elapsedSeconds = Math.max(0, Math.floor((now - timestamp) / 1000));
    if (elapsedSeconds < 5) return 'กำลังใช้งานอยู่ขณะนี้';
    if (elapsedSeconds < 60) return `${elapsedSeconds} วินาทีที่แล้ว`;
    const minutes = Math.floor(elapsedSeconds / 60);
    if (minutes < 60) return `${minutes} นาทีที่แล้ว`;
    const hours = Math.floor(minutes / 60);
    return `${hours} ชม. ที่แล้ว`;
  };

  const formatLoginTime = (timestamp?: number) => {
    if (!timestamp) return '-';
    const d = new Date(timestamp);
    const h = String(d.getHours()).padStart(2, '0');
    const m = String(d.getMinutes()).padStart(2, '0');
    const s = String(d.getSeconds()).padStart(2, '0');
    return `${h}:${m}:${s} น.`;
  };

  // Distinct modules for filter
  const distinctScreens = Array.from(new Set(combinedUsers.map(u => u.currentView).filter(Boolean)));
  // Distinct departments
  const distinctDepts = Array.from(new Set(combinedUsers.map(u => u.department).filter(Boolean)));

  // Filtered users
  const filteredUsers = useMemo(() => {
    return combinedUsers.filter(u => {
      const search = searchTerm.trim().toLowerCase();
      const matchSearch = !search || 
        (u.fullName || '').toLowerCase().includes(search) ||
        (u.username || '').toLowerCase().includes(search) ||
        (u.position || '').toLowerCase().includes(search) ||
        (u.department || '').toLowerCase().includes(search) ||
        (u.viewTitle || '').toLowerCase().includes(search) ||
        (u.activeDetails || '').toLowerCase().includes(search) ||
        (u.ipAddress || u.ip || '').toLowerCase().includes(search);

      const matchDept = selectedDept === 'ALL' || u.department === selectedDept;
      const matchScreen = selectedScreen === 'ALL' || u.currentView === selectedScreen;
      const matchStatus = selectedStatus === 'ALL' || (u.status || 'active') === selectedStatus;

      return matchSearch && matchDept && matchScreen && matchStatus;
    });
  }, [combinedUsers, searchTerm, selectedDept, selectedScreen, selectedStatus]);

  // Is this card the current logged-in user
  const isSelf = (user: ActiveUser) => {
    if (!activeCurrentUser) return false;
    const selfId = String(activeCurrentUser.id || activeCurrentUser.username).toLowerCase();
    const targetId = String(user.userId || user.username).toLowerCase();
    return selfId === targetId;
  };

  // Handle force terminate session
  const handleTerminateSession = async (targetUser: ActiveUser) => {
    if (isSelf(targetUser)) {
      setSessionFeedback({ type: 'error', text: 'คุณไม่สามารถตัดการเชื่อมต่อเซสชันของตนเองได้จากหน้านี้' });
      return;
    }

    const ok = await confirm({
      title: 'ตัดการเชื่อมต่อเซสชัน',
      message: `คุณแน่ใจหรือไม่ว่าต้องการตัดการเชื่อมต่อเซสชันของ "${targetUser.fullName || targetUser.username}"? ผู้ใช้จะถูกออกจากระบบทันที`,
      type: 'delete',
      confirmText: 'ยืนยันตัดการเชื่อมต่อ',
      cancelText: 'ยกเลิก'
    });
    if (!ok) return;

    try {
      const res = await fetch('/api/active-users/terminate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetUserId: targetUser.userId,
          targetUsername: targetUser.username,
          reason: 'ผู้ดูแลระบบสั่งตัดการเชื่อมต่อเซสชัน'
        })
      });
      if (res.ok) {
        setUsers(prev => prev.filter(u => u.userId !== targetUser.userId && u.username !== targetUser.username));
        setInspectUser(null);
        setSessionFeedback({ type: 'success', text: `ตัดการเชื่อมต่อเซสชันของ ${targetUser.fullName || targetUser.username} เรียบร้อยแล้ว` });
      } else {
        setSessionFeedback({ type: 'error', text: 'ไม่สามารถตัดการเชื่อมต่อเซสชันได้ กรุณาลองใหม่อีกครั้ง' });
      }
    } catch {
      setSessionFeedback({ type: 'error', text: 'เกิดข้อผิดพลาดในการเชื่อมต่อเซิร์ฟเวอร์' });
    }
  };

  // Handle sending instant message
  const handleSendFlashMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!messageTarget || !flashMessageText.trim()) return;

    setIsSendingMessage(true);
    setMessageAlert(null);
    try {
      const res = await fetch('/api/active-users/message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetUserId: messageTarget.userId,
          targetUsername: messageTarget.username,
          message: flashMessageText.trim(),
          senderName: activeCurrentUser ? `${activeCurrentUser.firstName || ''} ${activeCurrentUser.lastName || ''}`.trim() || activeCurrentUser.username : 'ผู้ดูแลระบบ'
        })
      });
      if (res.ok) {
        setMessageAlert({ type: 'success', text: `ส่งข้อความแจ้งเตือนด่วนไปยัง "${messageTarget.fullName || messageTarget.username}" เรียบร้อยแล้ว` });
        setFlashMessageText('');
        setTimeout(() => {
          setMessageTarget(null);
          setMessageAlert(null);
        }, 1500);
      } else {
        setMessageAlert({ type: 'error', text: 'ไม่สามารถส่งข้อความได้ กรุณาลองใหม่อีกครั้ง' });
      }
    } catch {
      setMessageAlert({ type: 'error', text: 'เกิดข้อผิดพลาดในการเชื่อมต่อเซิร์ฟเวอร์' });
    } finally {
      setIsSendingMessage(false);
    }
  };

  // Jump to module
  const handleJumpToScreen = (viewKey?: string) => {
    if (!viewKey || !onNavigateTab) return;
    const cleanKey = viewKey.startsWith('settings_') ? 'settings' : viewKey;
    onNavigateTab(cleanKey);
    setInspectUser(null);
  };

  return (
    <div className="space-y-6 animate-fade-in pb-8 font-sans">
      {/* Top Banner & Header */}
      <div className="bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="inline-flex items-center gap-1.5 text-xs font-mono text-emerald-600 dark:text-emerald-400">
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                Live Presence
              </span>
              {pingLatency !== null && (
                <>
                  <span className="text-[var(--text-muted)]" aria-hidden="true">·</span>
                  <span className="text-xs font-mono tabular-nums text-[var(--text-muted)]">
                    {pingLatency}ms
                  </span>
                </>
              )}
              <span className="text-[var(--text-muted)]" aria-hidden="true">·</span>
              <span className="text-xs font-mono tabular-nums text-[var(--text-secondary)]">
                {combinedUsers.length} คนออนไลน์
              </span>
            </div>
            <h2 className="text-xl lg:text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
              ติดตามผู้ใช้งานและหน้าจอที่เปิดใช้งานสด
            </h2>
            <p className="text-xs sm:text-sm text-[var(--text-secondary)] max-w-2xl leading-relaxed">
              แสดงข้อมูลเจ้าหน้าที่ที่กำลังล็อกอินใช้งานระบบในขณะนี้ ตรวจสอบโมดูลที่กำลังทำงาน พร้อมบันทึกกิจกรรมลงใน System Logs แบบ Real-time
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            <button
              type="button"
              onClick={() => setIsAutoRefresh(!isAutoRefresh)}
              className={`h-9 inline-flex items-center gap-2 px-3 rounded-lg text-xs font-medium transition-colors border cursor-pointer whitespace-nowrap ${
                isAutoRefresh
                  ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25'
                  : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-light)] hover:border-[var(--border-strong)]'
              }`}
              title="เปิด/ปิดการดึงข้อมูลสดอัตโนมัติทุก 4 วินาที"
            >
              <span className={`w-1.5 h-1.5 rounded-full ${isAutoRefresh ? 'bg-emerald-500' : 'bg-[var(--text-muted)]'}`} />
              <span>{isAutoRefresh ? 'อัปเดตสด (4s)' : 'หยุดอัปเดตชั่วคราว'}</span>
            </button>

            <button
              type="button"
              onClick={fetchActiveUsers}
              disabled={isLoading}
              className="h-9 inline-flex items-center gap-2 bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] text-[var(--text-primary)] border border-[var(--border-light)] px-3.5 rounded-lg text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              <span>รีเฟรชสด</span>
            </button>

            {onNavigateToLogs && (
              <button
                type="button"
                onClick={onNavigateToLogs}
                className="h-9 inline-flex items-center gap-2 bg-[var(--primary-color)] hover:bg-[var(--primary-hover)] text-[var(--primary-foreground)] px-4 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
              >
                <Database className="w-3.5 h-3.5" />
                <span>ดู Audit Logs</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {sessionFeedback && (
          <div className={`mt-4 px-3.5 py-2.5 rounded-lg border text-xs font-medium flex items-center justify-between gap-2 ${
            sessionFeedback.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-600 dark:text-emerald-400'
              : 'bg-rose-500/10 border-rose-500/20 text-rose-600 dark:text-rose-400'
          }`}>
            <span>{sessionFeedback.text}</span>
            <button
              type="button"
              onClick={() => setSessionFeedback(null)}
              className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer text-xs px-1"
            >
              ปิด
            </button>
          </div>
        )}
      </div>

      {/* Metric Cards Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
        <div className="p-4 sm:p-5 bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] flex items-center justify-between gap-3 hover:border-[var(--border-medium)] transition-colors">
          <div>
            <p className="text-xs font-medium text-[var(--text-secondary)]">ผู้ใช้ออนไลน์สด</p>
            <p className="text-2xl sm:text-3xl font-semibold text-[var(--text-primary)] mt-1 font-mono tabular-nums tracking-tight">
              {combinedUsers.length}
            </p>
            <p className="text-[11px] text-[var(--text-muted)] mt-0.5">นับเฉพาะเซสชันจริง</p>
          </div>
          <Radio className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
        </div>

        <div className="p-4 sm:p-5 bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] flex items-center justify-between gap-3 hover:border-[var(--border-medium)] transition-colors">
          <div>
            <p className="text-xs font-medium text-[var(--text-secondary)]">หน้าจอที่เปิดใช้งาน</p>
            <p className="text-2xl sm:text-3xl font-semibold text-[var(--text-primary)] mt-1 font-mono tabular-nums tracking-tight">
              {distinctScreens.length}
            </p>
            <p className="text-[11px] text-[var(--text-muted)] mt-0.5">โมดูลระบบที่เปิดอยู่</p>
          </div>
          <Monitor className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
        </div>

        <div className="p-4 sm:p-5 bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] flex items-center justify-between gap-3 hover:border-[var(--border-medium)] transition-colors">
          <div>
            <p className="text-xs font-medium text-[var(--text-secondary)]">ฝ่ายงานที่ปฏิบัติงาน</p>
            <p className="text-2xl sm:text-3xl font-semibold text-[var(--text-primary)] mt-1 font-mono tabular-nums tracking-tight">
              {distinctDepts.length}
            </p>
            <p className="text-[11px] text-[var(--text-muted)] mt-0.5">กลุ่ม/ฝ่ายงาน ปภ.ระยอง</p>
          </div>
          <Briefcase className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
        </div>

        <div className="p-4 sm:p-5 bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] flex items-center justify-between gap-3 hover:border-[var(--border-medium)] transition-colors">
          <div>
            <p className="text-xs font-medium text-[var(--text-secondary)]">สถานะซิงค์ Real-time</p>
            <p className="text-sm sm:text-base font-semibold text-[var(--text-primary)] mt-1.5 tracking-tight">
              SSE เชื่อมต่อสด
            </p>
            <p className="text-[11px] text-[var(--text-muted)] mt-0.5 font-mono tabular-nums">
              {lastRefreshed.toLocaleTimeString('th-TH')}
            </p>
          </div>
          <Wifi className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="p-4 bg-[var(--bg-card)] rounded-[10px] border border-[var(--border-light)] space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="text"
              placeholder="ค้นหาชื่อเจ้าหน้าที่, ตำแหน่ง, หน้าจอ หรือ IP..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full h-9 pl-9 pr-8 bg-[var(--bg-elevated)] border border-[var(--border-light)] rounded-lg text-xs sm:text-sm focus:outline-none focus:border-[var(--border-strong)] text-[var(--text-primary)] transition-colors placeholder:text-[var(--text-muted)]"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                aria-label="ล้างคำค้นหา"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="relative">
            <Briefcase className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] pointer-events-none" />
            <select
              value={selectedDept}
              onChange={(e) => setSelectedDept(e.target.value)}
              className="w-full h-9 pl-9 pr-3 bg-[var(--bg-elevated)] border border-[var(--border-light)] rounded-lg text-xs sm:text-sm focus:outline-none focus:border-[var(--border-strong)] text-[var(--text-primary)] transition-colors cursor-pointer"
            >
              <option value="ALL">ทุกฝ่ายงาน ({distinctDepts.length} ฝ่าย)</option>
              {distinctDepts.map((d: any) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
          </div>

          <div className="relative">
            <Monitor className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] pointer-events-none" />
            <select
              value={selectedScreen}
              onChange={(e) => setSelectedScreen(e.target.value)}
              className="w-full h-9 pl-9 pr-3 bg-[var(--bg-elevated)] border border-[var(--border-light)] rounded-lg text-xs sm:text-sm focus:outline-none focus:border-[var(--border-strong)] text-[var(--text-primary)] transition-colors cursor-pointer"
            >
              <option value="ALL">ทุกหน้าจอ/โมดูล ({distinctScreens.length} หน้า)</option>
              {distinctScreens.map((s: any) => {
                const meta = getViewMeta(s);
                return (
                  <option key={s} value={s}>{meta.label}</option>
                );
              })}
            </select>
          </div>

          <div className="relative">
            <Activity className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] pointer-events-none" />
            <select
              value={selectedStatus}
              onChange={(e) => setSelectedStatus(e.target.value as any)}
              className="w-full h-9 pl-9 pr-3 bg-[var(--bg-elevated)] border border-[var(--border-light)] rounded-lg text-xs sm:text-sm focus:outline-none focus:border-[var(--border-strong)] text-[var(--text-primary)] transition-colors cursor-pointer"
            >
              <option value="ALL">ทุกสถานะ (ออนไลน์ & พักหน้าจอ)</option>
              <option value="active">กำลังปฏิบัติงานสด (Active)</option>
              <option value="idle">พักหน้าจอ (Idle)</option>
            </select>
          </div>
        </div>

        {(searchTerm || selectedDept !== 'ALL' || selectedScreen !== 'ALL' || selectedStatus !== 'ALL') && (
          <div className="flex items-center justify-between pt-2 border-t border-[var(--border-light)] text-xs">
            <span className="text-[var(--text-muted)] font-mono tabular-nums">
              พบ {filteredUsers.length} จาก {combinedUsers.length} ผู้ใช้งานออนไลน์
            </span>
            <button
              type="button"
              onClick={() => {
                setSearchTerm('');
                setSelectedDept('ALL');
                setSelectedScreen('ALL');
                setSelectedStatus('ALL');
              }}
              className="text-[var(--text-primary)] hover:underline font-medium cursor-pointer"
            >
              ล้างตัวกรองทั้งหมด
            </button>
          </div>
        )}
      </div>

      {/* Active Users List Cards */}
      {filteredUsers.length === 0 ? (
        <div className="p-12 text-center bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] space-y-4">
          <div className="w-12 h-12 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-light)] text-[var(--text-muted)] mx-auto flex items-center justify-center">
            <Radio className="w-6 h-6" />
          </div>
          <div>
            <h4 className="text-sm font-semibold text-[var(--text-primary)]">
              {combinedUsers.length === 0 ? 'ยังไม่มีข้อมูลผู้ใช้ออนไลน์ในขณะนี้' : 'ไม่พบผู้ใช้งานตามเงื่อนไขที่ค้นหา'}
            </h4>
            <p className="text-xs text-[var(--text-secondary)] mt-1 max-w-md mx-auto leading-relaxed">
              {combinedUsers.length === 0
                ? 'ระบบจะแสดงรายการเจ้าหน้าที่แบบ Real-time ทันทีที่มีการเข้าสู่ระบบและเปิดใช้งานส่วนต่างๆ'
                : 'ลองปรับเปลี่ยนคำค้นหา หรือรีเซ็ตตัวกรองฝ่ายงานและหน้าจอ'}
            </p>
          </div>
          {combinedUsers.length > 0 && (
            <div className="flex items-center justify-center pt-1">
              <button
                type="button"
                onClick={() => {
                  setSearchTerm('');
                  setSelectedDept('ALL');
                  setSelectedScreen('ALL');
                  setSelectedStatus('ALL');
                }}
                className="h-9 px-4 bg-[var(--primary-color)] hover:bg-[var(--primary-hover)] text-[var(--primary-foreground)] rounded-lg text-xs font-medium transition-colors cursor-pointer"
              >
                แสดงผู้ใช้ออนไลน์ทั้งหมด ({combinedUsers.length})
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredUsers.map((itemUser) => {
            const viewMeta = getViewMeta(itemUser.currentView);
            const ViewIcon = viewMeta.icon;
            const isIdle = itemUser.status === 'idle';
            const userIsSelf = isSelf(itemUser);
            const displayIp = itemUser.ipAddress || itemUser.ip || '127.0.0.1';
            const displayLoginTime = itemUser.loginTime || itemUser.loginAt;

            return (
              <div
                key={itemUser.userId || itemUser.username}
                className={`bg-[var(--bg-card)] border rounded-[10px] p-5 transition-colors flex flex-col justify-between group ${
                  userIsSelf
                    ? 'border-[var(--border-strong)]'
                    : 'border-[var(--border-light)] hover:border-[var(--border-medium)]'
                }`}
              >
                <div className="space-y-4">
                  {/* User Profile Header */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="relative shrink-0">
                        {itemUser.avatar ? (
                          <img
                            src={itemUser.avatar}
                            alt={itemUser.fullName || itemUser.username}
                            className="w-11 h-11 rounded-lg object-cover border border-[var(--border-light)]"
                          />
                        ) : (
                          <div className="w-11 h-11 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-light)] text-[var(--text-primary)] font-mono font-semibold flex items-center justify-center text-sm">
                            {(itemUser.fullName || itemUser.username || 'U').substring(0, 2).toUpperCase()}
                          </div>
                        )}
                        <span
                          className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-[var(--bg-card)] ${
                            isIdle ? 'bg-amber-400' : 'bg-emerald-500'
                          }`}
                        />
                      </div>

                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <h4 className="text-sm font-semibold text-[var(--text-primary)] truncate">
                            {itemUser.fullName || itemUser.username}
                          </h4>
                          {userIsSelf && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-[var(--primary-color)] text-[var(--primary-foreground)]">
                              คุณ
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[var(--text-muted)] font-mono truncate">
                          @{itemUser.username}
                        </p>
                        <div className="mt-1">
                          {getRoleBadge(itemUser.role)}
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium border ${
                        isIdle
                          ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20'
                          : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'
                      }`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${isIdle ? 'bg-amber-500' : 'bg-emerald-500'}`} />
                        {isIdle ? 'พักหน้าจอ' : 'ออนไลน์สด'}
                      </span>
                    </div>
                  </div>

                  {/* Department & Position */}
                  <div className="p-3 bg-[var(--bg-elevated)] rounded-lg border border-[var(--border-light)] text-xs space-y-1">
                    <div className="flex items-center justify-between text-[var(--text-secondary)]">
                      <span className="text-[11px] text-[var(--text-muted)]">ฝ่ายงาน:</span>
                      <span className="font-medium text-[var(--text-primary)] truncate ml-2">
                        {itemUser.department || 'สำนักงาน ปภ. ระยอง'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[var(--text-secondary)]">
                      <span className="text-[11px] text-[var(--text-muted)]">ตำแหน่ง:</span>
                      <span className="font-normal text-[var(--text-secondary)] truncate ml-2">
                        {itemUser.position || 'เจ้าหน้าที่'}
                      </span>
                    </div>
                  </div>

                  {/* Active Page / Screen & Live Activity */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-[var(--text-secondary)] flex items-center gap-1.5">
                        <Eye className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                        หน้าจอที่กำลังเปิดใช้งาน
                      </span>
                      {onNavigateTab && (
                        <button
                          type="button"
                          onClick={() => handleJumpToScreen(itemUser.currentView)}
                          className="text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline inline-flex items-center gap-1 cursor-pointer"
                          title="คลิกเพื่อเปิดหน้าจอนี้"
                        >
                          <span>เปิดดูหน้านี้</span>
                          <ExternalLink className="w-3 h-3" />
                        </button>
                      )}
                    </div>

                    <div className={`p-3 rounded-lg border flex items-center gap-2.5 ${viewMeta.bg}`}>
                      <ViewIcon className="w-4 h-4 shrink-0" />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold truncate">
                          {itemUser.viewTitle || viewMeta.label}
                        </p>
                        <p className="text-[10px] opacity-80 truncate font-mono">
                          {itemUser.currentView || 'overview'}
                        </p>
                      </div>
                    </div>

                    {itemUser.activeDetails && (
                      <div className="p-2.5 bg-[var(--bg-elevated)] rounded-lg border border-[var(--border-light)] text-xs">
                        <p className="text-[11px] text-[var(--text-secondary)] leading-snug">
                          <strong className="font-medium text-[var(--text-primary)]">กิจกรรม:</strong> {itemUser.activeDetails}
                        </p>
                      </div>
                    )}
                  </div>
                </div>

                {/* Footer Metadata: Device, IP, Timestamps & Actions */}
                <div className="mt-4 pt-3 border-t border-[var(--border-light)] text-[11px] text-[var(--text-muted)] space-y-2.5">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-1.5 truncate">
                      {getDeviceIcon(itemUser.device)}
                      <span className="truncate text-[11px]">{itemUser.browser || 'Web Browser'}</span>
                      {displayIp && (
                        <span className="text-[10px] font-mono tabular-nums bg-[var(--bg-elevated)] px-1.5 py-0.5 rounded text-[var(--text-secondary)] border border-[var(--border-light)]">
                          {displayIp}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1 font-mono tabular-nums text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                      <Clock className="w-3 h-3" />
                      <span>{formatTimeAgo(itemUser.lastActive)}</span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] pt-1">
                    <span className="font-mono tabular-nums">
                      {displayLoginTime ? `เข้าสู่ระบบ: ${formatLoginTime(displayLoginTime)}` : 'เซสชันต่อเนื่อง'}
                    </span>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setMessageTarget(itemUser)}
                        className="h-7 px-2.5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-light)] hover:border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer inline-flex items-center gap-1"
                        title="ส่งข้อความแจ้งเตือนด่วนถึงผู้ใช้"
                      >
                        <MessageSquare className="w-3 h-3" />
                        <span>แจ้งเตือน</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setInspectUser(itemUser)}
                        className="h-7 px-2.5 rounded-md bg-[var(--primary-color)] hover:bg-[var(--primary-hover)] text-[var(--primary-foreground)] font-medium transition-colors cursor-pointer inline-flex items-center gap-1"
                        title="ตรวจสอบรายละเอียดเซสชันเชิงลึก"
                      >
                        <Info className="w-3 h-3" />
                        <span>ตรวจสอบ</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Inspect User Modal */}
      {inspectUser && (() => {
        const userIsSelf = isSelf(inspectUser);
        const userIsIdle = (inspectUser.status || 'active') === 'idle' || (now - inspectUser.lastActive > 60000);
        const viewMeta = getViewMeta(inspectUser.currentView);
        const ViewIcon = viewMeta.icon;
        const displayIp = inspectUser.ipAddress || inspectUser.ip || '127.0.0.1';
        const displayLoginTime = inspectUser.loginTime || inspectUser.loginAt;

        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 md:p-6 bg-black/70 backdrop-blur-sm animate-fade-in"
            onClick={(e) => {
              if (e.target === e.currentTarget) setInspectUser(null);
            }}
          >
            <div className="bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] max-w-2xl w-full relative overflow-hidden flex flex-col max-h-[92dvh] sm:max-h-[88vh] animate-scale-in opacity-100 z-10">
              {/* Modal Header */}
              <div className="px-5 py-4 border-b border-[var(--border-light)] flex items-center justify-between gap-3 shrink-0 bg-[var(--bg-elevated)]">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-[var(--bg-card)] text-emerald-600 dark:text-emerald-400 border border-[var(--border-light)] flex items-center justify-center shrink-0">
                    <Radio className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-base font-semibold text-[var(--text-primary)] truncate">
                        ข้อมูลเซสชันและการใช้งานสด
                      </h3>
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium border shrink-0 ${
                        userIsIdle
                          ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20'
                          : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'
                      }`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${userIsIdle ? 'bg-amber-500' : 'bg-emerald-500'}`} />
                        {userIsIdle ? 'พักหน้าจอ (Idle)' : 'ทำงานสด (Live)'}
                      </span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setInspectUser(null)}
                  className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-card)] transition-colors cursor-pointer shrink-0"
                  aria-label="ปิดหน้าต่าง"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Modal Body - Scrollable */}
              <div className="p-5 overflow-y-auto space-y-5 flex-1 custom-scrollbar bg-[var(--bg-card)]">
                {/* 1. User Identity & Profile Banner */}
                <div className="p-4 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-light)]">
                  <div className="flex flex-col sm:flex-row items-center sm:items-start gap-4">
                    <div className="relative shrink-0">
                      {inspectUser.avatar ? (
                        <img
                          src={inspectUser.avatar}
                          alt={inspectUser.fullName || inspectUser.username}
                          className="w-14 h-14 rounded-lg object-cover border border-[var(--border-light)]"
                        />
                      ) : (
                        <div className="w-14 h-14 rounded-lg bg-[var(--bg-card)] border border-[var(--border-light)] text-[var(--text-primary)] font-mono font-semibold flex items-center justify-center text-base">
                          {(inspectUser.fullName || inspectUser.username || 'U').substring(0, 2).toUpperCase()}
                        </div>
                      )}
                      <span
                        className={`absolute -bottom-1 -right-1 h-3.5 w-3.5 rounded-full border-2 border-[var(--bg-elevated)] ${
                          userIsIdle ? 'bg-amber-400' : 'bg-emerald-500'
                        }`}
                      />
                    </div>

                    <div className="min-w-0 text-center sm:text-left flex-1 space-y-1.5">
                      <div className="flex items-center justify-center sm:justify-start gap-2 flex-wrap">
                        <h4 className="text-base font-semibold text-[var(--text-primary)]">
                          {inspectUser.fullName || inspectUser.username}
                        </h4>
                        {userIsSelf && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-[var(--primary-color)] text-[var(--primary-foreground)]">
                            คุณ
                          </span>
                        )}
                        {getRoleBadge(inspectUser.role)}
                      </div>

                      <div className="flex items-center justify-center sm:justify-start gap-2 flex-wrap text-xs text-[var(--text-secondary)] font-mono">
                        <span>@{inspectUser.username}</span>
                        <span aria-hidden="true">·</span>
                        <span className="text-emerald-600 dark:text-emerald-400 font-sans font-medium">
                          {getOnlineDuration(displayLoginTime)}
                        </span>
                      </div>

                      <div className="pt-0.5 flex items-center justify-center sm:justify-start gap-3 flex-wrap text-xs text-[var(--text-secondary)]">
                        <span className="inline-flex items-center gap-1.5">
                          <Briefcase className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                          <span>{inspectUser.position || 'เจ้าหน้าที่'}</span>
                        </span>
                        <span className="hidden sm:inline text-[var(--text-muted)]" aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1.5">
                          <Building2 className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                          <span>{inspectUser.department || 'สำนักงาน ปภ. จังหวัดระยอง'}</span>
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* 2. Active Screen & Real-time Task */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[var(--text-secondary)] flex items-center gap-1.5">
                      <Eye className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                      หน้าจอและกิจกรรมที่เปิดใช้งานสด
                    </span>
                    <span className="text-[11px] font-mono tabular-nums text-[var(--text-muted)]">
                      {formatTimeAgo(inspectUser.lastActive)}
                    </span>
                  </div>

                  <div className="p-4 rounded-[10px] border border-[var(--border-light)] bg-[var(--bg-elevated)]">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-lg bg-[var(--bg-card)] text-[var(--text-primary)] border border-[var(--border-light)] flex items-center justify-center shrink-0">
                          <ViewIcon className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h5 className="text-sm font-semibold text-[var(--text-primary)] truncate">
                              {inspectUser.viewTitle || viewMeta.label}
                            </h5>
                            <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-[var(--bg-card)] border border-[var(--border-light)] text-[var(--text-muted)]">
                              {inspectUser.currentView || 'overview'}
                            </span>
                          </div>

                          <p className="text-xs mt-1 leading-relaxed text-[var(--text-secondary)]">
                            {inspectUser.activeDetails || 'กำลังปฏิบัติงานและเปิดดูข้อมูลในโมดูลนี้'}
                          </p>

                          {inspectUser.documentId && (
                            <div className="mt-2 inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-mono bg-[var(--bg-card)] text-[var(--text-primary)] border border-[var(--border-light)]">
                              <Hash className="w-3 h-3 text-[var(--text-muted)]" />
                              <span>เอกสาร: {inspectUser.documentId}</span>
                            </div>
                          )}
                        </div>
                      </div>

                      {onNavigateTab && (
                        <button
                          type="button"
                          onClick={() => handleJumpToScreen(inspectUser.currentView)}
                          className="h-8 px-3 bg-[var(--primary-color)] hover:bg-[var(--primary-hover)] text-[var(--primary-foreground)] rounded-lg text-xs font-medium transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap"
                          title="เปิดไปยังหน้าจอนี้เพื่อดูข้อมูลร่วมกัน"
                        >
                          <span>ไปยังหน้านี้</span>
                          <ExternalLink className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* 3. Session & Telemetry Matrix */}
                <div className="space-y-2">
                  <span className="text-xs font-medium text-[var(--text-secondary)] flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                    ข้อมูลเซสชันและการเชื่อมต่อ
                  </span>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="p-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-light)] flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <span className="text-[11px] text-[var(--text-muted)] block">ที่อยู่ IP Address</span>
                        <span className="font-mono tabular-nums font-semibold text-[var(--text-primary)] text-xs sm:text-sm truncate block mt-0.5">
                          {displayIp}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCopyText(displayIp, 'ip')}
                        className="h-8 px-2.5 rounded-lg text-xs font-medium bg-[var(--bg-card)] hover:border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-light)] transition-colors cursor-pointer inline-flex items-center gap-1 shrink-0"
                        title="คลิกเพื่อคัดลอก IP Address"
                      >
                        {copiedText === 'ip' ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-500" />
                            <span className="text-emerald-600 dark:text-emerald-400 text-[11px]">คัดลอกแล้ว</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span className="text-[11px]">คัดลอก</span>
                          </>
                        )}
                      </button>
                    </div>

                    <div className="p-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-light)] flex items-center gap-3">
                      <div className="w-8 h-8 rounded-lg bg-[var(--bg-card)] text-[var(--text-secondary)] flex items-center justify-center shrink-0 border border-[var(--border-light)]">
                        {getDeviceIcon(inspectUser.device)}
                      </div>
                      <div className="min-w-0">
                        <span className="text-[11px] text-[var(--text-muted)] block">อุปกรณ์ที่ใช้งาน</span>
                        <p className="font-medium text-[var(--text-primary)] text-xs sm:text-sm truncate mt-0.5">
                          {inspectUser.device || 'คอมพิวเตอร์ (Desktop)'}
                        </p>
                      </div>
                    </div>

                    <div className="p-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-light)] flex items-center gap-3">
                      <div className="w-8 h-8 rounded-lg bg-[var(--bg-card)] text-[var(--text-secondary)] flex items-center justify-center shrink-0 border border-[var(--border-light)]">
                        <Globe className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <span className="text-[11px] text-[var(--text-muted)] block">เว็บเบราว์เซอร์</span>
                        <p className="font-medium text-[var(--text-primary)] text-xs sm:text-sm truncate mt-0.5">
                          {inspectUser.browser || 'Google Chrome'}
                        </p>
                      </div>
                    </div>

                    <div className="p-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-light)] flex items-center gap-3">
                      <div className="w-8 h-8 rounded-lg bg-[var(--bg-card)] text-[var(--text-secondary)] flex items-center justify-center shrink-0 border border-[var(--border-light)]">
                        <Clock className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <span className="text-[11px] text-[var(--text-muted)] block">เวลาเข้าสู่ระบบ</span>
                        <p className="font-mono tabular-nums font-medium text-[var(--text-primary)] text-xs sm:text-sm truncate mt-0.5">
                          {formatLoginTime(displayLoginTime)}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Modal Footer Controls */}
              <div className="px-5 py-3.5 bg-[var(--bg-elevated)] border-t border-[var(--border-light)] flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-2.5 shrink-0">
                <div>
                  {!userIsSelf ? (
                    <button
                      type="button"
                      onClick={() => handleTerminateSession(inspectUser)}
                      className="h-9 w-full sm:w-auto px-3.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/15 text-rose-600 dark:text-rose-400 font-medium text-xs transition-colors border border-rose-500/20 cursor-pointer inline-flex items-center justify-center gap-1.5"
                      title="ตัดการเชื่อมต่อเซสชันของผู้ใช้นี้ทันที"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>ตัดการเชื่อมต่อเซสชัน</span>
                    </button>
                  ) : (
                    <div className="text-xs text-[var(--text-secondary)] flex items-center justify-center sm:justify-start gap-1.5 py-1">
                      <span className="w-2 h-2 rounded-full bg-emerald-500" />
                      <span>เซสชันปัจจุบันของคุณ</span>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const target = inspectUser;
                      setInspectUser(null);
                      setMessageTarget(target);
                    }}
                    className="h-9 flex-1 sm:flex-initial px-4 rounded-lg bg-[var(--primary-color)] hover:bg-[var(--primary-hover)] text-[var(--primary-foreground)] font-medium text-xs transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    <span>ส่งข้อความแจ้งเตือน</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setInspectUser(null)}
                    className="h-9 px-4 rounded-lg bg-[var(--bg-card)] border border-[var(--border-light)] hover:border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] font-medium text-xs transition-colors cursor-pointer"
                  >
                    ปิด
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Send Flash Message Modal */}
      {messageTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/70 backdrop-blur-sm animate-fade-in"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMessageTarget(null);
          }}
        >
          <div className="bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] max-w-md w-full p-5 space-y-4 relative overflow-hidden animate-scale-in opacity-100 z-10">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-light)]">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-light)] text-[var(--text-primary)] flex items-center justify-center">
                  <MessageSquare className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">ส่งข้อความแจ้งเตือนด่วน</h3>
                  <p className="text-xs text-[var(--text-muted)]">ถึง: {messageTarget.fullName || messageTarget.username}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMessageTarget(null)}
                className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
                aria-label="ปิดหน้าต่าง"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {messageAlert && (
              <div className={`p-3 rounded-lg text-xs font-medium border ${
                messageAlert.type === 'success'
                  ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'
                  : 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20'
              }`}>
                {messageAlert.text}
              </div>
            )}

            <form onSubmit={handleSendFlashMessage} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[var(--text-secondary)] block">ข้อความแจ้งเตือนด่วน:</label>
                <textarea
                  rows={3}
                  value={flashMessageText}
                  onChange={(e) => setFlashMessageText(e.target.value)}
                  placeholder="เช่น กรุณาตรวจสอบเอกสารเกษียนด่วนที่สุด หรือ มีการประชุมด่วนเวลา 14:00 น."
                  className="w-full p-3 bg-[var(--bg-elevated)] border border-[var(--border-light)] rounded-lg text-xs sm:text-sm focus:outline-none focus:border-[var(--border-strong)] text-[var(--text-primary)] transition-colors"
                  required
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--border-light)]">
                <button
                  type="button"
                  onClick={() => setMessageTarget(null)}
                  className="h-9 px-4 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-light)] hover:border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] font-medium text-xs transition-colors cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={isSendingMessage || !flashMessageText.trim()}
                  className="h-9 px-4 bg-[var(--primary-color)] hover:bg-[var(--primary-hover)] text-[var(--primary-foreground)] rounded-lg text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
                >
                  {isSendingMessage ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>กำลังส่ง...</span>
                    </>
                  ) : (
                    <>
                      <Send className="w-3.5 h-3.5" />
                      <span>ส่งข้อความ</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
