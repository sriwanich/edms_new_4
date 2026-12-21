import React, { useState, useEffect } from 'react';
import { DocumentItem, User, formatThaiDate, formatThaiDateShort, formatThaiDateMedium, formatThaiDateTime } from '../../types';
import { Search, Eye, Edit2, Trash2, FileText, Plus, Printer, Paperclip, X, Pin, Zap, AlertCircle, CheckCircle2 } from 'lucide-react';

interface Props {
  title: string;
  documents: DocumentItem[];
  user?: User | null;
  onViewDoc: (doc: DocumentItem) => void;
  onCreateDoc?: () => void;
  onEditDoc?: (doc: DocumentItem) => void;
  onDeleteDoc?: (id: string) => void;
  favorites?: string[];
  onToggleFavorite?: (doc: DocumentItem) => void;
  onReceiveDeptDoc?: (doc: DocumentItem) => void;
  hasPermission?: (key: string) => boolean;
  defaultPageSize?: number;
}

export const DocumentList = React.memo(function DocumentList({ title, documents, user, onViewDoc, onCreateDoc, onEditDoc, onDeleteDoc, favorites = [], onToggleFavorite, onReceiveDeptDoc, hasPermission, defaultPageSize }: Props) {
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearchTerm, setDebouncedSearchTerm] = useState('');
  const [selectedYear, setSelectedYear] = useState<string>('all');
  const [receiptStatusFilter, setReceiptStatusFilter] = useState<'all' | 'pending' | 'received'>('all');
  const [currentPage, setCurrentPage] = useState(0);

  // Debounce search term
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearchTerm(searchTerm);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  const pageSize = defaultPageSize || 50;
  const [orgName, setOrgName] = useState('สำนักงานป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง');
  const [logoUrl, setLogoUrl] = useState('https://upload.wikimedia.org/wikipedia/commons/4/4b/Seal_of_the_Ministry_of_Interior_of_Thailand.svg');

  const [scopeFilter, setScopeFilter] = useState<'all' | 'central' | 'department'>('all');
  const [selectedDeptFilter, setSelectedDeptFilter] = useState<string>('all');

  // Reset page on filter or documents change
  useEffect(() => {
    setCurrentPage(0);
  }, [debouncedSearchTerm, selectedYear, scopeFilter, selectedDeptFilter, documents]);

  useEffect(() => {
    fetch('/api/settings')
      .then(res => {
        if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
          return res.json();
        }
        return null;
      })
      .then(data => {
        if (data) {
          if (data.orgName) setOrgName(data.orgName);
          if (data.logoUrl) setLogoUrl(data.logoUrl);
        }
      })
      .catch(() => {});
  }, []);

  // Privileged check: only admin and moderator can see Central Saraban documents
  const isCentralPrivileged = String(user?.role || '') === 'admin' || String(user?.role || '') === 'moderator';

  const isDocForUserDepartment = (doc: DocumentItem) => {
    if (!user?.department) return false;
    const userDept = user.department.trim();
    if (doc.department && doc.department.trim() === userDept) return true;
    if (doc.forwardedTo) {
        const forwardedDepts = doc.forwardedTo.split(',').map(d => d.trim());
        return forwardedDepts.includes(userDept);
    }
    return false;
  };

  const isReceivedByDept = (doc: DocumentItem) => {
    if (!user?.department) return false;
    const userDept = user.department.trim();
    return doc.departmentReceives && Array.isArray(doc.departmentReceives) && 
           doc.departmentReceives.some((r: any) => r.department && r.department.trim() === userDept);
  };

  // Filter docs
  const filteredDocs = React.useMemo(() => {
    return documents.filter(doc => {
      const matchesSearch = 
        doc.title.toLowerCase().includes(debouncedSearchTerm.toLowerCase()) || 
        (doc.receiveNumber && doc.receiveNumber.includes(debouncedSearchTerm)) ||
        doc.docNumber.toLowerCase().includes(debouncedSearchTerm.toLowerCase()) ||
        doc.from.toLowerCase().includes(debouncedSearchTerm.toLowerCase()) ||
        doc.to.toLowerCase().includes(debouncedSearchTerm.toLowerCase());
      
      const matchesYear = selectedYear === 'all' || doc.year === selectedYear;

      const isCentralDoc = !(doc.isCentral === 0 || Number(doc.isCentral) === 0);

      if (isCentralPrivileged) {
        if (!isCentralDoc) return false;
      } else {
        // Regular users MUST NOT see Central Saraban documents UNLESS forwarded to or received by their department
        if (isCentralDoc) {
          const userDept = user?.department;
          const isForwardedToMe = userDept && doc.forwardedTo && doc.forwardedTo.includes(userDept);
          const hasMyDeptReceive = userDept && doc.departmentReceives && doc.departmentReceives.some(r => r.department === userDept);
          if (!isForwardedToMe && !hasMyDeptReceive) {
            return false;
          }
        }
      }

      const matchesScope = 
        !isCentralPrivileged ? true :
        scopeFilter === 'all' ? true :
        scopeFilter === 'central' ? isCentralDoc :
        !isCentralDoc;

      const matchesDept = 
        selectedDeptFilter === 'all' ? true :
        (doc.department === selectedDeptFilter || (doc.departmentReceives && doc.departmentReceives.some(r => r.department === selectedDeptFilter)));
      
      const isReceivedByMyDept = isReceivedByDept(doc);
      const isPendingReceiptByMyDept = isDocForUserDepartment(doc) && !isReceivedByMyDept;

      const matchesReceiptStatus = 
        receiptStatusFilter === 'all' ? true :
        receiptStatusFilter === 'pending' ? isPendingReceiptByMyDept :
        isReceivedByMyDept;

      return matchesSearch && matchesYear && matchesScope && matchesDept && matchesReceiptStatus;
    });
  }, [documents, debouncedSearchTerm, selectedYear, scopeFilter, selectedDeptFilter, isCentralPrivileged, user?.department]);

  const sortedFilteredDocs = React.useMemo(() => {
    return [...filteredDocs].sort((a, b) => {
      return Number(b.receiveNumber) - Number(a.receiveNumber);
    });
  }, [filteredDocs]);

  const paginatedDocs = React.useMemo(() => {
    return sortedFilteredDocs.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
  }, [sortedFilteredDocs, currentPage, pageSize]);

  const totalPages = Math.ceil(sortedFilteredDocs.length / pageSize);

  // Extract unique years & departments
  const availableYears = React.useMemo(() => Array.from(new Set(documents.map(d => d.year))).filter(Boolean).sort((a, b) => b.localeCompare(a)), [documents]);
  const availableDepartments = React.useMemo(() => Array.from(new Set(documents.map(d => d.department).filter(Boolean))) as string[], [documents]);

  const canDeleteDoc = React.useCallback((row: DocumentItem) => {
    const isCentralDoc = !(row.isCentral === 0 || Number(row.isCentral) === 0);
    const isPrivileged = String(user?.role || '') === 'admin' || String(user?.role || '') === 'moderator';
    
    if (isCentralDoc && !isPrivileged) return false;

    if (hasPermission) {
      return hasPermission('delete_docs');
    }
    if (!user) return true;
    return isPrivileged;
  }, [hasPermission, user]);

  const canEditDoc = React.useCallback((row: DocumentItem) => {
    const isCentralDoc = !(row.isCentral === 0 || Number(row.isCentral) === 0);
    const isPrivileged = String(user?.role || '') === 'admin' || String(user?.role || '') === 'moderator';

    if (isCentralDoc && !isPrivileged) return false;

    if (hasPermission) {
      const isMine = (row.createdBy && row.createdBy === user?.username) ||
                     (row.assignee && user?.firstName && (row.assignee === user.firstName || row.assignee.includes(user.firstName)));
      return hasPermission('edit_all_docs') || Boolean(isMine);
    }
    if (!user) return true;
    if (isPrivileged) return true;

    const isMine = (row.createdBy && row.createdBy === user.username) ||
                   (row.assignee && (row.assignee === user.firstName || row.assignee.includes(user.firstName)));
    return Boolean(isMine);
  }, [hasPermission, user]);

  const getReceiveNumberDisplay = (row: DocumentItem, isMobile: boolean) => {
    const isDeptDoc = row.isCentral === 0 || Number(row.isCentral) === 0;

    if (isDeptDoc) {
      if (isMobile) {
        return `${row.receiveNumber || '-'}`;
      }
      return (
        <span className="text-emerald-600 dark:text-emerald-400 font-bold font-mono">{row.receiveNumber || '-'}</span>
      );
    }

    if (user && user.role !== 'admin' && user.department && row.departmentReceives) {
      const deptRec = row.departmentReceives.find(r => r.department === user.department);
      if (deptRec) {
        if (isMobile) {
          return `${deptRec.receiveNumber || row.receiveNumber || '-'}`;
        }
        return (
          <span className="text-emerald-600 dark:text-emerald-400 font-bold font-mono">{deptRec.receiveNumber || row.receiveNumber || '-'}</span>
        );
      }
    }

    if (isMobile) {
      return `${row.receiveNumber || '-'}`;
    }
    return (
      <span className="font-bold text-[var(--text-primary)] font-mono">{row.receiveNumber || '-'}</span>
    );
  };

  const getPriorityBadge = (priority: string) => {
    const cleanPriority = (priority || 'ปกติ').trim();
    if (cleanPriority === 'ด่วนที่สุด') {
      return (
        <span className="text-[11px] font-semibold text-red-600 dark:text-red-400 whitespace-nowrap inline-flex items-center gap-1">
          <Zap className="w-3 h-3 shrink-0" />
          {cleanPriority}
        </span>
      );
    }
    if (cleanPriority === 'ด่วนมาก') {
      return (
        <span className="text-[11px] font-medium text-orange-600 dark:text-orange-400 whitespace-nowrap inline-flex items-center gap-1">
          {cleanPriority}
        </span>
      );
    }
    if (cleanPriority === 'ด่วน') {
      return (
        <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400 whitespace-nowrap inline-flex items-center gap-1">
          {cleanPriority}
        </span>
      );
    }
    return (
      <span className="text-[11px] text-[var(--text-muted)] whitespace-nowrap">
        {cleanPriority}
      </span>
    );
  };

  const handlePrint = () => {
    const isInbox = title.includes('รับ') || (sortedFilteredDocs.length > 0 && sortedFilteredDocs[0].type === 'inbox');
    const headerTitle = isInbox ? 'ทะเบียนหนังสือรับ' : 'ทะเบียนหนังสือส่ง';
    const numLabel = isInbox ? 'เลขทะเบียนรับ' : 'เลขทะเบียนส่ง';

    const currentOrg = orgName || 'สำนักงานป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง';

    // Group documents by date
    const groups: Record<string, DocumentItem[]> = {};
    sortedFilteredDocs.forEach(l => {
      const d = l.date || '-';
      if (!groups[d]) groups[d] = [];
      groups[d].push(l);
    });

    const dates = Object.keys(groups).sort((a, b) => b.localeCompare(a));

    const escH = (str: string | undefined | null) => {
      if (!str) return '';
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    };

    let tablesContent = '';
    if (dates.length === 0) {
      tablesContent = '<p style="text-align:center; margin-top:20px;">— ไม่มีรายการ —</p>';
    } else {
      dates.forEach(d => {
        const dateStr = d !== '-' ? `วันที่ ${formatThaiDate(d)}` : 'ไม่ระบุวันที่';
        tablesContent += `
          <div style="font-size:15pt;font-weight:700;margin:8pt 0 3pt;">${dateStr}</div>
          <table style="width:100%;border-collapse:collapse;">
            <colgroup>
              <col style="width:9%" />
              <col style="width:12%" />
              <col style="width:10%" />
              <col style="width:14%" />
              <col style="width:13%" />
              <col style="width:24%" />
              <col style="width:10%" />
              <col style="width:8%" />
            </colgroup>
            <thead>
              <tr>
                <th>${numLabel}</th>
                <th>ที่</th>
                <th>ลงวันที่</th>
                <th>จาก</th>
                <th>ถึง</th>
                <th>เรื่อง</th>
                <th>การปฏิบัติ</th>
                <th>หมายเหตุ</th>
              </tr>
            </thead>
            <tbody>
              ${groups[d].map(l => `
                <tr>
                  <td style="text-align:center;">${escH(isInbox ? (l.receiveNumber || '-') : (l.receiveNumber || l.docNumber || '-'))}</td>
                  <td style="text-align:center;">${escH(l.docNumber || '-')}</td>
                  <td style="text-align:center;">${escH(formatThaiDateShort(l.date))}</td>
                  <td>${escH(l.from || (isInbox ? '-' : currentOrg))}</td>
                  <td>${escH(l.to || '-')}</td>
                  <td>${escH(l.title || '-')}</td>
                  <td style="text-align:center;">${escH(l.assignee || l.department || l.status || '-')}</td>
                  <td style="text-align:center;">${escH(l.note || (l.registerDate ? 'รับเวลา ' + formatThaiDateTime(l.registerDate).split(' ')[1] : '-'))}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        `;
      });
    }

    const html = `
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8" />
          <title>${headerTitle}</title>
          <style>
            @import url('https://fonts.googleapis.com/css2?family=Sarabun:wght@400;500;600;700&display=swap');
            
            @font-face {
              font-family: 'TH SarabunPSK';
              src: local('TH SarabunPSK'), local('TH Sarabun New'), local('Sarabun New');
            }

            @page {
              size: A4 landscape;
              margin: 15mm;
            }

            * {
              font-family: 'TH SarabunPSK', 'TH Sarabun New', 'Sarabun New', 'Sarabun', sans-serif !important;
              box-sizing: border-box;
            }

            html, body {
              font-family: 'TH SarabunPSK', 'TH Sarabun New', 'Sarabun New', 'Sarabun', sans-serif;
              font-size: 16pt;
              line-height: 1.5;
              color: #000;
              background: #fff;
              margin: 0;
              padding: 0;
              -webkit-print-color-adjust: exact;
              print-color-adjust: exact;
            }

            p {
              font-family: 'TH SarabunPSK';
              font-size: 16pt;
              line-height: 1.5;
              margin: 0 0 3pt;
            }

            table {
              border-collapse: collapse;
              width: 100%;
              table-layout: fixed;
              margin: 5pt 0;
            }

            tr { page-break-inside: avoid; }
            thead { display: table-header-group; }

            td, th {
              border: 1pt solid #555;
              padding: 4pt 7pt;
              font-size: 14pt;
              line-height: 1.5;
              vertical-align: middle;
              word-wrap: break-word;
            }

            th {
              background: #d9d9d9;
              font-weight: 700;
              text-align: center;
            }
          </style>
        </head>
        <body>
          <div style="text-align:center;font-size:18pt;font-weight:700;">${headerTitle}</div>
          <div style="text-align:center;font-size:15pt;margin-bottom:6pt;">${escH(currentOrg)}</div>

          ${tablesContent}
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

    setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } finally {
        setTimeout(() => iframe.remove(), 1000);
      }
    }, 300);
  };

  return (
    <div className="space-y-5 pb-10">
      {/* Page Header */}
      <div className="bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] p-5 lg:p-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-5">
          <div>
            <div className="flex items-center gap-2.5 mb-1.5 flex-wrap">
              <h1 className="text-xl lg:text-2xl font-semibold text-[var(--text-primary)] tracking-tight">{title}</h1>
              <span className="px-2.5 py-0.5 text-xs font-medium rounded-md bg-[var(--bg-elevated)] text-[var(--text-secondary)] border border-[var(--border-light)] font-mono tabular-nums">
                {filteredDocs.length.toLocaleString('th-TH')} ฉบับ
              </span>
            </div>
            <p className="text-sm text-[var(--text-secondary)]">
              ทะเบียนหนังสือดิจิทัลประจำ {user?.department || 'สำนักงานป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง'}
            </p>
          </div>
          
          {/* Actions Grid Toolbar */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:flex lg:flex-wrap items-center gap-2.5 w-full md:w-auto">
            {/* Year Filter */}
            <select
              value={selectedYear}
              onChange={(e) => setSelectedYear(e.target.value)}
              className="h-9 bg-[var(--bg-elevated)] border border-[var(--border-light)] text-[var(--text-primary)] rounded-lg px-3 text-xs font-medium outline-none focus:border-[var(--border-strong)] cursor-pointer transition-colors"
            >
              <option value="all">ทุกปีงบประมาณ</option>
              {availableYears.map(y => (
                <option key={y} value={y}>ปี พ.ศ. {y}</option>
              ))}
            </select>

            {/* Search Box */}
            <div className="h-9 flex items-center gap-2 bg-[var(--bg-elevated)] border border-[var(--border-light)] rounded-lg px-3 focus-within:border-[var(--border-strong)] transition-colors w-full lg:w-64">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
              <input 
                type="text" 
                placeholder="ค้นหาเลขรับ, ที่, เรื่อง..." 
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="bg-transparent border-none outline-none text-xs font-medium text-[var(--text-primary)] placeholder-[var(--text-muted)] w-full" 
              />
              {searchTerm && (
                <button type="button" onClick={() => setSearchTerm('')} className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer">
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <button 
              type="button"
              onClick={handlePrint}
              className="h-9 flex items-center justify-center gap-1.5 px-3.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-light)] text-[var(--text-primary)] hover:border-[var(--border-medium)] transition-colors text-xs font-medium shrink-0 cursor-pointer"
              title="พิมพ์ทะเบียนหนังสือรับ/ส่ง"
            >
              <Printer className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0" />
              <span>พิมพ์ทะเบียน</span>
            </button>

            {onCreateDoc && (
              <button 
                type="button"
                onClick={onCreateDoc}
                className="h-9 flex items-center justify-center gap-1.5 bg-[var(--primary-color)] text-[var(--primary-foreground)] hover:opacity-90 px-4 rounded-lg text-xs font-medium transition-opacity shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>ลงทะเบียนหนังสือ</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Registry Level Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-2.5 bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px]">
        {isCentralPrivileged ? (
          <div className="inline-flex items-center gap-1 p-1 bg-[var(--bg-elevated)] border border-[var(--border-light)] rounded-lg flex-wrap">
            <button
              type="button"
              onClick={() => setScopeFilter('all')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer tabular-nums ${
                scopeFilter === 'all'
                  ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              สมุดทะเบียนทั้งหมด ({documents.length})
            </button>
            <button
              type="button"
              onClick={() => setScopeFilter('central')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer tabular-nums whitespace-nowrap ${
                scopeFilter === 'central'
                  ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              สารบรรณกลาง ({documents.filter(d => !(d.isCentral === 0 || Number(d.isCentral) === 0)).length})
            </button>
            <button
              type="button"
              onClick={() => setScopeFilter('department')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer tabular-nums whitespace-nowrap ${
                scopeFilter === 'department'
                  ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              ฝ่าย / กลุ่มงาน ({documents.filter(d => (d.isCentral === 0 || Number(d.isCentral) === 0)).length})
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2 text-xs font-medium text-[var(--text-secondary)] tabular-nums">
            <span>สมุดทะเบียน: {user?.department || 'ฝ่ายปฏิบัติ'}</span>
            <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
            <span className="font-mono text-[var(--text-primary)]">{filteredDocs.length} รายการ</span>
          </div>
        )}

        <div className="inline-flex items-center gap-1 p-1 bg-[var(--bg-elevated)] border border-[var(--border-light)] rounded-lg ml-auto">
          <button
            type="button"
            onClick={() => setReceiptStatusFilter('all')}
            className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              receiptStatusFilter === 'all'
                ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            ทั้งหมด
          </button>
          <button
            type="button"
            onClick={() => setReceiptStatusFilter('pending')}
            className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer tabular-nums ${
              receiptStatusFilter === 'pending'
                ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)]'
                : 'text-amber-600 dark:text-amber-400 hover:bg-[var(--bg-card)]'
            }`}
          >
            <AlertCircle className="w-3 h-3 shrink-0" />
            รอลงรับ ({documents.filter(d => isDocForUserDepartment(d) && !isReceivedByDept(d)).length})
          </button>
          <button
            type="button"
            onClick={() => setReceiptStatusFilter('received')}
            className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
              receiptStatusFilter === 'received'
                ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)]'
                : 'text-emerald-600 dark:text-emerald-400 hover:bg-[var(--bg-card)]'
            }`}
          >
            <CheckCircle2 className="w-3 h-3 shrink-0" />
            ลงรับแล้ว
          </button>
        </div>

        {((isCentralPrivileged && scopeFilter === 'department') || !isCentralPrivileged) && availableDepartments.length > 0 && (
          <div className="flex items-center gap-2 pl-2">
            <span className="text-xs text-[var(--text-secondary)] font-medium">สังกัดฝ่าย:</span>
            <select
              value={selectedDeptFilter}
              onChange={(e) => setSelectedDeptFilter(e.target.value)}
              className="bg-[var(--bg-elevated)] border border-[var(--border-light)] text-[var(--text-primary)] rounded-lg px-2.5 py-1 text-xs outline-none focus:border-[var(--border-strong)] cursor-pointer"
            >
              <option value="all">ทุกฝ่ายงาน</option>
              {availableDepartments.map(d => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Main Table Container */}
      <div className="bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] overflow-hidden flex flex-col">
        {/* Mobile View: Cards */}
        <div className="block lg:hidden divide-y divide-[var(--border-light)]">
          {paginatedDocs.length > 0 ? (
            paginatedDocs.map((row) => (
              <div key={row.id} className="p-4 space-y-3 hover:bg-[var(--bg-elevated)]/50 transition-colors">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2">
                    {onToggleFavorite && (
                      <button
                        type="button"
                        onClick={() => onToggleFavorite(row)}
                        className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                          favorites.includes(row.id)
                            ? 'text-amber-500 bg-amber-500/10'
                            : 'text-[var(--text-muted)] hover:text-amber-500 hover:bg-amber-500/10'
                        }`}
                        title={favorites.includes(row.id) ? 'ยกเลิกปักหมุด' : 'ปักหมุด'}
                      >
                        <Pin className={`w-3.5 h-3.5 transform rotate-45 ${favorites.includes(row.id) ? 'fill-current' : ''}`} />
                      </button>
                    )}
                    <span className="text-xs font-mono tabular-nums font-semibold text-[var(--text-primary)]">
                      {getReceiveNumberDisplay(row, true)}
                    </span>
                  </div>
                  <span className="text-xs font-mono tabular-nums text-[var(--text-muted)]">
                    {formatThaiDateMedium(row.date)}
                  </span>
                </div>

                <div className="space-y-1.5">
                  <h4 className="text-sm font-medium text-[var(--text-primary)] leading-snug flex items-center gap-2 flex-wrap">
                    <span>{row.title}</span>
                    {isDocForUserDepartment(row) && !isReceivedByDept(row) && (
                      <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400 shrink-0">
                        · รอลงรับ
                      </span>
                    )}
                  </h4>
                  <div className="text-xs font-mono tabular-nums text-[var(--text-muted)]">
                    ที่ {row.docNumber}
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-[var(--border-light)]">
                  <div className="flex items-center gap-2">
                    {getPriorityBadge(row.priority)}
                  </div>
                  <div className="flex items-center gap-1">
                    <button 
                      type="button"
                      onClick={() => onViewDoc(row)}
                      className="p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] rounded-lg transition-colors cursor-pointer"
                      title="ดูรายละเอียด"
                    >
                      <Eye className="w-4 h-4" />
                    </button>
                    {onReceiveDeptDoc && !isReceivedByDept(row) && isDocForUserDepartment(row) && (
                      <button 
                        type="button"
                        onClick={() => onReceiveDeptDoc(row)}
                        className="p-1.5 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 rounded-lg transition-colors cursor-pointer"
                        title="ลงรับหนังสือเข้าฝ่าย"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                      </button>
                    )}
                    {onEditDoc && canEditDoc(row) && (
                      <button 
                        type="button"
                        onClick={() => onEditDoc(row)}
                        className="p-1.5 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 rounded-lg transition-colors cursor-pointer"
                        title="แก้ไขเอกสาร"
                      >
                        <Edit2 className="w-4 h-4" />
                      </button>
                    )}
                    {onDeleteDoc && canDeleteDoc(row) && (
                      <button 
                        type="button"
                        onClick={() => onDeleteDoc(row.id)}
                        className="p-1.5 text-red-600 dark:text-red-400 hover:bg-red-500/10 rounded-lg transition-colors cursor-pointer"
                        title="ลบเอกสาร"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))
          ) : (
            <div className="p-12 text-center text-[var(--text-muted)]">
              <FileText className="w-10 h-10 mx-auto mb-3 opacity-30" />
              ไม่พบข้อมูลหนังสือ
            </div>
          )}
        </div>

        {/* Desktop View: Polished Table */}
        <div className="hidden lg:block overflow-x-auto custom-scrollbar">
          <table className="w-full border-collapse min-w-[1200px]">
            <thead>
              <tr className="bg-[var(--bg-secondary)] border-b border-[var(--border-light)] text-xs text-[var(--text-secondary)] font-medium">
                <th className="py-3 px-4 text-center w-[150px]">{title.includes('รับ') ? 'ลำดับ' : 'เลขทะเบียนส่ง'}</th>
                <th className="py-3 px-4 text-center w-[90px]">ปี</th>
                <th className="py-3 px-4 text-center w-[180px]">เลขที่หนังสือ</th>
                <th className="py-3 px-4 text-left min-w-[380px]">เรื่อง / รายละเอียด</th>
                <th className="py-3 px-4 text-center w-[250px]">ต้นทาง → ปลายทาง</th>
                <th className="py-3 px-4 text-center w-[200px]">ผู้รับผิดชอบ</th>
                <th className="py-3 px-4 text-center w-[140px]">การจัดการ</th>
              </tr>
            </thead>
            <tbody className="text-[13px] divide-y divide-[var(--border-light)]">
              {paginatedDocs.length > 0 ? (
                paginatedDocs.map((row) => (
                  <tr 
                    key={row.id} 
                    className="hover:bg-[var(--bg-elevated)]/60 transition-colors group"
                  >
                    <td className="py-3.5 px-4 font-mono tabular-nums font-medium text-[var(--text-primary)] text-center align-middle">
                      <div className="flex items-center justify-center gap-1.5">
                        {onToggleFavorite && (
                          <button
                            type="button"
                            onClick={() => onToggleFavorite(row)}
                            className={`p-1 rounded-md transition-colors shrink-0 cursor-pointer ${
                              favorites.includes(row.id)
                                ? 'text-amber-500 bg-amber-500/10'
                                : 'text-[var(--text-muted)] hover:text-amber-500 hover:bg-amber-500/10'
                            }`}
                            title={favorites.includes(row.id) ? 'ยกเลิกปักหมุด' : 'ปักหมุดเอกสารนี้'}
                          >
                            <Pin className={`w-3.5 h-3.5 transform rotate-45 ${favorites.includes(row.id) ? 'fill-current' : ''}`} />
                          </button>
                        )}
                        <span className="text-xs font-semibold text-[var(--text-primary)] font-mono tabular-nums">
                          {getReceiveNumberDisplay(row, false)}
                        </span>
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-[var(--text-secondary)] text-center align-middle font-mono tabular-nums">
                      {row.year}
                    </td>
                    <td className="py-3.5 px-4 font-mono tabular-nums text-[var(--text-primary)] text-center align-middle font-medium text-xs">
                      {row.docNumber || '—'}
                    </td>
                    <td className="py-3.5 px-4 text-[var(--text-primary)] align-middle text-left">
                      <div className="flex items-center gap-2 flex-wrap">
                        <button
                          type="button"
                          onClick={() => onViewDoc(row)}
                          className="font-medium text-[13.5px] text-[var(--text-primary)] leading-relaxed hover:underline text-left cursor-pointer"
                        >
                          {row.title}
                        </button>
                        {isDocForUserDepartment(row) && !isReceivedByDept(row) && (
                          <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400 shrink-0">
                            · รอลงรับ
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex items-center gap-2 flex-wrap justify-start text-[11px]">
                        {getPriorityBadge(row.priority)}
                        {row.attachments && row.attachments.length > 0 && (
                          <>
                            <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                            <span className="inline-flex items-center gap-1 text-[var(--text-secondary)] font-mono tabular-nums shrink-0" title={`${row.attachments.length} ไฟล์แนบ`}>
                              <Paperclip className="w-3 h-3 shrink-0 text-[var(--text-muted)]" />
                              <span>{row.attachments.length}</span>
                            </span>
                          </>
                        )}
                        {row.registerDate && (
                          <>
                            <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                            <span className="font-mono tabular-nums text-[var(--text-muted)]">
                              ลงทะเบียน {formatThaiDateTime(row.registerDate)}
                            </span>
                          </>
                        )}
                        {row.status && (
                          <>
                            <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                            <span className="font-medium text-emerald-600 dark:text-emerald-400">
                              {row.status}
                            </span>
                          </>
                        )}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 align-middle text-center">
                      {row.type === 'inbox' ? (
                        <div className="inline-flex flex-col space-y-0.5 text-left">
                          <div className="flex items-center gap-2">
                            <span className="text-[11px] font-medium text-[var(--text-muted)] w-6 shrink-0">จาก</span>
                            <span className="text-xs font-medium text-[var(--text-primary)] truncate max-w-[175px]" title={row.from}>{row.from || '—'}</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-[11px] font-medium text-[var(--text-muted)] w-6 shrink-0">ถึง</span>
                            <span className="text-xs text-[var(--text-secondary)] truncate max-w-[175px]" title={row.to}>{row.to || '—'}</span>
                          </div>
                        </div>
                      ) : (
                        <div className="inline-flex flex-col space-y-0.5 text-left">
                          <div className="flex items-center gap-2">
                            <span className="text-[11px] font-medium text-[var(--text-muted)] w-6 shrink-0">จาก</span>
                            <span className="text-xs text-[var(--text-secondary)] truncate max-w-[175px]" title={row.from}>{row.from || '—'}</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-[11px] font-medium text-[var(--text-muted)] w-6 shrink-0">ถึง</span>
                            <span className="text-xs font-medium text-[var(--text-primary)] truncate max-w-[175px]" title={row.to}>{row.to || '—'}</span>
                          </div>
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-[var(--text-secondary)] text-center align-middle text-xs">
                      {row.department ? (
                        <span className="font-medium text-[var(--text-secondary)]">
                          {row.department}
                        </span>
                      ) : (
                        <span className="text-[var(--text-muted)]">—</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-center align-middle">
                      <div className="flex items-center justify-center gap-1">
                        <button 
                          type="button"
                          onClick={() => onViewDoc(row)}
                          className="p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] rounded-md transition-colors cursor-pointer"
                          title="ดูรายละเอียด"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                        {onReceiveDeptDoc && !isReceivedByDept(row) && isDocForUserDepartment(row) && (
                          <button 
                            type="button"
                            onClick={() => onReceiveDeptDoc(row)}
                            className="p-1.5 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 rounded-md transition-colors cursor-pointer bg-emerald-500/5 border border-emerald-500/20"
                            title="ลงรับหนังสือเข้าฝ่าย"
                          >
                            <CheckCircle2 className="w-4 h-4" />
                          </button>
                        )}
                        {onEditDoc && canEditDoc(row) && (
                          <button 
                            type="button"
                            onClick={() => onEditDoc(row)}
                            className="p-1.5 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 rounded-md transition-colors cursor-pointer"
                            title="แก้ไขเอกสาร"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                        )}
                        {onDeleteDoc && canDeleteDoc(row) && (
                          <button 
                            type="button"
                            onClick={() => onDeleteDoc(row.id)}
                            className="p-1.5 text-red-600 dark:text-red-400 hover:bg-red-500/10 rounded-md transition-colors cursor-pointer"
                            title="ลบเอกสาร"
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
                  <td colSpan={7} className="p-14 text-center text-[var(--text-muted)] text-sm">
                    ไม่พบข้อมูลเอกสารในส่วนงานนี้
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Controls */}
        {totalPages > 1 && (
          <div className="flex flex-col sm:flex-row items-center justify-between px-5 py-3.5 gap-3 border-t border-[var(--border-light)] bg-[var(--bg-secondary)] text-xs">
            <div className="text-[var(--text-secondary)] tabular-nums">
              แสดงรายการที่ <strong className="text-[var(--text-primary)]">{currentPage * pageSize + 1}</strong> ถึง <strong className="text-[var(--text-primary)]">{Math.min((currentPage + 1) * pageSize, sortedFilteredDocs.length)}</strong> จากทั้งหมด <strong className="text-[var(--text-primary)]">{sortedFilteredDocs.length}</strong> รายการ
            </div>
            
            <div className="flex items-center gap-1.5 flex-wrap justify-center">
              <button 
                type="button"
                onClick={() => setCurrentPage(p => Math.max(0, p - 1))} 
                disabled={currentPage === 0}
                className="px-3 py-1.5 font-medium rounded-lg border border-[var(--border-light)] bg-[var(--bg-card)] text-[var(--text-primary)] disabled:opacity-40 hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
              >
                ก่อนหน้า
              </button>

              <div className="flex items-center gap-1 flex-wrap tabular-nums font-mono">
                {Array.from({ length: totalPages }, (_, i) => i).map((pageIdx) => (
                  <button
                    key={pageIdx}
                    type="button"
                    onClick={() => setCurrentPage(pageIdx)}
                    className={`min-w-[30px] h-7 px-2 font-medium rounded-lg text-xs transition-colors cursor-pointer ${
                      currentPage === pageIdx
                        ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)]'
                        : 'border border-[var(--border-light)] bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {pageIdx + 1}
                  </button>
                ))}
              </div>

              <button 
                type="button"
                onClick={() => setCurrentPage(p => Math.min(totalPages - 1, p + 1))} 
                disabled={currentPage === totalPages - 1}
                className="px-3 py-1.5 font-medium rounded-lg border border-[var(--border-light)] bg-[var(--bg-card)] text-[var(--text-primary)] disabled:opacity-40 hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
              >
                ถัดไป
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
});

export default DocumentList;

