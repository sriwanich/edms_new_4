import React, { useState } from 'react';
import { 
  Plus, 
  Trash2, 
  Copy, 
  MoveUp, 
  MoveDown, 
  Settings, 
  Eye, 
  Save, 
  Send, 
  ArrowLeft, 
  HelpCircle, 
  Sparkles, 
  Palette, 
  Shield, 
  FileText, 
  CheckSquare, 
  CircleDot, 
  ListOrdered, 
  Type, 
  AlignLeft, 
  Star, 
  Sliders, 
  Grid3X3, 
  Calendar, 
  UploadCloud, 
  PenTool, 
  UserCheck, 
  Split, 
  Smartphone, 
  Monitor, 
  X,
  PlusCircle,
  FileCheck,
  GitBranch,
  FastForward,
  Upload,
  Link2,
  ImageIcon,
  Award,
  Timer,
  Layers,
  BarChart2,
  CheckCircle2,
  ArrowUpDown,
  BookOpen,
  ShieldAlert,
  Shuffle,
  Lock,
  Database
} from 'lucide-react';
import { 
  Survey, 
  SurveyQuestion, 
  SurveyQuestionType, 
  SurveyOption, 
  SurveyMatrixRow, 
  SurveyMatrixCol, 
  SurveyLogicRule 
} from '../../types/survey';
import { SurveyLogicModal } from './SurveyLogicModal';
import { SurveyLogicFlowMap } from './SurveyLogicFlowMap';
import { SurveyThemeCustomizer } from './SurveyThemeCustomizer';
import { SurveyRespondentPortal } from './SurveyRespondentPortal';
import { SurveyQuestionBankView } from './SurveyQuestionBankView';
import { getReadableRuleDescription, normalizeRule } from '../../utils/surveyLogicEngine';
import { getResolvedSurveyLogoUrl, getSystemBrandingInfo } from '../../utils/surveyLogoHelper';
import { useConfirm } from '../../context/ConfirmContext';

interface SurveyFormBuilderProps {
  initialSurvey?: Survey | null;
  onSave: (survey: Survey, publishImmediately?: boolean) => void;
  onCancel: () => void;
  currentUser?: any;
  allDocuments?: any[];
}

const QUESTION_PALETTE_ITEMS: Array<{
  type: SurveyQuestionType;
  icon: any;
  label: string;
  category: 'choice' | 'text' | 'rating' | 'advanced';
  desc: string;
}> = [
  { type: 'single_choice', icon: CircleDot, label: 'เลือกตอบข้อเดียว (Radio)', category: 'choice', desc: 'ผู้ตอบเลือกได้เพียง 1 คำตอบ' },
  { type: 'multiple_choice', icon: CheckSquare, label: 'เลือกตอบหลายข้อ (Checkbox)', category: 'choice', desc: 'ผู้ตอบเลือกได้หลายคำตอบ' },
  { type: 'dropdown', icon: ListOrdered, label: 'เมนูดรอปดาวน์ (Dropdown)', category: 'choice', desc: 'เลือก 1 รายการจากเมนูพับ' },
  { type: 'ranking', icon: ArrowUpDown, label: 'จัดลำดับความสำคัญ (Ranking)', category: 'choice', desc: 'จัดเรียงลำดับความสำคัญ 1, 2, 3...' },
  { type: 'text_short', icon: Type, label: 'ข้อความสั้น (Single Line)', category: 'text', desc: 'สำหรับชื่อ, ตำแหน่ง, เลขที่' },
  { type: 'text_long', icon: AlignLeft, label: 'ข้อความยาว (Paragraph)', category: 'text', desc: 'สำหรับข้อคิดเห็น, บันทึก' },
  { type: 'rating_stars', icon: Star, label: 'ให้คะแนนดาว (Star Rating)', category: 'rating', desc: 'ให้คะแนนระดับ 1-5 หรือ 1-10 ดาว' },
  { type: 'matrix_rating', icon: Grid3X3, label: 'ตารางประเมินเมทริกซ์ (Matrix Grid)', category: 'rating', desc: 'ประเมินหลายหัวข้อในตารางเดียว (Likert)' },
  { type: 'slider_score', icon: Sliders, label: 'สไลเดอร์คะแนน (Number Slider)', category: 'rating', desc: 'เลื่อนแถบคะแนน 0-100 หรือ NPS' },
  { type: 'nps', icon: BarChart2, label: 'ดัชนีชี้วัด NPS (Net Promoter Score)', category: 'rating', desc: 'คะแนน 0-10 วิเคราะห์ความผูกพันและจงรักภักดี' },
  { type: 'cascading_dropdown', icon: Split, label: 'ตัวเลือกลำดับขั้น (Cascading Dropdown)', category: 'advanced', desc: 'ตัวเลือก 2 ระดับ เช่น อำเภอ -> ตำบล ในระยอง' },
  { type: 'date_time', icon: Calendar, label: 'วันที่และเวลา (Date/Time)', category: 'advanced', desc: 'เลือกวันที่จัดงาน/เกิดเหตุ' },
  { type: 'file_upload', icon: UploadCloud, label: 'อัปโหลดไฟล์ (File Attachment)', category: 'advanced', desc: 'แนบภาพถ่ายหรือเอกสารประกอบ' },
  { type: 'signature', icon: PenTool, label: 'ลายมือชื่อดิจิทัล (E-Signature)', category: 'advanced', desc: 'วาดลายเซ็นรับรองข้อมูล' },
  { type: 'contact_info', icon: UserCheck, label: 'ข้อมูลผู้ตอบ (Contact Info)', category: 'advanced', desc: 'รวมฟิลด์ชื่อ, โทรศัพท์, อีเมล, สังกัด' },
  { type: 'rsvp_status', icon: FileCheck, label: 'สถานะตอบรับเข้าร่วม (RSVP Choice)', category: 'advanced', desc: 'ตอบรับด้วยตนเอง / ผู้แทน / ไม่สะดวก' },
  { type: 'section_header', icon: Layers, label: 'หัวข้อคั่นส่วน (Section Break)', category: 'advanced', desc: 'จัดกลุ่มคำถามเป็นตอนๆ' }
];

export const SurveyFormBuilder: React.FC<SurveyFormBuilderProps> = ({
  initialSurvey,
  onSave,
  onCancel,
  currentUser,
  allDocuments = [],
}) => {
  const { confirm } = useConfirm();
  // Survey State
  const [survey, setSurvey] = useState<Survey>(() => {
    if (initialSurvey) return initialSurvey;
    return {
      id: `survey_${Date.now()}`,
      title: 'แบบสำรวจและประเมินผลฉบับใหม่',
      description: 'กรุณากรอกข้อมูลตามความเป็นจริง เพื่อนำไปประมวลผลตามมาตรฐานราชการ',
      category: 'satisfaction',
      categoryLabel: 'ความพึงพอใจการบริการ',
      department: currentUser?.department || 'สำนักงาน ปภ. จังหวัดระยอง',
      creatorId: currentUser?.id || 'admin',
      creatorName: `${currentUser?.firstName || ''} ${currentUser?.lastName || ''}`.trim() || currentUser?.username || 'ผู้ดูแลระบบ',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      viewCount: 0,
      responseCount: 0,
      settings: {
        status: 'draft',
        themeColor: '#2563eb',
        headerLogoType: 'ddpm',
        showProgressBar: true,
        showQuestionNumbers: true,
        allowAnonymous: true,
        requireLogin: false,
        limitOneResponsePerDevice: false,
        thankYouTitle: 'ขอบพระคุณสำหรับข้อมูลและการตอบแบบสำรวจ',
        thankYouMessage: 'สำนักงานป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง ได้รับข้อมูลของท่านเรียบร้อยแล้ว',
        showSummaryToRespondents: true
      },
      questions: [
        {
          id: `q_${Date.now()}_1`,
          type: 'single_choice',
          title: '1. ประเด็นคำถามตัวอย่าง',
          description: 'คำอธิบายเพิ่มเติมสำหรับข้อคำถามนี้',
          required: true,
          options: [
            { id: 'opt_1', text: 'ตัวเลือกที่ 1' },
            { id: 'opt_2', text: 'ตัวเลือกที่ 2' },
            { id: 'opt_3', text: 'ตัวเลือกที่ 3' }
          ]
        }
      ]
    };
  });

  // UI state
  const [activeQuestionId, setActiveQuestionId] = useState<string | null>(
    survey.questions[0]?.id || null
  );
  const [activePanelTab, setActivePanelTab] = useState<'questions' | 'settings' | 'logic' | 'theme'>('questions');
  const [previewDevice, setPreviewDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [showPreviewModal, setShowPreviewModal] = useState<boolean>(false);
  const [logicModalQuestion, setLogicModalQuestion] = useState<SurveyQuestion | null>(null);
  const [showQuestionBankModal, setShowQuestionBankModal] = useState<boolean>(false);
  const [savedToBankToast, setSavedToBankToast] = useState<string | null>(null);

  // Active question ref
  const activeQuestion = survey.questions.find(q => q.id === activeQuestionId);

  // Question Bank import handler
  const handleImportFromBank = (imported: SurveyQuestion[]) => {
    setSurvey(prev => ({
      ...prev,
      questions: [...prev.questions, ...imported]
    }));
    if (imported.length > 0) {
      setActiveQuestionId(imported[imported.length - 1].id);
    }
  };

  const handleSaveQuestionToBank = async (q: SurveyQuestion) => {
    try {
      const res = await fetch('/api/surveys/question-bank', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: q.title,
          description: q.description || '',
          category: q.correctAnswer ? 'exam' : (survey.category === 'rsvp_acknowledgment' ? 'rsvp' : survey.category === 'satisfaction' ? 'satisfaction' : 'general'),
          type: q.type,
          required: q.required !== false,
          options: q.options || [],
          matrixRows: q.matrixRows || [],
          matrixCols: q.matrixCols || [],
          ratingMax: q.ratingMax || q.maxScore || 5,
          maxScore: q.maxScore,
          minScore: q.minScore,
          correctAnswer: q.correctAnswer,
          points: q.points,
          explanation: q.explanation,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setSavedToBankToast(`บันทึก "${q.title.slice(0, 30)}..." เข้าคลังข้อคำถาม MySQL เรียบร้อยแล้ว`);
    } catch {
      setSavedToBankToast('บันทึกเข้าคลังข้อคำถามไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    }
    setTimeout(() => setSavedToBankToast(null), 3500);
  };

  // Logic rules counter
  const totalLogicRules = survey.questions.reduce((acc, q) => acc + (q.logicRules?.length || 0), 0);

  // Save logic rules handler
  const handleSaveLogicRules = (qId: string, rules: SurveyLogicRule[]) => {
    setSurvey(prev => ({
      ...prev,
      questions: prev.questions.map(q => q.id === qId ? { ...q, logicRules: rules } : q)
    }));
  };

  // Helper to add new question
  const handleAddQuestion = (type: SurveyQuestionType) => {
    const newId = `q_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`;
    let newQ: SurveyQuestion = {
      id: newId,
      type,
      title: `ข้อที่ ${survey.questions.length + 1}. หัวข้อคำถามใหม่`,
      required: true
    };

    if (type === 'single_choice' || type === 'multiple_choice' || type === 'dropdown') {
      newQ.options = [
        { id: 'opt_1', text: 'ตัวเลือกที่ 1' },
        { id: 'opt_2', text: 'ตัวเลือกที่ 2' },
        { id: 'opt_3', text: 'ตัวเลือกที่ 3' }
      ];
    } else if (type === 'rsvp_status') {
      newQ.title = `ข้อที่ ${survey.questions.length + 1}. สถานะการยืนยันเข้าร่วมกิจกรรม`;
      newQ.options = [
        { id: 'status_yes', text: 'ตอบรับเข้าร่วมงานด้วยตนเอง' },
        { id: 'status_delegate', text: 'มอบหมายผู้แทนเข้าร่วมแทน' },
        { id: 'status_no', text: 'ไม่สะดวกเข้าร่วมงาน' }
      ];
    } else if (type === 'matrix_rating') {
      newQ.matrixRows = [
        { id: 'r1', text: 'ประเด็นที่ 1' },
        { id: 'r2', text: 'ประเด็นที่ 2' },
        { id: 'r3', text: 'ประเด็นที่ 3' }
      ];
      newQ.matrixCols = [
        { id: 'c1', text: 'น้อยที่สุด (1)', score: 1 },
        { id: 'c2', text: 'น้อย (2)', score: 2 },
        { id: 'c3', text: 'ปานกลาง (3)', score: 3 },
        { id: 'c4', text: 'มาก (4)', score: 4 },
        { id: 'c5', text: 'มากที่สุด (5)', score: 5 }
      ];
    } else if (type === 'rating_stars') {
      newQ.maxScore = 5;
    } else if (type === 'slider_score') {
      newQ.minScore = 0;
      newQ.maxScore = 10;
      newQ.step = 1;
    } else if (type === 'nps') {
      newQ.title = `ข้อที่ ${survey.questions.length + 1}. ท่านมีแนวโน้มที่จะแนะนำบริการนี้แก่เพื่อนหรือคนรู้จักมากน้อยเพียงใด? (NPS)`;
      newQ.npsMinLabel = 'ไม่แนะนำแน่นอน (0)';
      newQ.npsMaxLabel = 'แนะนำอย่างยิ่ง (10)';
      newQ.required = true;
    } else if (type === 'ranking') {
      newQ.title = `ข้อที่ ${survey.questions.length + 1}. กรุณาจัดลำดับความสำคัญของรายการต่อไปนี้ (จากมากที่สุดไปน้อยที่สุด)`;
      newQ.rankingItems = [
        { id: 'rk_1', text: 'ความสะดวกรวดเร็วในการให้บริการ' },
        { id: 'rk_2', text: 'ความถูกต้องและครบถ้วนของข้อมูล' },
        { id: 'rk_3', text: 'ความพร้อมของเครื่องมือและอุปกรณ์' }
      ];
      newQ.required = true;
    } else if (type === 'cascading_dropdown') {
      newQ.title = `ข้อที่ ${survey.questions.length + 1}. เลือกพื้นที่อำเภอและตำบลในจังหวัดระยอง`;
      newQ.cascadingData = {
        'อำเภอเมืองระยอง': ['ตำบลท่าประดู่', 'ตำบลเนินพระ', 'ตำบลมาบตาพุด', 'ตำบลเพ', 'ตำบลเชิงเนิน'],
        'อำเภอแกลง': ['ตำบลทางเกวียน', 'ตำบลวังหว้า', 'ตำบลชากพง', 'ตำบลกร่ำ'],
        'อำเภอบ้านฉาง': ['ตำบลบ้านฉาง', 'ตำบลสำนักท้อน', 'ตำบลพลา'],
        'อำเภอปลวกแดง': ['ตำบลปลวกแดง', 'ตำบลตาสิทธิ์', 'ตำบลละหาร', 'ตำบลมาบยางพร'],
        'อำเภอบ้านค่าย': ['ตำบลบ้านค่าย', 'ตำบลหนองละลอก', 'ตำบลตาขัน'],
        'อำเภอนิคมพัฒนา': ['ตำบลนิคมพัฒนา', 'ตำบลพนานิคม', 'ตำบลมะขามคู่']
      };
      newQ.required = true;
    }

    if (survey.settings.isExamMode && (type === 'single_choice' || type === 'multiple_choice')) {
      newQ.points = 10;
      if (newQ.options && newQ.options.length > 0) {
        newQ.correctOptionId = newQ.options[0].id;
      }
    }

    setSurvey(prev => ({
      ...prev,
      questions: [...prev.questions, newQ]
    }));
    setActiveQuestionId(newId);
  };

  // Update question properties
  const handleUpdateQuestion = (qId: string, patch: Partial<SurveyQuestion>) => {
    setSurvey(prev => ({
      ...prev,
      questions: prev.questions.map(q => q.id === qId ? { ...q, ...patch } : q)
    }));
  };

  // Delete question
  const handleDeleteQuestion = async (qId: string) => {
    if (survey.questions.length <= 1) {
      const isOk = await confirm({
        title: 'ไม่อนุญาตให้ลบคำถาม',
        message: 'แบบสำรวจต้องมีคำถามอย่างน้อย 1 ข้อเพื่อให้สามารถใช้งานแบบประเมินผลได้',
        type: 'warning',
        confirmText: 'ตกลง',
        cancelText: 'ปิด'
      });
      return;
    }

    const question = survey.questions.find(q => q.id === qId);
    const ok = await confirm({
      title: 'ยืนยันการลบข้อคำถาม',
      message: `คุณต้องการลบคำถาม "${question?.title || 'ข้อนี้'}" หรือไม่?`,
      description: 'ตัวเลือก โครงสร้างตรรกะ และเงื่อนไขการกรองทั้งหมดของคำถามข้อนี้จะสูญหาย',
      type: 'delete',
      confirmText: 'ยืนยันการลบ',
      cancelText: 'ยกเลิก'
    });
    if (!ok) return;

    setSurvey(prev => ({
      ...prev,
      questions: prev.questions.filter(q => q.id !== qId)
    }));
    if (activeQuestionId === qId) {
      const remaining = survey.questions.filter(q => q.id !== qId);
      setActiveQuestionId(remaining[0]?.id || null);
    }
  };

  // Duplicate question
  const handleDuplicateQuestion = (q: SurveyQuestion) => {
    const copyId = `q_${Date.now()}_copy`;
    const copyQ: SurveyQuestion = {
      ...JSON.parse(JSON.stringify(q)),
      id: copyId,
      title: `${q.title} (สำเนา)`
    };
    const idx = survey.questions.findIndex(item => item.id === q.id);
    const newQuestions = [...survey.questions];
    newQuestions.splice(idx + 1, 0, copyQ);
    setSurvey(prev => ({ ...prev, questions: newQuestions }));
    setActiveQuestionId(copyId);
  };

  // Reorder questions
  const handleMoveQuestion = (index: number, direction: 'up' | 'down') => {
    const newIndex = direction === 'up' ? index - 1 : index + 1;
    if (newIndex < 0 || newIndex >= survey.questions.length) return;
    const newQuestions = [...survey.questions];
    const [moved] = newQuestions.splice(index, 1);
    newQuestions.splice(newIndex, 0, moved);
    setSurvey(prev => ({ ...prev, questions: newQuestions }));
  };

  // Option handlers
  const handleAddOption = (qId: string) => {
    const q = survey.questions.find(item => item.id === qId);
    if (!q) return;
    const nextNum = (q.options?.length || 0) + 1;
    const newOpt: SurveyOption = {
      id: `opt_${Date.now()}_${nextNum}`,
      text: `ตัวเลือกที่ ${nextNum}`
    };
    handleUpdateQuestion(qId, {
      options: [...(q.options || []), newOpt]
    });
  };

  const handleRemoveOption = (qId: string, optId: string) => {
    const q = survey.questions.find(item => item.id === qId);
    if (!q || !q.options) return;
    handleUpdateQuestion(qId, {
      options: q.options.filter(o => o.id !== optId)
    });
  };

  const handleUpdateOption = (qId: string, optId: string, text: string) => {
    const q = survey.questions.find(item => item.id === qId);
    if (!q || !q.options) return;
    handleUpdateQuestion(qId, {
      options: q.options.map(o => o.id === optId ? { ...o, text } : o)
    });
  };

  // Matrix Row / Col Handlers
  const handleAddMatrixRow = (qId: string) => {
    const q = survey.questions.find(item => item.id === qId);
    if (!q) return;
    const nextNum = (q.matrixRows?.length || 0) + 1;
    const newRow: SurveyMatrixRow = {
      id: `r_${Date.now()}_${nextNum}`,
      text: `ประเด็นข้อที่ ${nextNum}`
    };
    handleUpdateQuestion(qId, {
      matrixRows: [...(q.matrixRows || []), newRow]
    });
  };

  const handleRemoveMatrixRow = (qId: string, rowId: string) => {
    const q = survey.questions.find(item => item.id === qId);
    if (!q || !q.matrixRows) return;
    handleUpdateQuestion(qId, {
      matrixRows: q.matrixRows.filter(r => r.id !== rowId)
    });
  };

  const handleUpdateMatrixRow = (qId: string, rowId: string, text: string) => {
    const q = survey.questions.find(item => item.id === qId);
    if (!q || !q.matrixRows) return;
    handleUpdateQuestion(qId, {
      matrixRows: q.matrixRows.map(r => r.id === rowId ? { ...r, text } : r)
    });
  };

  // Ranking Items Handlers
  const handleAddRankingItem = (qId: string) => {
    const q = survey.questions.find(item => item.id === qId);
    if (!q) return;
    const nextNum = (q.rankingItems?.length || 0) + 1;
    const newItem = {
      id: `rk_${Date.now()}_${nextNum}`,
      text: `รายการที่ ${nextNum}`
    };
    handleUpdateQuestion(qId, {
      rankingItems: [...(q.rankingItems || []), newItem]
    });
  };

  const handleRemoveRankingItem = (qId: string, itemId: string) => {
    const q = survey.questions.find(item => item.id === qId);
    if (!q || !q.rankingItems) return;
    handleUpdateQuestion(qId, {
      rankingItems: q.rankingItems.filter(i => i.id !== itemId)
    });
  };

  const handleUpdateRankingItem = (qId: string, itemId: string, text: string) => {
    const q = survey.questions.find(item => item.id === qId);
    if (!q || !q.rankingItems) return;
    handleUpdateQuestion(qId, {
      rankingItems: q.rankingItems.map(i => i.id === itemId ? { ...i, text } : i)
    });
  };

  // Save actions
  const handleSaveDraft = async () => {
    const ok = await confirm({
      title: 'ยืนยันการบันทึกแบบร่าง',
      message: `คุณต้องการบันทึกแบบร่างสำหรับแบบสำรวจ "${survey.title || 'ไม่มีชื่อหัวข้อ'}" ใช่หรือไม่?`,
      type: 'save',
      confirmText: 'บันทึกแบบร่าง',
      cancelText: 'ยกเลิก'
    });
    if (!ok) return;
    const resolvedLogo = getResolvedSurveyLogoUrl(survey.settings?.headerLogoType, survey.settings?.customLogoUrl, survey.settings?.resolvedLogoUrl);
    onSave({ 
      ...survey, 
      settings: { 
        ...survey.settings, 
        status: 'draft',
        resolvedLogoUrl: resolvedLogo || undefined
      } 
    }, false);
  };

  const handlePublish = async () => {
    const ok = await confirm({
      title: 'ยืนยันการบันทึกและเผยแพร่',
      message: `คุณต้องการบันทึกและเปิดเผยแพร่แบบสำรวจ "${survey.title || 'ไม่มีชื่อหัวข้อ'}" แก่สาธารณชนทันทีใช่หรือไม่?`,
      description: 'หลังจากเผยแพร่แล้ว ประชาชนและบุคคลภายนอกจะสามารถเข้ามากรอกข้อมูลตอบรับนี้ได้ทันทีผ่านลิงก์และรหัส QR',
      type: 'send',
      confirmText: 'บันทึก & เผยแพร่',
      cancelText: 'ยกเลิก'
    });
    if (!ok) return;
    const resolvedLogo = getResolvedSurveyLogoUrl(survey.settings?.headerLogoType, survey.settings?.customLogoUrl, survey.settings?.resolvedLogoUrl);
    onSave({ 
      ...survey, 
      settings: { 
        ...survey.settings, 
        status: 'published',
        resolvedLogoUrl: resolvedLogo || undefined
      } 
    }, true);
  };

  const handleCancelBuilder = async () => {
    const ok = await confirm({
      title: 'ยืนยันการออกจากระบบสร้างแบบสำรวจ',
      message: 'การแก้ไขทั้งหมดที่ยังไม่ได้ถูกบันทึกจะสูญหายอย่างถาวร คุณต้องการออกจากโปรแกรมสร้างและปรับแต่งนี้ใช่หรือไม่?',
      type: 'warning',
      confirmText: 'ออกจากโปรแกรมสร้าง',
      cancelText: 'กลับไปแก้ไขต่อ'
    });
    if (ok) {
      onCancel();
    }
  };

  return (
    <div className="flex flex-col h-[calc(100vh-120px)] min-h-[650px] bg-[var(--bg-base)] rounded-[10px] border border-[var(--border-light)] overflow-hidden animate-fade-in text-left">
      {/* Top Action Header Bar */}
      <div className="p-4 bg-[var(--bg-card)] border-b border-[var(--border-light)] flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <button
            onClick={handleCancelBuilder}
            className="p-2 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] border border-transparent hover:border-[var(--border-light)] transition-colors cursor-pointer"
            title="ย้อนกลับไปหน้ารายการแบบสำรวจ"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={survey.title}
                onChange={(e) => setSurvey(prev => ({ ...prev, title: e.target.value }))}
                className="font-semibold text-sm sm:text-base text-[var(--text-primary)] bg-transparent hover:bg-[var(--bg-secondary)] focus:bg-[var(--bg-secondary)] px-2 py-1 rounded-lg border border-transparent hover:border-[var(--border-light)] focus:border-[var(--border-strong)] outline-none w-64 sm:w-96 transition-colors"
                placeholder="ชื่อแบบสำรวจ..."
              />
              <span className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border whitespace-nowrap shrink-0 ${
                survey.settings.status === 'published' 
                  ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'
                  : 'bg-[var(--bg-secondary)] text-[var(--text-secondary)] border-[var(--border-light)]'
              }`}>
                {survey.settings.status === 'published' ? 'เผยแพร่แล้ว' : 'ร่างแบบสำรวจ'}
              </span>
            </div>
          </div>
        </div>

        {/* Center Tab Switcher */}
        <div className="flex items-center gap-1 p-1 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)]">
          <button
            onClick={() => setActivePanelTab('questions')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activePanelTab === 'questions'
                ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <CircleDot className="w-3.5 h-3.5" />
            <span>คำถาม ({survey.questions.length})</span>
          </button>
          <button
            onClick={() => setActivePanelTab('logic')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activePanelTab === 'logic'
                ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <GitBranch className="w-3.5 h-3.5" />
            <span>แผนผังตรรกะ ({totalLogicRules})</span>
          </button>
          <button
            onClick={() => setActivePanelTab('theme')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activePanelTab === 'theme'
                ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Palette className="w-3.5 h-3.5" />
            <span>ธีม & แบบตอบรับ</span>
          </button>
          <button
            onClick={() => setActivePanelTab('settings')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activePanelTab === 'settings'
                ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Settings className="w-3.5 h-3.5" />
            <span>ตั้งค่า & ตราหน่วยงาน</span>
          </button>
        </div>

        {/* Right Action Buttons */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowPreviewModal(true)}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[var(--bg-secondary)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-light)] text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
            title="ดูตัวอย่างแบบสำรวจก่อนใช้งานจริง"
          >
            <Eye className="w-4 h-4" />
            <span>ดูตัวอย่าง</span>
          </button>

          <button
            onClick={handleSaveDraft}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[var(--bg-secondary)] hover:bg-[var(--bg-elevated)] border border-[var(--border-light)] text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Save className="w-4 h-4" />
            <span>บันทึกแบบร่าง</span>
          </button>

          <button
            onClick={handlePublish}
            className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[var(--primary-color)] hover:opacity-90 text-[var(--primary-foreground)] text-xs font-semibold transition-opacity cursor-pointer whitespace-nowrap shrink-0"
          >
            <Send className="w-4 h-4" />
            <span>บันทึก & เผยแพร่ทันที</span>
          </button>
        </div>
      </div>

      {/* Main Studio Body: 3-Column Layout */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {/* Left Palette: Question Types Library */}
        <div className="w-full lg:w-72 bg-[var(--bg-card)] border-r border-[var(--border-light)] p-4 flex flex-col overflow-y-auto custom-scrollbar shrink-0">
          <div className="space-y-1 mb-3">
            <h4 className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
              <PlusCircle className="w-4 h-4 text-[var(--text-secondary)]" />
              <span>คลังประเภทคำถาม (Question Palette)</span>
            </h4>
            <p className="text-[10px] text-[var(--text-muted)]">
              คลิกเพื่อเพิ่มคำถามลงในแบบสำรวจ
            </p>
            <button
              type="button"
              onClick={() => setShowQuestionBankModal(true)}
              className="mt-2 w-full py-2 px-3 rounded-[8px] bg-[var(--vc-primary-bg)] hover:bg-[var(--vc-primary-hover)] text-[var(--vc-primary-text)] text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <Database className="w-3.5 h-3.5 shrink-0" />
              <span>ดึงจากคลังข้อคำถามกลาง</span>
            </button>
          </div>

          <div className="space-y-4">
            {/* Category: Choice */}
            <div className="space-y-1.5">
              <span className="text-[10px] font-semibold text-[var(--text-muted)] uppercase tracking-wider block">
                คำถามแบบเลือกตอบ (Choice)
              </span>
              <div className="grid grid-cols-1 gap-1.5">
                {QUESTION_PALETTE_ITEMS.filter(item => item.category === 'choice').map(item => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.type}
                      onClick={() => handleAddQuestion(item.type)}
                      className="p-2.5 rounded-lg bg-[var(--bg-secondary)] hover:bg-[var(--bg-elevated)] border border-[var(--border-light)] hover:border-[var(--border-medium)] text-left transition-colors flex items-center gap-2.5 group cursor-pointer"
                    >
                      <div className="p-1.5 rounded-md bg-[var(--bg-card)] border border-[var(--border-light)] text-[var(--text-secondary)] group-hover:text-[var(--text-primary)] shrink-0">
                        <Icon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <span className="text-xs font-semibold text-[var(--text-primary)] block truncate">
                          {item.label}
                        </span>
                        <span className="text-[10px] text-[var(--text-muted)] block truncate">
                          {item.desc}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Category: Rating & Scales */}
            <div className="space-y-1.5">
              <span className="text-[10px] font-semibold text-[var(--text-muted)] uppercase tracking-wider block">
                ให้คะแนน & สเกลวัด (Rating & Matrix)
              </span>
              <div className="grid grid-cols-1 gap-1.5">
                {QUESTION_PALETTE_ITEMS.filter(item => item.category === 'rating').map(item => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.type}
                      onClick={() => handleAddQuestion(item.type)}
                      className="p-2.5 rounded-lg bg-[var(--bg-secondary)] hover:bg-[var(--bg-elevated)] border border-[var(--border-light)] hover:border-[var(--border-medium)] text-left transition-colors flex items-center gap-2.5 group cursor-pointer"
                    >
                      <div className="p-1.5 rounded-md bg-[var(--bg-card)] border border-[var(--border-light)] text-[var(--text-secondary)] group-hover:text-[var(--text-primary)] shrink-0">
                        <Icon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <span className="text-xs font-semibold text-[var(--text-primary)] block truncate">
                          {item.label}
                        </span>
                        <span className="text-[10px] text-[var(--text-muted)] block truncate">
                          {item.desc}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Category: Text & Advanced */}
            <div className="space-y-1.5">
              <span className="text-[10px] font-semibold text-[var(--text-muted)] uppercase tracking-wider block">
                ข้อความ & ขั้นสูง (Text & Advanced)
              </span>
              <div className="grid grid-cols-1 gap-1.5">
                {QUESTION_PALETTE_ITEMS.filter(item => item.category === 'text' || item.category === 'advanced').map(item => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.type}
                      onClick={() => handleAddQuestion(item.type)}
                      className="p-2.5 rounded-lg bg-[var(--bg-secondary)] hover:bg-[var(--bg-elevated)] border border-[var(--border-light)] hover:border-[var(--border-medium)] text-left transition-colors flex items-center gap-2.5 group cursor-pointer"
                    >
                      <div className="p-1.5 rounded-md bg-[var(--bg-card)] border border-[var(--border-light)] text-[var(--text-secondary)] group-hover:text-[var(--text-primary)] shrink-0">
                        <Icon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <span className="text-xs font-semibold text-[var(--text-primary)] block truncate">
                          {item.label}
                        </span>
                        <span className="text-[10px] text-[var(--text-muted)] block truncate">
                          {item.desc}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Center Canvas: Interactive Survey Editor */}
        <div className="flex-1 bg-[var(--bg-base)] p-4 sm:p-6 overflow-y-auto custom-scrollbar space-y-4">
          {activePanelTab === 'questions' && (
            <div className="max-w-3xl mx-auto space-y-4 pb-20">
              {/* Survey Header Banner Card */}
              <div className="p-6 rounded-[12px] bg-[var(--vc-surface)] border border-[var(--vc-border)] space-y-3 relative overflow-hidden">
                <div className="flex items-center gap-3">
                  {getResolvedSurveyLogoUrl(survey.settings.headerLogoType, survey.settings.customLogoUrl) && (
                    <img 
                      src={getResolvedSurveyLogoUrl(survey.settings.headerLogoType, survey.settings.customLogoUrl)!} 
                      alt="Logo" 
                      className="w-10 h-10 object-contain shrink-0" 
                    />
                  )}
                  <div className="flex-1">
                    <span className="text-[11px] font-semibold text-[var(--text-muted)] uppercase tracking-wider block">
                      {survey.department || 'สำนักงานป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง'}
                    </span>
                    <input
                      type="text"
                      value={survey.title}
                      onChange={(e) => setSurvey(prev => ({ ...prev, title: e.target.value }))}
                      className="text-lg sm:text-xl font-semibold text-[var(--text-primary)] bg-transparent w-full outline-none focus:border-b focus:border-[var(--border-strong)] pb-0.5"
                      placeholder="ระบุชื่อแบบสำรวจ..."
                    />
                  </div>
                </div>

                <textarea
                  rows={2}
                  value={survey.description}
                  onChange={(e) => setSurvey(prev => ({ ...prev, description: e.target.value }))}
                  className="w-full text-xs sm:text-sm text-[var(--text-secondary)] bg-transparent outline-none focus:bg-[var(--bg-secondary)] p-2 rounded-lg border border-transparent focus:border-[var(--border-light)] resize-none"
                  placeholder="พิมพ์คำชี้แจง วัตถุประสงค์ หรือคำแนะนำในการตอบแบบสำรวจ..."
                />
              </div>

              {/* Questions List */}
              {survey.questions.map((q, index) => {
                const isActive = activeQuestionId === q.id;

                return (
                  <div
                    key={q.id}
                    onClick={() => setActiveQuestionId(q.id)}
                    className={`p-5 rounded-[10px] transition-colors duration-150 border cursor-pointer ${
                      isActive
                        ? 'bg-[var(--bg-card)] border-[var(--border-strong)]'
                        : 'bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)] border-[var(--border-light)]'
                    }`}
                  >
                    {/* Question Toolbar */}
                    <div className="flex items-center justify-between gap-2 pb-3 mb-3 border-b border-[var(--border-light)]">
                      <div className="flex items-center gap-2">
                        <span className="w-6 h-6 rounded-md bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)] font-mono tabular-nums font-semibold text-xs flex items-center justify-center">
                          {index + 1}
                        </span>
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-secondary)]">
                          {QUESTION_PALETTE_ITEMS.find(i => i.type === q.type)?.label || q.type}
                        </span>
                        {q.required && (
                          <span className="text-xs font-bold text-rose-500" title="จำเป็นต้องตอบ">*</span>
                        )}
                      </div>

                      <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                        <button
                          onClick={() => setLogicModalQuestion(q)}
                          className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                            q.logicRules && q.logicRules.length > 0
                              ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-strong)]'
                              : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-secondary)]'
                          }`}
                          title="ตั้งค่าตรรกะเงื่อนไข (Conditional Logic)"
                        >
                          <GitBranch className="w-3.5 h-3.5" />
                          <span>{q.logicRules && q.logicRules.length > 0 ? `ตรรกะ (${q.logicRules.length})` : 'ตรรกะ'}</span>
                        </button>
                        <button
                          onClick={() => handleMoveQuestion(index, 'up')}
                          disabled={index === 0}
                          className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-30"
                          title="เลื่อนขึ้น"
                        >
                          <MoveUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => handleMoveQuestion(index, 'down')}
                          disabled={index === survey.questions.length - 1}
                          className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-30"
                          title="เลื่อนลง"
                        >
                          <MoveDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => handleSaveQuestionToBank(q)}
                          className="p-1.5 rounded-lg text-[var(--vc-text-muted)] hover:text-[var(--vc-text)] hover:bg-[var(--vc-surface-hover)] transition-colors"
                          title="บันทึกข้อคำถามนี้เข้าคลังมาตรฐาน (Save to Question Bank)"
                        >
                          <BookOpen className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => handleDuplicateQuestion(q)}
                          className="p-1.5 rounded-lg text-[var(--vc-text-muted)] hover:text-[var(--vc-text)] hover:bg-[var(--vc-surface-hover)] transition-colors"
                          title="คัดลอกคำถามข้อนี้"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => handleDeleteQuestion(q.id)}
                          className="p-1.5 rounded-lg text-[var(--vc-text-muted)] hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 transition-colors"
                          title="ลบคำถามข้อนี้"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Question Title & Desc Editor */}
                    <div className="space-y-2">
                      <input
                        type="text"
                        value={q.title}
                        onChange={(e) => handleUpdateQuestion(q.id, { title: e.target.value })}
                        className="w-full text-sm font-semibold text-[var(--text-primary)] bg-transparent outline-none focus:bg-[var(--bg-secondary)] p-2 rounded-lg border border-transparent focus:border-[var(--border-medium)]"
                        placeholder="พิมพ์หัวข้อคำถาม..."
                      />

                      <input
                        type="text"
                        value={q.description || ''}
                        onChange={(e) => handleUpdateQuestion(q.id, { description: e.target.value })}
                        className="w-full text-xs text-[var(--text-secondary)] bg-transparent outline-none focus:bg-[var(--bg-secondary)] px-2 py-1 rounded-lg border border-transparent focus:border-[var(--border-light)]"
                        placeholder="คำอธิบายเพิ่มเติม (ถ้ามี)..."
                      />
                    </div>

                    {/* Dynamic Question Body Preview / Editor */}
                    <div className="pt-3">
                      {/* Choice Options List */}
                      {(q.type === 'single_choice' || q.type === 'multiple_choice' || q.type === 'dropdown') && (
                        <div className="space-y-2 pl-2">
                          {survey.settings.isExamMode && (
                            <div className="p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] flex items-center justify-between text-xs text-[var(--text-primary)] mb-2">
                              <span className="font-semibold flex items-center gap-1.5">
                                <Award className="w-4 h-4 text-[var(--text-secondary)]" />
                                <span>กำหนดข้อสอบ: ติ๊กเลือกคำตอบที่ถูกต้อง</span>
                              </span>
                              <div className="flex items-center gap-1.5">
                                <span>คะแนนข้อนี้:</span>
                                <input
                                  type="number"
                                  min={1}
                                  value={q.points ?? 10}
                                  onChange={(e) => handleUpdateQuestion(q.id, { points: Number(e.target.value) })}
                                  className="w-14 px-2 py-0.5 rounded-md bg-[var(--bg-card)] border border-[var(--border-light)] text-center font-mono font-semibold text-xs"
                                />
                              </div>
                            </div>
                          )}

                          {q.options?.map((opt, optIdx) => {
                            const isCorrect = q.correctOptionId === opt.id;
                            return (
                              <div key={opt.id} className="flex items-center gap-2">
                                {survey.settings.isExamMode ? (
                                  <button
                                    type="button"
                                    onClick={() => handleUpdateQuestion(q.id, { correctOptionId: opt.id })}
                                    title={isCorrect ? 'คำตอบที่ถูกต้อง (คลิกเพื่อเปลี่ยน)' : 'คลิกเพื่อกำหนดให้เป็นคำตอบที่ถูกต้อง'}
                                    className={`p-1 rounded-md border transition-colors cursor-pointer ${
                                      isCorrect 
                                        ? 'bg-emerald-600 text-white border-emerald-600 font-semibold' 
                                        : 'bg-[var(--bg-secondary)] text-[var(--text-muted)] border-[var(--border-light)] hover:border-emerald-500'
                                    }`}
                                  >
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                  </button>
                                ) : q.type === 'single_choice' ? (
                                  <CircleDot className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                                ) : q.type === 'multiple_choice' ? (
                                  <CheckSquare className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                                ) : (
                                  <span className="text-xs font-mono text-[var(--text-muted)]">{optIdx + 1}.</span>
                                )}
                                <input
                                  type="text"
                                  value={opt.text}
                                  onChange={(e) => handleUpdateOption(q.id, opt.id, e.target.value)}
                                  className={`flex-1 text-xs bg-[var(--bg-secondary)] border rounded-lg px-3 py-1.5 text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)] ${
                                    isCorrect ? 'border-emerald-500' : 'border-[var(--border-light)]'
                                  }`}
                                />
                                {isCorrect && (
                                  <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded-md shrink-0">
                                    ✓ ข้อที่ถูกต้อง
                                  </span>
                                )}
                                <button
                                  onClick={() => handleRemoveOption(q.id, opt.id)}
                                  className="p-1 text-[var(--text-muted)] hover:text-rose-500 rounded-md cursor-pointer"
                                  title="ลบตัวเลือก"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            );
                          })}

                          <button
                            onClick={() => handleAddOption(q.id)}
                            className="text-xs font-semibold text-[var(--text-primary)] hover:underline flex items-center gap-1 pt-1 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>เพิ่มตัวเลือก</span>
                          </button>

                          {survey.settings.isExamMode && (
                            <div className="pt-2 border-t border-[var(--border-light)]">
                              <label className="text-[10px] font-semibold text-[var(--text-secondary)] block mb-1">
                                เฉลยและคำอธิบายสำหรับข้อนี้ (Explanation):
                              </label>
                              <input
                                type="text"
                                value={q.explanation || ''}
                                onChange={(e) => handleUpdateQuestion(q.id, { explanation: e.target.value })}
                                placeholder="พิมพ์เหตุผลหรือเฉลยที่จะแสดงให้ผู้สอบทราบ..."
                                className="w-full text-xs bg-[var(--bg-secondary)] border border-[var(--border-light)] rounded-lg px-3 py-1.5 text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                              />
                            </div>
                          )}
                        </div>
                      )}

                      {/* NPS Net Promoter Score Preview / Editor */}
                      {q.type === 'nps' && (
                        <div className="space-y-2 p-3 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)]">
                          <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                            <input
                              type="text"
                              value={q.npsMinLabel || 'ไม่แนะนำแน่นอน (0)'}
                              onChange={(e) => handleUpdateQuestion(q.id, { npsMinLabel: e.target.value })}
                              className="bg-transparent border-b border-dashed border-[var(--border-medium)] outline-none text-[11px] text-rose-500 font-medium"
                            />
                            <input
                              type="text"
                              value={q.npsMaxLabel || 'แนะนำอย่างยิ่ง (10)'}
                              onChange={(e) => handleUpdateQuestion(q.id, { npsMaxLabel: e.target.value })}
                              className="bg-transparent border-b border-dashed border-[var(--border-medium)] outline-none text-[11px] text-emerald-600 font-medium text-right"
                            />
                          </div>
                          <div className="grid grid-cols-11 gap-1 font-mono tabular-nums">
                            {Array.from({ length: 11 }).map((_, npsScore) => {
                              const isDetractor = npsScore <= 6;
                              const isPassive = npsScore === 7 || npsScore === 8;
                              return (
                                <div
                                  key={npsScore}
                                  className={`py-2 rounded-md text-center text-xs font-semibold border ${
                                    isDetractor
                                      ? 'bg-rose-500/10 text-rose-600 border-rose-500/30'
                                      : isPassive
                                      ? 'bg-amber-500/10 text-amber-600 border-amber-500/30'
                                      : 'bg-emerald-500/10 text-emerald-600 border-emerald-500/30'
                                  }`}
                                >
                                  {npsScore}
                                </div>
                              );
                            })}
                          </div>
                          <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)] pt-1">
                            <span className="text-rose-500">0-6: กลุ่มไม่พึงพอใจ (Detractors)</span>
                            <span className="text-amber-500">7-8: เป็นกลาง (Passives)</span>
                            <span className="text-emerald-500">9-10: ชื่นชอบและบอกต่อ (Promoters)</span>
                          </div>
                        </div>
                      )}

                      {/* Ranking Items Editor */}
                      {q.type === 'ranking' && (
                        <div className="space-y-2 pl-2">
                          <div className="text-[10px] text-[var(--text-muted)] mb-1">
                            ผู้ตอบแบบสำรวจจะสามารถคลิกหรือจัดลำดับความสำคัญของรายการเหล่านี้
                          </div>
                          {q.rankingItems?.map((item, rkIdx) => (
                            <div key={item.id} className="flex items-center gap-2">
                              <span className="w-6 h-6 rounded-md bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)] font-mono tabular-nums text-xs font-semibold flex items-center justify-center shrink-0">
                                {rkIdx + 1}
                              </span>
                              <input
                                type="text"
                                value={item.text}
                                onChange={(e) => handleUpdateRankingItem(q.id, item.id, e.target.value)}
                                className="flex-1 text-xs bg-[var(--bg-secondary)] border border-[var(--border-light)] rounded-lg px-3 py-1.5 text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                              />
                              <button
                                onClick={() => handleRemoveRankingItem(q.id, item.id)}
                                className="p-1 text-[var(--text-muted)] hover:text-rose-500 rounded-md cursor-pointer"
                                title="ลบรายการ"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ))}
                          <button
                            onClick={() => handleAddRankingItem(q.id)}
                            className="text-xs font-semibold text-[var(--text-primary)] hover:underline flex items-center gap-1 pt-1 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>เพิ่มรายการจัดอันดับ</span>
                          </button>
                        </div>
                      )}

                      {/* Cascading Dropdown Preview */}
                      {q.type === 'cascading_dropdown' && (
                        <div className="p-3 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] space-y-2">
                          <div className="text-[11px] text-[var(--text-secondary)] font-medium">
                            ดรอปดาวน์เชื่อมโยง 2 ลำดับขั้น:
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <div className="p-2.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-light)] text-xs text-[var(--text-secondary)]">
                              <div className="font-semibold text-[10px] text-[var(--text-muted)] uppercase mb-1">ระดับที่ 1: อำเภอ</div>
                              <span>อำเภอเมืองระยอง, แกลง, บ้านฉาง, ปลวกแดง...</span>
                            </div>
                            <div className="p-2.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-light)] text-xs text-[var(--text-secondary)]">
                              <div className="font-semibold text-[10px] text-[var(--text-muted)] uppercase mb-1">ระดับที่ 2: ตำบล</div>
                              <span>กรองตามอำเภอที่ผู้ตอบเลือกโดยอัตโนมัติ</span>
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Matrix Grid Editor */}
                      {q.type === 'matrix_rating' && (
                        <div className="space-y-3 overflow-x-auto">
                          <table className="w-full text-xs text-left border-collapse">
                            <thead>
                              <tr className="border-b border-[var(--border-light)]">
                                <th className="p-2 font-semibold text-[var(--text-secondary)]">ประเด็นการประเมิน</th>
                                {q.matrixCols?.map(col => (
                                  <th key={col.id} className="p-2 font-semibold text-center text-[var(--text-muted)] text-[10px]">
                                    {col.text}
                                  </th>
                                ))}
                                <th className="w-8"></th>
                              </tr>
                            </thead>
                            <tbody>
                              {q.matrixRows?.map((row, rIdx) => (
                                <tr key={row.id} className="border-b border-[var(--border-light)]">
                                  <td className="p-2">
                                    <input
                                      type="text"
                                      value={row.text}
                                      onChange={(e) => handleUpdateMatrixRow(q.id, row.id, e.target.value)}
                                      className="w-full bg-[var(--bg-secondary)] border border-[var(--border-light)] rounded-lg px-2 py-1 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                                    />
                                  </td>
                                  {q.matrixCols?.map(col => (
                                    <td key={col.id} className="p-2 text-center">
                                      <input type="radio" disabled className="accent-[var(--primary-color)]" />
                                    </td>
                                  ))}
                                  <td className="p-1">
                                    <button
                                      onClick={() => handleRemoveMatrixRow(q.id, row.id)}
                                      className="text-[var(--text-muted)] hover:text-rose-500 p-1 cursor-pointer"
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>

                          <button
                            onClick={() => handleAddMatrixRow(q.id)}
                            className="text-xs font-semibold text-[var(--text-primary)] hover:underline flex items-center gap-1 pt-1 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>เพิ่มประเด็นแถวประเมิน</span>
                          </button>
                        </div>
                      )}

                      {/* Star Rating Preview */}
                      {q.type === 'rating_stars' && (
                        <div className="flex items-center gap-2 py-2">
                          {Array.from({ length: q.maxScore || 5 }).map((_, i) => (
                            <Star key={i} className="w-6 h-6 text-amber-400 fill-amber-400/20" />
                          ))}
                          <span className="text-xs text-[var(--text-muted)] ml-2">
                            (ระดับ 1 ถึง {q.maxScore || 5} ดาว)
                          </span>
                        </div>
                      )}

                      {/* Text Input Preview */}
                      {(q.type === 'text_short' || q.type === 'text_long') && (
                        <div className="p-3 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-xs text-[var(--text-muted)] italic">
                          {q.type === 'text_short' ? 'ช่องกรอกข้อความสั้น 1 บรรทัด...' : 'ช่องกรอกข้อความขนาดยาว/บรรยาย...'}
                        </div>
                      )}

                      {/* Signature Preview */}
                      {q.type === 'signature' && (
                        <div className="p-4 rounded-lg border border-dashed border-[var(--border-medium)] text-center text-xs text-[var(--text-muted)]">
                          <PenTool className="w-5 h-5 mx-auto mb-1 text-[var(--text-muted)]" />
                          <span>พื้นที่วาดลายมือชื่อดิจิทัล (Digital Signature Pad)</span>
                        </div>
                      )}

                      {/* Logic Rules Summary Badge on Card */}
                      {q.logicRules && q.logicRules.length > 0 && (
                        <div 
                          onClick={(e) => {
                            e.stopPropagation();
                            setLogicModalQuestion(q);
                          }}
                          className="mt-3 flex items-center justify-between text-xs bg-[var(--bg-secondary)] hover:bg-[var(--bg-elevated)] p-2.5 rounded-lg border border-[var(--border-light)] transition-colors cursor-pointer"
                        >
                          <div className="flex items-center gap-2 text-[var(--text-primary)]">
                            <GitBranch className="w-4 h-4 shrink-0 text-[var(--text-secondary)]" />
                            <span className="font-semibold text-[11px]">
                              มีตรรกะเงื่อนไข ({q.logicRules.length} กฎ):
                            </span>
                            <span className="text-[11px] text-[var(--text-secondary)] truncate max-w-md">
                              {getReadableRuleDescription(q.logicRules[0], survey.questions)}
                            </span>
                          </div>
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-[var(--bg-card)] border border-[var(--border-light)] text-[var(--text-primary)] shrink-0">
                            แก้ไขตรรกะ
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Theme & RSVP Customizer Tab */}
          {activePanelTab === 'theme' && (
            <div className="max-w-4xl mx-auto">
              <SurveyThemeCustomizer
                settings={survey.settings}
                onChangeSettings={(newSettings) => setSurvey(prev => ({ ...prev, settings: newSettings }))}
                department={survey.department}
                onChangeDepartment={(dept) => setSurvey(prev => ({ ...prev, department: dept }))}
              />
            </div>
          )}

          {/* Settings Tab */}
          {activePanelTab === 'settings' && (
            <div className="max-w-2xl mx-auto bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] p-6 space-y-6">
              <div className="border-b border-[var(--border-light)] pb-3">
                <h3 className="text-base font-semibold tracking-tight text-[var(--text-primary)] flex items-center gap-2">
                  <Palette className="w-5 h-5 text-[var(--text-secondary)]" />
                  <span>การตั้งค่าธีมและเอกลักษณ์องค์กร (Theme & Branding)</span>
                </h3>
              </div>

              {/* Color Theme Selector */}
              <div className="space-y-2">
                <label className="text-xs font-semibold text-[var(--text-primary)] block">
                  โทนสีหลักของแบบสำรวจ (Theme Color)
                </label>
                <div className="flex items-center gap-3">
                  {['#2563eb', '#059669', '#ea580c', '#dc2626', '#7c3aed', '#0f172a'].map((c) => (
                    <button
                      key={c}
                      onClick={() => setSurvey(prev => ({ ...prev, settings: { ...prev.settings, themeColor: c } }))}
                      className={`w-8 h-8 rounded-lg transition-transform cursor-pointer ${
                        survey.settings.themeColor === c ? 'scale-110 ring-2 ring-offset-2 ring-[var(--border-strong)]' : 'hover:scale-105'
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
              </div>

              {/* Logo Select */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-[var(--text-primary)] block">
                    ตราสัญลักษณ์หัวแบบสำรวจ (Official Crest & System Branding)
                  </label>
                  <button
                    type="button"
                    onClick={() => setActivePanelTab('theme')}
                    className="text-[11px] font-semibold text-[var(--text-primary)] hover:underline cursor-pointer"
                  >
                    ปรับแต่งธีม & อัปโหลดโลโก้ →
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  <button
                    type="button"
                    onClick={() => setSurvey(prev => ({ ...prev, settings: { ...prev.settings, headerLogoType: 'garuda' } }))}
                    className={`p-2.5 rounded-lg border text-center transition-colors cursor-pointer ${
                      survey.settings.headerLogoType === 'garuda'
                        ? 'border-[var(--border-strong)] bg-[var(--bg-elevated)] font-semibold text-[var(--text-primary)]'
                        : 'border-[var(--border-light)] bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
                    }`}
                  >
                    <img src={getSystemBrandingInfo().garudaLogoUrl} alt="Garuda" className="w-7 h-7 mx-auto mb-1 object-contain" />
                    <span className="text-[11px] block truncate">ตราครุฑ</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSurvey(prev => ({ ...prev, settings: { ...prev.settings, headerLogoType: 'ddpm' } }))}
                    className={`p-2.5 rounded-lg border text-center transition-colors cursor-pointer ${
                      survey.settings.headerLogoType === 'ddpm'
                        ? 'border-[var(--border-strong)] bg-[var(--bg-elevated)] font-semibold text-[var(--text-primary)]'
                        : 'border-[var(--border-light)] bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
                    }`}
                  >
                    <img src={getSystemBrandingInfo().ddpmLogoUrl} alt="DDPM" className="w-7 h-7 mx-auto mb-1 object-contain" />
                    <span className="text-[11px] block truncate">ตรา ปภ.</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSurvey(prev => ({ ...prev, settings: { ...prev.settings, headerLogoType: 'rayong' } }))}
                    className={`p-2.5 rounded-lg border text-center transition-colors cursor-pointer ${
                      survey.settings.headerLogoType === 'rayong'
                        ? 'border-[var(--border-strong)] bg-[var(--bg-elevated)] font-semibold text-[var(--text-primary)]'
                        : 'border-[var(--border-light)] bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
                    }`}
                  >
                    <img src={getSystemBrandingInfo().rayongLogoUrl} alt="Rayong" className="w-7 h-7 mx-auto mb-1 object-contain" />
                    <span className="text-[11px] block truncate">ตราจังหวัด</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSurvey(prev => ({ ...prev, settings: { ...prev.settings, headerLogoType: 'custom' } }))}
                    className={`p-2.5 rounded-lg border text-center transition-colors cursor-pointer ${
                      survey.settings.headerLogoType === 'custom'
                        ? 'border-[var(--border-strong)] bg-[var(--bg-elevated)] font-semibold text-[var(--text-primary)]'
                        : 'border-[var(--border-light)] bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
                    }`}
                  >
                    <img src={survey.settings.customLogoUrl || getSystemBrandingInfo().systemOrgLogoUrl} alt="Custom Logo" className="w-7 h-7 mx-auto mb-1 object-contain" />
                    <span className="text-[11px] block truncate">โลโก้อัปโหลด</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSurvey(prev => ({ ...prev, settings: { ...prev.settings, headerLogoType: 'none' } }))}
                    className={`p-2.5 rounded-lg border text-center transition-colors cursor-pointer ${
                      survey.settings.headerLogoType === 'none'
                        ? 'border-[var(--border-strong)] bg-[var(--bg-elevated)] font-semibold text-[var(--text-primary)]'
                        : 'border-[var(--border-light)] bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
                    }`}
                  >
                    <div className="w-7 h-7 mx-auto mb-1 rounded-md bg-[var(--bg-card)] border border-[var(--border-light)] flex items-center justify-center text-xs font-bold">✕</div>
                    <span className="text-[11px] block truncate">ไม่แสดงตรา</span>
                  </button>
                </div>

                {/* Custom Logo Upload / Input inside Settings tab */}
                {survey.settings.headerLogoType === 'custom' && (
                  <div className="p-3 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] space-y-2 mt-2">
                    <label className="text-[11px] font-semibold text-[var(--text-primary)] block">
                      รูปภาพตราสัญลักษณ์ / โลโก้เฉพาะฟอร์มนี้:
                    </label>
                    <div className="flex flex-col sm:flex-row gap-2 items-center">
                      <label className="w-full sm:w-auto px-3 py-1.5 rounded-lg border border-dashed border-[var(--border-medium)] bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)] cursor-pointer font-semibold text-[var(--text-primary)] text-xs flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0">
                        <Upload className="w-3.5 h-3.5" />
                        <span>อัปโหลดรูปภาพ</span>
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            const reader = new FileReader();
                            reader.onload = (ev) => {
                              const dataUrl = ev.target?.result as string;
                              setSurvey(prev => ({
                                ...prev,
                                settings: { ...prev.settings, headerLogoType: 'custom', customLogoUrl: dataUrl }
                              }));
                            };
                            reader.readAsDataURL(file);
                          }}
                        />
                      </label>
                      <div className="flex-1 w-full flex items-center gap-1.5 bg-[var(--bg-card)] border border-[var(--border-light)] rounded-lg px-2.5 py-1">
                        <Link2 className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                        <input
                          type="text"
                          value={survey.settings.customLogoUrl || ''}
                          onChange={(e) => setSurvey(prev => ({
                            ...prev,
                            settings: { ...prev.settings, headerLogoType: 'custom', customLogoUrl: e.target.value }
                          }))}
                          placeholder="หรือวาง URL รูปภาพ (https://...)"
                          className="w-full bg-transparent text-xs outline-none font-mono"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Link with EDMS Document */}
              <div className="space-y-2 pt-2 border-t border-[var(--border-light)]">
                <label className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                  <FileText className="w-4 h-4 text-[var(--text-secondary)]" />
                  <span>เชื่อมโยงกับหนังสือราชการ EDMS (Linked Document)</span>
                </label>
                <select
                  value={survey.settings.linkedDocId || ''}
                  onChange={(e) => {
                    const docId = e.target.value;
                    const doc = allDocuments.find(d => d.id === docId);
                    setSurvey(prev => ({
                      ...prev,
                      settings: {
                        ...prev.settings,
                        linkedDocId: docId,
                        linkedDocNumber: doc ? (doc.docNumber || doc.title) : undefined
                      }
                    }));
                  }}
                  className="w-full bg-[var(--bg-secondary)] border border-[var(--border-light)] rounded-lg px-3 py-2 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                >
                  <option value="">-- ไม่เชื่อมโยงหนังสือราชการ --</option>
                  {allDocuments.map(d => (
                    <option key={d.id} value={d.id}>
                      {d.docNumber ? `[${d.docNumber}] ` : ''}{d.title}
                    </option>
                  ))}
                </select>
              </div>

              {/* Security & Access Toggles */}
              <div className="space-y-3 pt-2 border-t border-[var(--border-light)]">
                <label className="text-xs font-semibold text-[var(--text-primary)] block">
                  ความปลอดภัยและการกำหนดสิทธิ์ผู้ตอบ (Access Control & Privacy)
                </label>

                <div className="space-y-2.5">
                  <label className="flex items-start gap-2.5 p-2.5 rounded-lg border border-[var(--border-medium)] bg-[var(--bg-secondary)] cursor-pointer text-xs text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      checked={survey.settings.isOpen ?? true}
                      onChange={(e) => setSurvey(prev => ({ ...prev, settings: { ...prev.settings, isOpen: e.target.checked } }))}
                      className="mt-0.5 rounded accent-[var(--primary-color)] focus:ring-0 cursor-pointer"
                    />
                    <div>
                      <span className="font-semibold text-[var(--text-primary)] block">เปิดรับคำตอบแบบสำรวจ (Open for Responses)</span>
                      <span className="text-[11px] text-[var(--text-muted)]">หากปิดสวิตช์นี้ ผู้ตอบจะเห็นข้อความแจ้งว่าแบบสำรวจปิดรับคำตอบแล้ว ไม่สามารถส่งข้อมูลเพิ่มได้</span>
                    </div>
                  </label>

                  <label className="flex items-start gap-2.5 p-2.5 rounded-lg border border-[var(--border-light)] bg-[var(--bg-secondary)] cursor-pointer text-xs text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      checked={survey.settings.allowAnonymous ?? true}
                      onChange={(e) => setSurvey(prev => ({ ...prev, settings: { ...prev.settings, allowAnonymous: e.target.checked } }))}
                      className="mt-0.5 rounded accent-[var(--primary-color)] focus:ring-0 cursor-pointer"
                    />
                    <div>
                      <span className="font-semibold text-[var(--text-primary)] block">อนุญาตให้ตอบแบบนิรนาม / ไม่ระบุตัวตน (Anonymous Responses)</span>
                      <span className="text-[11px] text-[var(--text-muted)]">ประชาชนหรือบุคคลภายนอกสามารถตอบได้โดยตรง ไม่ต้องระบุชื่อหรือเบอร์โทรศัพท์</span>
                    </div>
                  </label>

                  <label className="flex items-start gap-2.5 p-2.5 rounded-lg border border-[var(--border-light)] bg-[var(--bg-secondary)] cursor-pointer text-xs text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      checked={survey.settings.requireLogin ?? false}
                      onChange={(e) => setSurvey(prev => ({ ...prev, settings: { ...prev.settings, requireLogin: e.target.checked } }))}
                      className="mt-0.5 rounded accent-[var(--primary-color)] focus:ring-0 cursor-pointer"
                    />
                    <div>
                      <span className="font-semibold text-[var(--text-primary)] block">บังคับยืนยันตัวตน/รหัสผ่านก่อนตอบ (Require Login / Password)</span>
                      <span className="text-[11px] text-[var(--text-muted)]">ใช้สำหรับแบบประเมินเฉพาะเจ้าหน้าที่ภายใน (หากเปิดสาธารณะให้ปิดตัวเลือกนี้)</span>
                    </div>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer text-xs text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      checked={survey.settings.showProgressBar}
                      onChange={(e) => setSurvey(prev => ({ ...prev, settings: { ...prev.settings, showProgressBar: e.target.checked } }))}
                      className="rounded accent-[var(--primary-color)] focus:ring-0 cursor-pointer"
                    />
                    <span>แสดงแถบความคืบหน้าการตอบ (Progress Bar)</span>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer text-xs text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      checked={survey.settings.limitOneResponsePerDevice}
                      onChange={(e) => setSurvey(prev => ({ ...prev, settings: { ...prev.settings, limitOneResponsePerDevice: e.target.checked } }))}
                      className="rounded accent-[var(--primary-color)] focus:ring-0 cursor-pointer"
                    />
                    <span>จำกัด 1 อุปกรณ์ตอบได้ 1 ครั้ง (ป้องกันการตอบซ้ำซ้อน)</span>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer text-xs text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      checked={survey.settings.showSummaryToRespondents}
                      onChange={(e) => setSurvey(prev => ({ ...prev, settings: { ...prev.settings, showSummaryToRespondents: e.target.checked } }))}
                      className="rounded accent-[var(--primary-color)] focus:ring-0 cursor-pointer"
                    />
                    <span>อนุญาตให้ผู้ตอบดูผลสรุปคะแนนภาพรวมหลังจากส่งแบบสำรวจ</span>
                  </label>

                  {/* Password Protection */}
                  <div className="p-3 rounded-[8px] border border-[var(--border-light)] bg-[var(--bg-secondary)] space-y-2.5">
                    <label className="flex items-center gap-2 cursor-pointer text-xs text-[var(--text-primary)] font-semibold">
                      <input
                        type="checkbox"
                        checked={Boolean(survey.settings.isPasswordProtected)}
                        onChange={(e) => setSurvey(prev => ({ ...prev, settings: { ...prev.settings, isPasswordProtected: e.target.checked } }))}
                        className="rounded accent-[var(--primary-color)] focus:ring-0 cursor-pointer"
                      />
                      <Lock className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                      <span>ล็อกด้วยรหัสผ่านเข้าทำแบบสำรวจ (Access Passcode)</span>
                    </label>
                    {survey.settings.isPasswordProtected && (
                      <input
                        type="password"
                        value={survey.settings.password || ''}
                        onChange={(e) => setSurvey(prev => ({ ...prev, settings: { ...prev.settings, password: e.target.value } }))}
                        placeholder="กำหนดรหัสผ่านที่ผู้ตอบต้องกรอกก่อนเข้าใช้งาน"
                        className="w-full h-[34px] px-3 rounded-[7px] bg-[var(--bg-card)] border border-[var(--border-medium)] text-xs text-[var(--text-primary)] outline-none"
                      />
                    )}
                  </div>

                  {/* Whitelist Access Control */}
                  <div className="p-3 rounded-[8px] border border-[var(--border-light)] bg-[var(--bg-secondary)] space-y-2.5">
                    <label className="flex items-center gap-2 cursor-pointer text-xs text-[var(--text-primary)] font-semibold">
                      <input
                        type="checkbox"
                        checked={Boolean(survey.settings.whitelistEnabled)}
                        onChange={(e) => setSurvey(prev => ({ ...prev, settings: { ...prev.settings, whitelistEnabled: e.target.checked } }))}
                        className="rounded accent-[var(--primary-color)] focus:ring-0 cursor-pointer"
                      />
                      <Shield className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                      <span>จำกัดรายชื่อผู้มีสิทธิ์ตอบ (Whitelist Emails / Codes)</span>
                    </label>
                    {survey.settings.whitelistEnabled && (
                      <div className="space-y-1.5">
                        <textarea
                          rows={3}
                          value={Array.isArray(survey.settings.whitelistEntries) ? survey.settings.whitelistEntries.join('\n') : (survey.settings.whitelistEntries || '')}
                          onChange={(e) =>
                            setSurvey(prev => ({
                              ...prev,
                              settings: {
                                ...prev.settings,
                                whitelistEntries: e.target.value.split(/[\n,;]+/).map(s => s.trim()).filter(Boolean),
                              },
                            }))
                          }
                          placeholder={"ระบุอีเมลหรือรหัสพนักงาน 1 บรรทัดต่อ 1 รายการ\nเช่น user01@rayong.go.th\nDDPM-1001"}
                          className="w-full px-3 py-2 rounded-[7px] bg-[var(--bg-card)] border border-[var(--border-medium)] text-xs font-mono text-[var(--text-primary)] outline-none"
                        />
                        <span className="text-[10px] text-[var(--text-muted)] font-mono tabular-nums block">
                          รายชื่อที่อนุญาตทั้งหมด {Array.isArray(survey.settings.whitelistEntries) ? survey.settings.whitelistEntries.length : 0} รายการ (ตรวจสอบที่ฝั่งเซิร์ฟเวอร์)
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Schedule Window (Start / End) */}
                  <div className="p-3 rounded-[8px] border border-[var(--border-light)] bg-[var(--bg-secondary)] space-y-2">
                    <span className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                      <span>กำหนดช่วงเวลาเปิด-ปิดรับคำตอบ (Schedule Window)</span>
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="space-y-1">
                        <span className="text-[10px] text-[var(--text-muted)] block">วัน-เวลาเปิดรับ</span>
                        <input
                          type="datetime-local"
                          value={survey.settings.startDate ? String(survey.settings.startDate).slice(0, 16) : ''}
                          onChange={(e) => setSurvey(prev => ({ ...prev, settings: { ...prev.settings, startDate: e.target.value || undefined } }))}
                          className="w-full h-[32px] px-2.5 rounded-[7px] bg-[var(--bg-card)] border border-[var(--border-medium)] text-xs font-mono text-[var(--text-primary)] outline-none"
                        />
                      </div>
                      <div className="space-y-1">
                        <span className="text-[10px] text-[var(--text-muted)] block">วัน-เวลาปิดรับ</span>
                        <input
                          type="datetime-local"
                          value={survey.settings.endDate ? String(survey.settings.endDate).slice(0, 16) : ''}
                          onChange={(e) => setSurvey(prev => ({ ...prev, settings: { ...prev.settings, endDate: e.target.value || undefined } }))}
                          className="w-full h-[32px] px-2.5 rounded-[7px] bg-[var(--bg-card)] border border-[var(--border-medium)] text-xs font-mono text-[var(--text-primary)] outline-none"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Practice / Self-Learning Mode */}
                  <label className="flex items-start gap-2.5 p-2.5 rounded-lg border border-[var(--border-light)] bg-[var(--bg-secondary)] cursor-pointer text-xs text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      checked={Boolean(survey.settings.enablePracticeMode)}
                      onChange={(e) => setSurvey(prev => ({ ...prev, settings: { ...prev.settings, enablePracticeMode: e.target.checked } }))}
                      className="mt-0.5 rounded accent-[var(--primary-color)] focus:ring-0 cursor-pointer"
                    />
                    <div>
                      <span className="font-semibold text-[var(--text-primary)] block">เปิดโหมดฝึกทำข้อสอบ / เรียนรู้ด้วยตนเอง (Practice Mode)</span>
                      <span className="text-[11px] text-[var(--text-muted)]">แสดงเฉลยและคำอธิบายทันทีที่ผู้ตอบเลือกคำตอบ โดยไม่บันทึกกระทบคะแนนสอบจริง</span>
                    </div>
                  </label>
                </div>
              </div>

              {/* SurveyKing Project Archetype Selector */}
              <div className="space-y-2 pt-3 border-t border-[var(--border-light)]">
                <label className="text-xs font-semibold text-[var(--text-primary)] block">
                  ประเภทโครงการตามมาตรฐาน SurveyKing (Project Archetype)
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {[
                    { id: 'survey', label: 'แบบสำรวจทั่วไป', desc: 'Standard Survey', icon: FileText },
                    { id: 'exam', label: 'ข้อสอบ & วัดผล', desc: 'Exam / Quiz', icon: Award },
                    { id: '360_eval', label: 'ประเมิน 360°', desc: 'Competency 360', icon: UserCheck },
                    { id: 'inspection', label: 'ตรวจความปลอดภัย', desc: 'Safety Checklist', icon: CheckSquare },
                  ].map((arch) => {
                    const ArchIcon = arch.icon;
                    const isSelected = (survey.settings.projectType || (survey.settings.isExamMode ? 'exam' : 'survey')) === arch.id;
                    return (
                      <button
                        key={arch.id}
                        type="button"
                        onClick={() => {
                          setSurvey(prev => ({
                            ...prev,
                            settings: {
                              ...prev.settings,
                              projectType: arch.id as any,
                              isExamMode: arch.id === 'exam' ? true : prev.settings.isExamMode,
                            }
                          }));
                        }}
                        className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                          isSelected 
                            ? 'bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--text-primary)]' 
                            : 'bg-[var(--bg-secondary)] border-[var(--border-light)] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
                        }`}
                      >
                        <ArchIcon className={`w-4 h-4 mb-1 ${isSelected ? 'text-[var(--text-primary)]' : 'text-[var(--text-muted)]'}`} />
                        <span className="text-xs font-semibold block">{arch.label}</span>
                        <span className="text-[10px] text-[var(--text-muted)] block">{arch.desc}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* SurveyKing Enterprise: Exam & Assessment Mode */}
              <div className="space-y-4 pt-3 border-t border-[var(--border-light)]">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="p-1.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)]">
                      <Award className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="text-xs font-semibold text-[var(--text-primary)]">
                        โหมดข้อสอบและการประเมินผล (SurveyKing Exam Mode)
                      </h4>
                      <p className="text-[10px] text-[var(--text-muted)]">
                        คำนวณคะแนนอัตโนมัติ จับเวลาทำข้อสอบ และออกเกียรติบัตรอิเล็กทรอนิกส์
                      </p>
                    </div>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={survey.settings.isExamMode ?? false}
                      onChange={(e) => setSurvey(prev => ({
                        ...prev,
                        settings: {
                          ...prev.settings,
                          isExamMode: e.target.checked,
                          passingScore: prev.settings.passingScore ?? 70,
                          timeLimitMinutes: prev.settings.timeLimitMinutes ?? 15,
                          showScoreAfterSubmit: prev.settings.showScoreAfterSubmit ?? true,
                          showCorrectAnswers: prev.settings.showCorrectAnswers ?? true,
                          certificateOnPass: prev.settings.certificateOnPass ?? true
                        }
                      }))}
                      className="sr-only peer"
                    />
                    <div className="w-9 h-5 bg-[var(--bg-elevated)] border border-[var(--border-light)] peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-[var(--border-light)] after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-[var(--primary-color)]"></div>
                  </label>
                </div>

                {survey.settings.isExamMode && (
                  <div className="p-4 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="text-[11px] font-semibold text-[var(--text-primary)] flex items-center gap-1 mb-1">
                          <CheckCircle2 className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                          <span>เกณฑ์คะแนนสอบผ่าน (%)</span>
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={100}
                          value={survey.settings.passingScore ?? 70}
                          onChange={(e) => setSurvey(prev => ({ ...prev, settings: { ...prev.settings, passingScore: Number(e.target.value) } }))}
                          className="w-full bg-[var(--bg-card)] border border-[var(--border-light)] rounded-lg px-3 py-2 text-xs font-mono tabular-nums font-semibold text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                        />
                      </div>

                      <div>
                        <label className="text-[11px] font-semibold text-[var(--text-primary)] flex items-center gap-1 mb-1">
                          <Timer className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                          <span>จำกัดเวลาทำข้อสอบ (นาที, 0=ไม่จำกัด)</span>
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={180}
                          value={survey.settings.timeLimitMinutes ?? 15}
                          onChange={(e) => setSurvey(prev => ({ ...prev, settings: { ...prev.settings, timeLimitMinutes: Number(e.target.value) } }))}
                          className="w-full bg-[var(--bg-card)] border border-[var(--border-light)] rounded-lg px-3 py-2 text-xs font-mono tabular-nums font-semibold text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                        />
                      </div>
                    </div>

                    <div className="space-y-2 pt-2 border-t border-[var(--border-light)]">
                      <label className="flex items-center gap-2 cursor-pointer text-xs text-[var(--text-secondary)]">
                        <input
                          type="checkbox"
                          checked={survey.settings.showScoreAfterSubmit ?? true}
                          onChange={(e) => setSurvey(prev => ({ ...prev, settings: { ...prev.settings, showScoreAfterSubmit: e.target.checked } }))}
                          className="rounded accent-[var(--primary-color)] focus:ring-0 cursor-pointer"
                        />
                        <span>แสดงคะแนนและเปอร์เซ็นต์ผลสอบทันทีเมื่อส่งข้อสอบ</span>
                      </label>

                      <label className="flex items-center gap-2 cursor-pointer text-xs text-[var(--text-secondary)]">
                        <input
                          type="checkbox"
                          checked={survey.settings.showCorrectAnswers ?? true}
                          onChange={(e) => setSurvey(prev => ({ ...prev, settings: { ...prev.settings, showCorrectAnswers: e.target.checked } }))}
                          className="rounded accent-[var(--primary-color)] focus:ring-0 cursor-pointer"
                        />
                        <span>แสดงเฉลยข้อที่ถูกต้องและคำอธิบายหลังส่งข้อสอบ</span>
                      </label>

                      <label className="flex items-center gap-2 cursor-pointer text-xs text-[var(--text-secondary)]">
                        <input
                          type="checkbox"
                          checked={survey.settings.certificateOnPass ?? true}
                          onChange={(e) => setSurvey(prev => ({ ...prev, settings: { ...prev.settings, certificateOnPass: e.target.checked } }))}
                          className="rounded accent-[var(--primary-color)] focus:ring-0 cursor-pointer"
                        />
                        <span>ออกใบรับรอง / เกียรติบัตรอิเล็กทรอนิกส์ (E-Certificate) เมื่อสอบผ่านเกณฑ์</span>
                      </label>
                    </div>
                  </div>
                )}
              </div>

              {/* SurveyKing Anti-Cheating & Integrity Proctoring */}
              <div className="space-y-3 pt-3 border-t border-[var(--border-light)]">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="p-1.5 rounded-lg bg-rose-500/10 text-rose-600">
                      <ShieldAlert className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="text-xs font-semibold text-[var(--text-primary)]">
                        ระบบป้องกันการทุจริตเรียลไทม์ (Anti-Cheating Proctoring)
                      </h4>
                      <p className="text-[10px] text-[var(--text-muted)]">
                        ตรวจจับการสลับหน้าจอ ห้ามคัดลอก/คลิกขวา และสุ่มสลับข้อสอบ
                      </p>
                    </div>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={survey.settings.antiCheatingEnabled ?? false}
                      onChange={(e) => setSurvey(prev => ({
                        ...prev,
                        settings: {
                          ...prev.settings,
                          antiCheatingEnabled: e.target.checked,
                          maxScreenSwitches: prev.settings.maxScreenSwitches ?? 3,
                          disableCopyPaste: e.target.checked ? true : prev.settings.disableCopyPaste,
                          shuffleQuestions: e.target.checked ? true : prev.settings.shuffleQuestions,
                          shuffleOptions: e.target.checked ? true : prev.settings.shuffleOptions
                        }
                      }))}
                      className="sr-only peer"
                    />
                    <div className="w-9 h-5 bg-[var(--bg-elevated)] border border-[var(--border-light)] peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-[var(--border-light)] after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-rose-600"></div>
                  </label>
                </div>

                {survey.settings.antiCheatingEnabled && (
                  <div className="p-3.5 rounded-lg bg-rose-500/5 border border-rose-500/20 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <div>
                        <span className="text-xs font-semibold text-[var(--text-primary)] block">
                          จำนวนครั้งสูงสุดที่อนุญาตให้สลับหน้าจอ (Max Tab Switches):
                        </span>
                        <span className="text-[10px] text-[var(--text-muted)]">
                          หากสลับหน้าจอเกินกำหนด ระบบจะยุติการสอบและส่งผลสอบทันที
                        </span>
                      </div>
                      <input
                        type="number"
                        min={1}
                        max={10}
                        value={survey.settings.maxScreenSwitches ?? 3}
                        onChange={(e) => setSurvey(prev => ({
                          ...prev,
                          settings: { ...prev.settings, maxScreenSwitches: Number(e.target.value) }
                        }))}
                        className="w-16 px-2 py-1 rounded-lg bg-[var(--bg-card)] border border-[var(--border-light)] text-center font-mono tabular-nums font-semibold text-xs outline-none focus:border-[var(--border-strong)]"
                      />
                    </div>

                    <div className="pt-2 border-t border-rose-500/10 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-[var(--text-secondary)]">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={survey.settings.disableCopyPaste ?? true}
                          onChange={(e) => setSurvey(prev => ({ ...prev, settings: { ...prev.settings, disableCopyPaste: e.target.checked } }))}
                          className="rounded accent-rose-600 focus:ring-0 cursor-pointer"
                        />
                        <span>ห้ามคัดลอก/วาง และห้ามคลิกขวา</span>
                      </label>

                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={survey.settings.shuffleQuestions ?? true}
                          onChange={(e) => setSurvey(prev => ({ ...prev, settings: { ...prev.settings, shuffleQuestions: e.target.checked } }))}
                          className="rounded accent-rose-600 focus:ring-0 cursor-pointer"
                        />
                        <span>สุ่มสลับลำดับข้อสอบ (Shuffle Questions)</span>
                      </label>

                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={survey.settings.shuffleOptions ?? true}
                          onChange={(e) => setSurvey(prev => ({ ...prev, settings: { ...prev.settings, shuffleOptions: e.target.checked } }))}
                          className="rounded accent-rose-600 focus:ring-0 cursor-pointer"
                        />
                        <span>สุ่มสลับตัวเลือกคำตอบ (Shuffle Options)</span>
                      </label>

                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={survey.settings.requireApprovalWorkflow ?? false}
                          onChange={(e) => setSurvey(prev => ({ ...prev, settings: { ...prev.settings, requireApprovalWorkflow: e.target.checked } }))}
                          className="rounded accent-rose-600 focus:ring-0 cursor-pointer"
                        />
                        <span>กำหนดให้ต้องผ่านการตรวจทานและอนุมัติผล</span>
                      </label>
                    </div>
                  </div>
                )}
              </div>

              {/* SurveyKing Enterprise: Paging & Quota Control */}
              <div className="space-y-3 pt-3 border-t border-[var(--border-light)]">
                <div className="flex items-center gap-2">
                  <div className="p-1.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)]">
                    <Layers className="w-4 h-4" />
                  </div>
                  <div>
                    <h4 className="text-xs font-semibold text-[var(--text-primary)]">
                      การควบคุมโควตาและการแบ่งหน้า (SurveyKing Controls)
                    </h4>
                    <p className="text-[10px] text-[var(--text-muted)]">
                      การแบ่งหน้าแบบ Wizard และจำกัดจำนวนคำตอบที่รับได้สูงสุด
                    </p>
                  </div>
                </div>

                <div className="p-3.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-xs font-semibold text-[var(--text-primary)] block">
                        เปิดใช้งานระบบแบ่งหน้า (Multi-page Paging Wizard)
                      </span>
                      <span className="text-[10px] text-[var(--text-muted)]">
                        แบ่งคำถามเป็นทีละหน้าพร้อมปุ่ม "ถัดไป" และ "ย้อนกลับ"
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={survey.settings.enablePaging ?? false}
                      onChange={(e) => setSurvey(prev => ({ ...prev, settings: { ...prev.settings, enablePaging: e.target.checked } }))}
                      className="w-4 h-4 rounded accent-[var(--primary-color)] focus:ring-0 cursor-pointer"
                    />
                  </div>

                  {survey.settings.enablePaging && (
                    <div className="pt-2 border-t border-[var(--border-light)] flex items-center justify-between">
                      <span className="text-xs text-[var(--text-secondary)]">จำนวนคำถามต่อหน้า:</span>
                      <input
                        type="number"
                        min={1}
                        max={20}
                        value={survey.settings.questionsPerPage ?? 3}
                        onChange={(e) => setSurvey(prev => ({ ...prev, settings: { ...prev.settings, questionsPerPage: Number(e.target.value) } }))}
                        className="w-16 px-2 py-1 rounded-lg bg-[var(--bg-card)] border border-[var(--border-light)] text-center font-mono tabular-nums font-semibold text-xs outline-none focus:border-[var(--border-strong)]"
                      />
                    </div>
                  )}

                  <div className="pt-2 border-t border-[var(--border-light)] space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-[var(--text-primary)]">
                        จำกัดจำนวนคำตอบสูงสุด (Response Quota):
                      </span>
                      <input
                        type="number"
                        min={0}
                        placeholder="ไม่จำกัด"
                        value={survey.settings.maxResponses ?? ''}
                        onChange={(e) => setSurvey(prev => ({
                          ...prev,
                          settings: { ...prev.settings, maxResponses: e.target.value ? Number(e.target.value) : undefined }
                        }))}
                        className="w-24 px-2 py-1 rounded-lg bg-[var(--bg-card)] border border-[var(--border-light)] text-center font-mono tabular-nums font-semibold text-xs outline-none focus:border-[var(--border-strong)]"
                      />
                    </div>
                    {survey.settings.maxResponses && survey.settings.maxResponses > 0 && (
                      <input
                        type="text"
                        value={survey.settings.quotaReachedMessage || ''}
                        onChange={(e) => setSurvey(prev => ({ ...prev, settings: { ...prev.settings, quotaReachedMessage: e.target.value } }))}
                        placeholder="ข้อความเมื่อเต็มโควตา เช่น ขออภัย ฟอร์มนี้ได้รับคำตอบครบตามจำนวนแล้ว"
                        className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-light)] text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                      />
                    )}
                  </div>
                </div>
              </div>

              {/* Thank You Screen Customizer */}
              <div className="space-y-3 pt-2 border-t border-[var(--border-light)]">
                <label className="text-xs font-semibold text-[var(--text-primary)] block">
                  ข้อความขอบคุณหลังส่งแบบสำรวจ (Thank You Page)
                </label>
                <input
                  type="text"
                  value={survey.settings.thankYouTitle}
                  onChange={(e) => setSurvey(prev => ({ ...prev, settings: { ...prev.settings, thankYouTitle: e.target.value } }))}
                  className="w-full bg-[var(--bg-secondary)] border border-[var(--border-light)] rounded-lg px-3 py-2 text-xs font-semibold text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                  placeholder="หัวข้อขอบคุณ..."
                />
                <textarea
                  rows={2}
                  value={survey.settings.thankYouMessage}
                  onChange={(e) => setSurvey(prev => ({ ...prev, settings: { ...prev.settings, thankYouMessage: e.target.value } }))}
                  className="w-full bg-[var(--bg-secondary)] border border-[var(--border-light)] rounded-lg p-3 text-xs text-[var(--text-secondary)] outline-none resize-none focus:border-[var(--border-strong)]"
                  placeholder="ข้อความชี้แจงเพิ่มเติม..."
                />
              </div>
            </div>
          )}

          {/* Logic Flow Map Tab */}
          {activePanelTab === 'logic' && (
            <div className="h-full flex flex-col">
              <SurveyLogicFlowMap
                questions={survey.questions}
                onOpenLogicModal={(q) => setLogicModalQuestion(q)}
                onSelectQuestion={(id) => {
                  setActiveQuestionId(id);
                  setActivePanelTab('questions');
                }}
              />
            </div>
          )}
        </div>

        {/* Right Inspector: Question Properties */}
        {activeQuestion && activePanelTab === 'questions' && (
          <div className="w-full lg:w-72 bg-[var(--bg-card)] border-l border-[var(--border-light)] p-4 flex flex-col overflow-y-auto custom-scrollbar shrink-0">
            <div className="border-b border-[var(--border-light)] pb-2 mb-3">
              <h4 className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                <Settings className="w-4 h-4 text-[var(--text-secondary)]" />
                <span>คุณสมบัติคำถามข้อนี้</span>
              </h4>
            </div>

            <div className="space-y-4 text-xs">
              {/* Conditional Logic Inspector Box */}
              <div className="p-3.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                    <GitBranch className="w-4 h-4 text-[var(--text-secondary)]" />
                    <span>ตรรกะเงื่อนไข (Logic)</span>
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-[var(--bg-card)] border border-[var(--border-light)] text-[var(--text-primary)] text-[10px] font-mono tabular-nums font-semibold">
                    {activeQuestion.logicRules?.length || 0} กฎ
                  </span>
                </div>

                <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                  {activeQuestion.logicRules && activeQuestion.logicRules.length > 0
                    ? `มีการกำหนด ${activeQuestion.logicRules.length} เงื่อนไขตรรกะสำหรับการแสดง/ข้ามข้อ`
                    : 'กำหนดเงื่อนไขแสดง/ซ่อน หรือกระโดดข้ามข้อตามคำตอบของผู้ใช้งาน'}
                </p>

                <button
                  type="button"
                  onClick={() => setLogicModalQuestion(activeQuestion)}
                  className="w-full py-2 px-3 rounded-lg bg-[var(--primary-color)] hover:opacity-90 text-[var(--primary-foreground)] font-semibold text-xs flex items-center justify-center gap-1.5 transition-opacity cursor-pointer whitespace-nowrap shrink-0"
                >
                  <GitBranch className="w-3.5 h-3.5" />
                  <span>{activeQuestion.logicRules && activeQuestion.logicRules.length > 0 ? 'จัดการกฎตรรกะข้อนี้' : '+ เพิ่มตรรกะเงื่อนไข'}</span>
                </button>
              </div>

              {/* Required Toggle */}
              <div className="p-3 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] flex items-center justify-between">
                <div>
                  <span className="font-semibold text-[var(--text-primary)] block">จำเป็นต้องตอบ</span>
                  <span className="text-[10px] text-[var(--text-muted)] block">บังคับกรอกก่อนส่ง</span>
                </div>
                <input
                  type="checkbox"
                  checked={activeQuestion.required}
                  onChange={(e) => handleUpdateQuestion(activeQuestion.id, { required: e.target.checked })}
                  className="w-4 h-4 rounded accent-[var(--primary-color)] focus:ring-0 cursor-pointer"
                />
              </div>

              {/* Allow other option */}
              {(activeQuestion.type === 'single_choice' || activeQuestion.type === 'multiple_choice') && (
                <div className="p-3 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] flex items-center justify-between">
                  <div>
                    <span className="font-semibold text-[var(--text-primary)] block">ตัวเลือก "อื่นๆ"</span>
                    <span className="text-[10px] text-[var(--text-muted)] block">ให้ผู้ตอบพิมพ์ระบุเอง</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={activeQuestion.allowOther || false}
                    onChange={(e) => handleUpdateQuestion(activeQuestion.id, { allowOther: e.target.checked })}
                    className="w-4 h-4 rounded accent-[var(--primary-color)] focus:ring-0 cursor-pointer"
                  />
                </div>
              )}

              {/* Star Rating scale */}
              {activeQuestion.type === 'rating_stars' && (
                <div className="space-y-1.5">
                  <label className="font-semibold text-[var(--text-primary)] block">ระดับคะแนนดาวสูงสุด</label>
                  <select
                    value={activeQuestion.maxScore || 5}
                    onChange={(e) => handleUpdateQuestion(activeQuestion.id, { maxScore: Number(e.target.value) })}
                    className="w-full bg-[var(--bg-secondary)] border border-[var(--border-light)] rounded-lg px-3 py-2 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                  >
                    <option value={5}>5 ดาว (มาตรฐาน)</option>
                    <option value={10}>10 ดาว (ละเอียด)</option>
                  </select>
                </div>
              )}

              {/* Slider scale */}
              {activeQuestion.type === 'slider_score' && (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[10px] text-[var(--text-muted)] block">ต่ำสุด</label>
                      <input
                        type="number"
                        value={activeQuestion.minScore || 0}
                        onChange={(e) => handleUpdateQuestion(activeQuestion.id, { minScore: Number(e.target.value) })}
                        className="w-full bg-[var(--bg-secondary)] border border-[var(--border-light)] rounded-lg p-1.5 text-xs font-mono tabular-nums text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-[var(--text-muted)] block">สูงสุด</label>
                      <input
                        type="number"
                        value={activeQuestion.maxScore || 10}
                        onChange={(e) => handleUpdateQuestion(activeQuestion.id, { maxScore: Number(e.target.value) })}
                        className="w-full bg-[var(--bg-secondary)] border border-[var(--border-light)] rounded-lg p-1.5 text-xs font-mono tabular-nums text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Toast feedback when saved to question bank */}
      {savedToBankToast && (
        <div className="fixed bottom-6 right-6 z-50 px-4 py-3 rounded-lg bg-[var(--bg-card)] text-[var(--text-primary)] border border-[var(--border-medium)] flex items-center gap-2.5 text-xs font-semibold animate-in fade-in slide-in-from-bottom-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-500" />
          <span>{savedToBankToast}</span>
        </div>
      )}

      {/* Conditional Logic Modal */}
      {logicModalQuestion && (
        <SurveyLogicModal
          question={logicModalQuestion}
          allQuestions={survey.questions}
          onClose={() => setLogicModalQuestion(null)}
          onSaveRules={(qId, rules) => {
            handleSaveLogicRules(qId, rules);
            setLogicModalQuestion(null);
          }}
        />
      )}

      {/* Respondent Preview Modal */}
      {showPreviewModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-3 sm:p-6 overflow-y-auto">
          <div className="relative w-full max-w-4xl max-h-[92vh] bg-[var(--bg-base)] rounded-[10px] overflow-hidden flex flex-col border border-[var(--border-medium)]">
            <div className="p-4 bg-[var(--bg-card)] border-b border-[var(--border-light)] flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)]">
                  <Eye className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-semibold text-sm text-[var(--text-primary)]">
                    ตัวอย่างแบบสำรวจสำหรับผู้ตอบ (Respondent Preview)
                  </h3>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    ทดสอบมุมมองและตรรกะการตอบแบบสำรวจจริง
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowPreviewModal(false)}
                className="p-2 text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 sm:p-6">
              <SurveyRespondentPortal
                survey={survey}
                onClose={() => setShowPreviewModal(false)}
                isReadonlyPreview={true}
              />
            </div>
          </div>
        </div>
      )}
      {/* Question Bank Picker Modal */}
      {showQuestionBankModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-4xl max-h-[88vh] bg-[var(--vc-surface)] border border-[var(--vc-border-strong)] rounded-[12px] overflow-hidden flex flex-col">
            <div className="px-5 py-4 border-b border-[var(--vc-border)] flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-sm font-semibold text-[var(--vc-text)]">ดึงข้อคำถามจากคลังกลาง (Question Bank)</h3>
                <p className="text-xs text-[var(--vc-text-muted)] mt-0.5">เลือกข้อคำถามหรือข้อสอบมาตรฐานเพื่อนำเข้าสู่แบบสำรวจนี้</p>
              </div>
              <button
                type="button"
                onClick={() => setShowQuestionBankModal(false)}
                className="p-1.5 rounded-[6px] text-[var(--vc-text-muted)] hover:text-[var(--vc-text)] hover:bg-[var(--vc-surface-subtle)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto flex-1 bg-[var(--vc-bg)]">
              <SurveyQuestionBankView
                mode="picker"
                onImportSelected={(qs) => handleImportFromBank(qs)}
                onClosePicker={() => setShowQuestionBankModal(false)}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
