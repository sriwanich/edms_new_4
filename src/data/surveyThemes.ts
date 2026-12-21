import { SurveyThemeConfig } from '../types/survey';

export interface SurveyThemePreset {
  id: string;
  name: string;
  description: string;
  icon: string;
  previewGradient?: string;
  badgeText?: string;
  config: SurveyThemeConfig;
}

export const SURVEY_THEME_PRESETS: SurveyThemePreset[] = [
  {
    id: 'ddpm-official',
    name: 'น้ำเงินราชการ (ปภ.)',
    description: 'โทนสีทางการของสำนักงานป้องกันและบรรเทาสาธารณภัย',
    icon: 'Shield',
    previewGradient: 'linear-gradient(135deg, #1e3a8a 0%, #0284c7 100%)',
    badgeText: 'ทางการ',
    config: {
      presetId: 'ddpm-official',
      primaryColor: '#1e3a8a',
      accentColor: '#ea580c',
      backgroundColor: '#f8fafc',
      cardBackgroundColor: '#ffffff',
      textColor: '#0f172a',
      mutedTextColor: '#475569',
      fontFamily: 'anuphan',
      borderRadius: 'xl',
      cardShadow: 'md',
      headerStyle: 'gradient',
      showOrgBadge: true,
      showProgressBar: true,
      showQuestionNumbers: true,
    },
  },
  {
    id: 'alert-orange',
    name: 'ส้มเตือนภัย',
    description: 'โดดเด่น ชัดเจน เหมาะกับแบบสำรวจสถานการณ์ฉุกเฉิน',
    icon: 'AlertTriangle',
    previewGradient: 'linear-gradient(135deg, #ea580c 0%, #f59e0b 100%)',
    badgeText: 'ฉุกเฉิน',
    config: {
      presetId: 'alert-orange',
      primaryColor: '#ea580c',
      accentColor: '#f59e0b',
      backgroundColor: '#fff7ed',
      cardBackgroundColor: '#ffffff',
      textColor: '#1c1917',
      mutedTextColor: '#57534e',
      fontFamily: 'anuphan',
      borderRadius: 'xl',
      cardShadow: 'md',
      headerStyle: 'solid',
      showOrgBadge: true,
      showProgressBar: true,
      showQuestionNumbers: true,
    },
  },
  {
    id: 'rayong-ocean',
    name: 'ฟ้าครามระยอง',
    description: 'โทนสีทะเลสะอาดตา ทันสมัย',
    icon: 'Waves',
    previewGradient: 'linear-gradient(135deg, #0284c7 0%, #06b6d4 100%)',
    badgeText: 'ทันสมัย',
    config: {
      presetId: 'rayong-ocean',
      primaryColor: '#0284c7',
      accentColor: '#06b6d4',
      backgroundColor: '#f0f9ff',
      cardBackgroundColor: '#ffffff',
      textColor: '#0f172a',
      mutedTextColor: '#475569',
      fontFamily: 'anuphan',
      borderRadius: 'xl',
      cardShadow: 'sm',
      headerStyle: 'gradient',
      showOrgBadge: true,
      showProgressBar: true,
      showQuestionNumbers: true,
    },
  },
  {
    id: 'emerald-clean',
    name: 'เขียวเอเมอรัลด์',
    description: 'สบายตา เป็นมิตร เหมาะกับแบบประเมินทั่วไป',
    icon: 'Leaf',
    previewGradient: 'linear-gradient(135deg, #047857 0%, #10b981 100%)',
    badgeText: 'เป็นมิตร',
    config: {
      presetId: 'emerald-clean',
      primaryColor: '#047857',
      accentColor: '#10b981',
      backgroundColor: '#ecfdf5',
      cardBackgroundColor: '#ffffff',
      textColor: '#064e3b',
      mutedTextColor: '#475569',
      fontFamily: 'anuphan',
      borderRadius: 'xl',
      cardShadow: 'sm',
      headerStyle: 'solid',
      showOrgBadge: true,
      showProgressBar: true,
      showQuestionNumbers: true,
    },
  },
];

export function getMergedThemeConfig(
  themeConfig?: SurveyThemeConfig | null,
  fallbackColor?: string
): Required<Pick<
  SurveyThemeConfig,
  | 'presetId'
  | 'primaryColor'
  | 'accentColor'
  | 'backgroundColor'
  | 'cardBackgroundColor'
  | 'textColor'
  | 'mutedTextColor'
  | 'fontFamily'
  | 'borderRadius'
  | 'cardShadow'
  | 'headerStyle'
  | 'showOrgBadge'
  | 'showProgressBar'
  | 'showQuestionNumbers'
>> & SurveyThemeConfig {
  const base = SURVEY_THEME_PRESETS[0].config;
  const presetMatch = themeConfig?.presetId
    ? SURVEY_THEME_PRESETS.find((p) => p.id === themeConfig.presetId)?.config
    : undefined;
  const merged = {
    ...base,
    ...(presetMatch || {}),
    ...(themeConfig || {}),
  };
  return {
    ...merged,
    presetId: merged.presetId || 'ddpm-official',
    primaryColor: merged.primaryColor || fallbackColor || base.primaryColor || '#1e3a8a',
    accentColor: merged.accentColor || base.accentColor || '#ea580c',
    backgroundColor: merged.backgroundColor || base.backgroundColor || '#f8fafc',
    cardBackgroundColor: merged.cardBackgroundColor || base.cardBackgroundColor || '#ffffff',
    textColor: merged.textColor || base.textColor || '#0f172a',
    mutedTextColor: merged.mutedTextColor || base.mutedTextColor || '#475569',
    fontFamily: merged.fontFamily || 'anuphan',
    borderRadius: merged.borderRadius || 'xl',
    cardShadow: merged.cardShadow || 'md',
    headerStyle: merged.headerStyle || 'gradient',
    showOrgBadge: merged.showOrgBadge ?? true,
    showProgressBar: merged.showProgressBar ?? true,
    showQuestionNumbers: merged.showQuestionNumbers ?? true,
  };
}

export function getFontFamilyClass(fontFamily?: string): string {
  switch (fontFamily) {
    case 'sarabun':
      return 'font-[Sarabun,sans-serif]';
    case 'mono':
      return 'font-mono';
    default:
      return 'font-sans';
  }
}

export function getBorderRadiusClass(radius?: string): string {
  switch (radius) {
    case 'none':
      return 'rounded-none';
    case 'sm':
      return 'rounded-sm';
    case 'md':
      return 'rounded-md';
    case 'lg':
      return 'rounded-lg';
    case '2xl':
      return 'rounded-2xl';
    default:
      return 'rounded-xl';
  }
}

export function getCardShadowClass(shadow?: string): string {
  switch (shadow) {
    case 'none':
      return 'shadow-none';
    case 'sm':
      return 'shadow-sm';
    case 'lg':
      return 'shadow-lg';
    case 'xl':
      return 'shadow-xl';
    default:
      return 'shadow-md';
  }
}
