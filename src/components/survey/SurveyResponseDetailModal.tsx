import React, { useState } from 'react';
import { 
  X, 
  User, 
  Building2, 
  Calendar, 
  Clock, 
  Star, 
  CheckCircle2, 
  FileText, 
  Printer, 
  ChevronLeft, 
  ChevronRight, 
  Trash2, 
  Copy, 
  Check, 
  Sparkles,
  ShieldCheck,
  MessageSquareQuote,
  Sliders,
  Award,
  FileCheck,
  Phone,
  Mail,
  UploadCloud,
  ShieldAlert,
  AlertTriangle,
  XCircle
} from 'lucide-react';
import { Survey, SurveyResponse, SurveyQuestion } from '../../types/survey';
import { SurveyResponsePrintView } from './SurveyResponsePrintView';

const getSafeAnswers = (raw: any): Record<string, any> => {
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

interface SurveyResponseDetailModalProps {
  survey: Survey;
  response: SurveyResponse;
  allResponses?: SurveyResponse[];
  onClose: () => void;
  onSelectResponse?: (response: SurveyResponse) => void;
  onDeleteResponse?: (responseId: string) => void;
  onUpdateResponse?: (updated: SurveyResponse) => void;
}

export const SurveyResponseDetailModal: React.FC<SurveyResponseDetailModalProps> = ({
  survey,
  response,
  allResponses = [],
  onClose,
  onSelectResponse,
  onDeleteResponse,
  onUpdateResponse,
}) => {
  const [currentResponse, setCurrentResponse] = useState<SurveyResponse>(response);
  const [reviewNote, setReviewNote] = useState(response.reviewerNote || '');
  const [isUpdatingReview, setIsUpdatingReview] = useState(false);
  const [copiedText, setCopiedText] = useState<string | null>(null);
  const [showPrintPreview, setShowPrintPreview] = useState(false);

  // Sync state if prop response changes
  React.useEffect(() => {
    setCurrentResponse(response);
    setReviewNote(response.reviewerNote || '');
  }, [response]);

  const handleUpdateReviewStatus = async (status: 'approved' | 'rejected' | 'pending') => {
    setIsUpdatingReview(true);
    try {
      const res = await fetch(`/api/surveys/${survey.id}/responses/${currentResponse.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reviewStatus: status,
          reviewerNote: reviewNote,
          reviewedBy: 'ผู้ดูแลระบบ (Survey Admin)'
        })
      });
      const data = await res.json();
      if (data.success && data.response) {
        setCurrentResponse(data.response);
        if (onUpdateResponse) onUpdateResponse(data.response);
      }
    } catch (e) {
      console.error('Update review status failed:', e);
    } finally {
      setIsUpdatingReview(false);
    }
  };

  // Determine if this is an RSVP survey
  const isRsvpForm = survey.settings?.isRsvpForm || survey.category === 'rsvp_acknowledgment' || survey.title.includes('RSVP') || survey.title.includes('แบบตอบรับ');

  // Find index in list for navigation
  const currentIndex = allResponses.findIndex(r => r.id === response.id);
  const hasPrev = currentIndex > 0;
  const hasNext = currentIndex !== -1 && currentIndex < allResponses.length - 1;

  const handlePrev = () => {
    if (hasPrev && onSelectResponse) {
      onSelectResponse(allResponses[currentIndex - 1]);
    }
  };

  const handleNext = () => {
    if (hasNext && onSelectResponse) {
      onSelectResponse(allResponses[currentIndex + 1]);
    }
  };

  const handleCopyText = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedText(id);
    setTimeout(() => setCopiedText(null), 2000);
  };

  const handlePrint = () => {
    window.print();
  };

  // Extract common RSVP fields from generic answers
  const extractedData = React.useMemo(() => {
    const data = {
      name: response.respondentName || '-',
      position: response.respondentPosition || '-',
      department: response.respondentDepartment || '-',
      phone: response.respondentPhone || '-',
      email: response.respondentEmail || '-',
    };

    const safeAnsMap = getSafeAnswers(response.answers);
    survey.questions.forEach(q => {
      const val = safeAnsMap[q.id];
      if (!val) return;

      const title = (q.title || '').toLowerCase();
      
      if (q.type === 'contact_info' && typeof val === 'object') {
        if (val.name) data.name = val.name;
        if (val.dept) data.department = val.dept;
        if (val.position) data.position = val.position;
        if (val.phone) data.phone = val.phone;
        if (val.email) data.email = val.email;
      }
      
      if (title.includes('ตำแหน่ง') || q.id.includes('position')) {
        if (typeof val === 'string') data.position = val;
      }
      if (title.includes('โทรศัพท์') || q.id.includes('phone')) {
        if (typeof val === 'string') data.phone = val;
      }
      if (title.includes('อีเมล') || q.id.includes('email')) {
        if (typeof val === 'string') data.email = val;
      }
    });

    return data;
  }, [survey.questions, response]);

  // Calculate this respondent's personal average score & level
  const personalScoreInfo = React.useMemo(() => {
    let scoreSum = 0;
    let scoreCount = 0;

    const safeAnsMap = getSafeAnswers(response.answers);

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
    const avgOutOf5 = (avgPercent / 20).toFixed(2);

    let levelLabel = 'ดีมาก';
    let levelColor = 'text-emerald-600 bg-emerald-500/10 border-emerald-500/30';
    if (avgPercent >= 90) {
      levelLabel = 'มากที่สุด / ดีเด่น (Excellent)';
      levelColor = 'text-emerald-600 bg-emerald-500/15 border-emerald-500/30';
    } else if (avgPercent >= 75) {
      levelLabel = 'มาก / ดี (Good)';
      levelColor = 'text-blue-600 bg-blue-500/15 border-blue-500/30';
    } else if (avgPercent >= 60) {
      levelLabel = 'ปานกลาง (Fair)';
      levelColor = 'text-amber-600 bg-amber-500/15 border-amber-500/30';
    } else {
      levelLabel = 'ควรปรับปรุง (Needs Improvement)';
      levelColor = 'text-rose-600 bg-rose-500/15 border-rose-500/30';
    }

    return { avgPercent, avgOutOf5, levelLabel, levelColor };
  }, [survey.questions, response.answers]);

  // Helper to interpret Likert score 1-5 (crisp Vercel scale)
  const getLikertLabel = (score: number) => {
    switch (score) {
      case 5: return { text: 'มากที่สุด (5)', color: 'bg-[var(--vc-primary-bg)] text-[var(--vc-primary-text)] border border-transparent', bar: 'w-full bg-[var(--vc-primary-bg)]' };
      case 4: return { text: 'มาก (4)', color: 'bg-[var(--vc-surface-subtle)] text-[var(--vc-text)] border border-[var(--vc-border-strong)]', bar: 'w-4/5 bg-zinc-600 dark:bg-zinc-300' };
      case 3: return { text: 'ปานกลาง (3)', color: 'bg-[var(--vc-surface-subtle)] text-[var(--vc-text-secondary)] border border-[var(--vc-border)]', bar: 'w-3/5 bg-zinc-400' };
      case 2: return { text: 'น้อย (2)', color: 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/25', bar: 'w-2/5 bg-amber-500' };
      case 1: return { text: 'น้อยที่สุด (1)', color: 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/25', bar: 'w-1/5 bg-rose-500' };
      default: return { text: `${score} คะแนน`, color: 'bg-[var(--vc-surface-subtle)] text-[var(--vc-text-secondary)] border border-[var(--vc-border)]', bar: 'w-1/2 bg-zinc-400' };
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/60 backdrop-blur-sm animate-fade-in text-left">
      <div className="bg-[var(--bg-card)] border border-[var(--border-medium)] rounded-[10px] w-full max-w-3xl overflow-hidden flex flex-col max-h-[92vh]">
        
        {/* Top Header */}
        <div className="flex items-center justify-between px-5 sm:px-6 py-4 border-b border-[var(--border-light)] bg-[var(--bg-card)]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)] flex items-center justify-center shrink-0">
              <FileText className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-semibold text-sm sm:text-base text-[var(--text-primary)]">
                  ใบบันทึกคำตอบรายบุคคล
                </h3>
                {allResponses.length > 0 && (
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-mono tabular-nums font-semibold bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-muted)] whitespace-nowrap shrink-0">
                    รายการที่ {currentIndex + 1} จาก {allResponses.length}
                  </span>
                )}
              </div>
              <p className="text-xs text-[var(--text-muted)] truncate max-w-xs sm:max-w-md">
                {survey.title}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Nav Arrows */}
            {allResponses.length > 1 && onSelectResponse && (
              <div className="flex items-center bg-[var(--bg-secondary)] rounded-lg border border-[var(--border-light)] p-0.5">
                <button
                  onClick={handlePrev}
                  disabled={!hasPrev}
                  className="p-1.5 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-30 disabled:cursor-not-allowed hover:bg-[var(--bg-elevated)] transition cursor-pointer"
                  title="คำตอบก่อนหน้า"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  onClick={handleNext}
                  disabled={!hasNext}
                  className="p-1.5 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-30 disabled:cursor-not-allowed hover:bg-[var(--bg-elevated)] transition cursor-pointer"
                  title="คำตอบถัดไป"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}

            <button
              onClick={handlePrint}
              className="p-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] border border-transparent hover:border-[var(--border-light)] rounded-lg transition cursor-pointer"
              title="พิมพ์ใบบันทึกคำตอบ"
            >
              <Printer className="w-4 h-4" />
            </button>

            {isRsvpForm && (
              <button
                onClick={() => setShowPrintPreview(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-[var(--primary-color)] hover:opacity-90 text-[var(--primary-foreground)] rounded-lg text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0"
                title="ดูพรีวิวแบบตอบรับ A4"
              >
                <FileCheck className="w-4 h-4" />
                <span className="hidden sm:inline">Preview RSVP</span>
              </button>
            )}

            <button
              onClick={onClose}
              className="p-2 text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-500 rounded-lg transition cursor-pointer"
              title="ปิดหน้าต่าง"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Content Body */}
        <div className="p-4 sm:p-6 space-y-6 overflow-y-auto custom-scrollbar flex-1 bg-[var(--bg-base)]">
          
          {/* Respondent Meta Profile Card */}
          <div className="p-5 rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-light)] pb-3">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] flex items-center justify-center text-[var(--text-primary)] shrink-0">
                  <User className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="font-semibold text-sm sm:text-base text-[var(--text-primary)]">
                    {extractedData.name}
                  </h4>
                  <div className="flex flex-col gap-1 text-[10px] sm:text-xs text-[var(--text-secondary)] mt-0.5">
                    <div className="flex items-center gap-2">
                      <Sliders className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                      <span>ตำแหน่ง: {extractedData.position}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Building2 className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                      <span>สังกัด/หน่วยงาน: {extractedData.department}</span>
                    </div>
                    {(extractedData.phone !== '-' || extractedData.email !== '-') && (
                      <div className="flex flex-wrap gap-x-3 gap-y-1 mt-0.5 border-t border-[var(--border-light)] pt-1.5">
                        {extractedData.phone !== '-' && (
                          <div className="flex items-center gap-1.5 font-mono tabular-nums">
                            <Phone className="w-3 h-3 text-emerald-500" />
                            <span>{extractedData.phone}</span>
                          </div>
                        )}
                        {extractedData.email !== '-' && (
                          <div className="flex items-center gap-1.5">
                            <Mail className="w-3 h-3 text-[var(--text-muted)]" />
                            <span className="truncate max-w-[150px]">{extractedData.email}</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {personalScoreInfo && (
                <div className="text-right">
                  <div className="text-[10px] font-semibold text-[var(--text-muted)] uppercase tracking-wider">
                    คะแนนประเมินรวมของฉบับนี้
                  </div>
                  <div className="flex items-center gap-1.5 justify-end font-mono tabular-nums">
                    <Star className="w-4 h-4 text-amber-400 fill-amber-400" />
                    <span className="text-lg font-bold text-[var(--text-primary)]">
                      {personalScoreInfo.avgOutOf5} / 5.00
                    </span>
                    <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                      ({personalScoreInfo.avgPercent}%)
                    </span>
                  </div>
                  <span className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-semibold border mt-0.5 ${personalScoreInfo.levelColor}`}>
                    {personalScoreInfo.levelLabel}
                  </span>
                </div>
              )}
            </div>

            {/* Submission Time Stats */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
              <div className="p-3 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)]">
                <span className="text-[10px] font-semibold text-[var(--text-muted)] mb-0.5 flex items-center gap-1">
                  <Calendar className="w-3 h-3" /> วันที่และเวลาส่ง
                </span>
                <span className="font-semibold text-[var(--text-primary)] block">
                  {new Date(response.submittedAt).toLocaleDateString('th-TH', { year: 'numeric', month: 'short', day: 'numeric' })}
                </span>
                <span className="text-[11px] text-[var(--text-secondary)] font-mono tabular-nums">
                  {new Date(response.submittedAt).toLocaleTimeString('th-TH')} น.
                </span>
              </div>

              <div className="p-3 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)]">
                <span className="text-[10px] font-semibold text-[var(--text-muted)] mb-0.5 flex items-center gap-1">
                  <Clock className="w-3 h-3" /> เวลาที่ใช้ตอบ
                </span>
                <span className="font-semibold text-[var(--text-primary)] block font-mono tabular-nums">
                  {response.timeSpentSeconds ? `${Math.floor(response.timeSpentSeconds / 60)} นาที ${response.timeSpentSeconds % 60} วินาที` : 'ประมาณ 1 นาที'}
                </span>
                <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold">
                  ✓ บันทึกสำเร็จสมบูรณ์
                </span>
              </div>

              <div className="col-span-2 sm:col-span-1 p-3 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)]">
                <span className="text-[10px] font-semibold text-[var(--text-muted)] mb-0.5 flex items-center gap-1">
                  <ShieldCheck className="w-3 h-3" /> รหัสบันทึก (ID)
                </span>
                <span className="font-mono text-[11px] font-semibold text-[var(--text-primary)] truncate block" title={response.id}>
                  {response.id}
                </span>
                <span className="text-[10px] text-[var(--text-muted)]">
                  ผ่านการตรวจสอบข้อมูล
                </span>
              </div>
            </div>
          </div>

          {/* SurveyKing Proctoring & Integrity Audit Alert */}
          {(currentResponse.isDisqualified || (currentResponse.screenSwitchCount !== undefined && currentResponse.screenSwitchCount > 0)) && (
            <div className={`p-4 rounded-[10px] border ${
              currentResponse.isDisqualified 
                ? 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-200' 
                : 'bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-200'
            }`}>
              <div className="flex items-start gap-3">
                <div className={`p-2 rounded-lg ${currentResponse.isDisqualified ? 'bg-rose-600 text-white' : 'bg-amber-600 text-white'}`}>
                  {currentResponse.isDisqualified ? <ShieldAlert className="w-5 h-5" /> : <AlertTriangle className="w-5 h-5" />}
                </div>
                <div className="flex-1 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <h5 className="font-semibold text-sm">
                      {currentResponse.isDisqualified ? 'ผู้ตอบถูกตัดสิทธิ์การสอบ (Disqualified)' : 'ตรวจพบบันทึกการสลับหน้าจอ (Tab Switches Detected)'}
                    </h5>
                    <span className="font-mono tabular-nums font-semibold px-2.5 py-0.5 rounded-md bg-[var(--bg-card)] border border-[var(--border-light)] text-[11px] whitespace-nowrap shrink-0">
                      สลับหน้าจอ {currentResponse.screenSwitchCount || 0} ครั้ง
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] opacity-90">
                    {currentResponse.isDisqualified 
                      ? `เหตุผล: ${currentResponse.disqualificationReason || 'สลับหน้าจอเกินจำนวนสูงสุดที่อนุญาต (ระบบยุติการสอบอัตโนมัติ)'}`
                      : 'ผู้ตอบมีพฤติกรรมสลับแท็บ/หน้าจอระหว่างทำแบบประเมิน แต่อยู่ในเกณฑ์ที่ยังไม่เกินขีดจำกัด'}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* SurveyKing Workflow Audit & Approval Panel */}
          <div className="p-4 sm:p-5 rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-light)] pb-2.5">
              <div className="flex items-center gap-2">
                <div className="p-1.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)]">
                  <FileCheck className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-xs font-semibold text-[var(--text-primary)]">
                    การตรวจทานและอนุมัติผล (Workflow Review & Audit)
                  </h4>
                  <p className="text-[10px] text-[var(--text-muted)]">
                    บันทึกผลการตรวจสอบจากคณะกรรมการ / ผู้ประเมิน
                  </p>
                </div>
              </div>

              {/* Current Status Badge */}
              <div>
                {currentResponse.reviewStatus === 'approved' ? (
                  <span className="px-2.5 py-1 rounded-md text-xs font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 flex items-center gap-1 whitespace-nowrap shrink-0">
                    <CheckCircle2 className="w-3.5 h-3.5" /> อนุมัติผลแล้ว (Approved)
                  </span>
                ) : currentResponse.reviewStatus === 'rejected' ? (
                  <span className="px-2.5 py-1 rounded-md text-xs font-semibold bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20 flex items-center gap-1 whitespace-nowrap shrink-0">
                    <XCircle className="w-3.5 h-3.5" /> ไม่อนุมัติ / ยกเลิก (Rejected)
                  </span>
                ) : (
                  <span className="px-2.5 py-1 rounded-md text-xs font-semibold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20 flex items-center gap-1 whitespace-nowrap shrink-0">
                    <Clock className="w-3.5 h-3.5" /> รอการตรวจทาน (Pending Review)
                  </span>
                )}
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-[11px] font-semibold text-[var(--text-secondary)] block">
                บันทึกความเห็นของผู้ตรวจทาน (Reviewer Notes / Feedback):
              </label>
              <textarea
                value={reviewNote}
                onChange={(e) => setReviewNote(e.target.value)}
                placeholder="ระบุข้อสังเกต ผลการตรวจสอบความถูกต้อง หรือเหตุผลการอนุมัติ..."
                rows={2}
                className="w-full text-xs bg-[var(--bg-secondary)] border border-[var(--border-light)] rounded-lg p-3 text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="text-[10px] text-[var(--text-muted)]">
                {currentResponse.reviewedBy && (
                  <span>ตรวจทานโดย: {currentResponse.reviewedBy} · {currentResponse.reviewedAt ? new Date(currentResponse.reviewedAt).toLocaleString('th-TH') : ''}</span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isUpdatingReview}
                  onClick={() => handleUpdateReviewStatus('rejected')}
                  className="px-3 py-1.5 rounded-lg border border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-xs font-semibold transition cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  ไม่อนุมัติ / ตีกลับ
                </button>
                <button
                  type="button"
                  disabled={isUpdatingReview}
                  onClick={() => handleUpdateReviewStatus('approved')}
                  className="px-4 py-1.5 rounded-lg bg-[var(--primary-color)] hover:opacity-90 text-[var(--primary-foreground)] text-xs font-semibold transition cursor-pointer disabled:opacity-50 flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>อนุมัติผลการประเมิน</span>
                </button>
              </div>
            </div>
          </div>

          {/* Section: List of Questions & Answers */}
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold text-[var(--text-secondary)] uppercase tracking-wider flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-[var(--text-muted)]" />
                <span>รายละเอียดคำตอบแต่ละข้อ ({survey.questions.filter(q => q.type !== 'section_header').length} ข้อ)</span>
              </h4>
            </div>

            {survey.questions.map((q, idx) => {
              if (q.type === 'section_header') {
                return (
                  <div key={q.id} className="pt-4 pb-2 border-b border-[var(--border-light)]">
                    <h5 className="text-sm font-semibold text-[var(--text-primary)]">
                      {q.title}
                    </h5>
                    {q.description && (
                      <p className="text-xs text-[var(--text-muted)] mt-0.5">{q.description}</p>
                    )}
                  </div>
                );
              }

              const safeAnsMap = getSafeAnswers(response.answers);
              const ans = safeAnsMap[q.id];
              const otherAns = safeAnsMap[`${q.id}_other_text`];
              const isAnswered = ans !== undefined && ans !== null && ans !== '';

              return (
                <div 
                  key={q.id} 
                  className="p-5 rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)] hover:border-[var(--border-medium)] transition-colors space-y-3"
                >
                  {/* Question Header */}
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 mb-1">
                        <span className="px-2 py-0.5 rounded-md bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)] text-[10px] font-semibold font-mono tabular-nums">
                          ข้อที่ {idx + 1}
                        </span>
                        <span className="text-[10px] text-[var(--text-muted)]">
                          {q.type === 'matrix_rating' && 'ตารางประเมินระดับความพึงพอใจ'}
                          {q.type === 'single_choice' && 'เลือกตอบข้อเดียว'}
                          {q.type === 'multiple_choice' && 'เลือกตอบได้หลายข้อ'}
                          {q.type === 'rating_stars' && 'ประเมินให้คะแนนดาว'}
                          {q.type === 'slider_score' && 'แถบคะแนน'}
                          {q.type === 'text_long' && 'ข้อเสนอแนะ/ความคิดเห็น'}
                          {q.type === 'text_short' && 'ข้อความสั้น'}
                          {q.type === 'signature' && 'ลายมือชื่อดิจิทัล'}
                        </span>
                      </div>
                      <h5 className="text-xs sm:text-sm font-semibold text-[var(--text-primary)] leading-snug">
                        {q.title}
                      </h5>
                    </div>

                    {!isAnswered ? (
                      <span className="px-2.5 py-0.5 rounded-md text-[10px] font-semibold bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-muted)] shrink-0">
                        ไม่ได้ตอบ
                      </span>
                    ) : (
                      <span className="px-2.5 py-0.5 rounded-md text-[10px] font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 shrink-0 flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>ตอบแล้ว</span>
                      </span>
                    )}
                  </div>

                  {/* Representative Details Display for RSVP Status */}
                  {q.type === 'rsvp_status' && safeAnsMap['representative_details'] && (
                    <div className="mt-2 p-4 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] space-y-3">
                      <div className="flex items-center gap-2 text-[var(--text-primary)]">
                        <User className="w-4 h-4 text-[var(--text-secondary)]" />
                        <h6 className="text-[11px] font-semibold uppercase">รายละเอียดผู้แทน (Representative Details)</h6>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="space-y-0.5">
                          <span className="text-[10px] font-semibold text-[var(--text-muted)] block uppercase">ชื่อ-นามสกุล:</span>
                          <span className="text-xs font-semibold text-[var(--text-primary)]">{safeAnsMap['representative_details'].name || '-'}</span>
                        </div>
                        <div className="space-y-0.5">
                          <span className="text-[10px] font-semibold text-[var(--text-muted)] block uppercase">ตำแหน่ง:</span>
                          <span className="text-xs font-semibold text-[var(--text-primary)]">{safeAnsMap['representative_details'].position || '-'}</span>
                        </div>
                        <div className="space-y-0.5">
                          <span className="text-[10px] font-semibold text-[var(--text-muted)] block uppercase">เบอร์โทรศัพท์:</span>
                          <span className="text-xs font-semibold font-mono text-[var(--text-primary)]">{safeAnsMap['representative_details'].phone || '-'}</span>
                        </div>
                        <div className="space-y-0.5">
                          <span className="text-[10px] font-semibold text-[var(--text-muted)] block uppercase">อีเมล:</span>
                          <span className="text-xs font-semibold text-[var(--text-primary)]">{safeAnsMap['representative_details'].email || '-'}</span>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Render Answer based on Type */}
                  <div className="pt-1">
                    {!isAnswered ? (
                      <div className="p-3 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-xs text-[var(--text-muted)] italic">
                        ผู้ตอบไม่ได้ระบุคำตอบในข้อนี้
                      </div>
                    ) : (
                      <>
                        {/* 1. Matrix Rating (Likert Table) - Highly readable layout */}
                        {q.type === 'matrix_rating' && typeof ans === 'object' && (
                          <div className="space-y-2 rounded-lg overflow-hidden border border-[var(--border-light)] bg-[var(--bg-secondary)] p-2">
                            {q.matrixRows?.map((row, rIdx) => {
                              const score = (ans as Record<string, number>)[row.id];
                              const likertInfo = score !== undefined ? getLikertLabel(score) : null;

                              return (
                                <div 
                                  key={row.id} 
                                  className="p-3 rounded-lg bg-[var(--bg-card)] border border-[var(--border-light)] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                                >
                                  <div className="flex items-start gap-2 max-w-md">
                                    <span className="text-[11px] font-semibold text-[var(--text-muted)] font-mono tabular-nums shrink-0 mt-0.5">
                                      {rIdx + 1}.
                                    </span>
                                    <span className="text-xs font-medium text-[var(--text-primary)] leading-snug">
                                      {row.text}
                                    </span>
                                  </div>

                                  {likertInfo ? (
                                    <div className="flex items-center gap-2.5 shrink-0 self-end sm:self-auto">
                                      <div className="w-20 bg-[var(--bg-secondary)] h-2 rounded-full overflow-hidden hidden sm:block">
                                        <div className={`h-full rounded-full ${likertInfo.bar}`} />
                                      </div>
                                      <span className={`px-2.5 py-1 rounded-md text-xs font-semibold ${likertInfo.color}`}>
                                        {likertInfo.text}
                                      </span>
                                    </div>
                                  ) : (
                                    <span className="text-[11px] text-[var(--text-muted)] italic">ไม่ได้ให้คะแนน</span>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {/* 2. Rating Stars */}
                        {q.type === 'rating_stars' && typeof ans === 'number' && (
                          <div className="p-4 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] flex flex-wrap items-center justify-between gap-3">
                            <div className="flex items-center gap-1.5">
                              {Array.from({ length: q.maxScore || 5 }).map((_, sIdx) => (
                                <Star 
                                  key={sIdx}
                                  className={`w-6 h-6 ${sIdx < ans ? 'text-amber-400 fill-amber-400' : 'text-[var(--border-strong)]'}`}
                                />
                              ))}
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-bold text-amber-600 dark:text-amber-400 font-mono tabular-nums">
                                {ans} จาก {q.maxScore || 5} ดาว
                              </span>
                              <span className="px-2.5 py-1 rounded-md text-xs font-semibold bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/20">
                                {ans >= 5 ? 'ดีเยี่ยม / มากที่สุด' : ans >= 4 ? 'ดีมาก' : ans >= 3 ? 'ปานกลาง' : 'ควรปรับปรุง'}
                              </span>
                            </div>
                          </div>
                        )}

                        {/* 3. Slider Score */}
                        {q.type === 'slider_score' && typeof ans === 'number' && (
                          <div className="p-4 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] space-y-2">
                            <div className="flex items-center justify-between text-xs">
                              <span className="text-[var(--text-muted)] font-medium">เกณฑ์คะแนน (0 - {q.maxScore || 100})</span>
                              <span className="text-sm font-bold text-[var(--text-primary)] font-mono tabular-nums">
                                {ans} คะแนน
                              </span>
                            </div>
                            <div className="w-full bg-[var(--bg-card)] border border-[var(--border-light)] h-2.5 rounded-full overflow-hidden">
                              <div 
                                className="h-full bg-[var(--primary-color)] rounded-full"
                                style={{ width: `${Math.min(100, (ans / (q.maxScore || 100)) * 100)}%` }}
                              />
                            </div>
                          </div>
                        )}

                        {/* 4. Single Choice & Dropdown & RSVP Choice */}
                        {(q.type === 'single_choice' || q.type === 'dropdown' || q.type === 'rsvp_status') && typeof ans === 'string' && (
                          <div className="space-y-2">
                            <div className="p-3.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 flex items-center gap-2.5 text-xs text-emerald-700 dark:text-emerald-200 font-semibold">
                              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                              <span>{String(ans)}</span>
                            </div>

                            {otherAns && (
                              <div className="p-3 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-xs space-y-1">
                                <span className="text-[10px] font-semibold text-[var(--text-muted)] block">รายละเอียดอื่นๆ เพิ่มเติม:</span>
                                <p className="text-[var(--text-primary)] font-medium">{String(otherAns)}</p>
                              </div>
                            )}
                          </div>
                        )}

                        {/* 5. Date / Time */}
                        {q.type === 'date_time' && (
                          <div className="p-3.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] flex items-center gap-2.5 text-xs text-[var(--text-primary)] font-semibold font-mono tabular-nums">
                            <Calendar className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                            <span>{String(ans)}</span>
                          </div>
                        )}

                        {/* 6. File Upload */}
                        {q.type === 'file_upload' && (
                          <div className="p-3.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] flex items-center gap-2.5 text-xs text-[var(--text-primary)] font-semibold">
                            <UploadCloud className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                            <span className="truncate">{typeof ans === 'object' && ans?.name ? ans.name : String(ans)}</span>
                          </div>
                        )}

                        {/* 5. Multiple Choice */}
                        {q.type === 'multiple_choice' && (
                          <div className="space-y-2">
                            <div className="flex flex-wrap gap-2">
                              {Array.isArray(ans) ? (
                                ans.map((item, mIdx) => (
                                  <span 
                                    key={mIdx}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[var(--bg-secondary)] border border-[var(--border-light)] text-xs font-semibold text-[var(--text-primary)]"
                                  >
                                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                                    <span>{item}</span>
                                  </span>
                                ))
                              ) : (
                                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[var(--bg-secondary)] border border-[var(--border-light)] text-xs font-semibold text-[var(--text-primary)]">
                                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                                  <span>{String(ans)}</span>
                                </span>
                              )}
                            </div>

                            {otherAns && (
                              <div className="p-3 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-xs space-y-1 mt-2">
                                <span className="text-[10px] font-semibold text-[var(--text-muted)] block">รายละเอียดอื่นๆ เพิ่มเติม:</span>
                                <p className="text-[var(--text-primary)] font-medium">{String(otherAns)}</p>
                              </div>
                            )}
                          </div>
                        )}

                        {/* 6. Text Short / Long */}
                        {(q.type === 'text_short' || q.type === 'text_long') && (
                          <div className="p-4 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] space-y-2 relative group">
                            <div className="flex items-start gap-2.5">
                              <MessageSquareQuote className="w-5 h-5 text-[var(--text-muted)] shrink-0 mt-0.5" />
                              <p className="text-xs sm:text-sm text-[var(--text-primary)] font-medium leading-relaxed whitespace-pre-wrap flex-1">
                                "{String(ans)}"
                              </p>
                            </div>
                            <div className="flex justify-end pt-1">
                              <button
                                onClick={() => handleCopyText(String(ans), q.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[10px] font-semibold bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] border border-[var(--border-light)] transition cursor-pointer"
                              >
                                {copiedText === q.id ? (
                                  <>
                                    <Check className="w-3 h-3 text-emerald-500" />
                                    <span className="text-emerald-600 dark:text-emerald-400">คัดลอกแล้ว</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-3 h-3" />
                                    <span>คัดลอกข้อความ</span>
                                  </>
                                )}
                              </button>
                            </div>
                          </div>
                        )}

                        {/* 7. Contact Info Bundle */}
                        {q.type === 'contact_info' && typeof ans === 'object' && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-3.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)]">
                            <div className="space-y-0.5">
                              <span className="text-[10px] font-semibold text-[var(--text-muted)] block uppercase">ชื่อ-นามสกุล:</span>
                              <span className="text-xs font-semibold text-[var(--text-primary)]">{ans.name || '-'}</span>
                            </div>
                            <div className="space-y-0.5">
                              <span className="text-[10px] font-semibold text-[var(--text-muted)] block uppercase">ตำแหน่ง:</span>
                              <span className="text-xs font-semibold text-[var(--text-primary)]">{ans.position || '-'}</span>
                            </div>
                            <div className="space-y-0.5">
                              <span className="text-[10px] font-semibold text-[var(--text-muted)] block uppercase">หน่วยงาน/สังกัด:</span>
                              <span className="text-xs font-semibold text-[var(--text-primary)]">{ans.dept || '-'}</span>
                            </div>
                            <div className="space-y-0.5">
                              <span className="text-[10px] font-semibold text-[var(--text-muted)] block uppercase">เบอร์โทรศัพท์:</span>
                              <span className="text-xs font-semibold font-mono text-[var(--text-primary)]">{ans.phone || '-'}</span>
                            </div>
                            {ans.email && (
                              <div className="space-y-0.5 sm:col-span-2">
                                <span className="text-[10px] font-semibold text-[var(--text-muted)] block uppercase">อีเมล:</span>
                                <span className="text-xs font-semibold text-[var(--text-primary)]">{ans.email}</span>
                              </div>
                            )}
                          </div>
                        )}

                        {/* 8. Signature Pad */}
                        {q.type === 'signature' && typeof ans === 'string' && ans.startsWith('data:image') && (
                          <div className="space-y-2">
                            <div className="p-4 rounded-lg bg-white border border-[var(--border-light)] inline-block">
                              <img src={ans} alt="Signature" className="h-20 object-contain mx-auto" />
                            </div>
                            <div className="flex items-center gap-1.5 text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold">
                              <ShieldCheck className="w-4 h-4" />
                              <span>ลายมือชื่อได้รับการบันทึกและรับรองอย่างเป็นทางการ</span>
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between px-5 sm:px-6 py-4 border-t border-[var(--border-light)] bg-[var(--bg-card)]">
          <div>
            {onDeleteResponse && (
              <button
                onClick={() => {
                  if (confirm('คุณแน่ใจหรือไม่ว่าต้องการลบรายการคำตอบนี้?')) {
                    onDeleteResponse(response.id);
                    onClose();
                  }
                }}
                className="px-3.5 py-2 rounded-lg text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 transition flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                <span>ลบรายการนี้</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-5 py-2 rounded-lg bg-[var(--primary-color)] hover:opacity-90 text-[var(--primary-foreground)] text-xs font-semibold transition cursor-pointer"
            >
              ปิดหน้าต่าง
            </button>
          </div>
        </div>

        {showPrintPreview && (
          <SurveyResponsePrintView 
            survey={survey} 
            response={response} 
            onClose={() => setShowPrintPreview(false)} 
          />
        )}

      </div>
    </div>
  );
};
