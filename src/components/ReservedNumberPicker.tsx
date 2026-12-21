import React, { useState, useMemo } from 'react';
import { 
  Bookmark, X, Search, Filter, Calendar, Sparkles, Check, 
  ChevronRight, LayoutGrid, List, Maximize2, Minimize2, 
  Clock, Hash, Building2, User, Info, AlertCircle, RefreshCw
} from 'lucide-react';
import { ReservedNumber, formatThaiDateString } from '../types';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  reservedNumbers: ReservedNumber[];
  currentDocTypeLabel: string;
  currentSpecificDocType: string;
  selectedId: number | null;
  onSelect: (item: ReservedNumber) => void;
}

export default function ReservedNumberPicker({
  isOpen,
  onClose,
  reservedNumbers,
  currentDocTypeLabel,
  currentSpecificDocType,
  selectedId,
  onSelect
}: Props) {
  const [filterType, setFilterType] = useState<string>(currentSpecificDocType || 'ALL');
  const [filterDate, setFilterDate] = useState<string>('');
  const [filterStatus, setFilterStatus] = useState<string>('available');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [isFullScreen, setIsFullScreen] = useState(false);

  const filteredNumbers = useMemo(() => {
    return reservedNumbers.filter(item => {
      // Status Filter
      if (filterStatus !== 'ALL' && item.status !== filterStatus) return false;
      
      // Type Filter
      if (filterType !== 'ALL') {
        const itemType = item.docType || '';
        const isTypeMatch = (target: string) => {
          if (target === 'หนังสือส่ง' || target === 'หนังสือภายนอก') {
            return itemType === 'หนังสือส่ง' || itemType === 'หนังสือภายนอก';
          }
          if (target === 'หนังสือรับ') {
            return itemType === 'หนังสือรับ' || itemType === 'หนังสือเข้า';
          }
          return itemType === target;
        };
        if (!isTypeMatch(filterType)) return false;
      }
      
      // Date Filter
      if (filterDate) {
        const itemDate = (item.reservedDate || item.createdAt || '').split('T')[0];
        if (itemDate !== filterDate) return false;
      }

      // Search Term
      if (searchTerm.trim()) {
        const term = searchTerm.toLowerCase();
        const numStr = (item.numberString || '').toLowerCase();
        const byStr = (item.reservedBy || '').toLowerCase();
        const forStr = (item.reservedFor || '').toLowerCase();
        const deptStr = (item.department || '').toLowerCase();
        const seqStr = String(item.seqNumber || '');
        return (
          numStr.includes(term) || 
          byStr.includes(term) || 
          forStr.includes(term) || 
          deptStr.includes(term) || 
          seqStr.includes(term)
        );
      }
      
      return true;
    });
  }, [reservedNumbers, filterType, filterDate, filterStatus, searchTerm]);

  const stats = useMemo(() => {
    const available = reservedNumbers.filter(r => r.status === 'available').length;
    return { available, total: reservedNumbers.length };
  }, [reservedNumbers]);

  const docTypes = ['คำสั่ง', 'ประกาศ', 'หนังสือรับรอง', 'หนังสือส่ง', 'หนังสือภายใน', 'หนังสือรับ'];

  if (!isOpen) return null;

  return (
    <div className={`fixed inset-0 z-[150] flex items-center justify-center p-0 sm:p-4 transition-opacity duration-200 ${isOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}>
      <div 
        onClick={onClose}
        className="absolute inset-0 bg-black/65 backdrop-blur-sm cursor-pointer"
      />

      <div
        className={`bg-[var(--bg-card)] border border-[var(--border-medium)] flex flex-col overflow-hidden transition-all duration-200 relative z-10 ${
          isFullScreen 
            ? 'w-full h-full sm:rounded-none' 
            : 'w-full max-w-4xl h-[85vh] sm:rounded-[10px]'
        }`}
      >
        {/* Header */}
        <div className="relative px-4 py-3.5 sm:px-5 sm:py-4 shrink-0 bg-[var(--bg-secondary)] border-b border-[var(--border-light)] z-20">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-light)] flex items-center justify-center text-[var(--text-primary)] shrink-0">
                <Bookmark className="w-4.5 h-4.5" />
              </div>
              <div>
                <h2 className="text-base sm:text-lg font-semibold tracking-tight text-[var(--text-primary)] flex items-center gap-2">
                  คลังเลขหนังสือจอง
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-amber-500/10 border border-amber-500/25 text-amber-600 dark:text-amber-400 text-[11px] font-medium font-mono tabular-nums">
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                    {stats.available} พร้อมใช้
                  </span>
                </h2>
                <p className="text-xs text-[var(--text-muted)]">
                  เลือกเลขหนังสือที่จองไว้เพื่อออกทะเบียน
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setIsFullScreen(!isFullScreen)}
                className="p-2 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors hidden sm:flex cursor-pointer"
              >
                {isFullScreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="p-2 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>
        </div>

        {/* Control Center */}
        <div className="p-4 bg-[var(--bg-secondary)]/60 border-b border-[var(--border-light)] shrink-0">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
            {/* Search & Main Filter */}
            <div className="lg:col-span-8 space-y-2.5">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)]" />
                <input
                  type="text"
                  placeholder="ค้นหาเลขที่, ผู้จอง, วัตถุประสงค์..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full h-9 pl-9 pr-8 bg-[var(--bg-card)] border border-[var(--border-light)] rounded-lg text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--border-medium)] transition-colors text-xs"
                />
                {searchTerm && (
                  <button 
                    type="button"
                    onClick={() => setSearchTerm('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {!currentSpecificDocType || currentSpecificDocType === 'ALL' ? (
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                  <button
                    type="button"
                    onClick={() => setFilterType('ALL')}
                    className={`px-3 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      filterType === 'ALL'
                        ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)]'
                        : 'bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-light)]'
                    }`}
                  >
                    ทั้งหมด
                  </button>
                  <div className="w-px h-4 bg-[var(--border-light)] mx-0.5 shrink-0" />
                  {docTypes.map(t => (
                    <button
                      type="button"
                      key={t}
                      onClick={() => setFilterType(t)}
                      className={`px-3 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        filterType === t
                          ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)]'
                          : 'bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-light)]'
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-light)] text-[var(--text-primary)] text-[11px] font-medium">
                    <Filter className="w-3 h-3 text-[var(--text-muted)]" />
                    จำกัดเฉพาะ: {currentSpecificDocType}
                  </div>
                  <span className="text-[11px] text-[var(--text-muted)]">
                    (ไม่อนุญาตให้เลือกเลขข้ามประเภทหนังสือ)
                  </span>
                </div>
              )}
            </div>

            {/* Side Controls */}
            <div className="lg:col-span-4 flex flex-col gap-2.5">
              <div className="flex items-center gap-1.5">
                <div className="relative flex-1">
                  <Calendar className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--text-muted)]" />
                  <input
                    type="date"
                    value={filterDate}
                    onChange={(e) => setFilterDate(e.target.value)}
                    className="w-full h-9 pl-8 pr-2 bg-[var(--bg-card)] border border-[var(--border-light)] rounded-lg text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-medium)] font-mono tabular-nums"
                  />
                </div>
                <select
                  value={filterStatus}
                  onChange={(e) => setFilterStatus(e.target.value)}
                  className="h-9 px-2.5 bg-[var(--bg-card)] border border-[var(--border-light)] rounded-lg text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-medium)]"
                >
                  <option value="available">พร้อมใช้</option>
                  <option value="used">ใช้แล้ว</option>
                  <option value="ALL">ทั้งหมด</option>
                </select>
              </div>

              <div className="flex items-center justify-between bg-[var(--bg-card)] p-0.5 rounded-lg border border-[var(--border-light)]">
                <button
                  type="button"
                  onClick={() => setViewMode('grid')}
                  className={`flex-1 py-1 rounded-md flex items-center justify-center gap-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
                    viewMode === 'grid' 
                      ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]' 
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" /> ตาราง
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('list')}
                  className={`flex-1 py-1 rounded-md flex items-center justify-center gap-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
                    viewMode === 'list' 
                      ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]' 
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <List className="w-3.5 h-3.5" /> รายการ
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Main Content Area */}
        <div className="flex-1 overflow-y-auto p-4 bg-[var(--bg-card)] custom-scrollbar">
          {filteredNumbers.length > 0 ? (
            <div className={viewMode === 'grid' 
              ? "grid grid-cols-1 md:grid-cols-2 lg:grid-cols-2 xl:grid-cols-3 gap-3" 
              : "flex flex-col gap-2"
            }>
              {filteredNumbers.map((item) => (
                <ReservedCard 
                  key={item.id} 
                  item={item} 
                  isSelected={selectedId === item.id}
                  viewMode={viewMode}
                  onSelect={() => {
                    onSelect(item);
                    onClose();
                  }}
                />
              ))}
            </div>
          ) : (
            <div className="h-full flex flex-col items-center justify-center py-20 text-center">
              <div className="w-16 h-16 rounded-xl bg-[var(--bg-secondary)] flex items-center justify-center text-[var(--text-muted)] mb-5 border border-[var(--border-light)]">
                <Search className="w-7 h-7" />
              </div>
              <h3 className="text-base font-semibold text-[var(--text-primary)]">ไม่พบรายการที่ต้องการ</h3>
              <p className="text-xs text-[var(--text-muted)] mt-1.5 max-w-xs mx-auto">
                ลองเปลี่ยนเงื่อนไขการค้นหา หรือล้างตัวกรองเพื่อดูรายการทั้งหมด
              </p>
              <button
                type="button"
                onClick={() => {
                  setFilterType('ALL');
                  setSearchTerm('');
                  setFilterDate('');
                }}
                className="mt-5 px-4 py-2 rounded-lg bg-[var(--primary-color)] text-[var(--primary-foreground)] text-xs font-medium hover:opacity-90 transition-opacity cursor-pointer"
              >
                ล้างตัวกรองทั้งหมด
              </button>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3.5 bg-[var(--bg-secondary)] border-t border-[var(--border-light)] flex flex-col sm:flex-row items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-4 text-[11px] text-[var(--text-muted)] font-medium">
            <div className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-amber-500" /> เลขจองล่วงหน้า
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-rose-500" /> เลขคืนเข้าคลัง
            </div>
            <div className="hidden sm:block font-mono tabular-nums">
              แสดงข้อมูล {filteredNumbers.length} จาก {stats.total} รายการ
            </div>
          </div>
          
          <div className="flex items-center gap-3 w-full sm:w-auto">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 sm:flex-none px-5 py-2 rounded-lg border border-[var(--border-light)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-xs font-medium hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
            >
              ยกเลิก
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function ReservedCard({ 
  item, 
  isSelected, 
  onSelect,
  viewMode
}: { 
  item: ReservedNumber, 
  isSelected: boolean, 
  onSelect: () => void,
  viewMode: 'grid' | 'list'
}) {
  const isAvailable = item.status === 'available';
  const isReclaimed = item.type === 'reclaimed';

  const typeStyles = {
    'หนังสือส่ง': 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20',
    'คำสั่ง': 'bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-500/20',
    'ประกาศ': 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20',
    'default': 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-light)]'
  };

  const getStyle = (type: string) => (typeStyles as any)[type] || typeStyles.default;

  if (viewMode === 'list') {
    return (
      <div
        className={`group p-2.5 rounded-lg border transition-colors flex items-center gap-3 cursor-pointer ${
          isSelected 
            ? 'bg-amber-500/10 border-amber-500/50' 
            : 'bg-[var(--bg-secondary)] border-[var(--border-light)] hover:border-[var(--border-medium)]'
        } ${!isAvailable && 'opacity-50 cursor-not-allowed'}`}
        onClick={() => isAvailable && onSelect()}
      >
        <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${
          isReclaimed ? 'bg-rose-500/10 text-rose-500 border-rose-500/20' : 'bg-amber-500/10 text-amber-500 border-amber-500/20'
        }`}>
          {isReclaimed ? <RefreshCw className="w-4 h-4" /> : <Bookmark className="w-4 h-4" />}
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-mono tabular-nums font-semibold text-xs text-[var(--text-primary)] truncate">
              {item.numberString}
            </span>
            <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-medium border ${getStyle(item.docType)}`}>
              {item.docType}
            </span>
          </div>
          <div className="flex items-center gap-2 text-[11px] text-[var(--text-muted)] truncate mt-0.5">
            <span className="flex items-center gap-1">
              <Building2 className="w-3 h-3" /> {item.department || 'ทุกส่วนราชการ'}
            </span>
            <span className="flex items-center gap-1">
              <User className="w-3 h-3" /> {item.reservedBy || '-'}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="text-right hidden sm:block">
            <div className="text-[10px] text-[var(--text-muted)] font-mono tabular-nums">จอง {formatThaiDateString(item.reservedDate || item.createdAt)}</div>
          </div>
          {isAvailable ? (
            <div className="w-7 h-7 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-light)] flex items-center justify-center text-[var(--text-secondary)] group-hover:bg-[var(--primary-color)] group-hover:text-[var(--primary-foreground)] transition-colors">
              <ChevronRight className="w-3.5 h-3.5" />
            </div>
          ) : (
            <span className="text-[10px] font-medium text-[var(--text-muted)] px-2">ใช้แล้ว</span>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      className={`group relative p-3.5 rounded-[10px] border transition-colors flex flex-col h-full cursor-pointer ${
        isSelected 
          ? 'bg-[var(--bg-elevated)] border-[var(--primary-color)]' 
          : 'bg-[var(--bg-secondary)] border-[var(--border-light)] hover:border-[var(--border-medium)]'
      } ${!isAvailable && 'opacity-60 cursor-not-allowed'}`}
      onClick={() => isAvailable && onSelect()}
    >
      {/* Header Info */}
      <div className="flex items-start justify-between mb-3">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-1.5">
            <span className={`px-2 py-0.5 rounded-md text-[10px] font-medium border ${getStyle(item.docType)}`}>
              {item.docType}
            </span>
            {isReclaimed && (
              <span className="px-2 py-0.5 rounded-md bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20 text-[10px] font-medium flex items-center gap-1">
                คืน
              </span>
            )}
          </div>
          <div className="font-mono tabular-nums text-base font-semibold text-[var(--text-primary)] tracking-tight">
            {item.numberString}
          </div>
        </div>
        
        <div className="w-8 h-8 rounded-lg flex items-center justify-center bg-[var(--bg-card)] border border-[var(--border-light)] text-[var(--text-muted)]">
          {isAvailable ? <Clock className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
        </div>
      </div>

      {/* Details Panel */}
      <div className="bg-[var(--bg-card)] rounded-lg p-2.5 flex flex-col gap-1.5 mb-3 border border-[var(--border-light)]">
        <div className="flex items-center gap-2 text-[11px]">
          <Building2 className="w-3 h-3 text-[var(--text-muted)] shrink-0" />
          <span className="text-[var(--text-primary)] font-medium truncate">{item.department || 'ทุกส่วนราชการ'}</span>
        </div>

        <div className="flex items-center gap-2 text-[11px]">
          <User className="w-3 h-3 text-[var(--text-muted)] shrink-0" />
          <span className="text-[var(--text-secondary)] font-medium">{item.reservedBy || '-'}</span>
        </div>

        {item.reservedFor && (
          <div className="flex items-start gap-2 text-[11px] mt-0.5 pt-1 border-t border-[var(--border-light)]">
            <Info className="w-3 h-3 text-[var(--text-muted)] shrink-0 mt-0.5" />
            <span className="text-[var(--text-muted)] line-clamp-1">{item.reservedFor}</span>
          </div>
        )}
      </div>

      {/* Action Area */}
      <div className="mt-auto pt-2 border-t border-[var(--border-light)] flex items-center justify-between">
        <div className="flex flex-col">
          <span className="text-[10px] text-[var(--text-muted)] font-mono tabular-nums">จอง {formatThaiDateString(item.reservedDate || item.createdAt)}</span>
        </div>
        
        {isAvailable ? (
          <button 
            type="button"
            className={`px-3 py-1.5 rounded-md text-[11px] font-medium transition-opacity ${
              isSelected 
                ? 'bg-amber-500 text-white' 
                : 'bg-[var(--primary-color)] text-[var(--primary-foreground)] hover:opacity-90'
            }`}
          >
            {isSelected ? 'เลือกแล้ว' : 'ใช้เลขนี้'}
          </button>
        ) : (
          <div className="text-[10px] font-medium text-rose-500 bg-rose-500/10 px-2 py-0.5 rounded-md border border-rose-500/20">
            ใช้แล้ว
          </div>
        )}
      </div>
    </div>
  );
}
