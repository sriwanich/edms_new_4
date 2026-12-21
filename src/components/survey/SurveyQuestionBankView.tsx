import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  Plus,
  Search,
  Database,
  Edit3,
  Trash2,
  X,
  Check,
  RefreshCw,
  Download,
  Upload,
  CheckCircle2,
  AlertTriangle,
  Copy,
  Award,
} from 'lucide-react';
import { QuestionBankItem, SurveyQuestion, SurveyQuestionType } from '../../types/survey';
import { useConfirm } from '../../context/ConfirmContext';

const BANK_CATEGORIES = [
  { id: 'all', label: 'ทั้งหมด' },
  { id: 'satisfaction', label: 'ความพึงพอใจ' },
  { id: 'exam', label: 'ข้อสอบวัดผล' },
  { id: 'rsvp', label: 'แบบตอบรับ' },
  { id: 'general', label: 'ข้อมูลทั่วไป' },
  { id: 'feedback', label: 'ข้อเสนอแนะ' },
];

const QUESTION_TYPE_LABELS: Record<string, string> = {
  single_choice: 'เลือกตอบข้อเดียว',
  multiple_choice: 'เลือกได้หลายข้อ',
  dropdown: 'รายการเลื่อนลง',
  rating_stars: 'ให้คะแนนดาว',
  matrix_rating: 'ตารางระดับคะแนน',
  nps: 'คะแนน NPS (0-10)',
  slider_score: 'แถบคะแนน',
  text_short: 'ข้อความสั้น',
  text_long: 'ข้อเสนอแนะ / ย่อหน้า',
  date_time: 'วันที่และเวลา',
  rsvp_status: 'สถานะตอบรับ RSVP',
  number: 'ตัวเลข',
  email: 'อีเมล',
  phone: 'โทรศัพท์',
};

const BANK_TYPES: SurveyQuestionType[] = [
  'single_choice',
  'multiple_choice',
  'dropdown',
  'rating_stars',
  'matrix_rating',
  'nps',
  'text_short',
  'text_long',
  'rsvp_status',
  'date_time',
];

const emptyForm = (): Partial<QuestionBankItem> => ({
  title: '',
  description: '',
  category: 'general',
  tags: [],
  type: 'single_choice',
  required: true,
  options: [
    { id: 'opt_1', text: 'ตัวเลือกที่ 1' },
    { id: 'opt_2', text: 'ตัวเลือกที่ 2' },
  ],
  matrixRows: [
    { id: 'r1', text: 'ประเด็นที่ 1' },
    { id: 'r2', text: 'ประเด็นที่ 2' },
  ],
  matrixCols: [
    { id: 'c1', text: 'น้อยที่สุด (1)', score: 1 },
    { id: 'c2', text: 'น้อย (2)', score: 2 },
    { id: 'c3', text: 'ปานกลาง (3)', score: 3 },
    { id: 'c4', text: 'มาก (4)', score: 4 },
    { id: 'c5', text: 'มากที่สุด (5)', score: 5 },
  ],
  ratingMax: 5,
  maxScore: 5,
  correctAnswer: '',
  points: undefined,
  explanation: '',
});

interface SurveyQuestionBankViewProps {
  mode?: 'page' | 'picker';
  onImportSelected?: (questions: SurveyQuestion[]) => void;
  onClosePicker?: () => void;
}

export const SurveyQuestionBankView: React.FC<SurveyQuestionBankViewProps> = ({
  mode = 'page',
  onImportSelected,
  onClosePicker,
}) => {
  const { confirm } = useConfirm();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [items, setItems] = useState<QuestionBankItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [selectedType, setSelectedType] = useState('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const [showEditorModal, setShowEditorModal] = useState(false);
  const [editingItem, setEditingItem] = useState<Partial<QuestionBankItem> | null>(null);
  const [tagsText, setTagsText] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const showNotice = useCallback((type: 'success' | 'error', text: string) => {
    setNotice({ type, text });
  }, []);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  const fetchItems = useCallback(async (manual = false) => {
    if (manual) setIsRefreshing(true);
    else setIsLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/surveys/question-bank');
      if (!res.ok) throw new Error(`ไม่สามารถโหลดคลังข้อคำถามได้ (HTTP ${res.status})`);
      const data = await res.json();
      setItems(Array.isArray(data) ? data : []);
    } catch (e: any) {
      setError(e?.message || 'เกิดข้อผิดพลาดในการเชื่อมต่อฐานข้อมูล');
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchItems();
  }, [fetchItems]);

  useEffect(() => {
    if (mode !== 'page') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || showEditorModal) return;
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if (searchInputRef.current) {
        e.preventDefault();
        searchInputRef.current.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mode, showEditorModal]);

  const filteredItems = useMemo(() => {
    const kw = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      const matchCat = selectedCategory === 'all' || item.category === selectedCategory;
      const matchType = selectedType === 'all' || item.type === selectedType;
      const matchKw =
        !kw ||
        item.title.toLowerCase().includes(kw) ||
        (item.description || '').toLowerCase().includes(kw) ||
        (item.tags || []).some((t) => t.toLowerCase().includes(kw));
      return matchCat && matchType && matchKw;
    });
  }, [items, selectedCategory, selectedType, searchQuery]);

  const stats = useMemo(() => {
    const total = items.length;
    const examCount = items.filter(
      (i) => i.category === 'exam' || (i.correctAnswer !== undefined && i.correctAnswer !== null && String(i.correctAnswer).length > 0)
    ).length;
    const categoriesCount = new Set(items.map((i) => i.category)).size;
    const totalUsage = items.reduce((acc, i) => acc + (Number(i.usageCount) || 0), 0);
    return { total, examCount, categoriesCount, totalUsage };
  }, [items]);

  const openCreateModal = () => {
    setEditingItem(emptyForm());
    setTagsText('');
    setShowEditorModal(true);
  };

  const openEditModal = (item: QuestionBankItem) => {
    setEditingItem({
      ...item,
      options: item.options ? item.options.map((o) => ({ ...o })) : [],
      matrixRows: item.matrixRows ? item.matrixRows.map((r) => ({ ...r })) : [],
      matrixCols: item.matrixCols ? item.matrixCols.map((c) => ({ ...c })) : [],
    });
    setTagsText((item.tags || []).join(', '));
    setShowEditorModal(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItem || !editingItem.title?.trim()) {
      showNotice('error', 'กรุณาระบุหัวข้อคำถาม');
      return;
    }
    setIsSaving(true);
    try {
      const payload = {
        ...editingItem,
        title: editingItem.title.trim(),
        tags: tagsText
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      };
      const isEdit = Boolean(editingItem.id);
      const url = isEdit
        ? `/api/surveys/question-bank/${encodeURIComponent(editingItem.id!)}`
        : '/api/surveys/question-bank';
      const res = await fetch(url, {
        method: isEdit ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const saved: QuestionBankItem = await res.json();
      setItems((prev) =>
        isEdit ? prev.map((it) => (it.id === saved.id ? saved : it)) : [saved, ...prev]
      );
      setShowEditorModal(false);
      setEditingItem(null);
      showNotice('success', isEdit ? 'แก้ไขข้อคำถามในคลังเรียบร้อยแล้ว' : 'เพิ่มข้อคำถามเข้าคลังเรียบร้อยแล้ว');
    } catch {
      showNotice('error', 'บันทึกข้อคำถามไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (item: QuestionBankItem) => {
    const ok = await confirm({
      title: 'ลบข้อคำถามออกจากคลัง',
      message: `ต้องการลบข้อคำถาม "${item.title.slice(0, 50)}" ใช่หรือไม่?`,
      description: 'แบบสำรวจที่นำเข้าข้อคำถามนี้ไปแล้วจะไม่ได้รับผลกระทบ',
      type: 'delete',
      confirmText: 'ยืนยันลบ',
      cancelText: 'ยกเลิก',
    });
    if (!ok) return;
    try {
      const res = await fetch(`/api/surveys/question-bank/${encodeURIComponent(item.id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setItems((prev) => prev.filter((it) => it.id !== item.id));
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
      showNotice('success', 'ลบข้อคำถามออกจากคลังแล้ว');
    } catch {
      showNotice('error', 'ไม่สามารถลบข้อคำถามได้');
    }
  };

  const handleDuplicate = async (item: QuestionBankItem) => {
    try {
      const { id: _ignored, usageCount: _u, ...rest } = item;
      const res = await fetch('/api/surveys/question-bank', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...rest,
          title: `${item.title} (สำเนา)`,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const saved: QuestionBankItem = await res.json();
      setItems((prev) => [saved, ...prev]);
      showNotice('success', 'คัดลอกข้อคำถามในคลังแล้ว');
    } catch {
      showNotice('error', 'คัดลอกข้อคำถามไม่สำเร็จ');
    }
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(filteredItems, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `question-bank-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showNotice('success', `ส่งออกคลังข้อคำถาม ${filteredItems.length} รายการเป็นไฟล์ JSON แล้ว`);
  };

  const handleImportJsonFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.questions) ? parsed.questions : [];
      if (list.length === 0) {
        showNotice('error', 'ไม่พบรายการข้อคำถามในไฟล์ JSON');
        return;
      }
      let imported = 0;
      for (const q of list) {
        if (!q?.title) continue;
        const { id: _oldId, ...rest } = q;
        const res = await fetch('/api/surveys/question-bank', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...rest, category: rest.category || 'general' }),
        });
        if (res.ok) imported++;
      }
      await fetchItems(true);
      showNotice('success', `นำเข้าข้อคำถามสำเร็จ ${imported} รายการ`);
    } catch {
      showNotice('error', 'ไฟล์ JSON ไม่ถูกต้อง ไม่สามารถนำเข้าได้');
    } finally {
      e.target.value = '';
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedIds.size === filteredItems.length && filteredItems.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredItems.map((i) => i.id)));
    }
  };

  const handleConfirmImport = async () => {
    if (!onImportSelected || selectedIds.size === 0) return;
    const chosen = items.filter((i) => selectedIds.has(i.id));
    const converted: SurveyQuestion[] = chosen.map((item, idx) => ({
      id: `q_${Date.now().toString(36)}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
      type: item.type,
      title: item.title,
      description: item.description,
      required: item.required !== false,
      options: item.options
        ? item.options.map((o, oIdx) => ({ ...o, id: `opt_${Date.now().toString(36)}_${idx}_${oIdx}` }))
        : undefined,
      matrixRows: item.matrixRows ? item.matrixRows.map((r) => ({ ...r })) : undefined,
      matrixCols: item.matrixCols ? item.matrixCols.map((c) => ({ ...c })) : undefined,
      ratingMax: item.ratingMax,
      maxScore: item.maxScore,
      minScore: item.minScore,
      correctAnswer: item.correctAnswer,
      points: item.points,
      explanation: item.explanation,
    }));

    // Fire-and-forget usage count update
    fetch('/api/surveys/question-bank/increment-usage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: Array.from(selectedIds) }),
    }).catch(() => {});

    onImportSelected(converted);
    setSelectedIds(new Set());
    if (onClosePicker) onClosePicker();
  };

  const needsOptions = (t?: string) => ['single_choice', 'multiple_choice', 'dropdown', 'rsvp_status'].includes(t || '');

  const mainContent = (
    <div className="space-y-5 text-left">
      {notice && (
        <div
          role="status"
          className={`flex items-center justify-between gap-3 px-4 py-2.5 rounded-[10px] border text-xs font-medium ${
            notice.type === 'error'
              ? 'bg-rose-500/10 border-rose-500/25 text-rose-700 dark:text-rose-300'
              : 'bg-emerald-500/10 border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {notice.type === 'error' ? (
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            )}
            <span className="truncate">{notice.text}</span>
          </div>
          <button type="button" onClick={() => setNotice(null)} className="text-[11px] opacity-80 hover:opacity-100 cursor-pointer shrink-0">
            ปิด
          </button>
        </div>
      )}

      {mode === 'page' && (
        <>
          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="space-y-1">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-[var(--vc-text)]">
                คลังข้อคำถามมาตรฐาน
              </h1>
              <p className="text-xs sm:text-[13px] text-[var(--vc-text-muted)]">
                จัดเก็บข้อคำถามและข้อสอบพร้อมเฉลยที่ใช้ซ้ำได้ทุกแบบสำรวจและแบบทดสอบ (MySQL Question Bank)
              </p>
            </div>
            <div className="flex items-center gap-2 flex-wrap shrink-0">
              <input ref={fileInputRef} type="file" accept=".json,application/json" onChange={handleImportJsonFile} className="hidden" />
              <button
                type="button"
                onClick={() => fetchItems(true)}
                disabled={isRefreshing}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[8px] bg-[var(--vc-surface)] hover:bg-[var(--vc-surface-hover)] border border-[var(--vc-border)] text-xs font-medium text-[var(--vc-text-secondary)] hover:text-[var(--vc-text)] transition-colors cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
                <span>รีเฟรช</span>
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[8px] bg-[var(--vc-surface)] hover:bg-[var(--vc-surface-hover)] border border-[var(--vc-border)] text-xs font-medium text-[var(--vc-text)] transition-colors cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>นำเข้า JSON</span>
              </button>
              <button
                type="button"
                onClick={handleExportJson}
                disabled={filteredItems.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[8px] bg-[var(--vc-surface)] hover:bg-[var(--vc-surface-hover)] border border-[var(--vc-border)] text-xs font-medium text-[var(--vc-text)] transition-colors cursor-pointer disabled:opacity-40"
              >
                <Download className="w-3.5 h-3.5" />
                <span>ส่งออก JSON</span>
              </button>
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[8px] bg-[var(--vc-primary-bg)] hover:bg-[var(--vc-primary-hover)] text-[var(--vc-primary-text)] text-xs font-medium transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>เพิ่มข้อคำถามใหม่</span>
              </button>
            </div>
          </div>

          {/* KPI Strip */}
          <section className="grid grid-cols-2 lg:grid-cols-4 bg-[var(--vc-surface)] border border-[var(--vc-border)] rounded-[12px] overflow-hidden">
            <div className="p-4 sm:p-5 border-b lg:border-b-0 border-r border-[var(--vc-border)] flex flex-col gap-1">
              <span className="text-xs font-medium text-[var(--vc-text-muted)]">ข้อคำถามทั้งหมด</span>
              <span className="text-2xl font-semibold font-mono tabular-nums text-[var(--vc-text)]">{stats.total.toLocaleString('th-TH')}</span>
              <span className="text-[11px] text-[var(--vc-text-muted)]">จัดเก็บบนฐานข้อมูลกลาง</span>
            </div>
            <div className="p-4 sm:p-5 border-b lg:border-b-0 lg:border-r border-[var(--vc-border)] flex flex-col gap-1">
              <span className="text-xs font-medium text-[var(--vc-text-muted)]">ข้อสอบพร้อมเฉลย</span>
              <span className="text-2xl font-semibold font-mono tabular-nums text-[var(--vc-text)]">{stats.examCount.toLocaleString('th-TH')}</span>
              <span className="text-[11px] text-[var(--vc-text-muted)]">ตรวจให้คะแนนอัตโนมัติได้</span>
            </div>
            <div className="p-4 sm:p-5 border-r border-[var(--vc-border)] flex flex-col gap-1">
              <span className="text-xs font-medium text-[var(--vc-text-muted)]">หมวดหมู่ที่มีข้อมูล</span>
              <span className="text-2xl font-semibold font-mono tabular-nums text-[var(--vc-text)]">{stats.categoriesCount.toLocaleString('th-TH')}</span>
              <span className="text-[11px] text-[var(--vc-text-muted)]">จากทั้งหมด 5 หมวดมาตรฐาน</span>
            </div>
            <div className="p-4 sm:p-5 flex flex-col gap-1">
              <span className="text-xs font-medium text-[var(--vc-text-muted)]">ถูกดึงไปใช้งานรวม</span>
              <span className="text-2xl font-semibold font-mono tabular-nums text-[var(--vc-text)]">{stats.totalUsage.toLocaleString('th-TH')}</span>
              <span className="text-[11px] text-[var(--vc-text-muted)]">ครั้งในแบบสำรวจและข้อสอบ</span>
            </div>
          </section>
        </>
      )}

      {/* Main Table Surface */}
      <section className="bg-[var(--vc-surface)] border border-[var(--vc-border)] rounded-[12px] overflow-hidden">
        {/* Toolbar */}
        <div className="px-4 py-3 border-b border-[var(--vc-border)] bg-[var(--vc-surface-subtle)] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="inline-flex items-center gap-0.5 p-0.5 bg-[var(--vc-surface)] border border-[var(--vc-border)] rounded-[8px] max-w-full overflow-x-auto">
            {BANK_CATEGORIES.map((cat) => {
              const active = selectedCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setSelectedCategory(cat.id)}
                  className={`px-2.5 py-1.5 rounded-[6px] text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--vc-primary-bg)] text-[var(--vc-primary-text)]'
                      : 'text-[var(--vc-text-muted)] hover:text-[var(--vc-text)]'
                  }`}
                >
                  {cat.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
            <div className="relative flex-1 min-w-[180px] sm:w-[240px]">
              <Search className="w-3.5 h-3.5 text-[var(--vc-text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ค้นหาคำถาม หรือแท็ก..."
                className="w-full h-[34px] pl-8 pr-8 rounded-[8px] bg-[var(--vc-surface)] border border-[var(--vc-border-strong)] text-xs text-[var(--vc-text)] placeholder:text-[var(--vc-text-muted)] outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[var(--vc-text-muted)] hover:text-[var(--vc-text)] cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <select
              value={selectedType}
              onChange={(e) => setSelectedType(e.target.value)}
              className="h-[34px] px-3 rounded-[8px] bg-[var(--vc-surface)] border border-[var(--vc-border-strong)] text-xs font-medium text-[var(--vc-text)] outline-none cursor-pointer"
            >
              <option value="all">ทุกประเภทคำถาม</option>
              {BANK_TYPES.map((t) => (
                <option key={t} value={t}>
                  {QUESTION_TYPE_LABELS[t] || t}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Table Body */}
        {isLoading ? (
          <div className="divide-y divide-[var(--vc-border)]">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="px-5 py-4 flex items-center justify-between gap-4 animate-pulse">
                <div className="h-3.5 bg-[var(--vc-surface-subtle)] rounded w-2/3" />
                <div className="h-3.5 bg-[var(--vc-surface-subtle)] rounded w-24" />
              </div>
            ))}
          </div>
        ) : error ? (
          <div className="p-10 text-center space-y-3">
            <AlertTriangle className="w-7 h-7 text-[var(--vc-text-muted)] mx-auto" />
            <p className="text-xs text-[var(--vc-text-muted)]">{error}</p>
            <button
              type="button"
              onClick={() => fetchItems(true)}
              className="px-3.5 py-2 rounded-[8px] bg-[var(--vc-primary-bg)] text-[var(--vc-primary-text)] text-xs font-medium cursor-pointer"
            >
              ลองใหม่
            </button>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <Database className="w-8 h-8 text-[var(--vc-text-muted)] mx-auto" />
            <h3 className="text-sm font-semibold text-[var(--vc-text)]">ไม่พบข้อคำถามในคลัง</h3>
            <p className="text-xs text-[var(--vc-text-muted)]">ลองปรับตัวกรอง หรือกดเพิ่มข้อคำถามมาตรฐานใหม่เข้าคลัง</p>
            {mode === 'page' && (
              <button
                type="button"
                onClick={openCreateModal}
                className="px-4 py-2 rounded-[8px] bg-[var(--vc-primary-bg)] text-[var(--vc-primary-text)] text-xs font-medium cursor-pointer"
              >
                เพิ่มข้อคำถามแรก
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-[var(--vc-surface)] border-b border-[var(--vc-border)]">
                  {mode === 'picker' && (
                    <th className="py-2.5 px-3 text-center align-middle w-10">
                      <input
                        type="checkbox"
                        checked={selectedIds.size === filteredItems.length && filteredItems.length > 0}
                        onChange={toggleSelectAll}
                        className="rounded accent-[var(--vc-primary-bg)] cursor-pointer"
                      />
                    </th>
                  )}
                  <th className="py-2.5 px-4 text-center align-middle font-medium text-[var(--vc-text-muted)] whitespace-nowrap">
                    หัวข้อคำถาม
                  </th>
                  <th className="py-2.5 px-3 text-center align-middle font-medium text-[var(--vc-text-muted)] whitespace-nowrap w-[125px]">
                    หมวดหมู่
                  </th>
                  <th className="py-2.5 px-3 text-center align-middle font-medium text-[var(--vc-text-muted)] whitespace-nowrap w-[135px]">
                    ประเภท
                  </th>
                  <th className="py-2.5 px-3 text-center align-middle font-medium text-[var(--vc-text-muted)] whitespace-nowrap w-[95px]">
                    คะแนน/เฉลย
                  </th>
                  <th className="py-2.5 px-3 text-center align-middle font-medium text-[var(--vc-text-muted)] whitespace-nowrap w-[85px]">
                    ใช้งานแล้ว
                  </th>
                  {mode === 'page' && (
                    <th className="py-2.5 px-4 text-center align-middle font-medium text-[var(--vc-text-muted)] whitespace-nowrap w-[120px]">
                      จัดการ
                    </th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--vc-border)]">
                {filteredItems.map((item) => {
                  const hasAnswer =
                    item.correctAnswer !== undefined &&
                    item.correctAnswer !== null &&
                    (Array.isArray(item.correctAnswer)
                      ? item.correctAnswer.length > 0
                      : String(item.correctAnswer).trim().length > 0);
                  const catLabel = BANK_CATEGORIES.find((c) => c.id === item.category)?.label || item.category;
                  const checked = selectedIds.has(item.id);
                  return (
                    <tr
                      key={item.id}
                      onClick={mode === 'picker' ? () => toggleSelect(item.id) : undefined}
                      className={`hover:bg-[var(--vc-surface-hover)] transition-colors ${mode === 'picker' ? 'cursor-pointer' : ''} ${
                        checked ? 'bg-[var(--vc-surface-subtle)]' : ''
                      }`}
                    >
                      {mode === 'picker' && (
                        <td className="py-3 px-3 text-center" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleSelect(item.id)}
                            className="rounded accent-[var(--vc-primary-bg)] cursor-pointer"
                          />
                        </td>
                      )}
                      <td className="py-3 px-4 max-w-[420px]">
                        <div className="font-medium text-[13px] text-[var(--vc-text)] leading-snug">
                          {item.title}
                        </div>
                        {(item.description || (item.tags && item.tags.length > 0)) && (
                          <div className="text-[11px] text-[var(--vc-text-muted)] mt-0.5 truncate">
                            {item.description}
                            {item.tags && item.tags.length > 0 && ` · ${item.tags.join(', ')}`}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 text-center whitespace-nowrap text-[var(--vc-text-secondary)]">
                        {catLabel}
                      </td>
                      <td className="py-3 px-3 text-center whitespace-nowrap text-[var(--vc-text-secondary)]">
                        {QUESTION_TYPE_LABELS[item.type] || item.type}
                      </td>
                      <td className="py-3 px-3 text-center whitespace-nowrap font-mono tabular-nums text-[var(--vc-text)]">
                        {hasAnswer ? (
                          <span className="inline-flex items-center justify-center gap-1 text-[11px] font-medium text-[var(--vc-text)]">
                            <Award className="w-3 h-3 shrink-0" />
                            <span>{item.points ? `${item.points} คะแนน` : 'มีเฉลย'}</span>
                          </span>
                        ) : (
                          <span className="text-[var(--vc-text-muted)]">-</span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-center whitespace-nowrap font-mono tabular-nums text-[var(--vc-text-secondary)]">
                        {(Number(item.usageCount) || 0).toLocaleString('th-TH')}
                      </td>
                      {mode === 'page' && (
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="flex items-center justify-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => openEditModal(item)}
                              className="p-1.5 rounded-[6px] text-[var(--vc-text-muted)] hover:text-[var(--vc-text)] hover:bg-[var(--vc-surface-subtle)] transition-colors cursor-pointer"
                              title="แก้ไขข้อคำถาม"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDuplicate(item)}
                              className="p-1.5 rounded-[6px] text-[var(--vc-text-muted)] hover:text-[var(--vc-text)] hover:bg-[var(--vc-surface-subtle)] transition-colors cursor-pointer"
                              title="คัดลอกข้อคำถาม"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDelete(item)}
                              className="p-1.5 rounded-[6px] text-[var(--vc-text-muted)] hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                              title="ลบข้อคำถาม"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Picker Footer */}
      {mode === 'picker' && (
        <div className="flex items-center justify-between gap-3 pt-2 border-t border-[var(--vc-border)]">
          <span className="text-xs text-[var(--vc-text-muted)] font-mono tabular-nums">
            เลือกแล้ว {selectedIds.size} ข้อ
          </span>
          <div className="flex items-center gap-2">
            {onClosePicker && (
              <button
                type="button"
                onClick={onClosePicker}
                className="px-3.5 py-2 rounded-[8px] bg-[var(--vc-surface)] border border-[var(--vc-border-strong)] text-xs font-medium text-[var(--vc-text)] cursor-pointer"
              >
                ยกเลิก
              </button>
            )}
            <button
              type="button"
              disabled={selectedIds.size === 0}
              onClick={handleConfirmImport}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[8px] bg-[var(--vc-primary-bg)] hover:bg-[var(--vc-primary-hover)] text-[var(--vc-primary-text)] text-xs font-medium disabled:opacity-40 cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              <span>นำเข้า {selectedIds.size} ข้อลงแบบสำรวจ</span>
            </button>
          </div>
        </div>
      )}

      {/* Create / Edit Modal */}
      {showEditorModal && editingItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <form
            onSubmit={handleSave}
            className="w-full max-w-2xl max-h-[90vh] bg-[var(--vc-surface)] border border-[var(--vc-border-strong)] rounded-[12px] overflow-hidden flex flex-col text-left"
          >
            <div className="px-5 py-4 border-b border-[var(--vc-border)] flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[var(--vc-text)]">
                {editingItem.id ? 'แก้ไขข้อคำถามในคลัง' : 'เพิ่มข้อคำถามมาตรฐานใหม่'}
              </h3>
              <button
                type="button"
                onClick={() => setShowEditorModal(false)}
                className="p-1.5 rounded-[6px] text-[var(--vc-text-muted)] hover:text-[var(--vc-text)] hover:bg-[var(--vc-surface-subtle)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs flex-1">
              <div className="space-y-1.5">
                <label className="font-medium text-[var(--vc-text)] block">หัวข้อคำถาม *</label>
                <textarea
                  rows={2}
                  required
                  value={editingItem.title || ''}
                  onChange={(e) => setEditingItem((prev) => ({ ...prev!, title: e.target.value }))}
                  placeholder="ระบุข้อความคำถาม..."
                  className="w-full px-3 py-2 rounded-[8px] bg-[var(--vc-bg)] border border-[var(--vc-border-strong)] text-[var(--vc-text)] outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label className="font-medium text-[var(--vc-text)] block">คำอธิบายเพิ่มเติม</label>
                <input
                  type="text"
                  value={editingItem.description || ''}
                  onChange={(e) => setEditingItem((prev) => ({ ...prev!, description: e.target.value }))}
                  placeholder="คำชี้แจงหรือเกณฑ์การให้คะแนน (ถ้ามี)"
                  className="w-full px-3 py-2 rounded-[8px] bg-[var(--vc-bg)] border border-[var(--vc-border-strong)] text-[var(--vc-text)] outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1.5">
                  <label className="font-medium text-[var(--vc-text)] block">หมวดหมู่</label>
                  <select
                    value={editingItem.category || 'general'}
                    onChange={(e) => setEditingItem((prev) => ({ ...prev!, category: e.target.value }))}
                    className="w-full h-[36px] px-2.5 rounded-[8px] bg-[var(--vc-bg)] border border-[var(--vc-border-strong)] text-[var(--vc-text)] outline-none"
                  >
                    {BANK_CATEGORIES.filter((c) => c.id !== 'all').map((c) => (
                      <option key={c.id} value={c.id}>{c.label}</option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="font-medium text-[var(--vc-text)] block">ประเภทคำถาม</label>
                  <select
                    value={editingItem.type || 'single_choice'}
                    onChange={(e) => setEditingItem((prev) => ({ ...prev!, type: e.target.value as SurveyQuestionType }))}
                    className="w-full h-[36px] px-2.5 rounded-[8px] bg-[var(--vc-bg)] border border-[var(--vc-border-strong)] text-[var(--vc-text)] outline-none"
                  >
                    {BANK_TYPES.map((t) => (
                      <option key={t} value={t}>{QUESTION_TYPE_LABELS[t] || t}</option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="font-medium text-[var(--vc-text)] block">คะแนน (สำหรับข้อสอบ)</label>
                  <input
                    type="number"
                    min={0}
                    value={editingItem.points ?? ''}
                    onChange={(e) =>
                      setEditingItem((prev) => ({
                        ...prev!,
                        points: e.target.value === '' ? undefined : Number(e.target.value),
                      }))
                    }
                    placeholder="เช่น 10"
                    className="w-full h-[36px] px-3 rounded-[8px] bg-[var(--vc-bg)] border border-[var(--vc-border-strong)] font-mono tabular-nums text-[var(--vc-text)] outline-none"
                  />
                </div>
              </div>

              {needsOptions(editingItem.type) && (
                <div className="space-y-2 p-3.5 rounded-[10px] bg-[var(--vc-surface-subtle)] border border-[var(--vc-border)]">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-[var(--vc-text)]">ตัวเลือกคำตอบ (ทำเครื่องหมายถ้าเป็นเฉลยข้อสอบ)</span>
                    <button
                      type="button"
                      onClick={() =>
                        setEditingItem((prev) => ({
                          ...prev!,
                          options: [
                            ...(prev?.options || []),
                            { id: `opt_${Date.now()}`, text: `ตัวเลือกที่ ${(prev?.options?.length || 0) + 1}` },
                          ],
                        }))
                      }
                      className="text-[11px] font-medium text-[var(--vc-text)] hover:underline cursor-pointer"
                    >
                      + เพิ่มตัวเลือก
                    </button>
                  </div>
                  <div className="space-y-2">
                    {(editingItem.options || []).map((opt, idx) => {
                      const isCorrect = Array.isArray(editingItem.correctAnswer)
                        ? editingItem.correctAnswer.includes(opt.text)
                        : editingItem.correctAnswer === opt.text;
                      return (
                        <div key={opt.id || idx} className="flex items-center gap-2">
                          <input
                            type={editingItem.type === 'multiple_choice' ? 'checkbox' : 'radio'}
                            name="qb_correct_answer"
                            checked={Boolean(opt.text) && isCorrect}
                            onChange={() => {
                              setEditingItem((prev) => {
                                if (!prev) return prev;
                                if (prev.type === 'multiple_choice') {
                                  const arr = Array.isArray(prev.correctAnswer) ? [...prev.correctAnswer] : [];
                                  const next = arr.includes(opt.text)
                                    ? arr.filter((x) => x !== opt.text)
                                    : [...arr, opt.text];
                                  return { ...prev, correctAnswer: next };
                                }
                                return { ...prev, correctAnswer: opt.text };
                              });
                            }}
                            title="กำหนดเป็นเฉลย"
                            className="accent-[var(--vc-primary-bg)] cursor-pointer shrink-0"
                          />
                          <input
                            type="text"
                            value={opt.text}
                            onChange={(e) => {
                              const newText = e.target.value;
                              setEditingItem((prev) => ({
                                ...prev!,
                                options: (prev?.options || []).map((o, i) => (i === idx ? { ...o, text: newText } : o)),
                              }));
                            }}
                            className="flex-1 h-[32px] px-2.5 rounded-[7px] bg-[var(--vc-surface)] border border-[var(--vc-border)] text-[var(--vc-text)] outline-none"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setEditingItem((prev) => ({
                                ...prev!,
                                options: (prev?.options || []).filter((_, i) => i !== idx),
                              }))
                            }
                            className="p-1.5 rounded-[6px] text-[var(--vc-text-muted)] hover:text-rose-500 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <label className="font-medium text-[var(--vc-text)] block">คำอธิบายเฉลย (แสดงในโหมดฝึกทำ / หลังตรวจข้อสอบ)</label>
                <input
                  type="text"
                  value={editingItem.explanation || ''}
                  onChange={(e) => setEditingItem((prev) => ({ ...prev!, explanation: e.target.value }))}
                  placeholder="อธิบายเหตุผลของคำตอบที่ถูกต้อง..."
                  className="w-full h-[36px] px-3 rounded-[8px] bg-[var(--vc-bg)] border border-[var(--vc-border-strong)] text-[var(--vc-text)] outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                <div className="space-y-1.5">
                  <label className="font-medium text-[var(--vc-text)] block">แท็ก (คั่นด้วยเครื่องหมายจุลภาค)</label>
                  <input
                    type="text"
                    value={tagsText}
                    onChange={(e) => setTagsText(e.target.value)}
                    placeholder="เช่น ก.พ.ร., ความปลอดภัย"
                    className="w-full h-[36px] px-3 rounded-[8px] bg-[var(--vc-bg)] border border-[var(--vc-border-strong)] text-[var(--vc-text)] outline-none"
                  />
                </div>
                <label className="flex items-center gap-2 pt-5 cursor-pointer text-[var(--vc-text-secondary)]">
                  <input
                    type="checkbox"
                    checked={editingItem.required !== false}
                    onChange={(e) => setEditingItem((prev) => ({ ...prev!, required: e.target.checked }))}
                    className="rounded accent-[var(--vc-primary-bg)] cursor-pointer"
                  />
                  <span>กำหนดเป็นข้อบังคับตอบ (Required)</span>
                </label>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-[var(--vc-border)] flex items-center justify-end gap-2 bg-[var(--vc-surface-subtle)]">
              <button
                type="button"
                onClick={() => setShowEditorModal(false)}
                className="px-3.5 py-2 rounded-[8px] bg-[var(--vc-surface)] border border-[var(--vc-border-strong)] text-xs font-medium text-[var(--vc-text)] cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="px-4 py-2 rounded-[8px] bg-[var(--vc-primary-bg)] hover:bg-[var(--vc-primary-hover)] text-[var(--vc-primary-text)] text-xs font-medium disabled:opacity-50 cursor-pointer"
              >
                {isSaving ? 'กำลังบันทึก...' : 'บันทึกข้อคำถาม'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );

  return mainContent;
};
