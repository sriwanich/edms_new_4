export interface FileCodeItem {
  code: string;
  label: string;
  description?: string;
  category?: string;
  color?: string;
}

export const DEFAULT_FILE_CODES: FileCodeItem[] = [
  { code: 'รย 0021', label: 'งานป้องกันและบรรเทาสาธารณภัย', description: 'หนังสือราชการทั่วไป สนง.ปภ.จ.ระยอง' },
  { code: 'รย 0021.1', label: 'ฝ่ายบริหารทั่วไป', description: 'งานสารบรรณ การเงิน พัสดุ และบุคคล' },
  { code: 'รย 0021.2', label: 'กลุ่มงานยุทธศาสตร์และการจัดการ', description: 'งานแผน ยุทธศาสตร์ และการฝึกอบรม' },
  { code: 'รย 0021.3', label: 'กลุ่มงานป้องกันและปฏิบัติการ', description: 'งานเฝ้าระวัง กู้ภัย และเผชิญเหตุ' },
  { code: 'รย 0021.4', label: 'กลุ่มงานสงเคราะห์ผู้ประสบภัย', description: 'งานเยียวยาและช่วยเหลือผู้ประสบภัย' },
];

export interface ParsedDocNumberStructure {
  prefix: string;
  number: string;
  year: string;
  fileCode: string;
  tags: Array<{ label: string; value: string; color?: string }>;
}

export function parseFileCodeFromDoc(docNumber?: string | null): string {
  if (!docNumber) return '';
  const match = String(docNumber).match(/(?:ที่\s*)?([ก-ฮ]{2}\s*[\d๐-๙]+(?:\.[\d๐-๙]+)*)/);
  return match ? match[1].trim() : '';
}

export function parseDocNumberStructure(
  docNumber?: string | null,
  docType?: string | null,
  category?: string | null
): ParsedDocNumberStructure {
  const raw = String(docNumber || '').trim();
  const fileCode = parseFileCodeFromDoc(raw);
  const slashParts = raw.split('/');
  const prefix = slashParts[0]?.trim() || fileCode || '';
  const number = slashParts[1]?.trim() || '';
  const yearMatch = raw.match(/(25\d{2}|๒๕[๐-๙]{2})/);
  const year = yearMatch ? yearMatch[1] : '';

  const tags: Array<{ label: string; value: string; color?: string }> = [];
  if (fileCode) tags.push({ label: 'รหัสพยัญชนะ', value: fileCode });
  if (docType) tags.push({ label: 'ประเภท', value: String(docType) });
  if (category) tags.push({ label: 'หมวดหมู่', value: String(category) });
  if (number) tags.push({ label: 'เลขที่', value: number });
  if (year) tags.push({ label: 'ปี', value: year });

  return { prefix, number, year, fileCode, tags };
}
