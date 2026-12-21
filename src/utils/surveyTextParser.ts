import { Survey, SurveyQuestion, SurveyQuestionType } from '../types/survey';

/**
 * SurveyKing-compatible plain-text parser.
 *
 * Supported syntax (one blank line separates questions):
 *   1. Question title [single] | [multi] | [text] | [textarea] | [rating] | [dropdown] | [nps] | [date] | [yesno] *
 *   A. Option 1 (optional "(correct)" or "*Option" marks exam answer)
 *   B. Option 2
 *   [คะแนน: 10]
 *   [เฉลย: ...]
 *
 * Suffix "*" on a question title marks it required.
 */
const TYPE_TAG_MAP: Record<string, SurveyQuestionType> = {
  single: 'single_choice',
  radio: 'single_choice',
  เลือกเดียว: 'single_choice',
  multi: 'multiple_choice',
  checkbox: 'multiple_choice',
  หลายข้อ: 'multiple_choice',
  dropdown: 'dropdown',
  select: 'dropdown',
  text: 'text_short',
  short: 'text_short',
  textarea: 'text_long',
  long: 'text_long',
  ความเห็น: 'text_long',
  rating: 'rating_stars',
  star: 'rating_stars',
  ดาว: 'rating_stars',
  nps: 'nps',
  slider: 'slider_score',
  date: 'date_time',
  datetime: 'date_time',
  email: 'email',
  phone: 'phone',
  number: 'number',
  yesno: 'single_choice',
  section: 'section_header',
  หัวข้อ: 'section_header',
};

const makeId = (prefix: string, idx: number) =>
  `${prefix}_${Date.now().toString(36)}_${idx}_${Math.random().toString(36).slice(2, 5)}`;

export function parseSurveyFromText(rawText: string, defaultTitle = 'แบบสำรวจนำเข้าจากข้อความ'): {
  title: string;
  description: string;
  questions: SurveyQuestion[];
  isExamDetected: boolean;
} {
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  let title = defaultTitle;
  const descLines: string[] = [];
  const blocks: string[][] = [];
  let current: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      if (current.length > 0) {
        blocks.push(current);
        current = [];
      }
      continue;
    }
    current.push(line);
  }
  if (current.length > 0) blocks.push(current);

  const questions: SurveyQuestion[] = [];
  let isExamDetected = false;
  let qCounter = 0;

  blocks.forEach((block, blockIdx) => {
    const first = block[0];

    // Treat leading "# Title" block as survey title + description
    if (blockIdx === 0 && (first.startsWith('# ') || first.startsWith('หัวข้อ:'))) {
      title = first.replace(/^#\s*/, '').replace(/^หัวข้อ:\s*/, '').trim() || defaultTitle;
      for (let i = 1; i < block.length; i++) {
        descLines.push(block[i]);
      }
      return;
    }

    // Parse question header
    let header = first.replace(/^\d+[\.\)]\s*/, '').trim();
    let required = false;
    let detectedType: SurveyQuestionType | null = null;

    // Extract [type] tag
    const tagMatch = header.match(/\[([^\]]+)\]/);
    if (tagMatch) {
      const tagKey = tagMatch[1].trim().toLowerCase();
      if (TYPE_TAG_MAP[tagKey]) {
        detectedType = TYPE_TAG_MAP[tagKey];
        header = header.replace(tagMatch[0], '').trim();
      }
    }

    if (header.endsWith('*') || header.startsWith('*')) {
      required = true;
      header = header.replace(/^\*+|\*+$/g, '').trim();
    }

    const options: Array<{ id: string; text: string; score?: number }> = [];
    const correctAnswers: string[] = [];
    let points = 0;
    let explanation = '';

    for (let i = 1; i < block.length; i++) {
      const line = block[i];

      const scoreMatch = line.match(/^\[(?:คะแนน|score|points?):\s*(\d+)\]/i);
      if (scoreMatch) {
        points = Number(scoreMatch[1]) || 0;
        isExamDetected = true;
        continue;
      }

      const expMatch = line.match(/^\[(?:เฉลย|คำอธิบาย|explanation):\s*(.+)\]$/i);
      if (expMatch) {
        explanation = expMatch[1].trim();
        continue;
      }

      let isCorrect = false;
      let optText = line
        .replace(/^(?:[A-Za-zก-ฮ][\.\)]|[-•□○])\s*/, '')
        .trim();

      if (optText.startsWith('*') && optText.length > 1) {
        isCorrect = true;
        optText = optText.slice(1).trim();
      }
      if (/\((?:correct|ถูก|เฉลย)\)\s*$/i.test(optText)) {
        isCorrect = true;
        optText = optText.replace(/\((?:correct|ถูก|เฉลย)\)\s*$/i, '').trim();
      }

      if (optText) {
        options.push({ id: makeId('opt', options.length + 1), text: optText });
        if (isCorrect) {
          correctAnswers.push(optText);
          isExamDetected = true;
        }
      }
    }

    let finalType: SurveyQuestionType = detectedType || 'text_short';
    if (!detectedType) {
      if (options.length >= 2) {
        finalType = correctAnswers.length > 1 ? 'multiple_choice' : 'single_choice';
      } else if (/ความคิดเห็น|ข้อเสนอแนะ|อธิบาย|บรรยาย/.test(header)) {
        finalType = 'text_long';
      } else if (/ความพึงพอใจ|ให้คะแนน/.test(header) && options.length === 0) {
        finalType = 'rating_stars';
      }
    }

    qCounter++;
    const q: SurveyQuestion = {
      id: makeId('q', qCounter),
      type: finalType,
      title: header || `ข้อที่ ${qCounter}`,
      required: finalType === 'section_header' ? false : required || true,
      order: qCounter,
    };

    if (finalType === 'single_choice' && options.length === 0 && /ใช่|ไม่|yes|no/i.test(first)) {
      q.options = [
        { id: makeId('opt', 1), text: 'ใช่ / เห็นด้วย' },
        { id: makeId('opt', 2), text: 'ไม่ใช่ / ไม่เห็นด้วย' },
      ];
    } else if (options.length > 0 && ['single_choice', 'multiple_choice', 'dropdown'].includes(finalType)) {
      q.options = options;
    } else if (finalType === 'rating_stars') {
      q.maxScore = 5;
      q.ratingMax = 5;
    } else if (finalType === 'nps') {
      q.min = 0;
      q.max = 10;
      q.npsMinLabel = 'ไม่แนะนำอย่างยิ่ง';
      q.npsMaxLabel = 'แนะนำอย่างยิ่ง';
    } else if (finalType === 'slider_score') {
      q.min = 0;
      q.max = 100;
      q.minScore = 0;
      q.maxScore = 100;
    }

    if (points > 0) q.points = points;
    if (explanation) q.explanation = explanation;
    if (correctAnswers.length === 1) {
      q.correctAnswer = correctAnswers[0];
    } else if (correctAnswers.length > 1) {
      q.correctAnswer = correctAnswers;
    }

    questions.push(q);
  });

  return {
    title,
    description: descLines.join('\n').trim(),
    questions,
    isExamDetected,
  };
}

export function exportSurveyAsJson(survey: Survey): string {
  const payload = {
    schemaVersion: 'surveyking-edms-1.0',
    exportedAt: new Date().toISOString(),
    title: survey.title || 'แบบสำรวจ',
    description: survey.description || '',
    category: survey.category || 'satisfaction',
    categoryLabel: survey.categoryLabel || 'ความพึงพอใจ',
    department: survey.department || '',
    settings: {
      ...(survey.settings || {}),
      // Never export plain password or private whitelist entries inside template JSON
      password: undefined,
      isPasswordProtected: Boolean(survey.settings?.isPasswordProtected),
      whitelistEntries: undefined,
    },
    questions: Array.isArray(survey.questions) ? survey.questions : [],
  };
  return JSON.stringify(payload, null, 2);
}

export function parseSurveyFromJson(rawJson: string): { survey?: Partial<Survey>; error?: string } {
  try {
    const parsed = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== 'object') {
      return { error: 'รูปแบบ JSON ไม่ถูกต้อง' };
    }
    const title = typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim() : '';
    if (!title) {
      return { error: 'ไม่พบหัวข้อแบบสำรวจ (title) ในไฟล์ JSON' };
    }
    const questions = Array.isArray(parsed.questions) ? parsed.questions : [];
    const normalizedQuestions: SurveyQuestion[] = questions
      .filter((q: any) => q && typeof q === 'object' && typeof q.title === 'string')
      .map((q: any, idx: number) => ({
        ...q,
        id: typeof q.id === 'string' && q.id.trim() ? q.id : makeId('q', idx + 1),
        type: (q.type as SurveyQuestionType) || 'single_choice',
        title: q.title.trim(),
      }));

    if (normalizedQuestions.length === 0) {
      return { error: 'ไม่พบรายการคำถาม (questions) ที่ใช้งานได้ในไฟล์ JSON' };
    }

    return {
      survey: {
        title,
        description: typeof parsed.description === 'string' ? parsed.description : '',
        category: typeof parsed.category === 'string' ? parsed.category : 'satisfaction',
        categoryLabel: typeof parsed.categoryLabel === 'string' ? parsed.categoryLabel : 'ความพึงพอใจ',
        department: typeof parsed.department === 'string' ? parsed.department : '',
        settings: {
          ...(parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : {}),
          status: 'draft',
        },
        questions: normalizedQuestions,
      },
    };
  } catch {
    return { error: 'ไม่สามารถอ่านไฟล์ JSON ได้ กรุณาตรวจสอบไวยากรณ์ JSON' };
  }
}

export const SURVEY_TEXT_SAMPLE = `# แบบประเมินความรู้ด้านความปลอดภัยในสำนักงาน
กรุณาตอบคำถามทุกข้อให้ครบถ้วน เพื่อใช้วัดผลการฝึกอบรมประจำปี

1. ท่านสังกัดหน่วยงานใด * [dropdown]
A. ฝ่ายบริหารทั่วไป
B. กลุ่มงานยุทธศาสตร์และการจัดการ
C. กลุ่มงานป้องกันและปฏิบัติการ
D. กลุ่มงานช่วยเหลือผู้ประสบภัย

2. เมื่อพบเหตุเพลิงไหม้ในอาคาร ขั้นตอนแรกที่ควรปฏิบัติคืออะไร * [single]
A. วิ่งลงลิฟต์ทันที
B. *แจ้งเหตุและกดสัญญาณเตือนภัย
C. กลับไปเก็บทรัพย์สินส่วนตัว
D. เปิดหน้าต่างทั้งหมด
[คะแนน: 10]
[เฉลย: ต้องแจ้งเหตุและกดสัญญาณเตือนภัยเพื่อให้ทุกคนอพยพอย่างปลอดภัย ห้ามใช้ลิฟต์เด็ดขาด]

3. อุปกรณ์ดับเพลิงชนิดใดเหมาะสำหรับเพลิงไหม้จากไฟฟ้า * [multi]
A. *ถังดับเพลิง CO2
B. น้ำเปล่า
C. *ถังดับเพลิงเคมีแห้ง (ABC)
[คะแนน: 10]

4. ให้คะแนนความพร้อมด้านอุปกรณ์ฉุกเฉินในหน่วยงานของท่าน [rating]

5. ข้อเสนอแนะเพิ่มเติมเพื่อยกระดับความปลอดภัย [textarea]`;
