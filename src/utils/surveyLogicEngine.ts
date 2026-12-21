import { SurveyLogicCondition, SurveyLogicRule, SurveyQuestion } from '../types/survey';

export function normalizeRule(rule: SurveyLogicRule): SurveyLogicRule {
  const conditions: SurveyLogicCondition[] =
    Array.isArray(rule.conditions) && rule.conditions.length > 0
      ? rule.conditions
      : rule.triggerQuestionId
        ? [
            {
              id: `cond_${rule.id || Date.now()}`,
              triggerQuestionId: rule.triggerQuestionId,
              operator: rule.operator || 'equals',
              triggerValue: rule.triggerValue ?? '',
            },
          ]
        : [];
  return {
    ...rule,
    id: rule.id || `rule_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    action: rule.action || 'show',
    conditionMatch: rule.conditionMatch || 'all',
    conditions,
  };
}

function evaluateCondition(cond: SurveyLogicCondition, answers: Record<string, any>): boolean {
  const raw = answers?.[cond.triggerQuestionId];
  const expected = cond.triggerValue;

  switch (cond.operator) {
    case 'is_empty':
      return raw === undefined || raw === null || raw === '' || (Array.isArray(raw) && raw.length === 0);
    case 'is_not_empty':
    case 'is_answered':
      return !(raw === undefined || raw === null || raw === '' || (Array.isArray(raw) && raw.length === 0));
    case 'equals':
      if (Array.isArray(raw)) return raw.includes(expected);
      return String(raw ?? '') === String(expected ?? '');
    case 'not_equals':
      if (Array.isArray(raw)) return !raw.includes(expected);
      return String(raw ?? '') !== String(expected ?? '');
    case 'contains':
      if (Array.isArray(raw)) return raw.some((v) => String(v).includes(String(expected ?? '')));
      return String(raw ?? '').toLowerCase().includes(String(expected ?? '').toLowerCase());
    case 'not_contains':
      if (Array.isArray(raw)) return !raw.some((v) => String(v).includes(String(expected ?? '')));
      return !String(raw ?? '').toLowerCase().includes(String(expected ?? '').toLowerCase());
    case 'greater_than':
      return Number(raw) > Number(expected);
    case 'less_than':
      return Number(raw) < Number(expected);
    case 'greater_or_equal':
    case 'greater_than_or_equal':
      return Number(raw) >= Number(expected);
    case 'less_or_equal':
    case 'less_than_or_equal':
      return Number(raw) <= Number(expected);
    case 'in': {
      const list = Array.isArray(expected) ? expected.map(String) : String(expected ?? '').split(',').map((s) => s.trim());
      return Array.isArray(raw) ? raw.some((v) => list.includes(String(v))) : list.includes(String(raw ?? ''));
    }
    case 'not_in': {
      const list = Array.isArray(expected) ? expected.map(String) : String(expected ?? '').split(',').map((s) => s.trim());
      return Array.isArray(raw) ? !raw.some((v) => list.includes(String(v))) : !list.includes(String(raw ?? ''));
    }
    default:
      return false;
  }
}

export interface EvaluatedQuestionState {
  visible: boolean;
  isVisible: boolean;
  required: boolean;
  isRequired: boolean;
  activeRules: SurveyLogicRule[];
  skipToQuestionId?: string;
  shouldEndSurvey?: boolean;
}

export function evaluateQuestionState(
  question: SurveyQuestion,
  _allQuestions: SurveyQuestion[],
  answers: Record<string, any>
): EvaluatedQuestionState {
  const rules = (question.logicRules || []).map(normalizeRule);
  if (rules.length === 0) {
    const req = Boolean(question.required);
    return {
      visible: true,
      isVisible: true,
      required: req,
      isRequired: req,
      activeRules: [],
    };
  }

  let hasShowRule = false;
  let showMatched = false;
  let visible = true;
  let required = Boolean(question.required);
  let skipToQuestionId: string | undefined;
  let shouldEndSurvey = false;
  const activeRules: SurveyLogicRule[] = [];

  for (const rule of rules) {
    if (rule.action === 'show') hasShowRule = true;
    if (rule.conditions.length === 0) continue;
    const matched =
      rule.conditionMatch === 'any'
        ? rule.conditions.some((c) => evaluateCondition(c, answers))
        : rule.conditions.every((c) => evaluateCondition(c, answers));

    if (matched) {
      activeRules.push(rule);
      if (rule.action === 'show') showMatched = true;
      else if (rule.action === 'hide') visible = false;
      else if (rule.action === 'require') required = true;
      else if ((rule.action === 'skip_to' || rule.action === 'jump_to_question') && rule.targetQuestionId) {
        skipToQuestionId = rule.targetQuestionId;
      } else if (rule.action === 'end_survey' || rule.action === 'jump_to_end') {
        shouldEndSurvey = true;
      }
    }
  }

  if (hasShowRule && !showMatched) {
    visible = false;
  }

  return {
    visible,
    isVisible: visible,
    required,
    isRequired: required,
    activeRules,
    skipToQuestionId,
    shouldEndSurvey,
  };
}

export function getReadableRuleDescription(
  rule: SurveyLogicRule,
  allQuestions: SurveyQuestion[]
): string {
  const norm = normalizeRule(rule);
  const actionLabels: Record<string, string> = {
    show: 'แสดงคำถามนี้',
    hide: 'ซ่อนคำถามนี้',
    skip_to: 'ข้ามไปยังข้อที่กำหนด',
    jump_to_question: 'ข้ามไปยังข้อที่กำหนด',
    require: 'บังคับให้ตอบ',
    end_survey: 'สิ้นสุดแบบสำรวจ',
    jump_to_end: 'สิ้นสุดแบบสำรวจ',
  };
  const opLabels: Record<string, string> = {
    equals: 'เท่ากับ',
    not_equals: 'ไม่เท่ากับ',
    contains: 'มีคำว่า',
    not_contains: 'ไม่มีคำว่า',
    greater_than: 'มากกว่า',
    less_than: 'น้อยกว่า',
    greater_or_equal: 'มากกว่าหรือเท่ากับ',
    greater_than_or_equal: 'มากกว่าหรือเท่ากับ',
    less_or_equal: 'น้อยกว่าหรือเท่ากับ',
    less_than_or_equal: 'น้อยกว่าหรือเท่ากับ',
    is_empty: 'ว่างเปล่า',
    is_not_empty: 'มีคำตอบ',
    is_answered: 'มีคำตอบ',
  };
  const parts = norm.conditions.map((c) => {
    const q = allQuestions.find((item) => item.id === c.triggerQuestionId);
    const qTitle = q ? `"${q.title}"` : 'คำถามที่อ้างอิง';
    const op = opLabels[c.operator] || c.operator;
    if (c.operator === 'is_empty' || c.operator === 'is_not_empty' || c.operator === 'is_answered') {
      return `${qTitle} ${op}`;
    }
    const optMatch = q?.options?.find((o) => String(o.id) === String(c.triggerValue) || String(o.value) === String(c.triggerValue));
    const valLabel = optMatch ? optMatch.text : String(c.triggerValue ?? '');
    return `${qTitle} ${op} "${valLabel}"`;
  });
  const joiner = norm.conditionMatch === 'any' ? ' หรือ ' : ' และ ';
  return `ถ้า ${parts.join(joiner) || 'เงื่อนไขเป็นจริง'} → ${actionLabels[norm.action] || norm.action}`;
}
