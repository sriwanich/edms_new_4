import React, { useState, useEffect } from 'react';
import {
  ClipboardCheck,
  CheckSquare,
  BarChart3,
  ShieldAlert,
  GraduationCap,
  Award,
  MessageSquare,
  Database,
  Plus,
} from 'lucide-react';
import { SurveyManagementView } from './views/SurveyManagementView';
import { SurveyQuestionBankView } from './survey/SurveyQuestionBankView';

const SURVEY_NAV_ITEMS = [
  { id: 'all', label: 'ทั้งหมด', icon: ClipboardCheck },
  { id: 'rsvp_acknowledgment', label: 'แบบตอบรับ', icon: CheckSquare },
  { id: 'satisfaction', label: 'ความพึงพอใจ', icon: BarChart3 },
  { id: 'disaster_readiness', label: 'ความพร้อมรับมือภัย', icon: ShieldAlert },
  { id: 'training', label: 'ฝึกอบรม', icon: GraduationCap },
  { id: 'assessment', label: 'ประเมินผล', icon: Award },
  { id: 'public_feedback', label: 'รับฟังความคิดเห็น', icon: MessageSquare },
  { id: 'question_bank', label: 'คลังข้อคำถาม', icon: Database },
];

export default function SurveysModuleShell({ user }: { user: any }) {
  const [activeCategory, setActiveCategory] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('view') === 'bank') return 'question_bank';
      const cat = params.get('cat');
      if (cat && SURVEY_NAV_ITEMS.some((n) => n.id === cat)) return cat;
    }
    return 'all';
  });

  const [createTrigger, setCreateTrigger] = useState<number>(() => {
    if (typeof window !== 'undefined') {
      return new URLSearchParams(window.location.search).get('action') === 'create' ? 1 : 0;
    }
    return 0;
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const url = new URL(window.location.href);
      if (activeCategory === 'question_bank') {
        url.searchParams.set('view', 'bank');
        url.searchParams.delete('cat');
      } else {
        url.searchParams.delete('view');
        if (activeCategory === 'all') {
          url.searchParams.delete('cat');
        } else {
          url.searchParams.set('cat', activeCategory);
        }
      }
      url.searchParams.delete('action');
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
      window.dispatchEvent(new CustomEvent('surveys:catChange', { detail: { cat: activeCategory } }));
    } catch {}
  }, [activeCategory]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleExternalNav = (e: Event) => {
      const detail = (e as CustomEvent<{ cat?: string; action?: string }>).detail || {};
      if (detail.action === 'create') {
        setActiveCategory('all');
        setCreateTrigger((n) => n + 1);
      }
      if (detail.cat && SURVEY_NAV_ITEMS.some((n) => n.id === detail.cat)) {
        setActiveCategory(detail.cat);
      }
    };
    const handlePopState = () => {
      const params = new URLSearchParams(window.location.search);
      if (params.get('view') === 'bank') {
        setActiveCategory('question_bank');
        return;
      }
      const cat = params.get('cat');
      setActiveCategory(cat && SURVEY_NAV_ITEMS.some((n) => n.id === cat) ? cat : 'all');
      if (params.get('action') === 'create') {
        setCreateTrigger((n) => n + 1);
      }
    };
    window.addEventListener('surveys:navigate', handleExternalNav);
    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('surveys:navigate', handleExternalNav);
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  return (
    <div className="flex-1 w-full bg-[var(--vc-bg)] text-[var(--vc-text)] font-sans flex flex-col relative selection:bg-[var(--vc-primary-bg)] selection:text-[var(--vc-primary-text)]">
      <section aria-label="พื้นที่ทำงานระบบแบบสำรวจและประเมินผล" className="flex-1 flex flex-col min-w-0 bg-[var(--vc-bg)]">
        {/* Unified Horizontal Module Sub-Nav Strip */}
        <nav className="subsystem-subnav" aria-label="เมนูย่อยแบบสำรวจและประเมินผล">
          <div className="subsystem-subnav-label">
            <ClipboardCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>แบบสำรวจและประเมินผล</span>
          </div>

          <div className="subsystem-subnav-links">
            {SURVEY_NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeCategory === item.id;
              return (
                <a
                  key={item.id}
                  href={
                    item.id === 'all'
                      ? '/surveys'
                      : item.id === 'question_bank'
                      ? '?view=bank'
                      : `?cat=${item.id}`
                  }
                  onClick={(e) => {
                    e.preventDefault();
                    setActiveCategory(item.id);
                  }}
                  aria-current={isActive ? 'page' : undefined}
                  className={`subsystem-subnav-link${isActive ? ' active' : ''}`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{item.label}</span>
                </a>
              );
            })}
          </div>

          <div className="subsystem-subnav-actions">
            <button
              type="button"
              onClick={() => {
                if (activeCategory === 'question_bank') setActiveCategory('all');
                setCreateTrigger((n) => n + 1);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[7px] bg-[var(--vc-primary-bg)] text-[var(--vc-primary-text)] hover:bg-[var(--vc-primary-hover)] text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              title="สร้างแบบสำรวจหรือแบบประเมินผลใหม่"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>สร้างแบบสำรวจ</span>
            </button>
          </div>
        </nav>

        <div className="flex-1 flex flex-col">
          <div className="flex-1 w-full px-4 py-5 sm:px-6 sm:py-6 lg:px-8">
            <div className="max-w-[1320px] w-full mx-auto">
              {activeCategory === 'question_bank' ? (
                <SurveyQuestionBankView mode="page" />
              ) : (
                <SurveyManagementView
                  user={user}
                  documents={[]}
                  hasPermission={() => true}
                  externalCategory={activeCategory}
                  onCategoryChange={setActiveCategory}
                  openCreateSignal={createTrigger}
                />
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
