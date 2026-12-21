import { Survey } from '../types/survey';

export type SurveyTemplate = Omit<
  Survey,
  'id' | 'createdAt' | 'updatedAt' | 'creatorId' | 'creatorName' | 'viewCount' | 'responseCount'
>;

export const OFFICIAL_SURVEY_TEMPLATES: SurveyTemplate[] = [
  {
    title: 'แบบประเมินความพึงพอใจการให้บริการประชาชน (ก.พ.ร.)',
    description:
      'แบบสำรวจความพึงพอใจของผู้รับบริการต่อการดำเนินงานของสำนักงานป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง เพื่อนำไปพัฒนาปรับปรุงคุณภาพการให้บริการ',
    category: 'satisfaction',
    categoryLabel: 'ความพึงพอใจ',
    department: 'สำนักงานป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง',
    status: 'published',
    settings: {
      status: 'published',
      themeColor: '#1e3a8a',
      headerLogoType: 'ddpm',
      allowAnonymous: true,
      collectRespondentInfo: true,
      showProgressBar: true,
      estimatedMinutes: 3,
      thankYouTitle: 'ขอขอบคุณสำหรับการร่วมตอบแบบประเมิน',
      thankYouMessage: 'ความคิดเห็นของท่านมีคุณค่าอย่างยิ่งต่อการพัฒนาการให้บริการของสำนักงาน ปภ.จ.ระยอง',
    },
    questions: [
      {
        id: 'q_service_type',
        type: 'single_choice',
        title: 'ประเภทงานบริการที่ท่านมารับบริการ',
        required: true,
        options: [
          { id: 'opt_relief', text: 'งานขอรับความช่วยเหลือสงเคราะห์ผู้ประสบภัยพิบัติ' },
          { id: 'opt_info', text: 'งานสอบถามข้อมูล/คำปรึกษาด้านสาธารณภัย' },
          { id: 'opt_training', text: 'งานฝึกอบรม/ซ้อมแผนป้องกันและบรรเทาสาธารณภัย' },
          { id: 'opt_doc', text: 'งานรับ-ส่งหนังสือราชการ/เอกสารสารบรรณ' },
          { id: 'opt_other', text: 'อื่นๆ', isOther: true },
        ],
      },
      {
        id: 'q_matrix_satisfaction',
        type: 'matrix',
        title: 'ระดับความพึงพอใจในแต่ละด้าน',
        description: '5 = มากที่สุด, 4 = มาก, 3 = ปานกลาง, 2 = น้อย, 1 = น้อยที่สุด',
        required: true,
        matrixRows: [
          { id: 'row_step', label: 'ขั้นตอนและระยะเวลาในการให้บริการ' },
          { id: 'row_staff', label: 'อัธยาศัยและความพร้อมของเจ้าหน้าที่' },
          { id: 'row_info', label: 'ความชัดเจนของข้อมูลและคำแนะนำ' },
          { id: 'row_place', label: 'ความสะดวกของสถานที่และสิ่งอำนวยความสะดวก' },
          { id: 'row_overall', label: 'ความพึงพอใจโดยรวม' },
        ],
        matrixCols: [
          { id: 'col_5', label: '5', value: 5 },
          { id: 'col_4', label: '4', value: 4 },
          { id: 'col_3', label: '3', value: 3 },
          { id: 'col_2', label: '2', value: 2 },
          { id: 'col_1', label: '1', value: 1 },
        ],
      },
      {
        id: 'q_nps_score',
        type: 'nps',
        title: 'ท่านมีแนวโน้มจะแนะนำหรือบอกต่อการให้บริการของหน่วยงานเพียงใด (0-10)',
        required: false,
        min: 0,
        max: 10,
      },
      {
        id: 'q_suggestions',
        type: 'long_text',
        title: 'ข้อเสนอแนะเพิ่มเติมเพื่อการปรับปรุงการให้บริการ',
        placeholder: 'ระบุข้อเสนอแนะของท่าน...',
        required: false,
      },
    ],
  },
  {
    title: 'แบบประเมินผลการฝึกอบรมและการซ้อมแผนป้องกันสาธารณภัย',
    description: 'แบบประเมินสำหรับผู้เข้าร่วมโครงการฝึกอบรมและซ้อมแผนป้องกันและบรรเทาสาธารณภัย',
    category: 'training',
    categoryLabel: 'การฝึกอบรม',
    department: 'กลุ่มงานยุทธศาสตร์และการจัดการ',
    status: 'published',
    settings: {
      status: 'published',
      themeColor: '#0284c7',
      headerLogoType: 'ddpm',
      allowAnonymous: true,
      collectRespondentInfo: true,
      showProgressBar: true,
      estimatedMinutes: 2,
    },
    questions: [
      {
        id: 'q_knowledge_gain',
        type: 'rating',
        title: 'ความรู้ความเข้าใจที่ได้รับจากการฝึกอบรม',
        required: true,
        ratingMax: 5,
        ratingStyle: 'star',
      },
      {
        id: 'q_trainer_quality',
        type: 'rating',
        title: 'ความสามารถในการถ่ายทอดของวิทยากร',
        required: true,
        ratingMax: 5,
        ratingStyle: 'star',
      },
      {
        id: 'q_feedback',
        type: 'long_text',
        title: 'สิ่งที่อยากให้เพิ่มเติมในการจัดครั้งถัดไป',
        required: false,
      },
    ],
  },
];
