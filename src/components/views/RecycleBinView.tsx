import React, { useState, useEffect } from 'react';
import { 
  Trash2, Search, RefreshCw, Undo, ShieldAlert, AlertTriangle, 
  Clock, User, FileText, ChevronLeft, ChevronRight, CheckCircle2, X 
} from 'lucide-react';
import { useRealtimeSync } from '../../utils/realtimeSync';

interface RecycleBinItem {
  id: number;
  docId: string;
  docType: string;
  title: string;
  docNumber: string | null;
  deletedAt: string;
  deletedBy: string;
}

export default function RecycleBinView({ user, onRefreshMainData }: { user?: any, onRefreshMainData?: () => void }) {
  const [items, setItems] = useState<RecycleBinItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedItemForRestore, setSelectedItemForRestore] = useState<RecycleBinItem | null>(null);
  const [selectedItemForDelete, setSelectedItemForDelete] = useState<RecycleBinItem | null>(null);
  const [toastMessage, setToastMessage] = useState<{ type: 'success' | 'error', text: string } | null>(null);
  
  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const fetchRecycleBin = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/recycle-bin');
      if (res.ok) {
        const data = await res.json();
        if (data.items) {
          setItems(data.items);
        }
      }
    } catch (err) {
      console.error('Error fetching recycle bin items:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchRecycleBin();
  }, []);

  useRealtimeSync(['RECYCLE_UPDATED', 'DOCUMENTS_UPDATED', 'TAB_FOCUSED', 'DATA_UPDATED'], () => {
    fetchRecycleBin();
  });

  const showToast = (type: 'success' | 'error', text: string) => {
    setToastMessage({ type, text });
    setTimeout(() => setToastMessage(null), 4000);
  };

  const handleRestore = async (item: RecycleBinItem) => {
    setSelectedItemForRestore(null);
    setLoading(true);
    try {
      const usernameParam = user ? `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.username : 'ผู้ใช้งาน';
      const res = await fetch(`/api/recycle-bin/${item.docId}/restore?username=${encodeURIComponent(usernameParam)}`, {
        method: 'POST'
      });
      if (res.ok) {
        showToast('success', `กู้คืนเอกสาร "${item.title}" เรียบร้อยแล้ว`);
        await fetchRecycleBin();
        if (onRefreshMainData) {
          onRefreshMainData();
        }
      } else {
        const errData = await res.json();
        showToast('error', errData.error || 'เกิดข้อผิดพลาดในการกู้คืนเอกสาร');
      }
    } catch (err) {
      console.error('Error restoring:', err);
      showToast('error', 'ไม่สามารถเชื่อมต่อระบบเพื่อกู้คืนได้');
    } finally {
      setLoading(false);
    }
  };

  const handlePermanentDelete = async (item: RecycleBinItem) => {
    setSelectedItemForDelete(null);
    setLoading(true);
    try {
      const usernameParam = user ? `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.username : 'ผู้ใช้งาน';
      const res = await fetch(`/api/recycle-bin/${item.docId}?username=${encodeURIComponent(usernameParam)}`, {
        method: 'DELETE'
      });
      if (res.ok) {
        showToast('success', 'ลบเอกสารอย่างถาวรเรียบร้อยแล้ว');
        await fetchRecycleBin();
        if (onRefreshMainData) {
          onRefreshMainData();
        }
      } else {
        const errData = await res.json();
        showToast('error', errData.error || 'เกิดข้อผิดพลาดในการลบเอกสาร');
      }
    } catch (err) {
      console.error('Error permanent delete:', err);
      showToast('error', 'ไม่สามารถเชื่อมต่อระบบเพื่อลบถาวรได้');
    } finally {
      setLoading(false);
    }
  };

  // Filter items
  const filteredItems = items.filter(item => {
    const searchLower = searchTerm.toLowerCase();
    return (
      item.title.toLowerCase().includes(searchLower) ||
      (item.docNumber && item.docNumber.toLowerCase().includes(searchLower)) ||
      (item.deletedBy && item.deletedBy.toLowerCase().includes(searchLower))
    );
  });

  const [activeCategory, setActiveCategory] = useState<'all' | 'inbox' | 'outbox' | 'admin' | 'internal' | 'circular'>('all');

  const categories = [
    { id: 'all', label: 'ทั้งหมด', icon: Trash2, count: filteredItems.length },
    { id: 'inbox', label: 'หนังสือรับ', icon: FileText, count: filteredItems.filter(i => i.docType === 'inbox').length },
    { id: 'outbox', label: 'หนังสือส่ง', icon: FileText, count: filteredItems.filter(i => i.docType === 'outbox').length },
    { id: 'admin', label: 'งานธุรการ/ประกาศ', icon: FileText, count: filteredItems.filter(i => i.docType === 'admin').length },
    { id: 'internal', label: 'บันทึกข้อความ', icon: FileText, count: filteredItems.filter(i => i.docType === 'internal').length },
    { id: 'circular', label: 'หนังสือเวียน', icon: FileText, count: filteredItems.filter(i => i.docType === 'circular').length },
  ];

  const categorizedItems = activeCategory === 'all' 
    ? filteredItems 
    : filteredItems.filter(item => item.docType === activeCategory);

  // Pagination calculation
  const totalPages = Math.ceil(categorizedItems.length / pageSize) || 1;
  const paginatedItems = categorizedItems.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const formatThaiDate = (dateStr: string) => {
    try {
      const d = new Date(dateStr);
      if (isNaN(d.getTime())) return '-';
      const thMonth = [
        'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
        'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'
      ];
      return `${d.getDate()} ${thMonth[d.getMonth()]} ${d.getFullYear() + 543} เวลา ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} น.`;
    } catch (e) {
      return '-';
    }
  };

  const getDocTypeBadge = (type: string) => {
    const labels: Record<string, string> = {
      inbox: 'หนังสือรับ',
      outbox: 'หนังสือส่ง',
      circular: 'หนังสือเวียน',
      internal: 'บันทึกข้อความ',
      admin: 'งานธุรการ/ประกาศ'
    };
    return (
      <span className="text-xs font-medium text-[var(--text-secondary)]">
        {labels[type] || type}
      </span>
    );
  };

  const getRemainingDays = (deletedAtStr: string) => {
    try {
      const delDate = new Date(deletedAtStr);
      const now = new Date();
      const diffMs = now.getTime() - delDate.getTime();
      const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
      const remaining = 30 - diffDays;
      return remaining > 0 ? remaining : 0;
    } catch (e) {
      return 30;
    }
  };

  return (
    <div id="recycle-bin-view-container" className="space-y-6">
      {/* Toast Alert */}
      {toastMessage && (
        <div id="recycle-bin-toast" className={`fixed top-4 right-4 z-50 flex items-center gap-3 px-4 py-3 rounded-[10px] border shadow-sm animate-fade-in ${
          toastMessage.type === 'success' 
            ? 'bg-[var(--bg-card)] border-emerald-500/30 text-[var(--text-primary)]' 
            : 'bg-[var(--bg-card)] border-rose-500/30 text-[var(--text-primary)]'
        }`}>
          {toastMessage.type === 'success' ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
          ) : (
            <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0" />
          )}
          <span className="text-sm font-medium">{toastMessage.text}</span>
        </div>
      )}

      {/* Title Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] p-5 sm:p-6">
        <div className="flex items-start sm:items-center gap-3.5">
          <div className="p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-rose-600 dark:text-rose-400 shrink-0">
            <Trash2 className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg sm:text-xl font-bold text-[var(--text-primary)] tracking-tight flex flex-wrap items-center gap-2">
              <span>คลังกู้คืนเอกสาร</span>
              <span className="text-xs font-mono font-medium px-2 py-0.5 rounded-md bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-muted)]">
                Recycle Bin
              </span>
            </h1>
            <p className="text-xs sm:text-sm text-[var(--text-secondary)] mt-1">
              กู้คืนเอกสารที่ถูกลบชั่วคราว หรือลบออกถาวรจากระบบอย่างปลอดภัย
            </p>
          </div>
        </div>
        <button 
          onClick={fetchRecycleBin} 
          disabled={loading}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold bg-[var(--bg-secondary)] border border-[var(--border-light)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] rounded-lg transition-colors disabled:opacity-50 shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>โหลดข้อมูลใหม่</span>
        </button>
      </div>

      {/* Info Warning banner */}
      <div className="bg-amber-500/5 border border-amber-500/20 p-4 rounded-[10px] flex items-start gap-3">
        <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
        <div>
          <h3 className="text-xs sm:text-sm font-semibold text-amber-800 dark:text-amber-300">เงื่อนไขการกู้คืนเอกสาร</h3>
          <p className="text-xs text-amber-700/90 dark:text-amber-400/90 mt-0.5 leading-relaxed">
            ระบบจะเก็บรักษาเอกสารที่ถูกลบไว้ในคลังกู้คืนเป็นเวลา <strong className="font-mono tabular-nums">30</strong> วัน เพื่อความปลอดภัย หลังจากนั้นระบบจะลบข้อมูลออกจากเซิร์ฟเวอร์โดยอัตโนมัติอย่างถาวรและไม่สามารถกู้คืนได้อีก
          </p>
        </div>
      </div>

      {/* Filters and Search Bar */}
      <div className="space-y-3">
        <div className="flex flex-wrap gap-1.5">
          {categories.map((cat) => {
            const Icon = cat.icon;
            const isActive = activeCategory === cat.id;
            return (
              <button
                key={cat.id}
                onClick={() => { setActiveCategory(cat.id as any); setCurrentPage(1); }}
                className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors border ${
                  isActive 
                    ? 'bg-[var(--primary-color)] border-[var(--primary-color)] text-[var(--primary-foreground)]' 
                    : 'bg-[var(--bg-card)] border-[var(--border-light)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-secondary)]'
                }`}
              >
                <Icon className={`w-3.5 h-3.5 ${isActive ? 'text-[var(--primary-foreground)]' : 'text-[var(--text-muted)]'}`} />
                <span>{cat.label}</span>
                <span className={`px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums ${
                  isActive ? 'bg-black/15 dark:bg-black/25 text-[var(--primary-foreground)]' : 'bg-[var(--bg-secondary)] text-[var(--text-muted)]'
                }`}>
                  {cat.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="bg-[var(--bg-card)] border border-[var(--border-light)] p-4 rounded-[10px] flex flex-col md:flex-row items-center justify-between gap-3">
          <div className="relative w-full md:max-w-md group">
            <input
              type="text"
              placeholder="ค้นหาชื่อเอกสาร, เลขที่, ผู้ลบ..."
              value={searchTerm}
              onChange={(e) => { setSearchTerm(e.target.value); setCurrentPage(1); }}
              className="w-full bg-[var(--bg-secondary)] border border-[var(--border-light)] rounded-lg pl-9 pr-9 py-2 text-xs sm:text-sm text-[var(--text-primary)] outline-none focus:border-[var(--primary-color)] transition-colors"
            />
            <span className="absolute left-3 top-2.5 text-[var(--text-muted)]">
              <Search className="w-4 h-4" />
            </span>
            {searchTerm && (
              <button
                onClick={() => { setSearchTerm(''); setCurrentPage(1); }}
                className="absolute right-3 top-2.5 text-[var(--text-muted)] hover:text-rose-500 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="text-xs text-[var(--text-secondary)] shrink-0 bg-[var(--bg-secondary)] px-3 py-1.5 rounded-lg border border-[var(--border-light)] font-medium">
            พบ <span className="font-mono font-bold tabular-nums text-[var(--text-primary)]">{categorizedItems.length}</span> รายการ
          </div>
        </div>
      </div>

      {/* Items Table / Card Layout */}
      <div className="bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] overflow-hidden">
        {loading && items.length === 0 ? (
          <div className="p-12 text-center text-sm text-[var(--text-muted)]">
            <RefreshCw className="w-7 h-7 animate-spin mx-auto text-[var(--text-muted)] mb-3" />
            <span>กำลังโหลดรายการคลังกู้คืน...</span>
          </div>
        ) : paginatedItems.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-[var(--border-light)] bg-[var(--bg-secondary)] text-[11px] font-semibold text-[var(--text-muted)] uppercase tracking-wider">
                  <th className="py-3 px-4 sm:px-5 text-center w-[120px]">ประเภท</th>
                  <th className="py-3 px-4 sm:px-5 text-left min-w-[220px]">ชื่อเรื่อง / เลขที่เอกสาร</th>
                  <th className="py-3 px-4 sm:px-5 text-center hidden md:table-cell w-[160px]">ลบโดย</th>
                  <th className="py-3 px-4 sm:px-5 text-center w-[180px]">วันเวลาที่ลบ</th>
                  <th className="py-3 px-4 sm:px-5 text-center w-[140px]">เวลาที่เหลือ</th>
                  <th className="py-3 px-4 sm:px-5 text-center w-[180px]">การจัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-light)] text-[13px]">
                {paginatedItems.map((item) => {
                  const remDays = getRemainingDays(item.deletedAt);
                  return (
                    <tr key={item.id} className="hover:bg-[var(--bg-secondary)]/60 transition-colors">
                      <td className="py-3 px-4 sm:px-5 text-center align-middle whitespace-nowrap">
                        <div className="inline-flex justify-center">
                          {getDocTypeBadge(item.docType)}
                        </div>
                      </td>
                      <td className="py-3 px-4 sm:px-5 min-w-[200px] text-left align-middle">
                        <div className="font-semibold text-[13px] text-[var(--text-primary)] leading-snug line-clamp-2">
                          {item.title}
                        </div>
                        <div className="text-xs text-[var(--text-muted)] font-mono tabular-nums mt-0.5">
                          เลขที่: {item.docNumber || 'ไม่ระบุ'}
                        </div>
                      </td>
                      <td className="py-3 px-4 sm:px-5 hidden md:table-cell text-center align-middle whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)] font-medium">
                          <User className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                          <span>{item.deletedBy}</span>
                        </div>
                      </td>
                      <td className="py-3 px-4 sm:px-5 text-center align-middle whitespace-nowrap">
                        <div className="text-xs font-mono tabular-nums text-[var(--text-secondary)]">
                          {formatThaiDate(item.deletedAt)}
                        </div>
                      </td>
                      <td className="py-3 px-4 sm:px-5 text-center align-middle whitespace-nowrap">
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-xs font-mono font-semibold tabular-nums border ${
                          remDays <= 5 
                            ? 'bg-rose-500/10 border-rose-500/20 text-rose-600 dark:text-rose-400' 
                            : 'bg-amber-500/10 border-amber-500/20 text-amber-700 dark:text-amber-400'
                        }`}>
                          เหลือ {remDays} วัน
                        </span>
                      </td>
                      <td className="py-3 px-4 sm:px-5 text-center align-middle whitespace-nowrap">
                        <div className="flex items-center justify-center gap-2">
                          <button
                            onClick={() => setSelectedItemForRestore(item)}
                            title="กู้คืนเอกสาร"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-amber-500/10 hover:bg-amber-500/15 text-amber-700 dark:text-amber-400 rounded-md border border-amber-500/20 transition-colors cursor-pointer"
                          >
                            <Undo className="w-3.5 h-3.5" />
                            <span>กู้คืน</span>
                          </button>
                          
                          <button
                            onClick={() => setSelectedItemForDelete(item)}
                            title="ลบออกถาวร"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-rose-500/10 hover:bg-rose-500/15 text-rose-600 dark:text-rose-400 rounded-md border border-rose-500/20 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>ลบถาวร</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-16 text-center text-[var(--text-muted)] flex flex-col items-center justify-center">
            <div className="w-12 h-12 rounded-lg bg-[var(--bg-secondary)] flex items-center justify-center border border-[var(--border-light)] mb-3">
              <Trash2 className="w-6 h-6 text-[var(--text-muted)]" />
            </div>
            <h3 className="font-semibold text-sm text-[var(--text-primary)]">ไม่มีเอกสารในคลังกู้คืน</h3>
            <p className="text-xs text-[var(--text-secondary)] mt-1 max-w-xs leading-relaxed">
              เมื่อมีการลบหนังสือราชการหรือเอกสารจากทะเบียน ระบบจะย้ายเอกสารเหล่านั้นมาไว้ที่นี่ชั่วคราว
            </p>
          </div>
        )}

        {/* Pagination controls */}
        {filteredItems.length > 0 && (
          <div className="bg-[var(--bg-secondary)] px-5 py-3 border-t border-[var(--border-light)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-[var(--text-secondary)] font-mono tabular-nums">
              แสดงหน้า <span className="font-semibold text-[var(--text-primary)]">{currentPage}</span> จาก <span className="font-semibold text-[var(--text-primary)]">{totalPages}</span>
            </div>
            
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
                disabled={currentPage === 1}
                className="p-1.5 border border-[var(--border-light)] bg-[var(--bg-card)] text-[var(--text-secondary)] rounded-md hover:bg-[var(--bg-elevated)] transition-colors disabled:opacity-40"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              
              <span className="text-xs font-mono font-semibold tabular-nums px-2.5 text-[var(--text-primary)]">
                {currentPage}
              </span>

              <button
                onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))}
                disabled={currentPage === totalPages}
                className="p-1.5 border border-[var(--border-light)] bg-[var(--bg-card)] text-[var(--text-secondary)] rounded-md hover:bg-[var(--bg-elevated)] transition-colors disabled:opacity-40"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Restore Confirm Modal */}
      {selectedItemForRestore && (
        <div id="restore-confirm-modal" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4">
          <div className="bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] max-w-md w-full overflow-hidden p-5 space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-amber-500/10 flex items-center justify-center text-amber-600 dark:text-amber-400 shrink-0 border border-amber-500/20">
                <Undo className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-[var(--text-primary)]">ยืนยันการกู้คืนเอกสาร?</h3>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  เอกสารจะถูกย้ายกลับไปลงทะเบียนในระบบตามเดิม
                </p>
              </div>
            </div>

            <div className="bg-[var(--bg-secondary)] p-3.5 rounded-lg border border-[var(--border-light)] text-xs">
              <div className="font-semibold text-[var(--text-primary)] truncate">{selectedItemForRestore.title}</div>
              <div className="text-[var(--text-secondary)] font-mono tabular-nums mt-1">เลขที่เอกสาร: {selectedItemForRestore.docNumber || '-'}</div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                onClick={() => setSelectedItemForRestore(null)}
                className="px-4 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)] border border-[var(--border-light)] rounded-lg transition-colors"
              >
                ยกเลิก
              </button>
              <button
                onClick={() => handleRestore(selectedItemForRestore)}
                className="px-4 py-2 text-xs font-medium text-[var(--primary-foreground)] bg-[var(--primary-color)] hover:opacity-90 rounded-lg transition-opacity flex items-center gap-1.5 cursor-pointer"
              >
                <Undo className="w-3.5 h-3.5" />
                <span>ยืนยันกู้คืน</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Permanent Confirm Modal */}
      {selectedItemForDelete && (
        <div id="delete-permanent-modal" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4">
          <div className="bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] max-w-md w-full overflow-hidden p-5 space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-rose-500/10 flex items-center justify-center text-rose-600 dark:text-rose-400 shrink-0 border border-rose-500/20">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-[var(--text-primary)]">ต้องการลบเอกสารอย่างถาวร?</h3>
                <p className="text-xs text-rose-600 dark:text-rose-400 mt-0.5 font-medium">
                  * คำเตือน: ข้อมูลจะถูกลบออกจากระบบอย่างถาวรและไม่สามารถเรียกคืนได้อีก
                </p>
              </div>
            </div>

            <div className="bg-[var(--bg-secondary)] p-3.5 rounded-lg border border-[var(--border-light)] text-xs">
              <div className="font-semibold text-[var(--text-primary)] truncate">{selectedItemForDelete.title}</div>
              <div className="text-[var(--text-secondary)] font-mono tabular-nums mt-1">เลขที่เอกสาร: {selectedItemForDelete.docNumber || '-'}</div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                onClick={() => setSelectedItemForDelete(null)}
                className="px-4 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)] border border-[var(--border-light)] rounded-lg transition-colors"
              >
                ยกเลิก
              </button>
              <button
                onClick={() => handlePermanentDelete(selectedItemForDelete)}
                className="px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg transition-colors flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>ยืนยันลบถาวร</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
