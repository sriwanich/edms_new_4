import React, { useState, useEffect, useMemo, Suspense } from 'react';
import { Menu, X, CheckCheck, LayoutDashboard, Bot, Inbox, FileText, Bell, User, LogOut, Search, Send, FolderArchive, Settings as SettingsIcon, Sun, Moon, Monitor, FileSpreadsheet, FolderOpen, ShieldCheck, Key, Briefcase, AlertTriangle, Trash2, Building2, Camera, Download, GitMerge, Pin, ShieldAlert, Lock, Workflow, BarChart3, ClipboardCheck, RefreshCw, History } from 'lucide-react';

import { DocumentItem, DocType } from '../types';
import Overview from './views/Overview';
import VersionBadge from './VersionBadge';
import ScheduleFooter from './ScheduleFooter';
import { LoadingIndicator } from './LoadingIndicator';
import { lazyWithRetry } from '../utils/lazyWithRetry';

// Lazy-loaded heavy modals on demand to drastically minimize dashboard bundle size
const DocumentFormModal = lazyWithRetry(() => import('./DocumentModal'));
const DocumentDetailModal = lazyWithRetry(() => import('./DocumentDetailModal'));

const DocumentList = lazyWithRetry(() => import('./views/DocumentList'));
const Settings = lazyWithRetry(() => import('./views/Settings'));
const LogsView = lazyWithRetry(() => import('./views/LogsView'));
const AdminDocsView = lazyWithRetry(() => import('./views/AdminDocsView'));
const FoldersView = lazyWithRetry(() => import('./views/FoldersView'));
const NotificationsView = lazyWithRetry(() => import('./views/NotificationsView'));
const RecycleBinView = lazyWithRetry(() => import('./views/RecycleBinView'));
const WorkflowSlaView = lazyWithRetry(() => import('./views/WorkflowSlaView'));
const SurveyManagementView = lazyWithRetry(() => import('./views/SurveyManagementView').then(m => ({ default: m.SurveyManagementView })));
import { ThemeMode } from '../App';
import { parseEnabledFeatures, DEFAULT_ENABLED_FEATURES } from '../utils/featureFlags';
import { useRealtimeSync } from '../utils/realtimeSync';
import { useConfirm } from '../context/ConfirmContext';

export default function Dashboard({ onLogout, theme, setTheme, user, isSystemDark, isEmbedded = false, isUnifiedShell = false }: { onLogout: () => void, theme: ThemeMode, setTheme: (mode: ThemeMode) => void, user: any, isSystemDark?: boolean, isEmbedded?: boolean, isUnifiedShell?: boolean }) {
  const isIntegratedShell = isUnifiedShell || isEmbedded;
  const { confirm } = useConfirm();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(() => {
    return localStorage.getItem('edms_sidebar_collapsed') === 'true';
  });

  const toggleSidebar = () => {
    const nextState = !isSidebarCollapsed;
    setIsSidebarCollapsed(nextState);
    localStorage.setItem('edms_sidebar_collapsed', String(nextState));
  };

  const [activeTab, setActiveTab] = useState(() => {
    if (typeof window !== 'undefined') {
      const qTab = new URLSearchParams(window.location.search).get('tab');
      if (qTab && /^[a-z0-9_]+$/i.test(qTab)) return qTab;
    }
    return 'overview';
  });
  const [favActiveTab, setFavActiveTab] = useState<'inbox' | 'outbox' | 'admin'>('inbox');
  const [visitedTabs, setVisitedTabs] = useState<Set<string>>(() => new Set([activeTab]));

  useEffect(() => {
    setVisitedTabs(prev => {
      if (prev.has(activeTab)) return prev;
      const next = new Set(prev);
      next.add(activeTab);
      return next;
    });
  }, [activeTab]);

  useEffect(() => {
    if (!isUnifiedShell || typeof window === 'undefined') return;
    try {
      const url = new URL(window.location.href);
      const curTab = url.searchParams.get('tab') || 'overview';
      if (activeTab === 'overview') {
        if (url.searchParams.has('tab')) {
          url.searchParams.delete('tab');
          window.history.replaceState(null, '', url.pathname + url.search + url.hash);
        }
      } else if (curTab !== activeTab) {
        url.searchParams.set('tab', activeTab);
        window.history.replaceState(null, '', url.pathname + url.search + url.hash);
      }
    } catch (_) {}
  }, [isUnifiedShell, activeTab]);

  const [settingsSubTab, setSettingsSubTab] = useState<string>('system');
  const [isUserActive, setIsUserActive] = useState<boolean>(true);

  // User activity & idle state tracking for real-time presence
  useEffect(() => {
    let idleTimer: any = null;

    const resetIdle = () => {
      setIsUserActive(true);
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        setIsUserActive(false);
      }, 60000); // 1 minute of no interaction marks as idle
    };

    const events = ['mousedown', 'mousemove', 'keydown', 'touchstart', 'scroll'];
    events.forEach(ev => window.addEventListener(ev, resetIdle, { passive: true }));
    resetIdle();

    return () => {
      clearTimeout(idleTimer);
      events.forEach(ev => window.removeEventListener(ev, resetIdle));
    };
  }, []);

  // Feature flags control from settings
  const [enabledFeatures, setEnabledFeatures] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem('moi_settings');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && parsed.enabledFeatures) {
          return parseEnabledFeatures(parsed.enabledFeatures);
        }
      }
    } catch (e) {
      console.error('Error loading initial enabledFeatures:', e);
    }
    return { ...DEFAULT_ENABLED_FEATURES };
  });

  // Redirect to first enabled tab if active tab gets disabled
  useEffect(() => {
    const isCurrentTabEnabled = enabledFeatures[activeTab] !== false || activeTab === 'settings' || activeTab === 'notifications';
    if (!isCurrentTabEnabled) {
      const firstEnabledItem = navItems.find(item => enabledFeatures[item.id] !== false);
      if (firstEnabledItem) {
        setActiveTab(firstEnabledItem.id);
      }
    }
  }, [enabledFeatures, activeTab]);

  const [currentUser, setCurrentUser] = useState(user);
  const [isProfileDropdownOpen, setIsProfileDropdownOpen] = useState(false);
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  const [positionsList, setPositionsList] = useState<any[]>([
    { id: 1, name: 'หัวหน้าสำนักงานป้องกันและบรรเทาสาธารณภัยจังหวัด', description: 'ผู้บริหารระดับสูงประจำสำนักงาน ปภ.จังหวัด' },
    { id: 2, name: 'นักวิเคราะห์นโยบายและแผนชำนาญการพิเศษ', description: 'หัวหน้ากลุ่มงาน/ฝ่ายยุทธศาสตร์และการจัดการ' },
    { id: 3, name: 'นักวิเคราะห์นโยบายและแผนชำนาญการ', description: 'ฝ่ายยุทธศาสตร์และการจัดการ' },
    { id: 4, name: 'เจ้าพนักงานป้องกันและบรรเทาสาธารณภัยชำนาญงาน', description: 'ฝ่ายป้องกันและปฏิบัติการ' },
    { id: 5, name: 'เจ้าพนักงานป้องกันและบรรเทาสาธารณภัยปฏิบัติงาน', description: 'ฝ่ายป้องกันและปฏิบัติการ' },
    { id: 6, name: 'เจ้าพนักงานสงเคราะห์ผู้ประสบภัยชำนาญงาน', description: 'ฝ่ายสงเคราะห์ผู้ประสบภัย' },
    { id: 7, name: 'เจ้าพนักงานการเงินและบัญชีชำนาญงาน', description: 'ฝ่ายยุทธศาสตร์และการจัดการ' },
    { id: 8, name: 'เจ้าพนักงานธุรการชำนาญงาน', description: 'ฝ่ายยุทธศาสตร์และการจัดการ' },
    { id: 9, name: 'นายช่างเครื่องกลชำนาญงาน', description: 'ฝ่ายป้องกันและปฏิบัติการ' }
  ]);
  const [departmentsList, setDepartmentsList] = useState<any[]>([
    { id: 1, name: 'ฝ่ายยุทธศาสตร์และการจัดการ', description: 'งานธุรการ สารบรรณ การเงิน พัสดุ นโยบาย แผนงาน และยุทธศาสตร์' },
    { id: 2, name: 'ฝ่ายป้องกันและปฏิบัติการ', description: 'งานป้องกันและบรรเทาสาธารณภัย กู้ภัย การฝึกซ้อม และการเผชิญเหตุ' },
    { id: 3, name: 'ฝ่ายสงเคราะห์ผู้ประสบภัย', description: 'งานช่วยเหลือ เยียวยา และฟื้นฟูผู้ประสบสาธารณภัย' }
  ]);
  const [rolePermissions, setRolePermissions] = useState<any[]>([]);
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [profileFeedback, setProfileFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [dashboardToast, setDashboardToast] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  const showToast = (message: string, type: 'success' | 'error' | 'info' = 'info') => {
    setDashboardToast({ message, type });
    setTimeout(() => {
      setDashboardToast(prev => (prev?.message === message ? null : prev));
    }, 4500);
  };
  const [profileForm, setProfileForm] = useState({
    firstName: user?.firstName || '',
    lastName: user?.lastName || '',
    position: user?.position || '',
    department: user?.department || '',
    emailNotifications: user?.emailNotifications !== undefined ? user.emailNotifications : true,
    currentPassword: '',
    password: '',
    confirmPassword: '',
    avatar: user?.avatar || ''
  });

  useEffect(() => {
    setCurrentUser(user);
    setProfileForm({
      firstName: user?.firstName || '',
      lastName: user?.lastName || '',
      position: user?.position || '',
      department: user?.department || '',
      emailNotifications: user?.emailNotifications !== undefined ? user.emailNotifications : true,
      currentPassword: '',
      password: '',
      confirmPassword: '',
      avatar: user?.avatar || ''
    });
  }, [user]);

  const fetchMeta = async () => {
    try {
      const results = await Promise.allSettled([
        fetch('/api/positions').then(async res => res.ok ? res.json() : null),
        fetch('/api/departments').then(async res => res.ok ? res.json() : null),
        fetch(`/api/role-permissions?t=${Date.now()}`, { cache: 'no-store' }).then(async res => res.ok ? res.json() : null)
      ]);

      if (results[0].status === 'fulfilled' && Array.isArray(results[0].value) && results[0].value.length > 0) {
        setPositionsList(results[0].value);
      }
      if (results[1].status === 'fulfilled' && Array.isArray(results[1].value) && results[1].value.length > 0) {
        setDepartmentsList(results[1].value);
      }
      if (results[2].status === 'fulfilled' && Array.isArray(results[2].value) && results[2].value.length > 0) {
        setRolePermissions(results[2].value);
      }
    } catch (err) {
      console.warn('Meta lists fetch fallback active:', err);
    }
  };

  useEffect(() => {
    fetchMeta();
  }, []);

  const getLogoSrc = (url: string | null | undefined) => {
    if (!url || typeof url !== 'string' || url.trim() === '' || url === 'null' || url === 'undefined') {
      return 'https://upload.wikimedia.org/wikipedia/commons/0/0a/Seal_Rayong_Province.png';
    }
    if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('data:')) {
      return url;
    }
    return url.startsWith('/') ? url : `/${url}`;
  };

  const hasPermission = (key: string): boolean => {
    if (!currentUser?.role) return false;

    // Hardcoded minimums to prevent lockout
    if (currentUser.role === 'admin' && (key === 'system_settings' || key === 'manage_users')) {
      return true;
    }

    // Strict constraint: Moderator is never allowed to access or use manage_users
    if (currentUser.role === 'moderator' && key === 'manage_users') {
      return false;
    }

    // Fall back to role-based permission
    const perm = rolePermissions.find(p => p.role === currentUser.role && p.permission_key === key);
    if (perm) {
      return perm.is_allowed === 1 || perm.is_allowed === true;
    }
    
    // Automatic role-based fallbacks if not configured in DB yet
    if (currentUser.role === 'admin') return true;
    if (currentUser.role === 'moderator') {
      return [
        'view_all_docs', 'create_docs', 'edit_all_docs', 'delete_docs', 'approve_docs', 'export_docs',
        'admin_docs', 'ai_assistant', 'surveys',
        'digital_folders', 'workflow_sla', 'recycle_bin'
      ].includes(key);
    }
    if (currentUser.role === 'user') {
      return [
        'create_docs', 'export_docs', 'admin_docs', 'ai_assistant',
        'surveys', 'digital_folders', 'workflow_sla'
      ].includes(key);
    }
    return false;
  };

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      const formData = new FormData();
      const username = currentUser?.username || 'user';
      formData.append('subfolder', 'avatars');
      formData.append('uploadedBy', username);
      formData.append('files', file);

      try {
        const res = await fetch(`/api/upload?subfolder=avatars&uploadedBy=${encodeURIComponent(username)}`, {
          method: 'POST',
          body: formData
        });
        if (res.ok) {
          const data = await res.json();
          if (data.files && data.files.length > 0) {
            setProfileForm(prev => ({ ...prev, avatar: data.files[0].url }));
            setProfileFeedback(null);
          }
        } else {
          setProfileFeedback({ type: 'error', message: 'ไม่สามารถอัปโหลดรูปโปรไฟล์ได้' });
        }
      } catch (err) {
        console.error('Error uploading avatar:', err);
        setProfileFeedback({ type: 'error', message: 'เกิดข้อผิดพลาดในการเชื่อมต่อเพื่ออัปโหลด' });
      }
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileFeedback(null);

    const confirmed = await confirm({
      title: 'ยืนยันการบันทึกข้อมูลส่วนตัว',
      message: 'คุณต้องการบันทึกการตั้งค่าโปรไฟล์สารบรรณใช่หรือไม่?',
      type: 'edit',
      confirmText: 'ยืนยันการบันทึก',
      cancelText: 'ยกเลิก'
    });
    if (!confirmed) return;

    setIsSavingProfile(true);
    try {
      const payload = {
        currentUserId: currentUser?.id,
        department: profileForm.department,
        emailNotifications: profileForm.emailNotifications,
        avatar: profileForm.avatar,
        updatedBy: `${currentUser?.firstName || profileForm.firstName} ${currentUser?.lastName || profileForm.lastName}`.trim()
      };
      const res = await fetch(`/api/users/${currentUser?.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        const updated = {
          ...currentUser,
          department: profileForm.department,
          emailNotifications: profileForm.emailNotifications,
          avatar: profileForm.avatar
        };
        setCurrentUser(updated);
        localStorage.setItem('edms_user_data', JSON.stringify(updated));
        showToast('บันทึกการตั้งค่าโปรไฟล์เรียบร้อยแล้ว', 'success');
        setProfileFeedback(null);
        setIsProfileModalOpen(false);
      } else {
        const errData = await res.json().catch(() => ({}));
        setProfileFeedback({ type: 'error', message: errData.error || 'ไม่สามารถบันทึกโปรไฟล์ได้' });
      }
    } catch (err) {
      console.error('Error saving profile:', err);
      setProfileFeedback({ type: 'error', message: 'เกิดข้อผิดพลาดในการเชื่อมต่อ' });
    } finally {
      setIsSavingProfile(false);
    }
  };
  
  const [inboxDocs, setInboxDocs] = useState<DocumentItem[]>([]);
  const [outboxDocs, setOutboxDocs] = useState<DocumentItem[]>([]);
  const [adminDocs, setAdminDocs] = useState<DocumentItem[]>([]);
  const [recycleBinCount, setRecycleBinCount] = useState(0);

  const [hasInboxLoaded, setHasInboxLoaded] = useState(false);
  const [hasOutboxLoaded, setHasOutboxLoaded] = useState(false);
  const [hasAdminLoaded, setHasAdminLoaded] = useState(false);

  const [createDocType, setCreateDocType] = useState<DocType>('inbox');

  const documents = [...inboxDocs, ...outboxDocs, ...adminDocs];

  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [selectedDoc, setSelectedDoc] = useState<DocumentItem | null>(null);
  const [docToEdit, setDocToEdit] = useState<DocumentItem | null>(null);

  const [isNotificationOpen, setIsNotificationOpen] = useState(false);
  const [dropdownFilter, setDropdownFilter] = useState<'unread' | 'all'>('unread');
  const [notifications, setNotifications] = useState<any[]>([]);
  const [dismissedIds, setDismissedIds] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('dismissed_notifications') || '[]');
    } catch {
      return [];
    }
  });

  // Real-time active user presence reporting with current page, view title, and activity details
  useEffect(() => {
    if (!currentUser) return;

    const computeActivityInfo = () => {
      let viewTitle = 'ภาพรวมระบบ (Overview)';
      let activeDetails = 'กำลังดูแดชบอร์ดภาพรวมและสถิติเอกสาร';

      switch (activeTab) {
        case 'overview':
          viewTitle = 'ภาพรวมระบบ (Overview)';
          activeDetails = 'กำลังดูสถิติและสถานะเอกสารภาพรวม';
          break;
        case 'inbox':
          viewTitle = 'ทะเบียนหนังสือรับ (Inbox)';
          activeDetails = selectedDoc 
            ? `กำลังเปิดอ่านหนังสือรับ: ${selectedDoc.docNumber || selectedDoc.title || 'เอกสาร'}`
            : isCreateModalOpen 
              ? 'กำลังลงทะเบียนหนังสือรับเข้าใหม่' 
              : 'กำลังตรวจสอบรายการหนังสือรับเข้า';
          break;
        case 'outbox':
          viewTitle = 'ทะเบียนหนังสือส่ง (Outbox)';
          activeDetails = selectedDoc 
            ? `กำลังเปิดอ่านหนังสือส่ง: ${selectedDoc.docNumber || selectedDoc.title || 'เอกสาร'}`
            : isCreateModalOpen 
              ? 'กำลังออกเลขหนังสือส่งออกใหม่' 
              : 'กำลังตรวจสอบรายการหนังสือส่งออก';
          break;
        case 'admin_docs':
          viewTitle = 'ระบบงานธุรการ (Admin Docs)';
          activeDetails = selectedDoc
            ? `กำลังดูเอกสารธุรการ: ${selectedDoc.docNumber || selectedDoc.title || 'เอกสาร'}`
            : 'กำลังจัดการงานสารบรรณกลางและงานธุรการ';
          break;
        case 'favorites':
          viewTitle = 'เอกสารสำคัญปักหมุด (Favorites)';
          activeDetails = 'กำลังดูรายการเอกสารสำคัญที่ติดดาว';
          break;
        case 'folders':
          viewTitle = 'แฟ้มเอกสารดิจิทัล (Folders)';
          activeDetails = 'กำลังเปิดดูและสืบค้นแฟ้มจัดเก็บเอกสาร';
          break;
        case 'workflow_sla':
          viewTitle = 'ผังการเดินเอกสาร & SLA';
          activeDetails = 'กำลังติดตามเส้นทางหนังสือและระยะเวลา SLA';
          break;
        case 'surveys':
          viewTitle = 'แบบสำรวจประเมินผลและแบบตอบรับดิจิทัล';
          activeDetails = 'กำลังจัดการแบบสำรวจและวิเคราะห์ผลตอบรับ';
          break;
        case 'ai_assistant':
          viewTitle = 'ผู้ช่วย AI Smart Assistant';
          activeDetails = 'กำลังปรึกษาผู้ช่วย AI และประมวลผลข้อความ';
          break;
        case 'logs':
          viewTitle = 'บันทึกประวัติสารบรรณ (Saraban Logs)';
          activeDetails = 'กำลังตรวจสอบบันทึกการใช้งานงานสารบรรณ';
          break;
        case 'recycle_bin':
          viewTitle = 'คลังกู้คืนเอกสาร (Recycle Bin)';
          activeDetails = 'กำลังตรวจสอบและกู้คืนเอกสารราชการที่ถูกลบ';
          break;
        case 'settings':
          if (settingsSubTab === 'permissions') {
            viewTitle = 'กำหนดสิทธิ์งานสารบรรณ (Permissions Matrix)';
            activeDetails = 'กำลังกำหนดสิทธิ์การเข้าถึงโมดูลสารบรรณ';
          } else if (settingsSubTab === 'system_doc') {
            viewTitle = 'ตั้งค่าปี พ.ศ. และเลขหนังสือสารบรรณ';
            activeDetails = 'กำลังตั้งค่ารูปแบบเลขหนังสือและหมวดแฟ้ม';
          } else {
            viewTitle = 'ตั้งค่าโมดูลสารบรรณ';
            activeDetails = 'กำลังจัดการตราครุฑและค่าเฉพาะสารบรรณ';
          }
          break;
        default:
          viewTitle = activeTab;
          activeDetails = 'กำลังใช้งานระบบ';
      }

      return { viewTitle, activeDetails };
    };

    const sendPresenceUpdate = async () => {
      try {
        const { viewTitle, activeDetails } = computeActivityInfo();
        const currentViewVal = activeTab === 'settings'
          ? `settings_${settingsSubTab}`
          : activeTab;

        const payload = {
          userId: currentUser.id || currentUser.username,
          username: currentUser.username,
          fullName: `${currentUser.firstName || ''} ${currentUser.lastName || ''}`.trim(),
          position: currentUser.position || '',
          department: currentUser.department || '',
          departmentId: currentUser.departmentId,
          role: currentUser.role || 'user',
          avatar: currentUser.avatar || '',
          currentView: currentViewVal,
          viewTitle,
          activeDetails,
          documentId: selectedDoc?.id || undefined,
          status: (document.visibilityState === 'visible' && isUserActive) ? 'active' : 'idle'
        };
        await fetch('/api/user-presence', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
      } catch (_) {}
    };

    sendPresenceUpdate();

    const interval = setInterval(sendPresenceUpdate, 15000);

    const handleVisibility = () => {
      sendPresenceUpdate();
    };

    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [currentUser, activeTab, settingsSubTab, isUserActive, selectedDoc, isCreateModalOpen]);

  useEffect(() => {
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === 'dismissed_notifications') {
        try {
          setDismissedIds(JSON.parse(e.newValue || '[]'));
        } catch {}
      }
      if (e.key === 'read_notifications') {
        try {
          const readIds = JSON.parse(e.newValue || '[]');
          setNotifications(prev => prev.map(n => ({ ...n, read: readIds.includes(n.id) })));
        } catch {}
      }
    };
    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, []);

  const visibleNotifications = useMemo(() => {
    return notifications.filter(n => !dismissedIds.includes(n.id));
  }, [notifications, dismissedIds]);

  const unreadNotifications = useMemo(() => {
    return visibleNotifications.filter(n => !n.read);
  }, [visibleNotifications]);

  const unreadCount = unreadNotifications.length;

  const handleDismissNotification = (id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setDismissedIds(prev => {
      const updated = prev.includes(id) ? prev : [...prev, id];
      localStorage.setItem('dismissed_notifications', JSON.stringify(updated));
      return updated;
    });
  };

  const handleClearReadNotifications = () => {
    const readItemIds = notifications.filter(n => n.read).map(n => n.id);
    setDismissedIds(prev => {
      const updated = Array.from(new Set([...prev, ...readItemIds]));
      localStorage.setItem('dismissed_notifications', JSON.stringify(updated));
      return updated;
    });
  };

  const handleClearAllNotifications = () => {
    const allIds = notifications.map(n => n.id);
    setDismissedIds(prev => {
      const updated = Array.from(new Set([...prev, ...allIds]));
      localStorage.setItem('dismissed_notifications', JSON.stringify(updated));
      return updated;
    });
  };

  const formatThaiRelativeTime = (dateString: string): string => {
    try {
      const date = new Date(dateString);
      const now = new Date();
      const diffMs = now.getTime() - date.getTime();
      if (diffMs < 0) return 'เมื่อครู่';
      
      const diffMins = Math.floor(diffMs / 60000);
      if (diffMins < 1) return 'เมื่อครู่';
      if (diffMins < 60) return `${diffMins} นาทีที่แล้ว`;
      
      const diffHours = Math.floor(diffMins / 60);
      if (diffHours < 24) return `${diffHours} ชั่วโมงที่แล้ว`;
      
      const diffDays = Math.floor(diffHours / 24);
      if (diffDays === 1) return 'เมื่อวานนี้';
      if (diffDays < 7) return `${diffDays} วันที่แล้ว`;
      
      const monthsThai = [
        'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
        'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'
      ];
      const day = date.getDate();
      const month = monthsThai[date.getMonth()];
      const year = date.getFullYear() + 543;
      const hours = String(date.getHours()).padStart(2, '0');
      const minutes = String(date.getMinutes()).padStart(2, '0');
      
      return `${day} ${month} ${year} ${hours}:${minutes} น.`;
    } catch (e) {
      return dateString;
    }
  };

  const fetchNotifications = async () => {
    try {
      const fullName = currentUser ? `${currentUser.firstName} ${currentUser.lastName}` : '';
      const params = new URLSearchParams({
        department: currentUser?.department || '',
        name: fullName,
        role: currentUser?.role || ''
      });
      const res = await fetch(`/api/notifications?${params.toString()}`);
      if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
        const data = await res.json();
        const readIds = JSON.parse(localStorage.getItem('read_notifications') || '[]');
        const updated = data.map((n: any) => ({
          ...n,
          read: readIds.includes(n.id),
          timeFormatted: formatThaiRelativeTime(n.time)
        }));
        setNotifications(updated);
      }
    } catch (err) {
      console.warn('Warning: Could not fetch notifications (possibly disconnected):', err);
    }
  };


  const markAsRead = (id: string) => {
    const readIds = JSON.parse(localStorage.getItem('read_notifications') || '[]');
    if (!readIds.includes(id)) {
      readIds.push(id);
      localStorage.setItem('read_notifications', JSON.stringify(readIds));
    }
    setNotifications(prev => prev.map(n => n.id === id ? { ...n, read: true } : n));
  };
  
  const markAllAsRead = () => {
    const readIds = JSON.parse(localStorage.getItem('read_notifications') || '[]');
    notifications.forEach(n => {
      if (!readIds.includes(n.id)) {
        readIds.push(n.id);
      }
    });
    localStorage.setItem('read_notifications', JSON.stringify(readIds));
    setNotifications(prev => prev.map(n => ({ ...n, read: true })));
  };

  const handleNotificationClick = (notification: any) => {
    markAsRead(notification.id);
    const doc = documents.find(d => d.id === notification.docId);
    if (doc) {
      setSelectedDoc(doc);
    }
    setIsNotificationOpen(false);
  };

  const [orgName, setOrgName] = useState('สำนักงานป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง');
  const [headerOrgName, setHeaderOrgName] = useState('');
  const [logoUrl, setLogoUrl] = useState('/public/ddpm-logo.svg');
  const [currentYear, setCurrentYear] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('moi_settings');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && parsed.currentYear) {
          return Number(parsed.currentYear);
        }
      }
    } catch (e) {}
    return 2569;
  });

  const isCentralPrivileged = currentUser?.role === 'admin' || currentUser?.role === 'moderator';
  const isCentralUser = isCentralPrivileged;

  const isDocForUserDepartment = (doc: DocumentItem) => {
    const isCentralDoc = !(doc.isCentral === 0 || Number(doc.isCentral) === 0);
    if (isCentralPrivileged) return isCentralDoc;

    if (!currentUser?.department) return false;

    const userDept = currentUser.department.trim();
    const userName = currentUser.username;
    const userFirstName = currentUser.firstName;
    const matchesDept = 
      doc.department === userDept ||
      doc.from === userDept ||
      doc.to === userDept ||
      (doc.createdBy && userName && doc.createdBy === userName) ||
      (doc.assignee && ((userName && doc.assignee.includes(userName)) || (userFirstName && doc.assignee.includes(userFirstName)))) ||
      (doc.forwardedTo && doc.forwardedTo.includes(userDept)) ||
      (doc.departmentReceives && Array.isArray(doc.departmentReceives) && doc.departmentReceives.some(r => r.department === userDept));

    if (isCentralDoc) {
      const matchesForward = doc.forwardedTo && doc.forwardedTo.includes(userDept);
      const matchesReceive = doc.departmentReceives && Array.isArray(doc.departmentReceives) && doc.departmentReceives.some(r => r.department === userDept);
      return Boolean(matchesForward || matchesReceive);
    }

    return Boolean(matchesDept);
  };

  const fetchDocuments = async () => {
    try {
      const queryParams = new URLSearchParams({
        role: currentUser?.role || 'user',
        department: currentUser?.department || '',
        isCentral: isCentralUser ? '1' : '0',
        username: currentUser?.username || ''
      }).toString();
      const res = await fetch(`/api/documents?${queryParams}`);
      if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
        const data = await res.json();
        if (Array.isArray(data)) {
          setInboxDocs(data.filter(d => d.type === 'inbox'));
          setOutboxDocs(data.filter(d => d.type === 'outbox'));
          setAdminDocs(data.filter(d => d.type === 'admin'));
          setHasInboxLoaded(true);
          setHasOutboxLoaded(true);
          setHasAdminLoaded(true);
          return;
        }
      }
      setHasInboxLoaded(true);
      setHasOutboxLoaded(true);
      setHasAdminLoaded(true);
    } catch (err) {
      console.warn('Documents fetch fallback active:', err);
      setHasInboxLoaded(true);
      setHasOutboxLoaded(true);
      setHasAdminLoaded(true);
    }
  };

  const [favorites, setFavorites] = useState<string[]>([]);

  const fetchFavorites = async () => {
    if (!currentUser?.username) return;
    try {
      const res = await fetch(`/api/favorites?username=${encodeURIComponent(currentUser.username)}`);
      if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
        const data = await res.json();
        if (data && Array.isArray(data.favorites)) {
          setFavorites(data.favorites.map((f: any) => f.docId));
        }
      }
    } catch (err) {
      console.warn('Favorites fetch fallback active:', err);
    }
  };

  const handleToggleFavorite = async (doc: DocumentItem) => {
    if (!currentUser?.username) {
      showToast('กรุณาเข้าสู่ระบบเพื่อใช้งานฟังก์ชันนี้', 'error');
      return;
    }
    try {
      const res = await fetch('/api/favorites/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: currentUser.username,
          docId: doc.id,
          docType: doc.type || 'inbox'
        })
      });
      if (res.ok) {
        const data = await res.json();
        if (data.pinned) {
          setFavorites(prev => [...prev, doc.id]);
        } else {
          setFavorites(prev => prev.filter(id => id !== doc.id));
        }
      }
    } catch (err) {
      console.error('Error toggling favorite:', err);
    }
  };

  const fetchRecycleBinCount = async () => {
    try {
      const res = await fetch('/api/recycle-bin');
      if (res.ok) {
        const data = await res.json();
        if (data && Array.isArray(data.items)) {
          setRecycleBinCount(data.items.length);
        }
      }
    } catch (err) {
      console.warn('Recycle bin count fetch fallback active:', err);
    }
  };

  const refreshData = async () => {
    await Promise.allSettled([
      fetchDocuments(),
      fetchNotifications(),
      fetchFavorites(),
      fetchRecycleBinCount(),
    ]);
  };

  const fetchRolePermissions = async () => {
    try {
      const permRes = await fetch(`/api/role-permissions?t=${Date.now()}`, { cache: 'no-cache' });
      if (permRes.ok && permRes.headers.get('content-type')?.includes('application/json')) {
        setRolePermissions(await permRes.json());
      }
    } catch (_) {
      // Graceful fallback during server boot
    }
  };

  const fetchSettings = async (includePermissions = true) => {
    try {
      if (includePermissions) {
        fetchRolePermissions();
      }
      const res = await fetch('/api/settings');
      if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
        const data = await res.json();
        localStorage.setItem('moi_settings', JSON.stringify(data));
        if (data.orgName) setOrgName(data.orgName);
        if (data.headerOrgName !== undefined) setHeaderOrgName(data.headerOrgName || '');
        if (data.logoUrl !== undefined) setLogoUrl(data.logoUrl);
        if (data.currentYear) setCurrentYear(data.currentYear);
        if (data.enabledFeatures !== undefined) {
          const parsed = parseEnabledFeatures(data.enabledFeatures);
          setEnabledFeatures(parsed);
        }
      }
    } catch (_) {
      // Gracefully fall back to local stored settings
      try {
        const cached = localStorage.getItem('moi_settings');
        if (cached) {
          const data = JSON.parse(cached);
          if (data.orgName) setOrgName(data.orgName);
          if (data.logoUrl) setLogoUrl(data.logoUrl);
          if (data.currentYear) setCurrentYear(data.currentYear);
          if (data.enabledFeatures) setEnabledFeatures(parseEnabledFeatures(data.enabledFeatures));
        }
      } catch (e) {}
    }
  };

  // Real-time synchronization hooks: updates UI instantly across all tabs & users without Ctrl+F5
  useRealtimeSync(
    ['DOCUMENTS_UPDATED', 'RECYCLE_UPDATED', 'WORKFLOW_UPDATED', 'FAVORITES_UPDATED', 'DRAFTS_UPDATED', 'TAB_FOCUSED', 'DATA_UPDATED'],
    () => {
      refreshData();
    },
    [currentUser]
  );

  useRealtimeSync(
    ['NOTIFICATIONS_UPDATED'],
    () => {
      fetchNotifications();
    },
    [currentUser]
  );

  useRealtimeSync(
    ['SETTINGS_UPDATED', 'USERS_UPDATED', 'TAB_FOCUSED'],
    () => {
      fetchSettings(false);
      fetchMeta();
    }
  );

  useEffect(() => {
    refreshData();
    // fetchMeta() already fetches /api/role-permissions on mount, so skip duplicating it here
    fetchSettings(false);
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        fetchNotifications();
        fetchSettings(true);
      }
    }, 60000); // 60s resilient fallback interval, real-time SSE handles instant updates
    return () => clearInterval(interval);
  }, [currentUser]);

  const handleSaveDoc = async (newDoc: DocumentItem) => {
    try {
      const oldDoc = documents.find(d => d.id === newDoc.id);
      const res = oldDoc
        ? await fetch(`/api/documents/${newDoc.id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(newDoc)
          })
        : await fetch('/api/documents', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(newDoc)
          });

      const resData = await res.json().catch(() => ({}));
      if (!res.ok) {
        const errMsg = resData?.error || `ไม่สามารถบันทึกข้อมูลเอกสารลงฐานข้อมูลได้ (รหัส ${res.status})`;
        showToast(errMsg, 'error');
        throw new Error(errMsg);
      }

      await refreshData();
      setIsCreateModalOpen(false);
      setDocToEdit(null);
      showToast(oldDoc ? 'อัปเดตข้อมูลเอกสารเรียบร้อยแล้ว' : 'บันทึกข้อมูลเอกสารลงฐานข้อมูลเรียบร้อยแล้ว', 'success');
    } catch (err: any) {
      console.error("Error saving document:", err);
      const errMsg = err?.message || 'ไม่สามารถเชื่อมต่อฐานข้อมูลเพื่อบันทึกเอกสารได้';
      showToast(errMsg, 'error');
      throw err instanceof Error ? err : new Error(errMsg);
    }
  };

  const handleReceiveDeptDoc = async (doc: DocumentItem) => {
    if (!currentUser?.department) return;
    
    const confirmed = await confirm({
      title: 'ยืนยันการลงรับหนังสือเข้าฝ่าย',
      message: `คุณต้องการลงรับหนังสือเรื่อง "${doc.title}" เข้าสารบรรณฝ่าย ${currentUser.department} ใช่หรือไม่?`,
      type: 'info',
      confirmText: 'ลงรับหนังสือ',
      cancelText: 'ยกเลิก'
    });
    if (!confirmed) return;

    try {
      const username = `${currentUser.firstName || ''} ${currentUser.lastName || ''}`.trim() || currentUser.username;
      const res = await fetch(`/api/documents/${doc.id}/receive-department`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          department: currentUser.department,
          username,
          docType: doc.type,
          year: currentYear
        })
      });

      if (res.ok) {
        const data = await res.json();
        showToast(`ลงรับหนังสือสำเร็จ เลขรับฝ่าย: ${data.receiveNumber}/${currentYear}`, 'success');
        await refreshData();
      } else {
        const err = await res.json();
        showToast(`เกิดข้อผิดพลาด: ${err.error || 'ไม่สามารถลงรับหนังสือได้'}`, 'error');
      }
    } catch (err) {
      console.error("Error receiving department doc:", err);
      showToast('เกิดข้อผิดพลาดในการเชื่อมต่อเซิร์ฟเวอร์', 'error');
    }
  };

  const [deletingDocId, setDeletingDocId] = useState<string | null>(null);
  const [isDeletingDoc, setIsDeletingDoc] = useState(false);

  const handleEditDoc = (docToEditItem: DocumentItem) => {
    setDocToEdit(docToEditItem);
    setIsCreateModalOpen(true);
  };

  const handleDeleteDoc = (id: string) => {
    setDeletingDocId(id);
  };

  const confirmDeleteDoc = async () => {
    if (!deletingDocId) return;
    setIsDeletingDoc(true);
    try {
      const userFullName = currentUser ? `${currentUser.firstName || ''} ${currentUser.lastName || ''}`.trim() || currentUser.username : 'ผู้ใช้งาน';
      const res = await fetch(`/api/documents/${deletingDocId}?username=${encodeURIComponent(userFullName)}`, {
        method: 'DELETE'
      });
      const resData = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(resData?.error || 'ไม่สามารถลบข้อมูลเอกสารออกจากฐานข้อมูลได้', 'error');
        return;
      }
      if (selectedDoc && selectedDoc.id === deletingDocId) {
        setSelectedDoc(null);
      }
      setDeletingDocId(null);
      await refreshData();
      showToast('ย้ายเอกสารไปที่ถังขยะเรียบร้อยแล้ว', 'success');
    } catch (err: any) {
      console.error("Error deleting document:", err);
      showToast(err?.message || 'เกิดข้อผิดพลาดในการเชื่อมต่อฐานข้อมูลขณะลบเอกสาร', 'error');
    } finally {
      setIsDeletingDoc(false);
    }
  };

  const isReceivedByDept = (doc: DocumentItem) => {
    if (!currentUser?.department) return false;
    const userDept = currentUser.department.trim();
    return doc.departmentReceives && Array.isArray(doc.departmentReceives) && 
           doc.departmentReceives.some((r: any) => r.department && r.department.trim() === userDept);
  };

  const pendingReceiptCount = useMemo(() => {
    // Only count as pending receipt if it's a doc for this department
    // and it hasn't been received by this department yet.
    // Central users should NOT have a pending receipt badge for everything.
    if (isCentralPrivileged) return 0;
    
    return inboxDocs.filter(d => isDocForUserDepartment(d) && !isReceivedByDept(d)).length;
  }, [inboxDocs, currentUser?.department, isCentralPrivileged]);

  const unreadInboxCount = useMemo(() => {
    return inboxDocs.filter(d => !d.isRead && isDocForUserDepartment(d)).length;
  }, [inboxDocs, currentUser, rolePermissions]);

  const outboxCount = useMemo(() => {
    return outboxDocs.filter(isDocForUserDepartment).length;
  }, [outboxDocs, currentUser, rolePermissions]);

  const adminDocsCount = useMemo(() => {
    return adminDocs.filter(isDocForUserDepartment).length;
  }, [adminDocs, currentUser, rolePermissions]);

  const favoritesCount = useMemo(() => {
    return documents.filter(d => favorites.includes(d.id)).filter(isDocForUserDepartment).length;
  }, [favorites, documents, currentUser, rolePermissions]);

  const categorizedNavGroups = useMemo(() => {
    const rawGroups: { category: string; items: { id: string; icon: any; label: string; permKey?: string; badge?: number | string }[] }[] = [
      {
        category: 'ศูนย์บัญชาการ',
        items: [
          { id: 'overview', icon: LayoutDashboard, label: 'ภาพรวมระบบ' },
        ]
      },
      {
        category: 'งานสารบรรณ & เอกสาร',
        items: [
          { id: 'inbox', icon: Inbox, label: 'ทะเบียนหนังสือรับ', badge: pendingReceiptCount > 0 ? `รอรับ ${pendingReceiptCount}` : unreadInboxCount > 0 ? unreadInboxCount : undefined },
          { id: 'outbox', icon: Send, label: 'ทะเบียนหนังสือส่ง', badge: outboxCount > 0 ? outboxCount : undefined },
          { id: 'admin_docs', icon: FileSpreadsheet, label: 'ระบบงานธุรการ', permKey: 'admin_docs', badge: adminDocsCount > 0 ? adminDocsCount : undefined },
          { id: 'favorites', icon: Pin, label: 'เอกสารสำคัญปักหมุด', badge: favoritesCount > 0 ? favoritesCount : undefined },
          { id: 'folders', icon: FolderOpen, label: 'แฟ้มเอกสารดิจิทัล', permKey: 'digital_folders' },
        ]
      },
      {
        category: 'การดำเนินงาน & ตรวจสอบ',
        items: [
          { id: 'workflow_sla', icon: Workflow, label: 'ผังการเดินเอกสาร & SLA', permKey: 'workflow_sla' },
          { id: 'surveys', icon: ClipboardCheck, label: 'แบบสำรวจ & ประเมินผล', permKey: 'surveys' },
          { id: 'recycle_bin', icon: Trash2, label: 'คลังกู้คืนเอกสาร', permKey: 'recycle_bin', badge: recycleBinCount > 0 ? recycleBinCount : undefined },
        ]
      },
      {
        category: 'ระบบ & การจัดการ',
        items: [
          ...(hasPermission('audit_logs') && enabledFeatures['logs'] !== false ? [{ id: 'logs', icon: History, label: 'ประวัติงานสารบรรณ' }] : []),
          ...((currentUser?.role === 'admin' || hasPermission('system_settings'))
            ? [{ id: 'settings', icon: SettingsIcon, label: 'ตั้งค่าโมดูลสารบรรณ' }]
            : [])
        ]
      }
    ];

    return rawGroups.map(group => ({
      category: group.category,
      items: group.items.filter(item => {
        if (enabledFeatures[item.id] === false) return false;
        if (item.permKey && !hasPermission(item.permKey)) return false;
        return true;
      })
    })).filter(group => group.items.length > 0);
  }, [enabledFeatures, currentUser, rolePermissions, unreadInboxCount, pendingReceiptCount, outboxCount, adminDocsCount, favoritesCount, recycleBinCount]);

  const navItems = useMemo(() => {
    return categorizedNavGroups.flatMap(g => g.items);
  }, [categorizedNavGroups]);

  const currentActiveTabMeta = useMemo(() => {
    const found = navItems.find(n => n.id === activeTab);
    if (found) return found;
    if (activeTab === 'notifications') return { id: 'notifications', label: 'ศูนย์การแจ้งเตือน', icon: Bell };
    return { id: 'overview', label: 'ภาพรวมระบบ', icon: LayoutDashboard };
  }, [navItems, activeTab]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (isUnifiedShell) {
      document.title = `${currentActiveTabMeta.label} — ระบบสารบรรณอิเล็กทรอนิกส์ — ${headerOrgName || orgName}`;
      return;
    }
    if (isEmbedded && window.parent && window.parent !== window) {
      try {
        window.parent.postMessage(
          { type: 'SARABAN_SUBPAGE', title: currentActiveTabMeta.label, label: currentActiveTabMeta.label },
          window.location.origin
        );
      } catch (_) {}
    }
  }, [isUnifiedShell, isEmbedded, currentActiveTabMeta, headerOrgName, orgName]);

  const handleViewDoc = (docOrId: DocumentItem | string) => {
    if (typeof docOrId === 'string') {
      const found = documents.find(d => d.id === docOrId || d.docNumber === docOrId || d.receiveNumber === docOrId);
      if (found) {
        setSelectedDoc(found);
      }
    } else {
      setSelectedDoc(docOrId);
    }
  };

  const renderGuardedView = (permKey: string, featureName: string, viewComponent: React.ReactNode) => {
    if (!hasPermission(permKey)) {
      return (
        <div className="p-8 sm:p-12 bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] text-center space-y-4 max-w-2xl mx-auto my-12 animate-fade-in">
          <div className="w-12 h-12 bg-red-500/10 text-red-500 rounded-lg flex items-center justify-center mx-auto border border-red-500/20">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h3 className="text-lg font-semibold font-sans text-[var(--text-primary)]">
              ไม่มีสิทธิ์เข้าถึงฟังก์ชัน {featureName}
            </h3>
            <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
              บัญชีผู้ใช้งานของคุณ ({currentUser?.firstName || currentUser?.username} - {currentUser?.role === 'admin' ? 'ผู้ดูแลระบบ' : currentUser?.role === 'moderator' ? 'ผู้ตรวจสอบ' : 'ผู้ใช้งานทั่วไป'}) ไม่ได้รับอนุญาตให้ใช้งานในส่วนนี้ กรุณาติดต่อผู้ดูแลระบบ (Admin) เพื่อเปิดสิทธิ์ในแผงควบคุมสิทธิ์
            </p>
          </div>
          <div className="px-3 py-2 bg-[var(--bg-elevated)] border border-[var(--border-light)] rounded-lg text-xs text-[var(--text-muted)] font-mono inline-block">
            Required Permission Key: <span className="font-semibold text-[var(--text-primary)]">{permKey}</span>
          </div>
          <div className="pt-2">
            <button
              onClick={() => setActiveTab('overview')}
              className="px-4 py-2 rounded-lg bg-[var(--primary-color)] text-[var(--primary-foreground)] text-xs font-medium hover:opacity-90 transition-opacity cursor-pointer"
            >
              กลับสู่หน้าภาพรวมระบบ
            </button>
          </div>
        </div>
      );
    }
    return viewComponent;
  };

  const renderTabContent = (tabId: string) => {
    switch(tabId) {
      case 'overview':
        return <Overview 
          documents={documents.filter(isDocForUserDepartment)} 
          user={currentUser} 
          onCreateDoc={(type, prefillData) => { 
            setCreateDocType(type || 'inbox'); 
            if (prefillData) {
              setDocToEdit(prefillData as DocumentItem);
            } else {
              setDocToEdit(null);
            }
            setIsCreateModalOpen(true); 
          }} 
          onViewDoc={setSelectedDoc} 
          enabledFeatures={enabledFeatures} 
        />;

      case 'inbox':
        return <DocumentList 
          title="ทะเบียนหนังสือรับ" 
          documents={inboxDocs.filter(isDocForUserDepartment)} 
          onViewDoc={setSelectedDoc} 
          onCreateDoc={() => { setCreateDocType('inbox'); setIsCreateModalOpen(true); }}
          onEditDoc={handleEditDoc}
          onDeleteDoc={handleDeleteDoc}
          user={currentUser}
          favorites={favorites}
          onToggleFavorite={handleToggleFavorite}
          onReceiveDeptDoc={handleReceiveDeptDoc}
          hasPermission={hasPermission}
        />;
      case 'outbox':
        return <DocumentList 
          title="ทะเบียนหนังสือส่ง" 
          documents={outboxDocs.filter(isDocForUserDepartment)} 
          onViewDoc={setSelectedDoc} 
          onCreateDoc={() => { setCreateDocType('outbox'); setIsCreateModalOpen(true); }}
          onEditDoc={handleEditDoc}
          onDeleteDoc={handleDeleteDoc}
          user={currentUser}
          favorites={favorites}
          onToggleFavorite={handleToggleFavorite}
          onReceiveDeptDoc={handleReceiveDeptDoc}
          hasPermission={hasPermission}
        />;
      case 'admin_docs':
        return renderGuardedView('admin_docs', 'ระบบงานธุรการและแบบฟอร์ม', (
          <AdminDocsView 
            documents={documents.filter(isDocForUserDepartment)} 
            onViewDoc={setSelectedDoc}
            onCreateDoc={() => { setCreateDocType('admin'); setIsCreateModalOpen(true); }}
            onEditDoc={handleEditDoc}
            onDeleteDoc={handleDeleteDoc}
            user={currentUser}
            favorites={favorites}
            onToggleFavorite={handleToggleFavorite}
          />
        ));
      case 'favorites': {
        const favoriteDocs = documents.filter(d => favorites.includes(d.id)).filter(isDocForUserDepartment);
        const favInbox = favoriteDocs.filter(d => d.type === 'inbox');
        const favOutbox = favoriteDocs.filter(d => d.type === 'outbox');
        const favAdmin = favoriteDocs.filter(d => d.type === 'admin');

        return (
          <div className="space-y-5">
            <div className="bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div className="w-10 h-10 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-light)] flex items-center justify-center text-[var(--text-primary)] shrink-0">
                  <Pin className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-lg font-semibold text-[var(--text-primary)] font-sans tracking-tight">เอกสารสำคัญปักหมุด</h2>
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                    แสดงรายการเอกสารสำคัญที่ปักหมุดไว้ แยกตามประเภทสารบบ
                  </p>
                </div>
              </div>
              <div className="inline-flex items-center p-1 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-light)] self-start sm:self-auto">
                {[
                  { id: 'inbox' as const, label: 'หนังสือรับเข้า', count: favInbox.length },
                  { id: 'outbox' as const, label: 'หนังสือส่งออก', count: favOutbox.length },
                  { id: 'admin' as const, label: 'งานธุรการ', count: favAdmin.length },
                ].map(tab => {
                  const active = favActiveTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setFavActiveTab(tab.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer ${
                        active
                          ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)]'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span className={`font-mono text-[11px] tabular-nums ${active ? 'opacity-85' : 'text-[var(--text-muted)]'}`}>
                        {tab.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {favActiveTab === 'inbox' && (
              <DocumentList
                title="หนังสือรับปักหมุด"
                documents={favInbox}
                onViewDoc={setSelectedDoc}
                onEditDoc={handleEditDoc}
                onDeleteDoc={handleDeleteDoc}
                user={currentUser}
                favorites={favorites}
                onToggleFavorite={handleToggleFavorite}
                onReceiveDeptDoc={handleReceiveDeptDoc}
                hasPermission={hasPermission}
                defaultPageSize={20}
              />
            )}

            {favActiveTab === 'outbox' && (
              <DocumentList
                title="หนังสือส่งปักหมุด"
                documents={favOutbox}
                onViewDoc={setSelectedDoc}
                onEditDoc={handleEditDoc}
                onDeleteDoc={handleDeleteDoc}
                user={currentUser}
                favorites={favorites}
                onToggleFavorite={handleToggleFavorite}
                onReceiveDeptDoc={handleReceiveDeptDoc}
                hasPermission={hasPermission}
                defaultPageSize={20}
              />
            )}

            {favActiveTab === 'admin' && (
              <DocumentList
                title="เอกสารงานธุรการปักหมุด"
                documents={favAdmin}
                onViewDoc={setSelectedDoc}
                onEditDoc={handleEditDoc}
                onDeleteDoc={handleDeleteDoc}
                user={currentUser}
                favorites={favorites}
                onToggleFavorite={handleToggleFavorite}
                onReceiveDeptDoc={handleReceiveDeptDoc}
                hasPermission={hasPermission}
                defaultPageSize={20}
              />
            )}
          </div>
        );
      }
      case 'folders':
        return renderGuardedView('digital_folders', 'แฟ้มเอกสารดิจิทัล', (
          <FoldersView 
            documents={documents.filter(isDocForUserDepartment)} 
            onViewDoc={setSelectedDoc}
            onRefreshDocs={refreshData}
            user={currentUser}
            hasPermission={hasPermission}
          />
        ));
      case 'workflow_sla':
        return renderGuardedView('workflow_sla', 'ผังการเดินเอกสารและติดตาม SLA (Workflow & SLA Tracking Center)', (
          <WorkflowSlaView 
            documents={documents.filter(isDocForUserDepartment)} 
            user={currentUser} 
            onViewDoc={handleViewDoc} 
          />
        ));
      case 'surveys':
        return renderGuardedView('surveys', 'ระบบแบบสำรวจและประเมินผล', (
          <SurveyManagementView 
            user={currentUser} 
            documents={documents.filter(isDocForUserDepartment)} 
            hasPermission={hasPermission}
          />
        ));

      case 'recycle_bin':
        return renderGuardedView('recycle_bin', 'คลังกู้คืนเอกสาร', (
          <RecycleBinView 
            user={currentUser} 
            onRefreshMainData={refreshData} 
          />
        ));
      case 'logs':
        return renderGuardedView('audit_logs', 'ประวัติงานสารบรรณ (Saraban Logs)', (
          <LogsView user={currentUser} />
        ));
      case 'settings':
        return <Settings onSettingsUpdated={fetchSettings} enabledFeatures={enabledFeatures} setEnabledFeatures={setEnabledFeatures} user={currentUser} hasPermission={hasPermission} onNavigateTab={(tab: string) => setActiveTab(tab)} onSubTabChange={setSettingsSubTab} />;
      case 'notifications':
        return (
          <NotificationsView
            user={currentUser}
            notifications={visibleNotifications}
            documents={documents}
            onViewDoc={handleViewDoc}
            onMarkAsRead={markAsRead}
            onMarkAllAsRead={markAllAsRead}
            onRefresh={fetchNotifications}
            onNavigateToAi={(prompt, doc) => {
              setActiveTab('ai_assistant');
            }}
            onDismiss={handleDismissNotification}
            onClearRead={handleClearReadNotifications}
          />
        );
      default:
        return <Overview documents={documents} onCreateDoc={() => setIsCreateModalOpen(true)} onViewDoc={setSelectedDoc} />;
    }
  };

  return (
    <div className={isUnifiedShell
      ? "flex-1 w-full bg-[var(--bg-base)] text-[var(--text-primary)] font-sans flex relative selection:bg-[var(--primary-color)] selection:text-[var(--primary-foreground)]"
      : "min-h-screen bg-[var(--bg-base)] text-[var(--text-primary)] font-sans flex selection:bg-[var(--primary-color)] selection:text-[var(--primary-foreground)]"
    }>
      {/* Mobile Overlay */}
      {isMobileMenuOpen && (
        <div 
          className={`fixed inset-0 bg-black/50 backdrop-blur-xs lg:hidden ${isUnifiedShell ? 'z-[240]' : 'z-40'}`}
          onClick={() => setIsMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside className={`
        fixed top-0 left-0 bottom-0 bg-[var(--bg-card)] border-r border-[var(--border-light)]
        transform transition-all duration-200 ease-[cubic-bezier(0.16,1,0.3,1)]
        ${isUnifiedShell
          ? 'z-[250] lg:translate-x-0 lg:sticky lg:top-[68px] lg:self-start lg:h-[calc(100vh-68px)] lg:z-[120]'
          : 'z-50 lg:translate-x-0 lg:static'}
        lg:flex-shrink-0 flex flex-col
        ${isSidebarCollapsed ? 'lg:w-[72px]' : 'w-[256px] lg:w-[256px]'}
        ${isMobileMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}
      `}>
         {/* Logo / Header (compact sub-module title when integrated inside Schedule shell) */}
         {isIntegratedShell ? (
           <div className={`h-[48px] flex items-center justify-between border-b border-[var(--border-light)] shrink-0 transition-all duration-300 ${isSidebarCollapsed ? 'lg:px-0 lg:justify-center' : 'px-4'}`}>
             <div className={`flex items-center gap-2.5 min-w-0 ${isSidebarCollapsed ? 'lg:justify-center' : ''}`}>
               <div className="w-7 h-7 rounded-md border border-[var(--border-light)] bg-[var(--bg-card)] flex items-center justify-center shrink-0 text-[var(--text-primary)]">
                 <FileText className="w-3.5 h-3.5" />
               </div>
               <span className={`text-xs font-semibold tracking-tight text-[var(--text-primary)] truncate ${isSidebarCollapsed ? 'lg:hidden' : ''}`}>
                 เมนูระบบสารบรรณ
               </span>
             </div>
             <button className={`lg:hidden text-[var(--text-secondary)] p-1.5 hover:bg-[var(--bg-elevated)] rounded-lg transition-colors ml-2 ${isSidebarCollapsed ? 'lg:hidden' : ''}`} onClick={() => setIsMobileMenuOpen(false)}>
               <X className="w-4 h-4" />
             </button>
           </div>
         ) : (
         <div className={`h-[64px] flex items-center justify-between border-b border-[var(--border-light)] shrink-0 transition-all duration-300 ${isSidebarCollapsed ? 'lg:px-0 lg:justify-center' : 'px-4'}`}>
            <a
              href="/desktop"
              className={`flex items-center gap-3 w-full hover:opacity-85 transition-opacity ${isSidebarCollapsed ? 'lg:justify-center' : ''}`}
              title="กลับหน้าหลักระบบบริหารจัดการเอกสารอิเล็กทรอนิกส์ (EDMS)"
            >
               <div className="w-9 h-9 rounded-lg border border-[var(--border-light)] bg-[var(--bg-card)] flex items-center justify-center overflow-hidden shrink-0">
                 <img
                   src={getLogoSrc(logoUrl)}
                   className="w-7 h-7 object-contain"
                   alt="Logo"
                   onError={(e) => {
                     const target = e.target as HTMLImageElement;
                     const fallback = 'https://upload.wikimedia.org/wikipedia/commons/0/0a/Seal_Rayong_Province.png';
                     if (target.src !== fallback) {
                       target.src = fallback;
                     }
                   }}
                 />
               </div>
               <div className={`min-w-0 flex-1 transition-all duration-300 ${isSidebarCollapsed ? 'lg:hidden lg:opacity-0' : 'opacity-100'}`}>
                 <div className="font-sans font-semibold tracking-tight text-[var(--text-primary)] text-sm truncate" title={headerOrgName || orgName}>
                   {headerOrgName || orgName}
                 </div>
                 <div className="text-[11px] text-[var(--text-muted)] truncate leading-tight">
                   โมดูลระบบสารบรรณ (EDMS)
                 </div>
               </div>
            </a>
            <button className={`lg:hidden text-[var(--text-secondary)] p-1.5 hover:bg-[var(--bg-elevated)] rounded-lg transition-colors ml-2 ${isSidebarCollapsed ? 'lg:hidden' : ''}`} onClick={() => setIsMobileMenuOpen(false)}>
              <X className="w-4 h-4" />
            </button>
         </div>
         )}
         {/* Nav Links */}
         <nav className={`flex-1 p-3 space-y-5 overflow-y-auto custom-scrollbar transition-all duration-300 ${isSidebarCollapsed ? 'lg:px-2' : ''}`}>
           {categorizedNavGroups.map((group, groupIdx) => (
             <div key={groupIdx} className="space-y-1">
               {/* Group Section Header */}
               <div className={`px-2.5 pb-1 flex items-center justify-between text-[11px] font-medium tracking-tight text-[var(--text-muted)] ${isSidebarCollapsed ? 'lg:hidden' : ''}`}>
                 <span className="truncate">{group.category}</span>
               </div>

               {/* Group Items */}
               <div className="space-y-0.5">
                 {group.items.map((item) => {
                   const isActive = activeTab === item.id;
                   const ItemIcon = item.icon;
                   return (
                     <a 
                       key={item.id} 
                       href={`#${item.id}`} 
                       onClick={(e) => { 
                         e.preventDefault(); 
                         setActiveTab(item.id);
                         setIsMobileMenuOpen(false); 
                       }} 
                       className={`group relative flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] font-medium transition-colors duration-150 cursor-pointer ${
                         isActive 
                           ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)]' 
                           : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
                       } ${isSidebarCollapsed ? 'lg:justify-center lg:px-0 lg:w-10 lg:h-10 lg:mx-auto' : ''}`}
                       title={isSidebarCollapsed ? item.label : undefined}
                     >
                       <ItemIcon className={`w-4 h-4 shrink-0 ${
                         isActive 
                           ? 'text-[var(--primary-foreground)]' 
                           : 'text-[var(--text-muted)] group-hover:text-[var(--text-primary)]'
                       }`} />

                       <span className={`truncate flex-1 ${isSidebarCollapsed ? 'lg:hidden lg:opacity-0 lg:w-0' : 'opacity-100'}`}>
                         {item.label}
                       </span>

                       {item.badge !== undefined && (
                         <span className={`text-[11px] font-mono font-medium tabular-nums shrink-0 ${
                           isSidebarCollapsed ? 'lg:hidden' : ''
                         } ${
                           isActive 
                             ? 'text-[var(--primary-foreground)] opacity-85' 
                             : 'text-[var(--text-muted)]'
                         }`}>
                           {item.badge}
                         </span>
                       )}

                       {/* Collapsed Sidebar Hover Tooltip */}
                       {isSidebarCollapsed && (
                         <div className="hidden lg:group-hover:flex absolute left-full ml-3 px-2.5 py-1.5 bg-[var(--bg-card)] text-[var(--text-primary)] border border-[var(--border-medium)] text-xs font-medium rounded-lg whitespace-nowrap shadow-sm z-50 pointer-events-none items-center gap-2">
                           <span>{item.label}</span>
                           {item.badge !== undefined && (
                             <span className="px-1.5 py-0.5 bg-[var(--bg-elevated)] border border-[var(--border-light)] text-[var(--text-primary)] font-mono tabular-nums text-[10px] rounded-md">
                               {item.badge}
                             </span>
                           )}
                         </div>
                       )}
                     </a>
                   );
                 })}
               </div>
             </div>
           ))}
         </nav>

          {/* Sidebar Version / Changelog Footer */}
          <div className={`p-3 border-t border-[var(--border-light)] shrink-0 bg-[var(--bg-card)] ${isSidebarCollapsed ? 'lg:px-2' : ''}`}>
            {isSidebarCollapsed ? (
              <a
                href="/changelogs"
                className="hidden lg:flex w-10 h-10 mx-auto rounded-lg bg-[var(--bg-card)] hover:bg-[var(--primary-color)] hover:text-[var(--primary-foreground)] items-center justify-center text-[var(--text-secondary)] transition-colors border border-[var(--border-light)] cursor-pointer"
                title="ดูประวัติการอัปเดตเวอร์ชัน (Changelog)"
              >
                <History className="w-4 h-4" />
              </a>
            ) : null}
            <div className={`${isSidebarCollapsed ? 'lg:hidden' : ''}`}>
              <VersionBadge
                variant="sidebar"
                onClick={() => {
                  window.location.href = '/changelogs';
                }}
              />
            </div>
          </div>
      </aside>

      {/* Main Content Workspace */}
      <section
        aria-label="พื้นที่ทำงานระบบสารบรรณ"
        className={isUnifiedShell
          ? "flex-1 flex flex-col min-w-0 bg-[var(--bg-base)]"
          : "flex-1 flex flex-col min-w-0 h-screen overflow-hidden bg-[var(--bg-base)]"}
      >
        {/* Topbar (slim sub-module strip when integrated inside Schedule shell) */}
        <header className={`${isIntegratedShell ? 'h-[48px]' : 'h-[64px]'} shrink-0 bg-[var(--bg-base)]/95 backdrop-blur-md border-b border-[var(--border-light)] flex items-center justify-between px-4 sm:px-6 ${isUnifiedShell ? 'relative z-[110]' : 'z-30 sticky top-0'} transition-colors duration-150`}>
           <div className="flex items-center gap-3 min-w-0 flex-1 mr-4">
             <button 
               className="lg:hidden text-[var(--text-primary)] p-2 hover:bg-[var(--bg-elevated)] rounded-lg transition-colors shrink-0 -ml-2 touch-target-min flex items-center justify-center" 
               onClick={() => setIsMobileMenuOpen(true)}
               aria-label="เปิดเมนูการใช้งาน"
             >
                <Menu className="w-5 h-5" />
             </button>

              {/* Desktop Sidebar Collapse Button */}
              <button 
                onClick={toggleSidebar}
                className="hidden lg:flex text-[var(--text-secondary)] hover:text-[var(--text-primary)] p-2 hover:bg-[var(--bg-elevated)] rounded-lg transition-colors shrink-0 -ml-2"
                title={isSidebarCollapsed ? "ขยายเมนู" : "ย่อเมนู"}
              >
                <Menu className="w-4 h-4" />
              </button>
             
             {/* Contextual Breadcrumb */}
             <div className="flex items-center gap-2 text-sm min-w-0 overflow-hidden">
               <span className="text-[var(--text-secondary)] truncate hidden sm:inline">
                 {isIntegratedShell
                   ? 'ระบบสารบรรณ'
                   : (currentUser?.role === 'admin'
                     ? (headerOrgName || orgName || 'ส่วนกลาง')
                     : (currentUser?.department || 'ฝ่ายงาน'))
                 }
               </span>
               {currentActiveTabMeta && (
                 <>
                   <span className="text-[var(--text-muted)] hidden sm:inline" aria-hidden="true">/</span>
                   <span className="font-medium text-[var(--text-primary)] truncate whitespace-nowrap">
                     {currentActiveTabMeta.label}
                   </span>
                 </>
               )}
             </div>
           </div>

           <div className="flex items-center gap-2 sm:gap-3 relative shrink-0">
             {!isIntegratedShell && (
               <>
                 <nav aria-label="สลับโมดูลระบบ" className="hidden xl:inline-flex items-center gap-1 p-0.5 rounded-lg border border-[var(--border-light)] bg-[var(--bg-elevated)]">
                   <a
                     href="/desktop"
                     className="px-2.5 h-7 inline-flex items-center rounded-md text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-card)] transition-colors whitespace-nowrap"
                   >
                     หน้าแรก
                   </a>
                   <a
                     href="/dashboard"
                     className="px-2.5 h-7 inline-flex items-center rounded-md text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-card)] transition-colors whitespace-nowrap"
                   >
                     แดชบอร์ด
                   </a>
                   <a
                     href="/manage"
                     className="px-2.5 h-7 inline-flex items-center rounded-md text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-card)] transition-colors whitespace-nowrap"
                   >
                     จัดการวาระงาน
                   </a>
                   <span
                     aria-current="page"
                     className="px-2.5 h-7 inline-flex items-center rounded-md text-xs font-medium bg-[var(--primary-color)] text-[var(--primary-foreground)] whitespace-nowrap"
                   >
                     ระบบสารบรรณ
                   </span>
                 </nav>
                 <a
                   href="/desktop"
                   className="inline-flex xl:hidden items-center gap-1.5 h-8 px-2.5 rounded-md border border-[var(--border-light)] bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] text-xs font-medium transition-colors whitespace-nowrap"
                   title="ไปยังระบบย่อยปฏิทินและนัดหมาย (EDMS)"
                 >
                   <span>ปฏิทินนัดหมาย</span>
                 </a>
                 <div className="flex bg-[var(--bg-elevated)] rounded-lg p-0.5 border border-[var(--border-light)]">
                   <button
                     onClick={() => setTheme('light')}
                     className={`p-1.5 rounded-md transition-colors duration-150 ${theme === 'light' ? 'bg-[var(--bg-card)] text-[var(--text-primary)] border border-[var(--border-light)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-transparent'}`}
                     title="โหมดสว่าง (Light Mode)"
                   >
                     <Sun className="w-3.5 h-3.5" />
                   </button>
                   <button
                     onClick={() => setTheme('dark')}
                     className={`p-1.5 rounded-md transition-colors duration-150 ${theme === 'dark' ? 'bg-[var(--bg-card)] text-[var(--text-primary)] border border-[var(--border-light)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-transparent'}`}
                     title="โหมดมืด (Obsidian Dark)"
                   >
                     <Moon className="w-3.5 h-3.5" />
                   </button>
                   <button
                     onClick={() => setTheme('auto')}
                     className={`p-1.5 rounded-md transition-colors duration-150 ${theme === 'auto' ? 'bg-[var(--bg-card)] text-[var(--text-primary)] border border-[var(--border-light)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-transparent'}`}
                     title={`โหมดอัตโนมัติ (ปัจจุบัน: ${isSystemDark ? 'โหมดมืด' : 'โหมดสว่าง'})`}
                   >
                     <Monitor className="w-3.5 h-3.5" />
                   </button>
                 </div>
               </>
             )}
             
             <div className="relative">
                <button 
                  onClick={() => {
                    const next = !isNotificationOpen;
                    setIsNotificationOpen(next);
                    if (next) {
                      setDropdownFilter(unreadCount > 0 ? "unread" : "unread");
                    }
                  }}
                  className="relative text-[var(--text-secondary)] hover:text-[var(--text-primary)] p-2.5 hover:bg-[var(--bg-elevated)] rounded-xl transition-all duration-200 cursor-pointer"
                  title="การแจ้งเตือน"
                >
                  <Bell className="w-5 h-5" />
                  {unreadCount > 0 && (
                    <span className="absolute top-1.5 right-1.5 min-w-[16px] h-[16px] px-1 bg-red-600 text-white text-[10px] font-semibold tabular-nums rounded-full border border-[var(--bg-base)] flex items-center justify-center">
                      {unreadCount > 99 ? "99+" : unreadCount}
                    </span>
                  )}
                </button>

                {/* Notification Dropdown */}
                {isNotificationOpen && (
                  <>
                    <div 
                      className={`fixed inset-0 ${isUnifiedShell ? 'z-[210]' : 'z-40'}`} 
                      onClick={() => setIsNotificationOpen(false)}
                    />
                    <div className={`absolute right-0 mt-2 w-80 sm:w-96 bg-[var(--bg-card)] border border-[var(--border-medium)] rounded-[10px] ${isUnifiedShell ? 'z-[220]' : 'z-50'} overflow-hidden transform origin-top-right animate-scale-in`}>
                      
                      {/* Header with Sub-tabs and Actions */}
                      <div className="p-2.5 border-b border-[var(--border-light)] bg-[var(--bg-secondary)] flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-light)]">
                          <button
                            type="button"
                            onClick={() => setDropdownFilter("unread")}
                            className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer flex items-center gap-1.5 ${
                              dropdownFilter === "unread"
                                ? "bg-[var(--primary-color)] text-[var(--primary-foreground)]"
                                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                            }`}
                          >
                            <span>ยังไม่อ่าน</span>
                            {unreadCount > 0 && (
                              <span className={`font-mono text-[10px] tabular-nums ${
                                dropdownFilter === "unread" ? "opacity-85" : "text-red-500"
                              }`}>
                                {unreadCount}
                              </span>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => setDropdownFilter("all")}
                            className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer flex items-center gap-1.5 ${
                              dropdownFilter === "all"
                                ? "bg-[var(--primary-color)] text-[var(--primary-foreground)]"
                                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                            }`}
                          >
                            <span>ทั้งหมด</span>
                            <span className={`font-mono text-[10px] tabular-nums ${
                              dropdownFilter === "all" ? "opacity-85" : "text-[var(--text-muted)]"
                            }`}>
                              {visibleNotifications.length}
                            </span>
                          </button>
                        </div>

                        {/* Dropdown Quick Actions */}
                        <div className="flex items-center gap-1">
                          {unreadCount > 0 ? (
                            <button 
                              onClick={markAllAsRead}
                              className="text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors px-2 py-1 rounded-md cursor-pointer"
                              title="ทำเครื่องหมายว่าอ่านทั้งหมดแล้ว"
                            >
                              อ่านทั้งหมด
                            </button>
                          ) : visibleNotifications.some(n => n.read) ? (
                            <button 
                              onClick={handleClearReadNotifications}
                              className="text-xs font-medium text-[var(--text-secondary)] hover:text-red-500 transition-colors px-2 py-1 rounded-md hover:bg-red-500/10 cursor-pointer flex items-center gap-1"
                              title="ล้างรายการที่อ่านแล้วออกจากหน้านี้"
                            >
                              <span>ล้างที่อ่านแล้ว</span>
                            </button>
                          ) : null}
                        </div>
                      </div>

                      {/* Dropdown Notification Items List */}
                      <div className="max-h-[360px] overflow-y-auto custom-scrollbar divide-y divide-[var(--border-light)]">
                        {(() => {
                          const itemsToDisplay = dropdownFilter === "unread" ? unreadNotifications : visibleNotifications;
                          
                          if (itemsToDisplay.length === 0) {
                            if (dropdownFilter === "unread") {
                              return (
                                <div className="p-8 text-center text-[var(--text-secondary)] text-xs flex flex-col items-center gap-2">
                                  <div className="w-10 h-10 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                                    <CheckCheck className="w-5 h-5" />
                                  </div>
                                  <span className="font-semibold text-sm text-[var(--text-primary)]">ไม่มีการแจ้งเตือนค้าง</span>
                                  <span className="text-[11px] text-[var(--text-muted)]">คุณได้จัดการหรืออ่านการแจ้งเตือนทั้งหมดแล้ว</span>
                                  {visibleNotifications.length > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => setDropdownFilter("all")}
                                      className="mt-1 text-xs text-[var(--text-primary)] font-medium underline underline-offset-2 cursor-pointer"
                                    >
                                      ดูประวัติการแจ้งเตือน ({visibleNotifications.length})
                                    </button>
                                  )}
                                </div>
                              );
                            }
                            return (
                              <div className="p-8 text-center text-[var(--text-secondary)] text-xs flex flex-col items-center gap-2">
                                <Bell className="w-7 h-7 text-[var(--text-muted)] opacity-50" />
                                <span className="font-semibold text-sm text-[var(--text-primary)]">ไม่มีรายการแจ้งเตือน</span>
                                <span className="text-[11px] text-[var(--text-muted)]">ไม่มีประวัติการแจ้งเตือนในระบบ</span>
                              </div>
                            );
                          }

                          return itemsToDisplay.slice(0, 15).map(notification => {
                            const isUrgent = notification.type === "urgent" || notification.priority === "ด่วนที่สุด" || notification.priority === "ด่วนมาก";
                            return (
                              <div 
                                key={notification.id} 
                                onClick={() => handleNotificationClick(notification)}
                                className={`p-3.5 cursor-pointer transition-colors duration-150 group relative ${
                                  notification.read 
                                    ? "hover:bg-[var(--bg-elevated)]" 
                                    : isUrgent 
                                    ? "bg-red-500/[0.04] hover:bg-red-500/[0.08]" 
                                    : "bg-[var(--bg-elevated)]/60 hover:bg-[var(--bg-elevated)]"
                                }`}
                              >
                                <div className="flex gap-2.5 items-start">
                                  {!notification.read && (
                                    <div className={`w-1.5 h-1.5 rounded-full mt-1.5 shrink-0 ${isUrgent ? 'bg-red-500' : 'bg-[var(--primary-color)]'}`} />
                                  )}
                                  <div className="flex-1 min-w-0">
                                    <div className="flex items-center justify-between gap-1.5">
                                      <h4 className={`text-xs tracking-tight truncate ${notification.read ? "text-[var(--text-secondary)] font-normal" : "text-[var(--text-primary)] font-semibold"}`}>
                                        {notification.title}
                                      </h4>
                                      <div className="flex items-center gap-1 shrink-0">
                                        {notification.docNumber && (
                                          <span className="text-[10px] font-mono tabular-nums text-[var(--text-primary)] px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-light)]">
                                            {notification.docNumber}
                                          </span>
                                        )}
                                        <button
                                          type="button"
                                          onClick={(e) => handleDismissNotification(notification.id, e)}
                                          className="p-1 rounded text-[var(--text-muted)] hover:text-red-500 hover:bg-red-500/10 opacity-60 hover:opacity-100 transition-colors cursor-pointer"
                                          title="ซ่อนการแจ้งเตือนนี้"
                                        >
                                          <X className="w-3.5 h-3.5" />
                                        </button>
                                      </div>
                                    </div>
                                    <p className="text-[11px] text-[var(--text-secondary)] mt-1 line-clamp-2 leading-relaxed">{notification.message}</p>
                                    <div className="flex items-center justify-between mt-1.5">
                                      <span className="text-[10px] font-mono tabular-nums text-[var(--text-muted)]">{notification.timeFormatted || notification.time}</span>
                                      {notification.read && (
                                        <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-medium">อ่านแล้ว</span>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              </div>
                            );
                          });
                        })()}
                      </div>

                      {/* Footer */}
                      <div 
                        className="p-2.5 border-t border-[var(--border-light)] bg-[var(--bg-secondary)] text-center hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
                        onClick={() => {
                          setActiveTab("notifications");
                          setIsNotificationOpen(false);
                        }}
                      >
                        <span className="text-xs font-medium text-[var(--text-primary)]">ดูศูนย์การแจ้งเตือนทั้งหมด</span>
                      </div>
                    </div>
                  </>
                )}
              </div>

             {!isIntegratedShell && (
             <div className="relative">
               <div 
                 onClick={() => setIsProfileDropdownOpen(!isProfileDropdownOpen)}
                 className="flex items-center gap-3 pl-3 sm:pl-4 border-l border-[var(--border-light)] cursor-pointer hover:opacity-80 transition-opacity select-none group"
               >
                 <div className="hidden lg:block text-right">
                   <div className="text-sm font-medium tracking-tight text-[var(--text-primary)]">{currentUser?.firstName} {currentUser?.lastName}</div>
                   <div className="text-xs text-[var(--text-muted)]">{currentUser?.position || currentUser?.role || 'User'}</div>
                 </div>
                 <button className="w-9 h-9 rounded-lg bg-[var(--primary-color)] text-[var(--primary-foreground)] flex items-center justify-center shrink-0 overflow-hidden border border-[var(--border-light)]">
                   {currentUser?.avatar ? (
                     <img src={currentUser.avatar} alt="Avatar" className="w-full h-full object-cover" />
                   ) : (
                     <User className="w-4 h-4" />
                   )}
                 </button>
               </div>

               {/* Profile Dropdown Menu */}
               {isProfileDropdownOpen && (
                 <>
                   <div className="fixed inset-0 z-40" onClick={() => setIsProfileDropdownOpen(false)} />
                   <div className="absolute right-0 mt-2 w-60 bg-[var(--bg-card)] border border-[var(--border-medium)] rounded-[10px] z-50 py-1.5 animate-scale-in origin-top-right">
                     <div className="px-4 py-3 border-b border-[var(--border-light)] lg:hidden bg-[var(--bg-secondary)]">
                       <div className="font-medium text-sm text-[var(--text-primary)]">{currentUser?.firstName} {currentUser?.lastName}</div>
                       <div className="text-xs text-[var(--text-secondary)] mt-0.5">{currentUser?.position || currentUser?.role || 'User'}</div>
                     </div>
                     <button
                       onClick={() => {
                         setIsProfileDropdownOpen(false);
                         setProfileForm({
                           firstName: currentUser?.firstName || '',
                           lastName: currentUser?.lastName || '',
                           position: currentUser?.position || '',
                           department: currentUser?.department || '',
                           currentPassword: '',
                           password: '',
                           confirmPassword: '',
                           avatar: currentUser?.avatar || '',
                           emailNotifications: profileForm.emailNotifications
                         });
                         setIsProfileModalOpen(true);
                       }}
                       className="w-full text-left px-4 py-2.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] flex items-center gap-2.5 transition-colors cursor-pointer"
                     >
                       <User className="w-4 h-4 text-[var(--text-muted)]" /> จัดการโปรไฟล์ส่วนตัว
                     </button>
                      <a
                        href="/dashboard?open_profile=1"
                        target="_top"
                        onClick={() => setIsProfileDropdownOpen(false)}
                        className="w-full text-left px-4 py-2.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] flex items-center gap-2.5 transition-colors"
                      >
                        <ShieldCheck className="w-4 h-4 text-[var(--text-muted)]" /> บัญชีผู้ใช้ &amp; 2FA (ระบบหลัก)
                      </a>
                      {currentUser?.role === 'admin' && (
                        <>
                          <a
                            href="/setting"
                            target="_top"
                            onClick={() => setIsProfileDropdownOpen(false)}
                            className="w-full text-left px-4 py-2.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] flex items-center gap-2.5 transition-colors"
                          >
                            <User className="w-4 h-4 text-[var(--text-muted)]" /> จัดการผู้ใช้ (ระบบหลัก)
                          </a>
                          <a
                            href="/system-settings"
                            target="_top"
                            onClick={() => setIsProfileDropdownOpen(false)}
                            className="w-full text-left px-4 py-2.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] flex items-center gap-2.5 transition-colors"
                          >
                            <SettingsIcon className="w-4 h-4 text-[var(--text-muted)]" /> ตั้งค่าระบบหลัก (องค์กร/SMTP)
                          </a>
                          <button
                            onClick={() => {
                              setIsProfileDropdownOpen(false);
                              setActiveTab('settings');
                            }}
                            className="w-full text-left px-4 py-2.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] flex items-center gap-2.5 transition-colors cursor-pointer"
                          >
                            <SettingsIcon className="w-4 h-4 text-[var(--text-muted)]" /> ตั้งค่าโมดูลสารบรรณ
                          </button>
                        </>
                      )}
                      <a
                        href="/changelog"
                        target="_top"
                        onClick={() => setIsProfileDropdownOpen(false)}
                        className="w-full text-left px-4 py-2.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] flex items-center gap-2.5 transition-colors"
                      >
                        <History className="w-4 h-4 text-[var(--text-muted)]" /> ประวัติเวอร์ชัน &amp; Changelog
                      </a>
                     <div className="my-1 border-t border-[var(--border-light)]" />
                     <button
                       onClick={() => {
                         setIsProfileDropdownOpen(false);
                         onLogout();
                       }}
                       className="w-full text-left px-4 py-2.5 text-sm font-medium text-red-500 hover:bg-red-500/10 flex items-center gap-2.5 transition-colors cursor-pointer"
                     >
                       <LogOut className="w-4 h-4" /> ออกจากระบบ
                     </button>
                   </div>
                 </>
               )}
             </div>
             )}
           </div>
        </header>

        {/* Content Area (natural scrolling in unified Schedule shell so real EJS footer shows seamlessly) */}
        <div className={isUnifiedShell ? "flex-1 flex flex-col" : "flex-1 min-h-0 flex flex-col overflow-y-auto scroll-smooth custom-scrollbar"}>
          <div className="flex-1 w-full p-4 sm:p-6 lg:p-8">
            <div className="max-w-[1440px] w-full mx-auto">
              <Suspense fallback={<div className="py-16 text-center"><LoadingIndicator fullScreen={false} message="กำลังโหลดโมดูลระบบ..." /></div>}>
                {Array.from(visitedTabs).map(tabId => {
                  const isSelected = activeTab === tabId;
                  return (
                    <div 
                      key={tabId}
                      className={isSelected ? "animate-fade-in block" : "hidden"}
                      style={{ display: isSelected ? 'block' : 'none' }}
                    >
                      {renderTabContent(tabId)}
                    </div>
                  );
                })}
              </Suspense>
            </div>
          </div>
          {!isUnifiedShell && <ScheduleFooter />}
        </div>
      </section>

      {/* Modals */}
      <Suspense fallback={null}>
        {isCreateModalOpen && (
          <DocumentFormModal 
            initialData={docToEdit || undefined}
            defaultType={createDocType}
            documents={documents}
            currentYear={currentYear}
            user={currentUser}
            onClose={() => {
              setIsCreateModalOpen(false);
              setDocToEdit(null);
            }} 
            onSave={handleSaveDoc} 
          />
        )}

        {selectedDoc && (
          <DocumentDetailModal 
            doc={selectedDoc} 
            allDocuments={documents}
            user={currentUser}
            onStatusUpdated={refreshData}
            onSelectDoc={(docToSelect) => setSelectedDoc(docToSelect)}
            onEdit={(docToEdit) => {
              setSelectedDoc(null);
              setDocToEdit(docToEdit);
              setIsCreateModalOpen(true);
            }}
            onClose={() => {
              setSelectedDoc(null);
              refreshData();
            }} 
          />
        )}
      </Suspense>

      {/* Profile Modal */}
      {isProfileModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-fade-in">
          <div className="bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] w-full max-w-lg overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--border-light)] bg-[var(--bg-secondary)]">
              <h3 className="font-sans font-semibold text-base text-[var(--text-primary)] flex items-center gap-2">
                <User className="w-4 h-4 text-[var(--text-primary)]" /> จัดการโปรไฟล์ส่วนตัว
              </h3>
              <button 
                onClick={() => setIsProfileModalOpen(false)}
                className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] rounded-lg transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveProfile} className="p-6 space-y-4 max-h-[80vh] overflow-y-auto custom-scrollbar">
              {profileFeedback && (
                <div className={`px-3.5 py-2.5 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                  profileFeedback.type === 'error'
                    ? 'bg-red-500/10 border-red-500/20 text-red-500 dark:text-red-400'
                    : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-600 dark:text-emerald-400'
                }`}>
                  <span>{profileFeedback.message}</span>
                  <button type="button" onClick={() => setProfileFeedback(null)} className="p-0.5 hover:opacity-75 cursor-pointer">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              <div className="flex flex-col items-center mb-6">
                <div className="relative group">
                  <div className="w-24 h-24 rounded-full border-2 border-[var(--border-light)] bg-[var(--bg-elevated)] flex items-center justify-center overflow-hidden relative">
                    {profileForm.avatar ? (
                      <img src={profileForm.avatar} alt="Profile" className="w-full h-full object-cover" />
                    ) : (
                      <User className="w-10 h-10 text-[var(--text-muted)]" />
                    )}
                    <label className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 font-medium flex flex-col items-center justify-center cursor-pointer transition-opacity text-white">
                      <Camera className="w-5 h-5 mb-1" />
                      <span className="text-[10px]">เปลี่ยนรูป</span>
                      <input type="file" className="hidden" accept="image/*" onChange={handleAvatarUpload} />
                    </label>
                  </div>
                  {profileForm.avatar && (
                    <button
                      type="button"
                      onClick={() => setProfileForm(prev => ({ ...prev, avatar: '' }))}
                      className="text-xs text-red-500 mt-2 block w-full text-center hover:underline cursor-pointer"
                    >
                      ลบรูปโปรไฟล์
                    </button>
                  )}
                </div>
              </div>

              <div className="p-3 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-light)] flex items-center justify-between gap-3">
                <p className="text-xs text-[var(--text-secondary)]">
                  ชื่อ-นามสกุล ตำแหน่ง และรหัสผ่านซิงค์อัตโนมัติจากระบบหลัก EDMS (ใช้ร่วมกับระบบปฏิทินและนัดหมาย)
                </p>
                <a
                  href="/dashboard?open_profile=1"
                  target="_top"
                  className="shrink-0 inline-flex items-center gap-1 text-xs font-medium text-[var(--text-primary)] hover:underline"
                >
                  แก้ไขในระบบหลัก
                </a>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">ชื่อจริง</label>
                  <input
                    type="text"
                    readOnly
                    value={profileForm.firstName}
                    className="w-full bg-[var(--bg-elevated)] border border-[var(--border-light)] rounded-lg px-3 py-2 text-sm text-[var(--text-secondary)] cursor-not-allowed outline-none"
                    placeholder="ชื่อจริง..."
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">นามสกุล</label>
                  <input
                    type="text"
                    readOnly
                    value={profileForm.lastName}
                    className="w-full bg-[var(--bg-elevated)] border border-[var(--border-light)] rounded-lg px-3 py-2 text-sm text-[var(--text-secondary)] cursor-not-allowed outline-none"
                    placeholder="นามสกุล..."
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">ตำแหน่ง</label>
                <select
                  value={profileForm.position}
                  onChange={(e) => setProfileForm({ ...profileForm, position: e.target.value })}
                  disabled
                  className="w-full bg-[var(--bg-elevated)] border border-[var(--border-light)] rounded-lg px-3 py-2 text-sm text-[var(--text-secondary)] opacity-75 cursor-not-allowed outline-none"
                >
                  <option value="">-- เลือกตำแหน่งงาน --</option>
                  {positionsList.map((p: any) => (
                    <option key={p.id} value={p.name}>{p.name}</option>
                  ))}
                  {profileForm.position && !positionsList.some(p => p.name === profileForm.position) && (
                    <option value={profileForm.position}>{profileForm.position}</option>
                  )}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">ฝ่าย / กลุ่มงาน</label>
                <select
                  value={profileForm.department}
                  onChange={(e) => setProfileForm({ ...profileForm, department: e.target.value })}
                  disabled={currentUser?.role !== 'admin'}
                  className={`w-full bg-[var(--bg-canvas)] border border-[var(--border-light)] rounded-lg px-3 py-2 text-sm text-[var(--text-primary)] focus:border-[var(--primary-color)] outline-none ${currentUser?.role !== 'admin' ? 'opacity-70 bg-[var(--bg-elevated)] cursor-not-allowed' : ''}`}
                >
                  <option value="">-- เลือกฝ่าย / กลุ่มงาน --</option>
                  {departmentsList.map((d: any) => (
                    <option key={d.id} value={d.name}>{d.name}</option>
                  ))}
                  {profileForm.department && !departmentsList.some(d => d.name === profileForm.department) && (
                    <option value={profileForm.department}>{profileForm.department}</option>
                  )}
                </select>
                {currentUser?.role !== 'admin' && (
                  <p className="text-[11px] text-[var(--text-muted)] mt-1">
                    การเปลี่ยนตำแหน่งหรือฝ่ายงานสงวนสิทธิ์ให้ผู้ดูแลระบบตั้งค่าในระบบหลัก
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">สถานะสิทธิ์การใช้งาน (Role)</label>
                <div className="flex items-center gap-2 px-3 py-2.5 bg-[var(--bg-elevated)] border border-[var(--border-light)] rounded-lg text-sm">
                  <ShieldCheck className="w-4 h-4 text-[var(--text-primary)]" />
                  <span className="font-medium text-[var(--text-primary)]">
                    {currentUser?.role === 'admin' ? 'ผู้ดูแลระบบ (Administrator)' : currentUser?.role === 'moderator' ? 'ผู้ตรวจสอบ / เจ้าหน้าที่สารบรรณ (Moderator)' : 'ผู้ใช้งานทั่วไป (User)'}
                  </span>
                  <span className="ml-auto text-xs px-2 py-0.5 rounded bg-[var(--bg-card)] border border-[var(--border-light)] text-[var(--text-secondary)] font-mono">
                    {currentUser?.role || 'user'}
                  </span>
                </div>
              </div>

              <div className="border-t border-[var(--border-light)] pt-4 mt-2">
                <div className="flex items-center justify-between gap-3 p-3.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-light)]">
                  <div>
                    <h4 className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                      <Key className="w-3.5 h-3.5 text-[var(--text-muted)]" /> รหัสผ่านและความปลอดภัยบัญชี (2FA)
                    </h4>
                    <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                      จัดการการเปลี่ยนรหัสผ่านและการยืนยันตัวตนผ่านระบบหลัก EDMS
                    </p>
                  </div>
                  <a
                    href="/dashboard?open_profile=1"
                    target="_top"
                    className="shrink-0 px-3 py-1.5 rounded-md border border-[var(--border-light)] bg-[var(--bg-card)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
                  >
                    จัดการในระบบหลัก
                  </a>
                </div>
              </div>

              <div className="flex items-center justify-between p-4 bg-[var(--bg-elevated)] border border-[var(--border-light)] rounded-lg mt-4">
                <div>
                  <h4 className="text-sm font-medium text-[var(--text-primary)]">รับการแจ้งเตือนทางอีเมล</h4>
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5">ระบบจะส่งอีเมลแจ้งเตือนเมื่อมีการมอบหมายงานหรืออัปเดตสถานะเอกสาร</p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer shrink-0">
                  <input 
                    type="checkbox" 
                    className="sr-only peer"
                    checked={profileForm.emailNotifications}
                    onChange={(e) => setProfileForm({ ...profileForm, emailNotifications: e.target.checked })}
                  />
                  <div className="w-11 h-6 bg-[var(--border-medium)] peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[var(--primary-color)]"></div>
                </label>
              </div>

              <div className="flex justify-end gap-2.5 pt-4 border-t border-[var(--border-light)]">
                <button
                  type="button"
                  onClick={() => setIsProfileModalOpen(false)}
                  className="px-4 py-2 rounded-lg text-sm font-medium border border-[var(--border-light)] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={isSavingProfile}
                  className="px-5 py-2 rounded-lg text-sm bg-[var(--primary-color)] hover:opacity-90 text-[var(--primary-foreground)] font-medium transition-opacity disabled:opacity-50 cursor-pointer"
                >
                  {isSavingProfile ? 'กำลังบันทึก...' : 'บันทึกการเปลี่ยนแปลง'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Document Confirmation Modal */}
      {deletingDocId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-fade-in">
          <div className="bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] w-full max-w-md overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border-light)] bg-red-500/[0.04]">
              <h3 className="font-sans font-semibold text-base text-red-500 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-red-500" /> ยืนยันการลบหนังสือราชการ
              </h3>
              <button 
                onClick={() => setDeletingDocId(null)}
                className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded-lg transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-sm text-[var(--text-primary)] leading-relaxed">
                คุณต้องการลบหนังสือราชการฉบับนี้ออกจากสารบบ EDMS ใช่หรือไม่? การดำเนินการนี้จะไม่สามารถย้อนคืนได้
              </p>

              <div className="flex justify-end gap-2.5 pt-4 border-t border-[var(--border-light)]">
                <button
                  type="button"
                  onClick={() => setDeletingDocId(null)}
                  className="px-4 py-2 rounded-lg text-sm font-medium border border-[var(--border-light)] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  onClick={confirmDeleteDoc}
                  disabled={isDeletingDoc}
                  className="px-4 py-2 rounded-lg text-sm bg-red-600 hover:bg-red-500 text-white font-medium transition-colors disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  {isDeletingDoc ? 'กำลังลบ...' : 'ยืนยันการลบหนังสือ'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}



      {dashboardToast && (
        <div className={`fixed bottom-4 right-4 z-[9999] max-w-sm bg-[var(--bg-card)] border rounded-[10px] px-4 py-3 flex items-center justify-between gap-3 animate-fade-in ${
          dashboardToast.type === 'error'
            ? 'border-red-500/30 text-red-500 dark:text-red-400'
            : dashboardToast.type === 'success'
            ? 'border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
            : 'border-[var(--border-medium)] text-[var(--text-primary)]'
        }`}>
          <span className="text-xs font-medium">{dashboardToast.message}</span>
          <button
            type="button"
            onClick={() => setDashboardToast(null)}
            className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded-md cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <style>{`
        .custom-scrollbar::-webkit-scrollbar {
          width: 6px;
          height: 6px;
        }
        .custom-scrollbar::-webkit-scrollbar-track {
          background: transparent;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb {
          background: var(--border-medium);
          border-radius: 9999px;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover {
          background: var(--text-muted);
        }
      `}</style>
    </div>
  );
}
