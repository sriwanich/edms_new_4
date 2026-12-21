import React from 'react';
import {
  BarChart3,
  Share2,
  Edit3,
  Copy,
  Trash2,
  FileText,
  ArrowUpRight,
  PauseCircle,
  PlayCircle,
  Archive,
} from 'lucide-react';
import { Survey } from '../../types/survey';
import { formatThaiDateShort } from '../../types';

interface SurveyCardProps {
  survey: Survey;
  onEdit: (survey: Survey) => void;
  onAnalytics: (survey: Survey) => void;
  onShare: (survey: Survey) => void;
  onPreview: (survey: Survey) => void;
  onDuplicate: (survey: Survey) => void;
  onDelete: (survey: Survey) => void;
  onStatusChange: (survey: Survey, newStatus: 'draft' | 'published' | 'paused' | 'archived') => void;
  canEdit?: boolean;
}

const CATEGORY_LABELS: Record<string, string> = {
  rsvp_acknowledgment: 'แบบตอบรับ',
  satisfaction: 'ความพึงพอใจ (ก.พ.ร.)',
  disaster_readiness: 'ความพร้อมรับมือภัย',
  training: 'ฝึกอบรม / ฝึกซ้อม',
  assessment: 'การประเมินผล',
  public_feedback: 'รับฟังความคิดเห็น',
};

export const SurveyCard: React.FC<SurveyCardProps> = ({
  survey,
  onEdit,
  onAnalytics,
  onShare,
  onPreview,
  onDuplicate,
  onDelete,
  onStatusChange,
  canEdit = true,
}) => {
  const status = survey.settings?.status || 'draft';
  const isPublished = status === 'published';
  const isPaused = status === 'paused';
  const isArchived = status === 'archived';

  const statusMeta = isPublished
    ? { label: 'เปิดรับคำตอบ', dotClass: 'bg-emerald-500', textClass: 'text-[var(--vc-text-secondary)]' }
    : isPaused
    ? { label: 'พักรับคำตอบ', dotClass: 'bg-amber-500', textClass: 'text-[var(--vc-text-secondary)]' }
    : isArchived
    ? { label: 'จัดเก็บแล้ว', dotClass: 'bg-zinc-400', textClass: 'text-[var(--vc-text-muted)]' }
    : { label: 'แบบร่าง', dotClass: 'bg-zinc-400', textClass: 'text-[var(--vc-text-muted)]' };

  const catLabel = survey.categoryLabel || CATEGORY_LABELS[survey.category] || 'ทั่วไป';
  const questionCount = (survey.questions || []).filter((q) => q.type !== 'section_header').length;
  const viewCount = Number(survey.viewCount || 0);
  const responseCount = Number(survey.responseCount || 0);
  const completionRate = viewCount > 0 ? Math.min(100, Math.round((responseCount / viewCount) * 100)) : 0;

  return (
    <article className="group bg-[var(--vc-surface)] border border-[var(--vc-border)] hover:border-[var(--vc-border-strong)] rounded-[12px] overflow-hidden flex flex-col transition-colors duration-150">
      {/* Card Header */}
      <div className="p-5 flex-1 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2 text-[11px] font-medium">
          <div className="flex items-center gap-1.5 text-[var(--vc-text-muted)] min-w-0">
            <span className="truncate">{catLabel}</span>
            {survey.settings?.linkedDocNumber && (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 font-mono tabular-nums text-[var(--vc-text-secondary)] truncate">
                  <FileText className="w-3 h-3 shrink-0" aria-hidden="true" />
                  <span className="truncate">{survey.settings.linkedDocNumber}</span>
                </span>
              </>
            )}
          </div>

          <span className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${statusMeta.textClass}`}>
            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${statusMeta.dotClass}`} aria-hidden="true" />
            <span>{statusMeta.label}</span>
          </span>
        </div>

        <div className="space-y-1.5">
          <h3
            onClick={() => onPreview(survey)}
            className="text-[15px] font-semibold tracking-tight leading-snug text-[var(--vc-text)] hover:underline cursor-pointer line-clamp-2"
          >
            {survey.title}
          </h3>
          <p className="text-xs text-[var(--vc-text-muted)] leading-relaxed line-clamp-2">
            {survey.description || 'ไม่มีคำอธิบายเพิ่มเติม'}
          </p>
        </div>

        <div className="mt-auto pt-2 flex items-center justify-between gap-2 text-[11px] text-[var(--vc-text-muted)]">
          <span className="truncate">{survey.department || 'สำนักงาน ปภ. จังหวัดระยอง'}</span>
          <span className="font-mono tabular-nums whitespace-nowrap shrink-0">
            {formatThaiDateShort(survey.createdAt)}
          </span>
        </div>
      </div>

      {/* Hairline Metrics Strip */}
      <div className="grid grid-cols-3 border-t border-[var(--vc-border)] bg-[var(--vc-surface-subtle)]">
        <div className="py-2.5 px-2 border-r border-[var(--vc-border)] flex flex-col items-center justify-center text-center">
          <span className="text-sm font-semibold font-mono tabular-nums text-[var(--vc-text)] leading-tight">
            {questionCount.toLocaleString('th-TH')}
          </span>
          <span className="text-[11px] text-[var(--vc-text-muted)] mt-0.5">คำถาม</span>
        </div>
        <div className="py-2.5 px-2 border-r border-[var(--vc-border)] flex flex-col items-center justify-center text-center">
          <span className="text-sm font-semibold font-mono tabular-nums text-[var(--vc-text)] leading-tight">
            {responseCount.toLocaleString('th-TH')}
          </span>
          <span className="text-[11px] text-[var(--vc-text-muted)] mt-0.5">ผู้ตอบ</span>
        </div>
        <div className="py-2.5 px-2 flex flex-col items-center justify-center text-center">
          <span className="text-sm font-semibold font-mono tabular-nums text-[var(--vc-text)] leading-tight">
            {completionRate}%
          </span>
          <span className="text-[11px] text-[var(--vc-text-muted)] mt-0.5">
            ตอบกลับ ({viewCount.toLocaleString('th-TH')})
          </span>
        </div>
      </div>

      {/* Card Footer Toolbar */}
      <div className="px-3 py-2.5 border-t border-[var(--vc-border)] bg-[var(--vc-surface)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-0.5">
          {canEdit && (
            <button
              type="button"
              onClick={() => onEdit(survey)}
              className="p-1.5 rounded-[6px] text-[var(--vc-text-muted)] hover:text-[var(--vc-text)] hover:bg-[var(--vc-surface-hover)] transition-colors cursor-pointer"
              title="แก้ไขแบบสำรวจ"
              aria-label="แก้ไขแบบสำรวจ"
            >
              <Edit3 className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => onAnalytics(survey)}
            className="p-1.5 rounded-[6px] text-[var(--vc-text-muted)] hover:text-[var(--vc-text)] hover:bg-[var(--vc-surface-hover)] transition-colors cursor-pointer"
            title="ดูสถิติและรายงานผล"
            aria-label="ดูสถิติและรายงานผล"
          >
            <BarChart3 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onShare(survey)}
            className="p-1.5 rounded-[6px] text-[var(--vc-text-muted)] hover:text-[var(--vc-text)] hover:bg-[var(--vc-surface-hover)] transition-colors cursor-pointer"
            title="แชร์ลิงก์และ QR Code"
            aria-label="แชร์ลิงก์และ QR Code"
          >
            <Share2 className="w-3.5 h-3.5" />
          </button>
          {canEdit && (
            <button
              type="button"
              onClick={() =>
                onStatusChange(
                  survey,
                  isPublished ? 'paused' : isArchived ? 'draft' : 'published'
                )
              }
              className="p-1.5 rounded-[6px] text-[var(--vc-text-muted)] hover:text-[var(--vc-text)] hover:bg-[var(--vc-surface-hover)] transition-colors cursor-pointer"
              title={
                isPublished
                  ? 'พักรับคำตอบชั่วคราว'
                  : isArchived
                  ? 'นำกลับเป็นแบบร่าง'
                  : 'เปิดเผยแพร่รับคำตอบ'
              }
              aria-label={isPublished ? 'พักรับคำตอบ' : 'เปิดเผยแพร่'}
            >
              {isPublished ? (
                <PauseCircle className="w-3.5 h-3.5" />
              ) : isArchived ? (
                <Archive className="w-3.5 h-3.5" />
              ) : (
                <PlayCircle className="w-3.5 h-3.5" />
              )}
            </button>
          )}
          {canEdit && (
            <button
              type="button"
              onClick={() => onDuplicate(survey)}
              className="p-1.5 rounded-[6px] text-[var(--vc-text-muted)] hover:text-[var(--vc-text)] hover:bg-[var(--vc-surface-hover)] transition-colors cursor-pointer"
              title="คัดลอกแบบสำรวจ"
              aria-label="คัดลอกแบบสำรวจ"
            >
              <Copy className="w-3.5 h-3.5" />
            </button>
          )}
          {canEdit && (
            <button
              type="button"
              onClick={() => onDelete(survey)}
              className="p-1.5 rounded-[6px] text-[var(--vc-text-muted)] hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
              title="ลบแบบสำรวจ"
              aria-label="ลบแบบสำรวจ"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => onPreview(survey)}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[7px] bg-[var(--vc-primary-bg)] hover:bg-[var(--vc-primary-hover)] text-[var(--vc-primary-text)] text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer"
        >
          <span>เปิดตอบ</span>
          <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>
    </article>
  );
};
