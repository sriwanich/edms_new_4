import React, { useState, useEffect } from 'react';
import { DocumentItem, DocCategory, Folder, formatThaiDateShort, formatThaiDateMedium, formatThaiDateTime } from '../../types';
import { Search, Plus, Calendar, FileText, Eye, Edit2, Trash2, Tag, Layers, CheckCircle2, Circle, Paperclip, X, Pin, Award, Printer, FolderOpen } from 'lucide-react';

interface Props {
  documents: DocumentItem[];
  user?: any;
  onViewDoc: (doc: DocumentItem) => void;
  onCreateDoc: () => void;
  onEditDoc: (doc: DocumentItem) => void;
  onDeleteDoc: (id: string) => void;
  favorites?: string[];
  onToggleFavorite?: (doc: DocumentItem) => void;
}

export default function AdminDocsView({ documents, user, onViewDoc, onCreateDoc, onEditDoc, onDeleteDoc, favorites = [], onToggleFavorite }: Props) {
  const [categoryFilter, setCategoryFilter] = useState<string>('order');
  const [scopeFilter, setScopeFilter] = useState<'all' | 'central' | 'department'>('all');
  const [selectedDeptFilter, setSelectedDeptFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedYear, setSelectedYear] = useState('all');
  const [folders, setFolders] = useState<Folder[]>([]);

  // Independent pagination states for each category
  const [ordersPage, setOrdersPage] = useState(0);
  const [announcementsPage, setAnnouncementsPage] = useState(0);
  const [certificatesPage, setCertificatesPage] = useState(0);
  const pageSize = 20;

  // Reset pagination to first page when filtering or searching changes
  useEffect(() => {
    setOrdersPage(0);
    setAnnouncementsPage(0);
    setCertificatesPage(0);
  }, [categoryFilter, scopeFilter, selectedDeptFilter, searchQuery, selectedYear]);

  // Privileged check: only admin and moderator can see Central Saraban administrative documents
  const isCentralPrivileged = user?.role === 'admin' || user?.role === 'moderator';

  // Fetch folders list for filtering and labeling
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
        console.warn('Folders fetch fallback to local cache:', err);
      }
      try {
        const cached = localStorage.getItem('edms_folders_cache');
        if (cached && isMounted) {
          setFolders(JSON.parse(cached));
        }
      } catch (_) {}
    };
    fetchFolders();
    return () => {
      isMounted = false;
    };
  }, []);

  const adminDocs = documents.filter(d => d.type === 'admin');

  // Available departments from admin docs
  const availableDepartments = Array.from(new Set(adminDocs.map(d => d.department).filter(Boolean))) as string[];

  // Filter documents
  const filteredDocs = adminDocs.filter(doc => {
    const isCentralDoc = !(doc.isCentral === 0 || Number(doc.isCentral) === 0);

      if (isCentralPrivileged) {
        if (!isCentralDoc) return false;
      } else {
        const userDept = user?.department;
        const isForwardedToMe = userDept && doc.forwardedTo && doc.forwardedTo.includes(userDept);
        const hasMyDeptReceive = userDept && doc.departmentReceives && doc.departmentReceives.some(r => r.department === userDept);
        if (!isForwardedToMe && !hasMyDeptReceive) {
          return false;
        }
      }

    const matchesScope = 
      !isCentralPrivileged ? true :
      scopeFilter === 'all' ? true :
      scopeFilter === 'central' ? isCentralDoc :
      !isCentralDoc;

    const matchesCategory = categoryFilter === 'all' || doc.category === categoryFilter;
    const matchesSearch = searchQuery.trim() === '' || 
      doc.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      doc.docNumber.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (doc.content && doc.content.toLowerCase().includes(searchQuery.toLowerCase()));
    const matchesYear = selectedYear === 'all' || doc.year === selectedYear;
    const matchesDept = selectedDeptFilter === 'all' || doc.department === selectedDeptFilter;

    return matchesScope && matchesCategory && matchesSearch && matchesYear && matchesDept;
  });

  // Unique years list for filter
  const years = Array.from(new Set(adminDocs.map(d => d.year))).sort((a, b) => b.localeCompare(a));

  const getCategoryLabel = (cat?: string) => {
    switch (cat) {
      case 'order': return 'คำสั่ง';
      case 'announcement': return 'ประกาศ';
      case 'certificate': return 'หนังสือรับรอง';
      default: return 'ทั่วไป';
    }
  };

  const getCategoryBadge = (cat?: string) => {
    switch (cat) {
      case 'order':
        return <span className="text-xs font-medium text-[var(--text-primary)]">คำสั่ง</span>;
      case 'announcement':
        return <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">ประกาศ</span>;
      case 'certificate':
        return <span className="text-xs font-medium text-[var(--text-secondary)]">หนังสือรับรอง</span>;
      default:
        return <span className="text-xs font-medium text-[var(--text-muted)]">ทั่วไป</span>;
    }
  };

  const getFolderName = (docOrFolderId?: any) => {
    if (typeof docOrFolderId === 'object' && docOrFolderId !== null) {
      if (docOrFolderId.folderName) return docOrFolderId.folderName;
      if (!docOrFolderId.folderId) return 'สารบรรณทั่วไป';
      const folder = folders.find(f => Number(f.id) === Number(docOrFolderId.folderId));
      return folder ? folder.name : 'สารบรรณทั่วไป';
    }
    if (!docOrFolderId) return 'สารบรรณทั่วไป';
    const folder = folders.find(f => Number(f.id) === Number(docOrFolderId));
    return folder ? folder.name : 'สารบรรณทั่วไป';
  };

  const handlePrintAdminRegistry = () => {
    const escH = (str: string | undefined | null) => {
      if (!str) return '';
      return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    };

    const currentOrg = user?.department ? `สำนักงานป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง (${user.department})` : 'สำนักงานป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง';

    const html = `
      <!DOCTYPE html>
      <html>
        <head>
          <title>ทะเบียนคำสั่ง / ประกาศ / เอกสารธุรการ</title>
          <link href="https://fonts.googleapis.com/css2?family=Sarabun:wght@400;500;600;700&display=swap" rel="stylesheet">
          <style>
            @page { size: A4 landscape; margin: 10mm; }
            body { font-family: 'Sarabun', sans-serif; font-size: 13pt; color: #000; margin: 0; padding: 10px; }
            h1 { text-align: center; font-size: 18pt; margin: 0 0 4px; }
            p.sub { text-align: center; font-size: 14pt; color: #333; margin: 0 0 16px; }
            table { width: 100%; border-collapse: collapse; margin-top: 10px; table-layout: fixed; }
            th, td { border: 1px solid #444; padding: 6px 8px; vertical-align: middle; word-wrap: break-word; }
            th { background-color: #f1f5f9; font-weight: bold; text-align: center; font-size: 13pt; }
            td { font-size: 12pt; }
          </style>
        </head>
        <body>
          <h1>ทะเบียนคำสั่ง / ประกาศ / เอกสารธุรการ</h1>
          <p class="sub">${escH(currentOrg)}</p>
          <table>
            <thead>
              <tr>
                <th style="width: 8%">ลำดับ</th>
                <th style="width: 14%">เลขที่คำสั่ง/เอกสาร</th>
                <th style="width: 12%">ลงวันที่</th>
                <th style="width: 10%">หมวดหมู่</th>
                <th style="width: 38%">เรื่อง</th>
                <th style="width: 18%">หน่วยงาน/ฝ่ายที่รับผิดชอบ</th>
              </tr>
            </thead>
            <tbody>
              ${filteredDocs.length === 0 ? '<tr><td colspan="6" style="text-align:center;">— ไม่พบข้อมูล —</td></tr>' : filteredDocs.map((doc, idx) => `
                <tr>
                  <td style="text-align:center;">${idx + 1}</td>
                  <td style="text-align:center;font-weight:bold;">${escH(doc.docNumber || '-')}</td>
                  <td style="text-align:center;">${escH(doc.date || '-')}</td>
                  <td style="text-align:center;">${doc.category === 'order' ? 'คำสั่ง' : doc.category === 'announcement' ? 'ประกาศ' : doc.category === 'certificate' ? 'หนังสือรับรอง' : 'ทั่วไป'}</td>
                  <td>${escH(doc.title)}</td>
                  <td>${escH(doc.department || 'ปภ.ระยอง')}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </body>
      </html>
    `;

    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.setAttribute('aria-hidden', 'true');
    document.body.appendChild(iframe);

    const doc = iframe.contentWindow?.document;
    if (!doc || !iframe.contentWindow) {
      iframe.remove();
      return;
    }

    doc.open();
    doc.write(html);
    doc.close();

    const cleanup = () => {
      setTimeout(() => {
        iframe.remove();
      }, 1000);
    };

    setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } finally {
        cleanup();
      }
    }, 300);
  };

  const orderDocs = filteredDocs.filter(d => d.category === 'order');
  const announcementDocs = filteredDocs.filter(d => d.category === 'announcement');
  const certificateDocs = filteredDocs.filter(d => d.category === 'certificate' || (!d.category && d.type === 'admin'));

  const paginatedOrders = orderDocs.slice(ordersPage * pageSize, (ordersPage + 1) * pageSize);
  const ordersTotalPages = Math.ceil(orderDocs.length / pageSize);

  const paginatedAnnouncements = announcementDocs.slice(announcementsPage * pageSize, (announcementsPage + 1) * pageSize);
  const announcementsTotalPages = Math.ceil(announcementDocs.length / pageSize);

  const paginatedCertificates = certificateDocs.slice(certificatesPage * pageSize, (certificatesPage + 1) * pageSize);
  const certificatesTotalPages = Math.ceil(certificateDocs.length / pageSize);

  const renderCategoryTable = (
    title: string,
    colorClass: string,
    indicatorColor: string,
    items: DocumentItem[],
    paginatedItems: DocumentItem[],
    currentPage: number,
    totalPages: number,
    setPage: (page: number) => void
  ) => {
    return (
      <div className="bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] overflow-hidden flex flex-col">
        {/* Category Header */}
        <div className="px-5 py-3.5 bg-[var(--bg-secondary)] border-b border-[var(--border-light)] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className={`w-2 h-2 rounded-full ${indicatorColor}`}></span>
            <h3 className={`text-sm font-semibold ${colorClass}`}>{title}</h3>
            <span className="px-2 py-0.5 text-xs font-medium rounded-md bg-[var(--bg-elevated)] border border-[var(--border-light)] text-[var(--text-secondary)] font-mono tabular-nums">
              {items.length} รายการ
            </span>
          </div>
        </div>

        {/* Mobile View */}
        <div className="block md:hidden divide-y divide-[var(--border-light)]">
          {paginatedItems.length > 0 ? (
            paginatedItems.map((row) => (
              <div key={row.id} className="p-4 space-y-3 hover:bg-[var(--bg-elevated)]/50 transition-colors">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    {onToggleFavorite && (
                      <button
                        type="button"
                        onClick={() => onToggleFavorite(row)}
                        className={`p-1 rounded-md transition-colors cursor-pointer ${
                          favorites.includes(row.id)
                            ? 'text-amber-500 bg-amber-500/10'
                            : 'text-[var(--text-muted)] hover:text-amber-500 hover:bg-amber-500/10'
                        }`}
                        title={favorites.includes(row.id) ? 'ยกเลิกปักหมุด' : 'ปักหมุด'}
                      >
                        <Pin className={`w-3.5 h-3.5 transform rotate-45 ${favorites.includes(row.id) ? 'fill-current' : ''}`} />
                      </button>
                    )}
                    <span className="text-xs font-mono tabular-nums font-medium text-[var(--text-primary)] bg-[var(--bg-elevated)] px-2.5 py-0.5 rounded-md border border-[var(--border-light)]">
                      {row.docNumber}
                    </span>
                  </div>
                  <span className="text-xs text-[var(--text-secondary)] font-mono tabular-nums bg-[var(--bg-elevated)] px-2 py-0.5 rounded-md border border-[var(--border-light)]">
                    พ.ศ. {row.year}
                  </span>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {!(row.isCentral === 0 || Number(row.isCentral) === 0) ? (
                      <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20 inline-flex items-center gap-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-blue-500"></span>
                        สารบรรณกลาง
                      </span>
                    ) : (
                      <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 inline-flex items-center gap-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                        ฝ่าย/กลุ่มงาน
                      </span>
                    )}
                    {getCategoryBadge(row.category)}
                    <span className="text-[11px] px-2 py-0.5 rounded-md border border-amber-500/20 bg-amber-500/10 text-amber-600 dark:text-amber-400 font-medium inline-flex items-center gap-1">
                      <FolderOpen className="w-3 h-3 shrink-0" />
                      <span>{getFolderName(row)}</span>
                    </span>
                  </div>
                  <h4 className="text-sm font-medium text-[var(--text-primary)] leading-relaxed">
                    {row.title}
                  </h4>
                </div>

                <div className="flex items-center justify-between text-xs text-[var(--text-secondary)] pt-2 border-t border-[var(--border-light)]">
                  <span className="tabular-nums">ลงวันที่: {formatThaiDateMedium(row.date)}</span>
                  <div className="flex items-center gap-1">
                    <button 
                      type="button"
                      onClick={() => onViewDoc(row)}
                      className="p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] rounded-md transition-colors cursor-pointer"
                      title="รายละเอียด"
                    >
                      <Eye className="w-4 h-4" />
                    </button>
                    <button 
                      type="button"
                      onClick={() => onEditDoc(row)}
                      className="p-1.5 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 rounded-md transition-colors cursor-pointer"
                      title="แก้ไข"
                    >
                      <Edit2 className="w-4 h-4" />
                    </button>
                    <button 
                      type="button"
                      onClick={() => onDeleteDoc(row.id)}
                      className="p-1.5 text-red-600 dark:text-red-400 hover:bg-red-500/10 rounded-md transition-colors cursor-pointer"
                      title="ลบ"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            ))
          ) : (
            <div className="p-12 text-center text-[var(--text-muted)] text-sm">ไม่พบข้อมูลในหมวดหมู่นี้</div>
          )}
        </div>

        {/* Desktop View */}
        <div className="hidden md:block overflow-x-auto custom-scrollbar">
          <table className="w-full border-collapse min-w-[1000px]">
            <thead>
              <tr className="bg-[var(--bg-secondary)] border-b border-[var(--border-light)] text-xs text-[var(--text-secondary)] font-medium">
                <th className="py-3 px-4 text-center w-44">เลขที่เอกสาร / คำสั่ง</th>
                <th className="py-3 px-4 text-center w-28">ประเภท</th>
                <th className="py-3 px-4 text-center w-36">ลงวันที่ (ไทย)</th>
                <th className="py-3 px-4 text-left min-w-[280px]">เรื่อง / สาระสำคัญ</th>
                <th className="py-3 px-4 text-center w-44">แฟ้มจัดเก็บดิจิทัล</th>
                <th className="py-3 px-4 text-center w-36">ฝ่ายปฏิบัติ</th>
                <th className="py-3 px-4 text-center w-28 sticky right-0 bg-[var(--bg-secondary)] z-10 border-l border-[var(--border-light)]">การจัดการ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-light)] text-[13px]">
              {paginatedItems.length > 0 ? (
                paginatedItems.map((row) => (
                  <tr key={row.id} className="hover:bg-[var(--bg-elevated)]/60 transition-colors group">
                    <td className="py-3.5 px-4 font-mono tabular-nums font-medium text-[var(--text-primary)] text-center align-middle whitespace-nowrap">
                      <span>{row.docNumber}</span>
                    </td>
                    <td className="py-3.5 px-4 text-center align-middle">
                      {getCategoryBadge(row.category)}
                    </td>
                    <td className="py-3.5 px-4 text-center align-middle whitespace-nowrap tabular-nums">
                      <span className="font-medium text-[var(--text-primary)]">
                        {row.date ? formatThaiDateMedium(row.date) : '-'}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 leading-relaxed text-left align-middle">
                      <div className="flex items-center gap-2">
                        {onToggleFavorite && (
                          <button
                            type="button"
                            onClick={() => onToggleFavorite(row)}
                            className={`p-1 rounded-md transition-colors shrink-0 cursor-pointer ${
                              favorites.includes(row.id)
                                ? 'text-amber-500 hover:bg-amber-500/10'
                                : 'text-[var(--text-muted)] hover:text-amber-500 hover:bg-amber-500/10'
                            }`}
                            title={favorites.includes(row.id) ? 'ยกเลิกปักหมุดเอกสารสำคัญ' : 'ปักหมุดเอกสารสำคัญ'}
                          >
                            <Pin className={`w-3.5 h-3.5 transform rotate-45 ${favorites.includes(row.id) ? 'fill-current text-amber-500' : ''}`} />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onViewDoc(row)}
                          className="font-medium text-[var(--text-primary)] hover:underline cursor-pointer flex items-center gap-1.5 text-left"
                        >
                          <span>{row.title}</span>
                          {row.attachments && row.attachments.length > 0 && (
                            <span className="inline-flex items-center gap-1 text-[11px] bg-sky-500/10 text-sky-600 dark:text-sky-400 px-2 py-0.5 rounded-md border border-sky-500/20 font-medium tabular-nums shrink-0" title={`${row.attachments.length} ไฟล์แนบ`}>
                              <Paperclip className="w-3 h-3 shrink-0" />
                              <span>{row.attachments.length}</span>
                            </span>
                          )}
                        </button>
                      </div>
                      {row.content && (
                        <p className="text-xs text-[var(--text-muted)] mt-1 line-clamp-2">{row.content}</p>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-center align-middle">
                      <span className="text-xs px-2.5 py-1 rounded-md border border-amber-500/20 bg-amber-500/10 text-amber-600 dark:text-amber-400 font-medium inline-flex items-center gap-1.5 max-w-[180px] truncate">
                        <FolderOpen className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{getFolderName(row)}</span>
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-center align-middle">
                      {row.department ? (
                        <span className="text-xs font-medium bg-[var(--bg-elevated)] text-[var(--text-secondary)] border border-[var(--border-light)] px-2.5 py-0.5 rounded-md inline-block">
                          {row.department}
                        </span>
                      ) : (
                        <span className="text-[var(--text-muted)]">—</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-center whitespace-nowrap sticky right-0 bg-[var(--bg-card)] group-hover:bg-[var(--bg-elevated)] z-10 border-l border-[var(--border-light)] transition-colors align-middle">
                      <div className="flex items-center justify-center gap-1">
                        <button 
                          type="button"
                          onClick={() => onViewDoc(row)}
                          className="p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] rounded-md transition-colors cursor-pointer"
                          title="ดูรายละเอียด"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                        {((!row.isCentral || Number(row.isCentral) === 0 ? (isCentralPrivileged || row.department === user?.department) : isCentralPrivileged)) && (
                          <button 
                            type="button"
                            onClick={() => onEditDoc(row)}
                            className="p-1.5 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 rounded-md transition-colors cursor-pointer"
                            title="แก้ไข"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                        )}
                        {((!row.isCentral || Number(row.isCentral) === 0 ? (isCentralPrivileged || row.department === user?.department) : isCentralPrivileged)) && (
                          <button 
                            type="button"
                            onClick={() => onDeleteDoc(row.id)}
                            className="p-1.5 text-red-600 dark:text-red-400 hover:bg-red-500/10 rounded-md transition-colors cursor-pointer"
                            title="ลบ"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={7} className="p-12 text-center text-[var(--text-muted)] text-sm">
                    ไม่พบข้อมูลเอกสารในหมวดหมู่นี้
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        {totalPages > 1 && (
          <div className="px-5 py-3.5 bg-[var(--bg-secondary)] border-t border-[var(--border-light)] flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[var(--text-secondary)]">
            <div className="tabular-nums">
              แสดงรายการที่ <strong className="text-[var(--text-primary)]">{currentPage * pageSize + 1}</strong> ถึง <strong className="text-[var(--text-primary)]">{Math.min((currentPage + 1) * pageSize, items.length)}</strong> จากทั้งหมด <strong className="text-[var(--text-primary)]">{items.length}</strong> รายการ
            </div>
            <div className="flex items-center gap-1 flex-wrap tabular-nums font-mono">
              <button
                type="button"
                disabled={currentPage === 0}
                onClick={() => setPage(currentPage - 1)}
                className="px-3 py-1.5 font-sans font-medium rounded-lg border border-[var(--border-light)] bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] disabled:opacity-40 transition-colors cursor-pointer"
              >
                ย้อนกลับ
              </button>
              {Array.from({ length: totalPages }).map((_, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setPage(i)}
                  className={`w-7 h-7 rounded-lg text-center flex items-center justify-center border font-medium transition-colors cursor-pointer ${
                    currentPage === i
                      ? "bg-[var(--primary-color)] border-[var(--primary-color)] text-[var(--primary-foreground)]"
                      : "border-[var(--border-light)] bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {i + 1}
                </button>
              ))}
              <button
                type="button"
                disabled={currentPage >= totalPages - 1}
                onClick={() => setPage(currentPage + 1)}
                className="px-3 py-1.5 font-sans font-medium rounded-lg border border-[var(--border-light)] bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] disabled:opacity-40 transition-colors cursor-pointer"
              >
                ถัดไป
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6 pb-10 animate-fade-in font-sans">
      {/* Header section */}
      <div className="bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] p-5 lg:p-6">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-5">
          <div>
            <div className="flex items-center gap-3 mb-1.5 flex-wrap">
              <h2 className="text-xl lg:text-2xl font-semibold text-[var(--text-primary)] tracking-tight">
                ระบบงานธุรการ (คำสั่ง / ประกาศ)
              </h2>
              <span className="px-2 py-0.5 text-xs font-medium rounded-md bg-[var(--bg-elevated)] text-[var(--text-secondary)] border border-[var(--border-light)] font-mono tabular-nums">
                {filteredDocs.length} รายการ
              </span>
            </div>
            <p className="text-[var(--text-secondary)] text-xs sm:text-sm leading-relaxed">
              ทะเบียนและคลังจัดเก็บคำสั่ง ประกาศ และหนังสือรับรองราชการดิจิทัลอย่างเป็นระบบ
            </p>
          </div>

          {/* Action Grid Buttons */}
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handlePrintAdminRegistry}
              className="h-9 inline-flex items-center justify-center gap-2 px-3.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-light)] text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors text-xs font-medium cursor-pointer whitespace-nowrap"
              title="พิมพ์ทะเบียนคำสั่ง/ประกาศ"
            >
              <Printer className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
              <span>พิมพ์ทะเบียนธุรการ</span>
            </button>

            <button
              type="button"
              onClick={onCreateDoc}
              className="h-9 inline-flex items-center justify-center gap-2 bg-[var(--primary-color)] hover:bg-[var(--primary-hover)] text-[var(--primary-foreground)] px-4 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>ลงทะเบียนเอกสารธุรการ</span>
            </button>
          </div>
        </div>
      </div>

      {/* Scope Filter Tabs (สารบรรณกลาง VS ฝ่าย/กลุ่มงาน) */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-1.5 bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px]">
        {isCentralPrivileged ? (
          <div className="flex items-center gap-1 flex-wrap">
            <button
              type="button"
              onClick={() => setScopeFilter('all')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                scopeFilter === 'all'
                  ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
              }`}
            >
              <span>เอกสารธุรการทั้งหมด</span>{' '}
              <span className="font-mono tabular-nums opacity-80">({adminDocs.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setScopeFilter('central')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                scopeFilter === 'central'
                  ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
              }`}
            >
              <span>สารบรรณกลาง</span>{' '}
              <span className="font-mono tabular-nums opacity-80">
                ({adminDocs.filter(d => !(d.isCentral === 0 || Number(d.isCentral) === 0)).length})
              </span>
            </button>
            <button
              type="button"
              onClick={() => setScopeFilter('department')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                scopeFilter === 'department'
                  ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
              }`}
            >
              <span>ฝ่าย / กลุ่มงาน</span>{' '}
              <span className="font-mono tabular-nums opacity-80">
                ({adminDocs.filter(d => (d.isCentral === 0 || Number(d.isCentral) === 0)).length})
              </span>
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2 px-2 py-1">
            <span className="text-xs font-medium text-[var(--text-primary)]">
              เอกสารธุรการ: {user?.department || 'ฝ่ายปฏิบัติ'}
            </span>
            <span className="text-[var(--text-muted)]" aria-hidden="true">·</span>
            <span className="text-xs font-mono tabular-nums text-[var(--text-secondary)]">
              {filteredDocs.length} รายการ
            </span>
          </div>
        )}

        {((isCentralPrivileged && scopeFilter === 'department') || !isCentralPrivileged) && availableDepartments.length > 1 && (
          <div className="flex items-center gap-2 px-1.5">
            <span className="text-xs text-[var(--text-muted)] font-medium whitespace-nowrap">สังกัดฝ่าย:</span>
            <select
              value={selectedDeptFilter}
              onChange={(e) => setSelectedDeptFilter(e.target.value)}
              className="bg-[var(--bg-elevated)] border border-[var(--border-light)] text-[var(--text-primary)] rounded-lg px-2.5 py-1.5 text-xs outline-none focus:border-[var(--border-strong)] cursor-pointer"
            >
              <option value="all">ทุกฝ่ายงาน</option>
              {availableDepartments.map(d => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Stats row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-[var(--bg-card)] border border-[var(--border-light)] hover:border-[var(--border-medium)] p-4 sm:p-5 rounded-[10px] flex items-center justify-between gap-4 transition-colors">
          <div>
            <div className="text-xs text-[var(--text-secondary)] font-medium">เอกสารธุรการทั้งหมด</div>
            <div className="text-2xl lg:text-3xl font-semibold font-mono tabular-nums tracking-tight text-[var(--text-primary)] mt-1.5">
              {adminDocs.length}
            </div>
          </div>
          <div className="w-10 h-10 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-light)] text-[var(--text-secondary)] flex items-center justify-center shrink-0">
            <FileText className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-[var(--bg-card)] border border-[var(--border-light)] hover:border-[var(--border-medium)] p-4 sm:p-5 rounded-[10px] flex items-center justify-between gap-4 transition-colors">
          <div>
            <div className="text-xs text-[var(--text-secondary)] font-medium">คำสั่ง สนง.ปภ. ระยอง</div>
            <div className="text-2xl lg:text-3xl font-semibold font-mono tabular-nums tracking-tight text-[var(--text-primary)] mt-1.5">
              {adminDocs.filter(d => d.category === 'order').length}
            </div>
          </div>
          <Tag className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
        </div>

        <div className="bg-[var(--bg-card)] border border-[var(--border-light)] hover:border-[var(--border-medium)] p-4 sm:p-5 rounded-[10px] flex items-center justify-between gap-4 transition-colors">
          <div>
            <div className="text-xs text-[var(--text-secondary)] font-medium">ประกาศ สนง.ปภ. ระยอง</div>
            <div className="text-2xl lg:text-3xl font-semibold font-mono tabular-nums tracking-tight text-[var(--text-primary)] mt-1.5">
              {adminDocs.filter(d => d.category === 'announcement').length}
            </div>
          </div>
          <CheckCircle2 className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
        </div>

        <div className="bg-[var(--bg-card)] border border-[var(--border-light)] hover:border-[var(--border-medium)] p-4 sm:p-5 rounded-[10px] flex items-center justify-between gap-4 transition-colors">
          <div>
            <div className="text-xs text-[var(--text-secondary)] font-medium">หนังสือรับรอง</div>
            <div className="text-2xl lg:text-3xl font-semibold font-mono tabular-nums tracking-tight text-[var(--text-primary)] mt-1.5">
              {adminDocs.filter(d => d.category === 'certificate').length}
            </div>
          </div>
          <div className="w-10 h-10 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
            <Award className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Filters Section & Menu Grid */}
      <div className="bg-[var(--bg-card)] border border-[var(--border-light)] p-3 sm:p-4 rounded-[10px] flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
        {/* Category Selector */}
        <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-light)]">
          <button
            type="button"
            onClick={() => setCategoryFilter('order')}
            className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              categoryFilter === 'order'
                ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-card)]'
            }`}
            title="คำสั่ง"
          >
            <Tag className="w-3.5 h-3.5 shrink-0" />
            <span>คำสั่ง สนง.ปภ.</span>
            <span className="font-mono tabular-nums opacity-80">({orderDocs.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setCategoryFilter('announcement')}
            className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              categoryFilter === 'announcement'
                ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-card)]'
            }`}
            title="ประกาศ"
          >
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>ประกาศ สนง.ปภ.</span>
            <span className="font-mono tabular-nums opacity-80">({announcementDocs.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setCategoryFilter('certificate')}
            className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              categoryFilter === 'certificate'
                ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-card)]'
            }`}
            title="หนังสือรับรอง"
          >
            <Award className="w-3.5 h-3.5 shrink-0" />
            <span>หนังสือรับรอง/อื่น ๆ</span>
            <span className="font-mono tabular-nums opacity-80">({certificateDocs.length})</span>
          </button>
        </div>

        {/* Input / Select filters */}
        <div className="flex flex-col sm:flex-row gap-2.5 w-full lg:w-auto shrink-0">
          <div className="relative flex-1 sm:w-64">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)]" />
            <input
              type="text"
              placeholder="ค้นหาตามชื่อเรื่อง / เลขที่..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full h-9 bg-[var(--bg-elevated)] border border-[var(--border-light)] rounded-lg pl-9 pr-8 text-xs sm:text-sm text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)] transition-colors placeholder-[var(--text-muted)]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                aria-label="ล้างคำค้นหา"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <select
            value={selectedYear}
            onChange={(e) => setSelectedYear(e.target.value)}
            className="h-9 bg-[var(--bg-elevated)] border border-[var(--border-light)] text-[var(--text-primary)] rounded-lg px-3 text-xs sm:text-sm outline-none focus:border-[var(--border-strong)] cursor-pointer font-mono tabular-nums"
          >
            <option value="all">ทุกปีงบประมาณ</option>
            {years.map(y => (
              <option key={y} value={y}>พ.ศ. {y}</option>
            ))}
          </select>
        </div>
      </div>

      {/* Table & Cards section */}
      <div className="space-y-8 animate-fade-in">
        {categoryFilter === 'order' && (
          renderCategoryTable(
            'คำสั่ง สนง.ปภ. จังหวัดระยอง',
            'text-violet-600 dark:text-violet-400',
            'bg-violet-500',
            orderDocs,
            paginatedOrders,
            ordersPage,
            ordersTotalPages,
            setOrdersPage
          )
        )}

        {categoryFilter === 'announcement' && (
          renderCategoryTable(
            'ประกาศ สนง.ปภ. จังหวัดระยอง',
            'text-emerald-600 dark:text-emerald-400',
            'bg-emerald-500',
            announcementDocs,
            paginatedAnnouncements,
            announcementsPage,
            announcementsTotalPages,
            setAnnouncementsPage
          )
        )}

        {categoryFilter === 'certificate' && (
          renderCategoryTable(
            'หนังสือรับรองและเอกสารธุรการอื่นๆ',
            'text-amber-600 dark:text-amber-400',
            'bg-amber-500',
            certificateDocs,
            paginatedCertificates,
            certificatesPage,
            certificatesTotalPages,
            setCertificatesPage
          )
        )}
      </div>
    </div>
  );
}

