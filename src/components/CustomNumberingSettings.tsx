import React, { useState, useEffect } from 'react';
import { useRealtimeSync } from '../utils/realtimeSync';
import { 
  Hash, 
  Plus, 
  Edit3, 
  Trash2, 
  CheckCircle2, 
  XCircle, 
  Bookmark, 
  RotateCcw, 
  FileText, 
  FolderCheck, 
  Search, 
  Filter, 
  RefreshCw,
  Layers,
  Sparkles,
  Info,
  Calendar,
  Building2,
  Tag,
  AlertCircle,
  Clock,
  Zap,
  Play,
  FolderOpen,
  Activity,
  Cpu,
  ShieldCheck,
  ArrowRight,
  Check,
  Copy,
  Terminal,
  SlidersHorizontal
} from 'lucide-react';
import { ReservedNumber, ScheduledReservation, formatThaiDateString } from '../types';
import { useConfirm } from '../context/ConfirmContext';

export default function CustomNumberingSettings() {
  const { confirm } = useConfirm();
  const [activeSubTab, setActiveSubTab] = useState<'rules' | 'fileCodes' | 'reserved' | 'scheduled'>('rules');
  const [systemCurrentYear, setSystemCurrentYear] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('moi_settings');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.currentYear) return String(parsed.currentYear);
      }
    } catch (e) {}
    return '2569';
  });
  
  // States for Numbering Rules
  const [rules, setRules] = useState<any[]>([]);
  const [loadingRules, setLoadingRules] = useState<boolean>(true);
  const [showRuleModal, setShowRuleModal] = useState<boolean>(false);
  const [editingRule, setEditingRule] = useState<any>(null);

  // States for File Codes
  const [fileCodes, setFileCodes] = useState<any[]>([]);
  const [selectedFileCodeIds, setSelectedFileCodeIds] = useState<number[]>([]);
  const [loadingFileCodes, setLoadingFileCodes] = useState<boolean>(true);
  const [showFileCodeModal, setShowFileCodeModal] = useState<boolean>(false);

  // States for Reserved Numbers
  const [reservedNumbers, setReservedNumbers] = useState<any[]>([]);
  const [loadingReserved, setLoadingReserved] = useState<boolean>(true);
  const [showReserveModal, setShowReserveModal] = useState<boolean>(false);
  const [reservedFilterDept, setReservedFilterDept] = useState<string>('ALL');
  const [reservedFilterStatus, setReservedFilterStatus] = useState<string>('ALL');
  const [reservedFilterDocType, setReservedFilterDocType] = useState<string>('ALL');
  const [reservedFilterDate, setReservedFilterDate] = useState<string>('');
  const [reservedSearchTerm, setReservedSearchTerm] = useState<string>('');
  const [selectedReservedIds, setSelectedReservedIds] = useState<number[]>([]);

  // States for Scheduled Auto-Reservations
  const [scheduledReservations, setScheduledReservations] = useState<any[]>([]);
  const [loadingScheduled, setLoadingScheduled] = useState<boolean>(true);
  const [showScheduleModal, setShowScheduleModal] = useState<boolean>(false);
  const [editingSchedule, setEditingSchedule] = useState<any>(null);
  const [runningScheduleId, setRunningScheduleId] = useState<number | null>(null);

  const [scheduleFormData, setScheduleFormData] = useState<any>({
    name: 'จองเลขหนังสือส่งประจำวัน (รอบ 18.00 น.)',
    department: 'ฝ่ายยุทธศาสตร์และการจัดการ',
    docType: 'หนังสือส่ง',
    prefix: 'รย 0021',
    count: 5,
    scheduleType: 'daily',
    scheduledTime: '18:00',
    reservedFor: 'จองเลขอัตโนมัติทุกวัน เวลา 18:00 น. สำหรับออกหนังสือรับ-ส่งช่วงเย็น',
    reservedBy: 'ระบบอัตโนมัติ (Schedule 18:00)',
    dateOption: 'current_date',
    specificDate: '',
    isActive: true
  });

  // Preview calculator state
  const [previewDept, setPreviewDept] = useState<string>('ฝ่ายยุทธศาสตร์และการจัดการ');
  const [previewDocType, setPreviewDocType] = useState<string>('หนังสือรับ');
  const [previewIsCircular, setPreviewIsCircular] = useState<boolean>(false);

  // Search and filter states for Rules & File Codes
  const [rulesSearch, setRulesSearch] = useState<string>('');
  const [rulesFilterDept, setRulesFilterDept] = useState<string>('ALL');
  const [rulesFilterDocType, setRulesFilterDocType] = useState<string>('ALL');
  const [fileCodesSearch, setFileCodesSearch] = useState<string>('');
  const [fileCodesFilterDept, setFileCodesFilterDept] = useState<string>('ALL');
  const [copiedDemo, setCopiedDemo] = useState<boolean>(false);

  // Notifications
  const [toastMsg, setToastMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Modal Form States
  const [ruleFormData, setRuleFormData] = useState<any>({
    ruleName: '',
    department: 'ฝ่ายยุทธศาสตร์และการจัดการ',
    divisionCode: '0021',
    docType: 'หนังสือส่ง',
    prefixPattern: 'รย 0021',
    currentSeq: 1,
    year: systemCurrentYear,
    isActive: true,
    description: ''
  });

  const [fileCodeFormData, setFileCodeFormData] = useState<any>({
    code: '',
    name: '',
    department: 'ฝ่ายยุทธศาสตร์และการจัดการ',
    description: ''
  });

  const [reserveFormData, setReserveFormData] = useState<any>({
    ruleId: '',
    department: 'ฝ่ายยุทธศาสตร์และการจัดการ',
    docType: 'หนังสือส่ง',
    prefix: 'รย 0021',
    startSeq: 1,
    count: 1,
    isCircular: false,
    reservedBy: 'ผู้ดูแลระบบสารบรรณ',
    reservedFor: 'จองเลขล่วงหน้าสำหรับโครงการสำคัญ',
    reservedDate: new Date().toISOString().split('T')[0],
    expiresAt: '2026-12-31'
  });

  const showNotification = (type: 'success' | 'error', text: string) => {
    setToastMsg({ type, text });
    setTimeout(() => setToastMsg(null), 3500);
  };

  // Fetch Data Functions
  const fetchRules = async () => {
    setLoadingRules(true);
    try {
      const res = await fetch('/api/numbering-rules');
      if (res.ok) {
        const data = await res.json();
        setRules(data);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoadingRules(false);
    }
  };

  const fetchFileCodes = async () => {
    setLoadingFileCodes(true);
    try {
      const res = await fetch('/api/file-codes');
      if (res.ok) {
        const data = await res.json();
        setFileCodes(data);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoadingFileCodes(false);
    }
  };

  const fetchReservedNumbers = async () => {
    setLoadingReserved(true);
    try {
      const res = await fetch('/api/reserved-numbers');
      if (res.ok) {
        const data = await res.json();
        setReservedNumbers(data);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoadingReserved(false);
    }
  };

  const fetchScheduled = async () => {
    setLoadingScheduled(true);
    try {
      const res = await fetch('/api/scheduled-reservations');
      if (res.ok) {
        const data = await res.json();
        setScheduledReservations(data);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoadingScheduled(false);
    }
  };

  const fetchSystemSettings = async () => {
    try {
      const res = await fetch('/api/settings');
      if (res.ok) {
        const data = await res.json();
        if (data.currentYear) {
          setSystemCurrentYear(String(data.currentYear));
        }
      }
    } catch (err) {
      console.error('Error fetching settings:', err);
    }
  };

  useEffect(() => {
    fetchSystemSettings();
    fetchRules();
    fetchFileCodes();
    fetchReservedNumbers();
    fetchScheduled();
  }, []);

  useRealtimeSync(['DOCUMENTS_UPDATED', 'NUMBERING_RULES_UPDATED', 'TAB_FOCUSED', 'DATA_UPDATED'], () => {
    fetchRules();
  });

  const handleSyncRules = async () => {
    try {
      const res = await fetch('/api/numbering-rules/sync', { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        setRules(data.rules || []);
        showNotification('success', `ตรวจสอบและซิงค์ลำดับปัจจุบันตรงกับฐานข้อมูลจริงเรียบร้อย (ปรับปรุง ${data.syncedCount || 0} รายการ)`);
      } else {
        showNotification('error', 'ไม่สามารถซิงค์ลำดับเลขหนังสือได้');
      }
    } catch (err) {
      showNotification('error', 'เกิดข้อผิดพลาดในการเชื่อมต่อเซิร์ฟเวอร์');
    }
  };

  // Save/Update Scheduled Reservation Task
  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const method = editingSchedule ? 'PUT' : 'POST';
      const url = editingSchedule ? `/api/scheduled-reservations/${editingSchedule.id}` : '/api/scheduled-reservations';
      
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(scheduleFormData)
      });

      const resData = await res.json().catch(() => ({}));

      if (res.ok && resData.success !== false) {
        showNotification('success', editingSchedule ? 'อัปเดตการตั้งเวลาจองเลขอัตโนมัติเรียบร้อย' : 'เพิ่มการตั้งเวลาจองเลขอัตโนมัติเรียบร้อย');
        setShowScheduleModal(false);
        setEditingSchedule(null);
        fetchScheduled();
      } else {
        const errorMsg = resData.error || resData.details || 'เกิดข้อผิดพลาดในการบันทึกการตั้งเวลา';
        showNotification('error', errorMsg);
      }
    } catch (err) {
      showNotification('error', 'ไม่สามารถเชื่อมต่อเครื่องแม่ข่ายได้');
    }
  };

  const handleToggleSchedule = async (id: number) => {
    try {
      const res = await fetch(`/api/scheduled-reservations/${id}/toggle`, { method: 'POST' });
      if (res.ok) {
        showNotification('success', 'เปลี่ยนสถานะเปิด/ปิดใช้งานการตั้งเวลาเรียบร้อย');
        fetchScheduled();
      }
    } catch (err) {
      showNotification('error', 'ไม่สามารถเปลี่ยนสถานะการตั้งเวลาได้');
    }
  };

  const handleDeleteSchedule = async (id: number, name: string) => {
    const confirmed = await confirm({
      title: 'ยืนยันการลบการตั้งเวลาจองอัตโนมัติ',
      message: `คุณแน่ใจหรือไม่ว่าต้องการลบการตั้งเวลาจองอัตโนมัติ "${name}"?`,
      type: 'delete',
      confirmText: 'ยืนยันการลบ',
      cancelText: 'ยกเลิก'
    });
    if (!confirmed) return;
    try {
      const res = await fetch(`/api/scheduled-reservations/${id}`, { method: 'DELETE' });
      if (res.ok) {
        showNotification('success', 'ลบการตั้งเวลาจองเลขอัตโนมัติเรียบร้อย');
        fetchScheduled();
      }
    } catch (err) {
      showNotification('error', 'ไม่สามารถลบการตั้งเวลาจองเลขอัตโนมัติได้');
    }
  };

  const handleRunScheduleNow = async (id: number, name: string) => {
    setRunningScheduleId(id);
    try {
      const res = await fetch(`/api/scheduled-reservations/${id}/run-now`, { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        const numStrings = data.items ? data.items.map((i: any) => i.numberString).join(', ') : '';
        showNotification('success', `ทำจองเลขอัตโนมัติสำเร็จ! ได้รับเลข: ${numStrings}`);
        fetchScheduled();
        fetchReservedNumbers();
      } else {
        showNotification('error', 'ไม่สามารถรันจองเลขอัตโนมัติได้');
      }
    } catch (err) {
      showNotification('error', 'เกิดข้อผิดพลาดในการรันจองเลขอัตโนมัติ');
    } finally {
      setRunningScheduleId(null);
    }
  };

  const handleDeleteReservedNumber = async (id: number, numberString: string) => {
    const confirmed = await confirm({
      title: 'ยืนยันการลบเลขจอง/เลขสำรอง',
      message: `คุณต้องการลบเลข "${numberString}" ออกจากคลังใช่หรือไม่? การลบนี้ไม่สามารถย้อนกลับได้`,
      type: 'delete',
      confirmText: 'ยืนยันการลบ',
      cancelText: 'ยกเลิก'
    });
    if (!confirmed) return;

    try {
      const res = await fetch(`/api/reserved-numbers/${id}`, { method: 'DELETE' });
      if (res.ok) {
        showNotification('success', `ลบเลข ${numberString} ออกจากคลังเรียบร้อยแล้ว`);
        fetchReservedNumbers();
      } else {
        showNotification('error', 'ไม่สามารถลบเลขจองได้');
      }
    } catch (err) {
      console.error('Error deleting reserved number:', err);
      showNotification('error', 'เกิดข้อผิดพลาดในการลบเลขจอง');
    }
  };

  const handleClearReservedNumbers = async () => {
    const confirmed = await confirm({
      title: 'ยืนยันการล้างคลังเลขจองทั้งหมด',
      message: 'คุณต้องการลบเลขจอง/เลขสำรองทั้งหมดในคลังใช่หรือไม่? การกระทำนี้ไม่สามารถย้อนกลับได้',
      type: 'delete',
      confirmText: 'ยืนยันล้างทั้งหมด',
      cancelText: 'ยกเลิก'
    });
    if (!confirmed) return;

    try {
      const res = await fetch('/api/reserved-numbers', { method: 'DELETE' });
      if (res.ok) {
        showNotification('success', 'ล้างคลังเลขจองทั้งหมดเรียบร้อยแล้ว');
        setSelectedReservedIds([]);
        fetchReservedNumbers();
      } else {
        showNotification('error', 'ไม่สามารถล้างคลังเลขจองได้');
      }
    } catch (err) {
      console.error('Error clearing reserved numbers:', err);
      showNotification('error', 'เกิดข้อผิดพลาดในการล้างคลังเลขจอง');
    }
  };

  const handleBatchDeleteReserved = async () => {
    if (selectedReservedIds.length === 0) return;
    
    const confirmed = await confirm({
      title: 'ยืนยันการลบเลขจองที่เลือก',
      message: `คุณต้องการลบเลขจองที่เลือกจำนวน ${selectedReservedIds.length} รายการ ใช่หรือไม่?`,
      type: 'delete',
      confirmText: 'ยืนยันการลบ',
      cancelText: 'ยกเลิก'
    });
    if (!confirmed) return;

    try {
      const res = await fetch('/api/reserved-numbers/batch-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: selectedReservedIds })
      });
      if (res.ok) {
        showNotification('success', `ลบรายการที่เลือกจำนวน ${selectedReservedIds.length} รายการ เรียบร้อยแล้ว`);
        setSelectedReservedIds([]);
        fetchReservedNumbers();
      } else {
        showNotification('error', 'ไม่สามารถลบรายการที่เลือกได้');
      }
    } catch (err) {
      console.error('Error batch deleting reserved numbers:', err);
      showNotification('error', 'เกิดข้อผิดพลาดในการลบรายการที่เลือก');
    }
  };

  const toggleReservedSelection = (id: number) => {
    setSelectedReservedIds(prev => 
      prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]
    );
  };

  const toggleAllReservedSelection = () => {
    if (selectedReservedIds.length === filteredReserved.length) {
      setSelectedReservedIds([]);
    } else {
      setSelectedReservedIds(filteredReserved.map(r => r.id));
    }
  };

  // Save/Update Rule
  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    const confirmed = await confirm({
      title: editingRule ? 'ยืนยันการบันทึกแก้ไขกฎการออกเลข' : 'ยืนยันการเพิ่มกฎการออกเลขใหม่',
      message: editingRule 
        ? `คุณต้องการบันทึกการแก้ไขกฎ "${ruleFormData.docType}" (${ruleFormData.prefixPattern}) ใช่หรือไม่?`
        : `คุณต้องการเพิ่มกฎการออกเลขสำหรับประเภท "${ruleFormData.docType}" ใช่หรือไม่?`,
      type: editingRule ? 'edit' : 'info',
      confirmText: editingRule ? 'ยืนยันบันทึกแก้ไข' : 'ยืนยันเพิ่มกฎ',
      cancelText: 'ยกเลิก'
    });
    if (!confirmed) return;

    try {
      const url = editingRule ? `/api/numbering-rules/${editingRule.id}` : '/api/numbering-rules';
      const method = editingRule ? 'PUT' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(ruleFormData)
      });
      if (res.ok) {
        showNotification('success', editingRule ? 'อัปเดตกฎการออกเลขเรียบร้อย' : 'เพิ่มกฎการออกเลขใหม่เรียบร้อย');
        setShowRuleModal(false);
        setEditingRule(null);
        fetchRules();
      } else {
        const errData = await res.json().catch(() => ({}));
        showNotification('error', errData.error || 'เกิดข้อผิดพลาดในการบันทึกข้อมูล');
      }
    } catch (err) {
      showNotification('error', 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์');
    }
  };

  const handleDeleteRule = async (id: number) => {
    const confirmed = await confirm({
      title: 'ยืนยันการลบกฎการออกเลข',
      message: 'คุณต้องการลบกฎการออกเลขนี้ใช่หรือไม่? การลบอาจส่งผลต่อรูปแบบการออกเลขของเอกสารใหม่',
      type: 'delete',
      confirmText: 'ยืนยันการลบ',
      cancelText: 'ยกเลิก'
    });
    if (!confirmed) return;
    try {
      const res = await fetch(`/api/numbering-rules/${id}`, { method: 'DELETE' });
      if (res.ok) {
        showNotification('success', 'ลบกฎการออกเลขเรียบร้อยแล้ว');
        fetchRules();
      }
    } catch (err) {
      showNotification('error', 'เกิดข้อผิดพลาดในการลบกฎ');
    }
  };

  // Save File Code
  const handleSaveFileCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const confirmed = await confirm({
      title: 'ยืนยันการเพิ่มรหัสหมวดแฟ้ม',
      message: `คุณต้องการบันทึกรหัสหมวดแฟ้ม "${fileCodeFormData.code} - ${fileCodeFormData.name}" ใช่หรือไม่?`,
      type: 'info',
      confirmText: 'ยืนยันการบันทึก',
      cancelText: 'ยกเลิก'
    });
    if (!confirmed) return;
    try {
      const res = await fetch('/api/file-codes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(fileCodeFormData)
      });
      if (res.ok) {
        showNotification('success', 'เพิ่มรหัสหมวดแฟ้มเรียบร้อยแล้ว');
        setShowFileCodeModal(false);
        setFileCodeFormData({ code: '', name: '', department: 'ฝ่ายยุทธศาสตร์และการจัดการ', description: '' });
        fetchFileCodes();
      }
    } catch (err) {
      showNotification('error', 'เกิดข้อผิดพลาดในการบันทึกรหัสแฟ้ม');
    }
  };

  const handleDeleteFileCode = async (id: number) => {
    const confirmed = await confirm({
      title: 'ยืนยันการลบรหัสหมวดแฟ้ม',
      message: 'คุณต้องการลบรหัสหมวดแฟ้มนี้ใช่หรือไม่?',
      type: 'delete',
      confirmText: 'ยืนยันการลบ',
      cancelText: 'ยกเลิก'
    });
    if (!confirmed) return;
    try {
      const res = await fetch(`/api/file-codes/${id}`, { method: 'DELETE' });
      if (res.ok) {
        showNotification('success', 'ลบรหัสหมวดแฟ้มเรียบร้อย');
        fetchFileCodes();
      }
    } catch (err) {
      showNotification('error', 'เกิดข้อผิดพลาดในการลบ');
    }
  };

  const handleClearFileCodes = async () => {
    const confirmed = await confirm({
      title: 'ยืนยันการล้างรหัสหมวดแฟ้มทั้งหมด',
      message: 'คุณต้องการลบรหัสหมวดแฟ้มทั้งหมดในระบบใช่หรือไม่? การกระทำนี้ไม่สามารถย้อนกลับได้',
      type: 'delete',
      confirmText: 'ยืนยันล้างทั้งหมด',
      cancelText: 'ยกเลิก'
    });
    if (!confirmed) return;

    try {
      const res = await fetch('/api/file-codes', { method: 'DELETE' });
      if (res.ok) {
        showNotification('success', 'ล้างรหัสหมวดแฟ้มทั้งหมดเรียบร้อยแล้ว');
        setSelectedFileCodeIds([]);
        fetchFileCodes();
      } else {
        showNotification('error', 'ไม่สามารถล้างรหัสหมวดแฟ้มได้');
      }
    } catch (err) {
      console.error('Error clearing file codes:', err);
      showNotification('error', 'เกิดข้อผิดพลาดในการล้างรหัสหมวดแฟ้ม');
    }
  };

  const handleBatchDeleteFileCodes = async () => {
    if (selectedFileCodeIds.length === 0) return;
    
    const confirmed = await confirm({
      title: 'ยืนยันการลบรหัสหมวดแฟ้มที่เลือก',
      message: `คุณต้องการลบรหัสหมวดแฟ้มที่เลือกจำนวน ${selectedFileCodeIds.length} รายการ ใช่หรือไม่?`,
      type: 'delete',
      confirmText: 'ยืนยันการลบ',
      cancelText: 'ยกเลิก'
    });
    if (!confirmed) return;

    try {
      const res = await fetch('/api/file-codes/batch-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: selectedFileCodeIds })
      });
      if (res.ok) {
        showNotification('success', `ลบรหัสแฟ้มที่เลือกจำนวน ${selectedFileCodeIds.length} รายการ เรียบร้อยแล้ว`);
        setSelectedFileCodeIds([]);
        fetchFileCodes();
      } else {
        showNotification('error', 'ไม่สามารถลบรายการที่เลือกได้');
      }
    } catch (err) {
      console.error('Error batch deleting file codes:', err);
      showNotification('error', 'เกิดข้อผิดพลาดในการลบรายการที่เลือก');
    }
  };

  const toggleFileCodeSelection = (id: number) => {
    setSelectedFileCodeIds(prev => 
      prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]
    );
  };

  const toggleAllFileCodeSelection = () => {
    if (selectedFileCodeIds.length === fileCodes.length) {
      setSelectedFileCodeIds([]);
    } else {
      setSelectedFileCodeIds(fileCodes.map(c => c.id));
    }
  };

  // Reserve Numbers
  const handleReserveNumbers = async (e: React.FormEvent) => {
    e.preventDefault();
    const confirmed = await confirm({
      title: 'ยืนยันการจองเลขหนังสือ',
      message: `คุณต้องการสำรอง/จองเลขหนังสือประเภท "${reserveFormData.docType}" จำนวน ${reserveFormData.count} เลข ใช่หรือไม่?`,
      type: 'info',
      confirmText: 'ยืนยันการจองเลข',
      cancelText: 'ยกเลิก'
    });
    if (!confirmed) return;
    try {
      const res = await fetch('/api/reserved-numbers/reserve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reserveFormData)
      });
      if (res.ok) {
        showNotification('success', `สำรอง/จองเลขหนังสือเรียบร้อยแล้วจำนวน ${reserveFormData.count} เลข`);
        setShowReserveModal(false);
        fetchReservedNumbers();
        fetchRules();
      }
    } catch (err) {
      showNotification('error', 'เกิดข้อผิดพลาดในการจองเลข');
    }
  };

  // Compute Live Demo Generated Number
  const getDemoGeneratedNumber = () => {
    const isDocTypeMatching = (ruleDocType: string) => {
      if (previewDocType === 'หนังสือส่ง') {
        return ruleDocType === 'หนังสือส่ง' || ruleDocType === 'หนังสือภายนอก';
      }
      return ruleDocType === previewDocType;
    };

    const isCentral = previewDept === 'ทุกฝ่ายงาน';

    const matchedRule = rules.find(r => 
      r.isActive && 
      isDocTypeMatching(r.docType) && 
      (isCentral 
        ? (r.department === 'ทุกฝ่ายงาน' || r.runningScope === 'global' || (r.ruleName && r.ruleName.includes('สารบรรณกลาง')))
        : (r.department === previewDept))
    ) || rules.find(r => 
      r.isActive && 
      isDocTypeMatching(r.docType) && 
      (r.department === 'ทุกฝ่ายงาน' || r.runningScope === 'global' || (r.ruleName && r.ruleName.includes('สารบรรณกลาง')))
    ) || rules.find(r => r.isActive && isDocTypeMatching(r.docType));

    const nextSeq = (matchedRule?.currentSeq || 0) + 1;

    if (previewDocType === 'หนังสือรับ') {
      const prefix = matchedRule?.prefixPattern || '';
      return prefix ? `${prefix}/${nextSeq}` : String(nextSeq);
    }

    if (['คำสั่ง', 'ประกาศ', 'หนังสือรับรอง'].includes(previewDocType)) {
      const prefix = matchedRule?.prefixPattern || previewDocType;
      const yr = matchedRule?.year || systemCurrentYear;
      return `${prefix} ${nextSeq}/${yr}`;
    } else {
      let defaultPrefix = 'รย 0021';
      if (previewDocType === 'หนังสือส่ง' && !isCentral) {
        if (previewDept === 'ฝ่ายยุทธศาสตร์และการจัดการ') defaultPrefix = 'รย 0021.1';
        else if (previewDept === 'ฝ่ายสงเคราะห์ผู้ประสบภัย') defaultPrefix = 'รย 0021.2';
        else if (previewDept === 'ฝ่ายป้องกันและปฏิบัติการ') defaultPrefix = 'รย 0021.3';
      }
      const prefix = matchedRule?.prefixPattern || defaultPrefix;
      const circ = previewIsCircular ? (prefix.includes('ว') ? '' : 'ว ') : '';
      return `${prefix}/${circ}${nextSeq}`;
    }
  };

  // Filtered Reserved Numbers
  const filteredReserved = reservedNumbers.filter(item => {
    const matchDept = reservedFilterDept === 'ALL' || item.department === reservedFilterDept;
    const matchStatus = reservedFilterStatus === 'ALL' || item.status === reservedFilterStatus;
    
    const matchesDocType = (itemType: string, filterType: string) => {
      if (filterType === 'ALL') return true;
      if (filterType === 'หนังสือส่ง' || filterType === 'หนังสือภายนอก') return itemType === 'หนังสือส่ง' || itemType === 'หนังสือภายนอก';
      if (filterType === 'หนังสือรับ') return itemType === 'หนังสือรับ' || itemType === 'หนังสือเข้า';
      return itemType === filterType;
    };
    const matchType = matchesDocType(item.docType || '', reservedFilterDocType);

    let matchDate = true;
    if (reservedFilterDate) {
      const itemDate = (item.reservedDate || item.createdAt || '').split('T')[0];
      matchDate = itemDate === reservedFilterDate;
    }

    let matchSearch = true;
    if (reservedSearchTerm.trim()) {
      const term = reservedSearchTerm.toLowerCase();
      const numStr = (item.numberString || '').toLowerCase();
      const byStr = (item.reservedBy || '').toLowerCase();
      const forStr = (item.reservedFor || '').toLowerCase();
      const deptStr = (item.department || '').toLowerCase();
      const seqStr = String(item.seqNumber || '');
      matchSearch = numStr.includes(term) || byStr.includes(term) || forStr.includes(term) || deptStr.includes(term) || seqStr.includes(term);
    }

    return matchDept && matchStatus && matchType && matchDate && matchSearch;
  });

  // Filtered Rules
  const filteredRules = rules.filter(rule => {
    const matchDept = rulesFilterDept === 'ALL' || rule.department === rulesFilterDept;
    const matchDocType = rulesFilterDocType === 'ALL' || 
      (rulesFilterDocType === 'หนังสือส่ง' ? (rule.docType === 'หนังสือส่ง' || rule.docType === 'หนังสือภายนอก') : rule.docType === rulesFilterDocType);
    const matchSearch = !rulesSearch.trim() || 
      (rule.ruleName || '').toLowerCase().includes(rulesSearch.toLowerCase()) ||
      (rule.prefixPattern || '').toLowerCase().includes(rulesSearch.toLowerCase()) ||
      (rule.department || '').toLowerCase().includes(rulesSearch.toLowerCase()) ||
      (rule.description || '').toLowerCase().includes(rulesSearch.toLowerCase());
    return matchDept && matchDocType && matchSearch;
  });

  // Filtered File Codes
  const filteredFileCodes = fileCodes.filter(fc => {
    const matchDept = fileCodesFilterDept === 'ALL' || fc.department === fileCodesFilterDept;
    const matchSearch = !fileCodesSearch.trim() ||
      (fc.code || '').toLowerCase().includes(fileCodesSearch.toLowerCase()) ||
      (fc.name || '').toLowerCase().includes(fileCodesSearch.toLowerCase()) ||
      (fc.department || '').toLowerCase().includes(fileCodesSearch.toLowerCase()) ||
      (fc.description || '').toLowerCase().includes(fileCodesSearch.toLowerCase());
    return matchDept && matchSearch;
  });

  const handleCopyDemo = () => {
    const num = getDemoGeneratedNumber();
    if (navigator.clipboard) {
      navigator.clipboard.writeText(num);
      setCopiedDemo(true);
      setTimeout(() => setCopiedDemo(false), 2000);
    }
  };

  return (
    <div className="space-y-6">
      {/* Toast Notification */}
      {toastMsg && (
        <div className={`fixed top-5 right-5 z-50 px-4 py-3 rounded-[10px] bg-[var(--bg-card)] border flex items-center gap-2 text-sm font-medium ${
          toastMsg.type === 'success' ? 'text-emerald-700 dark:text-emerald-300 border-emerald-500/30' : 'text-rose-700 dark:text-rose-300 border-rose-500/30'
        }`}>
          {toastMsg.type === 'success' ? <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" /> : <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400" />}
          {toastMsg.text}
        </div>
      )}

      {/* Official Government Command Header */}
      <div className="pb-4 border-b border-[var(--border-light)] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2.5 flex-wrap text-[11px] font-mono">
            <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-semibold">
              ระบบทะเบียนสารบรรณกลาง · พร้อมใช้งาน
            </span>
            <span className="text-[var(--text-muted)]">·</span>
            <span className="text-[var(--text-secondary)] tabular-nums">
              ปี พ.ศ. {systemCurrentYear}
            </span>
          </div>
          <h1 className="text-xl lg:text-2xl font-semibold text-[var(--text-primary)] tracking-tight flex items-center gap-2.5">
            <Hash className="w-5 h-5 text-[var(--primary-color)] shrink-0" />
            ระบบตั้งค่าเลขที่หนังสือและรหัสหมวดแฟ้มราชการ
          </h1>
          <p className="text-xs text-[var(--text-secondary)] max-w-2xl leading-relaxed">
            ศูนย์ควบคุมการจัดสรรเลขสารบรรณอัตโนมัติตามระเบียบสำนักนายกรัฐมนตรีฯ โครงสร้างรหัสหมวดแฟ้มจำแนกตามกอง/ฝ่าย พร้อมระบบจำลองการออกเลขแบบเรียลไทม์และคลังเลขสำรอง
          </p>
        </div>

        {/* Top Quick Actions */}
        <div className="flex items-center gap-2.5 flex-wrap shrink-0">
          {activeSubTab === 'rules' && (
            <>
              <button
                onClick={handleSyncRules}
                className="px-3.5 py-2 bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-light)] text-xs font-semibold rounded-lg transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap"
                title="ตรวจสอบและปรับปรุงลำดับปัจจุบันให้ตรงกับข้อมูลจริงในฐานข้อมูล"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                ซิงค์ลำดับปัจจุบัน
              </button>
              <button
                onClick={() => {
                  setEditingRule(null);
                  setRuleFormData({
                    ruleName: '',
                    department: 'ฝ่ายยุทธศาสตร์และการจัดการ',
                    divisionCode: '0021',
                    docType: 'หนังสือส่ง',
                    prefixPattern: 'รย 0021',
                    currentSeq: 1,
                    year: systemCurrentYear,
                    isActive: true,
                    description: ''
                  });
                  setShowRuleModal(true);
                }}
                className="px-4 py-2 bg-[var(--primary-color)] hover:bg-[var(--primary-hover)] text-[var(--primary-foreground)] text-xs font-semibold rounded-lg transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4" /> เพิ่มกฎออกเลขใหม่
              </button>
            </>
          )}

          {activeSubTab === 'fileCodes' && (
            <button
              onClick={() => {
                setFileCodeFormData({ code: '', name: '', department: 'ฝ่ายยุทธศาสตร์และการจัดการ', description: '' });
                setShowFileCodeModal(true);
              }}
              className="px-4 py-2 bg-[var(--primary-color)] hover:bg-[var(--primary-hover)] text-[var(--primary-foreground)] text-xs font-semibold rounded-lg transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" /> เพิ่มรหัสหมวดแฟ้มใหม่
            </button>
          )}

          {activeSubTab === 'reserved' && (
            <button
              onClick={() => setShowReserveModal(true)}
              className="px-4 py-2 bg-[var(--primary-color)] hover:bg-[var(--primary-hover)] text-[var(--primary-foreground)] text-xs font-semibold rounded-lg transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap"
            >
              <Bookmark className="w-4 h-4" /> สำรอง/จองเลขหนังสือ
            </button>
          )}

          {activeSubTab === 'scheduled' && (
            <button
              onClick={() => {
                setEditingSchedule(null);
                setScheduleFormData({
                  name: 'จองเลขหนังสือส่งประจำวัน (รอบ 18.00 น.)',
                  department: 'ฝ่ายยุทธศาสตร์และการจัดการ',
                  docType: 'หนังสือส่ง',
                  prefix: 'รย 0021',
                  count: 5,
                  scheduleType: 'daily',
                  scheduledTime: '18:00',
                  reservedFor: 'จองเลขอัตโนมัติทุกวัน เวลา 18:00 น. สำหรับออกหนังสือรับ-ส่งช่วงเย็น',
                  reservedBy: 'ระบบอัตโนมัติ (Schedule 18:00)',
                  dateOption: 'current_date',
                  specificDate: '',
                  isActive: true
                });
                setShowScheduleModal(true);
              }}
              className="px-4 py-2 bg-[var(--primary-color)] hover:bg-[var(--primary-hover)] text-[var(--primary-foreground)] text-xs font-semibold rounded-lg transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap"
            >
              <Clock className="w-4 h-4" /> ตั้งเวลาจองอัตโนมัติ
            </button>
          )}
        </div>
      </div>

      {/* 4 Summary Status Tiles (Level-1 directly on canvas) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div
          onClick={() => setActiveSubTab('rules')}
          className={`p-4 rounded-[10px] border transition-colors cursor-pointer ${
            activeSubTab === 'rules'
              ? 'bg-[var(--bg-card)] border-[var(--primary-color)] ring-1 ring-[var(--primary-color)]/20'
              : 'bg-[var(--bg-card)] border-[var(--border-light)] hover:border-[var(--border-medium)]'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-[var(--text-secondary)]">กฎออกเลขเปิดใช้งาน</span>
            <Layers className="w-4 h-4 text-[var(--primary-color)]" />
          </div>
          <div className="mt-2 flex items-baseline gap-1.5 font-mono tabular-nums">
            <span className="text-xl font-semibold text-[var(--text-primary)]">{rules.filter(r => r.isActive).length}</span>
            <span className="text-xs text-[var(--text-muted)]">/ {rules.length} กฎ</span>
          </div>
          <div className="mt-1 text-[10px] text-[var(--text-muted)]">สารบรรณกลาง & ฝ่ายงาน</div>
        </div>

        <div
          onClick={() => setActiveSubTab('fileCodes')}
          className={`p-4 rounded-[10px] border transition-colors cursor-pointer ${
            activeSubTab === 'fileCodes'
              ? 'bg-[var(--bg-card)] border-[var(--primary-color)] ring-1 ring-[var(--primary-color)]/20'
              : 'bg-[var(--bg-card)] border-[var(--border-light)] hover:border-[var(--border-medium)]'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-[var(--text-secondary)]">รหัสหมวดแฟ้มดิจิทัล</span>
            <FolderOpen className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-1.5 font-mono tabular-nums">
            <span className="text-xl font-semibold text-[var(--text-primary)]">{fileCodes.length}</span>
            <span className="text-xs text-[var(--text-muted)] font-sans">หมวดแฟ้ม</span>
          </div>
          <div className="mt-1 text-[10px] text-[var(--text-muted)]">มาตรฐานงานสารบรรณ</div>
        </div>

        <div
          onClick={() => setActiveSubTab('reserved')}
          className={`p-4 rounded-[10px] border transition-colors cursor-pointer ${
            activeSubTab === 'reserved'
              ? 'bg-[var(--bg-card)] border-[var(--primary-color)] ring-1 ring-[var(--primary-color)]/20'
              : 'bg-[var(--bg-card)] border-[var(--border-light)] hover:border-[var(--border-medium)]'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-[var(--text-secondary)]">คลังเลขพร้อมใช้งาน</span>
            <Bookmark className="w-4 h-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-1.5 font-mono tabular-nums">
            <span className="text-xl font-semibold text-amber-600 dark:text-amber-400">{reservedNumbers.filter(r => r.status === 'available').length}</span>
            <span className="text-xs text-[var(--text-muted)]">/ {reservedNumbers.length} ทั้งหมด</span>
          </div>
          <div className="mt-1 text-[10px] text-[var(--text-muted)]">เลขจอง + เลขคืนจากยกเลิก</div>
        </div>

        <div
          onClick={() => setActiveSubTab('scheduled')}
          className={`p-4 rounded-[10px] border transition-colors cursor-pointer ${
            activeSubTab === 'scheduled'
              ? 'bg-[var(--bg-card)] border-[var(--primary-color)] ring-1 ring-[var(--primary-color)]/20'
              : 'bg-[var(--bg-card)] border-[var(--border-light)] hover:border-[var(--border-medium)]'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-[var(--text-secondary)]">ตั้งเวลาจองอัตโนมัติ</span>
            <Clock className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-1.5 font-mono tabular-nums">
            <span className="text-xl font-semibold text-[var(--text-primary)]">{scheduledReservations.filter(s => s.isActive).length}</span>
            <span className="text-xs text-[var(--text-muted)] font-sans">คิวทำงาน</span>
          </div>
          <div className="mt-1 text-[10px] text-[var(--text-muted)]">ออโต้รอบเย็น 18:00 น.</div>
        </div>
      </div>

      {/* Navigation Tabs Bar directly on canvas */}
      <div className="flex flex-wrap gap-2 pb-3 border-b border-[var(--border-light)]">
        <button
          onClick={() => setActiveSubTab('rules')}
          className={`px-3.5 py-2 rounded-lg font-semibold text-xs transition-colors flex items-center gap-2 shrink-0 cursor-pointer border whitespace-nowrap ${
            activeSubTab === 'rules'
              ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)] border-[var(--primary-color)]'
              : 'bg-[var(--bg-card)] border-[var(--border-light)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
          }`}
        >
          <Layers className="w-3.5 h-3.5" />
          กฎกำหนดเลขหนังสือตาม กอง/ฝ่าย
          <span className={`px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums ${
            activeSubTab === 'rules' ? 'bg-black/15 dark:bg-black/20 text-[var(--primary-foreground)]' : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
          }`}>
            {rules.length}
          </span>
        </button>

        <button
          onClick={() => setActiveSubTab('fileCodes')}
          className={`px-3.5 py-2 rounded-lg font-semibold text-xs transition-colors flex items-center gap-2 shrink-0 cursor-pointer border whitespace-nowrap ${
            activeSubTab === 'fileCodes'
              ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)] border-[var(--primary-color)]'
              : 'bg-[var(--bg-card)] border-[var(--border-light)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
          }`}
        >
          <FolderOpen className="w-3.5 h-3.5" />
          รหัสหมวดแฟ้มแบบกำหนดเอง
          <span className={`px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums ${
            activeSubTab === 'fileCodes' ? 'bg-black/15 dark:bg-black/20 text-[var(--primary-foreground)]' : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
          }`}>
            {fileCodes.length}
          </span>
        </button>

        <button
          onClick={() => setActiveSubTab('reserved')}
          className={`px-3.5 py-2 rounded-lg font-semibold text-xs transition-colors flex items-center gap-2 shrink-0 cursor-pointer border whitespace-nowrap ${
            activeSubTab === 'reserved'
              ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)] border-[var(--primary-color)]'
              : 'bg-[var(--bg-card)] border-[var(--border-light)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
          }`}
        >
          <Bookmark className="w-3.5 h-3.5" />
          คลังเลขสำรอง / เลขจอง / เลขคืน
          <span className={`px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums ${
            activeSubTab === 'reserved' ? 'bg-black/15 dark:bg-black/20 text-[var(--primary-foreground)]' : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
          }`}>
            {reservedNumbers.filter(r => r.status === 'available').length}
          </span>
        </button>

        <button
          onClick={() => setActiveSubTab('scheduled')}
          className={`px-3.5 py-2 rounded-lg font-semibold text-xs transition-colors flex items-center gap-2 shrink-0 cursor-pointer border whitespace-nowrap ${
            activeSubTab === 'scheduled'
              ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)] border-[var(--primary-color)]'
              : 'bg-[var(--bg-card)] border-[var(--border-light)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
          }`}
        >
          <Clock className="w-3.5 h-3.5" />
          ตั้งเวลาจองเลขอัตโนมัติ
          <span className={`px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums ${
            activeSubTab === 'scheduled' ? 'bg-black/15 dark:bg-black/20 text-[var(--primary-foreground)]' : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
          }`}>
            {scheduledReservations.filter(s => s.isActive).length}
          </span>
        </button>
      </div>

      {/* ================= TAB 1: RULES ================= */}
      {activeSubTab === 'rules' && (
        <div className="space-y-6">
          {/* Government Document Numbering Simulator (จำลองการออกเลขจริง) */}
          <div className="rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)] p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[var(--border-light)] pb-3">
              <div className="flex items-center gap-2">
                <Terminal className="w-4 h-4 text-[var(--primary-color)] shrink-0" />
                <h3 className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                  ระบบจำลองการสร้างเลขที่หนังสือราชการ (Document Number Preview)
                </h3>
              </div>
              <span className="text-[11px] text-[var(--text-muted)] font-mono">
                กลไกออกเลขอัตโนมัติ
              </span>
            </div>

            {/* Interactive Selectors */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="text-[11px] font-semibold text-[var(--text-secondary)] block mb-1.5">
                  1. เลือกฝ่าย / กอง:
                </label>
                <select
                  value={previewDept}
                  onChange={(e) => setPreviewDept(e.target.value)}
                  className="w-full text-xs p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)] font-medium outline-none focus:border-[var(--primary-color)] transition-colors cursor-pointer"
                >
                  <option value="ฝ่ายยุทธศาสตร์และการจัดการ">ฝ่ายยุทธศาสตร์และการจัดการ (รย 0021.1)</option>
                  <option value="ฝ่ายสงเคราะห์ผู้ประสบภัย">ฝ่ายสงเคราะห์ผู้ประสบภัย (รย 0021.2)</option>
                  <option value="ฝ่ายป้องกันและปฏิบัติการ">ฝ่ายป้องกันและปฏิบัติการ (รย 0021.3)</option>
                  <option value="ทุกฝ่ายงาน">ทุกฝ่ายงาน (ส่วนกลาง สารบรรณกลาง)</option>
                </select>
              </div>

              <div>
                <label className="text-[11px] font-semibold text-[var(--text-secondary)] block mb-1.5">
                  2. เลือกประเภทเอกสาร:
                </label>
                <select
                  value={previewDocType}
                  onChange={(e) => setPreviewDocType(e.target.value)}
                  className="w-full text-xs p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)] font-medium outline-none focus:border-[var(--primary-color)] transition-colors cursor-pointer"
                >
                  <option value="หนังสือรับ">หนังสือรับ (ทะเบียนรับ)</option>
                  <option value="หนังสือส่ง">หนังสือส่ง (หนังสือภายนอก/ส่งออก)</option>
                  <option value="หนังสือภายใน">หนังสือภายใน (บันทึกข้อความ)</option>
                  <option value="คำสั่ง">คำสั่ง</option>
                  <option value="ประกาศ">ประกาศ</option>
                  <option value="หนังสือรับรอง">หนังสือรับรอง</option>
                </select>
              </div>

              <div className="flex flex-col justify-end">
                {previewDocType !== 'หนังสือรับ' ? (
                  <label className="flex items-center gap-2.5 p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] cursor-pointer hover:border-[var(--border-medium)] transition-colors">
                    <input
                      type="checkbox"
                      id="previewCirc"
                      checked={previewIsCircular}
                      onChange={(e) => setPreviewIsCircular(e.target.checked)}
                      className="w-4 h-4 rounded accent-[var(--primary-color)] cursor-pointer"
                    />
                    <div className="text-xs">
                      <span className="font-semibold text-[var(--text-primary)]">หนังสือเวียน (เติม "ว")</span>
                      <p className="text-[10px] text-[var(--text-muted)]">แทรกอักษร ว หน้าลำดับเลข</p>
                    </div>
                  </label>
                ) : (
                  <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-emerald-700 dark:text-emerald-300 text-[11px] flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span>ทะเบียนหนังสือรับ รันแยกระหว่างส่วนกลางและฝ่ายงานเด็ดขาด</span>
                  </div>
                )}
              </div>
            </div>

            {/* Official Result Strip (Hairline-separated inside Simulator card) */}
            <div className="pt-4 border-t border-[var(--border-light)] flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1">
                <span className="text-[11px] font-mono text-[var(--text-secondary)] font-semibold flex items-center gap-1.5">
                  <Activity className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                  {previewDocType === 'หนังสือรับ' 
                    ? `เลขทะเบียนรับ${previewDept === 'ทุกฝ่ายงาน' ? 'สารบรรณกลาง' : ` (${previewDept})`}ถัดไป:` 
                    : 'เลขหนังสือที่จะออกถัดไป:'}
                </span>
                <div className="flex items-center gap-3">
                  <span className="text-xl md:text-2xl font-bold font-mono tabular-nums tracking-wider text-[var(--text-primary)]">
                    {getDemoGeneratedNumber()}
                  </span>
                  <button
                    onClick={handleCopyDemo}
                    className="px-2.5 py-1 rounded-lg bg-[var(--bg-secondary)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] text-xs font-semibold flex items-center gap-1 transition-colors border border-[var(--border-light)] cursor-pointer whitespace-nowrap"
                    title="คัดลอกเลขตัวอย่างนี้"
                  >
                    {copiedDemo ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                        <span className="text-emerald-600 dark:text-emerald-400">คัดลอกแล้ว</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>คัดลอก</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="flex items-center divide-x divide-[var(--border-light)] text-xs font-mono">
                <div className="pr-4 space-y-0.5 text-left">
                  <span className="text-[10px] text-[var(--text-muted)] block">ปี พ.ศ. ปัจจุบัน</span>
                  <span className="font-semibold tabular-nums text-[var(--text-primary)]">{systemCurrentYear}</span>
                </div>
                <div className="pl-4 space-y-0.5 text-left">
                  <span className="text-[10px] text-[var(--text-muted)] block">ระบบทะเบียน</span>
                  <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                    {previewDocType === 'หนังสือรับ' ? 'ทะเบียนรับอิสระ' : 'ทะเบียนส่งออก'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Rules Search & Filter Toolbar directly on canvas */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 flex-wrap flex-1">
              <div className="relative min-w-[200px] flex-1">
                <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="ค้นหากฎออกเลข, คำนำหน้า, ฝ่ายงาน..."
                  value={rulesSearch}
                  onChange={(e) => setRulesSearch(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 bg-[var(--bg-card)] border border-[var(--border-light)] rounded-lg text-xs outline-none focus:border-[var(--primary-color)] text-[var(--text-primary)]"
                />
              </div>

              <div className="flex items-center gap-1.5 bg-[var(--bg-card)] border border-[var(--border-light)] px-2.5 py-1.5 rounded-lg text-xs">
                <Building2 className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                <span className="text-[var(--text-muted)]">ฝ่าย:</span>
                <select
                  value={rulesFilterDept}
                  onChange={(e) => setRulesFilterDept(e.target.value)}
                  className="bg-transparent text-[var(--text-primary)] font-medium outline-none cursor-pointer text-xs"
                >
                  <option value="ALL">ทุกฝ่ายงาน</option>
                  <option value="ทุกฝ่ายงาน">ทุกฝ่ายงาน (ส่วนกลาง)</option>
                  <option value="ฝ่ายยุทธศาสตร์และการจัดการ">ฝ่ายยุทธศาสตร์และการจัดการ</option>
                  <option value="ฝ่ายสงเคราะห์ผู้ประสบภัย">ฝ่ายสงเคราะห์ผู้ประสบภัย</option>
                  <option value="ฝ่ายป้องกันและปฏิบัติการ">ฝ่ายป้องกันและปฏิบัติการ</option>
                </select>
              </div>

              <div className="flex items-center gap-1.5 bg-[var(--bg-card)] border border-[var(--border-light)] px-2.5 py-1.5 rounded-lg text-xs">
                <Tag className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                <span className="text-[var(--text-muted)]">ประเภท:</span>
                <select
                  value={rulesFilterDocType}
                  onChange={(e) => setRulesFilterDocType(e.target.value)}
                  className="bg-transparent text-[var(--text-primary)] font-medium outline-none cursor-pointer text-xs"
                >
                  <option value="ALL">ทุกประเภทเอกสาร</option>
                  <option value="หนังสือส่ง">หนังสือส่ง (ภายนอก)</option>
                  <option value="หนังสือรับ">หนังสือรับ (ทะเบียนรับ)</option>
                  <option value="หนังสือภายใน">หนังสือภายใน</option>
                  <option value="คำสั่ง">คำสั่ง</option>
                  <option value="ประกาศ">ประกาศ</option>
                  <option value="หนังสือรับรอง">หนังสือรับรอง</option>
                </select>
              </div>

              {(rulesSearch || rulesFilterDept !== 'ALL' || rulesFilterDocType !== 'ALL') && (
                <button
                  onClick={() => {
                    setRulesSearch('');
                    setRulesFilterDept('ALL');
                    setRulesFilterDocType('ALL');
                  }}
                  className="text-xs text-rose-500 hover:underline px-2 py-1 cursor-pointer"
                >
                  ล้างตัวกรอง
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 text-xs text-[var(--text-muted)] font-mono tabular-nums">
              <span>แสดง {filteredRules.length} จาก {rules.length} กฎ</span>
              <button 
                onClick={fetchRules}
                className="p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                title="รีเฟรชข้อมูลกฎ"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Rules Table */}
          <div className="border border-[var(--border-light)] rounded-[10px] overflow-hidden bg-[var(--bg-card)]">
            {loadingRules ? (
              <div className="p-12 text-center text-xs text-[var(--text-muted)] flex items-center justify-center gap-2">
                <RefreshCw className="w-4 h-4 animate-spin text-[var(--text-primary)]" /> กำลังโหลดกฎออกเลข...
              </div>
            ) : filteredRules.length === 0 ? (
              <div className="p-12 text-center text-xs text-[var(--text-muted)] space-y-2">
                <p>ไม่พบกฎออกเลขตามเงื่อนไขการค้นหา</p>
                <button
                  onClick={() => {
                    setRulesSearch('');
                    setRulesFilterDept('ALL');
                    setRulesFilterDocType('ALL');
                  }}
                  className="text-xs text-[var(--text-primary)] font-semibold hover:underline cursor-pointer"
                >
                  ล้างคำค้นหาและแสดงทั้งหมด
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[var(--bg-secondary)] text-[var(--text-muted)] border-b border-[var(--border-light)] font-semibold">
                    <tr>
                      <th className="px-4 py-3">ชื่อกฎออกเลข & รายละเอียด</th>
                      <th className="px-4 py-3">ฝ่าย / กอง</th>
                      <th className="px-4 py-3">ประเภทเอกสาร</th>
                      <th className="px-4 py-3">รหัสคำนำหน้า</th>
                      <th className="px-4 py-3 text-right">ลำดับปัจจุบัน</th>
                      <th className="px-4 py-3 text-center">สถานะ</th>
                      <th className="px-4 py-3 text-right">จัดการ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-light)]">
                    {filteredRules.map((rule) => (
                      <tr key={rule.id} className="hover:bg-[var(--bg-elevated)] transition-colors group">
                        <td className="px-4 py-3 font-medium text-[var(--text-primary)]">
                          <div className="font-semibold">{rule.ruleName}</div>
                          {rule.description && (
                            <p className="text-[11px] text-[var(--text-muted)] font-normal mt-0.5">
                              {rule.description}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3 text-[var(--text-secondary)]">
                          <span className="inline-flex items-center gap-1.5 bg-[var(--bg-secondary)] px-2.5 py-1 rounded-md border border-[var(--border-light)] text-[11px] font-medium">
                            <Building2 className="w-3 h-3 text-[var(--text-muted)]" />
                            {rule.department}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-[var(--text-secondary)] font-medium">
                          <span className="px-2 py-0.5 rounded-md bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[11px]">
                            {rule.docType === 'หนังสือภายนอก' ? 'หนังสือส่ง' : rule.docType}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-mono text-[var(--text-primary)] font-semibold text-sm">
                          {rule.prefixPattern}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-[var(--text-primary)]">
                          <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20 text-xs">
                            #{rule.currentSeq}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-center">
                          {rule.isActive ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-md border border-emerald-500/20">
                              <CheckCircle2 className="w-3 h-3" /> เปิดใช้งาน
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[var(--text-muted)] bg-[var(--bg-secondary)] px-2 py-0.5 rounded-md border border-[var(--border-light)]">
                              <XCircle className="w-3 h-3" /> ปิดใช้งาน
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              onClick={() => {
                                setEditingRule(rule);
                                setRuleFormData({ ...rule });
                                setShowRuleModal(true);
                              }}
                              className="p-1.5 rounded-lg hover:bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                              title="แก้ไขกฎ"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => handleDeleteRule(rule.id)}
                              className="p-1.5 rounded-lg hover:bg-rose-500/10 text-rose-600 transition-colors cursor-pointer"
                              title="ลบกฎ"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================= TAB 2: FILE CODES ================= */}
      {activeSubTab === 'fileCodes' && (
        <div className="space-y-6">
          {/* File Codes Filter & Actions directly on canvas */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 flex-wrap flex-1">
              <div className="relative min-w-[200px] flex-1">
                <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="ค้นหารหัสแฟ้ม, ชื่อแฟ้ม, หมวดหมู่..."
                  value={fileCodesSearch}
                  onChange={(e) => setFileCodesSearch(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 bg-[var(--bg-card)] border border-[var(--border-light)] rounded-lg text-xs outline-none focus:border-[var(--primary-color)] text-[var(--text-primary)]"
                />
              </div>

              <div className="flex items-center gap-1.5 bg-[var(--bg-card)] border border-[var(--border-light)] px-2.5 py-1.5 rounded-lg text-xs">
                <Building2 className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                <span className="text-[var(--text-muted)]">ฝ่าย:</span>
                <select
                  value={fileCodesFilterDept}
                  onChange={(e) => setFileCodesFilterDept(e.target.value)}
                  className="bg-transparent text-[var(--text-primary)] font-medium outline-none cursor-pointer text-xs"
                >
                  <option value="ALL">ทุกฝ่ายงาน</option>
                  <option value="ทุกฝ่ายงาน">ทุกฝ่ายงาน (ส่วนกลาง)</option>
                  <option value="ฝ่ายยุทธศาสตร์และการจัดการ">ฝ่ายยุทธศาสตร์และการจัดการ</option>
                  <option value="ฝ่ายสงเคราะห์ผู้ประสบภัย">ฝ่ายสงเคราะห์ผู้ประสบภัย</option>
                  <option value="ฝ่ายป้องกันและปฏิบัติการ">ฝ่ายป้องกันและปฏิบัติการ</option>
                </select>
              </div>

              {(fileCodesSearch || fileCodesFilterDept !== 'ALL') && (
                <button
                  onClick={() => {
                    setFileCodesSearch('');
                    setFileCodesFilterDept('ALL');
                  }}
                  className="text-xs text-rose-500 hover:underline px-2 py-1 cursor-pointer"
                >
                  ล้างตัวกรอง
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              {fileCodes.length > 0 && (
                <button
                  onClick={handleClearFileCodes}
                  className="px-3 py-1.5 bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20 rounded-lg hover:bg-rose-600 hover:text-white flex items-center gap-1.5 transition-colors text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" /> ล้างทั้งหมด
                </button>
              )}
              {selectedFileCodeIds.length > 0 && (
                <button
                  onClick={handleBatchDeleteFileCodes}
                  className="px-3 py-1.5 bg-rose-600 text-white rounded-lg hover:opacity-90 flex items-center gap-1.5 transition-opacity text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" /> ลบที่เลือก ({selectedFileCodeIds.length})
                </button>
              )}
              <button
                onClick={fetchFileCodes}
                className="p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                title="รีเฟรชข้อมูลรหัสแฟ้ม"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="border border-[var(--border-light)] rounded-[10px] overflow-hidden bg-[var(--bg-card)]">
            {loadingFileCodes ? (
              <div className="p-12 text-center text-xs text-[var(--text-muted)] flex items-center justify-center gap-2">
                <RefreshCw className="w-4 h-4 animate-spin text-[var(--text-primary)]" /> กำลังโหลดรหัสหมวดแฟ้ม...
              </div>
            ) : filteredFileCodes.length === 0 ? (
              <div className="p-12 text-center text-xs text-[var(--text-muted)] space-y-3">
                <FolderOpen className="w-10 h-10 mx-auto opacity-30 text-[var(--text-muted)]" />
                <p>ไม่พบรหัสหมวดแฟ้มตามเงื่อนไขที่เลือก</p>
                <button
                  onClick={() => setShowFileCodeModal(true)}
                  className="px-4 py-2 bg-[var(--primary-color)] hover:opacity-90 text-[var(--primary-foreground)] rounded-lg font-semibold text-xs cursor-pointer"
                >
                  เพิ่มรหัสหมวดแฟ้มใหม่
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[var(--bg-secondary)] text-[var(--text-muted)] border-b border-[var(--border-light)] font-semibold">
                    <tr>
                      <th className="px-4 py-3 w-10">
                        <input
                          type="checkbox"
                          checked={filteredFileCodes.length > 0 && selectedFileCodeIds.length === filteredFileCodes.length}
                          onChange={toggleAllFileCodeSelection}
                          className="w-4 h-4 rounded accent-[var(--primary-color)] cursor-pointer mt-1"
                        />
                      </th>
                      <th className="px-4 py-3">รหัสแฟ้ม (Code)</th>
                      <th className="px-4 py-3">ชื่อหมวดแฟ้มเอกสาร</th>
                      <th className="px-4 py-3">ฝ่าย / กองที่รับผิดชอบ</th>
                      <th className="px-4 py-3 text-right">จัดการ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-light)]">
                    {filteredFileCodes.map((code) => (
                      <tr 
                        key={code.id} 
                        className={`hover:bg-[var(--bg-elevated)] transition-colors ${
                          selectedFileCodeIds.includes(code.id) ? 'bg-[var(--bg-secondary)]' : ''
                        }`}
                      >
                        <td className="px-4 py-3 text-center">
                          <input
                            type="checkbox"
                            checked={selectedFileCodeIds.includes(code.id)}
                            onChange={() => toggleFileCodeSelection(code.id)}
                            className="w-4 h-4 rounded accent-[var(--primary-color)] cursor-pointer"
                          />
                        </td>
                        <td className="px-4 py-3 font-mono font-semibold text-emerald-600 dark:text-emerald-400 text-sm tabular-nums">
                          <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/20">
                            {code.code}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-semibold text-[var(--text-primary)]">
                          {code.name}
                          {code.description && (
                            <p className="text-[11px] text-[var(--text-muted)] font-normal mt-0.5">
                              {code.description}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3 text-[var(--text-secondary)]">
                          <span className="inline-flex items-center gap-1.5 bg-[var(--bg-secondary)] px-2 py-0.5 rounded-md border border-[var(--border-light)] text-[11px]">
                            <Building2 className="w-3 h-3 text-[var(--text-muted)]" />
                            {code.department}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            onClick={() => handleDeleteFileCode(code.id)}
                            className="p-1.5 rounded-lg hover:bg-rose-500/10 text-rose-600 transition-colors cursor-pointer"
                            title="ลบรหัสแฟ้ม"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================= TAB 3: RESERVED NUMBERS ================= */}
      {activeSubTab === 'reserved' && (
        <div className="space-y-6">
          {/* Cyber Telemetry Summary Badges */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="p-4 rounded-[10px] border border-[var(--border-light)] bg-[var(--bg-card)] flex items-center gap-3.5">
              <Bookmark className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
              <div>
                <p className="text-[11px] text-[var(--text-muted)] font-medium">เลขจอง / เลขสำรองพร้อมใช้งาน</p>
                <div className="flex items-baseline gap-1.5 mt-0.5">
                  <span className="text-2xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
                    {reservedNumbers.filter(r => r.status === 'available').length}
                  </span>
                  <span className="text-xs text-[var(--text-muted)] font-medium">รายการ</span>
                </div>
              </div>
            </div>

            <div className="p-4 rounded-[10px] border border-[var(--border-light)] bg-[var(--bg-card)] flex items-center gap-3.5">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <div>
                <p className="text-[11px] text-[var(--text-muted)] font-medium">นำไปออกหนังสือเรียบร้อยแล้ว</p>
                <div className="flex items-baseline gap-1.5 mt-0.5">
                  <span className="text-2xl font-bold font-mono tabular-nums text-[var(--text-primary)]">
                    {reservedNumbers.filter(r => r.status === 'used').length}
                  </span>
                  <span className="text-xs text-[var(--text-muted)] font-medium">รายการ</span>
                </div>
              </div>
            </div>

            <div className="p-4 rounded-[10px] border border-[var(--border-light)] bg-[var(--bg-card)] flex items-center gap-3.5">
              <RotateCcw className="w-5 h-5 text-[var(--primary-color)] shrink-0" />
              <div>
                <p className="text-[11px] text-[var(--text-muted)] font-medium">เลขคืนอัตโนมัติจากเอกสารยกเลิก</p>
                <div className="flex items-baseline gap-1.5 mt-0.5">
                  <span className="text-2xl font-bold font-mono tabular-nums text-[var(--text-primary)]">
                    {reservedNumbers.filter(r => r.type === 'reclaimed' && r.status === 'available').length}
                  </span>
                  <span className="text-xs text-[var(--text-muted)] font-medium">รายการ</span>
                </div>
              </div>
            </div>
          </div>

          {/* Multi-Criteria Filter Bar directly on canvas */}
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2 flex-wrap flex-1">
              <div className="relative min-w-[170px] flex-1">
                <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="ค้นหาเลขที่, ผู้จอง..."
                  value={reservedSearchTerm}
                  onChange={(e) => setReservedSearchTerm(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 bg-[var(--bg-card)] border border-[var(--border-light)] rounded-lg text-xs outline-none focus:border-[var(--primary-color)] text-[var(--text-primary)]"
                />
              </div>

              <div className="flex items-center gap-1.5 bg-[var(--bg-card)] border border-[var(--border-light)] px-2.5 py-1.5 rounded-lg text-xs">
                <Tag className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                <span className="text-[var(--text-muted)]">ประเภท:</span>
                <select
                  value={reservedFilterDocType}
                  onChange={(e) => setReservedFilterDocType(e.target.value)}
                  className="bg-transparent text-[var(--text-primary)] font-medium outline-none cursor-pointer text-xs"
                >
                  <option value="ALL">ทุกประเภทเอกสาร</option>
                  <option value="คำสั่ง">คำสั่ง</option>
                  <option value="ประกาศ">ประกาศ</option>
                  <option value="หนังสือรับรอง">หนังสือรับรอง</option>
                  <option value="หนังสือส่ง">หนังสือส่ง</option>
                  <option value="หนังสือภายใน">หนังสือภายใน</option>
                  <option value="หนังสือรับ">หนังสือรับ</option>
                </select>
              </div>

              <div className="flex items-center gap-1.5 bg-[var(--bg-card)] border border-[var(--border-light)] px-2.5 py-1.5 rounded-lg text-xs">
                <Building2 className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                <span className="text-[var(--text-muted)]">ฝ่าย:</span>
                <select
                  value={reservedFilterDept}
                  onChange={(e) => setReservedFilterDept(e.target.value)}
                  className="bg-transparent text-[var(--text-primary)] font-medium outline-none cursor-pointer text-xs"
                >
                  <option value="ALL">ทุกฝ่ายงาน</option>
                  <option value="ทุกฝ่ายงาน">ทุกฝ่ายงาน (ส่วนกลาง)</option>
                  <option value="ฝ่ายยุทธศาสตร์และการจัดการ">ฝ่ายยุทธศาสตร์และการจัดการ</option>
                  <option value="ฝ่ายสงเคราะห์ผู้ประสบภัย">ฝ่ายสงเคราะห์ผู้ประสบภัย</option>
                  <option value="ฝ่ายป้องกันและปฏิบัติการ">ฝ่ายป้องกันและปฏิบัติการ</option>
                </select>
              </div>

              <div className="flex items-center gap-1.5 bg-[var(--bg-card)] border border-[var(--border-light)] px-2.5 py-1.5 rounded-lg text-xs">
                <span className="text-[var(--text-muted)]">สถานะ:</span>
                <select
                  value={reservedFilterStatus}
                  onChange={(e) => setReservedFilterStatus(e.target.value)}
                  className="bg-transparent text-[var(--text-primary)] font-medium outline-none cursor-pointer text-xs"
                >
                  <option value="ALL">ทุกสถานะ</option>
                  <option value="available">พร้อมใช้งาน</option>
                  <option value="used">ใช้งานแล้ว</option>
                </select>
              </div>

              <div className="flex items-center gap-1.5 bg-[var(--bg-card)] border border-[var(--border-light)] px-2.5 py-1.5 rounded-lg text-xs">
                <Calendar className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                <span className="text-[var(--text-muted)]">วันที่:</span>
                <input
                  type="date"
                  value={reservedFilterDate}
                  onChange={(e) => setReservedFilterDate(e.target.value)}
                  className="bg-transparent text-[var(--text-primary)] font-medium outline-none cursor-pointer text-xs"
                />
                {reservedFilterDate && (
                  <button
                    onClick={() => setReservedFilterDate('')}
                    className="text-[10px] text-rose-500 hover:underline ml-1 cursor-pointer"
                  >
                    ล้าง
                  </button>
                )}
              </div>

              {(reservedFilterDocType !== 'ALL' || reservedFilterDate || reservedFilterDept !== 'ALL' || reservedFilterStatus !== 'ALL' || reservedSearchTerm) && (
                <button
                  onClick={() => {
                    setReservedFilterDocType('ALL');
                    setReservedFilterDate('');
                    setReservedFilterDept('ALL');
                    setReservedFilterStatus('ALL');
                    setReservedSearchTerm('');
                  }}
                  className="text-xs text-rose-500 hover:underline px-2 py-1 cursor-pointer"
                >
                  ล้างตัวกรอง
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={fetchReservedNumbers}
                className="p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                title="รีเฟรชข้อมูลคลังเลข"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
              {reservedNumbers.length > 0 && (
                <button
                  onClick={handleClearReservedNumbers}
                  className="px-3 py-1.5 bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20 rounded-lg hover:bg-rose-600 hover:text-white flex items-center gap-1.5 transition-colors text-xs font-semibold cursor-pointer whitespace-nowrap"
                  title="ล้างเลขจอง/เลขสำรองทั้งหมดในคลัง"
                >
                  <Trash2 className="w-3.5 h-3.5" /> ล้างคลังทั้งหมด
                </button>
              )}
              {selectedReservedIds.length > 0 && (
                <button
                  onClick={handleBatchDeleteReserved}
                  className="px-3 py-1.5 bg-rose-600 text-white rounded-lg hover:opacity-90 flex items-center gap-1.5 font-semibold text-xs cursor-pointer whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" /> ลบที่เลือก ({selectedReservedIds.length})
                </button>
              )}
            </div>
          </div>

          {/* Reserved Table */}
          <div className="border border-[var(--border-light)] rounded-[10px] overflow-hidden bg-[var(--bg-card)]">
            {loadingReserved ? (
              <div className="p-12 text-center text-xs text-[var(--text-muted)] flex items-center justify-center gap-2">
                <RefreshCw className="w-4 h-4 animate-spin text-[var(--text-primary)]" /> กำลังโหลดคลังเลขสำรอง...
              </div>
            ) : filteredReserved.length === 0 ? (
              <div className="p-12 text-center text-xs text-[var(--text-muted)] space-y-2">
                <Bookmark className="w-10 h-10 mx-auto opacity-30 text-[var(--text-muted)]" />
                <p>ไม่พบเลขจองหรือเลขสำรองตามเงื่อนไขที่เลือก</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[var(--bg-secondary)] text-[var(--text-muted)] border-b border-[var(--border-light)] font-semibold">
                    <tr>
                      <th className="px-4 py-3 w-10">
                        <input
                          type="checkbox"
                          checked={filteredReserved.length > 0 && selectedReservedIds.length === filteredReserved.length}
                          onChange={toggleAllReservedSelection}
                          className="w-4 h-4 rounded accent-[var(--primary-color)] cursor-pointer mt-1"
                        />
                      </th>
                      <th className="px-4 py-3">เลขหนังสือ (Code)</th>
                      <th className="px-4 py-3">ประเภทการจอง</th>
                      <th className="px-4 py-3">วันที่จอง</th>
                      <th className="px-4 py-3">ฝ่าย / กอง & ประเภท</th>
                      <th className="px-4 py-3">ผู้จอง & วัตถุประสงค์</th>
                      <th className="px-4 py-3 text-center">วันหมดอายุ</th>
                      <th className="px-4 py-3 text-center">สถานะ</th>
                      <th className="px-4 py-3 text-right">จัดการ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-light)]">
                    {filteredReserved.map((item) => (
                      <tr 
                        key={item.id} 
                        className={`hover:bg-[var(--bg-elevated)] transition-colors ${
                          selectedReservedIds.includes(item.id) ? 'bg-[var(--bg-secondary)]' : ''
                        }`}
                      >
                        <td className="px-4 py-3 text-center">
                          <input
                            type="checkbox"
                            checked={selectedReservedIds.includes(item.id)}
                            onChange={() => toggleReservedSelection(item.id)}
                            className="w-4 h-4 rounded accent-[var(--primary-color)] cursor-pointer"
                          />
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums font-semibold text-amber-600 dark:text-amber-400 text-sm">
                          <span className="px-2 py-0.5 rounded-md bg-amber-500/10 border border-amber-500/20">
                            {item.numberString}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          {item.type === 'reclaimed' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-[var(--bg-secondary)] text-[var(--text-primary)] border border-[var(--border-light)]">
                              <RotateCcw className="w-3 h-3" /> เลขคืนจากลบ
                            </span>
                          ) : item.type === 'auto_scheduled' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-[var(--bg-secondary)] text-[var(--text-primary)] border border-[var(--border-light)]">
                              <Clock className="w-3 h-3" /> จองอัตโนมัติ
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20">
                              <Bookmark className="w-3 h-3" /> จองล่วงหน้า
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[var(--bg-secondary)] border border-[var(--border-light)] font-mono tabular-nums font-medium text-[var(--text-primary)] text-[11px]">
                            <Calendar className="w-3 h-3 text-[var(--text-muted)] shrink-0" />
                            {formatThaiDateString(item.reservedDate || item.createdAt)}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-semibold text-[var(--text-primary)]">{item.department}</p>
                          <p className="text-[11px] text-[var(--text-muted)]">{item.docType === 'หนังสือภายนอก' ? 'หนังสือส่ง' : item.docType}</p>
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-semibold text-[var(--text-primary)]">{item.reservedBy}</p>
                          <p className="text-[11px] text-[var(--text-muted)]">{item.reservedFor}</p>
                        </td>
                        <td className="px-4 py-3 text-center text-[var(--text-muted)] font-mono tabular-nums text-[11px]">
                          {item.expiresAt || 'ไม่มีกำหนด'}
                        </td>
                        <td className="px-4 py-3 text-center">
                          {item.status === 'available' ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-md border border-emerald-500/20">
                              <CheckCircle2 className="w-3 h-3" /> พร้อมใช้งาน
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[var(--text-secondary)] bg-[var(--bg-secondary)] px-2 py-0.5 rounded-md border border-[var(--border-light)]">
                              <FileText className="w-3 h-3" /> ออกเอกสารแล้ว
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            onClick={() => handleDeleteReservedNumber(item.id, item.numberString)}
                            className="p-1.5 rounded-lg hover:bg-rose-500/10 text-rose-600 transition-colors cursor-pointer"
                            title="ลบเลขจองนี้"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================= TAB 4: SCHEDULED AUTO-RESERVATIONS ================= */}
      {activeSubTab === 'scheduled' && (
        <div className="space-y-6">
          {/* Top Banner & Info directly on canvas */}
          <div className="pb-4 border-b border-[var(--border-light)] flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-[var(--primary-color)] shrink-0" />
                <h3 className="font-semibold text-sm text-[var(--text-primary)]">
                  ระบบตั้งเวลาจองเลขอัตโนมัติ (Automated Reserve Daemon)
                </h3>
                <span className="px-2 py-0.5 rounded-md text-[10px] bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-mono font-semibold">
                  DAEMON RUNNING
                </span>
              </div>
              <p className="text-xs text-[var(--text-muted)] leading-relaxed max-w-2xl">
                ระบบจะทำการจองเลขสารบรรณอัตโนมัติตามตารางเวลาที่กำหนด (เช่น ทุกวัน เวลา 18:00 น.) พร้อมจัดสรรเข้าสู่คลังเลขสำรองทันที เพื่อให้เจ้าหน้าที่มีเลขพร้อมใช้งานสำหรับหนังสือเร่งด่วนช่วงเช้า
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={fetchScheduled}
                className="px-3 py-2 rounded-lg bg-[var(--bg-card)] border border-[var(--border-light)] hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] text-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                title="รีเฟรชข้อมูล"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingScheduled ? 'animate-spin' : ''}`} />
                รีเฟรช
              </button>

              <button
                onClick={() => {
                  setEditingSchedule(null);
                  setScheduleFormData({
                    name: 'จองเลขหนังสือส่งประจำวัน (รอบ 18.00 น.)',
                    department: 'ฝ่ายยุทธศาสตร์และการจัดการ',
                    docType: 'หนังสือส่ง',
                    prefix: 'รย 0021',
                    count: 5,
                    scheduleType: 'daily',
                    scheduledTime: '18:00',
                    reservedFor: 'จองเลขอัตโนมัติทุกวัน เวลา 18:00 น. สำหรับออกหนังสือรับ-ส่งช่วงเย็น',
                    reservedBy: 'ระบบอัตโนมัติ (Schedule 18:00)',
                    dateOption: 'current_date',
                    specificDate: '',
                    isActive: true
                  });
                  setShowScheduleModal(true);
                }}
                className="px-4 py-2 bg-[var(--primary-color)] hover:bg-[var(--primary-hover)] text-[var(--primary-foreground)] text-xs font-semibold rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                เพิ่มคิวตั้งเวลาใหม่
              </button>
            </div>
          </div>

          {/* Schedule Tasks Cards Grid */}
          {loadingScheduled ? (
            <div className="p-12 text-center text-[var(--text-muted)] text-xs flex items-center justify-center gap-2">
              <RefreshCw className="w-4 h-4 animate-spin text-[var(--text-primary)]" />
              กำลังโหลดรายการตั้งเวลา...
            </div>
          ) : scheduledReservations.length === 0 ? (
            <div className="p-12 text-center rounded-[10px] bg-[var(--bg-card)] border border-dashed border-[var(--border-light)] space-y-3">
              <Clock className="w-10 h-10 text-[var(--text-muted)] mx-auto opacity-50" />
              <h4 className="font-semibold text-sm text-[var(--text-primary)]">ยังไม่มีรายการตั้งเวลาจองเลขอัตโนมัติ</h4>
              <p className="text-xs text-[var(--text-muted)] max-w-md mx-auto">
                กดปุ่ม "เพิ่มคิวตั้งเวลาใหม่" เพื่อกำหนดเวลาจองเลขสารบรรณอัตโนมัติ เช่น ทุกวัน เวลา 18:00 น.
              </p>
              <button
                onClick={() => {
                  setEditingSchedule(null);
                  setShowScheduleModal(true);
                }}
                className="px-4 py-2 rounded-lg bg-[var(--primary-color)] hover:bg-[var(--primary-hover)] text-[var(--primary-foreground)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" /> เพิ่มตั้งเวลาแรก
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {scheduledReservations.map((sch) => (
                <div
                  key={sch.id}
                  className={`p-5 rounded-[10px] border transition-colors space-y-4 ${
                    sch.isActive
                      ? 'bg-[var(--bg-card)] border-[var(--border-light)] hover:border-[var(--border-medium)]'
                      : 'bg-[var(--bg-surface)] border-[var(--border-light)] opacity-75'
                  }`}
                >
                  {/* Card Header */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className={`px-2 py-0.5 rounded-md text-[10px] font-semibold ${
                          sch.isActive ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400' : 'bg-[var(--bg-elevated)] text-[var(--text-muted)]'
                        }`}>
                          {sch.isActive ? 'กำลังทำงาน' : 'พักการทำงาน'}
                        </span>
                        <span className="text-[11px] font-mono font-medium text-[var(--text-secondary)]">
                          · {sch.docType}
                        </span>
                      </div>
                      <h4 className="font-semibold text-sm text-[var(--text-primary)]">{sch.name}</h4>
                    </div>

                    {/* Toggle Button */}
                    <button
                      onClick={() => handleToggleSchedule(sch.id)}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer ${
                        sch.isActive ? 'bg-emerald-500/15 text-emerald-600 hover:bg-emerald-500/25 border border-emerald-500/30' : 'bg-[var(--bg-elevated)] text-[var(--text-muted)] border border-[var(--border-light)]'
                      }`}
                      title={sch.isActive ? 'กดเพื่อปิดใช้งาน' : 'กดเพื่อเปิดใช้งาน'}
                    >
                      {sch.isActive ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
                      <span className="text-[11px] font-semibold">{sch.isActive ? 'เปิดอยู่' : 'ปิดอยู่'}</span>
                    </button>
                  </div>

                  {/* Details Hairline Rows */}
                  <div className="pt-3 border-t border-[var(--border-light)] text-xs space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--text-muted)] flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-purple-500" /> ช่วงเวลาการจอง:
                      </span>
                      <span className="font-mono tabular-nums font-semibold text-[var(--text-primary)] text-[11px]">
                        {sch.scheduleType === 'daily' ? 'ทุกวัน' : sch.scheduleType === 'workdays' ? 'วันทำการ (จ-ศ)' : 'ประจำสัปดาห์'} · {sch.scheduledTime} น.
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--text-muted)] flex items-center gap-1.5">
                        <Calendar className="w-3.5 h-3.5 text-indigo-500" /> วันที่ระบุในเลข:
                      </span>
                      <span className="font-semibold text-[var(--text-primary)] text-[11px]">
                        {sch.dateOption === 'specific_date' && sch.specificDate
                          ? `ระบุเจาะจง: ${formatThaiDateString(sch.specificDate)}`
                          : sch.dateOption === 'next_workday'
                          ? 'ระบุวันทำการถัดไป (จ-ศ)'
                          : sch.dateOption === 'next_day'
                          ? 'ระบุวันถัดไป (พรุ่งนี้)'
                          : 'ระบุตามวันปัจจุบันที่ทำงาน'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--text-muted)] flex items-center gap-1.5">
                        <Tag className="w-3.5 h-3.5 text-amber-500" /> จำนวนเลขที่จองต่อรอบ:
                      </span>
                      <span className="font-mono tabular-nums font-semibold text-amber-600 dark:text-amber-400">
                        ครั้งละ {sch.count} เลข ({sch.prefix})
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--text-muted)] flex items-center gap-1.5">
                        <Building2 className="w-3.5 h-3.5 text-blue-500" /> สังกัดหน่วยงาน:
                      </span>
                      <span className="font-semibold text-[var(--text-primary)]">
                        {sch.department}
                      </span>
                    </div>

                    {sch.reservedFor && (
                      <div className="pt-2 border-t border-[var(--border-lighter)] text-[11px] text-[var(--text-muted)]">
                        <span className="font-medium text-[var(--text-secondary)]">วัตถุประสงค์:</span> {sch.reservedFor}
                      </div>
                    )}
                  </div>

                  {/* Footer Stats & Action Buttons */}
                  <div className="flex items-center justify-between pt-3 border-t border-[var(--border-light)] gap-2">
                    <div className="text-[10px] text-[var(--text-muted)] space-y-0.5 font-mono tabular-nums">
                      <div>รันล่าสุด: {sch.lastRunAt ? new Date(sch.lastRunAt).toLocaleString('th-TH') : 'ยังไม่เคยรัน'}</div>
                      <div className="text-[var(--text-secondary)] font-semibold">รอบถัดไป: ทุกวัน เวลา {sch.scheduledTime} น.</div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => handleRunScheduleNow(sch.id, sch.name)}
                        disabled={runningScheduleId === sch.id}
                        className="px-3 py-1.5 rounded-lg bg-[var(--primary-color)] hover:bg-[var(--primary-hover)] text-[var(--primary-foreground)] text-[11px] font-semibold transition-colors flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                        title="ทดสอบรันจองเลขตามกำหนดเวลานี้ทันที"
                      >
                        <Zap className={`w-3.5 h-3.5 ${runningScheduleId === sch.id ? 'animate-spin' : ''}`} />
                        {runningScheduleId === sch.id ? 'กำลังรัน...' : 'รันจองเลขทันที'}
                      </button>

                      <button
                        onClick={() => {
                          setEditingSchedule(sch);
                          setScheduleFormData({
                            name: sch.name,
                            department: sch.department,
                            docType: sch.docType,
                            prefix: sch.prefix,
                            count: sch.count,
                            scheduleType: sch.scheduleType || 'daily',
                            scheduledTime: sch.scheduledTime || '18:00',
                            reservedFor: sch.reservedFor,
                            reservedBy: sch.reservedBy,
                            dateOption: sch.dateOption || 'current_date',
                            specificDate: sch.specificDate || '',
                            isActive: sch.isActive
                          });
                          setShowScheduleModal(true);
                        }}
                        className="p-1.5 rounded-lg border border-[var(--border-light)] hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer"
                        title="แก้ไขการตั้งเวลา"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>

                      <button
                        onClick={() => handleDeleteSchedule(sch.id, sch.name)}
                        className="p-1.5 rounded-lg border border-rose-500/25 hover:bg-rose-500/10 text-rose-600 dark:text-rose-400 cursor-pointer"
                        title="ลบการตั้งเวลา"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* MODAL: ADD/EDIT NUMBERING RULE */}
      {showRuleModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[var(--bg-card)] border border-[var(--border-medium)] rounded-[10px] w-full max-w-lg overflow-hidden animate-scale-up">
            <div className="p-4 border-b border-[var(--border-light)] flex items-center justify-between bg-[var(--bg-secondary)]">
              <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
                <Hash className="w-4 h-4 text-[var(--text-secondary)]" />
                {editingRule ? 'แก้ไขกฎการออกเลข' : 'เพิ่มกฎการออกเลขหนังสือใหม่'}
              </h3>
              <button
                onClick={() => setShowRuleModal(false)}
                className="p-1 rounded-md hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] cursor-pointer"
              >
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveRule} className="p-5 space-y-4 text-xs">
              <div>
                <label className="font-semibold text-[var(--text-primary)] block mb-1">
                  ชื่อกฎออกเลข <span className="text-rose-500">*</span>
                </label>
                <input
                  required
                  type="text"
                  value={ruleFormData.ruleName}
                  onChange={(e) => setRuleFormData({ ...ruleFormData, ruleName: e.target.value })}
                  placeholder="เช่น หนังสือส่งออก-ฝ่ายยุทธศาสตร์และการจัดการ (รย 0021)"
                  className="w-full p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)] outline-none focus:border-[var(--primary-color)]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-[var(--text-primary)] block mb-1">ฝ่าย/กองที่ใช้กฎนี้:</label>
                  <select
                    value={ruleFormData.department}
                    onChange={(e) => setRuleFormData({ ...ruleFormData, department: e.target.value })}
                    className="w-full p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)] outline-none focus:border-[var(--primary-color)]"
                  >
                    <option value="ฝ่ายยุทธศาสตร์และการจัดการ">ฝ่ายยุทธศาสตร์และการจัดการ</option>
                    <option value="ฝ่ายสงเคราะห์ผู้ประสบภัย">ฝ่ายสงเคราะห์ผู้ประสบภัย</option>
                    <option value="ฝ่ายป้องกันและปฏิบัติการ">ฝ่ายป้องกันและปฏิบัติการ</option>
                    <option value="ทุกฝ่ายงาน">ทุกฝ่ายงาน (ส่วนกลาง)</option>
                  </select>
                </div>

                <div>
                  <label className="font-semibold text-[var(--text-primary)] block mb-1">ประเภทหนังสือ:</label>
                  <select
                    value={ruleFormData.docType}
                    onChange={(e) => setRuleFormData({ ...ruleFormData, docType: e.target.value })}
                    className="w-full p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)] outline-none focus:border-[var(--primary-color)]"
                  >
                    <option value="หนังสือรับ">หนังสือรับ</option>
                    <option value="หนังสือส่ง">หนังสือส่ง</option>
                    <option value="หนังสือภายใน">หนังสือภายใน</option>
                    <option value="คำสั่ง">คำสั่ง</option>
                    <option value="ประกาศ">ประกาศ</option>
                    <option value="หนังสือรับรอง">หนังสือรับรอง</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-[var(--text-primary)] block mb-1">
                    รหัสคำนำหน้า (Prefix):
                  </label>
                  <input
                    required
                    type="text"
                    value={ruleFormData.prefixPattern}
                    onChange={(e) => setRuleFormData({ ...ruleFormData, prefixPattern: e.target.value })}
                    placeholder="เช่น รย 0021, คำสั่ง, ประกาศ"
                    className="w-full p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] outline-none focus:border-[var(--primary-color)] font-mono font-bold text-[var(--text-primary)]"
                  />
                </div>

                <div>
                  <label className="font-semibold text-[var(--text-primary)] block mb-1">
                    ลำดับล่าสุด (Current Sequence):
                  </label>
                  <input
                    required
                    type="number"
                    min="0"
                    value={ruleFormData.currentSeq}
                    onChange={(e) => setRuleFormData({ ...ruleFormData, currentSeq: Number(e.target.value) })}
                    className="w-full p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)] outline-none focus:border-[var(--primary-color)] font-mono tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="font-semibold text-[var(--text-primary)] block mb-1">คำอธิบายเพิ่มเติม:</label>
                <textarea
                  rows={2}
                  value={ruleFormData.description}
                  onChange={(e) => setRuleFormData({ ...ruleFormData, description: e.target.value })}
                  placeholder="เช่น รหัสออกเลขหนังสือของฝ่ายยุทธศาสตร์และการจัดการ..."
                  className="w-full p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)] outline-none focus:border-[var(--primary-color)]"
                />
              </div>

              <div className="flex items-center gap-2 pt-2">
                <input
                  type="checkbox"
                  id="ruleActive"
                  checked={ruleFormData.isActive}
                  onChange={(e) => setRuleFormData({ ...ruleFormData, isActive: e.target.checked })}
                  className="w-4 h-4 accent-[var(--primary-color)] cursor-pointer"
                />
                <label htmlFor="ruleActive" className="font-semibold text-[var(--text-primary)] cursor-pointer">
                  เปิดใช้งานกฎนี้ทันที
                </label>
              </div>

              <div className="flex items-center justify-end gap-2 pt-4 border-t border-[var(--border-light)]">
                <button
                  type="button"
                  onClick={() => setShowRuleModal(false)}
                  className="px-4 py-2 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-lg bg-[var(--primary-color)] hover:opacity-90 text-[var(--primary-foreground)] font-semibold transition-opacity cursor-pointer"
                >
                  บันทึกข้อมูล
                </button>
              </div>
            </form>
          </div>
        </div>
      )}



      {/* MODAL: CREATE FILE CODE */}
      {showFileCodeModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[var(--bg-card)] border border-[var(--border-medium)] rounded-[10px] w-full max-w-md overflow-hidden animate-scale-up">
            <div className="p-4 border-b border-[var(--border-light)] flex items-center justify-between bg-[var(--bg-secondary)]">
              <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
                <FolderOpen className="w-4 h-4 text-[var(--text-secondary)]" />
                เพิ่มรหัสหมวดแฟ้มเอกสารใหม่
              </h3>
              <button
                onClick={() => setShowFileCodeModal(false)}
                className="p-1 rounded-md hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] cursor-pointer"
              >
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveFileCode} className="p-5 space-y-4 text-xs">
              <div>
                <label className="font-semibold text-[var(--text-primary)] block mb-1">รหัสแฟ้ม:</label>
                <input
                  required
                  type="text"
                  value={fileCodeFormData.code}
                  onChange={(e) => setFileCodeFormData({ ...fileCodeFormData, code: e.target.value })}
                  placeholder="เช่น 0021 หรือ 1.1"
                  className="w-full p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] font-mono font-bold text-[var(--text-primary)] outline-none focus:border-[var(--primary-color)]"
                />
              </div>

              <div>
                <label className="font-semibold text-[var(--text-primary)] block mb-1">ชื่อหมวดแฟ้ม:</label>
                <input
                  required
                  type="text"
                  value={fileCodeFormData.name}
                  onChange={(e) => setFileCodeFormData({ ...fileCodeFormData, name: e.target.value })}
                  placeholder="เช่น หมวดงานธุรการ, หมวดงานการเงิน"
                  className="w-full p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)] outline-none focus:border-[var(--primary-color)]"
                />
              </div>

              <div>
                <label className="font-semibold text-[var(--text-primary)] block mb-1">ฝ่าย/กองที่รับผิดชอบ:</label>
                <select
                  value={fileCodeFormData.department}
                  onChange={(e) => setFileCodeFormData({ ...fileCodeFormData, department: e.target.value })}
                  className="w-full p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)] outline-none focus:border-[var(--primary-color)]"
                >
                  <option value="ฝ่ายยุทธศาสตร์และการจัดการ">ฝ่ายยุทธศาสตร์และการจัดการ</option>
                  <option value="ฝ่ายสงเคราะห์ผู้ประสบภัย">ฝ่ายสงเคราะห์ผู้ประสบภัย</option>
                  <option value="ฝ่ายป้องกันและปฏิบัติการ">ฝ่ายป้องกันและปฏิบัติการ</option>
                  <option value="ทุกฝ่ายงาน">ทุกฝ่ายงาน (ส่วนกลาง)</option>
                </select>
              </div>

              <div>
                <label className="font-semibold text-[var(--text-primary)] block mb-1">คำอธิบาย:</label>
                <textarea
                  rows={2}
                  value={fileCodeFormData.description}
                  onChange={(e) => setFileCodeFormData({ ...fileCodeFormData, description: e.target.value })}
                  placeholder="รายละเอียดเพิ่มเติมเกี่ยวกับหมวดแฟ้มนี้..."
                  className="w-full p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)] outline-none focus:border-[var(--primary-color)]"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-4 border-t border-[var(--border-light)]">
                <button
                  type="button"
                  onClick={() => setShowFileCodeModal(false)}
                  className="px-4 py-2 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-lg bg-[var(--primary-color)] text-[var(--primary-foreground)] font-semibold hover:opacity-90 transition-opacity cursor-pointer"
                >
                  บันทึกรหัสแฟ้ม
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: RESERVE NUMBERS */}
      {showReserveModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[var(--bg-card)] border border-[var(--border-medium)] rounded-[10px] w-full max-w-lg overflow-hidden animate-scale-up">
            <div className="p-4 border-b border-[var(--border-light)] flex items-center justify-between bg-[var(--bg-secondary)]">
              <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
                <Bookmark className="w-4 h-4 text-[var(--text-secondary)]" />
                สำรอง / จองเลขหนังสือล่วงหน้า
              </h3>
              <button
                onClick={() => setShowReserveModal(false)}
                className="p-1 rounded-md hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] cursor-pointer"
              >
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleReserveNumbers} className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-[var(--text-primary)] block mb-1">ฝ่าย/กองที่สำรองเลข:</label>
                  <select
                    value={reserveFormData.department}
                    onChange={(e) => setReserveFormData({ ...reserveFormData, department: e.target.value })}
                    className="w-full p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)] outline-none focus:border-[var(--primary-color)]"
                  >
                    <option value="ฝ่ายยุทธศาสตร์และการจัดการ">ฝ่ายยุทธศาสตร์และการจัดการ</option>
                    <option value="ฝ่ายสงเคราะห์ผู้ประสบภัย">ฝ่ายสงเคราะห์ผู้ประสบภัย</option>
                    <option value="ฝ่ายป้องกันและปฏิบัติการ">ฝ่ายป้องกันและปฏิบัติการ</option>
                  </select>
                </div>

                <div>
                  <label className="font-semibold text-[var(--text-primary)] block mb-1">ประเภทหนังสือ:</label>
                  <select
                    value={reserveFormData.docType}
                    onChange={(e) => setReserveFormData({ ...reserveFormData, docType: e.target.value })}
                    className="w-full p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)] outline-none focus:border-[var(--primary-color)]"
                  >
                    <option value="หนังสือรับ">หนังสือรับ</option>
                    <option value="หนังสือส่ง">หนังสือส่ง</option>
                    <option value="คำสั่ง">คำสั่ง</option>
                    <option value="ประกาศ">ประกาศ</option>
                    <option value="หนังสือรับรอง">หนังสือรับรอง</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="font-semibold text-[var(--text-primary)] block mb-1">คำนำหน้า (Prefix):</label>
                  <input
                    type="text"
                    value={reserveFormData.prefix}
                    onChange={(e) => setReserveFormData({ ...reserveFormData, prefix: e.target.value })}
                    placeholder="รย 0021"
                    className="w-full p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] font-mono font-bold text-[var(--text-primary)] outline-none focus:border-[var(--primary-color)]"
                  />
                </div>

                <div>
                  <label className="font-semibold text-[var(--text-primary)] block mb-1">เลขเริ่มต้น:</label>
                  <input
                    type="number"
                    min="1"
                    value={reserveFormData.startSeq}
                    onChange={(e) => setReserveFormData({ ...reserveFormData, startSeq: Number(e.target.value) })}
                    className="w-full p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)] font-mono tabular-nums outline-none focus:border-[var(--primary-color)]"
                  />
                </div>

                <div>
                  <label className="font-semibold text-[var(--text-primary)] block mb-1">จำนวนที่จอง (ฉบับ):</label>
                  <input
                    type="number"
                    min="1"
                    max="50"
                    value={reserveFormData.count}
                    onChange={(e) => setReserveFormData({ ...reserveFormData, count: Number(e.target.value) })}
                    className="w-full p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] font-mono tabular-nums font-bold text-[var(--text-primary)] outline-none focus:border-[var(--primary-color)]"
                  />
                </div>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id="reserveCirc"
                  checked={reserveFormData.isCircular}
                  onChange={(e) => setReserveFormData({ ...reserveFormData, isCircular: e.target.checked })}
                  className="w-4 h-4 accent-[var(--primary-color)] cursor-pointer"
                />
                <label htmlFor="reserveCirc" className="font-semibold text-[var(--text-primary)] cursor-pointer">
                  เป็นหนังสือเวียน (ใส่ "ว" นำหน้าเลข)
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-[var(--text-primary)] block mb-1">
                    วันที่จองเลข (Reservation Date): <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="date"
                    required
                    value={reserveFormData.reservedDate}
                    onChange={(e) => setReserveFormData({ ...reserveFormData, reservedDate: e.target.value })}
                    className="w-full p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] font-medium text-[var(--text-primary)] outline-none focus:border-[var(--primary-color)]"
                  />
                  <p className="text-[11px] text-[var(--text-muted)] mt-0.5">ระบุวันที่ที่จะประทับลงในเลขจองนี้</p>
                </div>

                <div>
                  <label className="font-semibold text-[var(--text-primary)] block mb-1">วันหมดอายุ (ถ้ามี):</label>
                  <input
                    type="date"
                    value={reserveFormData.expiresAt}
                    onChange={(e) => setReserveFormData({ ...reserveFormData, expiresAt: e.target.value })}
                    className="w-full p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)] outline-none focus:border-[var(--primary-color)]"
                  />
                </div>
              </div>

              <div>
                <label className="font-semibold text-[var(--text-primary)] block mb-1">ผู้จอง / เจ้าของเรื่อง:</label>
                <input
                  type="text"
                  value={reserveFormData.reservedBy}
                  onChange={(e) => setReserveFormData({ ...reserveFormData, reservedBy: e.target.value })}
                  placeholder="ชื่อ-นามสกุล หรือชื่อโครงการ"
                  className="w-full p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)] outline-none focus:border-[var(--primary-color)]"
                />
              </div>

              <div>
                <label className="font-semibold text-[var(--text-primary)] block mb-1">เหตุผล / วัตถุประสงค์การจอง:</label>
                <textarea
                  rows={2}
                  value={reserveFormData.reservedFor}
                  onChange={(e) => setReserveFormData({ ...reserveFormData, reservedFor: e.target.value })}
                  placeholder="ระบุเหตุผลการจองเลข..."
                  className="w-full p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)] outline-none focus:border-[var(--primary-color)]"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-4 border-t border-[var(--border-light)]">
                <button
                  type="button"
                  onClick={() => setShowReserveModal(false)}
                  className="px-4 py-2 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-lg bg-[var(--primary-color)] text-[var(--primary-foreground)] font-semibold hover:opacity-90 transition-opacity cursor-pointer"
                >
                  ยืนยันการจองเลข
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: CREATE / EDIT SCHEDULED RESERVATION */}
      {showScheduleModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-[var(--bg-card)] border border-[var(--border-medium)] rounded-[10px] w-full max-w-lg p-6 space-y-4 animate-scale-up">
            <div className="flex items-center justify-between border-b border-[var(--border-light)] pb-3">
              <h3 className="font-bold text-base text-[var(--text-primary)] flex items-center gap-2">
                <Clock className="w-5 h-5 text-[var(--text-secondary)]" />
                {editingSchedule ? 'แก้ไขการตั้งเวลาจองเลขอัตโนมัติ' : 'เพิ่มการตั้งเวลาจองเลขอัตโนมัติใหม่'}
              </h3>
              <button
                onClick={() => setShowScheduleModal(false)}
                className="p-1 rounded-md hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] cursor-pointer"
              >
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveSchedule} className="space-y-4 text-xs">
              <div>
                <label className="font-semibold text-[var(--text-primary)] block mb-1">ชื่อรายการตั้งเวลา:</label>
                <input
                  type="text"
                  required
                  value={scheduleFormData.name}
                  onChange={(e) => setScheduleFormData({ ...scheduleFormData, name: e.target.value })}
                  placeholder="เช่น จองเลขหนังสือส่งประจำวัน รอบ 18.00 น."
                  className="w-full p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)] outline-none focus:border-[var(--primary-color)]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-[var(--text-primary)] block mb-1">ความถี่ในการทำงาน:</label>
                  <select
                    value={scheduleFormData.scheduleType}
                    onChange={(e) => setScheduleFormData({ ...scheduleFormData, scheduleType: e.target.value })}
                    className="w-full p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)] outline-none focus:border-[var(--primary-color)]"
                  >
                    <option value="daily">ทุกวัน (Daily)</option>
                    <option value="workdays">วันทำการ (จันทร์ - ศุกร์)</option>
                    <option value="weekly">ทุกสัปดาห์ (Weekly)</option>
                  </select>
                </div>

                <div>
                  <label className="font-semibold text-[var(--text-primary)] block mb-1">เวลาที่จะจอง (HH:mm):</label>
                  <input
                    type="time"
                    required
                    value={scheduleFormData.scheduledTime}
                    onChange={(e) => setScheduleFormData({ ...scheduleFormData, scheduledTime: e.target.value })}
                    className="w-full p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] font-mono font-bold text-[var(--text-primary)] outline-none focus:border-[var(--primary-color)]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-[var(--text-primary)] block mb-1">ฝ่าย/กองที่รับผิดชอบ:</label>
                  <select
                    value={scheduleFormData.department}
                    onChange={(e) => setScheduleFormData({ ...scheduleFormData, department: e.target.value })}
                    className="w-full p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)] outline-none focus:border-[var(--primary-color)]"
                  >
                    <option value="ฝ่ายยุทธศาสตร์และการจัดการ">ฝ่ายยุทธศาสตร์และการจัดการ</option>
                    <option value="ฝ่ายสงเคราะห์ผู้ประสบภัย">ฝ่ายสงเคราะห์ผู้ประสบภัย</option>
                    <option value="ฝ่ายป้องกันและปฏิบัติการ">ฝ่ายป้องกันและปฏิบัติการ</option>
                    <option value="ทุกฝ่ายงาน">ทุกฝ่ายงาน (ส่วนกลาง)</option>
                  </select>
                </div>

                <div>
                  <label className="font-semibold text-[var(--text-primary)] block mb-1">ประเภทหนังสือ:</label>
                  <select
                    value={scheduleFormData.docType}
                    onChange={(e) => {
                      const dt = e.target.value;
                      let defaultPrefix = 'รย 0021';
                      if (dt === 'คำสั่ง') defaultPrefix = 'คำสั่ง';
                      else if (dt === 'ประกาศ') defaultPrefix = 'ประกาศ';
                      else if (dt === 'หนังสือรับรอง') defaultPrefix = 'หนังสือรับรอง';
                      setScheduleFormData({ ...scheduleFormData, docType: dt, prefix: defaultPrefix });
                    }}
                    className="w-full p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)] outline-none focus:border-[var(--primary-color)]"
                  >
                    <option value="หนังสือรับ">หนังสือรับ</option>
                    <option value="หนังสือส่ง">หนังสือส่ง</option>
                    <option value="หนังสือภายใน">หนังสือภายใน</option>
                    <option value="คำสั่ง">คำสั่ง</option>
                    <option value="ประกาศ">ประกาศ</option>
                    <option value="หนังสือรับรอง">หนังสือรับรอง</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-[var(--text-primary)] block mb-1">คำนำหน้า (Prefix):</label>
                  <input
                    type="text"
                    required
                    value={scheduleFormData.prefix}
                    onChange={(e) => setScheduleFormData({ ...scheduleFormData, prefix: e.target.value })}
                    placeholder="เช่น รย 0021 หรือ คำสั่ง"
                    className="w-full p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)] font-mono outline-none focus:border-[var(--primary-color)]"
                  />
                </div>

                <div>
                  <label className="font-semibold text-[var(--text-primary)] block mb-1">จำนวนที่จองต่อรอบ (เลข):</label>
                  <input
                    type="number"
                    min="1"
                    max="100"
                    required
                    value={scheduleFormData.count}
                    onChange={(e) => setScheduleFormData({ ...scheduleFormData, count: Number(e.target.value) })}
                    className="w-full p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] font-mono tabular-nums font-bold text-[var(--text-primary)] outline-none focus:border-[var(--primary-color)]"
                  />
                </div>
              </div>

              {/* Reservation Date Option in Scheduled Form */}
              <div className="pt-4 border-t border-[var(--border-light)] space-y-2.5">
                <label className="font-bold text-sm text-[var(--text-primary)] flex items-center gap-1.5">
                  <Calendar className="w-4 h-4 text-[var(--text-secondary)]" />
                  การระบุวันที่จองสำหรับเลขที่จองอัตโนมัติ (Reservation Date):
                </label>
                <p className="text-[11px] text-[var(--text-muted)]">
                  กำหนดว่าเมื่อถึงเวลาจองเลขอัตโนมัติ ระบบจะระบุวันที่จองสำหรับเลขนั้นๆ เป็นรูปแบบใด
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                  <label className={`p-2.5 rounded-lg border cursor-pointer flex items-center gap-2 transition-colors ${
                    scheduleFormData.dateOption === 'current_date' 
                      ? 'bg-[var(--bg-elevated)] border-[var(--primary-color)] text-[var(--text-primary)] font-semibold'
                      : 'bg-[var(--bg-secondary)] border-[var(--border-light)] text-[var(--text-secondary)]'
                  }`}>
                    <input
                      type="radio"
                      name="dateOption"
                      value="current_date"
                      checked={scheduleFormData.dateOption === 'current_date' || !scheduleFormData.dateOption}
                      onChange={() => setScheduleFormData({ ...scheduleFormData, dateOption: 'current_date' })}
                      className="accent-[var(--primary-color)]"
                    />
                    <span className="text-xs">วันปัจจุบันที่ระบบทำงาน</span>
                  </label>

                  <label className={`p-2.5 rounded-lg border cursor-pointer flex items-center gap-2 transition-colors ${
                    scheduleFormData.dateOption === 'next_workday' 
                      ? 'bg-[var(--bg-elevated)] border-[var(--primary-color)] text-[var(--text-primary)] font-semibold'
                      : 'bg-[var(--bg-secondary)] border-[var(--border-light)] text-[var(--text-secondary)]'
                  }`}>
                    <input
                      type="radio"
                      name="dateOption"
                      value="next_workday"
                      checked={scheduleFormData.dateOption === 'next_workday'}
                      onChange={() => setScheduleFormData({ ...scheduleFormData, dateOption: 'next_workday' })}
                      className="accent-[var(--primary-color)]"
                    />
                    <span className="text-xs">วันทำการถัดไป (จันทร์-ศุกร์)</span>
                  </label>

                  <label className={`p-2.5 rounded-lg border cursor-pointer flex items-center gap-2 transition-colors ${
                    scheduleFormData.dateOption === 'next_day' 
                      ? 'bg-[var(--bg-elevated)] border-[var(--primary-color)] text-[var(--text-primary)] font-semibold'
                      : 'bg-[var(--bg-secondary)] border-[var(--border-light)] text-[var(--text-secondary)]'
                  }`}>
                    <input
                      type="radio"
                      name="dateOption"
                      value="next_day"
                      checked={scheduleFormData.dateOption === 'next_day'}
                      onChange={() => setScheduleFormData({ ...scheduleFormData, dateOption: 'next_day' })}
                      className="accent-[var(--primary-color)]"
                    />
                    <span className="text-xs">วันถัดไป (วันพรุ่งนี้)</span>
                  </label>

                  <label className={`p-2.5 rounded-lg border cursor-pointer flex items-center gap-2 transition-colors ${
                    scheduleFormData.dateOption === 'specific_date' 
                      ? 'bg-[var(--bg-elevated)] border-[var(--primary-color)] text-[var(--text-primary)] font-semibold'
                      : 'bg-[var(--bg-secondary)] border-[var(--border-light)] text-[var(--text-secondary)]'
                  }`}>
                    <input
                      type="radio"
                      name="dateOption"
                      value="specific_date"
                      checked={scheduleFormData.dateOption === 'specific_date'}
                      onChange={() => setScheduleFormData({ ...scheduleFormData, dateOption: 'specific_date' })}
                      className="accent-[var(--primary-color)]"
                    />
                    <span className="text-xs">ระบุวันที่เจาะจง</span>
                  </label>
                </div>

                {scheduleFormData.dateOption === 'specific_date' && (
                  <div className="pt-2">
                    <label className="font-semibold text-xs text-[var(--text-primary)] block mb-1">
                      เลือกวันที่เจาะจงสำหรับเลขที่จอง:
                    </label>
                    <input
                      type="date"
                      required
                      value={scheduleFormData.specificDate || ''}
                      onChange={(e) => setScheduleFormData({ ...scheduleFormData, specificDate: e.target.value })}
                      className="w-full p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-medium)] text-xs font-semibold text-[var(--text-primary)] outline-none focus:border-[var(--primary-color)]"
                    />
                  </div>
                )}
              </div>

              <div>
                <label className="font-semibold text-[var(--text-primary)] block mb-1">ชื่อผู้ตั้งจอง / ระบบ:</label>
                <input
                  type="text"
                  value={scheduleFormData.reservedBy}
                  onChange={(e) => setScheduleFormData({ ...scheduleFormData, reservedBy: e.target.value })}
                  placeholder="เช่น ระบบอัตโนมัติ (Schedule 18:00)"
                  className="w-full p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)] outline-none focus:border-[var(--primary-color)]"
                />
              </div>

              <div>
                <label className="font-semibold text-[var(--text-primary)] block mb-1">วัตถุประสงค์ / หมายเหตุการจอง:</label>
                <textarea
                  rows={2}
                  value={scheduleFormData.reservedFor}
                  onChange={(e) => setScheduleFormData({ ...scheduleFormData, reservedFor: e.target.value })}
                  placeholder="เช่น จองเลขอัตโนมัติรอบเย็นประจำวัน เวลา 18:00 น."
                  className="w-full p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)] outline-none focus:border-[var(--primary-color)]"
                />
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="schIsActive"
                  checked={scheduleFormData.isActive}
                  onChange={(e) => setScheduleFormData({ ...scheduleFormData, isActive: e.target.checked })}
                  className="w-4 h-4 accent-[var(--primary-color)] cursor-pointer"
                />
                <label htmlFor="schIsActive" className="font-semibold text-[var(--text-primary)] cursor-pointer">
                  เปิดใช้งานการตั้งเวลานี้ทันที
                </label>
              </div>

              <div className="flex items-center justify-end gap-2 pt-4 border-t border-[var(--border-light)]">
                <button
                  type="button"
                  onClick={() => setShowScheduleModal(false)}
                  className="px-4 py-2 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-lg bg-[var(--primary-color)] text-[var(--primary-foreground)] font-semibold hover:opacity-90 flex items-center gap-1.5 transition-opacity cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  บันทึกการตั้งเวลา
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
