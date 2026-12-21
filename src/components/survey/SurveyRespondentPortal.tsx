import React, { useState, useRef, useEffect, useMemo } from 'react';
import { 
  CheckCircle2, 
  Send, 
  ArrowLeft, 
  ArrowRight, 
  Star, 
  CircleDot, 
  CheckSquare, 
  AlertCircle, 
  FileText, 
  Sparkles, 
  Clock, 
  Calendar, 
  PenTool, 
  UploadCloud, 
  RotateCcw,
  Check,
  Building,
  User,
  Phone,
  Mail,
  GitBranch,
  QrCode,
  Printer,
  Download,
  MapPin,
  FileCheck,
  UserCheck,
  XCircle,
  Share2,
  Sliders,
  PauseCircle,
  Award,
  Timer,
  Trophy,
  HelpCircle,
  ArrowUpDown,
  Layers,
  ShieldAlert,
  Shield,
  Lock
} from 'lucide-react';
import { Survey, SurveyResponse, SurveyQuestion } from '../../types/survey';
import { evaluateQuestionState, getReadableRuleDescription } from '../../utils/surveyLogicEngine';
import { 
  getMergedThemeConfig, 
  getFontFamilyClass, 
  getBorderRadiusClass, 
  getCardShadowClass 
} from '../../data/surveyThemes';
import { getResolvedSurveyLogoUrl, getSystemBrandingInfo } from '../../utils/surveyLogoHelper';

interface SurveyRespondentPortalProps {
  survey: Survey;
  onSubmit?: (response: Omit<SurveyResponse, 'id' | 'submittedAt'>) => Promise<boolean>;
  onBack?: () => void;
  onClose?: () => void;
  isReadonlyPreview?: boolean;
  isEmbedded?: boolean;
}

export const SurveyRespondentPortal: React.FC<SurveyRespondentPortalProps> = ({
  survey,
  onSubmit,
  onBack,
  isEmbedded = false,
}) => {
  const [answers, setAnswers] = useState<Record<string, any>>({});
  const [otherTexts, setOtherTexts] = useState<Record<string, string>>({});
  const [contactInfo, setContactInfo] = useState({ name: '', phone: '', email: '', dept: '', position: '' });
  const [representativeInfo, setRepresentativeInfo] = useState({ name: '', position: '', phone: '', email: '' });
  const [validationErrors, setValidationErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [startTime] = useState<number>(Date.now());

  // SurveyKing Enterprise states: Exam, Timer, Paging
  const [currentPageIndex, setCurrentPageIndex] = useState(0);
  const [examResult, setExamResult] = useState<{
    earnedScore: number;
    maxScore: number;
    percentEarned: number;
    isPassed: boolean;
  } | null>(null);
  const [showCertificateModal, setShowCertificateModal] = useState(false);
  const [showAnswersReview, setShowAnswersReview] = useState(false);

  // SurveyKing Enterprise Proctoring & Anti-Cheating
  const antiCheatingEnabled = Boolean(survey.settings?.antiCheatingEnabled);
  const maxAllowedSwitches = Math.max(1, survey.settings?.maxScreenSwitches || 3);
  const [screenSwitchCount, setScreenSwitchCount] = useState(0);
  const [showCheatingWarningModal, setShowCheatingWarningModal] = useState(false);
  const [isDisqualified, setIsDisqualified] = useState(false);
  const [disqualificationReason, setDisqualificationReason] = useState<string>('');

  // Countdown timer for Exam Mode
  const timeLimitMinutes = survey.settings?.isExamMode ? (survey.settings?.timeLimitMinutes || 0) : 0;
  const [timeLeftSeconds, setTimeLeftSeconds] = useState<number>(timeLimitMinutes * 60);

  // SurveyKing Access Control Gate (Password / Whitelist) & Practice Mode
  const requiresPasswordGate = Boolean(survey.settings?.isPasswordProtected && (survey.settings?.hasPassword || survey.settings?.password));
  const requiresWhitelistGate = Boolean(survey.settings?.whitelistEnabled && ((survey.settings?.whitelistCount || 0) > 0 || (Array.isArray(survey.settings?.whitelistEntries) && survey.settings.whitelistEntries.length > 0)));
  const [isAccessVerified, setIsAccessVerified] = useState<boolean>(!(requiresPasswordGate || requiresWhitelistGate));
  const [accessPassword, setAccessPassword] = useState<string>('');
  const [whitelistIdentity, setWhitelistIdentity] = useState<string>('');
  const [accessError, setAccessError] = useState<string | null>(null);
  const [isVerifyingAccess, setIsVerifyingAccess] = useState<boolean>(false);
  const [isPracticeMode, setIsPracticeMode] = useState<boolean>(false);

  const handleVerifyAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    setAccessError(null);
    setIsVerifyingAccess(true);
    try {
      const res = await fetch(`/api/surveys/${survey.id}/verify-access`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          password: accessPassword.trim(),
          whitelistIdentity: whitelistIdentity.trim(),
        }),
      });
      const data = await res.json();
      if (data.allowed) {
        setIsAccessVerified(true);
        if (whitelistIdentity.trim() && !contactInfo.email && whitelistIdentity.includes('@')) {
          setContactInfo(prev => ({ ...prev, email: whitelistIdentity.trim() }));
        }
      } else {
        setAccessError(data.message || 'ข้อมูลยืนยันสิทธิ์ไม่ถูกต้อง');
      }
    } catch {
      setAccessError('ไม่สามารถเชื่อมต่อเพื่อตรวจสอบสิทธิ์ได้ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsVerifyingAccess(false);
    }
  };

  // Signature canvas
  const signatureCanvasRef = useRef<HTMLCanvasElement>(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const [hasSignature, setHasSignature] = useState(false);

  // Set answer
  const handleSetAnswer = (qId: string, val: any) => {
    setAnswers(prev => ({ ...prev, [qId]: val }));
    if (validationErrors[qId]) {
      setValidationErrors(prev => {
        const next = { ...prev };
        delete next[qId];
        return next;
      });
    }
  };

  // Multiple choice toggle
  const handleToggleMultipleChoice = (qId: string, optText: string) => {
    const currentList: string[] = answers[qId] || [];
    const nextList = currentList.includes(optText)
      ? currentList.filter(item => item !== optText)
      : [...currentList, optText];
    handleSetAnswer(qId, nextList);
  };

  // Matrix cell select
  const handleSelectMatrixCell = (qId: string, rowId: string, colScore: number) => {
    const currentMatrix = answers[qId] || {};
    handleSetAnswer(qId, { ...currentMatrix, [rowId]: colScore });
  };

  // Signature Canvas Drawing
  const startDrawing = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    const canvas = signatureCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    setIsDrawing(true);
    const rect = canvas.getBoundingClientRect();
    const x = 'touches' in e ? e.touches[0].clientX - rect.left : e.clientX - rect.left;
    const y = 'touches' in e ? e.touches[0].clientY - rect.top : e.clientY - rect.top;

    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
  };

  const draw = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    if (!isDrawing) return;
    const canvas = signatureCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    const x = 'touches' in e ? e.touches[0].clientX - rect.left : e.clientX - rect.left;
    const y = 'touches' in e ? e.touches[0].clientY - rect.top : e.clientY - rect.top;

    ctx.lineTo(x, y);
    ctx.stroke();
    setHasSignature(true);
  };

  const stopDrawing = () => {
    if (!isDrawing) return;
    setIsDrawing(false);
    const canvas = signatureCanvasRef.current;
    if (canvas) {
      const sigQ = survey.questions.find(q => q.type === 'signature');
      if (sigQ) {
        handleSetAnswer(sigQ.id, canvas.toDataURL('image/png'));
      }
    }
  };

  const clearSignature = () => {
    const canvas = signatureCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      setHasSignature(false);
      const sigQ = survey.questions.find(q => q.type === 'signature');
      if (sigQ) {
        handleSetAnswer(sigQ.id, null);
      }
    }
  };

  // SurveyKing Shuffling Engine (Questions & Options)
  const processedQuestions = useMemo(() => {
    let list = [...survey.questions];
    if (survey.settings?.shuffleQuestions) {
      const nonHeaders = list.filter(q => q.type !== 'section_header');
      for (let i = nonHeaders.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [nonHeaders[i], nonHeaders[j]] = [nonHeaders[j], nonHeaders[i]];
      }
      list = nonHeaders;
    }
    if (survey.settings?.shuffleOptions) {
      list = list.map(q => {
        if ((q.type === 'single_choice' || q.type === 'multiple_choice') && q.options && q.options.length > 1) {
          const opts = [...q.options];
          for (let i = opts.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [opts[i], opts[j]] = [opts[j], opts[i]];
          }
          return { ...q, options: opts };
        }
        return q;
      });
    }
    return list;
  }, [survey.questions, survey.settings?.shuffleQuestions, survey.settings?.shuffleOptions]);

  // Compute dynamic question visibility & requirements based on conditional logic
  const questionStates = useMemo(() => {
    const states: Record<string, { isVisible: boolean; isRequired: boolean; isTriggered: boolean; triggeredReason?: string }> = {};
    processedQuestions.forEach(q => {
      const res = evaluateQuestionState(q, processedQuestions, answers);
      states[q.id] = {
        isVisible: res.isVisible,
        isRequired: res.isRequired,
        isTriggered: res.activeRules.length > 0,
        triggeredReason: res.activeRules.length > 0 ? getReadableRuleDescription(res.activeRules[0], processedQuestions) : undefined
      };
    });
    return states;
  }, [processedQuestions, answers]);

  // List of questions currently visible to the respondent
  const visibleQuestions = useMemo(() => {
    return processedQuestions.filter(q => {
      const state = questionStates[q.id];
      return state ? state.isVisible : true;
    });
  }, [processedQuestions, questionStates]);

  // Progress Calculation based ONLY on visible questions
  const totalQuestions = visibleQuestions.filter(q => q.type !== 'section_header').length;
  const answeredCount = visibleQuestions.filter(q => {
    if (q.type === 'section_header') return false;
    const ans = answers[q.id];
    if (ans === undefined || ans === null || ans === '') return false;
    if (Array.isArray(ans) && ans.length === 0) return false;
    if (typeof ans === 'object' && Object.keys(ans).length === 0) return false;
    return true;
  }).length;

  const progressPercent = totalQuestions > 0 ? Math.round((answeredCount / totalQuestions) * 100) : 0;

  // Paging Support (SurveyKing Multi-Page Wizard)
  const isPagingEnabled = Boolean(survey.settings?.enablePaging);
  const questionsPerPage = Math.max(1, survey.settings?.questionsPerPage || 3);

  const pagedQuestions = useMemo(() => {
    if (!isPagingEnabled) return [visibleQuestions];
    const pages: SurveyQuestion[][] = [];
    for (let i = 0; i < visibleQuestions.length; i += questionsPerPage) {
      pages.push(visibleQuestions.slice(i, i + questionsPerPage));
    }
    return pages.length > 0 ? pages : [[]];
  }, [isPagingEnabled, visibleQuestions, questionsPerPage]);

  const currentQuestionsToRender = isPagingEnabled
    ? (pagedQuestions[currentPageIndex] || [])
    : visibleQuestions;

  const isFirstPage = currentPageIndex === 0;
  const isLastPage = currentPageIndex >= pagedQuestions.length - 1;

  const handleNextPage = () => {
    const curQuestions = pagedQuestions[currentPageIndex] || [];
    const errors: Record<string, string> = {};
    curQuestions.forEach(q => {
      const state = questionStates[q.id];
      const isReq = state ? state.isRequired : q.required;
      if (!isReq || q.type === 'section_header') return;
      const val = answers[q.id];
      if (val === undefined || val === null || val === '') {
        errors[q.id] = 'กรุณาตอบคำถามข้อนี้';
      }
    });

    if (Object.keys(errors).length > 0) {
      setValidationErrors(errors);
      const firstErrKey = Object.keys(errors)[0];
      const el = document.getElementById(`q_box_${firstErrKey}`);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    setValidationErrors({});
    setCurrentPageIndex(prev => Math.min(pagedQuestions.length - 1, prev + 1));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handlePrevPage = () => {
    setCurrentPageIndex(prev => Math.max(0, prev - 1));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Validation & Submit
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const errors: Record<string, string> = {};

    // Validate only currently visible questions
    visibleQuestions.forEach(q => {
      const state = questionStates[q.id];
      const isReq = state ? state.isRequired : q.required;

      if (!isReq || q.type === 'section_header') return;

      const val = answers[q.id];
      
      // Special validation for RSVP Representative
      if (q.type === 'rsvp_status' && typeof val === 'string' && val.includes('ผู้แทน')) {
        if (!representativeInfo.name.trim()) errors[`${q.id}_rep_name`] = 'กรุณาระบุชื่อผู้แทน';
        if (!representativeInfo.position.trim()) errors[`${q.id}_rep_position`] = 'กรุณาระบุตำแหน่งผู้แทน';
        if (!representativeInfo.phone.trim()) errors[`${q.id}_rep_phone`] = 'กรุณาระบุเบอร์โทรศัพท์ผู้แทน';
      }

      if (val === undefined || val === null || val === '') {
        errors[q.id] = 'กรุณาตอบคำถามข้อนี้';
        return;
      }

      if (q.type === 'multiple_choice' && Array.isArray(val) && val.length === 0) {
        errors[q.id] = 'กรุณาเลือกคำตอบอย่างน้อย 1 ข้อ';
      }

      if (q.type === 'matrix_rating') {
        const rowCount = q.matrixRows?.length || 0;
        const answeredRows = Object.keys(val || {}).length;
        if (answeredRows < rowCount) {
          errors[q.id] = `กรุณาให้คะแนนครบทุกประเด็น (${answeredRows}/${rowCount} ข้อ)`;
        }
      }

      if (q.type === 'signature' && !hasSignature && !val) {
        errors[q.id] = 'กรุณาวาดลายมือชื่อรับรอง';
      }
    });

    if (Object.keys(errors).length > 0) {
      setValidationErrors(errors);
      // Scroll to first error
      const firstErrKey = Object.keys(errors)[0];
      const el = document.getElementById(`q_box_${firstErrKey}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      return;
    }

    setIsSubmitting(true);
    const timeSpent = Math.max(1, Math.round((Date.now() - startTime) / 1000));

    // Combine other texts with answers
    const finalAnswers = { ...answers };
    Object.keys(otherTexts).forEach(qId => {
      if (otherTexts[qId]) {
        finalAnswers[`${qId}_other_text`] = otherTexts[qId];
      }
    });

    // Add representative info if applicable
    const rsvpStatusQ = survey.questions.find(q => q.type === 'rsvp_status');
    if (rsvpStatusQ && typeof finalAnswers[rsvpStatusQ.id] === 'string' && finalAnswers[rsvpStatusQ.id].includes('ผู้แทน')) {
      finalAnswers['representative_details'] = representativeInfo;
    }

    // Smart extract respondent name and department from answers if not in contactInfo
    let derivedName = contactInfo.name;
    let derivedDept = contactInfo.dept;
    let derivedPosition = contactInfo.position;

    if (!derivedName) {
      survey.questions.forEach(q => {
        if (q.type === 'section_header') return;
        const val = finalAnswers[q.id];
        if (typeof val === 'string' && val.trim() !== '') {
          const t = (q.title || '').toLowerCase();
          const qid = (q.id || '').toLowerCase();
          if (t.includes('ชื่อ') || qid.includes('name') || qid.includes('attendee')) {
            if (!derivedName) derivedName = val.trim();
          }
        }
      });
    }

    if (!derivedPosition) {
      survey.questions.forEach(q => {
        if (q.type === 'section_header') return;
        const val = finalAnswers[q.id];
        if (typeof val === 'string' && val.trim() !== '') {
          const t = (q.title || '').toLowerCase();
          const qid = (q.id || '').toLowerCase();
          if (t.includes('ตำแหน่ง') || qid.includes('position')) {
            if (!derivedPosition) derivedPosition = val.trim();
          }
        }
      });
    }

    if (!derivedDept) {
      survey.questions.forEach(q => {
        if (q.type === 'section_header') return;
        const val = finalAnswers[q.id];
        if (typeof val === 'string' && val.trim() !== '') {
          const t = (q.title || '').toLowerCase();
          const qid = (q.id || '').toLowerCase();
          if (t.includes('สังกัด') || t.includes('หน่วยงาน') || qid.includes('dept')) {
            if (!derivedDept) derivedDept = val.trim();
          }
        }
      });
    }

    // SurveyKing Exam Mode scoring calculation
    let earnedScore = 0;
    let maxTotalScore = 0;
    let isPassedExam = false;

    if (survey.settings?.isExamMode) {
      visibleQuestions.forEach(q => {
        if (q.points && q.points > 0) {
          maxTotalScore += q.points;
          const userAns = finalAnswers[q.id];
          if (q.correctOptionId && q.options) {
            const correctOpt = q.options.find(o => o.id === q.correctOptionId);
            if (correctOpt && (userAns === correctOpt.text || userAns === correctOpt.id)) {
              earnedScore += q.points;
            }
          }
        }
      });
      const passReq = survey.settings.passingScore ?? 70;
      const pctEarned = maxTotalScore > 0 ? Math.round((earnedScore / maxTotalScore) * 100) : 100;
      isPassedExam = pctEarned >= passReq;
      setExamResult({
        earnedScore,
        maxScore: maxTotalScore,
        percentEarned: pctEarned,
        isPassed: isPassedExam
      });
    }

    try {
      if (isPracticeMode) {
        // Practice / Self-Learning mode: show graded result & explanations without affecting official scores
        setIsSubmitted(true);
        setShowAnswersReview(true);
      } else if (onSubmit) {
        const success = await onSubmit({
          surveyId: survey.id,
          surveyTitle: survey.title,
          answers: finalAnswers,
          respondentName: derivedName || undefined,
          respondentDepartment: derivedDept || undefined,
          respondentPosition: derivedPosition || undefined,
          respondentPhone: contactInfo.phone || undefined,
          respondentEmail: contactInfo.email || (whitelistIdentity.includes('@') ? whitelistIdentity.trim() : undefined),
          timeSpentSeconds: timeSpent,
          score: survey.settings?.isExamMode ? earnedScore : undefined,
          maxScore: survey.settings?.isExamMode ? maxTotalScore : undefined,
          isPassed: survey.settings?.isExamMode ? isPassedExam : undefined,
          screenSwitchCount: antiCheatingEnabled ? screenSwitchCount : undefined,
          isDisqualified: isDisqualified ? true : undefined,
          disqualificationReason: isDisqualified ? disqualificationReason : undefined,
          reviewStatus: survey.settings?.requireApprovalWorkflow ? 'pending' : undefined,
          ...(requiresPasswordGate ? { accessPassword: accessPassword.trim() } : {}),
          ...(requiresWhitelistGate ? { whitelistIdentity: whitelistIdentity.trim() } : {}),
        } as any);

        if (success) {
          setIsSubmitted(true);
        }
      } else {
        // Preview mode simulated submit
        setIsSubmitted(true);
      }
    } catch (err) {
      console.error('Failed to submit survey:', err);
      setSubmitError('เกิดข้อผิดพลาดในการส่งข้อมูล กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Anti-Cheating Proctoring Screen Switch Detection
  useEffect(() => {
    if (!antiCheatingEnabled || isSubmitted || isDisqualified) return;

    const handleVisibilityChange = () => {
      if (document.hidden) {
        setScreenSwitchCount(prev => {
          const next = prev + 1;
          if (next >= maxAllowedSwitches) {
            setIsDisqualified(true);
            setDisqualificationReason(`สลับหน้าจอเกินจำนวนที่กำหนด (${next}/${maxAllowedSwitches} ครั้ง)`);
            setShowCheatingWarningModal(true);
            setTimeout(() => {
              const submitBtn = document.getElementById('survey_submit_btn');
              if (submitBtn) submitBtn.click();
            }, 1200);
          } else {
            setShowCheatingWarningModal(true);
          }
          return next;
        });
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [antiCheatingEnabled, maxAllowedSwitches, isSubmitted, isDisqualified]);

  // Countdown timer effect
  useEffect(() => {
    if (!survey.settings?.isExamMode || timeLimitMinutes <= 0 || isSubmitted) return;

    const timer = setInterval(() => {
      setTimeLeftSeconds(prev => {
        if (prev <= 1) {
          clearInterval(timer);
          const submitBtn = document.getElementById('survey_submit_btn');
          if (submitBtn) submitBtn.click();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [survey.settings?.isExamMode, timeLimitMinutes, isSubmitted]);

  const themeConfig = getMergedThemeConfig(survey.settings.themeConfig, survey.settings.themeColor);
  const primaryColor = themeConfig.primaryColor;
  const isRsvpOrAck = survey.settings.isRsvpForm || survey.category === 'rsvp_acknowledgment' || survey.settings.showRsvpReceipt;
  const refCode = `RSVP-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;

  const [copied, setCopied] = useState(false);

  const handleCopyLink = () => {
    const shareUrl = window.location.href.includes('/public/survey/')
      ? window.location.href
      : `${window.location.origin}/public/survey/${survey.id}`;
    navigator.clipboard.writeText(shareUrl).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  const handleReset = () => {
    setAnswers({});
    setOtherTexts({});
    setContactInfo({ name: '', phone: '', email: '', dept: '', position: '' });
    setValidationErrors({});
    setIsSubmitted(false);
    // Clear signature if canvas exists
    if (signatureCanvasRef.current) {
      clearSignature();
    }
  };

  // Quota & Schedule Window Checks
  const isQuotaReached = Boolean(
    survey.settings?.maxResponses &&
    survey.settings.maxResponses > 0 &&
    (survey.responseCount || 0) >= survey.settings.maxResponses
  );
  // Schedule Window Check
  const nowTimestamp = Date.now();
  const isBeforeStart = Boolean(survey.settings?.startDate && new Date(survey.settings.startDate).getTime() > nowTimestamp);
  const isAfterEnd = Boolean(survey.settings?.endDate && new Date(survey.settings.endDate).getTime() < nowTimestamp);
  const isClosedManually = survey.settings?.isOpen === false || survey.status === 'paused' || survey.status === 'closed';

  if ((isQuotaReached || isBeforeStart || isAfterEnd || isClosedManually) && !isSubmitted && !isPracticeMode) {
    const blockedTitle = isBeforeStart
      ? 'ยังไม่ถึงกำหนดเปิดรับคำตอบ'
      : isQuotaReached
      ? 'ได้รับคำตอบครบตามโควตาแล้ว'
      : 'แบบสำรวจปิดรับคำตอบแล้ว';
    const blockedMessage = isBeforeStart
      ? `แบบสำรวจนี้จะเปิดให้ตอบในวันที่ ${new Date(survey.settings.startDate!).toLocaleString('th-TH')}`
      : isAfterEnd
      ? `สิ้นสุดระยะเวลาเปิดรับคำตอบเมื่อวันที่ ${new Date(survey.settings.endDate!).toLocaleString('th-TH')}`
      : isQuotaReached
      ? (survey.settings.quotaReachedMessage || `แบบสำรวจนี้ได้รับคำตอบครบตามโควตาที่กำหนดไว้แล้ว (${survey.settings.maxResponses} รายการ)`)
      : 'ผู้ดูแลระบบได้ปิดรับคำตอบสำหรับแบบสำรวจนี้ชั่วคราว';
    return (
      <div
        className={`min-h-screen py-12 px-4 flex flex-col items-center justify-center ${getFontFamilyClass(themeConfig.fontFamily)}`}
        style={{ backgroundColor: themeConfig.bgColor }}
      >
        <div className="max-w-md w-full p-8 rounded-[12px] bg-[var(--vc-surface)] border border-[var(--vc-border)] text-center space-y-4">
          <div className="w-12 h-12 rounded-[10px] bg-[var(--vc-surface-subtle)] border border-[var(--vc-border)] text-[var(--vc-text-secondary)] mx-auto flex items-center justify-center">
            <PauseCircle className="w-6 h-6" />
          </div>
          <h2 className="text-lg font-semibold tracking-tight text-[var(--vc-text)]">{blockedTitle}</h2>
          <p className="text-xs text-[var(--vc-text-muted)] leading-relaxed">{blockedMessage}</p>
          <div className="flex items-center justify-center gap-2 pt-2">
            {survey.settings?.enablePracticeMode && survey.settings?.isExamMode && (
              <button
                type="button"
                onClick={() => setIsPracticeMode(true)}
                className="px-4 py-2 rounded-[8px] bg-[var(--vc-primary-bg)] hover:bg-[var(--vc-primary-hover)] text-[var(--vc-primary-text)] text-xs font-medium cursor-pointer"
              >
                ฝึกทำข้อสอบ (Practice Mode)
              </button>
            )}
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="px-4 py-2 rounded-[8px] bg-[var(--vc-surface)] border border-[var(--vc-border-strong)] hover:bg-[var(--vc-surface-hover)] text-xs font-medium text-[var(--vc-text)] cursor-pointer"
              >
                กลับสู่หน้ารายการ
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Access Control Gate (Password / Whitelist)
  if (!isAccessVerified && !isSubmitted && (requiresPasswordGate || requiresWhitelistGate)) {
    return (
      <div
        className={`min-h-screen py-12 px-4 flex flex-col items-center justify-center ${getFontFamilyClass(themeConfig.fontFamily)}`}
        style={{ backgroundColor: themeConfig.bgColor }}
      >
        <form
          onSubmit={handleVerifyAccess}
          className="max-w-md w-full p-7 rounded-[12px] bg-[var(--vc-surface)] border border-[var(--vc-border)] text-left space-y-5"
        >
          <div className="space-y-1.5">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--vc-text-muted)]">
              <Lock className="w-3.5 h-3.5" />
              <span>จำกัดสิทธิ์การเข้าถึง</span>
            </span>
            <h2 className="text-lg font-semibold tracking-tight text-[var(--vc-text)] leading-snug">
              {survey.title}
            </h2>
            <p className="text-xs text-[var(--vc-text-muted)]">
              กรุณายืนยันตัวตนหรือกรอกรหัสผ่านที่ได้รับจากหน่วยงานเพื่อเข้าทำแบบสำรวจ
            </p>
          </div>

          <div className="space-y-3.5">
            {requiresWhitelistGate && (
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[var(--vc-text)] block">
                  อีเมล หรือ รหัสผู้มีสิทธิ์ (Whitelist)
                </label>
                <input
                  type="text"
                  required
                  value={whitelistIdentity}
                  onChange={(e) => setWhitelistIdentity(e.target.value)}
                  placeholder="เช่น user@rayong.go.th หรือ DDPM-1001"
                  className="w-full h-[38px] px-3 rounded-[8px] bg-[var(--vc-bg)] border border-[var(--vc-border-strong)] text-xs text-[var(--vc-text)] outline-none"
                />
              </div>
            )}

            {requiresPasswordGate && (
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[var(--vc-text)] block">
                  รหัสผ่านเข้าทำแบบสำรวจ
                </label>
                <input
                  type="password"
                  required
                  value={accessPassword}
                  onChange={(e) => setAccessPassword(e.target.value)}
                  placeholder="กรอกรหัสผ่าน..."
                  className="w-full h-[38px] px-3 rounded-[8px] bg-[var(--vc-bg)] border border-[var(--vc-border-strong)] text-xs text-[var(--vc-text)] outline-none"
                />
              </div>
            )}
          </div>

          {accessError && (
            <div className="px-3 py-2 rounded-[8px] bg-rose-500/10 border border-rose-500/25 text-rose-600 dark:text-rose-400 text-xs">
              {accessError}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-1">
            {onBack ? (
              <button
                type="button"
                onClick={onBack}
                className="px-3.5 py-2 rounded-[8px] bg-[var(--vc-surface)] border border-[var(--vc-border-strong)] text-xs font-medium text-[var(--vc-text)] cursor-pointer"
              >
                ย้อนกลับ
              </button>
            ) : <span />}
            <button
              type="submit"
              disabled={isVerifyingAccess}
              className="px-5 py-2 rounded-[8px] bg-[var(--vc-primary-bg)] hover:bg-[var(--vc-primary-hover)] text-[var(--vc-primary-text)] text-xs font-medium disabled:opacity-50 cursor-pointer"
            >
              {isVerifyingAccess ? 'กำลังตรวจสอบ...' : 'ยืนยันเข้าทำแบบสำรวจ'}
            </button>
          </div>
        </form>
      </div>
    );
  }

  // Thank you page
  if (isSubmitted) {
    return (
      <div 
        className={`min-h-screen py-12 px-4 animate-fade-in flex flex-col items-center justify-center ${getFontFamilyClass(themeConfig.fontFamily)}`}
        style={{ backgroundColor: themeConfig.bgColor }}
      >
        <div className="max-w-2xl w-full space-y-8">
          {/* Confirmation Container */}
          <div className="relative p-8 sm:p-12 shadow-xl border border-slate-100 dark:border-slate-800/80 text-center overflow-hidden transition-colors duration-200"
            style={{ 
              backgroundColor: themeConfig.cardBgColor, 
              color: themeConfig.textColor,
              borderRadius: themeConfig.borderRadius === 'none' ? '0px' : themeConfig.borderRadius === 'md' ? '12px' : themeConfig.borderRadius === 'lg' ? '16px' : '24px',
              boxShadow: themeConfig.cardShadow === 'none' ? 'none' : '0 25px 50px -12px rgba(0, 0, 0, 0.08)'
            }}
          >
            {/* Success Badge */}
            <div className="relative flex justify-center mx-auto mb-6">
              <div className="relative w-20 h-20 rounded-full bg-emerald-600 text-white flex items-center justify-center shadow-sm">
                <CheckCircle2 className="w-11 h-11" />
              </div>
            </div>

            {/* Header Text */}
            <div className="space-y-3 max-w-lg mx-auto">
              <h2 className="text-3xl font-black tracking-tight" style={{ color: themeConfig.textColor }}>
                {survey.settings.thankYouTitle || 'ส่งข้อมูลแบบสำรวจสำเร็จ'}
              </h2>
              <p className="text-sm text-[var(--text-secondary)] leading-relaxed font-normal opacity-90">
                {survey.settings.thankYouMessage || 'สำนักงานป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง ขอขอบพระคุณเป็นอย่างสูงสำหรับความร่วมมือและข้อมูลที่ท่านได้บันทึกเข้าระบบมา ณ ที่นี้'}
              </p>
            </div>

            {/* Receipt Ticket Container — Crisp Vercel / Obsidian Monochrome */}
            {isRsvpOrAck ? (
              <div
                id="rsvp-receipt-ticket"
                className="mt-8 p-6 sm:p-7 rounded-[12px] border border-[var(--vc-border-strong)] bg-[var(--vc-surface-subtle)] text-[var(--vc-text)] space-y-5 text-left relative overflow-hidden"
              >
                {/* Ticket Header */}
                <div className="flex items-center justify-between border-b border-[var(--vc-border)] pb-4 gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-[8px] bg-[var(--vc-surface)] border border-[var(--vc-border)] flex items-center justify-center text-[var(--vc-text)] shrink-0">
                      <FileCheck className="w-5 h-5" />
                    </div>
                    <div>
                      <span className="text-[11px] font-medium text-[var(--vc-text-muted)] block">
                        E-RSVP Official Ticket
                      </span>
                      <span className="text-sm font-semibold text-[var(--vc-text)]">
                        สำนักงาน ปภ. จังหวัดระยอง
                      </span>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="px-2.5 py-1 rounded-[6px] bg-[var(--vc-surface)] text-[var(--vc-text)] border border-[var(--vc-border-strong)] text-xs font-mono tabular-nums font-medium">
                      {refCode}
                    </span>
                  </div>
                </div>

                {/* Details list */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div className="space-y-1 sm:col-span-2">
                    <span className="text-[var(--vc-text-muted)] text-[11px] block">ชื่องาน / กิจกรรม / การตอบรับ</span>
                    <p className="font-semibold text-sm text-[var(--vc-text)] leading-relaxed">
                      {survey.settings.rsvpEventTitle || survey.title}
                    </p>
                  </div>

                  {survey.settings.rsvpEventDate && (
                    <div className="space-y-1">
                      <span className="text-[var(--vc-text-muted)] text-[11px] flex items-center gap-1.5">
                        <Calendar className="w-3.5 h-3.5" />
                        <span>วันและเวลาจัดงาน</span>
                      </span>
                      <p className="font-medium text-[var(--vc-text)]">{survey.settings.rsvpEventDate}</p>
                    </div>
                  )}

                  {survey.settings.rsvpEventLocation && (
                    <div className="space-y-1">
                      <span className="text-[var(--vc-text-muted)] text-[11px] flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5" />
                        <span>สถานที่จัดงาน</span>
                      </span>
                      <p className="font-medium text-[var(--vc-text)]">{survey.settings.rsvpEventLocation}</p>
                    </div>
                  )}

                  <div className="space-y-1">
                    <span className="text-[var(--vc-text-muted)] text-[11px] flex items-center gap-1.5">
                      <UserCheck className="w-3.5 h-3.5" />
                      <span>ผู้ส่งข้อมูลการตอบรับ</span>
                    </span>
                    <p className="font-semibold text-sm text-[var(--vc-text)]">
                      {contactInfo.name || 'เจ้าหน้าที่ / ผู้ปฏิบัติงาน'}
                    </p>
                    {contactInfo.position && (
                      <p className="text-[11px] text-[var(--vc-text-muted)]">
                        ตำแหน่ง: {contactInfo.position}
                      </p>
                    )}

                    {/* Representative Details if applicable */}
                    {representativeInfo.name && answers[survey.questions.find(q => q.type === 'rsvp_status')?.id || '']?.includes('ผู้แทน') && (
                      <div className="mt-2 p-2.5 rounded-[8px] border border-[var(--vc-border)] bg-[var(--vc-surface)] space-y-0.5">
                        <span className="text-[var(--vc-text-muted)] text-[10px] block">ผู้แทนที่ได้รับมอบหมาย</span>
                        <p className="font-semibold text-xs text-[var(--vc-text)]">
                          {representativeInfo.name}
                        </p>
                        {representativeInfo.position && (
                          <p className="text-[11px] text-[var(--vc-text-muted)]">ตำแหน่ง: {representativeInfo.position}</p>
                        )}
                        {representativeInfo.phone && (
                          <p className="text-[11px] text-[var(--vc-text-muted)] font-mono tabular-nums">โทร: {representativeInfo.phone}</p>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="space-y-1">
                    <span className="text-[var(--vc-text-muted)] text-[11px] flex items-center gap-1.5">
                      <Building className="w-3.5 h-3.5" />
                      <span>หน่วยงาน / สังกัด</span>
                    </span>
                    <p className="font-medium text-[var(--vc-text)]">
                      {contactInfo.dept || 'หน่วยงานภาคีเครือข่าย ปภ.'}
                    </p>
                  </div>
                </div>

                {/* Barcode & Printable Options */}
                <div className="pt-4 border-t border-dashed border-[var(--vc-border-strong)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5">
                    <div className="p-2 rounded-[8px] bg-white text-black border border-[var(--vc-border)] shrink-0">
                      <QrCode className="w-12 h-12" />
                    </div>
                    <div className="space-y-0.5">
                      <span className="text-[11px] font-mono tabular-nums text-[var(--vc-text)] font-medium block">
                        REF: {survey.id.slice(0, 8).toUpperCase()}
                      </span>
                      <span className="text-[11px] text-[var(--vc-text-muted)] font-mono tabular-nums block">
                        ลงทะเบียนสำเร็จ {new Date().toLocaleTimeString('th-TH')} น.
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="px-4 py-2.5 rounded-[8px] bg-[var(--vc-primary-bg)] hover:bg-[var(--vc-primary-hover)] text-[var(--vc-primary-text)] font-medium text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer shrink-0"
                  >
                    <Printer className="w-4 h-4" />
                    <span>พิมพ์หรือบันทึกบัตร PDF</span>
                  </button>
                </div>
              </div>
            ) : (
              /* Digital Submission Receipt for Standard Surveys */
              <div
                className="mt-8 p-6 rounded-[12px] border border-[var(--vc-border)] bg-[var(--vc-surface-subtle)] text-left space-y-4"
              >
                <div className="flex items-center justify-between border-b border-[var(--vc-border)] pb-3">
                  <div className="flex items-center gap-2">
                    <FileText className="w-4 h-4 text-[var(--vc-text-secondary)]" />
                    <span className="text-xs font-semibold text-[var(--vc-text)]">
                      {isPracticeMode ? 'สรุปผลการฝึกทำข้อสอบ (Practice Mode)' : 'ใบเสร็จส่งข้อมูลอิเล็กทรอนิกส์'}
                    </span>
                  </div>
                  <span className="text-[10px] font-mono tabular-nums bg-[var(--vc-surface)] border border-[var(--vc-border)] text-[var(--vc-text-muted)] px-2 py-0.5 rounded-[6px] font-medium">
                    {survey.id.slice(0, 8).toUpperCase()}
                  </span>
                </div>

                <div className="space-y-2 text-xs">
                  <div className="flex justify-between">
                    <span className="text-[var(--text-muted)] font-medium">ชื่อแบบสำรวจ:</span>
                    <span className="font-semibold text-[var(--text-primary)] text-right max-w-[250px] truncate">{survey.title}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--text-muted)] font-medium">รหัสส่งข้อมูล:</span>
                    <span className="font-mono font-semibold text-[var(--text-primary)]">{survey.id}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--text-muted)] font-medium">เวลาที่ส่งสำเร็จ:</span>
                    <span className="font-mono tabular-nums font-semibold text-[var(--text-primary)]">{new Date().toLocaleTimeString('th-TH')} น.</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--text-muted)] font-medium">สถานะการบันทึก:</span>
                    <span className="text-emerald-500 font-semibold flex items-center gap-1">
                      <Check className="w-3.5 h-3.5" /> บันทึกแล้ว (MySQL & Local Cache)
                    </span>
                  </div>
                </div>

                {/* Simulated Barcode at the bottom of Receipt */}
                <div className="pt-2 border-t border-[var(--border-light)] flex justify-between items-center gap-4">
                  <div className="flex items-center gap-0.5 h-6 w-32 bg-[var(--bg-card)] px-1 py-0.5 rounded opacity-60">
                    <span className="w-[1px] h-full bg-[var(--text-muted)]"></span>
                    <span className="w-[2.5px] h-full bg-[var(--text-muted)]"></span>
                    <span className="w-[1px] h-full bg-[var(--text-muted)]"></span>
                    <span className="w-[3px] h-full bg-[var(--text-muted)]"></span>
                    <span className="w-[1px] h-full bg-[var(--text-muted)]"></span>
                    <span className="w-[4px] h-full bg-[var(--text-muted)]"></span>
                    <span className="w-[1.5px] h-full bg-[var(--text-muted)]"></span>
                    <span className="w-[2px] h-full bg-[var(--text-muted)]"></span>
                    <span className="w-[1px] h-full bg-[var(--text-muted)]"></span>
                    <span className="w-[3px] h-full bg-[var(--text-muted)]"></span>
                  </div>
                  <button 
                    onClick={() => window.print()}
                    className="text-[11px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center gap-1 transition cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" /> พิมพ์ใบเสร็จ
                  </button>
                </div>
              </div>
            )}

            {/* SurveyKing Exam Result Card */}
            {survey.settings?.isExamMode && examResult && (
              <div className="mt-8 p-6 rounded-[10px] bg-[var(--bg-secondary)] border border-[var(--border-light)] text-left space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className={`w-12 h-12 rounded-lg flex items-center justify-center ${
                      examResult.isPassed ? 'bg-emerald-500 text-white' : 'bg-rose-500 text-white'
                    }`}>
                      {examResult.isPassed ? <Trophy className="w-6 h-6" /> : <XCircle className="w-6 h-6" />}
                    </div>
                    <div>
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)] block">
                        สรุปผลการทดสอบ (ASSESSMENT RESULT)
                      </span>
                      <h4 className="text-base font-semibold text-[var(--text-primary)]">
                        {examResult.isPassed ? 'ยินดีด้วย! ท่านสอบผ่านเกณฑ์' : 'ยังไม่ผ่านเกณฑ์การประเมิน'}
                      </h4>
                    </div>
                  </div>
                  <div className="text-right">
                    <span className={`text-2xl font-bold font-mono tabular-nums ${examResult.isPassed ? 'text-emerald-600' : 'text-rose-600'}`}>
                      {examResult.percentEarned}%
                    </span>
                    <span className="text-[10px] text-[var(--text-muted)] font-mono tabular-nums block">
                      เกณฑ์ผ่าน: {survey.settings.passingScore || 70}%
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 pt-2 border-t border-[var(--border-light)] text-xs">
                  <div className="p-3 rounded-lg bg-[var(--bg-card)] border border-[var(--border-light)]">
                    <span className="text-[10px] text-[var(--text-muted)] block">คะแนนที่ได้:</span>
                    <span className="text-sm font-semibold font-mono tabular-nums text-[var(--text-primary)]">
                      {examResult.earnedScore} / {examResult.maxScore} คะแนน
                    </span>
                  </div>
                  <div className="p-3 rounded-lg bg-[var(--bg-card)] border border-[var(--border-light)]">
                    <span className="text-[10px] text-[var(--text-muted)] block">สถานะผลการสอบ:</span>
                    <span className={`text-sm font-semibold ${examResult.isPassed ? 'text-emerald-600' : 'text-rose-600'}`}>
                      {examResult.isPassed ? 'ผ่านเกณฑ์มาตรฐาน' : 'ไม่ผ่านเกณฑ์'}
                    </span>
                  </div>
                </div>

                {/* E-Certificate Button */}
                {examResult.isPassed && survey.settings.certificateOnPass && (
                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={() => setShowCertificateModal(true)}
                      className="w-full py-3 px-4 rounded-lg bg-[var(--primary-color)] hover:opacity-90 text-[var(--primary-foreground)] font-semibold text-xs flex items-center justify-center gap-2 transition-opacity cursor-pointer"
                    >
                      <Award className="w-4 h-4" />
                      <span>เปิดดู / พิมพ์เกียรติบัตรอิเล็กทรอนิกส์ (E-Certificate)</span>
                    </button>
                  </div>
                )}

                {/* Review Correct Answers Toggle */}
                {survey.settings.showCorrectAnswers && (
                  <div className="pt-2 border-t border-[var(--border-light)]">
                    <button
                      type="button"
                      onClick={() => setShowAnswersReview(!showAnswersReview)}
                      className="text-xs font-semibold text-[var(--text-primary)] hover:underline flex items-center gap-1.5 cursor-pointer"
                    >
                      <HelpCircle className="w-3.5 h-3.5" />
                      <span>{showAnswersReview ? 'ซ่อนเฉลยคำตอบ' : 'ดูเฉลยคำตอบพร้อมคำอธิบาย (Question Review)'}</span>
                    </button>

                    {showAnswersReview && (
                      <div className="mt-3 space-y-3 pt-2">
                        {visibleQuestions.filter(q => q.type !== 'section_header').map((q, qIdx) => {
                          const userAns = answers[q.id];
                          const correctOpt = q.options?.find(o => o.id === q.correctOptionId);
                          const isCorrect = correctOpt && (userAns === correctOpt.text || userAns === correctOpt.id);
                          return (
                            <div key={q.id} className="p-3.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-light)] text-xs space-y-1.5">
                              <div className="flex items-start justify-between gap-2">
                                <span className="font-semibold text-[var(--text-primary)]">
                                  ข้อ {qIdx + 1}. {q.title}
                                </span>
                                <span className={`px-2 py-0.5 rounded-md text-[10px] font-semibold font-mono tabular-nums whitespace-nowrap shrink-0 ${
                                  isCorrect ? 'bg-emerald-500/10 text-emerald-600' : 'bg-rose-500/10 text-rose-600'
                                }`}>
                                  {isCorrect ? '✓ ถูกต้อง' : '✗ ไม่ถูกต้อง'} (+{isCorrect ? (q.points || 0) : 0} คะแนน)
                                </span>
                              </div>
                              <div className="text-[11px] text-[var(--text-secondary)]">
                                คำตอบของคุณ: <span className="font-semibold">{String(userAns || 'ไม่ได้ตอบ')}</span>
                              </div>
                              {correctOpt && (
                                <div className="text-[11px] text-emerald-600 font-semibold">
                                  คำตอบที่ถูกต้อง: {correctOpt.text}
                                </div>
                              )}
                              {q.explanation && (
                                <div className="p-2 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-secondary)] text-[10px] leading-relaxed">
                                  คำอธิบาย: {q.explanation}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* E-Certificate Modal */}
            {showCertificateModal && (
              <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
                <div className="bg-white text-slate-900 w-full max-w-2xl rounded-[10px] p-8 sm:p-10 shadow-2xl border-8 border-double border-amber-500 relative text-center space-y-5 animate-in zoom-in-95 duration-200">
                  {/* Close Button */}
                  <button
                    type="button"
                    onClick={() => setShowCertificateModal(false)}
                    className="absolute top-4 right-4 p-2 rounded-full hover:bg-slate-100 text-slate-400 hover:text-slate-700 transition cursor-pointer"
                  >
                    <XCircle className="w-6 h-6" />
                  </button>

                  {/* Certificate Gold Emblem */}
                  <div className="w-16 h-16 mx-auto rounded-full bg-linear-to-tr from-amber-500 to-yellow-300 flex items-center justify-center shadow-lg text-white">
                    <Award className="w-9 h-9" />
                  </div>

                  <div className="space-y-1">
                    <span className="text-xs font-black uppercase tracking-widest text-amber-700">
                      สำนักงานป้องกันและบรรเทาสาธารณภัย จังหวัดระยอง
                    </span>
                    <h2 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
                      หนังสือรับรองผลการทดสอบ
                    </h2>
                    <p className="text-xs text-slate-500">CERTIFICATE OF ACHIEVEMENT</p>
                  </div>

                  <div className="py-2 space-y-2">
                    <p className="text-xs text-slate-600">ขอมอบหนังสือรับรองฉบับนี้เพื่อแสดงว่า</p>
                    <h3 className="text-xl sm:text-2xl font-bold text-blue-900 border-b-2 border-slate-200 pb-2 inline-block px-8">
                      {contactInfo.name || 'ผู้ผ่านการทดสอบมาตรฐาน'}
                    </h3>
                    <p className="text-xs text-slate-600 pt-1">
                      ได้ผ่านเกณฑ์การทดสอบและการประเมินความรู้ในหลักสูตร / กิจกรรม
                    </p>
                    <p className="text-sm sm:text-base font-bold text-slate-800">
                      "{survey.title}"
                    </p>
                    <p className="text-xs font-semibold text-emerald-700">
                      ได้คะแนน {examResult?.percentEarned}% ({examResult?.earnedScore}/{examResult?.maxScore} คะแนน)
                    </p>
                  </div>

                  <div className="pt-4 border-t border-slate-200 flex items-center justify-between text-left text-xs">
                    <div>
                      <span className="text-[10px] text-slate-400 block">ออกให้ ณ วันที่:</span>
                      <span className="font-bold text-slate-700">{new Date().toLocaleDateString('th-TH', { year: 'numeric', month: 'long', day: 'numeric' })}</span>
                      <span className="text-[10px] font-mono text-slate-400 block mt-1">CERT-ID: {survey.id.slice(0, 8).toUpperCase()}-{Date.now().toString().slice(-4)}</span>
                    </div>
                    <div className="text-right">
                      <span className="font-bold text-slate-800 block">นายพิทยา สมรส</span>
                      <span className="text-[10px] text-slate-500 block">หัวหน้าสำนักงาน ปภ. จังหวัดระยอง</span>
                    </div>
                  </div>

                  {/* Print Certificate Button */}
                  <div className="pt-2 flex justify-center gap-3">
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="px-6 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs flex items-center gap-2 shadow-md cursor-pointer"
                    >
                      <Printer className="w-4 h-4" />
                      <span>พิมพ์เกียรติบัตร / บันทึก PDF</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowCertificateModal(false)}
                      className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs cursor-pointer"
                    >
                      ปิดหน้าต่าง
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Premium Action Buttons Grid */}
            <div className="mt-8 pt-6 border-t border-[var(--border-light)] grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {/* Copy Share Link Button */}
              <button
                type="button"
                onClick={handleCopyLink}
                className="px-5 py-3 rounded-lg border border-[var(--border-light)] bg-[var(--bg-secondary)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] font-semibold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer select-none"
              >
                {copied ? <Check className="w-4 h-4 text-emerald-500" /> : <Share2 className="w-4 h-4" />}
                <span>{copied ? 'คัดลอกลิงก์สำเร็จ!' : 'แชร์แบบสำรวจนี้'}</span>
              </button>

              {/* Submit Another Response Button */}
              <button
                type="button"
                onClick={handleReset}
                className="px-5 py-3 rounded-lg border border-[var(--border-light)] bg-[var(--bg-secondary)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] font-semibold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer select-none"
              >
                <RotateCcw className="w-4 h-4" />
                <span>ทำแบบประเมินอีกครั้ง</span>
              </button>

              {onBack && (
                <button
                  onClick={onBack}
                  className="sm:col-span-2 px-6 py-3.5 rounded-lg text-white text-xs font-semibold transition-opacity hover:opacity-90 cursor-pointer flex items-center justify-center gap-2 mt-2"
                  style={{ backgroundColor: primaryColor || '#1e3a8a' }}
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>ย้อนกลับเข้าสู่หน้าแผงควบคุมหลัก</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (survey.settings?.isOpen === false || survey.settings?.status === 'paused') {
    return (
      <div className="max-w-2xl mx-auto p-8 rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)] text-center space-y-6 my-12">
        <div className="w-16 h-16 bg-amber-500/10 text-amber-500 rounded-full flex items-center justify-center mx-auto">
          <PauseCircle className="w-8 h-8" />
        </div>
        <div className="space-y-2">
          <h2 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">แบบสำรวจนี้ปิดรับคำตอบแล้ว</h2>
          <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto leading-relaxed">
            ขออภัยในความไม่สะดวก ขณะนี้ผู้ดูแลระบบได้ปิดการรับคำตอบสำหรับแบบสำรวจ "{survey.title}" เรียบร้อยแล้ว หากมีข้อสงสัยโปรดติดต่อหน่วยงานผู้จัดทำ
          </p>
        </div>
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="px-6 py-2.5 rounded-lg bg-[var(--primary-color)] text-[var(--primary-foreground)] font-semibold text-xs hover:opacity-90 transition-opacity cursor-pointer"
          >
            ย้อนกลับ
          </button>
        )}
      </div>
    );
  }

  return (
    <div 
      className="max-w-3xl mx-auto py-6 px-3 sm:px-6 space-y-6 animate-fade-in text-left select-none"
      onCopy={(e) => { if (antiCheatingEnabled || survey.settings?.disableCopyPaste) e.preventDefault(); }}
      onPaste={(e) => { if (antiCheatingEnabled || survey.settings?.disableCopyPaste) e.preventDefault(); }}
      onCut={(e) => { if (antiCheatingEnabled || survey.settings?.disableCopyPaste) e.preventDefault(); }}
      onContextMenu={(e) => { if (antiCheatingEnabled || survey.settings?.disableCopyPaste) e.preventDefault(); }}
    >
      {/* Top Floating Progress Bar */}
      {survey.settings.showProgressBar && (
        <div className="sticky top-2 z-30 bg-[var(--bg-card)]/95 backdrop-blur-md border border-[var(--border-light)] rounded-lg p-3 flex items-center gap-3">
          {onBack && (
            <button
              onClick={onBack}
              className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded-lg cursor-pointer"
              title="ย้อนกลับ"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          <div className="flex-1">
            <div className="flex justify-between text-[11px] font-semibold text-[var(--text-muted)] mb-1">
              <span>ความคืบหน้าการตอบ</span>
              <span className="font-mono tabular-nums" style={{ color: primaryColor }}>{progressPercent}% ({answeredCount}/{totalQuestions} ข้อ)</span>
            </div>
            <div className="w-full bg-[var(--bg-secondary)] h-2 rounded-full overflow-hidden border border-[var(--border-light)]">
              <div 
                className="h-full rounded-full transition-all duration-300"
                style={{ width: `${progressPercent}%`, backgroundColor: primaryColor }}
              />
            </div>
          </div>
        </div>
      )}

      {/* SurveyKing Exam Mode Sticky Countdown Timer Bar */}
      {survey.settings?.isExamMode && timeLimitMinutes > 0 && (
        <div className={`sticky top-16 z-20 rounded-lg p-3.5 flex items-center justify-between border transition-colors ${
          timeLeftSeconds <= 60 
            ? 'bg-rose-500/15 border-rose-500 text-rose-700 dark:text-rose-300' 
            : 'bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-200'
        }`}>
          <div className="flex items-center gap-2.5">
            <Timer className={`w-5 h-5 ${timeLeftSeconds <= 60 ? 'text-rose-500' : 'text-amber-600'}`} />
            <div>
              <span className="text-xs font-semibold block">โหมดทำข้อสอบ (Exam Mode)</span>
              <span className="text-[10px] opacity-80">
                {survey.settings?.passingScore ? `เกณฑ์ผ่าน: ${survey.settings.passingScore}% · ` : ''}
                ระบบจะส่งข้อสอบอัตโนมัติเมื่อหมดเวลา
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold">เวลาที่เหลือ:</span>
            <span className="px-3 py-1 rounded-lg bg-[var(--bg-card)] border border-current font-mono tabular-nums font-bold text-sm">
              {Math.floor(timeLeftSeconds / 60).toString().padStart(2, '0')}:
              {(timeLeftSeconds % 60).toString().padStart(2, '0')}
            </span>
          </div>
        </div>
      )}

      {/* SurveyKing Anti-Cheating & Proctoring Bar */}
      {antiCheatingEnabled && (
        <div className={`sticky ${survey.settings?.isExamMode && timeLimitMinutes > 0 ? 'top-32' : 'top-16'} z-20 rounded-lg p-3 flex items-center justify-between border ${
          screenSwitchCount > 0 
            ? 'bg-rose-500/10 border-rose-500/40 text-rose-700 dark:text-rose-300' 
            : 'bg-[var(--bg-card)] border-[var(--border-medium)] text-[var(--text-primary)]'
        }`}>
          <div className="flex items-center gap-2">
            <ShieldAlert className={`w-4 h-4 ${screenSwitchCount > 0 ? 'text-rose-600' : 'text-[var(--text-secondary)]'}`} />
            <div>
              <span className="text-xs font-semibold block">ระบบควบคุมความโปร่งใส (Anti-Cheating Proctoring)</span>
              <span className="text-[10px] opacity-85">
                ห้ามสลับหน้าจอ/แท็บ ห้ามคลิกขวา ห้ามคัดลอกข้อความ
              </span>
            </div>
          </div>
          <div className="flex items-center gap-1.5 text-xs font-semibold">
            <span>สลับหน้าจอ:</span>
            <span className={`px-2 py-0.5 rounded-md border font-mono tabular-nums ${
              screenSwitchCount >= maxAllowedSwitches 
                ? 'bg-rose-600 text-white border-rose-600' 
                : screenSwitchCount > 0 
                ? 'bg-amber-500 text-white border-amber-500' 
                : 'bg-[var(--bg-secondary)] border-[var(--border-light)]'
            }`}>
              {screenSwitchCount}/{maxAllowedSwitches} ครั้ง
            </span>
          </div>
        </div>
      )}

      {/* Anti-Cheating Warning Modal */}
      {showCheatingWarningModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in">
          <div className="bg-[var(--bg-card)] text-[var(--text-primary)] w-full max-w-md rounded-[10px] p-6 sm:p-8 border border-rose-500/50 text-center space-y-4">
            <div className="w-16 h-16 rounded-full bg-rose-500/15 border border-rose-500/30 text-rose-600 flex items-center justify-center mx-auto">
              <ShieldAlert className="w-8 h-8" />
            </div>

            <div className="space-y-1.5">
              <h3 className="text-lg font-semibold text-rose-600">
                {screenSwitchCount >= maxAllowedSwitches 
                  ? 'ถูกตัดสิทธิ์การทำข้อสอบ (Disqualified)' 
                  : 'คำเตือน: ตรวจพบการสลับหน้าจอหรือเปิดแท็บอื่น!'}
              </h3>
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                {screenSwitchCount >= maxAllowedSwitches
                  ? `คุณได้สลับหน้าจอครบ ${screenSwitchCount} ครั้ง ซึ่งเกินเกณฑ์ที่กำหนด ระบบจะทำการส่งข้อสอบและบันทึกสถานะทุจริตทันที`
                  : `ระบบตรวจพบว่าคุณออกจากหน้าต่างข้อสอบ (ครั้งที่ ${screenSwitchCount} จาก ${maxAllowedSwitches} ครั้งที่อนุญาต) หากสลับหน้าจออีกจนครบ ระบบจะยุติการสอบและส่งคำตอบทันที`}
              </p>
            </div>

            <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-xs font-mono tabular-nums font-semibold text-rose-700 dark:text-rose-300">
              สถานะ: บันทึกการสลับหน้าจอ {screenSwitchCount}/{maxAllowedSwitches} ครั้ง
            </div>

            {screenSwitchCount < maxAllowedSwitches && (
              <button
                type="button"
                onClick={() => setShowCheatingWarningModal(false)}
                className="w-full py-2.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs transition cursor-pointer"
              >
                รับทราบและกลับไปทำข้อสอบต่อ
              </button>
            )}
          </div>
        </div>
      )}

      {/* SurveyKing Paging Step Indicator */}
      {isPagingEnabled && pagedQuestions.length > 1 && (
        <div className="flex items-center justify-between px-4 py-2.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-light)] text-xs">
          <div className="flex items-center gap-2 font-semibold text-[var(--text-secondary)]">
            <Layers className="w-4 h-4 text-[var(--text-primary)]" />
            <span className="font-mono tabular-nums">หน้า {currentPageIndex + 1} จากทั้งหมด {pagedQuestions.length} หน้า</span>
          </div>
          <div className="flex items-center gap-1.5">
            {pagedQuestions.map((_, pIdx) => (
              <span
                key={pIdx}
                className={`h-2 rounded-full transition-all ${
                  pIdx === currentPageIndex
                    ? 'bg-[var(--primary-color)] w-6'
                    : pIdx < currentPageIndex
                    ? 'bg-emerald-500 w-2'
                    : 'bg-[var(--bg-elevated)] w-2'
                }`}
              />
            ))}
          </div>
        </div>
      )}

      {/* Header Banner */}
      <div 
        className="p-6 sm:p-8 rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)] space-y-4 relative overflow-hidden"
        style={{ borderTopWidth: '6px', borderTopColor: primaryColor }}
      >
        <div className="flex items-center gap-4">
          {getResolvedSurveyLogoUrl(survey.settings.headerLogoType, survey.settings.customLogoUrl, survey.settings.resolvedLogoUrl) && (
            <img 
              src={getResolvedSurveyLogoUrl(survey.settings.headerLogoType, survey.settings.customLogoUrl, survey.settings.resolvedLogoUrl)!} 
              alt="Logo" 
              className="w-14 h-14 object-contain shrink-0" 
            />
          )}
          <div className="min-w-0">
            <span className="text-xs font-semibold text-[var(--text-muted)] uppercase tracking-wider block">
              {survey.department || getSystemBrandingInfo().orgName}
            </span>
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-[var(--text-primary)] leading-snug">
              {survey.title}
            </h1>
          </div>
        </div>

        {survey.description && (
          <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed pt-2 border-t border-[var(--border-light)]">
            {survey.description}
          </p>
        )}

        {survey.settings.linkedDocNumber && (
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-[var(--bg-secondary)] text-[var(--text-primary)] text-xs font-medium border border-[var(--border-light)]">
            <FileText className="w-3.5 h-3.5" />
            <span>อ้างถึงหนังสือราชการ: {survey.settings.linkedDocNumber}</span>
          </div>
        )}
      </div>

      {/* Questions Form */}
      <form onSubmit={handleSubmit} className="space-y-5">
        {currentQuestionsToRender.map((q, idx) => {
          const qState = questionStates[q.id];
          const isVisible = qState ? qState.isVisible : true;
          const isRequired = qState ? qState.isRequired : q.required;

          // If question is hidden by conditional logic, do not render it
          if (!isVisible) {
            return null;
          }

          const hasError = !!validationErrors[q.id];
          const currentAnswer = answers[q.id];

          if (q.type === 'section_header') {
            return (
              <div key={q.id} className="pt-6 pb-2 border-b border-[var(--border-medium)]">
                <h3 className="text-base font-semibold tracking-tight text-[var(--text-primary)] flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[var(--text-secondary)]" />
                  <span>{q.title}</span>
                </h3>
                {q.description && (
                  <p className="text-xs text-[var(--text-muted)] mt-1">{q.description}</p>
                )}
              </div>
            );
          }

          return (
            <div
              key={q.id}
              id={`q_box_${q.id}`}
              className={`p-5 sm:p-6 rounded-[10px] bg-[var(--bg-card)] border transition-colors duration-150 ${
                hasError
                  ? 'border-rose-500 ring-1 ring-rose-500/30'
                  : 'border-[var(--border-light)] hover:border-[var(--border-medium)]'
              }`}
            >
              {/* Conditional Logic Trigger Banner */}
              {qState?.isTriggered && qState.triggeredReason && (
                <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-secondary)] text-xs font-medium mb-3.5">
                  <GitBranch className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">แสดงตามเงื่อนไข: {qState.triggeredReason}</span>
                </div>
              )}

              {/* Question Header */}
              <div className="space-y-1 mb-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2">
                    <h3 className="text-sm sm:text-base font-semibold text-[var(--text-primary)] leading-snug">
                      {q.title}
                    </h3>
                    {isRequired && (
                      <span className="text-rose-500 font-bold text-sm" title="จำเป็นต้องตอบ">*</span>
                    )}
                  </div>
                  {survey.settings?.isExamMode && q.points && q.points > 0 && (
                    <span className="px-2.5 py-0.5 rounded-md bg-[var(--bg-secondary)] text-[var(--text-primary)] text-[11px] font-mono tabular-nums font-semibold shrink-0 border border-[var(--border-light)]">
                      {q.points} คะแนน
                    </span>
                  )}
                </div>
                {q.description && (
                  <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                    {q.description}
                  </p>
                )}
              </div>

              {/* RSVP Status Selection */}
              {q.type === 'rsvp_status' && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {(q.options && q.options.length > 0 ? q.options : [
                    { id: 'rsvp_yes', text: 'ตอบรับเข้าร่วมงานด้วยตนเอง' },
                    { id: 'rsvp_rep', text: 'มอบหมายผู้แทนเข้าร่วม' },
                    { id: 'rsvp_no', text: 'ไม่สะดวกเข้าร่วมงาน' }
                  ]).map((opt, idx) => {
                    const isSelected = currentAnswer === opt.text;
                    const isYes = opt.text.includes('ด้วยตนเอง') || opt.text.includes('เข้าร่วม') && !opt.text.includes('ไม่สะดวก');
                    const isRep = opt.text.includes('ผู้แทน');
                    const isNo = opt.text.includes('ไม่สะดวก') || opt.text.includes('ปฏิเสธ');

                    return (
                      <React.Fragment key={opt.id}>
                        <button
                          type="button"
                          onClick={() => handleSetAnswer(q.id, opt.text)}
                          className={`p-4 rounded-lg border text-left flex flex-col justify-between transition-colors cursor-pointer relative ${
                            isSelected
                              ? isYes 
                                ? 'bg-emerald-500/10 border-emerald-500 text-emerald-900 dark:text-emerald-200'
                                : isRep
                                ? 'bg-blue-500/10 border-blue-500 text-blue-900 dark:text-blue-200'
                                : 'bg-rose-500/10 border-rose-500 text-rose-900 dark:text-rose-200'
                              : 'bg-[var(--bg-secondary)] hover:bg-[var(--bg-elevated)] border-[var(--border-light)] text-[var(--text-primary)]'
                          }`}
                        >
                          <div className="flex items-center justify-between w-full mb-2">
                            <span className="w-8 h-8 rounded-lg flex items-center justify-center font-bold text-base"
                              style={{
                                backgroundColor: isYes ? '#10b98120' : isRep ? '#3b82f620' : '#f43f5e20',
                                color: isYes ? '#10b981' : isRep ? '#3b82f6' : '#f43f5e'
                              }}
                            >
                              {isYes ? '✓' : isRep ? '👥' : '✕'}
                            </span>
                            {isSelected && (
                              <span className="w-5 h-5 rounded-md bg-[var(--primary-color)] text-[var(--primary-foreground)] flex items-center justify-center text-[10px] font-bold">
                                ✓
                              </span>
                            )}
                          </div>

                          <div>
                            <h4 className="text-xs font-semibold leading-snug">
                              {opt.text}
                            </h4>
                            <span className="text-[10px] text-[var(--text-muted)] mt-1 block">
                              {isYes ? 'ยืนยันพร้อมร่วมกิจกรรม' : isRep ? 'ส่งผู้แทนลงทะเบียนแทน' : 'แจ้งเหตุผลความจำเป็น'}
                            </span>
                          </div>
                        </button>

                        {/* If Representative is selected, show rep fields right under the button in a mobile-friendly way or after the grid */}
                        {isRep && isSelected && (
                          <div className="col-span-1 sm:col-span-3 mt-3 p-5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] space-y-4 animate-in fade-in slide-in-from-top-2 duration-300">
                            <div className="flex items-center gap-2 pb-2 border-b border-[var(--border-light)]">
                              <GitBranch className="w-4 h-4 text-[var(--text-secondary)]" />
                              <h5 className="text-xs font-semibold text-[var(--text-primary)]">ข้อมูลผู้แทน (Representative Details)</h5>
                            </div>
                            
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                              <div className="space-y-1">
                                <label className="text-[10px] font-semibold text-[var(--text-muted)] uppercase">ชื่อ-นามสกุล ผู้แทน</label>
                                <div className="relative">
                                  <User className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--text-muted)]" />
                                  <input
                                    type="text"
                                    value={representativeInfo.name}
                                    onChange={(e) => setRepresentativeInfo(prev => ({ ...prev, name: e.target.value }))}
                                    placeholder="ระบุชื่อ-นามสกุล ผู้แทน"
                                    className={`w-full bg-[var(--bg-card)] border rounded-lg pl-9 pr-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--border-strong)] outline-none transition-colors ${
                                      validationErrors[`${q.id}_rep_name`] ? 'border-rose-500 bg-rose-500/5' : 'border-[var(--border-light)]'
                                    }`}
                                  />
                                </div>
                                {validationErrors[`${q.id}_rep_name`] && (
                                  <p className="text-[10px] text-rose-500 font-semibold mt-1 flex items-center gap-1">
                                    <AlertCircle className="w-3 h-3" /> {validationErrors[`${q.id}_rep_name`]}
                                  </p>
                                )}
                              </div>
                              
                              <div className="space-y-1">
                                <label className="text-[10px] font-semibold text-[var(--text-muted)] uppercase">ตำแหน่งของผู้แทน</label>
                                <div className="relative">
                                  <Sliders className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--text-muted)]" />
                                  <input
                                    type="text"
                                    value={representativeInfo.position}
                                    onChange={(e) => setRepresentativeInfo(prev => ({ ...prev, position: e.target.value }))}
                                    placeholder="ระบุตำแหน่งของผู้แทน"
                                    className={`w-full bg-[var(--bg-card)] border rounded-lg pl-9 pr-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--border-strong)] outline-none transition-colors ${
                                      validationErrors[`${q.id}_rep_position`] ? 'border-rose-500 bg-rose-500/5' : 'border-[var(--border-light)]'
                                    }`}
                                  />
                                </div>
                                {validationErrors[`${q.id}_rep_position`] && (
                                  <p className="text-[10px] text-rose-500 font-semibold mt-1 flex items-center gap-1">
                                    <AlertCircle className="w-3 h-3" /> {validationErrors[`${q.id}_rep_position`]}
                                  </p>
                                )}
                              </div>

                              <div className="space-y-1">
                                <label className="text-[10px] font-semibold text-[var(--text-muted)] uppercase">เบอร์โทรศัพท์ติดต่อ</label>
                                <div className="relative">
                                  <Phone className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--text-muted)]" />
                                  <input
                                    type="tel"
                                    value={representativeInfo.phone}
                                    onChange={(e) => setRepresentativeInfo(prev => ({ ...prev, phone: e.target.value }))}
                                    placeholder="เช่น 081-234-5678"
                                    className={`w-full bg-[var(--bg-card)] border rounded-lg pl-9 pr-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--border-strong)] outline-none transition-colors ${
                                      validationErrors[`${q.id}_rep_phone`] ? 'border-rose-500 bg-rose-500/5' : 'border-[var(--border-light)]'
                                    }`}
                                  />
                                </div>
                                {validationErrors[`${q.id}_rep_phone`] && (
                                  <p className="text-[10px] text-rose-500 font-semibold mt-1 flex items-center gap-1">
                                    <AlertCircle className="w-3 h-3" /> {validationErrors[`${q.id}_rep_phone`]}
                                  </p>
                                )}
                              </div>

                              <div className="space-y-1">
                                <label className="text-[10px] font-semibold text-[var(--text-muted)] uppercase">อีเมล (ถ้ามี)</label>
                                <div className="relative">
                                  <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--text-muted)]" />
                                  <input
                                    type="email"
                                    value={representativeInfo.email}
                                    onChange={(e) => setRepresentativeInfo(prev => ({ ...prev, email: e.target.value }))}
                                    placeholder="example@email.com"
                                    className="w-full bg-[var(--bg-card)] border border-[var(--border-light)] rounded-lg pl-9 pr-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--border-strong)] outline-none"
                                  />
                                </div>
                              </div>
                            </div>
                          </div>
                        )}
                      </React.Fragment>
                    );
                  })}
                </div>
              )}
              {q.type === 'single_choice' && (
                <div className="space-y-2.5">
                  {q.options?.map(opt => {
                    const isSelected = currentAnswer === opt.text;
                    return (
                      <label
                        key={opt.id}
                        onClick={() => handleSetAnswer(q.id, opt.text)}
                        className={`flex items-center gap-3 p-3.5 rounded-lg border transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--text-primary)] font-semibold'
                            : 'bg-[var(--bg-secondary)] hover:bg-[var(--bg-elevated)] border-[var(--border-light)] text-[var(--text-primary)]'
                        }`}
                      >
                        <input
                          type="radio"
                          name={q.id}
                          checked={isSelected}
                          onChange={() => {}}
                          className="w-4 h-4 accent-[var(--primary-color)] focus:ring-0 cursor-pointer"
                        />
                        <span className="text-xs sm:text-sm flex-1">{opt.text}</span>
                      </label>
                    );
                  })}

                  {q.allowOther && (
                    <div className="pt-1">
                      <input
                        type="text"
                        placeholder="โปรดระบุรายละเอียดอื่นๆ..."
                        value={otherTexts[q.id] || ''}
                        onChange={(e) => {
                          setOtherTexts(prev => ({ ...prev, [q.id]: e.target.value }));
                          handleSetAnswer(q.id, `อื่นๆ: ${e.target.value}`);
                        }}
                        className="w-full text-xs bg-[var(--bg-secondary)] border border-[var(--border-light)] rounded-lg px-3.5 py-2 text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Multiple Choice (Checkbox) */}
              {q.type === 'multiple_choice' && (
                <div className="space-y-2.5">
                  {q.options?.map(opt => {
                    const isChecked = Array.isArray(currentAnswer) && currentAnswer.includes(opt.text);
                    return (
                      <label
                        key={opt.id}
                        onClick={() => handleToggleMultipleChoice(q.id, opt.text)}
                        className={`flex items-center gap-3 p-3.5 rounded-lg border transition-colors cursor-pointer ${
                          isChecked
                            ? 'bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--text-primary)] font-semibold'
                            : 'bg-[var(--bg-secondary)] hover:bg-[var(--bg-elevated)] border-[var(--border-light)] text-[var(--text-primary)]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => {}}
                          className="w-4 h-4 rounded accent-[var(--primary-color)] focus:ring-0 cursor-pointer"
                        />
                        <span className="text-xs sm:text-sm flex-1">{opt.text}</span>
                      </label>
                    );
                  })}
                </div>
              )}

              {/* Dropdown */}
              {q.type === 'dropdown' && (
                <div>
                  <select
                    value={currentAnswer || ''}
                    onChange={(e) => handleSetAnswer(q.id, e.target.value)}
                    className="w-full bg-[var(--bg-secondary)] border border-[var(--border-light)] rounded-lg p-3 text-xs sm:text-sm text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                  >
                    <option value="">-- กรุณาเลือกคำตอบ --</option>
                    {q.options?.map(opt => (
                      <option key={opt.id} value={opt.text}>
                        {opt.text}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Text Short */}
              {q.type === 'text_short' && (
                <div>
                  <input
                    type="text"
                    value={currentAnswer || ''}
                    onChange={(e) => handleSetAnswer(q.id, e.target.value)}
                    placeholder={q.placeholder || 'พิมพ์คำตอบของท่านที่นี่...'}
                    className="w-full bg-[var(--bg-secondary)] border border-[var(--border-light)] rounded-lg p-3 text-xs sm:text-sm text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                  />
                </div>
              )}

              {/* Text Long */}
              {q.type === 'text_long' && (
                <div>
                  <textarea
                    rows={4}
                    value={currentAnswer || ''}
                    onChange={(e) => handleSetAnswer(q.id, e.target.value)}
                    placeholder={q.placeholder || 'พิมพ์ข้อความหรือข้อคิดเห็นของท่านที่นี่...'}
                    className="w-full bg-[var(--bg-secondary)] border border-[var(--border-light)] rounded-lg p-3.5 text-xs sm:text-sm text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)] resize-none leading-relaxed"
                  />
                </div>
              )}

              {/* Rating Stars */}
              {q.type === 'rating_stars' && (
                <div className="flex items-center gap-3 py-2 flex-wrap">
                  {Array.from({ length: q.maxScore || 5 }).map((_, i) => {
                    const starVal = i + 1;
                    const isFilled = (currentAnswer || 0) >= starVal;
                    return (
                      <button
                        key={i}
                        type="button"
                        onClick={() => handleSetAnswer(q.id, starVal)}
                        className="p-1 hover:scale-125 transition-transform cursor-pointer"
                      >
                        <Star
                          className={`w-8 h-8 sm:w-10 sm:h-10 transition-colors ${
                            isFilled
                              ? 'text-amber-400 fill-amber-400'
                              : 'text-slate-300 dark:text-slate-700'
                          }`}
                        />
                      </button>
                    );
                  })}
                  {currentAnswer && (
                    <span className="text-xs sm:text-sm font-bold text-amber-500 ml-2">
                      ({currentAnswer} จาก {q.maxScore || 5} คะแนน)
                    </span>
                  )}
                </div>
              )}

              {/* Matrix Rating (Likert) */}
              {q.type === 'matrix_rating' && (
                <div className="space-y-4">
                  {/* Mobile View: Touch Cards (sm:hidden) */}
                  <div className="sm:hidden space-y-3">
                    {q.matrixRows?.map((row, rIdx) => {
                      const rowScore = (currentAnswer || {})[row.id];
                      return (
                        <div 
                          key={row.id}
                          className="p-3.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] space-y-2.5"
                        >
                          <div className="font-semibold text-xs text-[var(--text-primary)] leading-snug">
                            <span className="font-mono tabular-nums">{rIdx + 1}.</span> {row.text}
                          </div>
                          <div className="grid grid-cols-5 gap-1.5">
                            {q.matrixCols?.map(col => {
                              const isChecked = rowScore === col.score;
                              return (
                                <button
                                  key={col.id}
                                  type="button"
                                  onClick={() => handleSelectMatrixCell(q.id, row.id, col.score || 0)}
                                  className={`py-2 px-1 rounded-lg text-center flex flex-col items-center justify-center transition-colors cursor-pointer ${
                                    isChecked
                                      ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)] font-semibold'
                                      : 'bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] border border-[var(--border-light)]'
                                  }`}
                                >
                                  <span className="text-xs font-mono tabular-nums font-bold">{col.score}</span>
                                  <span className="text-[9px] line-clamp-1 opacity-80 mt-0.5">{col.text.split(' ')[0]}</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Desktop View: Full Likert Matrix Table (hidden sm:block) */}
                  <div className="hidden sm:block overflow-x-auto">
                    <table className="w-full text-xs text-left border-collapse min-w-[500px]">
                      <thead>
                        <tr className="border-b border-[var(--border-light)] bg-[var(--bg-secondary)]">
                          <th className="p-3 font-semibold text-[var(--text-secondary)] rounded-tl-lg">
                            ประเด็นการประเมิน
                          </th>
                          {q.matrixCols?.map((col, cIdx) => (
                            <th 
                              key={col.id} 
                              className={`p-3 font-semibold text-center text-[var(--text-secondary)] ${
                                cIdx === (q.matrixCols?.length || 0) - 1 ? 'rounded-tr-lg' : ''
                              }`}
                            >
                              {col.text}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {q.matrixRows?.map((row, rIdx) => {
                          const rowScore = (currentAnswer || {})[row.id];
                          return (
                            <tr 
                              key={row.id} 
                              className={`border-b border-[var(--border-light)] transition-colors ${
                                rIdx % 2 === 0 ? 'bg-transparent' : 'bg-[var(--bg-secondary)]/50'
                              }`}
                            >
                              <td className="p-3 font-medium text-[var(--text-primary)] text-xs sm:text-sm">
                                {row.text}
                              </td>
                              {q.matrixCols?.map(col => {
                                const isChecked = rowScore === col.score;
                                return (
                                  <td 
                                    key={col.id} 
                                    onClick={() => handleSelectMatrixCell(q.id, row.id, col.score || 0)}
                                    className="p-3 text-center cursor-pointer hover:bg-[var(--bg-elevated)] transition-colors"
                                  >
                                    <input
                                      type="radio"
                                      name={`${q.id}_${row.id}`}
                                      checked={isChecked}
                                      onChange={() => {}}
                                      className="w-4 h-4 accent-[var(--primary-color)] focus:ring-0 cursor-pointer"
                                    />
                                  </td>
                                );
                              })}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Slider Score */}
              {q.type === 'slider_score' && (
                <div className="space-y-4 py-2">
                  <div className="flex items-center justify-between text-xs font-semibold text-[var(--text-muted)]">
                    <span className="font-mono tabular-nums">{q.minScore || 0} (น้อยที่สุด)</span>
                    <span className="text-base font-mono tabular-nums font-bold text-[var(--text-primary)]">
                      คะแนน: {currentAnswer !== undefined ? currentAnswer : (q.minScore || 0)}
                    </span>
                    <span className="font-mono tabular-nums">{q.maxScore || 10} (มากที่สุด)</span>
                  </div>
                  <input
                    type="range"
                    min={q.minScore || 0}
                    max={q.maxScore || 10}
                    step={q.step || 1}
                    value={currentAnswer !== undefined ? currentAnswer : (q.minScore || 0)}
                    onChange={(e) => handleSetAnswer(q.id, Number(e.target.value))}
                    className="w-full h-2 bg-[var(--bg-elevated)] rounded-lg appearance-none cursor-pointer accent-[var(--primary-color)]"
                  />
                </div>
              )}

              {/* Net Promoter Score (NPS) */}
              {q.type === 'nps' && (
                <div className="space-y-3 py-2">
                  <div className="flex items-center justify-between text-xs font-medium text-[var(--text-secondary)] px-1">
                    <span className="text-rose-500 font-semibold">{q.npsMinLabel || '0 = ไม่แนะนำแน่นอน'}</span>
                    <span className="text-emerald-600 font-semibold">{q.npsMaxLabel || '10 = แนะนำอย่างยิ่ง'}</span>
                  </div>
                  <div className="grid grid-cols-11 gap-1 sm:gap-2">
                    {Array.from({ length: 11 }).map((_, npsScore) => {
                      const isSelected = currentAnswer === npsScore;
                      const isDetractor = npsScore <= 6;
                      const isPassive = npsScore === 7 || npsScore === 8;

                      let activeClass = 'bg-[var(--primary-color)] text-[var(--primary-foreground)] border-[var(--primary-color)]';
                      if (isDetractor) activeClass = 'bg-rose-600 text-white border-rose-600';
                      else if (isPassive) activeClass = 'bg-amber-500 text-white border-amber-500';
                      else activeClass = 'bg-emerald-600 text-white border-emerald-600';

                      return (
                        <button
                          key={npsScore}
                          type="button"
                          onClick={() => handleSetAnswer(q.id, npsScore)}
                          className={`py-3 sm:py-3.5 rounded-lg text-xs sm:text-sm font-mono tabular-nums font-bold transition-colors cursor-pointer border ${
                            isSelected
                              ? activeClass
                              : 'bg-[var(--bg-secondary)] border-[var(--border-light)] text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] hover:border-[var(--border-medium)]'
                          }`}
                        >
                          {npsScore}
                        </button>
                      );
                    })}
                  </div>
                  {currentAnswer !== undefined && (
                    <div className="text-center pt-1">
                      <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-mono tabular-nums font-semibold ${
                        currentAnswer <= 6 
                          ? 'bg-rose-500/10 text-rose-600' 
                          : currentAnswer <= 8 
                          ? 'bg-amber-500/10 text-amber-600' 
                          : 'bg-emerald-500/10 text-emerald-600'
                      }`}>
                        คะแนนที่เลือก: {currentAnswer} / 10 
                        ({currentAnswer <= 6 ? 'กลุ่ม Detractor' : currentAnswer <= 8 ? 'กลุ่ม Passive' : 'กลุ่ม Promoter'})
                      </span>
                    </div>
                  )}
                </div>
              )}

              {/* Ranking (Priority Order) */}
              {q.type === 'ranking' && (
                <div className="space-y-2 py-1">
                  <div className="text-xs text-[var(--text-muted)] mb-2 flex items-center gap-1">
                    <Sliders className="w-3.5 h-3.5" />
                    <span>ใช้ปุ่มลูกศรขึ้น-ลงเพื่อจัดลำดับความสำคัญ (อันดับ 1 คือสำคัญสูงสุด)</span>
                  </div>
                  {(() => {
                    const currentRankedList: string[] = Array.isArray(currentAnswer) && currentAnswer.length > 0
                      ? currentAnswer
                      : (q.rankingItems?.map(item => item.text) || []);

                    const moveRank = (fromIdx: number, toIdx: number) => {
                      const newList = [...currentRankedList];
                      const [item] = newList.splice(fromIdx, 1);
                      newList.splice(toIdx, 0, item);
                      handleSetAnswer(q.id, newList);
                    };

                    return (
                      <div className="space-y-2">
                        {currentRankedList.map((itemText, idx) => (
                          <div
                            key={idx}
                            className="flex items-center justify-between p-3 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] hover:border-[var(--border-medium)] transition-colors"
                          >
                            <div className="flex items-center gap-3">
                              <span className="w-7 h-7 rounded-md bg-[var(--primary-color)] text-[var(--primary-foreground)] text-xs font-mono tabular-nums font-bold flex items-center justify-center shrink-0">
                                {idx + 1}
                              </span>
                              <span className="text-xs sm:text-sm font-semibold text-[var(--text-primary)]">
                                {itemText}
                              </span>
                            </div>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => moveRank(idx, idx - 1)}
                                className="p-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-light)] hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-30 cursor-pointer"
                                title="เลื่อนขึ้นอันดับสูงกว่า"
                              >
                                ↑
                              </button>
                              <button
                                type="button"
                                disabled={idx === currentRankedList.length - 1}
                                onClick={() => moveRank(idx, idx + 1)}
                                className="p-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-light)] hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-30 cursor-pointer"
                                title="เลื่อนลงอันดับต่ำกว่า"
                              >
                                ↓
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* Cascading Dropdown (District -> Subdistrict) */}
              {q.type === 'cascading_dropdown' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 py-1">
                  {(() => {
                    const cascadeData: Record<string, string[]> = q.cascadingData || {
                      'อำเภอเมืองระยอง': ['ตำบลท่าประดู่', 'ตำบลเนินพระ', 'ตำบลมาบตาพุด', 'ตำบลเพ', 'ตำบลเชิงเนิน'],
                      'อำเภอแกลง': ['ตำบลทางเกวียน', 'ตำบลวังหว้า', 'ตำบลชากพง', 'ตำบลกร่ำ'],
                      'อำเภอบ้านฉาง': ['ตำบลบ้านฉาง', 'ตำบลสำนักท้อน', 'ตำบลพลา'],
                      'อำเภอปลวกแดง': ['ตำบลปลวกแดง', 'ตำบลตาสิทธิ์', 'ตำบลละหาร', 'ตำบลมาบยางพร'],
                      'อำเภอบ้านค่าย': ['ตำบลบ้านค่าย', 'ตำบลหนองละลอก', 'ตำบลตาขัน'],
                      'อำเภอนิคมพัฒนา': ['ตำบลนิคมพัฒนา', 'ตำบลพนานิคม', 'ตำบลมะขามคู่']
                    };
                    const currentVal = typeof currentAnswer === 'object' && currentAnswer !== null
                      ? currentAnswer
                      : { level1: '', level2: '' };
                    const availableSubdistricts = currentVal.level1 ? (cascadeData[currentVal.level1] || []) : [];

                    return (
                      <>
                        <div>
                          <label className="text-xs font-semibold text-[var(--text-secondary)] block mb-1">
                            ระดับที่ 1: อำเภอ (District)
                          </label>
                          <select
                            value={currentVal.level1 || ''}
                            onChange={(e) => {
                              const newLevel1 = e.target.value;
                              handleSetAnswer(q.id, { level1: newLevel1, level2: '' });
                            }}
                            className="w-full bg-[var(--bg-secondary)] border border-[var(--border-light)] rounded-lg p-3 text-xs sm:text-sm text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                          >
                            <option value="">-- กรุณาเลือกอำเภอ --</option>
                            {Object.keys(cascadeData).map(dist => (
                              <option key={dist} value={dist}>{dist}</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="text-xs font-semibold text-[var(--text-secondary)] block mb-1">
                            ระดับที่ 2: ตำบล (Subdistrict)
                          </label>
                          <select
                            disabled={!currentVal.level1}
                            value={currentVal.level2 || ''}
                            onChange={(e) => {
                              handleSetAnswer(q.id, { ...currentVal, level2: e.target.value });
                            }}
                            className="w-full bg-[var(--bg-secondary)] border border-[var(--border-light)] rounded-lg p-3 text-xs sm:text-sm text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)] disabled:opacity-50"
                          >
                            <option value="">-- {currentVal.level1 ? 'กรุณาเลือกตำบล' : 'โปรดเลือกอำเภอก่อน'} --</option>
                            {availableSubdistricts.map(sub => (
                              <option key={sub} value={sub}>{sub}</option>
                            ))}
                          </select>
                        </div>
                      </>
                    );
                  })()}
                </div>
              )}

              {/* Signature Pad */}
              {q.type === 'signature' && (
                <div className="space-y-2">
                  <div className="border border-[var(--border-medium)] rounded-lg overflow-hidden bg-white">
                    <canvas
                      ref={signatureCanvasRef}
                      width={600}
                      height={180}
                      onMouseDown={startDrawing}
                      onMouseMove={draw}
                      onMouseUp={stopDrawing}
                      onMouseLeave={stopDrawing}
                      onTouchStart={startDrawing}
                      onTouchMove={draw}
                      onTouchEnd={stopDrawing}
                      className="w-full h-44 cursor-crosshair touch-none"
                    />
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[var(--text-muted)] italic">วาดลายเซ็นของคุณในกรอบสีขาวด้านบน</span>
                    <button
                      type="button"
                      onClick={clearSignature}
                      className="flex items-center gap-1 text-rose-500 hover:underline font-semibold cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>ล้างลายเซ็น</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Contact info bundle */}
              {q.type === 'contact_info' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-medium text-[var(--text-secondary)] block mb-1">
                      ชื่อ-นามสกุล ผู้ให้ข้อมูล
                    </label>
                    <input
                      type="text"
                      value={contactInfo.name}
                      onChange={(e) => {
                        const val = e.target.value;
                        setContactInfo(prev => ({ ...prev, name: val }));
                        handleSetAnswer(q.id, { ...contactInfo, name: val });
                      }}
                      placeholder="เช่น นายสมชาย ใจดี"
                      className="w-full bg-[var(--bg-secondary)] border border-[var(--border-light)] rounded-lg p-2.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-[var(--text-secondary)] block mb-1">
                      ตำแหน่ง
                    </label>
                    <input
                      type="text"
                      value={contactInfo.position}
                      onChange={(e) => {
                        const val = e.target.value;
                        setContactInfo(prev => ({ ...prev, position: val }));
                        handleSetAnswer(q.id, { ...contactInfo, position: val });
                      }}
                      placeholder="เช่น นักวิชาการคอมพิวเตอร์ปฏิบัติการ"
                      className="w-full bg-[var(--bg-secondary)] border border-[var(--border-light)] rounded-lg p-2.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-[var(--text-secondary)] block mb-1">
                      หน่วยงาน / สังกัด / ชุมชน
                    </label>
                    <input
                      type="text"
                      value={contactInfo.dept}
                      onChange={(e) => {
                        const val = e.target.value;
                        setContactInfo(prev => ({ ...prev, dept: val }));
                        handleSetAnswer(q.id, { ...contactInfo, dept: val });
                      }}
                      placeholder="เช่น อบต.เชิงเนิน, ประชาชน ม.3"
                      className="w-full bg-[var(--bg-secondary)] border border-[var(--border-light)] rounded-lg p-2.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-[var(--text-secondary)] block mb-1">
                      เบอร์โทรศัพท์ติดต่อ
                    </label>
                    <input
                      type="tel"
                      value={contactInfo.phone}
                      onChange={(e) => {
                        const val = e.target.value;
                        setContactInfo(prev => ({ ...prev, phone: val }));
                        handleSetAnswer(q.id, { ...contactInfo, phone: val });
                      }}
                      placeholder="08X-XXX-XXXX"
                      className="w-full bg-[var(--bg-secondary)] border border-[var(--border-light)] rounded-lg p-2.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-[var(--text-secondary)] block mb-1">
                      อีเมล (ถ้ามี)
                    </label>
                    <input
                      type="email"
                      value={contactInfo.email}
                      onChange={(e) => {
                        const val = e.target.value;
                        setContactInfo(prev => ({ ...prev, email: val }));
                        handleSetAnswer(q.id, { ...contactInfo, email: val });
                      }}
                      placeholder="example@rayong.go.th"
                      className="w-full bg-[var(--bg-secondary)] border border-[var(--border-light)] rounded-lg p-2.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                    />
                  </div>
                </div>
              )}

              {/* Error warning badge */}
              {hasError && (
                <div className="mt-3 flex items-center gap-1.5 text-xs font-semibold text-rose-500 animate-shake">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{validationErrors[q.id]}</span>
                </div>
              )}
            </div>
          );
        })}

        {submitError && (
          <div role="alert" className="p-3.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs font-medium flex items-center justify-between gap-2">
            <span>{submitError}</span>
            <button type="button" onClick={() => setSubmitError(null)} className="underline text-[11px] cursor-pointer">ปิด</button>
          </div>
        )}

        {/* Submit Actions / Paging Wizard Bar */}
        <div className="p-6 rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)] flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="text-xs text-[var(--text-muted)] text-center sm:text-left">
            {isPagingEnabled ? (
              <span className="font-semibold font-mono tabular-nums">หน้า {currentPageIndex + 1} จากทั้งหมด {pagedQuestions.length} หน้า</span>
            ) : (
              <span>โปรดตรวจสอบความถูกต้องของข้อมูลก่อนกดยืนยันส่งข้อมูล</span>
            )}
          </div>

          <div className="flex items-center gap-3 w-full sm:w-auto">
            {isPagingEnabled && !isFirstPage && (
              <button
                type="button"
                onClick={handlePrevPage}
                className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 px-5 py-3 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] font-semibold text-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>หน้าก่อนหน้า</span>
              </button>
            )}

            {isPagingEnabled && !isLastPage ? (
              <button
                type="button"
                onClick={handleNextPage}
                className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 px-6 py-3 rounded-lg text-white font-semibold text-xs transition-opacity hover:opacity-90 cursor-pointer whitespace-nowrap shrink-0"
                style={{ backgroundColor: primaryColor }}
              >
                <span>ถัดไป</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                id="survey_submit_btn"
                type="submit"
                disabled={isSubmitting}
                className="w-full sm:w-auto flex items-center justify-center gap-2 px-8 py-3 rounded-lg text-white font-semibold text-sm transition-opacity hover:opacity-90 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
                style={{ backgroundColor: primaryColor }}
              >
                <Send className={`w-4 h-4 ${isSubmitting ? 'animate-spin' : ''}`} />
                <span>
                  {isSubmitting 
                    ? 'กำลังส่งข้อมูล...' 
                    : survey.settings?.isExamMode 
                    ? 'ส่งข้อสอบ (Submit Exam)' 
                    : 'ส่งแบบสำรวจ (Submit Survey)'}
                </span>
              </button>
            )}
          </div>
        </div>
      </form>
    </div>
  );
};
