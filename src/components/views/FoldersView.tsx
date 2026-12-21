import React, { useState, useEffect } from 'react';
import { DocumentItem, Folder, formatThaiDateShort } from '../../types';
import { FolderIcon, FolderPlus, Trash2, Calendar, FileText, ChevronRight, Eye, ChevronLeft, Info, HelpCircle, Pencil, X, AlertTriangle, FileCode } from 'lucide-react';
import { format } from 'date-fns';
import { th } from 'date-fns/locale';
import { DEFAULT_FILE_CODES, parseFileCodeFromDoc } from '../../lib/fileCodeUtils';
import { useRealtimeSync } from '../../utils/realtimeSync';

interface Props {
  documents: DocumentItem[];
  onViewDoc: (doc: DocumentItem) => void;
  onRefreshDocs: () => void;
  user: any;
  hasPermission?: (key: string) => boolean;
}

export default function FoldersView({ documents, onViewDoc, onRefreshDocs, user, hasPermission }: Props) {
  const [folders, setFolders] = useState<Folder[]>([]);
  const [activeFolder, setActiveFolder] = useState<Folder | null>(null);
  
  // Folder Creation Form State
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderDesc, setNewFolderDesc] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [folderType, setFolderType] = useState<'central' | 'private'>('private');
  const [selectedDept, setSelectedDept] = useState(user?.department || '');
  const [departments, setDepartments] = useState<any[]>([]);

  // Folder Edit Modal State
  const [editingFolder, setEditingFolder] = useState<Folder | null>(null);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [isUpdating, setIsUpdating] = useState(false);
  const [editErrorMsg, setEditErrorMsg] = useState('');

  // Folder Delete Modal State
  const [deletingFolder, setDeletingFolder] = useState<Folder | null>(null);
  const [isDeletingFolder, setIsDeletingFolder] = useState(false);
  const [deleteErrorMsg, setDeleteErrorMsg] = useState('');

  const fetchFolders = async () => {
    try {
      const res = await fetch(`/api/folders?department=${encodeURIComponent(user?.department || '')}&role=${user?.role || ''}`);
      if (res.ok) {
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
      if (cached) setFolders(JSON.parse(cached));
    } catch (_) {}
  };

  const fetchDepartments = async () => {
    try {
      const res = await fetch('/api/departments');
      if (res.ok) {
        const data = await res.json();
        setDepartments(data);
        try { localStorage.setItem('moi_departments_cache', JSON.stringify(data)); } catch (e) {}
      }
    } catch (err) {
      try {
        const cached = localStorage.getItem('moi_departments_cache');
        if (cached) setDepartments(JSON.parse(cached));
      } catch (e) {}
    }
  };

  useEffect(() => {
    fetchFolders();
    fetchDepartments();
  }, [user]);

  useRealtimeSync(['FOLDERS_UPDATED', 'DOCUMENTS_UPDATED', 'SETTINGS_UPDATED', 'TAB_FOCUSED', 'DATA_UPDATED'], () => {
    fetchFolders();
    fetchDepartments();
  }, [user]);

  useEffect(() => {
    if (user?.department) {
      setSelectedDept(user.department);
    }
  }, [user]);

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) {
      setErrorMsg('กรุณากรอกชื่อแฟ้มเอกสาร');
      return;
    }
    setErrorMsg('');
    setIsCreating(true);

    try {
      const res = await fetch('/api/folders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newFolderName,
          description: newFolderDesc,
          isPrivate: (hasPermission ? hasPermission('system_settings') : user?.role === 'admin') ? (folderType === 'private') : true,
          departmentName: (hasPermission ? hasPermission('system_settings') : user?.role === 'admin') ? (folderType === 'private' ? selectedDept : '') : user?.department,
          username: `${user?.firstName || ''} ${user?.lastName || ''}`.trim()
        })
      });

      if (res.ok) {
        setNewFolderName('');
        setNewFolderDesc('');
        await fetchFolders();
        if (onRefreshDocs) onRefreshDocs();
      } else {
        setErrorMsg('ไม่สามารถบันทึกแฟ้มเอกสารได้');
      }
    } catch (err) {
      console.error('Error creating folder:', err);
      setErrorMsg('เกิดข้อผิดพลาดในการเชื่อมต่อเซิร์ฟเวอร์');
    } finally {
      setIsCreating(false);
    }
  };

  const handleOpenEdit = (folder: Folder, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setEditingFolder(folder);
    setEditName(folder.name);
    setEditDesc(folder.description || '');
    setEditErrorMsg('');
  };

  const handleUpdateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingFolder) return;
    if (!editName.trim()) {
      setEditErrorMsg('กรุณากรอกชื่อแฟ้มเอกสาร');
      return;
    }
    setEditErrorMsg('');
    setIsUpdating(true);

    try {
      const res = await fetch(`/api/folders/${editingFolder.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: editName,
          description: editDesc,
          role: user?.role,
          username: `${user?.firstName || ''} ${user?.lastName || ''}`.trim()
        })
      });

      if (res.ok) {
        setEditingFolder(null);
        await fetchFolders();
        if (onRefreshDocs) onRefreshDocs();
      } else {
        const errData = await res.json();
        setEditErrorMsg(errData.error || 'ไม่สามารถแก้ไขแฟ้มเอกสารได้');
      }
    } catch (err) {
      console.error('Error updating folder:', err);
      setEditErrorMsg('เกิดข้อผิดพลาดในการเชื่อมต่อเซิร์ฟเวอร์');
    } finally {
      setIsUpdating(false);
    }
  };

  const handleOpenDelete = (folder: Folder, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setDeletingFolder(folder);
    setDeleteErrorMsg('');
  };

  const handleConfirmDeleteFolder = async () => {
    if (!deletingFolder) return;
    setIsDeletingFolder(true);
    setDeleteErrorMsg('');

    try {
      const res = await fetch(`/api/folders/${deletingFolder.id}?role=${user?.role || ''}&username=${encodeURIComponent(`${user?.firstName || ''} ${user?.lastName || ''}`.trim())}`, {
        method: 'DELETE'
      });
      if (res.ok) {
        if (activeFolder && Number(activeFolder.id) === Number(deletingFolder.id)) {
          setActiveFolder(null);
        }
        setDeletingFolder(null);
        await fetchFolders();
        if (onRefreshDocs) onRefreshDocs();
      } else {
        const data = await res.json();
        setDeleteErrorMsg(data.error || 'ไม่สามารถลบแฟ้มเอกสารได้');
      }
    } catch (err) {
      console.error('Error deleting folder:', err);
      setDeleteErrorMsg('เกิดข้อผิดพลาดในการเชื่อมต่อเซิร์ฟเวอร์');
    } finally {
      setIsDeletingFolder(false);
    }
  };

  // Get documents associated with a specific folder
  const getFolderDocs = (folderId: number) => {
    return documents.filter(d => d.folderId && Number(d.folderId) === Number(folderId));
  };

  const getDocTypeLabel = (type: string) => {
    switch (type) {
      case 'inbox': return 'หนังสือรับ';
      case 'outbox': return 'หนังสือส่ง';
      case 'admin': return 'ธุรการ';
      default: return 'ทั่วไป';
    }
  };

  const getDocTypeColor = (type: string) => {
    switch (type) {
      case 'inbox': return 'text-[var(--text-primary)]';
      case 'outbox': return 'text-[var(--text-secondary)]';
      case 'admin': return 'text-[var(--text-secondary)]';
      default: return 'text-[var(--text-muted)]';
    }
  };

  return (
    <div className="space-y-6 pb-10 animate-fade-in font-sans">
      {/* Header */}
      <div className="bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] p-5 lg:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h2 className="text-xl lg:text-2xl font-semibold text-[var(--text-primary)] tracking-tight">
              จัดการแฟ้มเอกสารดิจิทัล
            </h2>
            <p className="text-[var(--text-secondary)] text-xs sm:text-sm mt-1 leading-relaxed">
              จัดการระบบสารบบแฟ้มดิจิทัลเพื่อคัดแยก จัดเก็บ บันทึกประกาศ หรือติดตามหนังสือรับรองแยกเป็นรายแฟ้มแผนก
            </p>
          </div>
          {activeFolder && (
            <button
              type="button"
              onClick={() => setActiveFolder(null)}
              className="h-9 inline-flex items-center justify-center gap-2 bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] border border-[var(--border-light)] text-[var(--text-primary)] px-4 rounded-lg text-xs sm:text-sm font-medium transition-colors shrink-0 cursor-pointer whitespace-nowrap"
            >
              <ChevronLeft className="w-4 h-4 shrink-0" />
              <span>ย้อนกลับไปยังรายการแฟ้ม</span>
            </button>
          )}
        </div>
      </div>

      {activeFolder ? (
        /* Folder Details View (List of docs inside folder) */
        <div className="space-y-6 animate-fade-in">
          <div className="bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] p-5 sm:p-6">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
              <div className="flex items-start gap-4">
                <div className="w-11 h-11 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-light)] text-amber-500 flex items-center justify-center shrink-0">
                  <FolderIcon className="w-6 h-6" />
                </div>
                <div className="space-y-1 flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-lg font-semibold text-[var(--text-primary)] tracking-tight">
                      แฟ้ม: {activeFolder.name}
                    </h3>
                    <span className="text-[var(--text-muted)]" aria-hidden="true">·</span>
                    <span className="text-xs font-medium text-[var(--text-secondary)]">
                      {activeFolder.departmentName || 'ส่วนกลาง'}
                    </span>
                  </div>
                  <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed">
                    {activeFolder.description || 'ไม่มีคำอธิบายเพิ่มเติม'}
                  </p>
                  <div className="text-xs text-[var(--text-muted)] pt-1">
                    มีจำนวนเอกสารจัดเก็บ:{' '}
                    <span className="text-[var(--text-primary)] font-mono tabular-nums font-semibold">
                      {getFolderDocs(activeFolder.id).length}
                    </span>{' '}
                    ฉบับ
                  </div>
                </div>
              </div>

              {(hasPermission ? (hasPermission('manage_users') || hasPermission('system_settings')) : (user?.role === 'admin' || user?.role === 'moderator')) && (
                <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
                  <button
                    type="button"
                    onClick={(e) => handleOpenEdit(activeFolder, e)}
                    className="h-8 inline-flex items-center gap-1.5 px-3 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] border border-[var(--border-light)] rounded-lg transition-colors cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>แก้ไขแฟ้ม</span>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => handleOpenDelete(activeFolder, e)}
                    className="h-8 inline-flex items-center gap-1.5 px-3 text-xs font-medium text-rose-600 dark:text-rose-400 bg-rose-500/10 hover:bg-rose-500/15 border border-rose-500/20 rounded-lg transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>ลบแฟ้มนี้</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] overflow-hidden">
            <div className="px-4 py-3 bg-[var(--bg-elevated)] border-b border-[var(--border-light)] flex justify-between items-center">
              <h4 className="text-sm font-semibold text-[var(--text-primary)]">รายการหนังสือภายในแฟ้มดิจิทัล</h4>
              <span className="text-xs text-[var(--text-muted)] font-mono tabular-nums">
                {getFolderDocs(activeFolder.id).length} ฉบับ
              </span>
            </div>

            <div className="divide-y divide-[var(--border-light)]">
              {getFolderDocs(activeFolder.id).length > 0 ? (
                getFolderDocs(activeFolder.id).map(doc => (
                  <div
                    key={doc.id}
                    onClick={() => onViewDoc(doc)}
                    className="p-4 hover:bg-[var(--bg-elevated)] transition-colors flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 cursor-pointer group"
                  >
                    <div className="space-y-1 flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap text-xs">
                        <span className={`px-2 py-0.5 text-[11px] font-medium rounded-md border ${getDocTypeColor(doc.type)}`}>
                          {getDocTypeLabel(doc.type)}
                        </span>
                        <span className="font-mono tabular-nums text-[var(--text-muted)]">
                          เลขที่: {doc.docNumber}
                        </span>
                        {doc.priority !== 'ปกติ' && (
                          <>
                            <span className="text-[var(--text-muted)]" aria-hidden="true">·</span>
                            <span className="text-xs font-medium text-rose-600 dark:text-rose-400">
                              {doc.priority}
                            </span>
                          </>
                        )}
                      </div>
                      <h5 className="text-sm font-semibold text-[var(--text-primary)] transition-colors leading-relaxed">
                        {doc.title}
                      </h5>
                      <p className="text-xs text-[var(--text-secondary)] line-clamp-1">
                        {doc.from ? `จาก: ${doc.from} ถึง: ${doc.to}` : `ประเภทธุรการ: ${doc.category === 'order' ? 'คำสั่ง' : doc.category === 'announcement' ? 'ประกาศ' : 'หนังสือรับรอง'}`}
                      </p>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                      <div className="text-right hidden sm:block">
                        <div className="text-xs text-[var(--text-primary)] font-mono tabular-nums">
                          ลงวันที่ {formatThaiDateShort(doc.date)}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                          สถานะ: {doc.status || 'ลงทะเบียน'}
                        </div>
                      </div>
                      <div className="w-8 h-8 flex items-center justify-center bg-[var(--bg-elevated)] border border-[var(--border-light)] rounded-lg text-[var(--text-secondary)] group-hover:text-[var(--text-primary)] group-hover:border-[var(--border-strong)] transition-colors">
                        <Eye className="w-4 h-4" />
                      </div>
                    </div>
                  </div>
                ))
              ) : (
                <div className="p-12 text-center text-[var(--text-muted)]">
                  <FileText className="w-10 h-10 text-[var(--text-muted)]/40 mx-auto mb-3" />
                  <p className="text-sm font-medium text-[var(--text-primary)]">ยังไม่มีการนำเข้าและจัดเก็บหนังสือลงในแฟ้มนี้</p>
                  <p className="text-xs text-[var(--text-muted)] mt-1">
                    คุณสามารถเลือกแฟ้มเอกสารนี้ได้ในขั้นตอนลงทะเบียนเอกสารใหม่ หรือคลิกแก้ไขหนังสือทั่วไป
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* Folder Grid View */
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Create Folder Form Card */}
          <div className="lg:col-span-1 bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] p-5 h-fit space-y-4">
            <h3 className="text-sm sm:text-base font-semibold text-[var(--text-primary)] flex items-center gap-2 border-b border-[var(--border-light)] pb-3">
              <FolderPlus className="w-4 h-4 text-[var(--text-secondary)]" />
              <span>เพิ่มแฟ้มเอกสารใหม่</span>
            </h3>

            <form onSubmit={handleCreateFolder} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[var(--text-secondary)] block">
                  ชื่อแฟ้มเอกสารราชการ <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  placeholder="เช่น แฟ้มคำสั่งแต่งตั้งปีงบประมาณ 2569"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  className="w-full bg-[var(--bg-elevated)] border border-[var(--border-light)] rounded-lg px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)] transition-colors placeholder-[var(--text-muted)]"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[var(--text-secondary)] block">คำอธิบายเพิ่มเติม / หมายเหตุจัดเก็บ</label>
                <textarea
                  rows={3}
                  placeholder="เช่น แฟ้มสำหรับคัดแยกเฉพาะคำสั่งของจังหวัดระยอง เพื่อเสนอต่อหัวหน้ากลุ่มงาน..."
                  value={newFolderDesc}
                  onChange={(e) => setNewFolderDesc(e.target.value)}
                  className="w-full bg-[var(--bg-elevated)] border border-[var(--border-light)] rounded-lg px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)] transition-colors placeholder-[var(--text-muted)] resize-none"
                />
              </div>

              {(hasPermission ? (hasPermission('manage_users') || hasPermission('system_settings')) : (user?.role === 'admin' || user?.role === 'moderator')) ? (
                <>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-[var(--text-secondary)] block">ประเภทแฟ้มเอกสาร</label>
                    <select
                      value={folderType}
                      onChange={(e: any) => setFolderType(e.target.value)}
                      className="w-full bg-[var(--bg-elevated)] border border-[var(--border-light)] rounded-lg px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)] transition-colors cursor-pointer"
                    >
                      <option value="central">แฟ้มส่วนกลาง (เข้าถึงได้ทุกฝ่าย)</option>
                      <option value="private">แฟ้มส่วนตัวเฉพาะฝ่าย</option>
                    </select>
                  </div>

                  {folderType === 'private' && (
                    <div className="space-y-1.5 animate-[fadeIn_0.15s_ease-out]">
                      <label className="text-xs font-medium text-[var(--text-secondary)] block">เลือกฝ่าย / กลุ่มงาน</label>
                      <select
                        value={selectedDept}
                        onChange={(e) => setSelectedDept(e.target.value)}
                        className="w-full bg-[var(--bg-elevated)] border border-[var(--border-light)] rounded-lg px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)] transition-colors cursor-pointer"
                        required
                      >
                        <option value="">-- เลือกฝ่าย --</option>
                        {departments.map((d: any) => (
                          <option key={d.id} value={d.name}>{d.name}</option>
                        ))}
                      </select>
                    </div>
                  )}
                </>
              ) : null}

              {errorMsg && (
                <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-400 text-xs font-medium flex items-center justify-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={isCreating}
                className="w-full h-9 bg-[var(--primary-color)] hover:bg-[var(--primary-hover)] text-[var(--primary-foreground)] rounded-lg text-xs sm:text-sm font-medium transition-colors cursor-pointer disabled:opacity-50"
              >
                {isCreating ? 'กำลังบันทึก...' : 'สร้างแฟ้มดิจิทัล'}
              </button>
            </form>

            <div className="bg-[var(--bg-elevated)] border border-[var(--border-light)] p-3.5 rounded-lg flex gap-2.5 text-[var(--text-secondary)] text-xs leading-relaxed">
              <Info className="w-4 h-4 text-[var(--text-muted)] shrink-0 mt-0.5" />
              <span>
                แฟ้มเอกสารดิจิทัลช่วยให้จัดระเบียบเอกสารจำนวนมากของสำนักงาน สามารถคัดกรอง หรือแยกแยะหมวดหมู่ได้ชัดเจน รวดเร็วยิ่งขึ้น
              </span>
            </div>
          </div>

          {/* Folder Grid Cards */}
          <div className="lg:col-span-2 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm sm:text-base font-semibold text-[var(--text-primary)]">
                รายการแฟ้มเอกสารทั้งหมด{' '}
                <span className="font-mono tabular-nums text-[var(--text-secondary)]">({folders.length})</span>
              </h3>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {folders.map(folder => {
                const docCount = getFolderDocs(folder.id).length;
                return (
                  <div
                    key={folder.id}
                    onClick={() => setActiveFolder(folder)}
                    className="bg-[var(--bg-card)] border border-[var(--border-light)] hover:border-[var(--border-strong)] p-5 rounded-[10px] flex flex-col justify-between transition-colors cursor-pointer group"
                  >
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="w-9 h-9 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-light)] text-amber-500 flex items-center justify-center">
                          <FolderIcon className="w-4 h-4" />
                        </div>
                        {(hasPermission ? (hasPermission('manage_users') || hasPermission('system_settings')) : (user?.role === 'admin' || user?.role === 'moderator')) && (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={(e) => handleOpenEdit(folder, e)}
                              className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] rounded-md transition-colors cursor-pointer"
                              title="แก้ไขแฟ้ม"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => handleOpenDelete(folder, e)}
                              className="p-1.5 text-[var(--text-muted)] hover:text-rose-500 hover:bg-rose-500/10 rounded-md transition-colors cursor-pointer"
                              title="ลบแฟ้ม"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>

                      <div>
                        <div className="text-[11px] font-medium text-[var(--text-muted)] mb-1">
                          {folder.departmentName || 'ส่วนกลาง'}
                        </div>
                        <h4 className="text-sm sm:text-base font-semibold text-[var(--text-primary)] line-clamp-1 leading-snug">
                          {folder.name}
                        </h4>
                        <p className="text-xs text-[var(--text-secondary)] mt-1 line-clamp-2 h-9 leading-relaxed">
                          {folder.description || 'ไม่มีคำอธิบายเพิ่มเติมเกี่ยวกับแฟ้มเก็บเรื่องนี้'}
                        </p>
                      </div>
                    </div>

                    <div className="border-t border-[var(--border-light)] pt-3 mt-4 flex items-center justify-between text-xs">
                      <span className="text-[var(--text-muted)]">
                        เอกสารภายใน:{' '}
                        <strong className="text-[var(--text-primary)] font-mono tabular-nums font-semibold">
                          {docCount}
                        </strong>{' '}
                        ฉบับ
                      </span>
                      <span className="text-[var(--text-secondary)] group-hover:text-[var(--text-primary)] flex items-center gap-0.5 font-medium transition-colors">
                        <span>เปิดแฟ้ม</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </span>
                    </div>
                  </div>
                );
              })}

              {folders.length === 0 && (
                <div className="col-span-full bg-[var(--bg-card)] border border-dashed border-[var(--border-medium)] rounded-[10px] p-12 text-center text-[var(--text-muted)]">
                  <FolderIcon className="w-10 h-10 mx-auto mb-3 text-[var(--text-muted)]/50" />
                  <p className="text-sm font-medium text-[var(--text-primary)]">ยังไม่มีแฟ้มเอกสารราชการดิจิทัล</p>
                  <p className="text-xs text-[var(--text-muted)] mt-1">
                    เริ่มต้นได้โดยการป้อนชื่อและข้อมูลด้านซ้ายมือเพื่อทำการเพิ่มระบบจัดการแฟ้มใหม่
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Edit Folder Modal */}
      {editingFolder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-fade-in">
          <div className="bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] w-full max-w-md overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border-light)] bg-[var(--bg-elevated)]">
              <h3 className="font-sans font-semibold text-base text-[var(--text-primary)] flex items-center gap-2">
                <Pencil className="w-4 h-4 text-[var(--text-secondary)]" />
                <span>แก้ไขแฟ้มเอกสารดิจิทัล</span>
              </h3>
              <button
                type="button"
                onClick={() => setEditingFolder(null)}
                className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded-lg transition-colors cursor-pointer"
                aria-label="ปิด"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleUpdateFolder} className="p-5 space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[var(--text-secondary)] block">ชื่อแฟ้มเอกสาร</label>
                <input
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full bg-[var(--bg-elevated)] border border-[var(--border-light)] rounded-lg px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)] transition-colors"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[var(--text-secondary)] block">คำอธิบายเพิ่มเติม / หมายเหตุ</label>
                <textarea
                  rows={3}
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  className="w-full bg-[var(--bg-elevated)] border border-[var(--border-light)] rounded-lg px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)] transition-colors resize-none"
                />
              </div>

              {editErrorMsg && (
                <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-400 text-xs font-medium flex items-center justify-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>{editErrorMsg}</span>
                </div>
              )}

              <div className="flex justify-end gap-2.5 pt-4 border-t border-[var(--border-light)]">
                <button
                  type="button"
                  onClick={() => setEditingFolder(null)}
                  className="h-9 px-4 rounded-lg text-xs sm:text-sm font-medium border border-[var(--border-light)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={isUpdating}
                  className="h-9 px-4 rounded-lg text-xs sm:text-sm bg-[var(--primary-color)] hover:bg-[var(--primary-hover)] text-[var(--primary-foreground)] font-medium transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {isUpdating ? 'กำลังบันทึก...' : 'บันทึกการแก้ไข'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Folder Confirmation Modal */}
      {deletingFolder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-fade-in">
          <div className="bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] w-full max-w-md overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border-light)] bg-[var(--bg-elevated)]">
              <h3 className="font-sans font-semibold text-base text-rose-600 dark:text-rose-400 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>ยืนยันการลบแฟ้มเอกสาร</span>
              </h3>
              <button
                type="button"
                onClick={() => setDeletingFolder(null)}
                className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded-lg transition-colors cursor-pointer"
                aria-label="ปิด"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-sm text-[var(--text-primary)] leading-relaxed">
                คุณต้องการลบแฟ้มเอกสารดิจิทัล{' '}
                <strong className="font-semibold">"{deletingFolder.name}"</strong> ใช่หรือไม่?
              </p>

              {getFolderDocs(deletingFolder.id).length > 0 && (
                <div className="p-3.5 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-700 dark:text-amber-300 text-xs leading-relaxed space-y-1">
                  <div className="font-semibold flex items-center gap-1.5">
                    <Info className="w-4 h-4 shrink-0" />
                    <span className="font-mono tabular-nums">
                      มีเอกสารจัดเก็บอยู่จำนวน {getFolderDocs(deletingFolder.id).length} ฉบับ
                    </span>
                  </div>
                  <p className="opacity-90">
                    การลบแฟ้มนี้ จะปลดเอกสารทั้งหมดออกจากแฟ้ม โดยเอกสารจะยังคงอยู่ในระบบราชการดิจิทัล (ย้ายเข้าสู่สารบรรณทั่วไป)
                  </p>
                </div>
              )}

              {deleteErrorMsg && (
                <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-400 text-xs font-medium flex items-center justify-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>{deleteErrorMsg}</span>
                </div>
              )}

              <div className="flex justify-end gap-2.5 pt-4 border-t border-[var(--border-light)]">
                <button
                  type="button"
                  onClick={() => setDeletingFolder(null)}
                  className="h-9 px-4 rounded-lg text-xs sm:text-sm font-medium border border-[var(--border-light)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDeleteFolder}
                  disabled={isDeletingFolder}
                  className="h-9 px-4 rounded-lg text-xs sm:text-sm bg-rose-600 hover:bg-rose-500 text-white font-medium transition-colors disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{isDeletingFolder ? 'กำลังลบ...' : 'ยืนยันการลบแฟ้ม'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
