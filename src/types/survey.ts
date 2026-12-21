export type SurveyQuestionType =
  | 'short_text'
  | 'long_text'
  | 'text_short'
  | 'text_long'
  | 'paragraph'
  | 'single_choice'
  | 'multiple_choice'
  | 'dropdown'
  | 'cascading_dropdown'
  | 'rating'
  | 'rating_stars'
  | 'slider_score'
  | 'ranking'
  | 'likert'
  | 'nps'
  | 'matrix'
  | 'matrix_rating'
  | 'date'
  | 'date_time'
  | 'time'
  | 'number'
  | 'email'
  | 'phone'
  | 'contact_info'
  | 'rsvp_status'
  | 'file_upload'
  | 'signature'
  | 'section_header'
  | 'yes_no';

export interface SurveyOption {
  id: string;
  text: string;
  label?: string;
  value?: string | number;
  score?: number;
  isOther?: boolean;
  imageUrl?: string;
  jumpToSectionId?: string;
  jumpToQuestionId?: string;
  children?: SurveyOption[];
}

export interface SurveyMatrixRow {
  id: string;
  label?: string;
  text?: string;
}

export interface SurveyMatrixCol {
  id: string;
  label?: string;
  text?: string;
  value?: number | string;
  score?: number;
}

export type SurveyLogicOperator =
  | 'equals'
  | 'not_equals'
  | 'contains'
  | 'not_contains'
  | 'greater_than'
  | 'less_than'
  | 'greater_or_equal'
  | 'less_or_equal'
  | 'greater_than_or_equal'
  | 'less_than_or_equal'
  | 'is_empty'
  | 'is_not_empty'
  | 'is_answered'
  | 'in'
  | 'not_in';

export type SurveyLogicAction =
  | 'show'
  | 'hide'
  | 'skip_to'
  | 'jump_to_question'
  | 'jump_to_end'
  | 'require'
  | 'end_survey';

export interface SurveyLogicCondition {
  id: string;
  triggerQuestionId: string;
  operator: SurveyLogicOperator;
  triggerValue: any;
}

export interface SurveyLogicRule {
  id: string;
  name?: string;
  action: SurveyLogicAction;
  conditionMatch?: 'all' | 'any';
  conditions: SurveyLogicCondition[];
  targetQuestionId?: string;
  targetSectionId?: string;
  triggerQuestionId?: string;
  operator?: SurveyLogicOperator;
  triggerValue?: any;
}

export interface SurveyQuestion {
  id: string;
  type: SurveyQuestionType;
  title: string;
  description?: string;
  placeholder?: string;
  required?: boolean;
  order?: number;
  section?: string;
  options?: SurveyOption[];
  matrixRows?: SurveyMatrixRow[];
  matrixCols?: SurveyMatrixCol[];
  ratingMax?: number;
  ratingStyle?: 'star' | 'heart' | 'thumb' | 'number' | 'emoji';
  npsMinLabel?: string;
  npsMaxLabel?: string;
  min?: number;
  max?: number;
  minLabel?: string;
  maxLabel?: string;
  allowOther?: boolean;
  shuffleOptions?: boolean;
  defaultValue?: any;
  validation?: Record<string, any>;
  logicRules?: SurveyLogicRule[];
  [key: string]: any;
}

export interface SurveyThemeConfig {
  presetId?: string;
  primaryColor?: string;
  accentColor?: string;
  backgroundColor?: string;
  cardBackgroundColor?: string;
  textColor?: string;
  mutedTextColor?: string;
  fontFamily?: 'anuphan' | 'sarabun' | 'kanit' | 'prompt' | 'sans' | string;
  borderRadius?: 'none' | 'sm' | 'md' | 'lg' | 'xl' | '2xl' | string;
  cardShadow?: 'none' | 'sm' | 'md' | 'lg' | 'xl' | string;
  headerStyle?: 'solid' | 'gradient' | 'minimal' | 'banner' | 'split' | string;
  headerBannerUrl?: string;
  backgroundImageUrl?: string;
  backgroundPattern?: string;
  showOrgBadge?: boolean;
  showProgressBar?: boolean;
  showQuestionNumbers?: boolean;
  showEstimatedTime?: boolean;
  darkMode?: boolean;
  [key: string]: any;
}

export interface SurveySettings {
  status?: 'draft' | 'published' | 'paused' | 'closed' | 'archived';
  themeColor?: string;
  themeConfig?: SurveyThemeConfig;
  headerLogoType?: 'ddpm' | 'garuda' | 'rayong' | 'custom' | 'none' | string;
  customLogoUrl?: string;
  resolvedLogoUrl?: string;
  requireLogin?: boolean;
  allowAnonymous?: boolean;
  allowMultipleResponses?: boolean;
  collectRespondentInfo?: boolean;
  showProgressBar?: boolean;
  shuffleQuestions?: boolean;
  confirmMessage?: string;
  thankYouTitle?: string;
  thankYouMessage?: string;
  redirectUrl?: string;
  startDate?: string;
  endDate?: string;
  maxResponses?: number;
  quotaReachedMessage?: string;
  password?: string;
  isPasswordProtected?: boolean;
  hasPassword?: boolean;
  whitelistEnabled?: boolean;
  whitelistEntries?: string[];
  whitelistCount?: number;
  enablePracticeMode?: boolean;
  responseLimitPerUser?: number;
  allowEditAfterSubmit?: boolean;
  isOpen?: boolean;
  estimatedMinutes?: number;
  limitOneResponsePerDevice?: boolean;
  showSummaryToRespondents?: boolean;
  enablePaging?: boolean;
  questionsPerPage?: number;
  projectType?: 'survey' | 'exam' | '360_eval' | 'inspection' | string;
  isExamMode?: boolean;
  timeLimitMinutes?: number;
  passingScore?: number;
  showAnswerExplanation?: boolean;
  enableAntiCheating?: boolean;
  maxAllowedSwitches?: number;
  enableCertificate?: boolean;
  certificateTitle?: string;
  [key: string]: any;
}

export interface QuestionBankItem {
  id: string;
  title: string;
  description?: string;
  category: string;
  tags?: string[];
  type: SurveyQuestionType;
  required?: boolean;
  options?: SurveyOption[];
  matrixRows?: SurveyMatrixRow[];
  matrixCols?: SurveyMatrixCol[];
  ratingMax?: number;
  maxScore?: number;
  minScore?: number;
  correctAnswer?: string | string[];
  points?: number;
  explanation?: string;
  usageCount?: number;
  createdBy?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface Survey {
  id: string;
  title?: string;
  description?: string;
  category?: string;
  categoryLabel?: string;
  department?: string;
  creatorId?: string;
  creatorName?: string;
  status?: 'draft' | 'published' | 'paused' | 'closed' | 'archived';
  settings?: SurveySettings;
  questions?: SurveyQuestion[];
  viewCount?: number;
  responseCount?: number;
  createdAt?: string;
  updatedAt?: string;
  [key: string]: any;
}

export interface SurveyResponse {
  id: string;
  surveyId?: string;
  surveyTitle?: string;
  respondentName?: string;
  respondentDepartment?: string;
  respondentPosition?: string;
  respondentPhone?: string;
  respondentEmail?: string;
  respondentIp?: string;
  deviceInfo?: string;
  timeSpentSeconds?: number;
  totalScore?: number;
  answers?: Record<string, any>;
  reviewStatus?: 'pending' | 'approved' | 'rejected' | string;
  reviewerNote?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  screenSwitchCount?: number;
  isDisqualified?: boolean;
  disqualificationReason?: string;
  isPractice?: boolean;
  submittedAt?: string;
  createdAt?: string;
  [key: string]: any;
}
