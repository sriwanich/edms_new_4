import React, { useState, useEffect } from 'react';
import { DocumentItem, Folder, formatThaiDate, formatThaiDateFull, formatThaiDateTime, WorkflowInstance, WorkflowStepInstance } from '../types';
import { X, Printer, Paperclip, User, CheckCircle2, Edit2, ExternalLink, Download, FileText, Sparkles, GitBranch, ShieldCheck, FileCode, Tag, Trash2, Clock, History } from 'lucide-react';
import { format } from 'date-fns';
import { th } from 'date-fns/locale';
import AiCrossReferencePanel, { DetectionResult } from './ai-cross-reference-panel';
import VersionControlPanel from './VersionControlPanel';
import { parseFileCodeFromDoc, parseDocNumberStructure } from '../lib/fileCodeUtils';
import { useConfirm } from '../context/ConfirmContext';

interface Props {
  doc: DocumentItem;
  allDocuments?: DocumentItem[];
  onClose: () => void;
  user?: any;
  onStatusUpdated?: () => void;
  onEdit?: (doc: DocumentItem) => void;
  onSelectDoc?: (doc: DocumentItem) => void;
}

export default function DocumentDetailModal({ doc, allDocuments, onClose, user, onStatusUpdated, onEdit, onSelectDoc }: Props) {
  const { confirm } = useConfirm();
  const [activeTab, setActiveTab] = useState<'details' | 'workflow' | 'versions' | 'reads'>('details');
  const [folders, setFolders] = useState<Folder[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [sysVersion, setSysVersion] = useState<string>(() => {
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
  const [actionFeedback, setActionFeedback] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);

  useEffect(() => {
    const fetchLatestVersion = async () => {
      try {
        const res = await fetch('/api/changelogs/latest', { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          if (data && data.version) {
            const clean = String(data.version).trim().replace(/^v/i, '');
            setSysVersion(`v${clean}`);
            try { localStorage.setItem('dpmpry_app_version', clean); } catch {}
          }
        }
      } catch (e) {
        // Keep cached fallback
      }
    };
    fetchLatestVersion();
  }, []);

  // Workflow Status State
  const [workflowInstance, setWorkflowInstance] = useState<WorkflowInstance | null>(null);
  const [isLoadingWorkflow, setIsLoadingWorkflow] = useState(false);

  useEffect(() => {
    let isMounted = true;
    const fetchWorkflow = async () => {
      if (!doc?.id) return;
      setIsLoadingWorkflow(true);
      try {
        const res = await fetch('/api/workflows/instances');
        if (res.ok && isMounted) {
          const data = await res.json();
          if (Array.isArray(data)) {
            const matched = data.find((inst: any) => String(inst.docId) === String(doc.id));
            if (matched && isMounted) {
              setWorkflowInstance(matched);
            }
          }
        }
      } catch (err) {
        // Soft fallback without throwing console errors during navigation or warmups
        console.warn('Workflow instance fetch skipped or offline fallback:', err);
      } finally {
        if (isMounted) {
          setIsLoadingWorkflow(false);
        }
      }
    };
    fetchWorkflow();
    return () => {
      isMounted = false;
    };
  }, [doc.id]);

  // Attachments State & Deletion
  const [currentAttachments, setCurrentAttachments] = useState<string[]>([]);

  useEffect(() => {
    let list: string[] = [];
    const rawAtts: any = doc.attachments;
    if (Array.isArray(rawAtts)) {
      list = rawAtts.map((f: any) => typeof f === 'object' && f !== null ? (f.url || f.name || JSON.stringify(f)) : String(f || ''));
    } else if (typeof rawAtts === 'string' && rawAtts.trim() !== '') {
      try {
        const parsed = JSON.parse(rawAtts);
        if (Array.isArray(parsed)) {
          list = parsed.map((f: any) => typeof f === 'object' && f !== null ? (f.url || f.name || JSON.stringify(f)) : String(f || ''));
        } else {
          list = [rawAtts];
        }
      } catch (e) {
        list = [rawAtts];
      }
    }
    setCurrentAttachments(list.filter(Boolean));
  }, [doc.attachments]);

  const handleDeleteAttachment = async (fileUrlToRemove: string) => {
    const confirmed = await confirm({
      title: 'ยืนยันการลบไฟล์แนบ',
      message: 'คุณต้องการลบไฟล์แนบนี้ออกจากเอกสารและเซิร์ฟเวอร์หรือไม่? การดำเนินการนี้จะไม่สามารถย้อนคืนได้',
      type: 'delete',
      confirmText: 'ยืนยันการลบไฟล์',
      cancelText: 'ยกเลิก'
    });
    if (!confirmed) return;

    const username = user ? `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.username : 'ผู้ใช้งาน';
    try {
      // 1. Physically delete from server (both query string and JSON body for proxy safety)
      const deleteUrl = `/api/upload?url=${encodeURIComponent(fileUrlToRemove)}&username=${encodeURIComponent(username)}`;
      const delRes = await fetch(deleteUrl, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: fileUrlToRemove, username })
      });
      if (!delRes.ok) {
        await fetch('/api/upload/delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: fileUrlToRemove, username })
        });
      }

      // 2. Update doc attachments in DB
      const updatedList = currentAttachments.filter(u => u !== fileUrlToRemove);
      setCurrentAttachments(updatedList);

      const rawFileName = decodeURIComponent(fileUrlToRemove.split('/').pop() || fileUrlToRemove);
      const cleanFileName = rawFileName.replace(/^\d{10,15}-\d{4,10}-/, '');

      const updatedDocData = {
        ...doc,
        attachments: updatedList,
        changeSummary: `ลบไฟล์แนบ: ${cleanFileName}`
      };

      await fetch(`/api/documents/${doc.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updatedDocData)
      });

      if (onStatusUpdated) onStatusUpdated();
    } catch (err) {
      console.error('Failed to delete attachment:', err);
      setActionFeedback({ type: 'error', message: 'เกิดข้อผิดพลาดในการลบไฟล์ โปรดลองอีกครั้ง' });
    }
  };

  // Read Receipts States
  const [readsList, setReadsList] = useState<any[]>([]);
  const [isFetchingReads, setIsFetchingReads] = useState(false);
  const [readsSearch, setReadsSearch] = useState('');
  const [readsFilter, setReadsFilter] = useState<'all' | 'read' | 'reading' | 'sent'>('all');

  const fetchReads = async () => {
    if (!doc?.id) return;
    setIsFetchingReads(true);
    try {
      const res = await fetch(`/api/documents/${doc.id}/reads`);
      if (res.ok) {
        const data = await res.json();
        if (data && Array.isArray(data.reads)) {
          setReadsList(data.reads);
        }
      }
    } catch (err) {
      console.warn('Failed to fetch reads (using empty fallback):', err);
    } finally {
      setIsFetchingReads(false);
    }
  };

  const markAsReading = async () => {
    if (!user?.username || !doc?.id) return;
    try {
      await fetch(`/api/documents/${doc.id}/reads`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: user.username,
          fullName: `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.username,
          status: 'reading',
          docType: doc.type
        })
      });
      fetchReads();
    } catch (err) {
      console.warn('Mark as reading skipped:', err);
    }
  };

  const markAsRead = async () => {
    if (!user?.username || !doc?.id) return;
    try {
      // Use sendBeacon if available during navigation or unload, otherwise normal fetch with soft catch
      const payload = JSON.stringify({
        username: user.username,
        fullName: `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.username,
        status: 'read',
        docType: doc.type
      });
      if (typeof navigator !== 'undefined' && navigator.sendBeacon) {
        navigator.sendBeacon(`/api/documents/${doc.id}/reads`, new Blob([payload], { type: 'application/json' }));
      } else {
        await fetch(`/api/documents/${doc.id}/reads`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload
        });
      }
    } catch (err) {
      console.warn('Mark as read completed or cancelled:', err);
    }
  };

  // AI Cross-Reference State
  const [detectionResult, setDetectionResult] = useState<DetectionResult | null>(null);
  const [isDetecting, setIsDetecting] = useState<boolean>(false);

  // Department receive state
  const [isReceivingDept, setIsReceivingDept] = useState(false);

  // Fetch folders and departments
  useEffect(() => {
    let isMounted = true;
    const fetchFolders = async () => {
      try {
        const res = await fetch('/api/folders?all=1');
        if (res.ok && isMounted) {
          const data = await res.json();
          setFolders(Array.isArray(data) ? data : []);
          try { localStorage.setItem('edms_folders_cache', JSON.stringify(data)); } catch (_) {}
          return;
        }
      } catch (err) {
        console.warn('Folders fetch fallback to cache:', err);
      }
      try {
        const cached = localStorage.getItem('edms_folders_cache');
        if (cached && isMounted) {
          setFolders(JSON.parse(cached));
        }
      } catch (_) {}
    };
    fetchFolders();
    handleRunAiCrossRef();
    return () => {
      isMounted = false;
    };
  }, [doc.id]);

  // Handle marking as reading on load and marking as read on unmount
  useEffect(() => {
    if (doc.id && user?.username) {
      markAsReading();
      fetchReads();
    }
    return () => {
      markAsRead();
    };
  }, [doc.id, user?.username]);

  const handleRunAiCrossRef = async () => {
    setIsDetecting(true);
    try {
      const res = await fetch('/api/ai/detect-cross-references', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          doc: {
            id: doc.id,
            docNumber: doc.docNumber,
            title: doc.title,
            from: doc.from,
            to: doc.to,
            date: doc.date,
            note: doc.note,
            content: doc.content
          },
          currentDocId: doc.id
        })
      });
      if (res.ok) {
        const data = await res.json();
        if (data.success && data.result) {
          setDetectionResult(data.result);
          setIsDetecting(false);
          return;
        }
      }
    } catch (err) {
      // Ignore network fetch error and fallback to local check below
    }

    // Local fallback check if API call fails
    if (allDocuments && allDocuments.length > 0) {
      const targetTitle = (doc.title || '').toLowerCase();
      const targetDocNum = (doc.docNumber || '').toLowerCase();
      const matched: any[] = [];
      let isDup = false;

      for (const c of allDocuments) {
        if (c.id === doc.id) continue;
        const cNum = (c.docNumber || '').toLowerCase();
        const cTitle = (c.title || '').toLowerCase();

        if (cNum && targetDocNum && cNum === targetDocNum) {
          isDup = true;
          matched.push({
            docId: c.id,
            docNumber: c.docNumber,
            title: c.title,
            date: c.date,
            from: c.from,
            type: c.type,
            relationType: 'duplicate',
            relationLabel: 'หนังสือซ้ำ',
            similarityScore: 98,
            reason: `พบเลขที่หนังสือซ้ำกัน (${c.docNumber})`,
            actionSuggestion: 'คลิกเพื่อดูเอกสารเดิม'
          });
        } else if (cTitle && targetTitle && (cTitle.includes(targetTitle) || targetTitle.includes(cTitle))) {
          matched.push({
            docId: c.id,
            docNumber: c.docNumber,
            title: c.title,
            date: c.date,
            from: c.from,
            type: c.type,
            relationType: 'same_project',
            relationLabel: 'เรื่องที่เกี่ยวข้องกัน',
            similarityScore: 80,
            reason: `พบบริบทเรื่องที่เกี่ยวข้องกัน (${c.title})`,
            actionSuggestion: 'คลิกเพื่อดูเอกสารเดิม'
          });
        }
      }

      setDetectionResult({
        hasDuplicates: isDup,
        duplicateSummary: isDup ? 'พบหนังสือที่มีเลขที่ซ้ำในระบบ' : 'ไม่พบหนังสือซ้ำ',
        hasReferences: matched.length > 0,
        referenceSummary: matched.length > 0 ? `พบหนังสือเดิมที่เกี่ยวข้อง ${matched.length} ฉบับ` : 'ไม่พบหนังสือเดิมที่เกี่ยวข้อง',
        detectedItems: matched
      });
    } else {
      setDetectionResult({
        hasDuplicates: false,
        duplicateSummary: 'ไม่พบหนังสือซ้ำ',
        hasReferences: false,
        referenceSummary: 'ไม่พบหนังสือเดิมที่เกี่ยวข้อง',
        detectedItems: []
      });
    }
    setIsDetecting(false);
  };

  const handleViewDocById = (targetDocId: string) => {
    if (onSelectDoc && allDocuments) {
      const target = allDocuments.find(d => d.id === targetDocId);
      if (target) {
        onSelectDoc(target);
        return;
      }
    }
    setActionFeedback({ type: 'info', message: `ไม่พบเอกสาร ID: ${targetDocId} ในรายการปัจจุบัน` });
  };

  const handleDepartmentReceive = async () => {
    if (!user || !user.department) return;

    const confirmed = await confirm({
      title: 'ยืนยันการลงรับหนังสือราชการ',
      message: `คุณต้องการลงรับหนังสือเรื่อง "${doc.title || 'ฉบับนี้'}" เข้าสู่แฟ้มฝ่ายงาน "${user.department}" ใช่หรือไม่?`,
      type: 'save',
      itemDetail: doc.docNumber ? `เลขที่หนังสือ: ${doc.docNumber}` : undefined,
      confirmText: 'ยืนยันการลงรับ',
      cancelText: 'ยกเลิก'
    });
    if (!confirmed) return;

    setIsReceivingDept(true);
    try {
      const forwardedByName = user ? `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.username : 'ผู้ใช้งาน';
      const res = await fetch(`/api/documents/${doc.id}/receive-department`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          department: user.department,
          username: forwardedByName,
          year: doc.year || new Date().getFullYear() + 543 + '',
          docType: doc.type
        })
      });
      if (res.ok) {
        const data = await res.json();
        if (!doc.departmentReceives) doc.departmentReceives = [];
        doc.departmentReceives.push({
          id: Date.now(),
          docId: doc.id,
          department: user.department,
          receiveNumber: data.receiveNumber,
          year: doc.year || new Date().getFullYear() + 543 + '',
          receivedAt: new Date().toISOString(),
          receivedBy: forwardedByName
        });
        setActionFeedback({ type: 'success', message: `ลงรับหนังสือสำเร็จ เลขรับของฝ่ายคือ ${data.receiveNumber}/${doc.year}` });
        if (onStatusUpdated) onStatusUpdated();
      } else {
        const errData = await res.json();
        setActionFeedback({ type: 'error', message: 'เกิดข้อผิดพลาด: ' + (errData.error || 'ไม่สามารถลงรับได้') });
      }
    } catch (err) {
      console.error('Error receiving dept:', err);
      setActionFeedback({ type: 'error', message: 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้' });
    } finally {
      setIsReceivingDept(false);
    }
  };

  const getFolderLabel = () => {
    if (doc.folderName) return doc.folderName;
    if (!doc.folderId) return 'สารบรรณทั่วไป';
    const folderObj = folders.find(f => Number(f.id) === Number(doc.folderId));
    return folderObj ? folderObj.name : 'สารบรรณทั่วไป';
  };

  const getStatusBadgeColor = (statusName: string) => {
    switch (statusName) {
      case 'ลงทะเบียน':
        return 'bg-blue-500/10 text-blue-400 border-blue-500/30';
      case 'เสนอผู้บริหาร':
        return 'bg-amber-500/10 text-amber-400 border-amber-500/30';
      case 'ส่งต่อกลุ่มงาน':
        return 'bg-purple-500/10 text-purple-400 border-purple-500/30';
      case 'เสร็จสิ้น':
        return 'bg-green-500/10 text-green-400 border-green-500/30';
      case 'ไม่อนุมัติ':
        return 'bg-red-500/10 text-red-400 border-red-500/30';
      default:
        return 'bg-gray-500/10 text-gray-400 border-gray-500/30';
    }
  };

  const detailRow = (label: string, value: React.ReactNode) => (
    <div className="flex flex-col sm:flex-row border-b border-[var(--border-lighter)]/60 py-3 last:border-0 gap-1 sm:gap-4">
      <div className="w-full sm:w-48 sm:shrink-0 font-medium text-[var(--text-secondary)] text-[0.85rem]">{label}</div>
      <div className="flex-1 text-[var(--text-primary)] text-[0.95rem]">{value || '-'}</div>
    </div>
  );

  const renderAttachments = () => {
    const attachmentList = currentAttachments;

    return (
      <div>
        {attachmentList.length > 0 ? (
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-xs text-[var(--primary-color)] font-medium mb-1">
              <Paperclip className="w-3.5 h-3.5" />
              <span>มีไฟล์ Scan / Digital Attachments ({attachmentList.length} ไฟล์):</span>
            </div>
            <div className="grid grid-cols-1 gap-2">
              {attachmentList.map((fileUrl, idx) => {
                const safeFileUrl = typeof fileUrl === 'string' ? fileUrl : String(fileUrl || '');
                const rawName = decodeURIComponent(safeFileUrl.split('/').pop() || safeFileUrl);
                const match = rawName.match(/^\d{10,15}-\d{4,10}-(.+)$/);
                const fileName = match ? match[1] : rawName;
                const folderPath = safeFileUrl.includes('/') ? safeFileUrl.substring(0, safeFileUrl.lastIndexOf('/')) : '';
                return (
                  <div key={idx} className="flex items-center justify-between bg-[var(--bg-base)] p-2.5 rounded-lg border border-[var(--border-light)] text-xs">
                    <div className="flex items-center gap-2 truncate max-w-[55%]">
                      <FileText className="w-4 h-4 text-[var(--primary-color)] shrink-0" />
                      <div className="truncate">
                        <div className="font-medium text-[var(--text-primary)] truncate" title={fileName}>{fileName}</div>
                        <div className="text-[10px] text-[var(--text-muted)] font-mono">{folderPath}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <a
                        href={`/api/files/view?url=${encodeURIComponent(fileUrl)}&username=${encodeURIComponent(user ? `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.username : 'ผู้ใช้งาน')}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={async (e) => {
                          e.preventDefault();
                          const url = `/api/files/view?url=${encodeURIComponent(fileUrl)}&username=${encodeURIComponent(user ? `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.username : 'ผู้ใช้งาน')}`;
                          const openViaLink = (href: string) => {
                            const link = document.createElement('a');
                            link.href = href;
                            link.target = '_blank';
                            link.rel = 'noopener noreferrer';
                            document.body.appendChild(link);
                            link.click();
                            document.body.removeChild(link);
                          };
                          try {
                            const res = await fetch(url);
                            if (!res.ok) throw new Error('Network error');
                            const blob = await res.blob();
                            const blobUrl = window.URL.createObjectURL(blob);
                            openViaLink(blobUrl);
                            setTimeout(() => window.URL.revokeObjectURL(blobUrl), 60000);
                          } catch(err) {
                            openViaLink(url);
                          }
                        }}
                        className="px-2.5 py-1 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-light)] text-[var(--text-primary)] hover:bg-[var(--primary-color)] hover:text-[var(--primary-foreground)] transition-colors flex items-center gap-1 font-medium text-[11px]"
                      >
                        <ExternalLink className="w-3 h-3" /> เปิดดูไฟล์
                      </a>
                      <a
                        href={`/api/files/download?url=${encodeURIComponent(fileUrl)}&username=${encodeURIComponent(user ? `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.username : 'ผู้ใช้งาน')}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={async (e) => {
                          e.preventDefault();
                          const url = `/api/files/download?url=${encodeURIComponent(fileUrl)}&username=${encodeURIComponent(user ? `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.username : 'ผู้ใช้งาน')}`;
                          try {
                            const res = await fetch(url);
                            if (!res.ok) throw new Error('Network error');
                            const blob = await res.blob();
                            const blobUrl = window.URL.createObjectURL(blob);
                            const a = document.createElement('a');
                            a.href = blobUrl;
                            a.download = fileName;
                            document.body.appendChild(a);
                            a.click();
                            document.body.removeChild(a);
                            window.URL.revokeObjectURL(blobUrl);
                          } catch(err) {
                            const a = document.createElement('a');
                            a.href = url;
                            a.download = fileName;
                            document.body.appendChild(a);
                            a.click();
                            document.body.removeChild(a);
                          }
                        }}
                        className="px-2.5 py-1 rounded bg-[var(--border-lighter)] text-[var(--text-secondary)] hover:bg-[var(--border-medium)] transition-colors flex items-center gap-1 font-medium text-[11px]"
                      >
                        <Download className="w-3 h-3" /> ดาวน์โหลด
                      </a>
                      <button
                        type="button"
                        onClick={() => handleDeleteAttachment(safeFileUrl)}
                        className="px-2 py-1 rounded bg-rose-500/10 text-rose-600 hover:bg-rose-500 hover:text-white transition-colors flex items-center gap-1 font-medium text-[11px] cursor-pointer"
                        title="ลบไฟล์แนบนี้ออกจากเอกสารและเซิร์ฟเวอร์"
                      >
                        <Trash2 className="w-3 h-3" /> ลบไฟล์
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2 text-[var(--text-muted)] italic text-xs py-1">
            <Paperclip className="w-3.5 h-3.5 text-[var(--text-muted)]" /> ไม่พบไฟล์แนบในระบบ
          </div>
        )}
      </div>
    );
  };

  const formattedRegDate = () => {
    return formatThaiDateFull(doc.registerDate);
  };

  const formattedDocDate = () => {
    return formatThaiDate(doc.date);
  };

  const docTypeName = {
    inbox: 'หนังสือรับ',
    outbox: 'หนังสือส่ง',
    admin: 'เอกสารงานธุรการ'
  }[doc.type] || 'เอกสารทั่วไป';

  return (
    <div className="fixed inset-0 bg-black/70 backdrop-blur-xs z-[100] flex items-center justify-center p-0 sm:p-4 animate-fade-in">
      <div className="bg-[var(--bg-card)] border border-[var(--border-medium)] sm:rounded-[10px] rounded-none w-full max-w-5xl h-full sm:h-[92vh] max-h-[100dvh] sm:max-h-[92vh] flex flex-col overflow-hidden animate-slide-up">
        
        {/* Header Actions */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border-light)] bg-[var(--bg-secondary)] shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base sm:text-lg font-sans font-semibold tracking-tight text-[var(--text-primary)]">รายละเอียดหนังสือราชการ</h2>
              <span className={`px-2 py-0.5 text-xs font-medium rounded-md border ${getStatusBadgeColor(doc.status || 'ลงทะเบียน')}`}>
                {doc.status || 'ลงทะเบียน'}
              </span>
            </div>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5 font-mono tabular-nums">
              ประเภท: {docTypeName} {doc.category ? `(${doc.category === 'order' ? 'คำสั่ง' : doc.category === 'announcement' ? 'ประกาศ' : 'หนังสือรับรอง'})` : ''}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onEdit && (
              <button 
                onClick={() => onEdit(doc)}
                className="px-3 py-1.5 text-[var(--text-primary)] bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)] rounded-lg transition-colors flex items-center gap-1.5 text-xs font-medium border border-[var(--border-light)] cursor-pointer"
                title="แก้ไขข้อมูลเอกสาร"
              >
                <Edit2 className="w-3.5 h-3.5" /> <span className="hidden sm:inline">แก้ไขข้อมูล</span>
              </button>
            )}
            <button 
              onClick={() => window.print()}
              className="px-3 py-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)] rounded-lg transition-colors flex items-center gap-1.5 text-xs font-medium border border-[var(--border-light)] cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" /> <span className="hidden sm:inline">พิมพ์</span>
            </button>
            <button 
              onClick={onClose}
              className="text-[var(--text-muted)] hover:text-[var(--text-primary)] p-1.5 hover:bg-[var(--bg-elevated)] rounded-lg transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {actionFeedback && (
          <div className={`mx-4 mt-3 px-3.5 py-2.5 rounded-lg border text-xs flex items-center justify-between gap-2 shrink-0 ${
            actionFeedback.type === 'error'
              ? 'bg-red-500/10 border-red-500/20 text-red-500 dark:text-red-400'
              : actionFeedback.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-600 dark:text-emerald-400'
              : 'bg-[var(--bg-elevated)] border-[var(--border-light)] text-[var(--text-primary)]'
          }`}>
            <span>{actionFeedback.message}</span>
            <button type="button" onClick={() => setActionFeedback(null)} className="p-0.5 hover:opacity-75 cursor-pointer">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Two Column Layout: Details on Left, Status Tracking Flow on Right */}
        <div id="printable-area" className="flex-1 min-h-0 overflow-hidden flex flex-col">
          <style>{`
            @media print {
              body * { visibility: hidden; }
              #printable-area, #printable-area * { visibility: visible; }
              #printable-area { position: absolute; top: 0; left: 0; width: 100%; }
              #printable-area .md\\:hidden { display: none !important; }
              #printable-area .hidden { display: block !important; }
              #printable-area .custom-scrollbar { overflow: visible !important; }
            }
          `}</style>
          
          {/* Tabs Bar */}
          <div className="flex bg-[var(--bg-secondary)] border-b border-[var(--border-light)] shrink-0 px-4 py-2 overflow-x-auto custom-scrollbar gap-1.5">
            <button 
              onClick={() => setActiveTab('details')} 
              className={`py-1.5 px-3 text-xs font-medium transition-colors flex items-center gap-1.5 rounded-lg shrink-0 cursor-pointer ${activeTab === 'details' ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'}`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>รายละเอียดเอกสาร</span>
            </button>
            <button 
              onClick={() => {
                setActiveTab('workflow');
                fetchReads();
              }} 
              className={`py-1.5 px-3 text-xs font-medium transition-colors flex items-center gap-1.5 rounded-lg shrink-0 cursor-pointer ${activeTab === 'workflow' ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'}`}
            >
              <GitBranch className="w-3.5 h-3.5" />
              <span>สถานะการเสนอ & การอ่าน</span>
              <span className={`ml-0.5 font-mono text-[11px] tabular-nums ${activeTab === 'workflow' ? 'opacity-85' : 'text-[var(--text-muted)]'}`}>
                {readsList.filter(r => r.status === 'read' || r.status === 'reading').length}/{readsList.length || 1}
              </span>
            </button>
            <button 
              onClick={() => setActiveTab('versions')} 
              className={`py-1.5 px-3 text-xs font-medium transition-colors flex items-center gap-1.5 rounded-lg shrink-0 cursor-pointer ${activeTab === 'versions' ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'}`}
            >
              <History className="w-3.5 h-3.5" />
              <span>ประวัติเวอร์ชัน</span>
            </button>
          </div>

          {activeTab === 'versions' && (
            <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 custom-scrollbar bg-[var(--bg-base)]">
              <VersionControlPanel
                doc={doc}
                user={user}
                isEmbedded={true}
                onDocumentRestored={(updatedDoc) => {
                  Object.assign(doc, updatedDoc);
                  if (onStatusUpdated) onStatusUpdated();
                }}
              />
            </div>
          )}

          {activeTab === 'workflow' && (
            <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 custom-scrollbar bg-[var(--bg-base)]">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Workflow Progress Status Section */}
              <div className="bg-[var(--bg-card)] rounded-[10px] border border-[var(--border-light)] p-5 space-y-4 h-fit">
                <div className="flex items-center justify-between border-b border-[var(--border-light)] pb-3 gap-2">
                  <div className="flex items-center gap-2">
                    <GitBranch className="w-4 h-4 text-amber-500 shrink-0" />
                    <span className="font-semibold text-sm text-[var(--text-primary)]">สถานะการเสนอหนังสือ (Workflow Progress)</span>
                  </div>
                  {workflowInstance && (
                    <span className={`text-[11px] font-medium px-2 py-0.5 rounded-md border shrink-0 ${
                      workflowInstance.status === 'completed' ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30' :
                      workflowInstance.status === 'rejected' ? 'bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/30' :
                      'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30'
                    }`}>
                      {workflowInstance.status === 'completed' ? 'เสร็จสิ้นการดำเนินการ' :
                       workflowInstance.status === 'rejected' ? 'ปฏิเสธ/ส่งกลับแก้ไข' :
                       'อยู่ระหว่างเสนอพิจารณา'}
                    </span>
                  )}
                </div>

                {isLoadingWorkflow ? (
                  <div className="py-8 text-center text-xs text-[var(--text-muted)]">กำลังดึงข้อมูลขั้นตอนการดำเนินการตามเส้นทาง...</div>
                ) : workflowInstance ? (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                      <div className="space-y-1">
                        <p className="text-[var(--text-secondary)] font-medium">เส้นทางสายงาน (Template):</p>
                        <p className="font-semibold text-[var(--text-primary)]">{workflowInstance.templateName || 'กำหนดเอง'}</p>
                      </div>
                      <div className="space-y-1">
                        <p className="text-[var(--text-secondary)] font-medium">เวลาเริ่มเสนอ & SLA:</p>
                        <p className="font-medium font-mono tabular-nums text-[var(--text-primary)]">
                          {formatThaiDate(workflowInstance.startedAt)} {workflowInstance.dueAt && `| SLA ครบกำหนด: ${formatThaiDate(workflowInstance.dueAt)}`}
                        </p>
                      </div>
                    </div>

                    <div className="space-y-2 pt-2">
                      <p className="text-xs font-medium text-[var(--text-secondary)] tabular-nums">
                        ขั้นตอนการดำเนินงานตามลำดับชั้น ({workflowInstance.currentStepIndex + 1}/{workflowInstance.steps?.length || 1}):
                      </p>

                      <div className="grid grid-cols-1 sm:grid-cols-5 gap-3 pt-1">
                        {workflowInstance.steps?.map((st, idx) => {
                          const isCurrent = idx === workflowInstance.currentStepIndex && workflowInstance.status === 'active';
                          const isPast = idx < workflowInstance.currentStepIndex || workflowInstance.status === 'completed';
                          const isRejected = st.status === 'rejected';

                          return (
                            <div 
                              key={idx} 
                              className={`p-3 rounded-lg border text-xs space-y-2 relative transition-colors ${
                                isCurrent 
                                  ? 'bg-amber-500/[0.08] border-amber-500/40 text-amber-950 dark:text-amber-200'
                                  : isPast
                                  ? 'bg-emerald-500/[0.06] border-emerald-500/30 text-emerald-950 dark:text-emerald-200'
                                  : isRejected
                                  ? 'bg-red-500/[0.08] border-red-500/30 text-red-950 dark:text-red-200'
                                  : 'bg-[var(--bg-elevated)] border-[var(--border-light)] text-[var(--text-muted)] opacity-75'
                              }`}
                            >
                              <div className="flex items-center justify-between">
                                <span className="font-mono font-semibold text-[10px] tabular-nums px-1.5 py-0.5 rounded bg-[var(--bg-card)] border border-[var(--border-light)]">
                                  ขั้นที่ {st.stepNumber}
                                </span>
                                {isPast ? (
                                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                                ) : isCurrent ? (
                                  <span className="inline-flex rounded-full h-2 w-2 bg-amber-500" />
                                ) : (
                                  <Clock className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                                )}
                              </div>

                              <div>
                                <p className="font-semibold line-clamp-1 text-[11px]">{st.title}</p>
                                <p className="text-[10px] text-[var(--text-muted)] line-clamp-1">{st.assignedRole}</p>
                                {st.assignee && (
                                  <p className="text-[9px] text-[var(--text-muted)] mt-0.5">({st.assignee})</p>
                                )}
                              </div>

                              {st.actionNote && (
                                <div className="pt-1.5 border-t border-[var(--border-light)] text-[10px] text-[var(--text-secondary)] line-clamp-3">
                                  "{st.actionNote}"
                                  {st.actionBy && <span className="block text-right text-[9px] mt-0.5 text-[var(--text-muted)]">— {st.actionBy}</span>}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="p-4 rounded-lg border border-dashed border-[var(--border-light)] bg-[var(--bg-elevated)] text-center text-xs text-[var(--text-muted)]">
                    เอกสารนี้ได้รับการลงทะเบียนโดยไม่ได้ผ่านเส้นทาง Workflow ลำดับชั้นเสนอพิจารณาในระบบ
                  </div>
                )}
              </div>

                {/* Read Status Section (Right Column) */}
                <div className="bg-[var(--bg-card)] rounded-[10px] border border-[var(--border-light)] p-5 space-y-4 h-fit flex flex-col max-h-full">
                  <div className="flex items-center justify-between border-b border-[var(--border-light)] pb-3 shrink-0">
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                      <span className="font-semibold text-sm text-[var(--text-primary)]">สถานะการอ่าน (Read Status)</span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 shrink-0">
                    <div className="bg-emerald-500/[0.06] p-3 rounded-lg border border-emerald-500/20 flex flex-col items-center justify-center text-center">
                      <div className="text-2xl font-semibold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">{readsList.filter(r => r.status === 'read' || r.status === 'reading').length}</div>
                      <div className="text-[11px] font-medium text-emerald-600/80 dark:text-emerald-400/80">เปิดอ่านแล้ว</div>
                    </div>
                    <div className="bg-[var(--bg-elevated)] p-3 rounded-lg border border-[var(--border-light)] flex flex-col items-center justify-center text-center">
                      <div className="text-2xl font-semibold font-mono tabular-nums text-[var(--text-primary)]">{readsList.length}</div>
                      <div className="text-[11px] font-medium text-[var(--text-muted)]">ผู้รับทั้งหมด</div>
                    </div>
                  </div>

                  {/* Readers List */}
                  <div className="border border-[var(--border-light)] rounded-lg overflow-hidden divide-y divide-[var(--border-light)] mt-2 flex-1 min-h-0 flex flex-col">
                    {isFetchingReads ? (
                      <div className="p-8 text-center text-xs text-[var(--text-muted)]">กำลังดึงข้อมูล...</div>
                    ) : readsList.length > 0 ? (
                      <div className="overflow-y-auto custom-scrollbar flex-1 min-h-[250px] divide-y divide-[var(--border-light)]">
                        {readsList.map((reader) => {
                          const initials = reader.fullName ? reader.fullName.substring(0, 2) : reader.username.substring(0, 2);
                          const formatReadTime = (dateString: string | null) => {
                            if (!dateString) return '';
                            try {
                              const d = new Date(dateString);
                              if (isNaN(d.getTime())) return '';
                              const hh = String(d.getHours()).padStart(2, '0');
                              const mm = String(d.getMinutes()).padStart(2, '0');
                              return `${hh}:${mm} น.`;
                            } catch (e) {
                              return '';
                            }
                          };
                          
                          return (
                            <div key={reader.username} className="p-3 flex items-center justify-between gap-3 hover:bg-[var(--bg-elevated)] transition-colors">
                              <div className="flex items-center gap-2.5 min-w-0">
                                {reader.avatar ? (
                                  <img
                                    src={reader.avatar}
                                    alt={reader.fullName}
                                    className="w-8 h-8 rounded-lg object-cover shrink-0 border border-[var(--border-light)]"
                                  />
                                ) : (
                                  <div className="w-8 h-8 rounded-lg bg-[var(--bg-elevated)] text-[var(--text-primary)] flex items-center justify-center font-semibold text-[10px] shrink-0 border border-[var(--border-light)]">
                                    {initials}
                                  </div>
                                )}
                                
                                <div className="min-w-0">
                                  <div className="font-medium text-xs text-[var(--text-primary)] truncate">
                                    {reader.fullName}
                                  </div>
                                  <div className="text-[11px] text-[var(--text-secondary)] truncate">
                                    {reader.department || 'บุคลากร'}
                                  </div>
                                </div>
                              </div>

                              <div className="shrink-0 text-right">
                                {reader.status === 'read' && (
                                  <div className="flex flex-col items-end">
                                    <span className="text-[11px] font-medium text-amber-500">เปิดแล้ว</span>
                                    <span className="text-[10px] text-[var(--text-muted)] font-mono tabular-nums mt-0.5">{formatReadTime(reader.readAt)}</span>
                                  </div>
                                )}
                                {reader.status === 'reading' && (
                                  <div className="flex flex-col items-end">
                                    <span className="text-[11px] font-medium text-emerald-500 flex items-center gap-1.5">
                                      <span className="inline-flex rounded-full h-1.5 w-1.5 bg-emerald-500" />
                                      กำลังอ่าน
                                    </span>
                                  </div>
                                )}
                                {reader.status === 'sent' && (
                                  <div className="flex flex-col items-end">
                                    <span className="text-[11px] font-medium text-blue-500">ส่งแล้ว</span>
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="p-6 text-center text-xs text-[var(--text-muted)]">
                        ยังไม่มีข้อมูลการส่งให้ผู้อื่นอ่าน
                      </div>
                    )}
                  </div>
                </div>

              </div>
            </div>
          )}

          <div className={`flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden ${activeTab !== 'details' ? 'hidden' : ''}`}>
              {/* Column 1: Document Sheet Details */}
              <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 pb-12 border-b md:border-b-0 md:border-r border-[var(--border-light)] custom-scrollbar bg-[var(--bg-base)]">

            <div className="bg-[var(--bg-card)] rounded-[10px] border border-[var(--border-light)] p-4 sm:p-6 space-y-4">
              <div className="border-b border-[var(--border-light)] pb-3 flex justify-between items-center flex-wrap gap-2">
                <span className="text-xs font-mono text-[var(--text-muted)]">สารบรรณสารสนเทศ</span>
                <div className="flex items-center gap-1.5">
                  <span className={`text-[11px] font-medium px-2 py-0.5 rounded-md border ${
                    (doc.isCentral === 0 || Number(doc.isCentral) === 0)
                      ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                      : 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/30'
                  }`}>
                    {(doc.isCentral === 0 || Number(doc.isCentral) === 0) ? (doc.department || 'ฝ่ายปฏิบัติ') : 'สารบรรณกลาง'}
                  </span>
                  <span className="text-xs font-mono font-medium text-[var(--primary-color)] bg-[var(--primary-color)]/10 border border-[var(--primary-color)]/20 px-2 py-0.5 rounded">
                    {doc.type === 'admin' ? 'ทะเบียนธุรการ' : `เลขทะเบียน: ${doc.receiveNumber || '-'}`}
                  </span>
                </div>
              </div>
              
              <div className="flex flex-col divide-y divide-[var(--border-lighter)]/40">
                {detailRow('ระดับทะเบียน :', (
                  (doc.isCentral === 0 || Number(doc.isCentral) === 0) ? (
                    <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                      สมุดทะเบียนหน่วยงาน {(doc.department || 'ฝ่ายปฏิบัติ')}
                    </span>
                  ) : (
                    <span className="font-semibold text-blue-600 dark:text-blue-400">
                      สมุดทะเบียนสารบรรณกลาง
                    </span>
                  )
                ))}
                {detailRow('แฟ้มจัดเก็บดิจิทัล :', <span className="font-medium text-[#cfa851]">{getFolderLabel()}</span>)}
                {detailRow('ปีงบประมาณ :', doc.year)}
                {detailRow('วันลงทะเบียนในระบบ :', formattedRegDate())}
                {detailRow('เลขที่หนังสือ (ที่) :', (
                  <div className="space-y-1.5">
                    <span className="font-mono font-bold text-sm text-[var(--text-primary)]">{doc.docNumber || '-'}</span>
                    {doc.docNumber && (
                      <div className="flex flex-wrap gap-1">
                        {parseDocNumberStructure(doc.docNumber, doc.type, doc.category).tags.map((tag, idx) => (
                          <span key={idx} className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-blue-500/10 text-blue-600 dark:text-blue-300 border border-blue-500/20">
                            {tag.label}: <strong className="font-bold">{tag.value}</strong>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
                {detailRow('ลงวันที่ :', formattedDocDate())}
                {doc.type !== 'admin' && detailRow('ต้นทาง (จาก) :', doc.from)}
                {doc.type !== 'admin' && detailRow('ปลายทาง (ถึง) :', doc.to)}
                {detailRow('ความเร่งด่วน :', (
                  <span className={`px-2 py-0.5 text-xs font-semibold rounded border ${
                    doc.priority === 'ด่วนที่สุด' ? 'text-red-400 border-red-400/30 bg-red-400/10' :
                    doc.priority === 'ด่วนมาก' ? 'text-orange-400 border-orange-400/30 bg-orange-400/10' :
                    doc.priority === 'ด่วน' ? 'text-yellow-400 border-yellow-400/30 bg-yellow-400/10' :
                    'text-gray-400 border-gray-400/30 bg-gray-400/10'
                  }`}>
                    {doc.priority}
                  </span>
                ))}
                {detailRow('ชั้นความลับ :', (
                  <span className={`px-2 py-0.5 text-xs font-semibold rounded border ${
                    doc.secrecy === 'ลับที่สุด' ? 'text-red-400 border-red-400/30 bg-red-400/10' :
                    doc.secrecy === 'ลับมาก' ? 'text-orange-400 border-orange-400/30 bg-orange-400/10' :
                    doc.secrecy === 'ลับ' ? 'text-yellow-400 border-yellow-400/30 bg-yellow-400/10' :
                    'text-gray-400 border-gray-400/30 bg-gray-400/10'
                  }`}>
                    {doc.secrecy || 'ปกติ'}
                  </span>
                ))}
                {detailRow('เรื่อง :', <span className="font-semibold text-sm sm:text-base text-[var(--text-primary)] leading-relaxed">{doc.title}</span>)}
                {detailRow('ฝ่ายงานผู้ปฏิบัติ :', (
                  <div>
                    <div className="font-medium">{doc.department || 'ยังไม่ได้ระบุกลุ่มงาน'}</div>
                    {doc.assignee && <div className="text-xs text-[var(--text-secondary)] mt-1 font-mono">ผู้ดูแล/ผู้รับผิดชอบ: {doc.assignee}</div>}
                  </div>
                ))}
                
                {detailRow('หมายเหตุ :', doc.note || '-')}
                
                {doc.content && detailRow('เนื้อหาสาระสำคัญ :', (
                  <div className="bg-[var(--bg-base)]/55 p-3 rounded border border-[var(--border-light)] text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed whitespace-pre-wrap font-sans">
                    {doc.content}
                  </div>
                ))}

                {detailRow('ไฟล์แนบดิจิทัล :', renderAttachments())}

              </div>
            </div>

            {/* AI Duplicate & Cross-Reference Detector Section */}
            <div className="mt-5">
              <AiCrossReferencePanel
                result={detectionResult}
                isLoading={isDetecting}
                onRunDetection={handleRunAiCrossRef}
                onViewDoc={handleViewDocById}
              />
            </div>
          </div>
        </div>
            {/* Footer Meta */}
          <div className="px-5 py-3 border-t border-[var(--border-light)] bg-[var(--bg-secondary)] flex items-center justify-between text-xs text-[var(--text-secondary)] shrink-0">
            <span className="flex items-center gap-1.5 font-mono tabular-nums"><Clock className="w-3.5 h-3.5 text-[var(--text-muted)]" /> สถิติลงทะเบียนเมื่อ {formattedRegDate()}</span>
            <span className="hidden sm:inline text-[var(--text-muted)] font-mono text-[11px]">ระบบ EDMS {sysVersion}</span>
          </div>

        </div>
      </div>
    </div>
  );
}
