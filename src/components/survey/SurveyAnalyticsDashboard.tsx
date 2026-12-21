import React, { useState, useMemo } from 'react';
import { 
  BarChart3, 
  PieChart, 
  FileSpreadsheet, 
  Download, 
  ArrowLeft, 
  Printer, 
  Users, 
  Clock, 
  CheckCircle2, 
  Star, 
  Eye, 
  Trash2, 
  Search, 
  Filter, 
  ChevronRight, 
  ChevronDown,
  ChevronUp,
  X,
  FileText,
  Calendar,
  Sparkles,
  Award,
  MessageSquare,
  Sliders,
  Check,
  Building2,
  Copy,
  ChevronLeft,
  ArrowUpDown,
  RefreshCw,
  AlertTriangle,
  TrendingUp,
  ThumbsUp,
  ThumbsDown,
  Trophy,
  ShieldAlert,
  ShieldCheck,
  XCircle,
  UserCheck,
  FileCheck
} from 'lucide-react';
import { 
  ResponsiveContainer, 
  BarChart, 
  Bar, 
  XAxis, 
  YAxis, 
  Tooltip, 
  PieChart as RechartsPie, 
  Pie, 
  Cell, 
  Legend 
} from 'recharts';
import { Survey, SurveyResponse, SurveyQuestion } from '../../types/survey';
import { SurveyResponseDetailModal } from './SurveyResponseDetailModal';
import { useConfirm } from '../../context/ConfirmContext';

interface SurveyAnalyticsDashboardProps {
  survey: Survey;
  responses: SurveyResponse[];
  onBack: () => void;
  onDeleteResponse?: (responseId: string) => void;
}

const COLORS = ['#18181b', '#52525b', '#71717a', '#a1a1aa', '#3f3f46', '#d4d4d8', '#27272a', '#0a0a0a'];

export const getSafeAnswers = (raw: any): Record<string, any> => {
  if (!raw) return {};
  let res = raw;
  if (typeof res === 'string') {
    try { res = JSON.parse(res); } catch (_) {}
  }
  if (typeof res === 'string') {
    try { res = JSON.parse(res); } catch (_) {}
  }
  return typeof res === 'object' && res !== null ? res : {};
};

export const SurveyAnalyticsDashboard: React.FC<SurveyAnalyticsDashboardProps> = ({
  survey,
  responses,
  onBack,
  onDeleteResponse,
}) => {
  const [responseList, setResponseList] = useState<SurveyResponse[]>(responses);
  const [searchKeyword, setSearchKeyword] = useState('');
  const [filterType, setFilterType] = useState<'all' | 'identified' | 'anonymous' | 'has_feedback'>('all');
  const [auditFilter, setAuditFilter] = useState<'all' | 'pending' | 'flagged' | 'disqualified' | 'approved' | 'rejected'>('all');
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'score_high' | 'score_low'>('newest');
  const [selectedResponse, setSelectedResponse] = useState<SurveyResponse | null>(null);
  const [expandedRows, setExpandedRows] = useState<Record<string, boolean>>({});
  const [activeTab, setActiveTab] = useState<'analytics' | 'responses' | 'ai_insights' | 'proctoring_audit'>('analytics');
  const [textSearchKeywords, setTextSearchKeywords] = useState<Record<string, string>>({});
  const { confirm } = useConfirm();
  const [insights, setInsights] = useState<any>(null);
  const [isLoadingInsights, setIsLoadingInsights] = useState(false);
  const [insightsError, setInsightsError] = useState<string | null>(null);
  const [isBatchUpdating, setIsBatchUpdating] = useState(false);
  const [analyticsNotice, setAnalyticsNotice] = useState<{ type: 'error' | 'info' | 'success'; text: string } | null>(null);

  React.useEffect(() => {
    setResponseList(responses);
  }, [responses]);

  const handleUpdateResponse = (updated: SurveyResponse) => {
    setResponseList(prev => prev.map(r => r.id === updated.id ? updated : r));
    if (selectedResponse?.id === updated.id) {
      setSelectedResponse(updated);
    }
  };

  const handleBatchApproveClean = async () => {
    const cleanPending = responseList.filter(r => !r.isDisqualified && (!r.screenSwitchCount || r.screenSwitchCount === 0) && r.reviewStatus !== 'approved');
    if (cleanPending.length === 0) {
      setAnalyticsNotice({ type: 'info', text: 'ไม่มีรายการปกติที่รอการอนุมัติ' });
      return;
    }
    const confirmed = await confirm({
      title: 'ยืนยันการอนุมัติผลแบบกลุ่ม',
      message: `ต้องการอนุมัติผลแบบสำรวจ/ข้อสอบที่ผ่านเกณฑ์ความโปร่งใสทั้งหมด (${cleanPending.length} รายการ) ใช่หรือไม่?`,
      type: 'info',
      confirmText: 'อนุมัติทั้งหมด',
      cancelText: 'ยกเลิก'
    });
    if (!confirmed) {
      return;
    }
    setAnalyticsNotice(null);

    setIsBatchUpdating(true);
    try {
      const res = await fetch(`/api/surveys/${survey.id}/responses/batch-approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reviewerNote: 'อนุมัติอัตโนมัติ (ผ่านเกณฑ์ความโปร่งใส ไม่พบประวัติการสลับหน้าจอ)',
          reviewedBy: 'ผู้ดูแลระบบ (Survey Admin)'
        })
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const reviewedAt = data.reviewedAt || new Date().toISOString();
      const reviewedBy = data.reviewedBy || 'ผู้ดูแลระบบ (Survey Admin)';
      const reviewerNote = data.reviewerNote || 'อนุมัติอัตโนมัติ (ผ่านเกณฑ์ความโปร่งใส ไม่พบประวัติการสลับหน้าจอ)';
      setResponseList(prev => prev.map(r => {
        if (!r.isDisqualified && (!r.screenSwitchCount || r.screenSwitchCount === 0) && r.reviewStatus !== 'approved') {
          return {
            ...r,
            reviewStatus: 'approved',
            reviewerNote,
            reviewedBy,
            reviewedAt
          };
        }
        return r;
      }));
      setAnalyticsNotice({ type: 'success', text: `อนุมัติผลแบบกลุ่มเรียบร้อยแล้ว ${data.affectedRows || cleanPending.length} รายการ` });
    } catch (err) {
      console.error('Batch approve failed:', err);
      setAnalyticsNotice({ type: 'error', text: 'ไม่สามารถอนุมัติแบบกลุ่มลงฐานข้อมูลได้ กรุณาลองใหม่อีกครั้ง' });
    } finally {
      setIsBatchUpdating(false);
    }
  };

  const fetchAiInsights = async () => {
    setIsLoadingInsights(true);
    setInsightsError(null);
    try {
      const res = await fetch(`/api/surveys/${survey.id}/ai-insights`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'ไม่สามารถวิเคราะห์ข้อมูลด้วย AI ได้');
      }
      setInsights(data.insights);
    } catch (err: any) {
      setInsightsError(err.message || 'เกิดข้อผิดพลาดในการเชื่อมต่อ AI');
    } finally {
      setIsLoadingInsights(false);
    }
  };

  // Proctoring & Audit metrics
  const proctoringStats = useMemo(() => {
    let disqualifiedCount = 0;
    let totalSwitches = 0;
    let flaggedRespondents = 0;
    let pendingReviewCount = 0;
    let approvedCount = 0;
    let rejectedCount = 0;

    responseList.forEach(r => {
      if (r.isDisqualified) disqualifiedCount++;
      const switches = r.screenSwitchCount || 0;
      totalSwitches += switches;
      if (switches > 0) flaggedRespondents++;

      const status = r.reviewStatus || 'pending';
      if (status === 'approved') approvedCount++;
      else if (status === 'rejected') rejectedCount++;
      else pendingReviewCount++;
    });

    return {
      disqualifiedCount,
      totalSwitches,
      flaggedRespondents,
      pendingReviewCount,
      approvedCount,
      rejectedCount,
      cleanSubmissions: Math.max(0, responseList.length - flaggedRespondents - disqualifiedCount)
    };
  }, [responseList]);

  // Exam metrics (if isExamMode)
  const examStats = useMemo(() => {
    if (!survey.settings?.isExamMode || responseList.length === 0) return null;
    let totalScoreSum = 0;
    let passCount = 0;
    const passingScore = survey.settings.passingScore || 70;

    let maxPossibleScore = 0;
    survey.questions.forEach(q => {
      if (q.points) maxPossibleScore += q.points;
    });
    if (maxPossibleScore === 0) maxPossibleScore = 100;

    responseList.forEach(r => {
      const safeAns = getSafeAnswers(r.answers);
      let rScore = 0;
      survey.questions.forEach(q => {
        if (q.correctOptionId && q.points) {
          const userAns = safeAns[q.id];
          const correctOpt = q.options?.find(o => o.id === q.correctOptionId);
          if (correctOpt && (userAns === correctOpt.text || userAns === correctOpt.id)) {
            rScore += q.points;
          }
        }
      });
      const pct = Math.round((rScore / maxPossibleScore) * 100);
      totalScoreSum += pct;
      if (pct >= passingScore) passCount++;
    });

    const avgExamScore = Math.round(totalScoreSum / responseList.length);
    const passRate = Math.round((passCount / responseList.length) * 100);
    return { avgExamScore, passRate, passCount, total: responseList.length };
  }, [survey.settings, survey.questions, responseList]);

  // Calculate personal score for any response
  const computeResponseScore = (r: SurveyResponse) => {
    let scoreSum = 0;
    let scoreCount = 0;
    const safeAnsMap = getSafeAnswers(r.answers);

    survey.questions.forEach(q => {
      const ans = safeAnsMap[q.id];
      if (ans === undefined || ans === null) return;

      if (q.type === 'rating_stars' && typeof ans === 'number') {
        scoreSum += (ans / (q.maxScore || 5)) * 100;
        scoreCount++;
      } else if (q.type === 'slider_score' && typeof ans === 'number') {
        const max = q.maxScore || 10;
        const min = q.minScore || 0;
        scoreSum += ((ans - min) / (max - min)) * 100;
        scoreCount++;
      } else if (q.type === 'matrix_rating' && typeof ans === 'object') {
        Object.values(ans).forEach((val: any) => {
          if (typeof val === 'number') {
            scoreSum += (val / 5) * 100;
            scoreCount++;
          }
        });
      }
    });

    if (scoreCount === 0) return null;
    const avgPercent = Math.round(scoreSum / scoreCount);
    const avgScoreOutOf5 = (avgPercent / 20).toFixed(2);
    return { avgPercent, avgScoreOutOf5 };
  };

  // Summary Metrics
  const totalResponses = responseList.length;
  const avgTimeSeconds = useMemo(() => {
    if (totalResponses === 0) return 0;
    const sum = responseList.reduce((acc, r) => acc + (r.timeSpentSeconds || 60), 0);
    return Math.round(sum / totalResponses);
  }, [responseList, totalResponses]);

  // Overall CSAT Score
  const avgSatisfactionScore = useMemo(() => {
    if (totalResponses === 0) return 0;
    let totalScoreSum = 0;
    let totalScoreCount = 0;

    responseList.forEach(r => {
      const safeAns = getSafeAnswers(r.answers);
      survey.questions.forEach(q => {
        const ans = safeAns[q.id];
        if (ans !== undefined && ans !== null) {
          if (q.type === 'rating_stars' && typeof ans === 'number') {
            totalScoreSum += (ans / (q.maxScore || 5)) * 100;
            totalScoreCount++;
          } else if (q.type === 'slider_score' && typeof ans === 'number') {
            const max = q.maxScore || 10;
            const min = q.minScore || 0;
            totalScoreSum += ((ans - min) / (max - min)) * 100;
            totalScoreCount++;
          } else if (q.type === 'matrix_rating' && typeof ans === 'object') {
            Object.values(ans).forEach((val: any) => {
              if (typeof val === 'number') {
                totalScoreSum += (val / 5) * 100;
                totalScoreCount++;
              }
            });
          }
        }
      });
    });

    if (totalScoreCount === 0) return 100;
    return Math.round((totalScoreSum / totalScoreCount) * 10) / 10;
  }, [responseList, survey.questions, totalResponses]);

  // Filtered & Sorted responses
  const processedResponses = useMemo(() => {
    let list = [...responseList];

    // Audit filter
    if (auditFilter === 'pending') {
      list = list.filter(r => (r.reviewStatus || 'pending') === 'pending');
    } else if (auditFilter === 'flagged') {
      list = list.filter(r => (r.screenSwitchCount || 0) > 0);
    } else if (auditFilter === 'disqualified') {
      list = list.filter(r => r.isDisqualified);
    } else if (auditFilter === 'approved') {
      list = list.filter(r => r.reviewStatus === 'approved');
    } else if (auditFilter === 'rejected') {
      list = list.filter(r => r.reviewStatus === 'rejected');
    }

    // Filter type
    if (filterType === 'identified') {
      list = list.filter(r => !!r.respondentName && r.respondentName.trim() !== '');
    } else if (filterType === 'anonymous') {
      list = list.filter(r => !r.respondentName || r.respondentName.trim() === '');
    } else if (filterType === 'has_feedback') {
      list = list.filter(r => {
        const safeAns = getSafeAnswers(r.answers);
        return survey.questions.some(q => {
          if (q.type === 'text_short' || q.type === 'text_long') {
            const txt = safeAns[q.id];
            return typeof txt === 'string' && txt.trim() !== '';
          }
          return false;
        });
      });
    }

    // Keyword search
    if (searchKeyword.trim()) {
      const kw = searchKeyword.toLowerCase();
      list = list.filter(r => {
        const nameMatch = (r.respondentName || '').toLowerCase().includes(kw);
        const deptMatch = (r.respondentDepartment || '').toLowerCase().includes(kw);
        const ansMatch = JSON.stringify(getSafeAnswers(r.answers)).toLowerCase().includes(kw);
        return nameMatch || deptMatch || ansMatch;
      });
    }

    // Sort
    list.sort((a, b) => {
      if (sortBy === 'newest') {
        return new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime();
      }
      if (sortBy === 'oldest') {
        return new Date(a.submittedAt).getTime() - new Date(b.submittedAt).getTime();
      }
      if (sortBy === 'score_high' || sortBy === 'score_low') {
        const scoreA = computeResponseScore(a)?.avgPercent ?? 0;
        const scoreB = computeResponseScore(b)?.avgPercent ?? 0;
        return sortBy === 'score_high' ? scoreB - scoreA : scoreA - scoreB;
      }
      return 0;
    });

    return list;
  }, [responseList, auditFilter, searchKeyword, filterType, sortBy, survey.questions]);

  const isRsvpForm = survey.settings?.isRsvpForm || survey.category === 'rsvp_acknowledgment';

  // Toggle inline row accordion
  const toggleRowAccordion = (id: string) => {
    setExpandedRows(prev => ({ ...prev, [id]: !prev[id] }));
  };

  // Export to Excel with clean formatted Thai columns
  const handleExportExcel = () => {
    if (responseList.length === 0) {
      setAnalyticsNotice({ type: 'info', text: 'ยังไม่มีข้อมูลคำตอบสำหรับการส่งออก' });
      return;
    }

    const exportRows = responseList.map((r, idx) => {
      const safeAns = getSafeAnswers(r.answers);
      const scoreObj = computeResponseScore(r);
      const rowData: Record<string, any> = {
        'ลำดับ': idx + 1,
        'รหัสคำตอบ': r.id,
        'วันที่ส่ง': new Date(r.submittedAt).toLocaleString('th-TH'),
        'ผู้ตอบ': r.respondentName || 'ไม่ระบุตัวตน (นิรนาม)',
        'ตำแหน่ง': r.respondentPosition || '-',
        'หน่วยงาน/สังกัด': r.respondentDepartment || 'ประชาชน / ทั่วไป',
        'เวลาที่ใช้ (วินาที)': r.timeSpentSeconds || '-',
        'คะแนนประเมินรวม (%)': scoreObj ? `${scoreObj.avgPercent}%` : '-',
        'คะแนนเฉลี่ย (เต็ม 5)': scoreObj ? scoreObj.avgScoreOutOf5 : '-',
        'สถานะตรวจทาน': r.reviewStatus === 'approved' ? 'อนุมัติแล้ว' : r.reviewStatus === 'rejected' ? 'ไม่อนุมัติ' : 'รอตรวจทาน',
        'หมายเหตุผู้ตรวจทาน': r.reviewerNote || '-',
        'สลับหน้าจอ (ครั้ง)': r.screenSwitchCount || 0,
        'ถูกตัดสิทธิ์': r.isDisqualified ? 'ใช่' : 'ไม่ใช่'
      };

      survey.questions.forEach((q, qIdx) => {
        if (q.type === 'section_header') return;

        const ans = safeAns[q.id];
        const otherAns = safeAns[`${q.id}_other_text`];

        if (q.type === 'matrix_rating' && q.matrixRows) {
          q.matrixRows.forEach((mRow, mIdx) => {
            const colKey = `ข้อ ${qIdx + 1}.${mIdx + 1}: ${mRow.text}`;
            const rowVal = typeof ans === 'object' && ans ? (ans as Record<string, number>)[mRow.id] : null;
            rowData[colKey] = rowVal !== undefined && rowVal !== null ? rowVal : '-';
          });
        } else if (q.type === 'multiple_choice') {
          const colKey = `ข้อ ${qIdx + 1}: ${q.title}`;
          let valStr = Array.isArray(ans) ? ans.join(', ') : (ans || '-');
          if (otherAns) valStr += ` (อื่นๆ: ${otherAns})`;
          rowData[colKey] = valStr;
        } else if (q.type === 'rating_stars') {
          const colKey = `ข้อ ${qIdx + 1}: ${q.title}`;
          rowData[colKey] = ans !== undefined ? `${ans} ดาว` : '-';
        } else if (q.type === 'slider_score') {
          const colKey = `ข้อ ${qIdx + 1}: ${q.title}`;
          rowData[colKey] = ans !== undefined ? `${ans} คะแนน` : '-';
        } else if (q.type === 'signature') {
          const colKey = `ข้อ ${qIdx + 1}: ${q.title}`;
          rowData[colKey] = ans ? 'มีลายมือชื่อรับรอง' : 'ไม่มี';
        } else {
          const colKey = `ข้อ ${qIdx + 1}: ${q.title}`;
          let valStr = ans !== undefined && ans !== null ? String(ans) : '-';
          if (otherAns) valStr += ` (อื่นๆ: ${otherAns})`;
          rowData[colKey] = valStr;
        }
      });

      return rowData;
    });

    const headers = Array.from(new Set(exportRows.flatMap(row => Object.keys(row))));
    const escapeCsvValue = (val: any) => {
      if (val === null || val === undefined) return '""';
      const str = String(val).replace(/"/g, '""');
      return `"${str}"`;
    };

    const csvLines = [
      headers.map(escapeCsvValue).join(','),
      ...exportRows.map(row => headers.map(h => escapeCsvValue(row[h] ?? '')).join(','))
    ].join('\r\n');

    const blob = new Blob(['\uFEFF' + csvLines], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `survey-results-${survey.id}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handlePrintReport = () => {
    window.print();
  };

  // Helper for qualitative Likert scale interpretation (มาตรฐาน ก.พ.ร.)
  const getLikertQualitativeLabel = (mean: number) => {
    if (mean >= 4.51) return { text: 'มากที่สุด (Very High)', color: 'text-emerald-600 bg-emerald-500/10' };
    if (mean >= 3.51) return { text: 'มาก (High)', color: 'text-teal-600 bg-teal-500/10' };
    if (mean >= 2.51) return { text: 'ปานกลาง (Moderate)', color: 'text-amber-600 bg-amber-500/10' };
    if (mean >= 1.51) return { text: 'น้อย (Low)', color: 'text-orange-600 bg-orange-500/10' };
    return { text: 'น้อยที่สุด (Very Low)', color: 'text-rose-600 bg-rose-500/10' };
  };

  return (
    <div className="space-y-6 animate-fade-in text-left">
      {analyticsNotice && (
        <div
          role="status"
          className={`flex items-center justify-between gap-3 px-4 py-2.5 rounded-lg border text-xs font-medium ${
            analyticsNotice.type === 'error'
              ? 'bg-rose-500/10 border-rose-500/30 text-rose-600 dark:text-rose-400'
              : analyticsNotice.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
              : 'bg-[var(--vc-surface)] border-[var(--vc-border-strong)] text-[var(--vc-text)]'
          }`}
        >
          <span>{analyticsNotice.text}</span>
          <button type="button" onClick={() => setAnalyticsNotice(null)} className="underline text-[11px] cursor-pointer">ปิด</button>
        </div>
      )}

      {/* Top Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 p-5 rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)]">
        <div className="flex items-center gap-3">
          <button
            onClick={onBack}
            className="p-2 rounded-lg bg-[var(--bg-secondary)] hover:bg-[var(--bg-elevated)] border border-[var(--border-light)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
            title="ย้อนกลับ"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg sm:text-xl font-semibold tracking-tight text-[var(--text-primary)]">
                สถิติและรายงานผลแบบสำรวจ (Survey Analytics)
              </h2>
              <span className="px-2.5 py-0.5 rounded-md text-[10px] font-semibold bg-[var(--bg-secondary)] text-[var(--text-primary)] border border-[var(--border-light)] whitespace-nowrap shrink-0">
                {survey.categoryLabel || 'ความพึงพอใจ'}
              </span>
            </div>
            <p className="text-xs text-[var(--text-muted)] mt-0.5 truncate max-w-xl">
              {survey.title}
            </p>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-2">
          <button
            onClick={handleExportExcel}
            className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[var(--primary-color)] hover:opacity-90 text-[var(--primary-foreground)] font-semibold text-xs transition-opacity cursor-pointer whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>ส่งออก Excel / CSV</span>
          </button>
          <button
            onClick={handlePrintReport}
            className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[var(--bg-secondary)] hover:bg-[var(--bg-elevated)] border border-[var(--border-light)] text-[var(--text-primary)] font-semibold text-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Printer className="w-4 h-4" />
            <span>พิมพ์รายงานสรุป</span>
          </button>
        </div>
      </div>

      {/* Unified Hairline KPI Overview Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 bg-[var(--vc-surface)] border border-[var(--vc-border)] rounded-[12px] overflow-hidden">
        <div className="p-4 sm:p-5 border-b lg:border-b-0 border-r border-[var(--vc-border)]">
          <span className="text-xs font-medium text-[var(--vc-text-muted)] block">ผู้ตอบทั้งหมด</span>
          <div className="text-2xl font-mono tabular-nums font-semibold text-[var(--vc-text)] mt-1.5 leading-tight">
            {totalResponses.toLocaleString('th-TH')} <span className="text-xs font-sans font-normal text-[var(--vc-text-muted)]">ชุด</span>
          </div>
        </div>

        <div className="p-4 sm:p-5 border-b lg:border-b-0 lg:border-r border-[var(--vc-border)]">
          <span className="text-xs font-medium text-[var(--vc-text-muted)] block">ความพึงพอใจเฉลี่ย (CSAT)</span>
          <div className="text-2xl font-mono tabular-nums font-semibold text-[var(--vc-text)] mt-1.5 leading-tight">
            {avgSatisfactionScore}%
          </div>
        </div>

        <div className="p-4 sm:p-5 border-r border-[var(--vc-border)]">
          <span className="text-xs font-medium text-[var(--vc-text-muted)] block">เวลาเฉลี่ยในการตอบ</span>
          <div className="text-2xl font-mono tabular-nums font-semibold text-[var(--vc-text)] mt-1.5 leading-tight">
            {Math.floor(avgTimeSeconds / 60)}:{(avgTimeSeconds % 60).toString().padStart(2, '0')}{' '}
            <span className="text-xs font-sans font-normal text-[var(--vc-text-muted)]">นาที</span>
          </div>
        </div>

        <div className="p-4 sm:p-5">
          <span className="text-xs font-medium text-[var(--vc-text-muted)] block">จำนวนข้อคำถาม</span>
          <div className="text-2xl font-mono tabular-nums font-semibold text-[var(--vc-text)] mt-1.5 leading-tight">
            {survey.questions.filter(q => q.type !== 'section_header').length.toLocaleString('th-TH')}{' '}
            <span className="text-xs font-sans font-normal text-[var(--vc-text-muted)]">ข้อ</span>
          </div>
        </div>
      </div>

      {/* Enterprise Exam Mode KPI Overview (if Exam Mode) */}
      {examStats && (
        <div className="p-4 sm:p-5 rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)]">
          <div className="flex items-center gap-2 mb-3">
            <Trophy className="w-5 h-5 text-[var(--text-primary)]" />
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              สถิติการสอบประเมินความรู้ (Exam Mode Analytics)
            </h3>
            <span className="px-2 py-0.5 rounded-md bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)] text-[10px] font-mono tabular-nums font-semibold">
              เกณฑ์ผ่าน {survey.settings?.passingScore || 70}%
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)]">
              <span className="text-[11px] font-medium text-[var(--text-muted)] block">อัตราสอบผ่าน (Pass Rate)</span>
              <div className="text-xl font-bold text-emerald-600 font-mono tabular-nums mt-1">
                {examStats.passRate}%
              </div>
              <span className="text-[10px] text-[var(--text-muted)] font-mono tabular-nums">ผ่าน {examStats.passCount} จาก {examStats.total} คน</span>
            </div>
            <div className="p-3 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)]">
              <span className="text-[11px] font-medium text-[var(--text-muted)] block">คะแนนสอบเฉลี่ย</span>
              <div className="text-xl font-bold text-[var(--text-primary)] font-mono tabular-nums mt-1">
                {examStats.avgExamScore}%
              </div>
              <span className="text-[10px] text-[var(--text-muted)]">คำนวณจากทุกชุดคำตอบ</span>
            </div>
            <div className="p-3 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)]">
              <span className="text-[11px] font-medium text-[var(--text-muted)] block">ผู้สอบไม่ผ่านเกณฑ์</span>
              <div className="text-xl font-bold text-rose-600 font-mono tabular-nums mt-1">
                {examStats.total - examStats.passCount} คน
              </div>
              <span className="text-[10px] text-[var(--text-muted)] font-mono tabular-nums">({100 - examStats.passRate}%)</span>
            </div>
            <div className="p-3 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)]">
              <span className="text-[11px] font-medium text-[var(--text-muted)] block">เกียรติบัตร (E-Certificate)</span>
              <div className="text-sm font-semibold text-[var(--text-primary)] mt-1.5 flex items-center gap-1">
                <Award className="w-4 h-4" />
                <span>{survey.settings?.certificateOnPass ? 'เปิดใช้งาน' : 'ปิดใช้งาน'}</span>
              </div>
              <span className="text-[10px] text-[var(--text-muted)]">ออกให้เมื่อสอบผ่าน</span>
            </div>
          </div>
        </div>
      )}

      {/* Sub-tab Navigation */}
      <div className="flex border-b border-[var(--border-light)] gap-2 overflow-x-auto">
        <button
          onClick={() => setActiveTab('analytics')}
          className={`flex items-center gap-2 pb-3 px-4 text-xs font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            activeTab === 'analytics'
              ? 'border-[var(--primary-color)] text-[var(--text-primary)]'
              : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <BarChart3 className="w-4 h-4" /> แดชบอร์ดสรุปรายข้อ (Question Breakdown)
        </button>
        <button
          onClick={() => setActiveTab('responses')}
          className={`flex items-center gap-2 pb-3 px-4 text-xs font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            activeTab === 'responses'
              ? 'border-[var(--primary-color)] text-[var(--text-primary)]'
              : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <FileText className="w-4 h-4" /> ตารางรายการคำตอบทั้งหมด (<span className="font-mono tabular-nums">{responses.length}</span>)
        </button>
        <button
          onClick={() => {
            setActiveTab('ai_insights');
            if (!insights && !isLoadingInsights && responses.length > 0) {
              fetchAiInsights();
            }
          }}
          className={`flex items-center gap-2 pb-3 px-4 text-xs font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            activeTab === 'ai_insights'
              ? 'border-[var(--primary-color)] text-[var(--text-primary)]'
              : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Sparkles className="w-4 h-4" /> วิเคราะห์เชิงลึก AI (Gemini AI Insights)
        </button>
        <button
          onClick={() => setActiveTab('proctoring_audit')}
          className={`flex items-center gap-2 pb-3 px-4 text-xs font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            activeTab === 'proctoring_audit'
              ? 'border-[var(--primary-color)] text-[var(--text-primary)]'
              : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <ShieldAlert className="w-4 h-4 text-rose-500" /> ตรวจสอบความโปร่งใส & อนุมัติผล (Audit & Proctoring)
          {proctoringStats.pendingReviewCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-md text-[10px] font-mono tabular-nums bg-rose-500 text-white font-semibold">
              {proctoringStats.pendingReviewCount}
            </span>
          )}
        </button>
      </div>

      {/* ----------------- TAB 1: Analytics Breakdown ----------------- */}
      {activeTab === 'analytics' && (
        <div className="space-y-6">
          {totalResponses === 0 ? (
            <div className="p-12 rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)] text-center space-y-3">
              <Users className="w-12 h-12 text-[var(--text-muted)] mx-auto" />
              <h3 className="text-base font-semibold text-[var(--text-primary)]">
                ยังไม่มีข้อมูลคำตอบแบบสำรวจ
              </h3>
              <p className="text-xs text-[var(--text-muted)] max-w-sm mx-auto">
                แชร์ลิงก์หรือสแกน QR Code เพื่อให้ผู้รับบริการหรือเจ้าหน้าที่เริ่มตอบแบบสำรวจ
              </p>
            </div>
          ) : (
            survey.questions.map((q, qIndex) => {
              if (q.type === 'section_header') return null;

              // 1. Single / Multiple Choice / Dropdown
              if (q.type === 'single_choice' || q.type === 'multiple_choice' || q.type === 'dropdown') {
                const countMap: Record<string, number> = {};
                q.options?.forEach(opt => { countMap[opt.text] = 0; });

                let answeredUsers = 0;
                responseList.forEach(r => {
                  const ans = getSafeAnswers(r.answers)[q.id];
                  if (ans !== undefined && ans !== null && ans !== '') {
                    answeredUsers++;
                    if (Array.isArray(ans)) {
                      ans.forEach(item => { countMap[item] = (countMap[item] || 0) + 1; });
                    } else if (typeof ans === 'string') {
                      countMap[ans] = (countMap[ans] || 0) + 1;
                    }
                  }
                });

                const chartData = Object.entries(countMap).map(([name, value]) => ({
                  name,
                  value,
                  percent: totalResponses > 0 ? Math.round((value / totalResponses) * 100) : 0
                }));

                return (
                  <div key={q.id} className="p-6 rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)] space-y-4">
                    <div className="flex flex-wrap items-center justify-between border-b border-[var(--border-light)] pb-3 gap-2">
                      <div>
                        <span className="text-xs font-semibold text-[var(--text-muted)] block mb-0.5">ข้อที่ {qIndex + 1} · {q.type === 'multiple_choice' ? 'เลือกได้หลายข้อ' : 'เลือกตอบข้อเดียว'}</span>
                        <h4 className="text-sm sm:text-base font-semibold text-[var(--text-primary)]">
                          {q.title}
                        </h4>
                      </div>
                      <span className="text-xs px-2.5 py-1 rounded-md bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)] font-mono tabular-nums font-semibold">
                        ตอบแล้ว {answeredUsers} / {totalResponses} คน
                      </span>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-center">
                      <div className="space-y-3">
                        {chartData.map((item, i) => (
                          <div key={i} className="space-y-1">
                            <div className="flex justify-between text-xs font-medium">
                              <span className="text-[var(--text-primary)] truncate max-w-[280px] font-semibold">{item.name}</span>
                              <span className="font-mono tabular-nums font-semibold text-[var(--text-secondary)]">{item.value} คน ({item.percent}%)</span>
                            </div>
                            <div className="w-full bg-[var(--bg-secondary)] h-2.5 rounded-full overflow-hidden border border-[var(--border-light)]">
                              <div 
                                className="h-full rounded-full transition-all"
                                style={{ width: `${item.percent}%`, backgroundColor: COLORS[i % COLORS.length] }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>

                      <div className="h-56 w-full flex items-center justify-center">
                        <ResponsiveContainer width="100%" height="100%">
                          <RechartsPie>
                            <Pie
                              data={chartData}
                              dataKey="value"
                              nameKey="name"
                              cx="50%"
                              cy="50%"
                              outerRadius={75}
                              innerRadius={35}
                              paddingAngle={3}
                            >
                              {chartData.map((_, index) => (
                                <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                              ))}
                            </Pie>
                            <Tooltip />
                          </RechartsPie>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  </div>
                );
              }

              // 2. Matrix Rating (Likert 1-5 Scale) with Complete Statistical Summary
              if (q.type === 'matrix_rating') {
                const matrixStats = q.matrixRows?.map(row => {
                  let scoreSum = 0;
                  let count = 0;
                  const dist: Record<number, number> = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
                  const scoresList: number[] = [];

                  responseList.forEach(r => {
                    const rowVal = (getSafeAnswers(r.answers)[q.id] || {})[row.id];
                    if (typeof rowVal === 'number' && rowVal >= 1 && rowVal <= 5) {
                      scoreSum += rowVal;
                      count++;
                      dist[rowVal] = (dist[rowVal] || 0) + 1;
                      scoresList.push(rowVal);
                    }
                  });

                  const mean = count > 0 ? scoreSum / count : 0;
                  
                  // Calculate SD
                  let variance = 0;
                  if (count > 1) {
                    variance = scoresList.reduce((acc, s) => acc + Math.pow(s - mean, 2), 0) / (count - 1);
                  }
                  const sd = Math.sqrt(variance);

                  return {
                    rowId: row.id,
                    name: row.text,
                    mean: Number(mean.toFixed(2)),
                    sd: Number(sd.toFixed(2)),
                    count,
                    dist
                  };
                });

                // Compute overall matrix average
                const overallMatrixMean = matrixStats && matrixStats.length > 0 
                  ? (matrixStats.reduce((acc, m) => acc + m.mean, 0) / matrixStats.length).toFixed(2)
                  : '0.00';
                const overallQualitative = getLikertQualitativeLabel(Number(overallMatrixMean));

                return (
                  <div key={q.id} className="p-6 rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)] space-y-5">
                    <div className="flex flex-wrap items-center justify-between border-b border-[var(--border-light)] pb-3 gap-2">
                      <div>
                        <span className="text-xs font-semibold text-[var(--text-muted)] block mb-0.5">
                          ข้อที่ {qIndex + 1} · ตารางประเมินระดับความพึงพอใจ 5 ระดับ
                        </span>
                        <h4 className="text-sm sm:text-base font-semibold text-[var(--text-primary)]">
                          {q.title}
                        </h4>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-[var(--text-muted)]">คะแนนเฉลี่ยรวม:</span>
                        <span className="text-sm font-bold text-emerald-600 dark:text-emerald-400 font-mono tabular-nums">
                          {overallMatrixMean} / 5.00
                        </span>
                        <span className={`px-2.5 py-0.5 rounded-md text-[10px] font-semibold ${overallQualitative.color}`}>
                          {overallQualitative.text}
                        </span>
                      </div>
                    </div>

                    <div className="space-y-4">
                      {matrixStats?.map((rowStat, rIdx) => {
                        const qual = getLikertQualitativeLabel(rowStat.mean);

                        return (
                          <div key={rIdx} className="p-4 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] space-y-3">
                            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
                              <div className="flex items-start gap-2">
                                <span className="text-xs font-semibold text-[var(--text-muted)] font-mono tabular-nums">{rIdx + 1}.</span>
                                <span className="text-xs sm:text-sm font-semibold text-[var(--text-primary)]">{rowStat.name}</span>
                              </div>
                              <div className="flex items-center gap-3 self-end sm:self-auto">
                                <div className="text-right">
                                  <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400 font-mono tabular-nums">
                                    Mean = {rowStat.mean.toFixed(2)} (S.D. = {rowStat.sd.toFixed(2)})
                                  </span>
                                </div>
                                <span className={`px-2 py-0.5 rounded-md text-[10px] font-semibold ${qual.color}`}>
                                  {qual.text}
                                </span>
                              </div>
                            </div>

                            {/* Level Distribution Bar */}
                            <div className="grid grid-cols-5 gap-1.5 pt-1">
                              {[5, 4, 3, 2, 1].map(lvl => {
                                const cnt = rowStat.dist[lvl] || 0;
                                const pct = rowStat.count > 0 ? Math.round((cnt / rowStat.count) * 100) : 0;
                                const lvlLabel = lvl === 5 ? 'มากที่สุด' : lvl === 4 ? 'มาก' : lvl === 3 ? 'ปานกลาง' : lvl === 2 ? 'น้อย' : 'น้อยที่สุด';
                                return (
                                  <div key={lvl} className="p-2 rounded-lg bg-[var(--bg-card)] border border-[var(--border-light)] text-center space-y-1">
                                    <span className="text-[10px] text-[var(--text-muted)] block truncate">{lvl} ({lvlLabel})</span>
                                    <span className="text-xs font-bold text-[var(--text-primary)] block font-mono tabular-nums">{cnt} คน</span>
                                    <div className="w-full bg-[var(--bg-secondary)] h-1.5 rounded-full overflow-hidden">
                                      <div className="h-full bg-[var(--primary-color)] rounded-full" style={{ width: `${pct}%` }} />
                                    </div>
                                    <span className="text-[9px] text-[var(--text-muted)] block font-mono tabular-nums">{pct}%</span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              }

              // 3. Rating Stars
              if (q.type === 'rating_stars') {
                const starDist: Record<number, number> = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
                let totalScore = 0;
                let count = 0;

                responseList.forEach(r => {
                  const val = getSafeAnswers(r.answers)[q.id];
                  if (typeof val === 'number') {
                    totalScore += val;
                    count++;
                    starDist[val] = (starDist[val] || 0) + 1;
                  }
                });

                const avgStars = count > 0 ? (totalScore / count).toFixed(2) : '0.00';

                return (
                  <div key={q.id} className="p-6 rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)] space-y-4">
                    <div className="flex items-center justify-between border-b border-[var(--border-light)] pb-3">
                      <div>
                        <span className="text-xs font-semibold text-[var(--text-muted)] block mb-0.5">ข้อที่ {qIndex + 1} · การให้คะแนนดาว</span>
                        <h4 className="text-sm sm:text-base font-semibold text-[var(--text-primary)]">{q.title}</h4>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Star className="w-4 h-4 text-amber-400 fill-amber-400" />
                        <span className="text-base font-bold text-amber-600 font-mono tabular-nums">
                          {avgStars} / 5.00 ดาว
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-5 gap-2">
                      {[5, 4, 3, 2, 1].map(star => {
                        const cnt = starDist[star] || 0;
                        const pct = count > 0 ? Math.round((cnt / count) * 100) : 0;
                        return (
                          <div key={star} className="p-3 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-center space-y-1">
                            <span className="text-xs font-semibold text-amber-500 block font-mono tabular-nums">{star} ดาว</span>
                            <span className="text-sm font-bold text-[var(--text-primary)] block font-mono tabular-nums">{cnt} คน</span>
                            <div className="w-full bg-[var(--bg-elevated)] h-2 rounded-full overflow-hidden">
                              <div className="h-full bg-amber-500 rounded-full" style={{ width: `${pct}%` }} />
                            </div>
                            <span className="text-[10px] text-[var(--text-muted)] font-mono tabular-nums">{pct}%</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              }

              // 4. Slider Score
              if (q.type === 'slider_score') {
                let scoreSum = 0;
                let count = 0;
                responseList.forEach(r => {
                  const val = getSafeAnswers(r.answers)[q.id];
                  if (typeof val === 'number') {
                    scoreSum += val;
                    count++;
                  }
                });

                const avgScore = count > 0 ? (scoreSum / count).toFixed(1) : '0';

                return (
                  <div key={q.id} className="p-6 rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)] space-y-4">
                    <div className="flex items-center justify-between border-b border-[var(--border-light)] pb-3">
                      <div>
                        <span className="text-xs font-semibold text-[var(--text-muted)] block mb-0.5">ข้อที่ {qIndex + 1} · แถบวัดคะแนน</span>
                        <h4 className="text-sm sm:text-base font-semibold text-[var(--text-primary)]">{q.title}</h4>
                      </div>
                      <span className="text-base font-bold text-[var(--text-primary)] font-mono tabular-nums">
                        เฉลี่ย: {avgScore} / {q.maxScore || 100} คะแนน
                      </span>
                    </div>

                    <div className="p-4 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] space-y-2">
                      <div className="flex justify-between text-xs text-[var(--text-muted)] font-mono tabular-nums">
                        <span>0 คะแนน</span>
                        <span>{q.maxScore || 100} คะแนน</span>
                      </div>
                      <div className="w-full bg-[var(--bg-elevated)] h-3 rounded-full overflow-hidden">
                        <div 
                          className="h-full bg-[var(--primary-color)] rounded-full"
                          style={{ width: `${Math.min(100, (Number(avgScore) / (q.maxScore || 100)) * 100)}%` }}
                        />
                      </div>
                    </div>
                  </div>
                );
              }

              // 5. Text Responses list
              if (q.type === 'text_short' || q.type === 'text_long') {
                const searchKw = (textSearchKeywords[q.id] || '').toLowerCase();
                const textAnswers = responseList
                  .map(r => ({
                    text: getSafeAnswers(r.answers)[q.id],
                    respondent: r.respondentName || 'ไม่ระบุตัวตน (นิรนาม)',
                    department: r.respondentDepartment || 'ประชาชน / ทั่วไป',
                    submittedAt: r.submittedAt
                  }))
                  .filter(item => typeof item.text === 'string' && item.text.trim() !== '')
                  .filter(item => !searchKw || item.text.toLowerCase().includes(searchKw) || item.respondent.toLowerCase().includes(searchKw));

                return (
                  <div key={q.id} className="p-6 rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)] space-y-4">
                    <div className="flex flex-wrap items-center justify-between border-b border-[var(--border-light)] pb-3 gap-2">
                      <div>
                        <span className="text-xs font-semibold text-[var(--text-muted)] block mb-0.5">ข้อที่ {qIndex + 1} · ข้อคิดเห็นและข้อเสนอแนะ</span>
                        <h4 className="text-sm sm:text-base font-semibold text-[var(--text-primary)]">
                          {q.title}
                        </h4>
                      </div>
                      <span className="text-xs text-[var(--text-muted)] font-mono tabular-nums">
                        ได้รับข้อเสนอแนะ {textAnswers.length} รายการ
                      </span>
                    </div>

                    {/* Search inside text answers */}
                    <div className="flex items-center gap-2 p-2 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] focus-within:border-[var(--border-strong)]">
                      <Search className="w-3.5 h-3.5 text-[var(--text-muted)] ml-1" />
                      <input
                        type="text"
                        placeholder="ค้นหาข้อความในข้อนี้..."
                        value={textSearchKeywords[q.id] || ''}
                        onChange={(e) => setTextSearchKeywords(prev => ({ ...prev, [q.id]: e.target.value }))}
                        className="flex-1 bg-transparent text-xs text-[var(--text-primary)] outline-none"
                      />
                    </div>

                    <div className="space-y-2.5 max-h-72 overflow-y-auto custom-scrollbar">
                      {textAnswers.length === 0 ? (
                        <div className="text-xs text-[var(--text-muted)] italic py-4 text-center">
                          ไม่มีข้อความตอบกลับหรือคำค้นหาไม่ตรงกับรายการใด
                        </div>
                      ) : (
                        textAnswers.map((item, tIdx) => (
                          <div key={tIdx} className="p-3.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] space-y-1.5">
                            <p className="text-xs sm:text-sm text-[var(--text-primary)] font-medium leading-relaxed whitespace-pre-wrap">
                              "{item.text}"
                            </p>
                            <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)] pt-1 border-t border-[var(--border-light)]">
                              <span>{item.respondent} ({item.department})</span>
                              <span className="font-mono tabular-nums">{new Date(item.submittedAt).toLocaleString('th-TH')}</span>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                );
              }

              // 6. Net Promoter Score (NPS)
              if (q.type === 'nps') {
                let detractorCount = 0;
                let passiveCount = 0;
                let promoterCount = 0;
                let totalNpsCount = 0;
                const scoreDist: Record<number, number> = {};
                for (let i = 0; i <= 10; i++) scoreDist[i] = 0;

                responseList.forEach(r => {
                  const val = getSafeAnswers(r.answers)[q.id];
                  if (typeof val === 'number') {
                    totalNpsCount++;
                    scoreDist[val] = (scoreDist[val] || 0) + 1;
                    if (val <= 6) detractorCount++;
                    else if (val <= 8) passiveCount++;
                    else promoterCount++;
                  }
                });

                const promoterPct = totalNpsCount > 0 ? Math.round((promoterCount / totalNpsCount) * 100) : 0;
                const detractorPct = totalNpsCount > 0 ? Math.round((detractorCount / totalNpsCount) * 100) : 0;
                const passivePct = totalNpsCount > 0 ? Math.round((passiveCount / totalNpsCount) * 100) : 0;
                const npsScore = promoterPct - detractorPct;

                return (
                  <div key={q.id} className="p-6 rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)] space-y-4">
                    <div className="flex flex-wrap items-center justify-between border-b border-[var(--border-light)] pb-3 gap-2">
                      <div>
                        <span className="text-xs font-semibold text-[var(--text-muted)] block mb-0.5">ข้อที่ {qIndex + 1} · Net Promoter Score - NPS</span>
                        <h4 className="text-sm sm:text-base font-semibold text-[var(--text-primary)]">{q.title}</h4>
                      </div>
                      <div className="text-right">
                        <span className={`text-2xl font-bold font-mono tabular-nums ${npsScore >= 50 ? 'text-emerald-600' : npsScore >= 0 ? 'text-[var(--text-primary)]' : 'text-rose-600'}`}>
                          {npsScore > 0 ? `+${npsScore}` : npsScore}
                        </span>
                        <span className="text-[10px] text-[var(--text-muted)] block">คะแนน NPS Score (-100 ถึง +100)</span>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-3">
                      <div className="p-3.5 rounded-lg bg-rose-500/10 border border-rose-500/20 text-center space-y-1">
                        <span className="text-xs font-semibold text-rose-600 block">Detractors (0-6)</span>
                        <span className="text-xl font-bold text-rose-700 font-mono tabular-nums block">{detractorPct}%</span>
                        <span className="text-[10px] text-rose-600/80 font-mono tabular-nums">{detractorCount} คน</span>
                      </div>
                      <div className="p-3.5 rounded-lg bg-amber-500/10 border border-amber-500/20 text-center space-y-1">
                        <span className="text-xs font-semibold text-amber-600 block">Passives (7-8)</span>
                        <span className="text-xl font-bold text-amber-700 font-mono tabular-nums block">{passivePct}%</span>
                        <span className="text-[10px] text-amber-600/80 font-mono tabular-nums">{passiveCount} คน</span>
                      </div>
                      <div className="p-3.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-center space-y-1">
                        <span className="text-xs font-semibold text-emerald-600 block">Promoters (9-10)</span>
                        <span className="text-xl font-bold text-emerald-700 font-mono tabular-nums block">{promoterPct}%</span>
                        <span className="text-[10px] text-emerald-600/80 font-mono tabular-nums">{promoterCount} คน</span>
                      </div>
                    </div>
                  </div>
                );
              }

              // 7. Ranking (Priority Order)
              if (q.type === 'ranking') {
                const rankSumMap: Record<string, { totalRank: number; count: number }> = {};
                (q.rankingItems || []).forEach(item => {
                  rankSumMap[item.text] = { totalRank: 0, count: 0 };
                });

                responseList.forEach(r => {
                  const val = getSafeAnswers(r.answers)[q.id];
                  if (Array.isArray(val)) {
                    val.forEach((itemText: string, idx: number) => {
                      if (!rankSumMap[itemText]) rankSumMap[itemText] = { totalRank: 0, count: 0 };
                      rankSumMap[itemText].totalRank += (idx + 1);
                      rankSumMap[itemText].count += 1;
                    });
                  }
                });

                const rankedLeaderboard = Object.entries(rankSumMap).map(([text, data]) => {
                  const avgRank = data.count > 0 ? (data.totalRank / data.count).toFixed(2) : '99.00';
                  return { text, avgRank: Number(avgRank), count: data.count };
                }).sort((a, b) => a.avgRank - b.avgRank);

                return (
                  <div key={q.id} className="p-6 rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)] space-y-4">
                    <div className="flex flex-wrap items-center justify-between border-b border-[var(--border-light)] pb-3 gap-2">
                      <div>
                        <span className="text-xs font-semibold text-[var(--text-muted)] block mb-0.5">ข้อที่ {qIndex + 1} · การจัดลำดับความสำคัญ - Ranking</span>
                        <h4 className="text-sm sm:text-base font-semibold text-[var(--text-primary)]">{q.title}</h4>
                      </div>
                      <span className="text-xs text-[var(--text-muted)]">คะแนนเฉลี่ยลำดับที่ (ยิ่งน้อย ยิ่งสำคัญมาก)</span>
                    </div>

                    <div className="space-y-2">
                      {rankedLeaderboard.map((item, rIdx) => (
                        <div key={rIdx} className="flex items-center justify-between p-3 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)]">
                          <div className="flex items-center gap-3">
                            <span className={`w-7 h-7 rounded-md text-xs font-mono tabular-nums font-bold flex items-center justify-center shrink-0 ${
                              rIdx === 0
                                ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)]'
                                : 'bg-[var(--bg-card)] border border-[var(--border-light)] text-[var(--text-primary)]'
                            }`}>
                              #{rIdx + 1}
                            </span>
                            <span className="text-xs sm:text-sm font-semibold text-[var(--text-primary)]">{item.text}</span>
                          </div>
                          <span className="text-xs font-mono tabular-nums font-semibold text-[var(--text-primary)]">ลำดับเฉลี่ย {item.avgRank}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              }

              return null;
            })
          )}
        </div>
      )}

      {/* ----------------- TAB 2: Responses Table Tab ----------------- */}
      {activeTab === 'responses' && (
        <div className="space-y-4">
          
          {/* Controls Bar: Search + Filter Chips + Sort */}
          <div className="p-4 rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              {/* Search Box */}
              <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] focus-within:border-[var(--border-strong)] flex-1 min-w-[240px]">
                <Search className="w-4 h-4 text-[var(--text-muted)]" />
                <input
                  type="text"
                  placeholder="ค้นหาชื่อผู้ตอบ, สังกัด, หรือข้อความคำตอบ..."
                  value={searchKeyword}
                  onChange={(e) => setSearchKeyword(e.target.value)}
                  className="flex-1 bg-transparent text-xs text-[var(--text-primary)] outline-none"
                />
                {searchKeyword && (
                  <button onClick={() => setSearchKeyword('')} className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer">
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Sort By Dropdown */}
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-xs text-[var(--text-muted)] font-medium flex items-center gap-1">
                  <ArrowUpDown className="w-3 h-3" /> เรียงตาม:
                </span>
                <select
                  value={sortBy}
                  onChange={(e: any) => setSortBy(e.target.value)}
                  className="bg-[var(--bg-secondary)] border border-[var(--border-light)] rounded-lg px-3 py-2 text-xs font-semibold text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)] cursor-pointer"
                >
                  <option value="newest">เวลาล่าสุด (ใหม่ - เก่า)</option>
                  <option value="oldest">เวลาแรกเริ่ม (เก่า - ใหม่)</option>
                  <option value="score_high">คะแนนประเมินสูงสุด</option>
                  <option value="score_low">คะแนนประเมินต่ำสุด</option>
                </select>
              </div>
            </div>

            {/* Quick Filter Chips */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="text-[11px] font-semibold text-[var(--text-muted)] mr-1">ตัวกรอง:</span>
              <button
                onClick={() => setFilterType('all')}
                className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  filterType === 'all'
                    ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)]'
                    : 'bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-light)]'
                }`}
              >
                ทั้งหมด (<span className="font-mono tabular-nums">{responses.length}</span>)
              </button>
              <button
                onClick={() => setFilterType('identified')}
                className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  filterType === 'identified'
                    ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)]'
                    : 'bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-light)]'
                }`}
              >
                ระบุตัวตน (<span className="font-mono tabular-nums">{responses.filter(r => !!r.respondentName && r.respondentName.trim() !== '').length}</span>)
              </button>
              <button
                onClick={() => setFilterType('anonymous')}
                className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  filterType === 'anonymous'
                    ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)]'
                    : 'bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-light)]'
                }`}
              >
                ไม่ระบุตัวตน / นิรนาม (<span className="font-mono tabular-nums">{responses.filter(r => !r.respondentName || r.respondentName.trim() === '').length}</span>)
              </button>
              <button
                onClick={() => setFilterType('has_feedback')}
                className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  filterType === 'has_feedback'
                    ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)]'
                    : 'bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-light)]'
                }`}
              >
                มีข้อเสนอแนะเพิ่มเติม
              </button>
            </div>
          </div>

          {/* Table Container */}
          <div className="bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-[var(--vc-border)] bg-[var(--vc-surface-subtle)] text-[var(--vc-text-muted)] font-medium">
                    <th className="p-3.5 w-12 text-center align-middle">#</th>
                    <th className="p-3.5 text-center align-middle">ผู้ตอบ / หน่วยงาน</th>
                    {isRsvpForm && <th className="p-3.5 text-center align-middle">การตอบรับ</th>}
                    <th className="p-3.5 text-center align-middle">คะแนนเฉลี่ย</th>
                    <th className="p-3.5 text-center align-middle">ความโปร่งใส</th>
                    <th className="p-3.5 text-center align-middle">สถานะตรวจทาน</th>
                    <th className="p-3.5 text-center align-middle">วันที่ส่ง</th>
                    <th className="p-3.5 text-center align-middle">เวลาที่ใช้</th>
                    <th className="p-3.5 text-center align-middle">การจัดการ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-light)]">
                  {processedResponses.length === 0 ? (
                    <tr>
                      <td colSpan={isRsvpForm ? 9 : 8} className="p-12 text-center text-[var(--text-muted)] text-xs">
                        ไม่พบรายการคำตอบตามเงื่อนไขที่ระบุ
                      </td>
                    </tr>
                  ) : (
                    processedResponses.map((r, idx) => {
                      const scoreObj = computeResponseScore(r);
                      const isExpanded = !!expandedRows[r.id];
                      
                      // Extra data for RSVP if applicable
                      const answers = getSafeAnswers(r.answers);
                      let rsvpStatus = '-';
                      if (isRsvpForm) {
                        const statusQ = survey.questions.find(q => q.type === 'rsvp_status' || q.title.includes('ยืนยันการเข้าร่วม'));
                        if (statusQ) {
                          rsvpStatus = String(answers[statusQ.id] || '-');
                        }
                      }

                      return (
                        <React.Fragment key={r.id}>
                          <tr className={`hover:bg-[var(--bg-secondary)] transition-colors ${isExpanded ? 'bg-[var(--bg-secondary)]' : ''}`}>
                            <td className="p-4 text-center">
                              <button
                                onClick={() => toggleRowAccordion(r.id)}
                                className="p-1 rounded-md hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition cursor-pointer"
                                title={isExpanded ? 'ย่อคำตอบ' : 'ดูคำตอบย่อในตาราง'}
                              >
                                {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                              </button>
                            </td>
                            <td className="p-4">
                              <span className="font-semibold text-[var(--text-primary)] block">
                                {r.respondentName || (answers.name) || 'ไม่ระบุตัวตน (Anonymous)'}
                              </span>
                              <div className="flex flex-col text-[10px] sm:text-[11px] text-[var(--text-muted)]">
                                {(r.respondentPosition || answers.position || Object.values(answers).find((a: any) => typeof a === 'object' && a?.position)?.position) && (
                                  <span className="font-medium text-[var(--text-secondary)]">
                                    ตำแหน่ง: {r.respondentPosition || answers.position || Object.values(answers).find((a: any) => typeof a === 'object' && a?.position)?.position}
                                  </span>
                                )}
                                <span>
                                  {r.respondentDepartment || (answers.dept) || 'ประชาชน / ทั่วไป'}
                                </span>
                              </div>
                            </td>
                            {isRsvpForm && (
                              <td className="p-4 text-center whitespace-nowrap">
                                <span className="inline-flex items-center justify-center gap-1.5 text-[11px] font-medium text-[var(--vc-text-secondary)]">
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                      rsvpStatus.includes('ตนเอง') || (rsvpStatus.includes('เข้าร่วม') && !rsvpStatus.includes('ไม่สะดวก'))
                                        ? 'bg-emerald-500'
                                        : rsvpStatus.includes('ผู้แทน')
                                        ? 'bg-zinc-500'
                                        : rsvpStatus !== '-'
                                        ? 'bg-rose-500'
                                        : 'bg-zinc-300'
                                    }`}
                                    aria-hidden="true"
                                  />
                                  <span>{rsvpStatus}</span>
                                </span>
                              </td>
                            )}
                            <td className="p-4">
                              {scoreObj ? (
                                <div className="space-y-0.5">
                                  <div className="flex items-center gap-1">
                                    <Star className="w-3.5 h-3.5 text-amber-400 fill-amber-400" />
                                    <span className="font-bold text-[var(--text-primary)] font-mono tabular-nums">
                                      {scoreObj.avgScoreOutOf5} / 5.0
                                    </span>
                                    <span className="text-[10px] text-emerald-600 font-mono tabular-nums font-semibold">
                                      ({scoreObj.avgPercent}%)
                                    </span>
                                  </div>
                                  <span className="text-[10px] text-[var(--text-muted)] block">
                                    {scoreObj.avgPercent >= 90 ? 'มากที่สุด' : scoreObj.avgPercent >= 75 ? 'มาก' : scoreObj.avgPercent >= 60 ? 'ปานกลาง' : 'ควรปรับปรุง'}
                                  </span>
                                </div>
                              ) : (
                                <span className="text-[var(--text-muted)] italic text-[11px]">ไม่มีคะแนนวัดผล</span>
                              )}
                            </td>

                            {/* Proctoring & Integrity */}
                            <td className="p-4 whitespace-nowrap">
                              {r.isDisqualified ? (
                                <span className="px-2.5 py-1 rounded-md text-[10px] font-semibold bg-rose-500/10 text-rose-600 border border-rose-500/20 flex items-center gap-1 w-fit">
                                  <ShieldAlert className="w-3 h-3" /> ตัดสิทธิ์ทุจริต
                                </span>
                              ) : r.screenSwitchCount && r.screenSwitchCount > 0 ? (
                                <span className="px-2.5 py-1 rounded-md text-[10px] font-semibold bg-amber-500/10 text-amber-600 border border-amber-500/20 flex items-center gap-1 w-fit font-mono tabular-nums">
                                  <AlertTriangle className="w-3 h-3" /> สลับจอ {r.screenSwitchCount} ครั้ง
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded-md text-[10px] font-medium bg-emerald-500/10 text-emerald-600 border border-emerald-500/20 flex items-center gap-1 w-fit">
                                  <Check className="w-3 h-3" /> ปกติ (Normal)
                                </span>
                              )}
                            </td>

                            {/* Review & Audit Status */}
                            <td className="p-4 whitespace-nowrap">
                              {r.reviewStatus === 'approved' ? (
                                <span className="px-2.5 py-1 rounded-md text-[10px] font-semibold bg-emerald-500/10 text-emerald-600 border border-emerald-500/20 flex items-center gap-1 w-fit">
                                  <CheckCircle2 className="w-3 h-3" /> อนุมัติแล้ว
                                </span>
                              ) : r.reviewStatus === 'rejected' ? (
                                <span className="px-2.5 py-1 rounded-md text-[10px] font-semibold bg-rose-500/10 text-rose-600 border border-rose-500/20 flex items-center gap-1 w-fit">
                                  <XCircle className="w-3 h-3" /> ไม่อนุมัติ
                                </span>
                              ) : (
                                <span className="px-2.5 py-1 rounded-md text-[10px] font-semibold bg-amber-500/10 text-amber-600 border border-amber-500/20 flex items-center gap-1 w-fit">
                                  <Clock className="w-3 h-3" /> รอตรวจทาน
                                </span>
                              )}
                            </td>

                            <td className="p-4 text-[var(--text-secondary)]">
                              <span className="block font-medium font-mono tabular-nums">
                                {new Date(r.submittedAt).toLocaleDateString('th-TH', { year: 'numeric', month: 'short', day: 'numeric' })}
                              </span>
                              <span className="text-[10px] text-[var(--text-muted)] font-mono tabular-nums">
                                {new Date(r.submittedAt).toLocaleTimeString('th-TH')} น.
                              </span>
                            </td>
                            <td className="p-4 text-[var(--text-secondary)] font-mono tabular-nums">
                              {r.timeSpentSeconds ? `${r.timeSpentSeconds} วินาที` : 'ประมาณ 1 นาที'}
                            </td>
                            <td className="p-4 text-right">
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  onClick={() => setSelectedResponse(r)}
                                  className="px-3 py-1.5 rounded-lg text-[var(--text-primary)] bg-[var(--bg-secondary)] hover:bg-[var(--bg-elevated)] border border-[var(--border-light)] font-semibold transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  <span>ตรวจทานฉบับเต็ม</span>
                                </button>
                                {onDeleteResponse && (
                                  <button
                                    onClick={async () => {
                                      const ok = await confirm({
                                        title: 'ยืนยันการลบคำตอบแบบสำรวจ',
                                        message: 'คุณต้องการลบรายการคำตอบนี้ใช่หรือไม่?',
                                        type: 'delete',
                                        confirmText: 'ลบคำตอบ',
                                        cancelText: 'ยกเลิก'
                                      });
                                      if (ok) {
                                        onDeleteResponse(r.id);
                                      }
                                    }}
                                    className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 transition cursor-pointer"
                                    title="ลบคำตอบนี้"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>

                          {/* Accordion Row Preview */}
                          {isExpanded && (
                            <tr>
                              <td colSpan={isRsvpForm ? 9 : 8} className="p-4 bg-[var(--bg-secondary)] border-b border-[var(--border-light)]">
                                <div className="p-4 rounded-lg bg-[var(--bg-card)] border border-[var(--border-light)] space-y-3">
                                  <div className="flex items-center justify-between border-b border-[var(--border-light)] pb-2">
                                    <span className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                                      <Sparkles className="w-3.5 h-3.5" /> ตัวอย่างคำตอบฉบับย่อของผู้ตอบรายนี้
                                    </span>
                                    <button
                                      onClick={() => setSelectedResponse(r)}
                                      className="text-xs font-semibold text-[var(--text-primary)] hover:underline cursor-pointer"
                                    >
                                      เปิดดูฉบับเต็มและพิมพ์ใบบันทึก ›
                                    </button>
                                  </div>

                                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                                    {survey.questions.map((q, qIdx) => {
                                      if (q.type === 'section_header') return null;
                                      const safeAnswers = getSafeAnswers(r.answers);
                                      const ans = safeAnswers[q.id];

                                      return (
                                        <div key={q.id} className="p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] space-y-1">
                                          <span className="text-[10px] font-semibold text-[var(--text-muted)] block truncate">
                                            ข้อ {qIdx + 1}: {q.title}
                                          </span>
                                          <div className="font-semibold text-[var(--text-primary)]">
                                            {ans === undefined || ans === null || ans === '' ? (
                                              <span className="text-[var(--text-muted)] italic">ไม่ได้ตอบ</span>
                                            ) : q.type === 'rsvp_status' ? (
                                              <div className="space-y-1">
                                                <div className="flex items-center gap-1.5 text-[var(--text-primary)]">
                                                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                                                  <span>{String(ans)}</span>
                                                </div>
                                                {safeAnswers['representative_details'] && (
                                                  <div className="mt-1 p-2 rounded-lg bg-[var(--bg-card)] border border-[var(--border-light)] text-[10px] space-y-0.5">
                                                    <div className="flex justify-between">
                                                      <span className="text-[var(--text-muted)]">ผู้แทน:</span>
                                                      <span className="text-[var(--text-primary)]">{safeAnswers['representative_details'].name}</span>
                                                    </div>
                                                    <div className="flex justify-between">
                                                      <span className="text-[var(--text-muted)]">ตำแหน่ง:</span>
                                                      <span className="text-[var(--text-secondary)]">{safeAnswers['representative_details'].position}</span>
                                                    </div>
                                                  </div>
                                                )}
                                              </div>
                                            ) : q.type === 'matrix_rating' && typeof ans === 'object' ? (
                                              <div className="space-y-0.5 pt-0.5">
                                                {q.matrixRows?.slice(0, 3).map(mRow => (
                                                  <div key={mRow.id} className="flex justify-between text-[11px]">
                                                    <span className="text-[var(--text-secondary)] truncate max-w-[180px]">{mRow.text}</span>
                                                    <span className="font-mono tabular-nums text-emerald-600 font-bold">{(ans as any)[mRow.id] || '-'} / 5</span>
                                                  </div>
                                                ))}
                                                {(q.matrixRows?.length || 0) > 3 && (
                                                  <span className="text-[10px] text-[var(--text-muted)] italic block text-right font-mono tabular-nums">+ อีก {(q.matrixRows?.length || 0) - 3} ประเด็น</span>
                                                )}
                                              </div>
                                            ) : q.type === 'rating_stars' ? (
                                              <span className="text-amber-500 font-mono tabular-nums">{ans} ดาว</span>
                                            ) : q.type === 'multiple_choice' && Array.isArray(ans) ? (
                                              <span>{ans.join(', ')}</span>
                                            ) : q.type === 'signature' ? (
                                              <span className="text-emerald-600">✓ มีลายมือชื่อรับรอง</span>
                                            ) : q.type === 'contact_info' && typeof ans === 'object' ? (
                                              <div className="space-y-0.5 text-[11px]">
                                                <div className="flex justify-between">
                                                  <span className="text-[var(--text-muted)]">ชื่อ:</span>
                                                  <span>{ans.name || '-'}</span>
                                                </div>
                                                <div className="flex justify-between">
                                                  <span className="text-[var(--text-muted)]">ตำแหน่ง:</span>
                                                  <span className="text-[var(--text-secondary)] font-semibold">{ans.position || '-'}</span>
                                                </div>
                                                <div className="flex justify-between">
                                                  <span className="text-[var(--text-muted)]">หน่วยงาน:</span>
                                                  <span>{ans.dept || '-'}</span>
                                                </div>
                                              </div>
                                            ) : (
                                              <span>{String(ans)}</span>
                                            )}
                                          </div>
                                        </div>
                                      );
                                    })}
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ----------------- TAB 3: AI Executive Insights ----------------- */}
      {activeTab === 'ai_insights' && (
        <div className="space-y-6">
          {/* AI Tab Header */}
          <div className="p-6 rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)] flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)] flex items-center justify-center shrink-0">
                <Sparkles className="w-6 h-6" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base sm:text-lg font-semibold tracking-tight text-[var(--text-primary)]">
                    บทสรุปผู้บริหารและการวิเคราะห์เชิงลึกด้วย AI
                  </h3>
                  <span className="px-2.5 py-0.5 rounded-md bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)] text-[10px] font-semibold whitespace-nowrap shrink-0">
                    Advanced Analytics
                  </span>
                </div>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  ระบบประมวลผลคำตอบ วิเคราะห์อารมณ์ความรู้สึก (Sentiment) และจัดทำข้อเสนอแนะเชิงนโยบายอัตโนมัติ
                </p>
              </div>
            </div>

            <button
              onClick={fetchAiInsights}
              disabled={isLoadingInsights || responses.length === 0}
              className="flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[var(--primary-color)] hover:opacity-90 text-[var(--primary-foreground)] font-semibold text-xs transition-opacity disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-4 h-4 ${isLoadingInsights ? 'animate-spin' : ''}`} />
              <span>{isLoadingInsights ? 'กำลังวิเคราะห์ด้วย AI...' : 'ประมวลผลใหม่ (Re-generate)'}</span>
            </button>
          </div>

          {/* Loading State */}
          {isLoadingInsights && (
            <div className="p-12 rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)] text-center space-y-4">
              <div className="w-12 h-12 mx-auto rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-light)] text-[var(--primary-color)] flex items-center justify-center">
                <Sparkles className="w-6 h-6 animate-spin" />
              </div>
              <h4 className="text-base font-semibold text-[var(--text-primary)]">
                AI กำลังสังเคราะห์และวิเคราะห์คำตอบแบบสำรวจ...
              </h4>
              <p className="text-xs text-[var(--text-muted)] max-w-md mx-auto leading-relaxed">
                กำลังอ่านความคิดเห็นและข้อมูลสถิติของทั้ง <span className="font-mono tabular-nums">{responses.length}</span> ชุดคำตอบ เพื่อสร้างรายงานบทสรุปเชิงลึก
              </p>
            </div>
          )}

          {/* Error State */}
          {insightsError && !isLoadingInsights && (
            <div className="p-6 rounded-[10px] bg-rose-500/10 border border-rose-500/20 text-left space-y-3">
              <div className="flex items-center gap-2 text-rose-600 font-semibold text-sm">
                <AlertTriangle className="w-5 h-5" />
                <span>ไม่สามารถประมวลผลบทสรุป AI ได้</span>
              </div>
              <p className="text-xs text-rose-700 dark:text-rose-300">{insightsError}</p>
              <button
                onClick={fetchAiInsights}
                className="px-4 py-2 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 transition cursor-pointer"
              >
                ลองใหม่อีกครั้ง
              </button>
            </div>
          )}

          {/* Empty Responses State */}
          {responses.length === 0 && !isLoadingInsights && (
            <div className="p-12 rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)] text-center space-y-3">
              <Users className="w-12 h-12 text-[var(--text-muted)] mx-auto" />
              <h4 className="text-base font-semibold text-[var(--text-primary)]">
                ยังไม่มีชุดข้อมูลคำตอบสำหรับประมวลผล AI
              </h4>
              <p className="text-xs text-[var(--text-muted)] max-w-sm mx-auto">
                เมื่อมีผู้ตอบแบบสำรวจอย่างน้อย 1 รายการ ระบบ AI จะสามารถวิเคราะห์และสรุปผลเชิงลึกได้ทันที
              </p>
            </div>
          )}

          {/* Insights Display */}
          {insights && !isLoadingInsights && (
            <div className="space-y-6">
              {/* 1. Executive Summary */}
              <div className="p-6 rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)] space-y-3">
                <div className="flex items-center gap-2 border-b border-[var(--border-light)] pb-3">
                  <FileText className="w-4 h-4 text-[var(--text-secondary)]" />
                  <h4 className="text-sm font-semibold text-[var(--text-primary)]">
                    บทสรุปภาพรวมสำหรับผู้บริหาร (Executive Summary)
                  </h4>
                </div>
                <div className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed whitespace-pre-line">
                  {insights.summary}
                </div>
              </div>

              {/* 2. Sentiment & Atmosphere */}
              {insights.sentiment && (
                <div className="p-6 rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)] space-y-4">
                  <div className="flex items-center justify-between border-b border-[var(--border-light)] pb-3">
                    <div className="flex items-center gap-2">
                      <TrendingUp className="w-4 h-4 text-[var(--text-secondary)]" />
                      <h4 className="text-sm font-semibold text-[var(--text-primary)]">
                        การวิเคราะห์อารมณ์และความรู้สึก (Sentiment Analysis)
                      </h4>
                    </div>
                    <span className="text-xs font-semibold text-[var(--text-muted)]">
                      {insights.sentiment.overview}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="p-4 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-center space-y-1">
                      <span className="text-xs font-semibold text-emerald-600 flex items-center justify-center gap-1">
                        <ThumbsUp className="w-3.5 h-3.5" /> เชิงบวก / พึงพอใจมาก
                      </span>
                      <span className="text-2xl font-bold text-emerald-700 font-mono tabular-nums block">
                        {insights.sentiment.positivePercent || 0}%
                      </span>
                      <div className="w-full bg-emerald-200 dark:bg-emerald-900/40 h-2 rounded-full overflow-hidden">
                        <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${insights.sentiment.positivePercent || 0}%` }} />
                      </div>
                    </div>

                    <div className="p-4 rounded-lg bg-amber-500/10 border border-amber-500/20 text-center space-y-1">
                      <span className="text-xs font-semibold text-amber-600 block">
                        เป็นกลาง / ทั่วไป
                      </span>
                      <span className="text-2xl font-bold text-amber-700 font-mono tabular-nums block">
                        {insights.sentiment.neutralPercent || 0}%
                      </span>
                      <div className="w-full bg-amber-200 dark:bg-amber-900/40 h-2 rounded-full overflow-hidden">
                        <div className="h-full bg-amber-500 rounded-full" style={{ width: `${insights.sentiment.neutralPercent || 0}%` }} />
                      </div>
                    </div>

                    <div className="p-4 rounded-lg bg-rose-500/10 border border-rose-500/20 text-center space-y-1">
                      <span className="text-xs font-semibold text-rose-600 flex items-center justify-center gap-1">
                        <ThumbsDown className="w-3.5 h-3.5" /> ข้อกังวล / ควรปรับปรุง
                      </span>
                      <span className="text-2xl font-bold text-rose-700 font-mono tabular-nums block">
                        {insights.sentiment.negativePercent || 0}%
                      </span>
                      <div className="w-full bg-rose-200 dark:bg-rose-900/40 h-2 rounded-full overflow-hidden">
                        <div className="h-full bg-rose-500 rounded-full" style={{ width: `${insights.sentiment.negativePercent || 0}%` }} />
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* 3. Strengths vs Pain Points */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Strengths */}
                <div className="p-6 rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)] space-y-3">
                  <div className="flex items-center gap-2 border-b border-[var(--border-light)] pb-3">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    <h4 className="text-sm font-semibold text-[var(--text-primary)]">
                      จุดเด่นและความประทับใจหลัก (Strengths)
                    </h4>
                  </div>
                  <ul className="space-y-2 text-xs">
                    {(insights.strengths || []).map((st: string, idx: number) => (
                      <li key={idx} className="flex items-start gap-2 text-[var(--text-secondary)]">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 mt-1.5 shrink-0" />
                        <span>{st}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Pain Points */}
                <div className="p-6 rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)] space-y-3">
                  <div className="flex items-center gap-2 border-b border-[var(--border-light)] pb-3">
                    <AlertTriangle className="w-4 h-4 text-amber-600" />
                    <h4 className="text-sm font-semibold text-[var(--text-primary)]">
                      ประเด็นปัญหาและข้อสังเกต (Pain Points)
                    </h4>
                  </div>
                  <ul className="space-y-2 text-xs">
                    {(insights.painPoints || []).map((pt: string, idx: number) => (
                      <li key={idx} className="flex items-start gap-2 text-[var(--text-secondary)]">
                        <span className="w-1.5 h-1.5 rounded-full bg-amber-500 mt-1.5 shrink-0" />
                        <span>{pt}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              {/* 4. Strategic Recommendations */}
              {Array.isArray(insights.recommendations) && insights.recommendations.length > 0 && (
                <div className="p-6 rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)] space-y-3">
                  <div className="flex items-center gap-2 border-b border-[var(--border-light)] pb-3">
                    <Award className="w-4 h-4 text-[var(--text-secondary)]" />
                    <h4 className="text-sm font-semibold text-[var(--text-primary)]">
                      ข้อเสนอแนะเชิงกลยุทธ์และการปรับปรุง (Strategic Recommendations)
                    </h4>
                  </div>
                  <div className="space-y-3">
                    {insights.recommendations.map((rec: any, rIdx: number) => (
                      <div key={rIdx} className="p-4 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] space-y-1.5">
                        <div className="flex items-center justify-between">
                          <h5 className="text-xs sm:text-sm font-semibold text-[var(--text-primary)]">
                            {rIdx + 1}. {rec.title}
                          </h5>
                          {rec.priority && (
                            <span className={`px-2 py-0.5 rounded-md text-[10px] font-semibold ${
                              rec.priority === 'urgent' || rec.priority === 'สูง' 
                                ? 'bg-rose-500/10 text-rose-600' 
                                : 'bg-[var(--bg-card)] border border-[var(--border-light)] text-[var(--text-primary)]'
                            }`}>
                              {rec.priority}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                          {rec.detail}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ----------------- TAB 4: Enterprise Proctoring & Audit Workflow ----------------- */}
      {activeTab === 'proctoring_audit' && (
        <div className="space-y-6">
          {/* Proctoring & Integrity Summary Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)]">
            <div className="space-y-1">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-600 shrink-0">
                  <ShieldAlert className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-semibold tracking-tight text-[var(--text-primary)]">
                    ระบบตรวจสอบความโปร่งใส & การอนุมัติผล (Proctoring & Audit Workflow)
                  </h3>
                  <p className="text-xs text-[var(--text-muted)]">
                    ตรวจจับการสลับแท็บ/หน้าจอแบบเรียลไทม์ และระบบ Workflow ลงนามตรวจทานผลประเมินระดับองค์กร
                  </p>
                </div>
              </div>
            </div>

            {/* Batch Approve Clean Action */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isBatchUpdating || proctoringStats.pendingReviewCount === 0}
                onClick={handleBatchApproveClean}
                className="px-4 py-2.5 rounded-lg bg-[var(--primary-color)] hover:opacity-90 text-[var(--primary-foreground)] font-semibold text-xs transition-opacity flex items-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
              >
                <UserCheck className="w-4 h-4" />
                <span>{isBatchUpdating ? 'กำลังอนุมัติ...' : 'อนุมัติชุดคำตอบปกติทั้งหมด (Batch Approve)'}</span>
              </button>
            </div>
          </div>

          {/* KPI Cards for Audit */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-4 rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)]">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-amber-600">รอการตรวจทาน</span>
                <Clock className="w-4 h-4 text-amber-500" />
              </div>
              <div className="text-2xl font-bold text-amber-600 font-mono tabular-nums mt-2">
                {proctoringStats.pendingReviewCount}
                <span className="text-xs font-sans font-normal text-[var(--text-muted)] ml-1">ฉบับ</span>
              </div>
              <span className="text-[10px] text-[var(--text-muted)] block mt-1">ต้องตรวจพิจารณา</span>
            </div>

            <div className="p-4 rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)]">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-emerald-600">อนุมัติผลสมบูรณ์</span>
                <CheckCircle2 className="w-4 h-4 text-emerald-500" />
              </div>
              <div className="text-2xl font-bold text-emerald-600 font-mono tabular-nums mt-2">
                {proctoringStats.approvedCount}
                <span className="text-xs font-sans font-normal text-[var(--text-muted)] ml-1">ฉบับ</span>
              </div>
              <span className="text-[10px] text-[var(--text-muted)] block mt-1">ผ่านการลงนามอนุมัติ</span>
            </div>

            <div className="p-4 rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)]">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--text-primary)]">พบการสลับหน้าจอ</span>
                <AlertTriangle className="w-4 h-4 text-[var(--text-secondary)]" />
              </div>
              <div className="text-2xl font-bold text-[var(--text-primary)] font-mono tabular-nums mt-2">
                {proctoringStats.flaggedRespondents}
                <span className="text-xs font-sans font-normal text-[var(--text-muted)] ml-1">คน (<span className="font-mono tabular-nums">{proctoringStats.totalSwitches}</span> ครั้ง)</span>
              </div>
              <span className="text-[10px] text-[var(--text-muted)] block mt-1">แจ้งเตือนพฤติกรรม</span>
            </div>

            <div className="p-4 rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)]">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-rose-600">ถูกตัดสิทธิ์ทุจริต</span>
                <ShieldAlert className="w-4 h-4 text-rose-500" />
              </div>
              <div className="text-2xl font-bold text-rose-600 font-mono tabular-nums mt-2">
                {proctoringStats.disqualifiedCount}
                <span className="text-xs font-sans font-normal text-[var(--text-muted)] ml-1">คน</span>
              </div>
              <span className="text-[10px] text-[var(--text-muted)] block mt-1">สลับจอเกินเกณฑ์ที่อนุญาต</span>
            </div>
          </div>

          {/* Audit Filter Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-[var(--text-muted)] flex items-center gap-1 mr-1">
                <Filter className="w-3.5 h-3.5" /> ตัวกรองสถานะ:
              </span>
              {[
                { id: 'all', label: 'ทั้งหมด', count: responseList.length },
                { id: 'pending', label: 'รอตรวจทาน', count: proctoringStats.pendingReviewCount },
                { id: 'flagged', label: 'มีประวัติสลับจอ', count: proctoringStats.flaggedRespondents },
                { id: 'disqualified', label: 'ถูกตัดสิทธิ์', count: proctoringStats.disqualifiedCount },
                { id: 'approved', label: 'อนุมัติแล้ว', count: proctoringStats.approvedCount },
                { id: 'rejected', label: 'ไม่อนุมัติ', count: proctoringStats.rejectedCount },
              ].map(f => (
                <button
                  key={f.id}
                  onClick={() => setAuditFilter(f.id as any)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                    auditFilter === f.id
                      ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)]'
                      : 'bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
                  }`}
                >
                  <span>{f.label}</span>
                  <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono tabular-nums ${
                    auditFilter === f.id ? 'bg-white/20 text-[var(--primary-foreground)]' : 'bg-[var(--bg-card)] border border-[var(--border-light)] text-[var(--text-muted)]'
                  }`}>
                    {f.count}
                  </span>
                </button>
              ))}
            </div>

            <div className="text-xs text-[var(--text-muted)] font-mono tabular-nums">
              แสดง {processedResponses.length} จากทั้งหมด {responseList.length} รายการ
            </div>
          </div>

          {/* Audit & Integrity Table */}
          <div className="rounded-[10px] border border-[var(--border-light)] bg-[var(--bg-card)] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-[var(--vc-border)] bg-[var(--vc-surface-subtle)] text-[var(--vc-text-muted)] font-medium">
                    <th className="p-3.5 w-12 text-center align-middle">#</th>
                    <th className="p-3.5 text-center align-middle">ผู้ตอบ / ผู้เข้าสอบ</th>
                    <th className="p-3.5 text-center align-middle">คะแนนประเมิน</th>
                    <th className="p-3.5 text-center align-middle">สถิติความโปร่งใส</th>
                    <th className="p-3.5 text-center align-middle">สถานะตรวจทาน</th>
                    <th className="p-3.5 text-center align-middle">บันทึกผู้ตรวจทาน</th>
                    <th className="p-3.5 text-center align-middle">เวลาส่ง</th>
                    <th className="p-3.5 text-center align-middle">ดำเนินการ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-light)]">
                  {processedResponses.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="p-12 text-center text-[var(--text-muted)] text-xs">
                        ไม่พบรายการตามเงื่อนไขที่เลือก
                      </td>
                    </tr>
                  ) : (
                    processedResponses.map((r, idx) => {
                      const scoreObj = computeResponseScore(r);
                      return (
                        <tr key={r.id} className="hover:bg-[var(--bg-secondary)] transition-colors">
                          <td className="p-4 text-center font-mono tabular-nums text-[var(--text-muted)]">
                            {idx + 1}
                          </td>
                          <td className="p-4">
                            <span className="font-semibold text-[var(--text-primary)] block">
                              {r.respondentName || 'ไม่ระบุตัวตน (Anonymous)'}
                            </span>
                            <span className="text-[10px] text-[var(--text-muted)]">
                              {r.respondentDepartment || 'ประชาชน / ทั่วไป'}
                            </span>
                          </td>
                          <td className="p-4">
                            {scoreObj ? (
                              <div className="flex items-center gap-1">
                                <Star className="w-3.5 h-3.5 text-amber-400 fill-amber-400" />
                                <span className="font-bold text-[var(--text-primary)] font-mono tabular-nums">
                                  {scoreObj.avgScoreOutOf5} / 5.0
                                </span>
                                <span className="text-[10px] text-emerald-600 font-mono tabular-nums font-semibold">
                                  ({scoreObj.avgPercent}%)
                                </span>
                              </div>
                            ) : (
                              <span className="text-[var(--text-muted)] italic text-[11px]">-</span>
                            )}
                          </td>
                          <td className="p-4">
                            {r.isDisqualified ? (
                              <div className="space-y-0.5">
                                <span className="px-2.5 py-1 rounded-md text-[10px] font-semibold bg-rose-500/10 text-rose-600 border border-rose-500/20 flex items-center gap-1 w-fit">
                                  <ShieldAlert className="w-3 h-3" /> ถูกตัดสิทธิ์ทุจริต
                                </span>
                                <span className="text-[10px] text-rose-500 block truncate max-w-[200px] font-mono tabular-nums" title={r.disqualificationReason}>
                                  สลับจอ {r.screenSwitchCount || 0} ครั้ง ({r.disqualificationReason || 'เกินเกณฑ์'})
                                </span>
                              </div>
                            ) : r.screenSwitchCount && r.screenSwitchCount > 0 ? (
                              <div className="space-y-0.5">
                                <span className="px-2.5 py-1 rounded-md text-[10px] font-semibold bg-amber-500/10 text-amber-600 border border-amber-500/20 flex items-center gap-1 w-fit font-mono tabular-nums">
                                  <AlertTriangle className="w-3 h-3" /> สลับจอ {r.screenSwitchCount} ครั้ง
                                </span>
                                <span className="text-[10px] text-amber-600 block">อยู่ในเกณฑ์ที่อนุญาต</span>
                              </div>
                            ) : (
                              <span className="px-2 py-0.5 rounded-md text-[10px] font-medium bg-emerald-500/10 text-emerald-600 border border-emerald-500/20 flex items-center gap-1 w-fit">
                                <Check className="w-3 h-3" /> ผ่านเกณฑ์ความโปร่งใส
                              </span>
                            )}
                          </td>
                          <td className="p-4 whitespace-nowrap">
                            {r.reviewStatus === 'approved' ? (
                              <span className="px-2.5 py-1 rounded-md text-[10px] font-semibold bg-emerald-500/10 text-emerald-600 border border-emerald-500/20 flex items-center gap-1 w-fit">
                                <CheckCircle2 className="w-3 h-3" /> อนุมัติแล้ว
                              </span>
                            ) : r.reviewStatus === 'rejected' ? (
                              <span className="px-2.5 py-1 rounded-md text-[10px] font-semibold bg-rose-500/10 text-rose-600 border border-rose-500/20 flex items-center gap-1 w-fit">
                                <XCircle className="w-3 h-3" /> ไม่อนุมัติ
                              </span>
                            ) : (
                              <span className="px-2.5 py-1 rounded-md text-[10px] font-semibold bg-amber-500/10 text-amber-600 border border-amber-500/20 flex items-center gap-1 w-fit">
                                <Clock className="w-3 h-3" /> รอการตรวจทาน
                              </span>
                            )}
                          </td>
                          <td className="p-4 max-w-[220px]">
                            {r.reviewerNote ? (
                              <span className="text-[11px] text-[var(--text-secondary)] line-clamp-2" title={r.reviewerNote}>
                                {r.reviewerNote}
                              </span>
                            ) : (
                              <span className="text-[11px] text-[var(--text-muted)] italic">ยังไม่มีบันทึก</span>
                            )}
                            {r.reviewedBy && (
                              <span className="text-[10px] text-[var(--text-muted)] block mt-0.5">
                                โดย: {r.reviewedBy}
                              </span>
                            )}
                          </td>
                          <td className="p-4 text-[var(--text-secondary)] whitespace-nowrap font-mono tabular-nums text-[11px]">
                            {new Date(r.submittedAt).toLocaleTimeString('th-TH')} น.
                          </td>
                          <td className="p-4 text-right whitespace-nowrap">
                            <button
                              onClick={() => setSelectedResponse(r)}
                              className="px-3.5 py-1.5 rounded-lg bg-[var(--primary-color)] hover:opacity-90 text-[var(--primary-foreground)] font-semibold transition-opacity flex items-center gap-1.5 ml-auto cursor-pointer whitespace-nowrap shrink-0"
                            >
                              <FileCheck className="w-3.5 h-3.5" />
                              <span>ตรวจทาน & อนุมัติ</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Detail Modal */}
      {selectedResponse && (
        <SurveyResponseDetailModal
          survey={survey}
          response={selectedResponse}
          allResponses={processedResponses}
          onClose={() => setSelectedResponse(null)}
          onSelectResponse={(newResp) => setSelectedResponse(newResp)}
          onDeleteResponse={onDeleteResponse}
          onUpdateResponse={handleUpdateResponse}
        />
      )}
    </div>
  );
};
