import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  Plus,
  Search,
  BarChart3,
  Share2,
  Layers,
  Grid,
  List,
  Trash2,
  RefreshCw,
  Edit3,
  Copy,
  X,
  ArrowUpDown,
  PauseCircle,
  PlayCircle,
  ExternalLink,
  AlertTriangle,
  CheckCircle2,
  Upload,
  Download,
} from 'lucide-react';
import { Survey, SurveyResponse } from '../../types/survey';
import { OFFICIAL_SURVEY_TEMPLATES } from '../../data/surveyTemplates';
import { SurveyCard } from '../survey/SurveyCard';
import { SurveyFormBuilder } from '../survey/SurveyFormBuilder';
import { SurveyAnalyticsDashboard } from '../survey/SurveyAnalyticsDashboard';
import { SurveyRespondentPortal } from '../survey/SurveyRespondentPortal';
import { SurveyShareModal } from '../survey/SurveyShareModal';
import { formatThaiDateShort } from '../../types';
import { useConfirm } from '../../context/ConfirmContext';
import {
  parseSurveyFromText,
  parseSurveyFromJson,
  exportSurveyAsJson,
  SURVEY_TEXT_SAMPLE,
} from '../../utils/surveyTextParser';

interface SurveyManagementViewProps {
  user: any;
  documents?: any[];
  hasPermission?: (key: string) => boolean;
  externalCategory?: string;
  onCategoryChange?: (cat: string) => void;
  openCreateSignal?: number;
}

const CATEGORY_LABELS: Record<string, string> = {
  rsvp_acknowledgment: 'แบบตอบรับ',
  satisfaction: 'ความพึงพอใจ (ก.พ.ร.)',
  disaster_readiness: 'ความพร้อมรับมือภัย',
  training: 'ฝึกอบรม / ฝึกซ้อม',
  assessment: 'การประเมินผล',
  public_feedback: 'รับฟังความคิดเห็น',
};

export const SurveyManagementView: React.FC<SurveyManagementViewProps> = ({
  user,
  documents = [],
  hasPermission = () => true,
  externalCategory,
  onCategoryChange,
  openCreateSignal = 0,
}) => {
  const { confirm } = useConfirm();
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [surveys, setSurveys] = useState<Survey[]>([]);
  const [responses, setResponses] = useState<Record<string, SurveyResponse[]>>({});
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedCategory, setSelectedCategoryState] = useState<string>(externalCategory || 'all');
  const setSelectedCategory = (cat: string) => {
    setSelectedCategoryState(cat);
    if (onCategoryChange) onCategoryChange(cat);
  };
  const [selectedStatus, setSelectedStatus] = useState<'all' | 'published' | 'draft' | 'paused' | 'archived'>('all');
  const [sortBy, setSortBy] = useState<'updated' | 'responses' | 'views' | 'title'>('updated');
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('table');

  const [currentView, setCurrentView] = useState<'list' | 'builder' | 'analytics' | 'respondent'>('list');
  const [selectedSurvey, setSelectedSurvey] = useState<Survey | null>(null);

  const [shareSurvey, setShareSurvey] = useState<Survey | null>(null);
  const [showTemplateModal, setShowTemplateModal] = useState<boolean>(false);
  const [showImportModal, setShowImportModal] = useState<boolean>(false);
  const [importMode, setImportMode] = useState<'text' | 'json'>('text');
  const [importText, setImportText] = useState<string>(SURVEY_TEXT_SAMPLE);
  const [importError, setImportError] = useState<string | null>(null);
  const importFileRef = useRef<HTMLInputElement>(null);

  const showNotice = useCallback((type: 'success' | 'error' | 'info', text: string) => {
    setNotice({ type, text });
  }, []);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  useEffect(() => {
    if (externalCategory !== undefined) {
      setSelectedCategoryState(externalCategory);
      setCurrentView('list');
    }
  }, [externalCategory]);

  useEffect(() => {
    if (openCreateSignal > 0) {
      setSelectedSurvey(null);
      setCurrentView('builder');
    }
  }, [openCreateSignal]);

  // Keyboard shortcut "/" to focus search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (currentView !== 'list' || e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || (e.target as HTMLElement | null)?.isContentEditable) return;
      if (searchInputRef.current) {
        e.preventDefault();
        searchInputRef.current.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentView]);

  const fetchSurveys = useCallback(async (isManualRefresh = false) => {
    if (isManualRefresh) {
      setIsRefreshing(true);
    } else {
      setIsLoading(true);
    }
    setLoadError(null);
    try {
      const res = await fetch('/api/surveys');
      if (!res.ok) {
        throw new Error(`ไม่สามารถโหลดข้อมูลแบบสำรวจได้ (HTTP ${res.status})`);
      }
      const data = await res.json();
      if (Array.isArray(data)) {
        setSurveys(data);
        try {
          localStorage.setItem('edms_surveys_cache', JSON.stringify(data));
        } catch {}
      } else {
        setSurveys([]);
      }
    } catch (e: any) {
      setLoadError(e?.message || 'เกิดข้อผิดพลาดในการเชื่อมต่อฐานข้อมูล');
      try {
        const cached = localStorage.getItem('edms_surveys_cache');
        if (cached) {
          setSurveys(JSON.parse(cached));
        }
      } catch {}
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchSurveys();
  }, [fetchSurveys]);

  const fetchSurveyResponses = async (surveyId: string) => {
    try {
      const res = await fetch(`/api/surveys/${surveyId}/responses`);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = await res.json();
      setResponses((prev) => ({ ...prev, [surveyId]: Array.isArray(data) ? data : [] }));
    } catch {
      setResponses((prev) => ({ ...prev, [surveyId]: [] }));
      showNotice('error', 'ไม่สามารถโหลดรายการคำตอบจากฐานข้อมูลได้ในขณะนี้');
    }
  };

  const handleSaveSurvey = async (surveyToSave: Survey, publishImmediately = false) => {
    const finalSurvey: Survey = {
      ...surveyToSave,
      updatedAt: new Date().toISOString(),
      settings: {
        ...surveyToSave.settings,
        status: publishImmediately ? 'published' : surveyToSave.settings.status,
      },
    };

    try {
      const res = await fetch(`/api/surveys/${finalSurvey.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(finalSurvey),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      setSurveys((prev) => {
        const exists = prev.some((s) => s.id === finalSurvey.id);
        const updated = exists
          ? prev.map((s) => (s.id === finalSurvey.id ? finalSurvey : s))
          : [finalSurvey, ...prev];
        try {
          localStorage.setItem('edms_surveys_cache', JSON.stringify(updated));
        } catch {}
        return updated;
      });
      showNotice('success', publishImmediately ? 'เผยแพร่แบบสำรวจเรียบร้อยแล้ว' : 'บันทึกแบบสำรวจเรียบร้อยแล้ว');
      setCurrentView('list');
      setSelectedSurvey(null);
    } catch {
      showNotice('error', 'บันทึกแบบสำรวจลงฐานข้อมูลไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    }
  };

  const handleSubmitResponse = async (respData: Omit<SurveyResponse, 'id' | 'submittedAt'>) => {
    const newResponse: SurveyResponse = {
      ...respData,
      id: `resp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      submittedAt: new Date().toISOString(),
    };

    try {
      const res = await fetch(`/api/surveys/${respData.surveyId}/responses`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newResponse),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      setResponses((prev) => ({
        ...prev,
        [respData.surveyId]: [newResponse, ...(prev[respData.surveyId] || [])],
      }));
      setSurveys((prev) =>
        prev.map((s) =>
          s.id === respData.surveyId ? { ...s, responseCount: (s.responseCount || 0) + 1 } : s
        )
      );
      return true;
    } catch {
      showNotice('error', 'ส่งคำตอบไม่สำเร็จ กรุณาตรวจสอบการเชื่อมต่อแล้วลองใหม่');
      return false;
    }
  };

  const handleDeleteResponse = async (surveyId: string, respId: string) => {
    try {
      const res = await fetch(`/api/surveys/${surveyId}/responses/${respId}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setResponses((prev) => ({
        ...prev,
        [surveyId]: (prev[surveyId] || []).filter((r) => r.id !== respId),
      }));
      setSurveys((prev) =>
        prev.map((s) =>
          s.id === surveyId ? { ...s, responseCount: Math.max(0, (s.responseCount || 0) - 1) } : s
        )
      );
      showNotice('success', 'ลบรายการคำตอบเรียบร้อยแล้ว');
    } catch {
      showNotice('error', 'ลบรายการคำตอบไม่สำเร็จ');
    }
  };

  const handleDuplicateSurvey = async (target: Survey) => {
    const newSurvey: Survey = {
      ...JSON.parse(JSON.stringify(target)),
      id: `survey_${Date.now()}`,
      title: `${target.title} (สำเนา)`,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      viewCount: 0,
      responseCount: 0,
      settings: {
        ...target.settings,
        status: 'draft',
      },
    };

    try {
      const res = await fetch(`/api/surveys/${newSurvey.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newSurvey),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setSurveys((prev) => [newSurvey, ...prev]);
      showNotice('success', `คัดลอกแบบสำรวจ "${target.title}" เป็นแบบร่างแล้ว`);
    } catch {
      showNotice('error', 'คัดลอกแบบสำรวจไม่สำเร็จ');
    }
  };

  const handleDeleteSurvey = async (target: Survey) => {
    const ok = await confirm({
      title: 'ยืนยันการลบแบบสำรวจ',
      message: `คุณต้องการลบแบบสำรวจ "${target.title}" ใช่หรือไม่?`,
      description: 'คำตอบที่ได้รับทั้งหมดและสถิติของแบบสำรวจนี้จะถูกลบอย่างถาวรและไม่สามารถกู้คืนได้',
      type: 'delete',
      confirmText: 'ยืนยันลบแบบสำรวจ',
      cancelText: 'ยกเลิก',
    });
    if (!ok) return;

    try {
      const res = await fetch(`/api/surveys/${target.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setSurveys((prev) => prev.filter((s) => s.id !== target.id));
      showNotice('success', 'ลบแบบสำรวจเรียบร้อยแล้ว');
    } catch {
      showNotice('error', 'ลบแบบสำรวจไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    }
  };

  const handleStatusChange = async (target: Survey, newStatus: 'draft' | 'published' | 'paused' | 'archived') => {
    const statusLabels: Record<string, string> = {
      draft: 'แบบร่าง',
      published: 'เผยแพร่ (เปิดรับคำตอบ)',
      paused: 'พักรับคำตอบชั่วคราว',
      archived: 'จัดเก็บถาวร',
    };

    const ok = await confirm({
      title: 'ยืนยันการเปลี่ยนสถานะ',
      message: `ต้องการเปลี่ยนสถานะแบบสำรวจ "${target.title}" เป็น "${statusLabels[newStatus]}" ใช่หรือไม่?`,
      type: 'warning',
      confirmText: 'เปลี่ยนสถานะ',
      cancelText: 'ยกเลิก',
    });
    if (!ok) return;

    await handleSaveSurvey({
      ...target,
      settings: { ...target.settings, status: newStatus },
    });
  };

  const handleCreateFromTemplate = (template: typeof OFFICIAL_SURVEY_TEMPLATES[0]) => {
    const newSurvey: Survey = {
      ...template,
      id: `survey_${Date.now()}`,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      creatorId: user?.id || 'admin',
      creatorName: `${user?.firstName || ''} ${user?.lastName || ''}`.trim() || user?.username || 'ผู้ดูแลระบบ',
      viewCount: 0,
      responseCount: 0,
    };

    setSelectedSurvey(newSurvey);
    setShowTemplateModal(false);
    setCurrentView('builder');
  };

  const handleExportSurveyJson = (target: Survey) => {
    const content = exportSurveyAsJson(target);
    const blob = new Blob([content], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `survey-${target.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showNotice('success', `ส่งออกโครงสร้างแบบสำรวจ "${target.title}" เป็น JSON แล้ว`);
  };

  const handleConfirmImport = () => {
    setImportError(null);
    const creatorName = `${user?.firstName || ''} ${user?.lastName || ''}`.trim() || user?.username || 'ผู้ดูแลระบบ';
    if (importMode === 'text') {
      const parsed = parseSurveyFromText(importText);
      if (parsed.questions.length === 0) {
        setImportError('ไม่พบรายการคำถาม กรุณาเว้นบรรทัดว่างระหว่างแต่ละข้อคำถาม');
        return;
      }
      const newSurvey: Survey = {
        id: `survey_${Date.now()}`,
        title: parsed.title,
        description: parsed.description,
        category: parsed.isExamDetected ? 'assessment' : 'satisfaction',
        categoryLabel: parsed.isExamDetected ? 'การประเมินผล' : 'ความพึงพอใจ',
        department: user?.department || 'ฝ่ายบริหารทั่วไป',
        creatorId: user?.id || 'admin',
        creatorName,
        status: 'draft',
        viewCount: 0,
        responseCount: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        settings: {
          status: 'draft',
          isOpen: true,
          allowAnonymous: true,
          showProgressBar: true,
          projectType: parsed.isExamDetected ? 'exam' : 'survey',
          isExamMode: parsed.isExamDetected,
          showAnswerExplanation: parsed.isExamDetected,
        },
        questions: parsed.questions,
      };
      setShowImportModal(false);
      setSelectedSurvey(newSurvey);
      setCurrentView('builder');
      return;
    }

    const res = parseSurveyFromJson(importText);
    if (res.error || !res.survey) {
      setImportError(res.error || 'ไฟล์ JSON ไม่ถูกต้อง');
      return;
    }
    const newSurvey: Survey = {
      ...(res.survey as Survey),
      id: `survey_${Date.now()}`,
      creatorId: user?.id || 'admin',
      creatorName,
      status: 'draft',
      viewCount: 0,
      responseCount: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    setShowImportModal(false);
    setSelectedSurvey(newSurvey);
    setCurrentView('builder');
  };

  const filteredSurveys = useMemo(() => {
    const kw = searchQuery.trim().toLowerCase();
    const list = surveys.filter((s) => {
      const matchQuery =
        !kw ||
        (s.title || '').toLowerCase().includes(kw) ||
        (s.description || '').toLowerCase().includes(kw) ||
        (s.department || '').toLowerCase().includes(kw) ||
        (s.settings?.linkedDocNumber || '').toLowerCase().includes(kw);
      const matchCat =
        selectedCategory === 'all' ||
        s.category === selectedCategory ||
        (selectedCategory === 'rsvp_acknowledgment' && Boolean(s.settings?.isRsvpForm));
      const matchStatus = selectedStatus === 'all' || s.settings?.status === selectedStatus;
      return matchQuery && matchCat && matchStatus;
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'responses') return (b.responseCount || 0) - (a.responseCount || 0);
      if (sortBy === 'views') return (b.viewCount || 0) - (a.viewCount || 0);
      if (sortBy === 'title') return (a.title || '').localeCompare(b.title || '', 'th');
      return new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime();
    });
  }, [surveys, searchQuery, selectedCategory, selectedStatus, sortBy]);

  const stats = useMemo(() => {
    const total = surveys.length;
    const published = surveys.filter((s) => s.settings?.status === 'published').length;
    const drafts = surveys.filter((s) => s.settings?.status === 'draft').length;
    const paused = surveys.filter((s) => s.settings?.status === 'paused').length;
    const totalResponses = surveys.reduce((acc, s) => acc + Number(s.responseCount || 0), 0);
    const totalViews = surveys.reduce((acc, s) => acc + Number(s.viewCount || 0), 0);
    const responseRate = totalViews > 0 ? Math.min(100, Math.round((totalResponses / totalViews) * 100)) : 0;
    return { total, published, drafts, paused, totalResponses, totalViews, responseRate };
  }, [surveys]);

  const statusSegments: Array<{ id: 'all' | 'published' | 'draft' | 'paused' | 'archived'; label: string; count: number }> = [
    { id: 'all', label: 'ทั้งหมด', count: stats.total },
    { id: 'published', label: 'เปิดรับคำตอบ', count: stats.published },
    { id: 'draft', label: 'แบบร่าง', count: stats.drafts },
    { id: 'paused', label: 'พักรับคำตอบ', count: stats.paused },
    { id: 'archived', label: 'จัดเก็บแล้ว', count: surveys.filter((s) => s.settings?.status === 'archived').length },
  ];

  // Sub-views
  if (currentView === 'builder') {
    return (
      <SurveyFormBuilder
        initialSurvey={selectedSurvey}
        onSave={handleSaveSurvey}
        onCancel={() => {
          setCurrentView('list');
          setSelectedSurvey(null);
        }}
        currentUser={user}
        allDocuments={documents}
      />
    );
  }

  if (currentView === 'analytics' && selectedSurvey) {
    return (
      <SurveyAnalyticsDashboard
        survey={selectedSurvey}
        responses={responses[selectedSurvey.id] || []}
        onBack={() => {
          setCurrentView('list');
          setSelectedSurvey(null);
        }}
        onDeleteResponse={(respId) => handleDeleteResponse(selectedSurvey.id, respId)}
      />
    );
  }

  if (currentView === 'respondent' && selectedSurvey) {
    return (
      <SurveyRespondentPortal
        survey={selectedSurvey}
        onSubmit={handleSubmitResponse}
        onBack={() => {
          setCurrentView('list');
          setSelectedSurvey(null);
        }}
      />
    );
  }

  const activeCategoryTitle =
    selectedCategory === 'all' ? 'แบบสำรวจทั้งหมด' : CATEGORY_LABELS[selectedCategory] || 'แบบสำรวจ';

  return (
    <div className="space-y-5 animate-fade-in text-left">
      {/* Inline Notice Banner */}
      {notice && (
        <div
          role="status"
          className={`flex items-center justify-between gap-3 px-4 py-2.5 rounded-[10px] border text-xs font-medium ${
            notice.type === 'error'
              ? 'bg-rose-500/10 border-rose-500/25 text-rose-700 dark:text-rose-300'
              : notice.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
              : 'bg-[var(--vc-surface)] border-[var(--vc-border-strong)] text-[var(--vc-text)]'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {notice.type === 'error' ? (
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            )}
            <span className="truncate">{notice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-[11px] opacity-80 hover:opacity-100 cursor-pointer shrink-0"
          >
            ปิด
          </button>
        </div>
      )}

      {/* Workspace Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-[var(--vc-text)]">
            {activeCategoryTitle}
          </h1>
          <p className="text-xs sm:text-[13px] text-[var(--vc-text-muted)]">
            สร้าง เผยแพร่ผ่าน QR Code และวิเคราะห์ผลแบบประเมินความพึงพอใจและแบบตอบรับราชการ
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={() => fetchSurveys(true)}
            disabled={isRefreshing}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[8px] bg-[var(--vc-surface)] hover:bg-[var(--vc-surface-hover)] border border-[var(--vc-border)] hover:border-[var(--vc-border-strong)] text-xs font-medium text-[var(--vc-text-secondary)] hover:text-[var(--vc-text)] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            title="รีเฟรชข้อมูลล่าสุด"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>รีเฟรช</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setImportError(null);
              setShowImportModal(true);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[8px] bg-[var(--vc-surface)] hover:bg-[var(--vc-surface-hover)] border border-[var(--vc-border)] hover:border-[var(--vc-border-strong)] text-xs font-medium text-[var(--vc-text)] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" aria-hidden="true" />
            <span>นำเข้า Text / JSON</span>
          </button>
          <button
            type="button"
            onClick={() => setShowTemplateModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[8px] bg-[var(--vc-surface)] hover:bg-[var(--vc-surface-hover)] border border-[var(--vc-border)] hover:border-[var(--vc-border-strong)] text-xs font-medium text-[var(--vc-text)] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Layers className="w-3.5 h-3.5" aria-hidden="true" />
            <span>คลังแม่แบบ</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSelectedSurvey(null);
              setCurrentView('builder');
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[8px] bg-[var(--vc-primary-bg)] hover:bg-[var(--vc-primary-hover)] text-[var(--vc-primary-text)] text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>สร้างแบบสำรวจใหม่</span>
          </button>
        </div>
      </div>

      {/* Unified Single-Surface Hairline KPI Strip */}
      <section
        aria-label="ภาพรวมสถิติระบบแบบสำรวจ"
        className="grid grid-cols-2 lg:grid-cols-4 bg-[var(--vc-surface)] border border-[var(--vc-border)] rounded-[12px] overflow-hidden"
      >
        <div className="p-4 sm:p-5 border-b lg:border-b-0 border-r border-[var(--vc-border)] flex flex-col justify-between gap-1">
          <span className="text-xs font-medium text-[var(--vc-text-muted)]">แบบสำรวจทั้งหมด</span>
          <div className="text-2xl sm:text-[26px] font-semibold tracking-tight font-mono tabular-nums text-[var(--vc-text)] leading-tight">
            {stats.total.toLocaleString('th-TH')}
          </div>
          <span className="text-[11px] text-[var(--vc-text-muted)] font-mono tabular-nums">
            ร่าง {stats.drafts.toLocaleString('th-TH')} · พัก {stats.paused.toLocaleString('th-TH')}
          </span>
        </div>

        <div className="p-4 sm:p-5 border-b lg:border-b-0 lg:border-r border-[var(--vc-border)] flex flex-col justify-between gap-1">
          <span className="text-xs font-medium text-[var(--vc-text-muted)]">กำลังเปิดรับคำตอบ</span>
          <div className="text-2xl sm:text-[26px] font-semibold tracking-tight font-mono tabular-nums text-[var(--vc-text)] leading-tight">
            {stats.published.toLocaleString('th-TH')}
          </div>
          <span className="text-[11px] text-[var(--vc-text-muted)]">เผยแพร่ออนไลน์พร้อมสแกน QR</span>
        </div>

        <div className="p-4 sm:p-5 border-r border-[var(--vc-border)] flex flex-col justify-between gap-1">
          <span className="text-xs font-medium text-[var(--vc-text-muted)]">คำตอบที่บันทึกแล้ว</span>
          <div className="text-2xl sm:text-[26px] font-semibold tracking-tight font-mono tabular-nums text-[var(--vc-text)] leading-tight">
            {stats.totalResponses.toLocaleString('th-TH')}
          </div>
          <span className="text-[11px] text-[var(--vc-text-muted)] font-mono tabular-nums">
            เข้าชมรวม {stats.totalViews.toLocaleString('th-TH')} ครั้ง
          </span>
        </div>

        <div className="p-4 sm:p-5 flex flex-col justify-between gap-1">
          <span className="text-xs font-medium text-[var(--vc-text-muted)]">อัตราการตอบกลับเฉลี่ย</span>
          <div className="text-2xl sm:text-[26px] font-semibold tracking-tight font-mono tabular-nums text-[var(--vc-text)] leading-tight">
            {stats.responseRate}%
          </div>
          <span className="text-[11px] text-[var(--vc-text-muted)]">คำนวณจากยอดเข้าชมทั้งหมด</span>
        </div>
      </section>

      {/* Main Workspace Surface: Segmented Toolbar + Table / Grid */}
      <section className="bg-[var(--vc-surface)] border border-[var(--vc-border)] rounded-[12px] overflow-hidden">
        {/* Toolbar */}
        <div className="px-4 py-3 border-b border-[var(--vc-border)] bg-[var(--vc-surface-subtle)] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Segmented Status Tabs */}
          <div
            role="tablist"
            aria-label="กรองตามสถานะแบบสำรวจ"
            className="inline-flex items-center gap-0.5 p-0.5 bg-[var(--vc-surface)] border border-[var(--vc-border)] rounded-[8px] max-w-full overflow-x-auto"
          >
            {statusSegments.map((seg) => {
              const active = selectedStatus === seg.id;
              return (
                <button
                  key={seg.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSelectedStatus(seg.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[6px] text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--vc-primary-bg)] text-[var(--vc-primary-text)]'
                      : 'text-[var(--vc-text-muted)] hover:text-[var(--vc-text)]'
                  }`}
                >
                  <span>{seg.label}</span>
                  <span className="font-mono tabular-nums text-[11px] opacity-75">
                    {seg.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Search, Sort & View Mode */}
          <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap flex-1 lg:justify-end">
            <div className="relative flex-1 min-w-[200px] sm:max-w-[260px]">
              <Search className="w-3.5 h-3.5 text-[var(--vc-text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ค้นหาชื่อเรื่อง, หน่วยงาน..."
                aria-label="ค้นหาแบบสำรวจ"
                className="w-full h-[34px] pl-8 pr-8 rounded-[8px] bg-[var(--vc-surface)] border border-[var(--vc-border-strong)] focus:border-[var(--vc-border-hover)] text-xs text-[var(--vc-text)] placeholder:text-[var(--vc-text-muted)] outline-none transition-colors"
              />
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="ล้างคำค้นหา"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-[var(--vc-text-muted)] hover:text-[var(--vc-text)] cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              ) : (
                <kbd className="hidden sm:inline-flex items-center justify-center w-5 h-5 rounded border border-[var(--vc-border)] bg-[var(--vc-surface-subtle)] text-[10px] font-mono text-[var(--vc-text-muted)] absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none">
                  /
                </kbd>
              )}
            </div>

            <div className="relative inline-flex items-center shrink-0">
              <ArrowUpDown className="w-3.5 h-3.5 text-[var(--vc-text-muted)] absolute left-2.5 pointer-events-none" aria-hidden="true" />
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as any)}
                aria-label="เรียงลำดับ"
                className="h-[34px] pl-8 pr-3 rounded-[8px] bg-[var(--vc-surface)] border border-[var(--vc-border-strong)] text-xs font-medium text-[var(--vc-text)] outline-none cursor-pointer"
              >
                <option value="updated">แก้ไขล่าสุด</option>
                <option value="responses">ผู้ตอบมากสุด</option>
                <option value="views">ยอดเข้าชมมากสุด</option>
                <option value="title">เรียงตามชื่อ (ก-ฮ)</option>
              </select>
            </div>

            <div
              role="group"
              aria-label="รูปแบบการแสดงผล"
              className="inline-flex items-center p-0.5 rounded-[8px] bg-[var(--vc-surface)] border border-[var(--vc-border)] shrink-0"
            >
              <button
                type="button"
                onClick={() => setViewMode('table')}
                aria-pressed={viewMode === 'table'}
                className={`p-1.5 rounded-[6px] transition-colors cursor-pointer ${
                  viewMode === 'table'
                    ? 'bg-[var(--vc-primary-bg)] text-[var(--vc-primary-text)]'
                    : 'text-[var(--vc-text-muted)] hover:text-[var(--vc-text)]'
                }`}
                title="มุมมองตาราง"
              >
                <List className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                aria-pressed={viewMode === 'grid'}
                className={`p-1.5 rounded-[6px] transition-colors cursor-pointer ${
                  viewMode === 'grid'
                    ? 'bg-[var(--vc-primary-bg)] text-[var(--vc-primary-text)]'
                    : 'text-[var(--vc-text-muted)] hover:text-[var(--vc-text)]'
                }`}
                title="มุมมองการ์ด"
              >
                <Grid className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Content Area: Loading / Error / Empty / Table / Grid */}
        {isLoading ? (
          <div className="divide-y divide-[var(--vc-border)]">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="px-5 py-4 flex items-center justify-between gap-4 animate-pulse">
                <div className="space-y-2 flex-1 max-w-md">
                  <div className="h-3.5 bg-[var(--vc-surface-subtle)] rounded w-3/4" />
                  <div className="h-3 bg-[var(--vc-surface-subtle)] rounded w-1/2" />
                </div>
                <div className="hidden sm:flex items-center gap-6 shrink-0">
                  <div className="h-3.5 bg-[var(--vc-surface-subtle)] rounded w-16" />
                  <div className="h-3.5 bg-[var(--vc-surface-subtle)] rounded w-12" />
                  <div className="h-3.5 bg-[var(--vc-surface-subtle)] rounded w-20" />
                </div>
              </div>
            ))}
          </div>
        ) : loadError && surveys.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <AlertTriangle className="w-8 h-8 text-[var(--vc-text-muted)] mx-auto" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-[var(--vc-text)]">โหลดข้อมูลแบบสำรวจไม่สำเร็จ</h3>
            <p className="text-xs text-[var(--vc-text-muted)] max-w-md mx-auto">{loadError}</p>
            <button
              type="button"
              onClick={() => fetchSurveys(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[8px] bg-[var(--vc-primary-bg)] text-[var(--vc-primary-text)] text-xs font-medium cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>ลองใหม่อีกครั้ง</span>
            </button>
          </div>
        ) : filteredSurveys.length === 0 ? (
          <div className="p-12 sm:p-16 text-center space-y-3">
            <Layers className="w-8 h-8 text-[var(--vc-text-muted)] mx-auto" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-[var(--vc-text)]">
              ไม่พบแบบสำรวจที่ตรงกับเงื่อนไข
            </h3>
            <p className="text-xs text-[var(--vc-text-muted)] max-w-md mx-auto">
              ลองปรับคำค้นหา เปลี่ยนตัวกรองสถานะ หรือสร้างแบบสำรวจใหม่จากคลังแม่แบบมาตรฐาน
            </p>
            <div className="flex items-center justify-center gap-2 pt-2">
              {(searchQuery || selectedCategory !== 'all' || selectedStatus !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSelectedCategory('all');
                    setSelectedStatus('all');
                  }}
                  className="px-3.5 py-2 rounded-[8px] bg-[var(--vc-surface)] border border-[var(--vc-border-strong)] hover:bg-[var(--vc-surface-hover)] text-xs font-medium text-[var(--vc-text)] transition-colors cursor-pointer"
                >
                  ล้างตัวกรอง
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowTemplateModal(true)}
                className="px-4 py-2 rounded-[8px] bg-[var(--vc-primary-bg)] hover:bg-[var(--vc-primary-hover)] text-[var(--vc-primary-text)] text-xs font-medium transition-colors cursor-pointer"
              >
                เลือกจากคลังแม่แบบ
              </button>
            </div>
          </div>
        ) : viewMode === 'grid' ? (
          <div className="p-4 sm:p-5 bg-[var(--vc-bg)]">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredSurveys.map((survey) => (
                <SurveyCard
                  key={survey.id}
                  survey={survey}
                  onEdit={(s) => {
                    setSelectedSurvey(s);
                    setCurrentView('builder');
                  }}
                  onAnalytics={(s) => {
                    setSelectedSurvey(s);
                    fetchSurveyResponses(s.id);
                    setCurrentView('analytics');
                  }}
                  onShare={(s) => setShareSurvey(s)}
                  onPreview={(s) => {
                    setSelectedSurvey(s);
                    setCurrentView('respondent');
                  }}
                  onDuplicate={handleDuplicateSurvey}
                  onDelete={handleDeleteSurvey}
                  onStatusChange={handleStatusChange}
                  canEdit={hasPermission('surveys')}
                />
              ))}
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-[var(--vc-surface)] border-b border-[var(--vc-border)]">
                  <th className="py-2.5 px-4 text-center align-middle font-medium text-[var(--vc-text-muted)] whitespace-nowrap">
                    ชื่อแบบสำรวจ
                  </th>
                  <th className="py-2.5 px-3 text-center align-middle font-medium text-[var(--vc-text-muted)] whitespace-nowrap w-[150px]">
                    หมวดหมู่
                  </th>
                  <th className="py-2.5 px-3 text-center align-middle font-medium text-[var(--vc-text-muted)] whitespace-nowrap w-[130px]">
                    สถานะ
                  </th>
                  <th className="py-2.5 px-3 text-center align-middle font-medium text-[var(--vc-text-muted)] whitespace-nowrap w-[80px]">
                    คำถาม
                  </th>
                  <th className="py-2.5 px-3 text-center align-middle font-medium text-[var(--vc-text-muted)] whitespace-nowrap w-[85px]">
                    ผู้ตอบ
                  </th>
                  <th className="py-2.5 px-3 text-center align-middle font-medium text-[var(--vc-text-muted)] whitespace-nowrap w-[90px]">
                    ตอบกลับ
                  </th>
                  <th className="py-2.5 px-3 text-center align-middle font-medium text-[var(--vc-text-muted)] whitespace-nowrap w-[115px]">
                    วันที่สร้าง
                  </th>
                  <th className="py-2.5 px-4 text-center align-middle font-medium text-[var(--vc-text-muted)] whitespace-nowrap w-[180px]">
                    การจัดการ
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--vc-border)]">
                {filteredSurveys.map((survey) => {
                  const status = survey.settings?.status || 'draft';
                  const isPublished = status === 'published';
                  const isPaused = status === 'paused';
                  const qCount = (survey.questions || []).filter((q) => q.type !== 'section_header').length;
                  const respCount = Number(survey.responseCount || 0);
                  const viewCount = Number(survey.viewCount || 0);
                  const rate = viewCount > 0 ? Math.min(100, Math.round((respCount / viewCount) * 100)) : 0;

                  return (
                    <tr
                      key={survey.id}
                      className="hover:bg-[var(--vc-surface-hover)] transition-colors"
                    >
                      <td className="py-3 px-4 max-w-[360px]">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedSurvey(survey);
                            fetchSurveyResponses(survey.id);
                            setCurrentView('analytics');
                          }}
                          className="text-left group cursor-pointer block w-full min-w-0"
                        >
                          <div className="font-medium text-[13px] text-[var(--vc-text)] group-hover:underline truncate">
                            {survey.title}
                          </div>
                          <div className="text-[11px] text-[var(--vc-text-muted)] truncate mt-0.5">
                            {survey.settings?.linkedDocNumber ? `${survey.settings.linkedDocNumber} · ` : ''}
                            {survey.department || 'สำนักงาน ปภ. จังหวัดระยอง'}
                          </div>
                        </button>
                      </td>

                      <td className="py-3 px-3 text-center whitespace-nowrap text-[var(--vc-text-secondary)]">
                        {survey.categoryLabel || CATEGORY_LABELS[survey.category] || 'ทั่วไป'}
                      </td>

                      <td className="py-3 px-3 text-center whitespace-nowrap">
                        <span className="inline-flex items-center justify-center gap-1.5 text-[11px] font-medium text-[var(--vc-text-secondary)]">
                          <span
                            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                              isPublished ? 'bg-emerald-500' : isPaused ? 'bg-amber-500' : 'bg-zinc-400'
                            }`}
                            aria-hidden="true"
                          />
                          <span>
                            {isPublished ? 'เปิดรับคำตอบ' : isPaused ? 'พักรับคำตอบ' : status === 'archived' ? 'จัดเก็บแล้ว' : 'แบบร่าง'}
                          </span>
                        </span>
                      </td>

                      <td className="py-3 px-3 text-center font-mono tabular-nums text-[var(--vc-text)] whitespace-nowrap">
                        {qCount.toLocaleString('th-TH')}
                      </td>

                      <td className="py-3 px-3 text-center font-mono tabular-nums font-semibold text-[var(--vc-text)] whitespace-nowrap">
                        {respCount.toLocaleString('th-TH')}
                      </td>

                      <td className="py-3 px-3 text-center font-mono tabular-nums text-[var(--vc-text-secondary)] whitespace-nowrap">
                        {rate}%
                      </td>

                      <td className="py-3 px-3 text-center font-mono tabular-nums text-[11px] text-[var(--vc-text-muted)] whitespace-nowrap">
                        {formatThaiDateShort(survey.createdAt)}
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="flex items-center justify-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedSurvey(survey);
                              setCurrentView('respondent');
                            }}
                            className="p-1.5 rounded-[6px] text-[var(--vc-text-muted)] hover:text-[var(--vc-text)] hover:bg-[var(--vc-surface-subtle)] transition-colors cursor-pointer"
                            title="เปิดหน้าตอบแบบสำรวจ"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedSurvey(survey);
                              fetchSurveyResponses(survey.id);
                              setCurrentView('analytics');
                            }}
                            className="p-1.5 rounded-[6px] text-[var(--vc-text-muted)] hover:text-[var(--vc-text)] hover:bg-[var(--vc-surface-subtle)] transition-colors cursor-pointer"
                            title="ดูรายงานสถิติ"
                          >
                            <BarChart3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setShareSurvey(survey)}
                            className="p-1.5 rounded-[6px] text-[var(--vc-text-muted)] hover:text-[var(--vc-text)] hover:bg-[var(--vc-surface-subtle)] transition-colors cursor-pointer"
                            title="แชร์ลิงก์ / QR Code"
                          >
                            <Share2 className="w-3.5 h-3.5" />
                          </button>
                          {hasPermission('surveys') && (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  handleStatusChange(survey, isPublished ? 'paused' : 'published')
                                }
                                className="p-1.5 rounded-[6px] text-[var(--vc-text-muted)] hover:text-[var(--vc-text)] hover:bg-[var(--vc-surface-subtle)] transition-colors cursor-pointer"
                                title={isPublished ? 'พักรับคำตอบ' : 'เปิดเผยแพร่'}
                              >
                                {isPublished ? (
                                  <PauseCircle className="w-3.5 h-3.5" />
                                ) : (
                                  <PlayCircle className="w-3.5 h-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedSurvey(survey);
                                  setCurrentView('builder');
                                }}
                                className="p-1.5 rounded-[6px] text-[var(--vc-text-muted)] hover:text-[var(--vc-text)] hover:bg-[var(--vc-surface-subtle)] transition-colors cursor-pointer"
                                title="แก้ไขแบบสำรวจ"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDuplicateSurvey(survey)}
                                className="p-1.5 rounded-[6px] text-[var(--vc-text-muted)] hover:text-[var(--vc-text)] hover:bg-[var(--vc-surface-subtle)] transition-colors cursor-pointer"
                                title="คัดลอกแบบสำรวจ"
                              >
                                <Copy className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleExportSurveyJson(survey)}
                                className="p-1.5 rounded-[6px] text-[var(--vc-text-muted)] hover:text-[var(--vc-text)] hover:bg-[var(--vc-surface-subtle)] transition-colors cursor-pointer"
                                title="ส่งออกโครงสร้างเป็น JSON"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteSurvey(survey)}
                                className="p-1.5 rounded-[6px] text-[var(--vc-text-muted)] hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                                title="ลบแบบสำรวจ"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Footer Summary */}
        <div className="px-4 py-2.5 border-t border-[var(--vc-border)] bg-[var(--vc-surface-subtle)] flex items-center justify-between gap-3 text-[11px] text-[var(--vc-text-muted)] font-mono tabular-nums">
          <span>
            แสดง {filteredSurveys.length.toLocaleString('th-TH')} จากทั้งหมด {surveys.length.toLocaleString('th-TH')} รายการ
          </span>
          <span className="hidden sm:inline font-sans">กด / เพื่อค้นหาด่วน</span>
        </div>
      </section>

      {/* Share Modal */}
      {shareSurvey && (
        <SurveyShareModal survey={shareSurvey} onClose={() => setShareSurvey(null)} />
      )}

      {/* Template Library Modal */}
      {showTemplateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in">
          <div className="bg-[var(--vc-surface)] border border-[var(--vc-border-strong)] rounded-[12px] w-full max-w-3xl overflow-hidden flex flex-col max-h-[85vh]">
            <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--vc-border)]">
              <div className="min-w-0">
                <h3 className="font-semibold text-[15px] text-[var(--vc-text)]">
                  คลังแม่แบบแบบสำรวจมาตรฐาน
                </h3>
                <p className="text-xs text-[var(--vc-text-muted)] mt-0.5">
                  เลือกแม่แบบเพื่อเริ่มต้นสร้างและปรับแต่งได้ทันที
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowTemplateModal(false)}
                aria-label="ปิดหน้าต่าง"
                className="p-1.5 text-[var(--vc-text-muted)] hover:text-[var(--vc-text)] hover:bg-[var(--vc-surface-hover)] rounded-[6px] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto bg-[var(--vc-bg)]">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {OFFICIAL_SURVEY_TEMPLATES.map((tpl, idx) => (
                  <div
                    key={idx}
                    className="p-4 rounded-[10px] bg-[var(--vc-surface)] border border-[var(--vc-border)] hover:border-[var(--vc-border-strong)] transition-colors flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-medium text-[var(--vc-text-muted)]">
                        {tpl.categoryLabel} · <span className="font-mono tabular-nums">{tpl.questions.length}</span> ข้อคำถาม
                      </div>
                      <h4 className="text-sm font-semibold text-[var(--vc-text)] leading-snug">
                        {tpl.title}
                      </h4>
                      <p className="text-xs text-[var(--vc-text-muted)] line-clamp-2 leading-relaxed">
                        {tpl.description}
                      </p>
                    </div>

                    <div className="pt-2 border-t border-[var(--vc-border)] flex justify-end">
                      <button
                        type="button"
                        onClick={() => handleCreateFromTemplate(tpl)}
                        className="px-3.5 py-1.5 rounded-[7px] bg-[var(--vc-primary-bg)] hover:bg-[var(--vc-primary-hover)] text-[var(--vc-primary-text)] text-xs font-medium transition-colors cursor-pointer"
                      >
                        ใช้แม่แบบนี้
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Import Survey (Text / JSON) Modal */}
      {showImportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in">
          <div className="bg-[var(--vc-surface)] border border-[var(--vc-border-strong)] rounded-[12px] w-full max-w-2xl overflow-hidden flex flex-col max-h-[88vh]">
            <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--vc-border)]">
              <div>
                <h3 className="font-semibold text-[15px] text-[var(--vc-text)]">
                  สร้างแบบสำรวจด่วนจากข้อความ / นำเข้า JSON
                </h3>
                <p className="text-xs text-[var(--vc-text-muted)] mt-0.5">
                  วางข้อความคำถามตามรูปแบบ SurveyKing หรืออัปโหลดไฟล์โครงสร้าง .json
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="p-1.5 text-[var(--vc-text-muted)] hover:text-[var(--vc-text)] hover:bg-[var(--vc-surface-hover)] rounded-[6px] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto flex-1 bg-[var(--vc-bg)] text-xs">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="inline-flex items-center gap-0.5 p-0.5 bg-[var(--vc-surface)] border border-[var(--vc-border)] rounded-[8px]">
                  <button
                    type="button"
                    onClick={() => {
                      setImportMode('text');
                      setImportError(null);
                      if (!importText.trim() || importText.trim().startsWith('{')) setImportText(SURVEY_TEXT_SAMPLE);
                    }}
                    className={`px-3 py-1.5 rounded-[6px] text-xs font-medium cursor-pointer ${
                      importMode === 'text'
                        ? 'bg-[var(--vc-primary-bg)] text-[var(--vc-primary-text)]'
                        : 'text-[var(--vc-text-muted)] hover:text-[var(--vc-text)]'
                    }`}
                  >
                    ข้อความด่วน (Text)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setImportMode('json');
                      setImportError(null);
                      if (!importText.trim().startsWith('{')) setImportText('');
                    }}
                    className={`px-3 py-1.5 rounded-[6px] text-xs font-medium cursor-pointer ${
                      importMode === 'json'
                        ? 'bg-[var(--vc-primary-bg)] text-[var(--vc-primary-text)]'
                        : 'text-[var(--vc-text-muted)] hover:text-[var(--vc-text)]'
                    }`}
                  >
                    ไฟล์ JSON
                  </button>
                </div>

                {importMode === 'json' && (
                  <>
                    <input
                      ref={importFileRef}
                      type="file"
                      accept=".json,application/json"
                      className="hidden"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        setImportText(await f.text());
                        setImportError(null);
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => importFileRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[7px] bg-[var(--vc-surface)] border border-[var(--vc-border-strong)] text-xs font-medium text-[var(--vc-text)] cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>เลือกไฟล์ .json</span>
                    </button>
                  </>
                )}
              </div>

              {importMode === 'text' && (
                <div className="text-[11px] text-[var(--vc-text-muted)] bg-[var(--vc-surface)] border border-[var(--vc-border)] rounded-[8px] px-3 py-2">
                  รองรับแท็กประเภทคำถามเช่น <span className="font-mono">[single]</span>, <span className="font-mono">[multi]</span>, <span className="font-mono">[dropdown]</span>, <span className="font-mono">[rating]</span>, <span className="font-mono">[nps]</span>, <span className="font-mono">[textarea]</span> และใส่ <span className="font-mono">*</span> หน้าตัวเลือกเพื่อกำหนดเป็นเฉลยข้อสอบ
                </div>
              )}

              <textarea
                rows={13}
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                placeholder={importMode === 'json' ? 'วางเนื้อหา JSON ที่นี่หรือกดเลือกไฟล์ .json...' : 'วางข้อความคำถามที่นี่...'}
                className="w-full p-3.5 rounded-[8px] bg-[var(--vc-surface)] border border-[var(--vc-border-strong)] font-mono text-xs text-[var(--vc-text)] outline-none leading-relaxed"
              />

              {importError && (
                <div className="px-3 py-2 rounded-[8px] bg-rose-500/10 border border-rose-500/25 text-rose-600 dark:text-rose-400 text-xs">
                  {importError}
                </div>
              )}
            </div>

            <div className="px-6 py-3.5 border-t border-[var(--vc-border)] bg-[var(--vc-surface-subtle)] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="px-3.5 py-2 rounded-[8px] bg-[var(--vc-surface)] border border-[var(--vc-border-strong)] text-xs font-medium text-[var(--vc-text)] cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                onClick={handleConfirmImport}
                className="px-4 py-2 rounded-[8px] bg-[var(--vc-primary-bg)] hover:bg-[var(--vc-primary-hover)] text-[var(--vc-primary-text)] text-xs font-medium cursor-pointer"
              >
                แปลงและเปิดในตัวสร้างฟอร์ม
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
