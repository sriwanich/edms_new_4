import crypto from 'crypto';
import { store, createDefaultFlexConfig, createDefaultReplyConfig, mergeLineFlexConfig } from '../db/store.ts';
import {
  CeremonialTeam,
  EventItem,
  LineDigestScope,
  LineFlexTemplateConfig,
  LineFlexTemplateKey,
  LineFlexTemplateOverride,
  LineReplyAction,
  LineReplyConfig,
  LineReplyRule,
  LineScheduledQueueItem,
  ResponsiblePerson,
} from '../types.ts';
import { formatThaiDate, formatTimeHM, formatDateTimeSQL, getBangkokNow, formatYMD, addDays } from '../utils/thai.ts';
import { classifyDutyCategory, isDutyStatusActiveOn } from '../utils/dutyStatus.ts';
import {
  findMatchingCeremonialTeam,
  isCollectivePersonName,
  resolveCollectiveMembers,
  stripPostponeNoticeFromDescription,
} from '../utils/personnelGroups.ts';

export interface LineConfigStatus {
  hasAccessToken: boolean;
  hasChannelSecret: boolean;
  targetId: string;
  envTargetId: string;
  savedTargetId: string;
  targetSource: 'env' | 'settings' | 'none';
  replyEnabled: boolean;
}

export function getLineReplyConfig(): LineReplyConfig {
  const data = store.getData();
  const def = createDefaultReplyConfig();
  const saved = data.line_reply_config;
  const enabled = Boolean(data.integration_settings?.line_reply_enabled ?? saved?.enabled ?? false);
  return {
    ...def,
    ...(saved || {}),
    enabled,
    rules: Array.isArray(saved?.rules) && saved.rules.length > 0 ? saved.rules : def.rules,
  };
}

export function classifyLineTargetType(targetId?: string | null): 'group' | 'user' | 'room' | 'unknown' {
  const id = String(targetId || '').trim();
  if (/^C[0-9a-fA-F]{16,}$/.test(id)) return 'group';
  if (/^U[0-9a-fA-F]{16,}$/.test(id)) return 'user';
  if (/^R[0-9a-fA-F]{16,}$/.test(id)) return 'room';
  return 'unknown';
}

export function getLineConfigStatus(): LineConfigStatus {
  const data = store.getData();
  const settings = data.integration_settings;
  const eff = store.getEffectiveEnvConfig();
  const sysTargetId = String(store.getSystemSettings().line_target_id || '').trim();
  const envTargetId = String(process.env.LINE_TARGET_ID || '').trim();
  const dbOrEnvTarget = sysTargetId || envTargetId;
  const savedTargetId = String(settings?.line_default_target || '').trim();
  const targetId = eff.lineTargetId || savedTargetId;
  const replyEnabled = Boolean(settings?.line_reply_enabled && (data.line_reply_config?.enabled ?? true));
  return {
    hasAccessToken: Boolean(eff.lineChannelAccessToken),
    hasChannelSecret: Boolean(eff.lineChannelSecret),
    targetId,
    envTargetId: dbOrEnvTarget,
    savedTargetId,
    targetSource: dbOrEnvTarget ? 'env' : savedTargetId ? 'settings' : 'none',
    replyEnabled,
  };
}

export function verifyLineSignature(rawBody: Buffer | undefined, signatureHeader: string | undefined): boolean {
  const secret = store.getEffectiveEnvConfig().lineChannelSecret;
  if (!secret || !rawBody || !signatureHeader) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('base64');
  const sigBuf = Buffer.from(signatureHeader);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

export interface RequestLikeForBaseUrl {
  protocol?: string;
  headers?: Record<string, string | string[] | undefined>;
  get?: (name: string) => string | undefined;
}

let observedPublicBaseUrl = '';

function normalizeBaseUrl(raw?: string | null): string {
  const cleaned = String(raw || '').trim().replace(/\/+$/, '');
  if (!cleaned || cleaned === 'MY_APP_URL') return '';
  if (!/^https?:\/\/[^/\s]+/i.test(cleaned)) return '';
  try {
    const parsed = new URL(cleaned);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return '';
  }
}

function isLocalHostUrl(urlStr: string): boolean {
  try {
    const hostname = new URL(urlStr).hostname.toLowerCase();
    return (
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === '0.0.0.0' ||
      hostname === '::1' ||
      hostname === '[::1]'
    );
  } catch {
    return true;
  }
}

export function extractRequestBaseUrl(req?: RequestLikeForBaseUrl | null): string {
  if (!req) return '';
  const headers = req.headers || {};
  const rawForwardedHost = Array.isArray(headers['x-forwarded-host'])
    ? headers['x-forwarded-host'][0]
    : headers['x-forwarded-host'];
  const rawHost =
    String(rawForwardedHost || '').split(',')[0].trim() ||
    String(req.get?.('host') || (Array.isArray(headers.host) ? headers.host[0] : headers.host) || '').trim();

  if (!rawHost || /[\s/\\]/.test(rawHost)) return '';

  const pickHeader = (name: string): string => {
    const val = headers[name];
    return String(Array.isArray(val) ? val[0] : val || '').split(',')[0].trim().toLowerCase();
  };

  let proto = pickHeader('x-forwarded-proto') || pickHeader('x-forwarded-scheme') || pickHeader('x-url-scheme');
  if (proto !== 'http' && proto !== 'https') {
    const forwardedSsl = pickHeader('x-forwarded-ssl') || pickHeader('front-end-https');
    const forwardedPort = pickHeader('x-forwarded-port');
    const cfVisitor = String(headers['cf-visitor'] || '').toLowerCase();
    const originHeader = String(headers.origin || headers.referer || '').trim();
    const hostLower = rawHost.toLowerCase();
    const isManagedHttpsHost =
      !isLocalHostUrl(`http://${rawHost}`) &&
      (hostLower.includes('run.app') || hostLower.includes('cloudworkstations.dev'));

    if (
      forwardedSsl === 'on' ||
      forwardedPort === '443' ||
      cfVisitor.includes('"https"') ||
      originHeader.toLowerCase().startsWith(`https://${hostLower}`) ||
      isManagedHttpsHost
    ) {
      proto = 'https';
    } else {
      proto = req.protocol === 'https' ? 'https' : 'http';
    }
  }

  if (proto === 'http') {
    const hostLower = rawHost.toLowerCase();
    for (const candidate of [process.env.APP_URL, process.env.PUBLIC_URL, process.env.SITE_URL]) {
      const normalized = normalizeBaseUrl(candidate);
      if (normalized.startsWith('https://')) {
        try {
          if (new URL(normalized).host.toLowerCase() === hostLower) {
            proto = 'https';
            break;
          }
        } catch {
          // ignore malformed env url
        }
      }
    }
  }

  return normalizeBaseUrl(`${proto}://${rawHost}`);
}

export function rememberAppBaseUrlFromRequest(req?: RequestLikeForBaseUrl | null): string {
  const extracted = extractRequestBaseUrl(req);
  if (extracted && !isLocalHostUrl(extracted)) {
    observedPublicBaseUrl = extracted;
  }
  return extracted;
}

export function getAppBaseUrl(req?: RequestLikeForBaseUrl | null): string {
  const reqUrl = extractRequestBaseUrl(req);
  if (reqUrl && !isLocalHostUrl(reqUrl)) {
    observedPublicBaseUrl = reqUrl;
    return reqUrl;
  }

  const envCandidates = [
    process.env.APP_URL,
    process.env.PUBLIC_URL,
    process.env.SITE_URL,
  ];
  let firstEnvUrl = '';
  for (const candidate of envCandidates) {
    const normalized = normalizeBaseUrl(candidate);
    if (!normalized) continue;
    if (!firstEnvUrl) firstEnvUrl = normalized;
    if (!isLocalHostUrl(normalized)) {
      return normalized;
    }
  }

  if (observedPublicBaseUrl) {
    return observedPublicBaseUrl;
  }

  return reqUrl || firstEnvUrl || 'http://localhost:3000';
}

export interface DutyOfficerLineFormat {
  isChief: boolean;
  label: string;
  rawText: string;
  formattedText: string;
}

export function formatDutyOfficerForLine(rawDescription?: string | null): DutyOfficerLineFormat {
  const desc = stripPostponeNoticeFromDescription(rawDescription);
  if (!desc) {
    return { isChief: false, label: 'มอบหมาย:', rawText: '', formattedText: '' };
  }

  const chiefStartRegex = /^((?:รก\.?\s*)?หน\.?\s*(?:สนง\.?)?\s*ปภ\.?(?:จ\.ระยอง)?|(?:รักษาการ(?:แทน)?\s*)?หัวหน้าสำนักงาน(?:\s*ปภ\.?(?:จ\.ระยอง)?|\s*ป้องกันและบรรเทาสาธารณภัย)?)(.*)$/s;
  const startMatch = desc.match(chiefStartRegex);

  if (startMatch) {
    const chiefToken = startMatch[1].trim();
    let remainder = startMatch[2].trim();

    remainder = remainder.replace(/^[,;/\-\s]+/, '').trim();
    remainder = remainder.replace(/^(พร้อมด้วย|และ)\s*/, '').trim();

    if (remainder) {
      return {
        isChief: true,
        label: 'ลงนัด:',
        rawText: desc,
        formattedText: `${chiefToken} พร้อมด้วย ${remainder}`,
      };
    }
    return {
      isChief: true,
      label: 'ลงนัด:',
      rawText: desc,
      formattedText: chiefToken,
    };
  }

  const anywhereRegex = /((?:รก\.?\s*)?หน\.?\s*(?:สนง\.?)?\s*ปภ\.?(?:จ\.ระยอง)?|(?:รักษาการ(?:แทน)?\s*)?หัวหน้าสำนักงาน(?:\s*ปภ\.?(?:จ\.ระยอง)?|\s*ป้องกันและบรรเทาสาธารณภัย)?)/;
  const anyMatch = desc.match(anywhereRegex);
  if (anyMatch) {
    const chiefToken = anyMatch[1].trim();
    let remainder = desc.replace(chiefToken, '').trim();
    remainder = remainder.replace(/^[,;/\-\s]+|[,;/\-\s]+$/g, '').trim();
    remainder = remainder.replace(/(?:^|\s)(พร้อมด้วย|และ)(?:\s|$)/g, ' ').trim();
    remainder = remainder.replace(/\s+/g, ' ').trim();

    if (remainder) {
      return {
        isChief: true,
        label: 'ลงนัด:',
        rawText: desc,
        formattedText: `${chiefToken} พร้อมด้วย ${remainder}`,
      };
    }
    return {
      isChief: true,
      label: 'ลงนัด:',
      rawText: desc,
      formattedText: chiefToken,
    };
  }

  return {
    isChief: false,
    label: 'มอบหมาย:',
    rawText: desc,
    formattedText: desc,
  };
}

export function buildGoogleCalendarTemplateUrl(ev: EventItem): string {
  if (!ev.date) return 'https://calendar.google.com/calendar/r';
  const dateCompact = ev.date.replace(/-/g, '');
  const tFrom = (ev.time_from || '08:30:00').replace(/:/g, '').padEnd(6, '0').slice(0, 6);
  const tTo = (ev.time_to || '16:30:00').replace(/:/g, '').padEnd(6, '0').slice(0, 6);
  const duty = formatDutyOfficerForLine(ev.description);
  const detailsParts = [
    duty.formattedText,
  ].filter(Boolean);

  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: ev.title || 'วาระงาน ปภ.ระยอง',
    dates: `${dateCompact}T${tFrom}/${dateCompact}T${tTo}`,
    ctz: 'Asia/Bangkok',
    location: ev.location || '',
    details: detailsParts.join('\n'),
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

export function buildEventSummaryText(ev: EventItem, actionLabel: string): string {
  const dateLabel = ev.date ? formatThaiDate(ev.date, true, true) : 'ยังไม่มีกำหนดการแน่นอน';
  const timeLabel = ev.time_from
    ? `${formatTimeHM(ev.time_from)} – ${formatTimeHM(ev.time_to)} น.`
    : 'ไม่ระบุเวลา';
  const duty = formatDutyOfficerForLine(ev.description);
  const dutyIcon = duty.isChief ? '👨‍💼' : '👥';
  const lines = [
    `📢 [${actionLabel}] สำนักงาน ปภ.จ.ระยอง`,
    `📌 ภารกิจ: ${ev.title}`,
    `🗓️ วันที่: ${dateLabel}`,
    `⏰ เวลา: ${timeLabel}`,
    ev.location ? `📍 สถานที่: ${ev.location}` : '',
    ev.chairman ? `👤 ประธาน: ${ev.chairman}` : '',
    ev.Dress ? `👔 การแต่งกาย: ${ev.Dress}` : '',
    ev.department ? `🏛️ หน่วยงาน: ${ev.department}` : '',
    ev.description ? `${dutyIcon} ${duty.label} ${duty.formattedText}` : '',
    ev.coordinator_name ? `☎️ ผู้ประสาน: ${ev.coordinator_name} ${ev.coordinator_phone || ''}` : '',
    ev.status === 'ยกเลิก' && ev.cancel_reason ? `❌ เหตุผลยกเลิก: ${ev.cancel_reason}` : '',
    ev.status === 'เลื่อน' && (ev.postpone_date || ev.postpone_location || ev.postpone_description || ev.postpone_chairman)
      ? [
          `⏭️ เลื่อนไป${ev.postpone_date ? `วันที่: ${formatThaiDate(ev.postpone_date, true, true)}` : ' (รอระบุวันใหม่)'}`,
          ev.postpone_location ? `📍 สถานที่ใหม่: ${ev.postpone_location}` : '',
          ev.postpone_description ? `👥 ผู้ปฏิบัติใหม่: ${ev.postpone_description}` : '',
          ev.postpone_chairman ? `👤 ประธานใหม่: ${ev.postpone_chairman}` : '',
        ].filter(Boolean).join(' ')
      : '',
    `🔗 ดูตารางงาน: ${getAppBaseUrl()}/desktop`,
  ];
  return lines.filter(Boolean).join('\n');
}

function getFlexConfig(): LineFlexTemplateConfig {
  return mergeLineFlexConfig(store.getData().line_flex_config);
}

function interpolateFlexVars(raw: string, vars: Record<string, string>): string {
  let out = String(raw || '');
  for (const [k, v] of Object.entries(vars)) {
    out = out.split(`{{${k}}}`).join(String(v ?? ''));
  }
  return out;
}

function getHeaderPaddingPx(scale?: 'compact' | 'normal' | 'spacious'): string {
  if (scale === 'compact') return '12px';
  if (scale === 'spacious') return '20px';
  return '16px';
}

function resolveTemplateFlexConfig(
  key: LineFlexTemplateKey,
  overrideCfg?: LineFlexTemplateConfig
): { base: LineFlexTemplateConfig; tpl: LineFlexTemplateOverride; eff: LineFlexTemplateConfig } {
  const base = overrideCfg ? mergeLineFlexConfig(overrideCfg) : getFlexConfig();
  const tpl: LineFlexTemplateOverride = (base.templates && base.templates[key]) || {};
  const useColors = Boolean(tpl.use_custom_colors);
  const isEventLike = key === 'agenda_today' || key === 'agenda_tomorrow' || key === 'agenda_week' || key === 'single_event';
  const useTemplateJson = Boolean(tpl.use_custom_json && tpl.custom_json && tpl.custom_json.trim());
  const useGlobalJson = isEventLike && Boolean(base.use_custom_json && base.custom_json && base.custom_json.trim());
  const eff: LineFlexTemplateConfig = {
    ...base,
    header_bg: useColors && tpl.header_bg ? tpl.header_bg : base.header_bg,
    header_text_color: useColors && tpl.header_text_color ? tpl.header_text_color : base.header_text_color,
    section_title_color: useColors && tpl.section_title_color ? tpl.section_title_color : base.section_title_color,
    time_color: useColors && tpl.time_color ? tpl.time_color : base.time_color,
    body_text_color: useColors && tpl.body_text_color ? tpl.body_text_color : base.body_text_color,
    title_text_color: useColors && tpl.title_text_color ? tpl.title_text_color : (base.title_text_color || '#0f172a'),
    card_bg_color: useColors && tpl.card_bg_color ? tpl.card_bg_color : (base.card_bg_color || '#ffffff'),
    separator_color: useColors && tpl.separator_color ? tpl.separator_color : (base.separator_color || '#e2e8f0'),
    button_bg: useColors && tpl.button_bg ? tpl.button_bg : base.button_bg,
    button_text_color: useColors && tpl.button_text_color ? tpl.button_text_color : base.button_text_color,
    bubble_size: tpl.bubble_size || base.bubble_size || 'giga',
    header_align: tpl.header_align || base.header_align || 'center',
    header_padding: tpl.header_padding || base.header_padding || 'normal',
    body_spacing: tpl.body_spacing || base.body_spacing || 'sm',
    show_separator: tpl.show_separator !== undefined ? tpl.show_separator : (base.show_separator !== false),
    button_style: tpl.button_style || base.button_style || 'primary',
    show_footer_button: tpl.show_footer_button !== undefined ? tpl.show_footer_button : (base.show_footer_button !== false),
    max_events: typeof tpl.max_events === 'number' && tpl.max_events > 0 ? tpl.max_events : (base.max_events || 8),
    show_time: tpl.show_time !== undefined ? tpl.show_time : base.show_time,
    show_location: tpl.show_location !== undefined ? tpl.show_location : base.show_location,
    show_chairman: tpl.show_chairman !== undefined ? tpl.show_chairman : base.show_chairman,
    show_dress: tpl.show_dress !== undefined ? tpl.show_dress : base.show_dress,
    show_description: tpl.show_description !== undefined ? tpl.show_description : base.show_description,
    show_creator: tpl.show_creator !== undefined ? tpl.show_creator : base.show_creator,
    show_department: tpl.show_department !== undefined ? tpl.show_department : Boolean(base.show_department),
    show_coordinator: tpl.show_coordinator !== undefined ? tpl.show_coordinator : Boolean(base.show_coordinator),
    section_heading: (tpl.section_heading && tpl.section_heading.trim()) || base.section_heading,
    mission_prefix: (tpl.item_prefix && tpl.item_prefix.trim()) || base.mission_prefix,
    button_label: (tpl.button_label && tpl.button_label.trim()) || base.button_label,
    button_url: (tpl.button_url !== undefined && tpl.button_url.trim()) ? tpl.button_url.trim() : base.button_url,
    footer_note: (tpl.footer_note !== undefined && tpl.footer_note.trim()) ? tpl.footer_note.trim() : base.footer_note,
    use_custom_json: useTemplateJson || useGlobalJson,
    custom_json: useTemplateJson ? String(tpl.custom_json || '') : base.custom_json,
  };
  return { base, tpl, eff };
}

function tryBuildCustomJsonFlex(
  cfg: LineFlexTemplateConfig,
  vars: Record<string, string>,
  altText: string
): Record<string, unknown> | null {
  if (!cfg.use_custom_json || !cfg.custom_json.trim()) return null;
  try {
    let raw = cfg.custom_json;
    for (const [k, v] of Object.entries(vars)) {
      const safeVal = JSON.stringify(v).slice(1, -1);
      raw = raw.split(`{{${k}}}`).join(safeVal);
    }
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (parsed && parsed.type === 'flex' && parsed.contents) {
      const contents = parsed.contents as Record<string, unknown>;
      if (contents.type === 'bubble' && (!contents.size || contents.size === 'kilo')) {
        contents.size = cfg.bubble_size || 'giga';
      }
      return parsed;
    }
    if (parsed && (parsed.type === 'bubble' || parsed.type === 'carousel')) {
      if (parsed.type === 'bubble' && !parsed.size) {
        parsed.size = cfg.bubble_size || 'giga';
      }
      return { type: 'flex', altText, contents: parsed };
    }
  } catch (err) {
    console.warn('[LINE Flex Custom JSON] Invalid JSON, falling back to visual template:', err);
  }
  return null;
}

export function buildEventFlexMessage(
  ev: EventItem,
  actionLabel: string,
  options?: { flexConfigOverride?: LineFlexTemplateConfig }
): Record<string, unknown> {
  const { tpl, eff: cfg } = resolveTemplateFlexConfig('single_event', options?.flexConfigOverride);
  const dateLabel = ev.date ? formatThaiDate(ev.date, true, true) : 'ยังไม่ระบุวันที่';
  const timeLabel = ev.time_from
    ? `${formatTimeHM(ev.time_from)}${ev.time_to ? '–' + formatTimeHM(ev.time_to) : ''} น.`
    : 'ไม่ระบุเวลา';
  const creator = ev.coordinator_name || ev.updated_by || ev.created_by || 'หน.ปภ';
  const targetUrl = cfg.button_url.trim() || `${getAppBaseUrl()}/desktop`;

  const duty = formatDutyOfficerForLine(ev.description);
  const customFlex = tryBuildCustomJsonFlex(
    cfg,
    {
      heading: actionLabel || 'วันนี้',
      date: dateLabel,
      title: ev.title || '-',
      time: timeLabel,
      location: ev.location || '-',
      chairman: ev.chairman || '-',
      dress: ev.Dress || '-',
      department: ev.department || '-',
      coordinator: ev.coordinator_name ? `${ev.coordinator_name}${ev.coordinator_phone ? ' (' + ev.coordinator_phone + ')' : ''}` : '-',
      description: duty.formattedText || '-',
      duty_label: duty.label,
      duty_display: `${duty.label} ${duty.formattedText}`,
      creator,
      url: targetUrl,
    },
    `${actionLabel}: ${ev.title} (${dateLabel})`
  );
  if (customFlex) return customFlex;

  const isCancelled = ev.status === 'ยกเลิก';
  const isPostponed = ev.status === 'เลื่อน';
  const headerBg = isCancelled ? '#991b1b' : isPostponed ? '#b45309' : cfg.header_bg;
  const headerTextColor = isCancelled ? '#fca5a5' : isPostponed ? '#fde68a' : cfg.header_text_color;
  const sepColor = cfg.separator_color || '#e2e8f0';
  const titleColor = cfg.title_text_color || '#0f172a';
  const bodySpacing = cfg.body_spacing || 'sm';

  const topRowContents: Array<Record<string, unknown>> = [
    { type: 'text', text: cfg.mission_prefix || '📢 ภารกิจ', size: 'xs', weight: 'bold', color: cfg.section_title_color, flex: 1 },
  ];
  if (cfg.show_time) {
    topRowContents.push({
      type: 'text',
      text: `⏰ ${timeLabel}`,
      size: 'xs',
      weight: 'bold',
      color: cfg.time_color,
      align: 'end',
      flex: 2,
    });
  }

  const detailsContents: Array<Record<string, unknown>> = [
    { type: 'box', layout: 'horizontal', contents: topRowContents },
    {
      type: 'text',
      text: `📝 ${ev.title || '-'}`,
      size: 'sm',
      weight: 'bold',
      color: titleColor,
      wrap: true,
      margin: 'md',
    },
  ];

  if (cfg.show_location && ev.location) {
    detailsContents.push({ type: 'text', text: `📍 สถานที่: ${ev.location}`, size: 'xs', color: cfg.body_text_color, wrap: true, margin: 'sm' });
  }
  if (cfg.show_chairman && ev.chairman) {
    detailsContents.push({ type: 'text', text: `👤 ประธาน: ${ev.chairman}`, size: 'xs', color: cfg.body_text_color, wrap: true, margin: 'xs' });
  }
  if (cfg.show_department && ev.department) {
    detailsContents.push({ type: 'text', text: `🏛️ หน่วยงาน: ${ev.department}`, size: 'xs', color: cfg.body_text_color, wrap: true, margin: 'xs' });
  }
  if (cfg.show_dress && ev.Dress) {
    detailsContents.push({ type: 'text', text: `👔 การแต่งกาย: ${ev.Dress}`, size: 'xs', color: cfg.body_text_color, wrap: true, margin: 'xs' });
  }
  if (cfg.show_description && ev.description) {
    const icon = duty.isChief ? '👨‍💼' : '👥';
    detailsContents.push({ type: 'text', text: `${icon} ${duty.label} ${duty.formattedText}`, size: 'xs', color: cfg.body_text_color, wrap: true, margin: 'xs' });
  }
  if (cfg.show_coordinator && ev.coordinator_name) {
    detailsContents.push({
      type: 'text',
      text: `☎️ ผู้ประสาน: ${ev.coordinator_name}${ev.coordinator_phone ? ' (' + ev.coordinator_phone + ')' : ''}`,
      size: 'xs',
      color: cfg.body_text_color,
      wrap: true,
      margin: 'xs',
    });
  }
  if (cfg.show_creator && creator) {
    const creatorLabel = duty.isChief ? 'ผู้บันทึก:' : 'ลงนัด:';
    detailsContents.push({ type: 'text', text: `👨‍💼 ${creatorLabel} ${creator}`, size: 'xs', color: cfg.body_text_color, wrap: true, margin: 'sm' });
  }

  if (isCancelled && ev.cancel_reason) {
    detailsContents.push({ type: 'text', text: `❌ เหตุผลยกเลิก: ${ev.cancel_reason}`, size: 'xs', color: '#dc2626', wrap: true, margin: 'sm' });
  }
  if (isPostponed && (ev.postpone_date || ev.postpone_location || ev.postpone_description || ev.postpone_chairman)) {
    const postponeParts: string[] = [];
    if (ev.postpone_date) postponeParts.push(`⏭️ เลื่อนไปวันที่: ${formatThaiDate(ev.postpone_date, true, true)}`);
    else postponeParts.push('⏭️ เลื่อนกำหนดการ (รอระบุวันใหม่)');
    if (ev.postpone_location) postponeParts.push(`📍 สถานที่ใหม่: ${ev.postpone_location}`);
    if (ev.postpone_description) postponeParts.push(`👥 ผู้ปฏิบัติใหม่: ${ev.postpone_description}`);
    if (ev.postpone_chairman) postponeParts.push(`👤 ประธานใหม่: ${ev.postpone_chairman}`);
    detailsContents.push({ type: 'text', text: postponeParts.join('\n'), size: 'xs', color: '#d97706', wrap: true, margin: 'sm' });
  }

  const headerTitle = interpolateFlexVars(
    (tpl.header_title && tpl.header_title.trim()) || `${cfg.header_title_prefix || '📅 ตารางนัดหมายงาน'} ({{heading}})`,
    { heading: actionLabel || 'วันนี้', date: dateLabel }
  );
  const headerSubtitle = interpolateFlexVars(
    (tpl.header_subtitle && tpl.header_subtitle.trim()) || '{{date}}',
    { heading: actionLabel || 'วันนี้', date: dateLabel }
  );

  const bodyContents: Array<Record<string, unknown>> = [
    { type: 'text', text: cfg.section_heading || 'รายละเอียดกิจกรรม', weight: 'bold', size: 'sm', color: cfg.section_title_color },
  ];
  if (cfg.show_separator !== false) {
    bodyContents.push({ type: 'separator', margin: 'sm', color: sepColor });
  }
  bodyContents.push({
    type: 'box',
    layout: 'vertical',
    margin: 'md',
    spacing: bodySpacing,
    contents: detailsContents,
  });

  const bubbleRes = buildStandardFlexBubble({
    cfg,
    headerTitle,
    headerSubtitle,
    altText: `${actionLabel}: ${ev.title} (${dateLabel})`,
    bodyContents,
    buttonLabel: cfg.button_label || '🔗 ดูวาระงานเต็มรูปแบบ',
    buttonUri: targetUrl,
  });
  if ((bubbleRes.contents as Record<string, unknown>)?.header) {
    ((bubbleRes.contents as Record<string, unknown>).header as Record<string, unknown>).backgroundColor = headerBg;
    const hContents = (((bubbleRes.contents as Record<string, unknown>).header as Record<string, unknown>).contents || []) as Array<Record<string, unknown>>;
    if (hContents[0]) hContents[0].color = headerTextColor;
  }
  return bubbleRes;
}

export function buildAgendaBriefingText(targetDateYMD: string, heading: string): string {
  const data = store.getData();
  const events = data.events
    .filter((ev) => !ev.is_deleted && ev.date === targetDateYMD && ev.status === 'ปกติ')
    .sort((a, b) => (a.time_from || '').localeCompare(b.time_from || ''));

  if (store.expireCompletedDutyStatusesSync() > 0) {
    void store.expireCompletedDutyStatusesMySql();
  }
  const thaiDate = formatThaiDate(targetDateYMD, true, true);
  const awayToday = store.getAwayRecords({ dateYMD: targetDateYMD });
  const leavesOnly = awayToday.filter((p) => p.status_category === 'leave');
  const travelsOnly = awayToday.filter((p) => p.status_category === 'travel');

  const lines: string[] = [`📋 ${heading}`, `📅 ${thaiDate}`, ''];
  if (events.length === 0) {
    lines.push('✅ ไม่มีวาระงานที่กำหนดไว้ในวันนี้');
  } else {
    events.forEach((ev, idx) => {
      const duty = formatDutyOfficerForLine(ev.description);
      const icon = duty.isChief ? '👨‍💼' : '👥';
      lines.push(
        `${idx + 1}. ⏰ ${formatTimeHM(ev.time_from)}–${formatTimeHM(ev.time_to)} น.`,
        `   📌 ${ev.title}`,
        ev.location ? `   📍 ${ev.location}` : '',
        ev.chairman ? `   👤 ประธาน: ${ev.chairman}` : '',
        ev.Dress ? `   👔 แต่งกาย: ${ev.Dress}` : '',
        ev.description ? `   ${icon} ${duty.label} ${duty.formattedText}` : ''
      );
    });
  }

  if (leavesOnly.length > 0) {
    lines.push('', `🚫 บุคลากรลา (${leavesOnly.length} ราย):`);
    leavesOnly.forEach((lv) => {
      lines.push(`• ${lv.name} (${lv.leave_type})`);
    });
  }

  if (travelsOnly.length > 0) {
    lines.push('', `🚗 บุคลากรไปราชการ (${travelsOnly.length} ราย):`);
    travelsOnly.forEach((tr) => {
      lines.push(`• ${tr.name} (${tr.leave_type}${tr.location ? ' · ' + tr.location : ''})`);
    });
  }

  lines.push('', `🔗 ${getAppBaseUrl()}/desktop`);
  return lines.filter((l) => l !== '').join('\n');
}

export async function sendLinePush(
  messages: Array<Record<string, unknown>>,
  explicitTargetId: string | undefined,
  meta: { eventId?: number | null; eventTitle: string; mode: 'push' | 'daily' | 'test'; preview: string }
): Promise<{ ok: boolean; configured: boolean; message: string }> {
  const token = store.getEffectiveEnvConfig().lineChannelAccessToken;
  const cfg = getLineConfigStatus();
  const targetId = String(explicitTargetId || cfg.targetId || '').trim();

  if (!token) {
    store.logLineDelivery({
      event_id: meta.eventId ?? null,
      event_title: meta.eventTitle,
      mode: meta.mode,
      target_id: targetId || '(ยังไม่ระบุ)',
      status: 'unconfigured',
      message_preview: meta.preview,
      detail: 'ยังไม่ได้ตั้งค่า LINE_CHANNEL_ACCESS_TOKEN ในหน้าตั้งค่าระบบ (MySQL) หรือ Environment',
    });
    return {
      ok: false,
      configured: false,
      message: 'ยังไม่ได้ตั้งค่า LINE_CHANNEL_ACCESS_TOKEN ในหน้าตั้งค่าระบบ (บันทึกตัวอย่างข้อความลงประวัติแล้ว)',
    };
  }

  if (!targetId) {
    store.logLineDelivery({
      event_id: meta.eventId ?? null,
      event_title: meta.eventTitle,
      mode: meta.mode,
      target_id: '(ยังไม่ระบุ)',
      status: 'unconfigured',
      message_preview: meta.preview,
      detail: 'ยังไม่ได้ระบุ LINE Target Group ID / User ID',
    });
    return {
      ok: false,
      configured: false,
      message: 'กรุณาระบุ LINE Target Group ID หรือ User ID ก่อนส่งแจ้งเตือน',
    };
  }

  try {
    const resp = await fetch('https://api.line.me/v2/bot/message/push', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ to: targetId, messages }),
    });

    if (!resp.ok) {
      const errText = await resp.text();
      store.logLineDelivery({
        event_id: meta.eventId ?? null,
        event_title: meta.eventTitle,
        mode: meta.mode,
        target_id: targetId,
        status: 'failed',
        message_preview: meta.preview,
        detail: `LINE API ${resp.status}: ${errText.slice(0, 180)}`,
      });
      return { ok: false, configured: true, message: `LINE API ตอบกลับสถานะ ${resp.status}` };
    }

    store.logLineDelivery({
      event_id: meta.eventId ?? null,
      event_title: meta.eventTitle,
      mode: meta.mode,
      target_id: targetId,
      status: 'sent',
      message_preview: meta.preview,
      detail: 'ส่งข้อความผ่าน LINE Messaging API สำเร็จ',
    });
    return { ok: true, configured: true, message: 'ส่งแจ้งเตือนผ่าน LINE สำเร็จแล้ว' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Network error';
    store.logLineDelivery({
      event_id: meta.eventId ?? null,
      event_title: meta.eventTitle,
      mode: meta.mode,
      target_id: targetId,
      status: 'failed',
      message_preview: meta.preview,
      detail: msg,
    });
    return { ok: false, configured: true, message: `เกิดข้อผิดพลาดในการเชื่อมต่อ LINE: ${msg}` };
  }
}

function matchesReplyKeyword(lowerText: string, keyword: string): boolean {
  const kw = String(keyword || '').trim().toLowerCase();
  if (!kw) return false;
  if (/^[a-z0-9_-]{1,5}$/i.test(kw)) {
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return lowerText === kw || new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`, 'i').test(lowerText);
  }
  return lowerText.includes(kw);
}

function wrapReplyText(coreText: string, cfg: LineReplyConfig): string {
  const parts: string[] = [];
  if (cfg.header_prefix && cfg.header_prefix.trim()) parts.push(cfg.header_prefix.trim());
  parts.push(coreText.trim());
  if (cfg.footer_note && cfg.footer_note.trim()) parts.push(cfg.footer_note.trim());
  return parts.filter(Boolean).join('\n\n');
}

export interface LineReplyResolution {
  shouldReply: boolean;
  matched: boolean;
  reason: string;
  ruleLabel: string;
  messages: Array<Record<string, unknown>>;
  previewText: string;
  flexContents?: Record<string, unknown>;
}

export async function buildLineReplyForText(params: {
  text: string;
  sourceId: string;
  sourceType: 'user' | 'group' | 'room';
  ignoreDisabled?: boolean;
  configOverride?: LineReplyConfig;
}): Promise<LineReplyResolution> {
  const cfg = params.configOverride || getLineReplyConfig();
  if (!params.ignoreDisabled && !cfg.enabled) {
    return {
      shouldReply: false,
      matched: false,
      reason: 'LINE Reply ถูกปิดใช้งานอยู่',
      ruleLabel: '-',
      messages: [],
      previewText: '',
    };
  }

  if (params.sourceType === 'user' && !cfg.reply_in_private) {
    return {
      shouldReply: false,
      matched: false,
      reason: 'ปิดการตอบกลับในแชทส่วนตัว (1:1)',
      ruleLabel: '-',
      messages: [],
      previewText: '',
    };
  }
  if ((params.sourceType === 'group' || params.sourceType === 'room') && !cfg.reply_in_groups) {
    return {
      shouldReply: false,
      matched: false,
      reason: 'ปิดการตอบกลับในกลุ่ม / ห้องแชท',
      ruleLabel: '-',
      messages: [],
      previewText: '',
    };
  }

  const rawText = String(params.text || '').trim();
  const lower = rawText.toLowerCase();
  const matchedRule: LineReplyRule | undefined = (cfg.rules || []).find(
    (r) => r.enabled && Array.isArray(r.keywords) && r.keywords.some((kw) => matchesReplyKeyword(lower, kw))
  );

  const now = getBangkokNow();
  const today = formatYMD(now);
  const tomorrow = addDays(now, 1);

  if (!matchedRule) {
    const { tpl: fbTpl } = resolveTemplateFlexConfig('fallback');
    const fbRawMsg = (cfg.fallback_message && cfg.fallback_message.trim()) || (fbTpl.body_intro && fbTpl.body_intro.trim()) || '';
    if (cfg.fallback_enabled && fbRawMsg) {
      const fb = wrapReplyText(fbRawMsg, cfg);
      if (cfg.reply_format === 'flex' || fbTpl.always_use_flex) {
        const flex = buildFallbackFlexMessage(cfg, rawText);
        return {
          shouldReply: true,
          matched: false,
          reason: 'ใช้ข้อความตอบกลับสำรองเมื่อไม่พบคำสั่ง (Fallback Flex)',
          ruleLabel: 'ข้อความสำรอง (Fallback)',
          messages: [flex],
          previewText: typeof flex.altText === 'string' ? flex.altText : fb,
          flexContents: flex.contents as Record<string, unknown>,
        };
      }
      return {
        shouldReply: true,
        matched: false,
        reason: 'ใช้ข้อความตอบกลับเริ่มต้น (Fallback)',
        ruleLabel: 'ข้อความเริ่มต้น (Fallback)',
        messages: [{ type: 'text', text: fb }],
        previewText: fb,
      };
    }
    return {
      shouldReply: false,
      matched: false,
      reason: 'ไม่พบคำสั่งที่ตรงกับเงื่อนไขและปิดการตอบกลับอัตโนมัติทั่วไปอยู่',
      ruleLabel: '-',
      messages: [],
      previewText: '',
    };
  }

  let messages: Array<Record<string, unknown>> = [];
  let previewText = '';

  if (matchedRule.action === 'agenda_today') {
    const core = buildAgendaBriefingText(today, 'วาระงานประจำวันนี้');
    previewText = wrapReplyText(core, cfg);
    if (cfg.reply_format === 'flex') {
      const events = store.getData().events
        .filter((ev) => !ev.is_deleted && ev.date === today && ev.status === 'ปกติ')
        .sort((a, b) => (a.time_from || '').localeCompare(b.time_from || ''));
      const flex = buildDigestFlexMessage(today, 'วันนี้', events);
      messages = [flex];
      return {
        shouldReply: true,
        matched: true,
        reason: `ตรงกับคำสั่ง: ${matchedRule.label}`,
        ruleLabel: matchedRule.label,
        messages,
        previewText: typeof flex.altText === 'string' ? flex.altText : previewText,
        flexContents: flex.contents as Record<string, unknown>,
      };
    } else {
      messages = [{ type: 'text', text: previewText }];
    }
  } else if (matchedRule.action === 'agenda_tomorrow') {
    const core = buildAgendaBriefingText(tomorrow, 'วาระงานวันพรุ่งนี้');
    previewText = wrapReplyText(core, cfg);
    if (cfg.reply_format === 'flex') {
      const events = store.getData().events
        .filter((ev) => !ev.is_deleted && ev.date === tomorrow && ev.status === 'ปกติ')
        .sort((a, b) => (a.time_from || '').localeCompare(b.time_from || ''));
      const flex = buildDigestFlexMessage(tomorrow, 'วันพรุ่งนี้', events);
      messages = [flex];
      return {
        shouldReply: true,
        matched: true,
        reason: `ตรงกับคำสั่ง: ${matchedRule.label}`,
        ruleLabel: matchedRule.label,
        messages,
        previewText: typeof flex.altText === 'string' ? flex.altText : previewText,
        flexContents: flex.contents as Record<string, unknown>,
      };
    } else {
      messages = [{ type: 'text', text: previewText }];
    }
  } else if (matchedRule.action === 'agenda_week') {
    previewText = wrapReplyText(buildWeekAgendaText(), cfg);
    if (cfg.reply_format === 'flex') {
      const flex = buildWeekDigestFlexMessage();
      messages = [flex];
      return {
        shouldReply: true,
        matched: true,
        reason: `ตรงกับคำสั่ง: ${matchedRule.label}`,
        ruleLabel: matchedRule.label,
        messages,
        previewText: typeof flex.altText === 'string' ? flex.altText : previewText,
        flexContents: flex.contents as Record<string, unknown>,
      };
    } else {
      messages = [{ type: 'text', text: previewText }];
    }
  } else if (matchedRule.action === 'away_status') {
    await store.expireCompletedDutyStatuses();
    const nowSQL = formatDateTimeSQL(now);
    const activeToday = mergeAwayRecords(
      store.getAwayRecords({ nowSQL }),
      store.getAwayRecords({ dateYMD: today })
    );
    const leavesOnly = activeToday.filter((p) => p.status_category === 'leave');
    const travelsOnly = activeToday.filter((p) => p.status_category === 'travel');
    const parts: string[] = [];
    if (leavesOnly.length) {
      parts.push(`🚫 บุคลากรลา (${leavesOnly.length} ราย):`, ...leavesOnly.map((l) => `• ${l.name} (${l.leave_type})`));
    }
    if (travelsOnly.length) {
      if (parts.length) parts.push('');
      parts.push(
        `🚗 บุคลากรไปราชการ (${travelsOnly.length} ราย):`,
        ...travelsOnly.map((t) => `• ${t.name} (${t.leave_type}${t.location ? ' · ' + t.location : ''})`)
      );
    }
    const core = parts.length ? parts.join('\n') : '✅ วันนี้เจ้าหน้าที่ปฏิบัติราชการครบทุกนาย';
    previewText = wrapReplyText(core, cfg);
    if (cfg.reply_format === 'flex') {
      const flex = buildAwayStatusFlexMessage({ todayYMD: today, nowSQL });
      messages = [flex];
      return {
        shouldReply: true,
        matched: true,
        reason: `ตรงกับคำสั่ง: ${matchedRule.label}`,
        ruleLabel: matchedRule.label,
        messages,
        previewText: typeof flex.altText === 'string' ? flex.altText : previewText,
        flexContents: flex.contents as Record<string, unknown>,
      };
    } else {
      messages = [{ type: 'text', text: previewText }];
    }
  } else if (matchedRule.action === 'source_id') {
    const typeLabel = params.sourceType === 'group' ? 'Group ID' : params.sourceType === 'room' ? 'Room ID' : 'User ID';
    const customPrefix = matchedRule.custom_response?.trim();
    const core = `${customPrefix || `🆔 รหัส ${typeLabel} สำหรับตั้งค่ารับแจ้งเตือน LINE:`}\n${params.sourceId || 'ไม่พบรหัส'}`;
    previewText = wrapReplyText(core, cfg);
    if (cfg.reply_format === 'flex') {
      const flex = buildSourceIdFlexMessage(params.sourceId, params.sourceType, customPrefix);
      messages = [flex];
      return {
        shouldReply: true,
        matched: true,
        reason: `ตรงกับคำสั่ง: ${matchedRule.label}`,
        ruleLabel: matchedRule.label,
        messages,
        previewText: typeof flex.altText === 'string' ? flex.altText : previewText,
        flexContents: flex.contents as Record<string, unknown>,
      };
    } else {
      messages = [{ type: 'text', text: previewText }];
    }
  } else if (matchedRule.action === 'help_menu') {
    const customMenuText = matchedRule.custom_response?.trim() || '';
    if (customMenuText) {
      previewText = wrapReplyText(customMenuText, cfg);
    } else {
      const activeLines = (cfg.rules || [])
        .filter((r) => r.enabled)
        .map((r) => `• พิมพ์ "${(r.keywords || []).slice(0, 2).join('" / "')}" — ${r.label}`);
      const brand = store.getResolvedBranding();
      const core = [`📌 คำสั่งระบบตารางงาน ${brand.shortSubtitle}`, ...activeLines].join('\n');
      previewText = wrapReplyText(core, cfg);
    }
    if (cfg.reply_format === 'flex') {
      const flex = buildHelpMenuFlexMessage(cfg, customMenuText);
      messages = [flex];
      return {
        shouldReply: true,
        matched: true,
        reason: `ตรงกับคำสั่ง: ${matchedRule.label}`,
        ruleLabel: matchedRule.label,
        messages,
        previewText: typeof flex.altText === 'string' ? flex.altText : previewText,
        flexContents: flex.contents as Record<string, unknown>,
      };
    } else {
      messages = [{ type: 'text', text: previewText }];
    }
  } else if (matchedRule.action === 'custom_text') {
    const customBody = String(matchedRule.custom_response || '').trim();
    if (!customBody) {
      return {
        shouldReply: false,
        matched: true,
        reason: `คำสั่ง "${matchedRule.label}" ยังไม่ได้กำหนดข้อความตอบกลับ`,
        ruleLabel: matchedRule.label,
        messages: [],
        previewText: '',
      };
    }
    previewText = wrapReplyText(customBody, cfg);
    if (cfg.reply_format === 'flex') {
      const flex = buildCustomTextFlexMessage(matchedRule, customBody);
      messages = [flex];
      return {
        shouldReply: true,
        matched: true,
        reason: `ตรงกับคำสั่ง: ${matchedRule.label}`,
        ruleLabel: matchedRule.label,
        messages,
        previewText: typeof flex.altText === 'string' ? flex.altText : previewText,
        flexContents: flex.contents as Record<string, unknown>,
      };
    }
    messages = [{ type: 'text', text: previewText }];
  }

  return {
    shouldReply: messages.length > 0,
    matched: true,
    reason: `ตรงกับคำสั่ง: ${matchedRule.label}`,
    ruleLabel: matchedRule.label,
    messages,
    previewText,
  };
}

export async function replyLineMessage(
  replyToken: string,
  messages: Array<Record<string, unknown>>
): Promise<{ ok: boolean; status?: number; detail?: string }> {
  const cfg = getLineReplyConfig();
  if (!cfg.enabled) {
    return { ok: false, detail: 'LINE Reply ถูกปิดใช้งานอยู่' };
  }
  const token = store.getEffectiveEnvConfig().lineChannelAccessToken;
  if (!token) {
    return { ok: false, detail: 'ยังไม่ได้ตั้งค่า LINE_CHANNEL_ACCESS_TOKEN ในหน้าตั้งค่าระบบ (MySQL) หรือ Environment' };
  }
  if (!replyToken || messages.length === 0) {
    return { ok: false, detail: 'ไม่มี replyToken หรือข้อความสำหรับตอบกลับ' };
  }
  try {
    const resp = await fetch('https://api.line.me/v2/bot/message/reply', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ replyToken, messages }),
    });
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      return { ok: false, status: resp.status, detail: `LINE API ${resp.status}: ${errText.slice(0, 180)}` };
    }
    return { ok: true, status: resp.status, detail: 'ตอบกลับข้อความผ่าน LINE Reply API สำเร็จ' };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : 'Network error' };
  }
}

export async function fetchLineSourceDisplayName(
  sourceType: 'user' | 'group' | 'room',
  targetId: string
): Promise<string> {
  const token = store.getEffectiveEnvConfig().lineChannelAccessToken;
  if (!token || !targetId || sourceType === 'room') return '';
  const url =
    sourceType === 'group'
      ? `https://api.line.me/v2/bot/group/${encodeURIComponent(targetId)}/summary`
      : `https://api.line.me/v2/bot/profile/${encodeURIComponent(targetId)}`;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const resp = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) return '';
    const json = (await resp.json()) as { groupName?: string; displayName?: string };
    return String(json.groupName || json.displayName || '').trim();
  } catch {
    return '';
  }
}

export interface LineBotProfileDiagnostics {
  configured: boolean;
  ok: boolean;
  message: string;
  checkedAt?: string;
  bot?: {
    userId: string;
    basicId: string;
    displayName: string;
    pictureUrl?: string;
    chatMode?: string;
    markAsReadMode?: string;
  };
  quota?: {
    type: string;
    limit: number | null;
    used: number | null;
  };
  webhook?: {
    endpoint: string;
    active: boolean;
  } | null;
}

export async function fetchLineBotProfileAndQuota(): Promise<LineBotProfileDiagnostics> {
  const token = store.getEffectiveEnvConfig().lineChannelAccessToken;
  const checkedAt = formatTimeHM(formatDateTimeSQL(getBangkokNow()).slice(11, 16)) || new Date().toTimeString().slice(0, 5);
  if (!token) {
    return {
      configured: false,
      ok: false,
      checkedAt,
      message: 'ยังไม่ได้ตั้งค่า LINE_CHANNEL_ACCESS_TOKEN ในหน้าตั้งค่าระบบ (MySQL) หรือ Environment',
    };
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const headers = { Authorization: `Bearer ${token}` };
    const [infoRes, quotaRes, usageRes, webhookRes] = await Promise.all([
      fetch('https://api.line.me/v2/bot/info', { headers, signal: controller.signal }),
      fetch('https://api.line.me/v2/bot/message/quota', { headers, signal: controller.signal }).catch(() => null),
      fetch('https://api.line.me/v2/bot/message/quota/consumption', { headers, signal: controller.signal }).catch(() => null),
      fetch('https://api.line.me/v2/bot/channel/webhook/endpoint', { headers, signal: controller.signal }).catch(() => null),
    ]);
    clearTimeout(timer);

    if (!infoRes.ok) {
      const errText = await infoRes.text().catch(() => '');
      return {
        configured: true,
        ok: false,
        checkedAt,
        message: `ตรวจสอบ LINE Official Account ไม่สำเร็จ (HTTP ${infoRes.status})${errText ? ': ' + errText.slice(0, 120) : ''}`,
      };
    }

    const botJson = (await infoRes.json()) as {
      userId?: string;
      basicId?: string;
      displayName?: string;
      pictureUrl?: string;
      chatMode?: string;
      markAsReadMode?: string;
    };
    let quotaType = 'limited';
    let quotaLimit: number | null = 1000;
    let quotaUsed: number | null = 0;

    if (quotaRes && quotaRes.ok) {
      const qJson = (await quotaRes.json().catch(() => ({}))) as { type?: string; value?: number };
      quotaType = String(qJson.type || 'limited');
      quotaLimit = typeof qJson.value === 'number' ? qJson.value : 1000;
    } else {
      quotaType = 'limited';
      quotaLimit = 1000;
    }
    if (usageRes && usageRes.ok) {
      const uJson = (await usageRes.json().catch(() => ({}))) as { totalUsage?: number };
      quotaUsed = typeof uJson.totalUsage === 'number' ? uJson.totalUsage : 0;
    } else {
      quotaUsed = 0;
    }

    let webhook: { endpoint: string; active: boolean } | null = null;
    if (webhookRes && webhookRes.ok) {
      const wJson = (await webhookRes.json().catch(() => null)) as { endpoint?: string; active?: boolean } | null;
      if (wJson) {
        webhook = {
          endpoint: String(wJson.endpoint || ''),
          active: Boolean(wJson.active),
        };
      }
    }

    const replyOn = getLineReplyConfig().enabled;
    return {
      configured: true,
      ok: true,
      checkedAt,
      message: `เชื่อมต่อบัญชี ${botJson.displayName || 'LINE OA'} สำเร็จ (Auto-Reply: ${replyOn ? 'เปิดใช้งาน' : 'ปิดใช้งาน'})`,
      bot: {
        userId: String(botJson.userId || ''),
        basicId: String(botJson.basicId || ''),
        displayName: String(botJson.displayName || ''),
        pictureUrl: botJson.pictureUrl ? String(botJson.pictureUrl) : undefined,
        chatMode: botJson.chatMode ? String(botJson.chatMode) : undefined,
        markAsReadMode: botJson.markAsReadMode ? String(botJson.markAsReadMode) : undefined,
      },
      quota: {
        type: quotaType,
        limit: quotaLimit,
        used: quotaUsed,
      },
      webhook,
    };
  } catch (err) {
    return {
      configured: true,
      ok: false,
      checkedAt,
      message: `ไม่สามารถเชื่อมต่อ LINE API ได้: ${err instanceof Error ? err.message : 'Network error'}`,
    };
  }
}

export function buildWeekAgendaText(): string {
  const now = getBangkokNow();
  const start = formatYMD(now);
  const end = addDays(now, 6);
  const events = store.getData().events
    .filter((ev) => !ev.is_deleted && ev.date && ev.date >= start && ev.date <= end && ev.status === 'ปกติ')
    .sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.time_from || '').localeCompare(b.time_from || ''));

  const brand = store.getResolvedBranding();
  const lines: string[] = [`📆 วาระงานล่วงหน้า 7 วัน — ${brand.shortSubtitle}`, ''];
  if (events.length === 0) {
    lines.push('ไม่มีวาระงานในช่วง 7 วันข้างหน้า');
  } else {
    events.slice(0, 12).forEach((ev, idx) => {
      lines.push(
        `${idx + 1}. ${formatThaiDate(ev.date || '', false, true)} (${formatTimeHM(ev.time_from)} น.)`,
        `   • ${ev.title}`
      );
    });
  }
  lines.push('', `🔗 ${getAppBaseUrl()}/desktop`);
  return lines.join('\n');
}

export function buildDigestFlexMessage(
  targetDateYMD: string,
  headingBadge: string,
  events: EventItem[],
  options?: { assigneeNames?: string[]; templateKey?: 'agenda_today' | 'agenda_tomorrow'; flexConfigOverride?: LineFlexTemplateConfig }
): Record<string, unknown> {
  const inferredKey: LineFlexTemplateKey =
    options?.templateKey || (headingBadge.includes('พรุ่งนี้') ? 'agenda_tomorrow' : 'agenda_today');
  const { tpl, eff: cfg } = resolveTemplateFlexConfig(inferredKey, options?.flexConfigOverride);
  const thaiDate = formatThaiDate(targetDateYMD, true, true);
  const targetUrl = cfg.button_url.trim() || `${getAppBaseUrl()}/desktop`;
  const assigneeNames = (options?.assigneeNames || []).map((n) => n.trim()).filter(Boolean);
  const assigneeLabel = assigneeNames.join(', ');
  const sepColor = cfg.separator_color || '#e2e8f0';
  const titleColor = cfg.title_text_color || '#0f172a';
  const bodySpacing = cfg.body_spacing || 'sm';
  const maxEvents = Math.max(1, Math.min(20, Number(cfg.max_events || 8)));

  const headerTitle = interpolateFlexVars(
    (tpl.header_title && tpl.header_title.trim()) || `${cfg.header_title_prefix || '📅 ตารางนัดหมายงาน'} (${headingBadge})`,
    { heading: headingBadge, date: thaiDate, count: String(events.length), assignee: assigneeLabel || '-' }
  );
  const headerSubtitle = interpolateFlexVars(
    (tpl.header_subtitle && tpl.header_subtitle.trim()) || '{{date}}',
    { heading: headingBadge, date: thaiDate, count: String(events.length), assignee: assigneeLabel || '-' }
  );

  const defaultAltText = assigneeLabel
    ? `📌 วาระงานที่ได้รับมอบหมาย (${assigneeLabel}) — ${thaiDate}`
    : `${headerTitle} — ${thaiDate}`;

  if (cfg.use_custom_json && cfg.custom_json.trim()) {
    const first = events[0];
    const duty = first ? formatDutyOfficerForLine(first.description) : { label: 'มอบหมาย:', formattedText: '-' };
    const customFlex = tryBuildCustomJsonFlex(
      cfg,
      {
        heading: headingBadge,
        date: thaiDate,
        count: String(events.length),
        title: first?.title || tpl.empty_message || 'ไม่มีวาระงาน',
        time: first?.time_from ? `${formatTimeHM(first.time_from)} น.` : 'ไม่ระบุเวลา',
        location: first?.location || '-',
        chairman: first?.chairman || '-',
        dress: first?.Dress || '-',
        department: first?.department || '-',
        coordinator: first?.coordinator_name || '-',
        description: duty.formattedText || '-',
        creator: first ? (first.coordinator_name || first.updated_by || first.created_by || 'หน.ปภ') : '-',
        url: targetUrl,
        assignee: assigneeLabel || '-',
      },
      defaultAltText
    );
    if (customFlex) return customFlex;
  }

  const bodyContents: Array<Record<string, unknown>> = [
    {
      type: 'box',
      layout: 'horizontal',
      contents: [
        { type: 'text', text: cfg.section_heading || 'รายละเอียดกิจกรรม', weight: 'bold', size: 'sm', color: cfg.section_title_color, flex: 2 },
        { type: 'text', text: `${events.length} งาน`, weight: 'bold', size: 'xs', color: cfg.time_color, align: 'end', flex: 1 },
      ],
    },
  ];
  if (cfg.show_separator !== false) {
    bodyContents.push({ type: 'separator', margin: 'sm', color: sepColor });
  }
  if (tpl.body_intro && tpl.body_intro.trim()) {
    bodyContents.push({
      type: 'text',
      text: interpolateFlexVars(tpl.body_intro.trim(), { heading: headingBadge, date: thaiDate, count: String(events.length) }),
      size: 'xs',
      color: cfg.body_text_color,
      wrap: true,
      margin: 'sm',
    });
  }
  if (assigneeLabel) {
    bodyContents.push({
      type: 'text',
      text: `🎯 ผู้ได้รับมอบหมาย: ${assigneeLabel}`,
      size: 'xs',
      weight: 'bold',
      color: cfg.section_title_color,
      wrap: true,
      margin: 'sm',
    });
  }

  if (events.length === 0) {
    bodyContents.push({
      type: 'text',
      text: (tpl.empty_message && tpl.empty_message.trim()) || '✅ ไม่มีวาระงานที่บันทึกไว้ในวันดังกล่าว',
      size: 'sm',
      color: cfg.body_text_color,
      wrap: true,
      margin: 'lg',
    });
  } else {
    events.slice(0, maxEvents).forEach((ev, idx) => {
      const timeLabel = ev.time_from
        ? `${formatTimeHM(ev.time_from)}${ev.time_to ? '–' + formatTimeHM(ev.time_to) : ''} น.`
        : 'ไม่ระบุเวลา';
      const topRow: Array<Record<string, unknown>> = [
        { type: 'text', text: `${cfg.mission_prefix || '📢 ภารกิจ'}ที่ ${idx + 1}`, size: 'xs', weight: 'bold', color: cfg.section_title_color, flex: 1 },
      ];
      if (cfg.show_time) {
        topRow.push({ type: 'text', text: `⏰ ${timeLabel}`, size: 'xs', weight: 'bold', color: cfg.time_color, align: 'end', flex: 2 });
      }
      const itemContents: Array<Record<string, unknown>> = [
        { type: 'box', layout: 'horizontal', contents: topRow },
        {
          type: 'text',
          text: `📝 ${ev.title || '-'}`,
          size: 'sm',
          weight: 'bold',
          color: titleColor,
          wrap: true,
          margin: 'sm',
        },
      ];
      if (cfg.show_location && ev.location) {
        itemContents.push({ type: 'text', text: `📍 สถานที่: ${ev.location}`, size: 'xs', color: cfg.body_text_color, wrap: true, margin: 'sm' });
      }
      if (cfg.show_chairman && ev.chairman) {
        itemContents.push({ type: 'text', text: `👤 ประธาน: ${ev.chairman}`, size: 'xs', color: cfg.body_text_color, wrap: true, margin: 'xs' });
      }
      if (cfg.show_department && ev.department) {
        itemContents.push({ type: 'text', text: `🏛️ หน่วยงาน: ${ev.department}`, size: 'xs', color: cfg.body_text_color, wrap: true, margin: 'xs' });
      }
      if (cfg.show_dress && ev.Dress) {
        itemContents.push({ type: 'text', text: `👔 การแต่งกาย: ${ev.Dress}`, size: 'xs', color: cfg.body_text_color, wrap: true, margin: 'xs' });
      }
      if (cfg.show_description && ev.description) {
        const duty = formatDutyOfficerForLine(ev.description);
        const icon = duty.isChief ? '👨‍💼' : '👥';
        itemContents.push({ type: 'text', text: `${icon} ${duty.label} ${duty.formattedText}`, size: 'xs', color: cfg.body_text_color, wrap: true, margin: 'xs' });
      }
      if (cfg.show_coordinator && ev.coordinator_name) {
        itemContents.push({
          type: 'text',
          text: `☎️ ผู้ประสาน: ${ev.coordinator_name}${ev.coordinator_phone ? ' (' + ev.coordinator_phone + ')' : ''}`,
          size: 'xs',
          color: cfg.body_text_color,
          wrap: true,
          margin: 'xs',
        });
      }
      const creator = ev.coordinator_name || ev.updated_by || ev.created_by || 'หน.ปภ';
      if (cfg.show_creator && creator) {
        const duty = formatDutyOfficerForLine(ev.description);
        const creatorLabel = duty.isChief ? 'ผู้บันทึก:' : 'ลงนัด:';
        itemContents.push({ type: 'text', text: `👨‍💼 ${creatorLabel} ${creator}`, size: 'xs', color: cfg.body_text_color, wrap: true, margin: 'xs' });
      }

      bodyContents.push({
        type: 'box',
        layout: 'vertical',
        margin: 'md',
        spacing: bodySpacing,
        contents: itemContents,
      });

      if (cfg.show_separator !== false && idx < Math.min(events.length, maxEvents) - 1) {
        bodyContents.push({ type: 'separator', margin: 'md', color: sepColor });
      }
    });

    if (events.length > maxEvents) {
      bodyContents.push({
        type: 'text',
        text: `...และอีก ${events.length - maxEvents} วาระงาน กดปุ่มด้านล่างเพื่อดูทั้งหมด`,
        size: 'xs',
        color: '#64748b',
        align: 'center',
        wrap: true,
        margin: 'md',
      });
    }
  }

  return buildStandardFlexBubble({
    cfg,
    headerTitle,
    headerSubtitle,
    altText: defaultAltText,
    bodyContents,
    buttonLabel: cfg.button_label || '🔗 ดูวาระงานเต็มรูปแบบ',
    buttonUri: targetUrl,
  });
}

type AwayRecordItem = ReturnType<typeof store.getAwayRecords>[number];

function awayRecordKey(rec: AwayRecordItem): string {
  return `${rec.status_category}_${rec.leave_id ?? rec.travel_id ?? rec.id}`;
}

function mergeAwayRecords(primary: AwayRecordItem[], secondary: AwayRecordItem[]): AwayRecordItem[] {
  const seen = new Set<string>();
  const out: AwayRecordItem[] = [];
  for (const item of [...primary, ...secondary]) {
    const key = awayRecordKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function formatAwayRangeLabel(startDT?: string | null, endDT?: string | null): string {
  const s = String(startDT || '').trim().replace('T', ' ');
  const e = String(endDT || '').trim().replace('T', ' ');
  const sDate = s.slice(0, 10);
  const eDate = e.slice(0, 10);
  const sTime = s.length >= 16 ? s.slice(11, 16) : '';
  const eTime = e.length >= 16 ? e.slice(11, 16) : '';
  if (!sDate && !eDate) return 'ไม่ระบุช่วงเวลา';
  if (sDate && (!eDate || sDate === eDate)) {
    const dText = formatThaiDate(sDate, false, true);
    if (sTime && eTime) return `${dText} (${sTime}–${eTime} น.)`;
    return dText;
  }
  const sText = sDate ? formatThaiDate(sDate, false, true) : '-';
  const eText = eDate ? formatThaiDate(eDate, false, true) : '-';
  if (sTime && eTime) return `${sText} ${sTime} น. – ${eText} ${eTime} น.`;
  return `${sText} – ${eText}`;
}

function buildStandardFlexBubble(params: {
  cfg: LineFlexTemplateConfig;
  headerTitle: string;
  headerSubtitle: string;
  altText: string;
  bodyContents: Array<Record<string, unknown>>;
  buttonLabel: string;
  buttonUri: string;
}): Record<string, unknown> {
  const { cfg, headerTitle, headerSubtitle, altText, bodyContents, buttonLabel, buttonUri } = params;
  const safeUri = /^https?:\/\//i.test(buttonUri) ? buttonUri : `${getAppBaseUrl()}/desktop`;
  const safeBtnLabel = Array.from(String(buttonLabel || '🔗 ดูรายละเอียดเพิ่มเติม')).slice(0, 38).join('');
  const safeAltText = Array.from(String(altText || headerTitle || 'แจ้งเตือนระบบตารางงาน')).slice(0, 390).join('');
  const headerAlign = cfg.header_align || 'center';
  const headerPad = getHeaderPaddingPx(cfg.header_padding);
  const cardBg = cfg.card_bg_color || '#ffffff';
  const btnStyle = cfg.button_style || 'primary';
  const showFooterBtn = cfg.show_footer_button !== false;

  const footerContents: Array<Record<string, unknown>> = [];
  if (showFooterBtn) {
    const btnObj: Record<string, unknown> = {
      type: 'button',
      style: btnStyle,
      height: 'sm',
      action: {
        type: 'uri',
        label: safeBtnLabel,
        uri: safeUri,
      },
    };
    if (btnStyle !== 'link') {
      btnObj.color = cfg.button_bg;
    }
    footerContents.push(btnObj);
  }
  if (cfg.footer_note.trim()) {
    footerContents.push({
      type: 'text',
      text: cfg.footer_note.trim(),
      size: 'xxs',
      color: '#64748b',
      align: 'center',
      wrap: true,
      margin: showFooterBtn ? 'sm' : 'none',
    });
  }

  const headerContents: Array<Record<string, unknown>> = [
    {
      type: 'text',
      text: headerTitle,
      color: cfg.header_text_color,
      weight: 'bold',
      size: 'md',
      align: headerAlign,
      wrap: true,
    },
  ];
  if (headerSubtitle && headerSubtitle.trim()) {
    headerContents.push({
      type: 'text',
      text: headerSubtitle,
      color: cfg.header_text_color,
      weight: 'bold',
      size: 'sm',
      align: headerAlign,
      wrap: true,
      margin: 'sm',
    });
  }

  const bubble: Record<string, unknown> = {
    type: 'bubble',
    size: cfg.bubble_size || 'giga',
    header: {
      type: 'box',
      layout: 'vertical',
      backgroundColor: cfg.header_bg,
      paddingAll: headerPad,
      contents: headerContents,
    },
    body: {
      type: 'box',
      layout: 'vertical',
      backgroundColor: cardBg,
      spacing: cfg.body_spacing || 'sm',
      paddingAll: '16px',
      contents: bodyContents,
    },
  };

  if (footerContents.length > 0) {
    bubble.footer = {
      type: 'box',
      layout: 'vertical',
      backgroundColor: cardBg,
      paddingAll: '14px',
      contents: footerContents,
    };
  }

  return {
    type: 'flex',
    altText: safeAltText,
    contents: bubble,
  };
}

export function buildWeekDigestFlexMessage(options?: {
  assigneeNames?: string[];
  eventsOverride?: EventItem[];
  flexConfigOverride?: LineFlexTemplateConfig;
}): Record<string, unknown> {
  const { tpl, eff: cfg } = resolveTemplateFlexConfig('agenda_week', options?.flexConfigOverride);
  const now = getBangkokNow();
  const start = formatYMD(now);
  const end = addDays(now, 6);
  const sortByDateTime = (a: EventItem, b: EventItem) =>
    (a.date || '').localeCompare(b.date || '') || (a.time_from || '').localeCompare(b.time_from || '');

  const events = (
    options?.eventsOverride ??
    store.getData().events.filter((ev) => !ev.is_deleted && ev.date && ev.date >= start && ev.date <= end && ev.status === 'ปกติ')
  ).slice().sort(sortByDateTime);

  const rangeLabel = `${formatThaiDate(start, false, true)} – ${formatThaiDate(end, false, true)}`;
  const assigneeNames = (options?.assigneeNames || []).map((n) => n.trim()).filter(Boolean);
  const assigneeLabel = assigneeNames.join(', ');
  const headingBadge = assigneeLabel ? 'มอบหมาย · 7 วัน' : 'ล่วงหน้า 7 วัน';
  const targetUrl = cfg.button_url.trim() || `${getAppBaseUrl()}/desktop`;
  const sepColor = cfg.separator_color || '#e2e8f0';
  const titleColor = cfg.title_text_color || '#0f172a';
  const maxDisplay = Math.max(1, Math.min(20, Number(cfg.max_events || 10)));

  const headerTitle = interpolateFlexVars(
    (tpl.header_title && tpl.header_title.trim()) || `${cfg.header_title_prefix || '🗓️ ตารางนัดหมายล่วงหน้า'} (${headingBadge})`,
    { heading: headingBadge, range: rangeLabel, count: String(events.length), assignee: assigneeLabel || '-' }
  );
  const headerSubtitle = interpolateFlexVars(
    (tpl.header_subtitle && tpl.header_subtitle.trim()) || '{{range}}',
    { heading: headingBadge, range: rangeLabel, count: String(events.length), assignee: assigneeLabel || '-' }
  );

  if (cfg.use_custom_json && cfg.custom_json.trim()) {
    const first = events[0];
    const customFlex = tryBuildCustomJsonFlex(
      cfg,
      {
        heading: headingBadge,
        date: rangeLabel,
        range: rangeLabel,
        count: String(events.length),
        title: first?.title || tpl.empty_message || 'ไม่มีวาระงาน',
        time: first?.time_from ? `${formatTimeHM(first.time_from)} น.` : 'ไม่ระบุเวลา',
        location: first?.location || '-',
        chairman: first?.chairman || '-',
        dress: first?.Dress || '-',
        description: first?.description || '-',
        creator: first ? (first.coordinator_name || first.updated_by || first.created_by || 'หน.ปภ') : '-',
        url: targetUrl,
        assignee: assigneeLabel || '-',
      },
      `${headerTitle} — ${rangeLabel}`
    );
    if (customFlex) return customFlex;
  }

  const bodyContents: Array<Record<string, unknown>> = [
    {
      type: 'box',
      layout: 'horizontal',
      contents: [
        { type: 'text', text: cfg.section_heading || '📆 สรุปภารกิจล่วงหน้า 7 วัน', weight: 'bold', size: 'sm', color: cfg.section_title_color, flex: 2 },
        { type: 'text', text: `${events.length} รายการ`, weight: 'bold', size: 'xs', color: cfg.time_color, align: 'end', flex: 1 },
      ],
    },
  ];
  if (cfg.show_separator !== false) {
    bodyContents.push({ type: 'separator', margin: 'sm', color: sepColor });
  }

  if (assigneeLabel) {
    bodyContents.push({
      type: 'text',
      text: `🎯 ผู้ได้รับมอบหมาย: ${assigneeLabel}`,
      size: 'xs',
      weight: 'bold',
      color: cfg.section_title_color,
      wrap: true,
      margin: 'sm',
    });
  }

  if (events.length === 0) {
    bodyContents.push({
      type: 'text',
      text: (tpl.empty_message && tpl.empty_message.trim()) || '✅ ไม่มีวาระงานที่บันทึกไว้ในช่วง 7 วันข้างหน้า',
      size: 'sm',
      color: cfg.body_text_color,
      wrap: true,
      margin: 'lg',
    });
  } else {
    const shownEvents = events.slice(0, maxDisplay);
    const byDate = new Map<string, EventItem[]>();
    for (const ev of shownEvents) {
      const key = ev.date || start;
      const list = byDate.get(key) || [];
      list.push(ev);
      byDate.set(key, list);
    }

    const dayEntries = Array.from(byDate.entries());
    dayEntries.forEach(([dateKey, dayEvents], dayIdx) => {
      bodyContents.push({
        type: 'box',
        layout: 'horizontal',
        backgroundColor: '#f1f5f9',
        cornerRadius: '8px',
        paddingAll: '8px',
        margin: dayIdx === 0 ? 'sm' : 'md',
        contents: [
          {
            type: 'text',
            text: `📅 ${formatThaiDate(dateKey, true, true)}`,
            size: 'xs',
            weight: 'bold',
            color: cfg.section_title_color,
            wrap: true,
            flex: 3,
          },
          {
            type: 'text',
            text: `${dayEvents.length} งาน`,
            size: 'xs',
            weight: 'bold',
            color: cfg.time_color,
            align: 'end',
            flex: 1,
          },
        ],
      });

      dayEvents.forEach((ev, evIdx) => {
        const timeLabel = ev.time_from
          ? `${formatTimeHM(ev.time_from)}${ev.time_to ? '–' + formatTimeHM(ev.time_to) : ''} น.`
          : 'ไม่ระบุเวลา';
        const topRow: Array<Record<string, unknown>> = [
          { type: 'text', text: `${cfg.mission_prefix || '📢 ภารกิจ'}`, size: 'xs', weight: 'bold', color: cfg.section_title_color, flex: 1 },
        ];
        if (cfg.show_time) {
          topRow.push({ type: 'text', text: `⏰ ${timeLabel}`, size: 'xs', weight: 'bold', color: cfg.time_color, align: 'end', flex: 2 });
        }

        const itemContents: Array<Record<string, unknown>> = [
          { type: 'box', layout: 'horizontal', contents: topRow },
          { type: 'text', text: `📝 ${ev.title || '-'}`, size: 'sm', weight: 'bold', color: titleColor, wrap: true, margin: 'xs' },
        ];
        if (cfg.show_location && ev.location) {
          itemContents.push({ type: 'text', text: `📍 สถานที่: ${ev.location}`, size: 'xs', color: cfg.body_text_color, wrap: true, margin: 'xs' });
        }
        if (cfg.show_chairman && ev.chairman) {
          itemContents.push({ type: 'text', text: `👤 ประธาน: ${ev.chairman}`, size: 'xs', color: cfg.body_text_color, wrap: true, margin: 'xs' });
        }
        if (cfg.show_department && ev.department) {
          itemContents.push({ type: 'text', text: `🏛️ หน่วยงาน: ${ev.department}`, size: 'xs', color: cfg.body_text_color, wrap: true, margin: 'xs' });
        }
        if (cfg.show_dress && ev.Dress) {
          itemContents.push({ type: 'text', text: `👔 การแต่งกาย: ${ev.Dress}`, size: 'xs', color: cfg.body_text_color, wrap: true, margin: 'xs' });
        }
        if (cfg.show_description && ev.description) {
          const duty = formatDutyOfficerForLine(ev.description);
          const icon = duty.isChief ? '👨‍💼' : '👥';
          itemContents.push({ type: 'text', text: `${icon} ${duty.label} ${duty.formattedText}`, size: 'xs', color: cfg.body_text_color, wrap: true, margin: 'xs' });
        }

        bodyContents.push({
          type: 'box',
          layout: 'vertical',
          margin: 'sm',
          spacing: 'xs',
          contents: itemContents,
        });

        if (cfg.show_separator !== false && evIdx < dayEvents.length - 1) {
          bodyContents.push({ type: 'separator', margin: 'sm', color: sepColor });
        }
      });
    });

    if (events.length > maxDisplay) {
      bodyContents.push({
        type: 'text',
        text: `...และอีก ${events.length - maxDisplay} วาระงาน กดปุ่มด้านล่างเพื่อดูทั้งหมด`,
        size: 'xs',
        color: '#64748b',
        align: 'center',
        wrap: true,
        margin: 'md',
      });
    }
  }

  return buildStandardFlexBubble({
    cfg,
    headerTitle,
    headerSubtitle,
    altText: assigneeLabel
      ? `📆 วาระงานที่ได้รับมอบหมาย 7 วัน (${assigneeLabel}) — ${rangeLabel}`
      : `${headerTitle} — ${rangeLabel}`,
    bodyContents,
    buttonLabel: cfg.button_label || '🔗 ดูวาระงานเต็มรูปแบบ',
    buttonUri: targetUrl,
  });
}

export function buildAwayStatusFlexMessage(options?: {
  todayYMD?: string;
  nowSQL?: string;
  flexConfigOverride?: LineFlexTemplateConfig;
  awayOverride?: Array<AwayRecordItem & { is_upcoming?: boolean }>;
}): Record<string, unknown> {
  const { tpl, eff: cfg } = resolveTemplateFlexConfig('away_status', options?.flexConfigOverride);
  const now = getBangkokNow();
  const todayYMD = options?.todayYMD || formatYMD(now);
  const nowSQL = options?.nowSQL || formatDateTimeSQL(now);
  const thaiDate = formatThaiDate(todayYMD, true, true);
  const sepColor = cfg.separator_color || '#e2e8f0';
  const titleColor = cfg.title_text_color || '#0f172a';
  const leaveAccent = /^#[0-9a-fA-F]{6}$/.test(String(tpl.leave_accent_color || '')) ? String(tpl.leave_accent_color) : '#dc2626';
  const travelAccent = /^#[0-9a-fA-F]{6}$/.test(String(tpl.travel_accent_color || '')) ? String(tpl.travel_accent_color) : '#2563eb';

  store.expireCompletedDutyStatusesSync();
  const activeToday = options?.awayOverride
    ? options.awayOverride.filter((item) => !item.is_upcoming)
    : mergeAwayRecords(store.getAwayRecords({ nowSQL }), store.getAwayRecords({ dateYMD: todayYMD }));
  const activeKeys = new Set(activeToday.map(awayRecordKey));
  const upcomingAll = options?.awayOverride
    ? options.awayOverride.filter((item) => item.is_upcoming)
    : store.getAwayRecords({ nowSQL, includeUpcoming: true });
  const upcomingOnly = upcomingAll.filter((item) => !activeKeys.has(awayRecordKey(item)));

  const leavesOnly = activeToday.filter((p) => p.status_category === 'leave');
  const travelsOnly = activeToday.filter((p) => p.status_category === 'travel');

  const headerTitle = interpolateFlexVars(
    (tpl.header_title && tpl.header_title.trim()) || '📋 สถานะบุคลากร (ลา / ไปราชการ)',
    { date: thaiDate, total: String(activeToday.length), leave_count: String(leavesOnly.length), travel_count: String(travelsOnly.length) }
  );
  const headerSubtitle = interpolateFlexVars(
    (tpl.header_subtitle && tpl.header_subtitle.trim()) || '{{date}}',
    { date: thaiDate, total: String(activeToday.length), leave_count: String(leavesOnly.length), travel_count: String(travelsOnly.length) }
  );
  const targetUrl = cfg.button_url.trim() || `${getAppBaseUrl()}/duty_status`;

  if (cfg.use_custom_json && cfg.custom_json.trim()) {
    const customFlex = tryBuildCustomJsonFlex(
      cfg,
      {
        date: thaiDate,
        total: String(activeToday.length),
        leave_count: String(leavesOnly.length),
        travel_count: String(travelsOnly.length),
        leave_names: leavesOnly.map((l) => l.name).join(', ') || '-',
        travel_names: travelsOnly.map((t) => t.name).join(', ') || '-',
        url: targetUrl,
      },
      `${headerTitle} — ${thaiDate}`
    );
    if (customFlex) return customFlex;
  }

  const bodyContents: Array<Record<string, unknown>> = [];
  if (tpl.body_intro && tpl.body_intro.trim()) {
    bodyContents.push({
      type: 'text',
      text: interpolateFlexVars(tpl.body_intro.trim(), { date: thaiDate, total: String(activeToday.length) }),
      size: 'xs',
      color: cfg.body_text_color,
      wrap: true,
      margin: 'xs',
    });
  }

  if (tpl.show_summary_boxes !== false) {
    bodyContents.push({
      type: 'box',
      layout: 'horizontal',
      spacing: 'sm',
      contents: [
        {
          type: 'box',
          layout: 'vertical',
          backgroundColor: '#f8fafc',
          cornerRadius: '8px',
          paddingAll: '8px',
          flex: 1,
          contents: [
            { type: 'text', text: 'รวมวันนี้', size: 'xxs', color: '#64748b', align: 'center' },
            { type: 'text', text: `${activeToday.length} ราย`, size: 'sm', weight: 'bold', color: cfg.section_title_color, align: 'center' },
          ],
        },
        {
          type: 'box',
          layout: 'vertical',
          backgroundColor: '#fef2f2',
          cornerRadius: '8px',
          paddingAll: '8px',
          flex: 1,
          contents: [
            { type: 'text', text: 'ลาราชการ', size: 'xxs', color: leaveAccent, align: 'center' },
            { type: 'text', text: `${leavesOnly.length} ราย`, size: 'sm', weight: 'bold', color: leaveAccent, align: 'center' },
          ],
        },
        {
          type: 'box',
          layout: 'vertical',
          backgroundColor: '#eff6ff',
          cornerRadius: '8px',
          paddingAll: '8px',
          flex: 1,
          contents: [
            { type: 'text', text: 'ไปราชการ', size: 'xxs', color: travelAccent, align: 'center' },
            { type: 'text', text: `${travelsOnly.length} ราย`, size: 'sm', weight: 'bold', color: travelAccent, align: 'center' },
          ],
        },
      ],
    });
    if (cfg.show_separator !== false) {
      bodyContents.push({ type: 'separator', margin: 'md', color: sepColor });
    }
  }

  if (activeToday.length === 0 && upcomingOnly.length === 0) {
    bodyContents.push({
      type: 'text',
      text: (tpl.empty_message && tpl.empty_message.trim()) || '✅ วันนี้เจ้าหน้าที่ปฏิบัติราชการครบทุกนาย ไม่มีรายการลาหรือไปราชการ',
      size: 'sm',
      color: cfg.body_text_color,
      wrap: true,
      margin: 'lg',
    });
  } else {
    if (activeToday.length === 0) {
      bodyContents.push({
        type: 'text',
        text: (tpl.empty_message && tpl.empty_message.trim()) || '✅ วันนี้เจ้าหน้าที่ปฏิบัติราชการครบทุกนาย',
        size: 'sm',
        weight: 'bold',
        color: '#059669',
        wrap: true,
        margin: 'sm',
      });
    }

    if (tpl.show_leave_section !== false && leavesOnly.length > 0) {
      bodyContents.push({
        type: 'text',
        text: `🚫 บุคลากรลา (${leavesOnly.length} ราย)`,
        size: 'sm',
        weight: 'bold',
        color: leaveAccent,
        margin: 'md',
      });
      leavesOnly.slice(0, 8).forEach((lv, idx) => {
        const cardContents: Array<Record<string, unknown>> = [
          {
            type: 'text',
            text: `👤 ${lv.name}${lv.leave_type ? ` (${lv.leave_type})` : ''}`,
            size: 'xs',
            weight: 'bold',
            color: titleColor,
            wrap: true,
          },
        ];
        if (tpl.show_away_position !== false && lv.position) {
          cardContents.push({ type: 'text', text: `💼 ${lv.position}`, size: 'xxs', color: '#64748b', wrap: true, margin: 'xs' });
        }
        cardContents.push({
          type: 'text',
          text: `🗓️ ${formatAwayRangeLabel(lv.start_datetime, lv.end_datetime)}`,
          size: 'xs',
          color: cfg.body_text_color,
          wrap: true,
          margin: 'xs',
        });
        if (tpl.show_away_details !== false && lv.details) {
          cardContents.push({ type: 'text', text: `📝 ${lv.details}`, size: 'xs', color: cfg.body_text_color, wrap: true, margin: 'xs' });
        }
        bodyContents.push({
          type: 'box',
          layout: 'vertical',
          backgroundColor: '#fef2f2',
          cornerRadius: '8px',
          paddingAll: '10px',
          margin: idx === 0 ? 'sm' : 'xs',
          contents: cardContents,
        });
      });
      if (leavesOnly.length > 8) {
        bodyContents.push({ type: 'text', text: `...และผู้ลาอีก ${leavesOnly.length - 8} ราย`, size: 'xs', color: '#64748b', align: 'center' });
      }
    }

    if (tpl.show_travel_section !== false && travelsOnly.length > 0) {
      bodyContents.push({
        type: 'text',
        text: `🚗 บุคลากรไปราชการ (${travelsOnly.length} ราย)`,
        size: 'sm',
        weight: 'bold',
        color: travelAccent,
        margin: 'md',
      });
      travelsOnly.slice(0, 8).forEach((tr, idx) => {
        const cardContents: Array<Record<string, unknown>> = [
          {
            type: 'text',
            text: `👤 ${tr.name}${tr.leave_type ? ` (${tr.leave_type})` : ''}`,
            size: 'xs',
            weight: 'bold',
            color: titleColor,
            wrap: true,
          },
        ];
        if (tpl.show_away_position !== false && tr.position) {
          cardContents.push({ type: 'text', text: `💼 ${tr.position}`, size: 'xxs', color: '#64748b', wrap: true, margin: 'xs' });
        }
        if (tpl.show_away_location !== false && tr.location) {
          cardContents.push({ type: 'text', text: `📍 สถานที่: ${tr.location}`, size: 'xs', color: cfg.body_text_color, wrap: true, margin: 'xs' });
        }
        cardContents.push({
          type: 'text',
          text: `🗓️ ${formatAwayRangeLabel(tr.start_datetime, tr.end_datetime)}`,
          size: 'xs',
          color: cfg.body_text_color,
          wrap: true,
          margin: 'xs',
        });
        if (tpl.show_away_details !== false && tr.details) {
          cardContents.push({ type: 'text', text: `📝 ${tr.details}`, size: 'xs', color: cfg.body_text_color, wrap: true, margin: 'xs' });
        }
        bodyContents.push({
          type: 'box',
          layout: 'vertical',
          backgroundColor: '#eff6ff',
          cornerRadius: '8px',
          paddingAll: '10px',
          margin: idx === 0 ? 'sm' : 'xs',
          contents: cardContents,
        });
      });
      if (travelsOnly.length > 8) {
        bodyContents.push({ type: 'text', text: `...และผู้ไปราชการอีก ${travelsOnly.length - 8} ราย`, size: 'xs', color: '#64748b', align: 'center' });
      }
    }

    if (tpl.show_away_upcoming !== false && upcomingOnly.length > 0) {
      bodyContents.push({
        type: 'text',
        text: `🗓️ กำหนดการลา / ไปราชการล่วงหน้า (${upcomingOnly.length} รายการ)`,
        size: 'xs',
        weight: 'bold',
        color: '#64748b',
        margin: 'md',
      });
      upcomingOnly.slice(0, 5).forEach((up) => {
        const icon = up.status_category === 'travel' ? '🚗' : '🚫';
        bodyContents.push({
          type: 'text',
          text: `${icon} ${up.name} (${up.leave_type || '-'}) · ${formatAwayRangeLabel(up.start_datetime, up.end_datetime)}`,
          size: 'xs',
          color: cfg.body_text_color,
          wrap: true,
          margin: 'xs',
        });
      });
    }
  }

  return buildStandardFlexBubble({
    cfg,
    headerTitle,
    headerSubtitle,
    altText: `📋 สถานะบุคลากร ลา ${leavesOnly.length} / ไปราชการ ${travelsOnly.length} ราย — ${thaiDate}`,
    bodyContents,
    buttonLabel: cfg.button_label || '🔗 ดูสถานะการปฏิบัติงานทั้งหมด',
    buttonUri: targetUrl,
  });
}

export function buildSourceIdFlexMessage(
  sourceId: string,
  sourceType: 'user' | 'group' | 'room',
  customPrefix?: string,
  flexConfigOverride?: LineFlexTemplateConfig
): Record<string, unknown> {
  const { tpl, eff: cfg } = resolveTemplateFlexConfig('source_id', flexConfigOverride);
  const typeLabel = sourceType === 'group' ? 'Group ID' : sourceType === 'room' ? 'Room ID' : 'User ID';
  const channelLabel =
    sourceType === 'group' ? 'กลุ่ม LINE (Group)' : sourceType === 'room' ? 'ห้องแชท (Room)' : 'แชทส่วนตัว 1:1 (User)';
  const safeId = sourceId || 'ไม่พบรหัส';
  const targetUrl = cfg.button_url.trim() || `${getAppBaseUrl()}/integrations`;
  const sepColor = cfg.separator_color || '#e2e8f0';
  const titleColor = cfg.title_text_color || '#0f172a';

  const vars = { id: safeId, type: typeLabel, channel: channelLabel, url: targetUrl };
  const headerTitle = interpolateFlexVars((tpl.header_title && tpl.header_title.trim()) || '🆔 รหัสเชื่อมต่อ LINE OA', vars);
  const headerSubtitle = interpolateFlexVars((tpl.header_subtitle && tpl.header_subtitle.trim()) || 'ประเภทห้องแชท: {{channel}}', vars);
  const secHeading = interpolateFlexVars((tpl.section_heading && tpl.section_heading.trim()) || '📌 ข้อมูลรหัส {{type}}', vars);

  if (cfg.use_custom_json && cfg.custom_json.trim()) {
    const customFlex = tryBuildCustomJsonFlex(cfg, vars, `🆔 ${typeLabel}: ${safeId}`);
    if (customFlex) return customFlex;
  }

  const bodyContents: Array<Record<string, unknown>> = [
    {
      type: 'text',
      text: secHeading,
      weight: 'bold',
      size: 'sm',
      color: cfg.section_title_color,
    },
  ];
  if (cfg.show_separator !== false) {
    bodyContents.push({ type: 'separator', margin: 'sm', color: sepColor });
  }

  const introText = (customPrefix && customPrefix.trim()) || (tpl.body_intro && tpl.body_intro.trim()) || '';
  if (introText) {
    bodyContents.push({
      type: 'text',
      text: interpolateFlexVars(introText, vars),
      size: 'xs',
      color: cfg.body_text_color,
      wrap: true,
      margin: 'sm',
    });
  }

  if (tpl.show_id_box !== false) {
    bodyContents.push({
      type: 'box',
      layout: 'vertical',
      backgroundColor: '#f1f5f9',
      cornerRadius: '10px',
      paddingAll: '12px',
      margin: 'md',
      contents: [
        { type: 'text', text: `Target ${typeLabel}`, size: 'xxs', weight: 'bold', color: '#64748b' },
        { type: 'text', text: safeId, size: 'sm', weight: 'bold', color: titleColor, wrap: true, margin: 'xs' },
      ],
    });
  }

  if (tpl.show_usage_guide !== false) {
    const guideLines = String(
      (tpl.guide_text && tpl.guide_text.trim()) ||
        '• ตั้งเป็นกลุ่มหลัก: หน้าศูนย์เชื่อมต่อ LINE OA → Default Target ID\n• แจ้งเตือนรายบุคคล: หน้าจัดการบุคลากร → ช่อง LINE Target ID\n• รหัสขึ้นต้นด้วย C = กลุ่ม, U = ผู้ใช้, R = ห้องแชท'
    )
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    bodyContents.push({
      type: 'box',
      layout: 'vertical',
      margin: 'md',
      spacing: 'xs',
      contents: [
        { type: 'text', text: '💡 วิธีนำรหัสไปใช้งาน:', size: 'xs', weight: 'bold', color: cfg.section_title_color },
        ...guideLines.map((line) => ({
          type: 'text',
          text: interpolateFlexVars(line, vars),
          size: 'xs',
          color: cfg.body_text_color,
          wrap: true,
        })),
      ],
    });
  }

  return buildStandardFlexBubble({
    cfg,
    headerTitle,
    headerSubtitle,
    altText: `🆔 ${typeLabel}: ${safeId}`,
    bodyContents,
    buttonLabel: cfg.button_label || '⚙️ เปิดหน้าตั้งค่า LINE OA',
    buttonUri: targetUrl,
  });
}

function getReplyActionIcon(action: LineReplyAction): string {
  switch (action) {
    case 'agenda_today':
      return '📅';
    case 'agenda_tomorrow':
      return '📆';
    case 'agenda_week':
      return '🗓️';
    case 'away_status':
      return '🚫';
    case 'source_id':
      return '🆔';
    case 'help_menu':
      return '📌';
    default:
      return '💬';
  }
}

export function buildHelpMenuFlexMessage(
  cfg: LineReplyConfig,
  customText?: string,
  flexConfigOverride?: LineFlexTemplateConfig
): Record<string, unknown> {
  const { tpl, eff: flexCfg } = resolveTemplateFlexConfig('help_menu', flexConfigOverride);
  const enabledRules = (cfg.rules || []).filter((r) => r.enabled);
  const brand = store.getResolvedBranding();
  const targetUrl = flexCfg.button_url.trim() || `${getAppBaseUrl()}/desktop`;
  const sepColor = flexCfg.separator_color || '#e2e8f0';
  const titleColor = flexCfg.title_text_color || '#0f172a';
  const vars = {
    org: brand.subtitle,
    short_org: brand.shortSubtitle,
    count: String(enabledRules.length),
    url: targetUrl,
  };

  const headerTitle = interpolateFlexVars((tpl.header_title && tpl.header_title.trim()) || '📌 เมนูคำสั่งระบบตารางงาน', vars);
  const headerSubtitle = interpolateFlexVars((tpl.header_subtitle && tpl.header_subtitle.trim()) || '{{org}}', vars);
  const secHeading = interpolateFlexVars((tpl.section_heading && tpl.section_heading.trim()) || '🤖 คำสั่งที่ใช้งานได้', vars);

  if (flexCfg.use_custom_json && flexCfg.custom_json.trim()) {
    const customFlex = tryBuildCustomJsonFlex(flexCfg, vars, `📌 เมนูคำสั่งระบบตารางงาน ${brand.shortSubtitle}`);
    if (customFlex) return customFlex;
  }

  const bodyContents: Array<Record<string, unknown>> = [
    {
      type: 'box',
      layout: 'horizontal',
      contents: [
        { type: 'text', text: secHeading, weight: 'bold', size: 'sm', color: flexCfg.section_title_color, flex: 2 },
        { type: 'text', text: `${enabledRules.length} คำสั่ง`, weight: 'bold', size: 'xs', color: flexCfg.time_color, align: 'end', flex: 1 },
      ],
    },
  ];
  if (flexCfg.show_separator !== false) {
    bodyContents.push({ type: 'separator', margin: 'sm', color: sepColor });
  }

  const introMsg = (customText && customText.trim()) || (tpl.body_intro && tpl.body_intro.trim()) || '';
  if (introMsg) {
    bodyContents.push({
      type: 'box',
      layout: 'vertical',
      backgroundColor: '#f8fafc',
      cornerRadius: '8px',
      paddingAll: '12px',
      margin: 'sm',
      contents: [{ type: 'text', text: interpolateFlexVars(introMsg, vars), size: 'xs', color: titleColor, wrap: true }],
    });
  }

  if (enabledRules.length === 0 && !introMsg) {
    bodyContents.push({
      type: 'text',
      text: (tpl.empty_message && tpl.empty_message.trim()) || 'ยังไม่มีคำสั่งที่เปิดใช้งานในขณะนี้',
      size: 'sm',
      color: flexCfg.body_text_color,
      wrap: true,
      margin: 'md',
    });
  } else if (enabledRules.length > 0 && tpl.show_rule_cards !== false && !(customText && customText.trim())) {
    enabledRules.slice(0, 10).forEach((rule, idx) => {
      const icon = getReplyActionIcon(rule.action);
      const kwText = (rule.keywords || []).slice(0, 4).map((k) => `"${k}"`).join(' · ') || '-';
      bodyContents.push({
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#f8fafc',
        cornerRadius: '8px',
        paddingAll: '10px',
        margin: idx === 0 ? 'sm' : 'xs',
        contents: [
          { type: 'text', text: `${icon} ${rule.label}`, size: 'xs', weight: 'bold', color: titleColor, wrap: true },
          { type: 'text', text: `พิมพ์: ${kwText}`, size: 'xxs', color: flexCfg.body_text_color, wrap: true, margin: 'xs' },
        ],
      });
    });
  }

  const maxQuick = Math.max(2, Math.min(6, Number(tpl.max_quick_buttons || 4)));
  const quickRules = enabledRules.filter((r) => r.action !== 'help_menu' && (r.keywords || []).length > 0).slice(0, maxQuick);
  if (tpl.show_quick_buttons !== false && quickRules.length > 0) {
    bodyContents.push({
      type: 'text',
      text: (tpl.quick_section_title && tpl.quick_section_title.trim()) || '⚡ กดปุ่มด้านล่างเพื่อเรียกดูข้อมูลทันที:',
      size: 'xs',
      weight: 'bold',
      color: flexCfg.section_title_color,
      margin: 'md',
    });
    for (let i = 0; i < quickRules.length; i += 2) {
      const pair = quickRules.slice(i, i + 2);
      bodyContents.push({
        type: 'box',
        layout: 'horizontal',
        spacing: 'sm',
        margin: 'xs',
        contents: pair.map((r) => {
          const kw = String(r.keywords[0] || r.label).trim();
          const icon = getReplyActionIcon(r.action);
          const btnText = Array.from(`${icon} ${kw}`).slice(0, 20).join('');
          return {
            type: 'button',
            style: 'secondary',
            height: 'sm',
            flex: 1,
            action: {
              type: 'message',
              label: btnText,
              text: kw,
            },
          };
        }),
      });
    }
  }

  return buildStandardFlexBubble({
    cfg: flexCfg,
    headerTitle,
    headerSubtitle,
    altText: `📌 เมนูคำสั่งระบบตารางงาน ${brand.shortSubtitle}`,
    bodyContents,
    buttonLabel: flexCfg.button_label || '🔗 เปิดตารางงานเต็มรูปแบบ',
    buttonUri: targetUrl,
  });
}

export function buildFallbackFlexMessage(
  replyCfg: LineReplyConfig,
  userText?: string,
  flexConfigOverride?: LineFlexTemplateConfig
): Record<string, unknown> {
  const { tpl, eff: flexCfg } = resolveTemplateFlexConfig('fallback', flexConfigOverride);
  const brand = store.getResolvedBranding();
  const targetUrl = flexCfg.button_url.trim() || `${getAppBaseUrl()}/desktop`;
  const sepColor = flexCfg.separator_color || '#e2e8f0';
  const titleColor = flexCfg.title_text_color || '#0f172a';
  const messageText = (replyCfg.fallback_message && replyCfg.fallback_message.trim())
    || (tpl.body_intro && tpl.body_intro.trim())
    || 'ขออภัย ไม่พบคำสั่งที่ตรงกัน — พิมพ์ "คำสั่ง" หรือ "help" เพื่อดูรายการคำสั่งที่ใช้ได้';

  const vars = {
    query: String(userText || '-'),
    message: messageText,
    org: brand.shortSubtitle,
    url: targetUrl,
  };

  const headerTitle = interpolateFlexVars((tpl.header_title && tpl.header_title.trim()) || '💬 ไม่พบคำสั่งที่ตรงกัน', vars);
  const headerSubtitle = interpolateFlexVars((tpl.header_subtitle && tpl.header_subtitle.trim()) || 'พิมพ์คำสั่งระบบหรือเลือกปุ่มลัดด้านล่าง', vars);
  const secHeading = interpolateFlexVars((tpl.section_heading && tpl.section_heading.trim()) || '🤖 ระบบตอบกลับอัตโนมัติ', vars);

  if (flexCfg.use_custom_json && flexCfg.custom_json.trim()) {
    const customFlex = tryBuildCustomJsonFlex(flexCfg, vars, messageText);
    if (customFlex) return customFlex;
  }

  const bodyContents: Array<Record<string, unknown>> = [
    { type: 'text', text: secHeading, weight: 'bold', size: 'sm', color: flexCfg.section_title_color },
  ];
  if (flexCfg.show_separator !== false) {
    bodyContents.push({ type: 'separator', margin: 'sm', color: sepColor });
  }

  bodyContents.push({
    type: 'box',
    layout: 'vertical',
    backgroundColor: '#fffbeb',
    cornerRadius: '10px',
    paddingAll: '12px',
    margin: 'sm',
    contents: [
      ...(userText && userText.trim()
        ? [{ type: 'text', text: `ข้อความที่พิมพ์: "${userText.trim()}"`, size: 'xxs', color: '#92400e', wrap: true, margin: 'none' }]
        : []),
      {
        type: 'text',
        text: interpolateFlexVars(messageText, vars),
        size: 'xs',
        color: titleColor,
        wrap: true,
        margin: userText && userText.trim() ? 'xs' : 'none',
      },
    ],
  });

  const quickRaw = String(tpl.quick_keywords || 'วันนี้, พรุ่งนี้, ลา, help')
    .split(/[\n,]+/)
    .map((k) => k.trim())
    .filter(Boolean);
  const maxQuick = Math.max(2, Math.min(6, Number(tpl.max_quick_buttons || 4)));
  const quickList = quickRaw.slice(0, maxQuick);

  if (tpl.show_quick_buttons !== false && quickList.length > 0) {
    bodyContents.push({
      type: 'text',
      text: (tpl.quick_section_title && tpl.quick_section_title.trim()) || '⚡ คำสั่งแนะนำที่กดใช้งานได้ทันที:',
      size: 'xs',
      weight: 'bold',
      color: flexCfg.section_title_color,
      margin: 'md',
    });
    for (let i = 0; i < quickList.length; i += 2) {
      const pair = quickList.slice(i, i + 2);
      bodyContents.push({
        type: 'box',
        layout: 'horizontal',
        spacing: 'sm',
        margin: 'xs',
        contents: pair.map((kw) => ({
          type: 'button',
          style: 'secondary',
          height: 'sm',
          flex: 1,
          action: {
            type: 'message',
            label: Array.from(`💬 ${kw}`).slice(0, 20).join(''),
            text: kw,
          },
        })),
      });
    }
  }

  return buildStandardFlexBubble({
    cfg: flexCfg,
    headerTitle,
    headerSubtitle,
    altText: messageText,
    bodyContents,
    buttonLabel: flexCfg.button_label || '🔗 เปิดตารางงานเต็มรูปแบบ',
    buttonUri: targetUrl,
  });
}

export function buildCustomTextFlexMessage(
  rule: LineReplyRule,
  textBody: string,
  flexConfigOverride?: LineFlexTemplateConfig
): Record<string, unknown> {
  const { tpl, eff: flexCfg } = resolveTemplateFlexConfig('custom_text', flexConfigOverride);
  const brand = store.getResolvedBranding();
  const targetUrl = flexCfg.button_url.trim() || `${getAppBaseUrl()}/desktop`;
  const sepColor = flexCfg.separator_color || '#e2e8f0';
  const titleColor = flexCfg.title_text_color || '#0f172a';
  const vars = {
    label: rule.label || 'ข้อความตอบกลับ',
    text: textBody,
    org: brand.shortSubtitle,
    url: targetUrl,
  };

  const headerTitle = interpolateFlexVars((tpl.header_title && tpl.header_title.trim()) || `💬 ${rule.label}`, vars);
  const headerSubtitle = interpolateFlexVars((tpl.header_subtitle && tpl.header_subtitle.trim()) || '{{org}}', vars);
  const secHeading = interpolateFlexVars((tpl.section_heading && tpl.section_heading.trim()) || '📌 ข้อความจากระบบ', vars);

  if (flexCfg.use_custom_json && flexCfg.custom_json.trim()) {
    const customFlex = tryBuildCustomJsonFlex(flexCfg, vars, `${rule.label}: ${textBody}`);
    if (customFlex) return customFlex;
  }

  const bodyContents: Array<Record<string, unknown>> = [
    { type: 'text', text: secHeading, weight: 'bold', size: 'sm', color: flexCfg.section_title_color },
  ];
  if (flexCfg.show_separator !== false) {
    bodyContents.push({ type: 'separator', margin: 'sm', color: sepColor });
  }
  bodyContents.push({
    type: 'box',
    layout: 'vertical',
    backgroundColor: '#f8fafc',
    cornerRadius: '10px',
    paddingAll: '12px',
    margin: 'sm',
    contents: [{ type: 'text', text: textBody, size: 'xs', color: titleColor, wrap: true }],
  });

  return buildStandardFlexBubble({
    cfg: flexCfg,
    headerTitle,
    headerSubtitle,
    altText: `${rule.label}: ${textBody}`,
    bodyContents,
    buttonLabel: flexCfg.button_label || '🔗 เปิดระบบตารางงาน',
    buttonUri: targetUrl,
  });
}

export function buildFlexPreviewByKey(params: {
  templateKey: LineFlexTemplateKey;
  flexConfigOverride?: LineFlexTemplateConfig;
  useSampleData?: boolean;
}): { flex: Record<string, unknown>; usedLiveCount: number } {
  const now = getBangkokNow();
  const today = formatYMD(now);
  const tomorrow = addDays(now, 1);
  const weekEnd = addDays(now, 6);
  const data = store.getData();
  const replyCfg = getLineReplyConfig();
  const sortByDateTime = (a: EventItem, b: EventItem) =>
    (a.date || '').localeCompare(b.date || '') || (a.time_from || '').localeCompare(b.time_from || '');

  const sampleEvent = (offsetDays: number, idx = 1): EventItem => ({
    id: 9000 + idx,
    title: idx === 1
      ? 'ประชุมคณะกรรมการศูนย์อำนวยการความปลอดภัยทางถนนจังหวัดระยอง ครั้งที่ 2/2569'
      : 'ลงพื้นที่ตรวจติดตามจุดเฝ้าระวังและเตรียมความพร้อมเครื่องจักรกลสาธารณภัย',
    date: addDays(now, offsetDays),
    time_from: idx === 1 ? '09:30:00' : '13:30:00',
    time_to: idx === 1 ? '12:00:00' : '16:00:00',
    location: idx === 1 ? 'ห้องประชุมศรีสมุทรโภคไชย ชั้น 4 ศาลากลางจังหวัดระยอง' : 'สำนักงาน ปภ.จังหวัดระยอง',
    chairman: 'หัวหน้าสำนักงาน ปภ.จังหวัดระยอง',
    Dress: 'ชุดปฏิบัติการ ปภ. / ชุดสุภาพ',
    department: 'ฝ่ายป้องกันและปฏิบัติการ',
    description: 'หน.ปภ.จ.ระยอง พร้อมด้วย นายณัฐพันธุ์ ศรีวนิช',
    file_name: null,
    file_size: null,
    coordinator_name: 'นายณัฐพันธุ์ ศรีวนิช',
    coordinator_phone: '038-694-111',
    attendees: '',
    category_id: null,
    created_by: 'admin',
    updated: `${today} 08:00:00`,
    created_at: `${today} 08:00:00`,
    notified: 0,
    notified_1hour: 0,
    notified_tomorrow: 0,
    status: 'ปกติ',
  });

  const key = params.templateKey;
  const cfgOverride = params.flexConfigOverride;

  if (key === 'agenda_today') {
    const live = params.useSampleData
      ? []
      : (data.events || []).filter((e) => !e.is_deleted && e.date === today && e.status === 'ปกติ').sort(sortByDateTime);
    const list = live.length > 0 ? live : [sampleEvent(0, 1), sampleEvent(0, 2)];
    return {
      flex: buildDigestFlexMessage(today, 'วันนี้', list, { templateKey: 'agenda_today', flexConfigOverride: cfgOverride }),
      usedLiveCount: live.length,
    };
  }
  if (key === 'agenda_tomorrow') {
    const live = params.useSampleData
      ? []
      : (data.events || []).filter((e) => !e.is_deleted && e.date === tomorrow && e.status === 'ปกติ').sort(sortByDateTime);
    const list = live.length > 0 ? live : [sampleEvent(1, 1)];
    return {
      flex: buildDigestFlexMessage(tomorrow, 'วันพรุ่งนี้', list, { templateKey: 'agenda_tomorrow', flexConfigOverride: cfgOverride }),
      usedLiveCount: live.length,
    };
  }
  if (key === 'agenda_week') {
    const live = params.useSampleData
      ? []
      : (data.events || []).filter((e) => !e.is_deleted && e.date && e.date >= today && e.date <= weekEnd && e.status === 'ปกติ').sort(sortByDateTime);
    const list = live.length > 0 ? live : [sampleEvent(0, 1), sampleEvent(1, 2), sampleEvent(3, 1)];
    return {
      flex: buildWeekDigestFlexMessage({ eventsOverride: list, flexConfigOverride: cfgOverride }),
      usedLiveCount: live.length,
    };
  }
  if (key === 'away_status') {
    const nowSQL = formatDateTimeSQL(now);
    const live = params.useSampleData
      ? []
      : mergeAwayRecords(store.getAwayRecords({ nowSQL }), store.getAwayRecords({ dateYMD: today }));
    const sampleAway: Array<AwayRecordItem & { is_upcoming?: boolean }> = [
      {
        id: 1,
        name: 'นางสาวตัวอย่าง ใจดี',
        position: 'นักวิเคราะห์นโยบายและแผนชำนาญการ',
        email: '',
        phone: '',
        observance: '',
        group: 1,
        status_category: 'leave',
        leave_type: 'ลาป่วย',
        start_datetime: `${today} 08:30`,
        end_datetime: `${today} 16:30`,
        location: '',
        details: 'พบแพทย์ตามนัด',
        is_upcoming: false,
      },
      {
        id: 2,
        name: 'นายสาธิต ปฏิบัติงาน',
        position: 'นายช่างโยธาชำนาญงาน',
        email: '',
        phone: '',
        observance: '',
        group: 2,
        status_category: 'travel',
        leave_type: 'ไปราชการ',
        start_datetime: `${today} 09:00`,
        end_datetime: `${tomorrow} 16:30`,
        location: 'ศูนย์ ปภ. เขต 17 จันทบุรี',
        details: 'ร่วมฝึกอบรมซักซ้อมแผนเผชิญเหตุ',
        is_upcoming: false,
      },
    ];
    return {
      flex: buildAwayStatusFlexMessage({
        todayYMD: today,
        nowSQL,
        flexConfigOverride: cfgOverride,
        awayOverride: live.length > 0 ? undefined : sampleAway,
      }),
      usedLiveCount: live.length,
    };
  }
  if (key === 'source_id') {
    const idRule = (replyCfg.rules || []).find((r) => r.action === 'source_id');
    return {
      flex: buildSourceIdFlexMessage('C1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d', 'group', idRule?.custom_response, cfgOverride),
      usedLiveCount: 1,
    };
  }
  if (key === 'help_menu') {
    const helpRule = (replyCfg.rules || []).find((r) => r.action === 'help_menu');
    return {
      flex: buildHelpMenuFlexMessage(replyCfg, helpRule?.custom_response, cfgOverride),
      usedLiveCount: (replyCfg.rules || []).filter((r) => r.enabled).length,
    };
  }
  if (key === 'fallback') {
    return {
      flex: buildFallbackFlexMessage(replyCfg, 'ทดสอบข้อความที่ไม่ตรงคำสั่ง', cfgOverride),
      usedLiveCount: 1,
    };
  }
  if (key === 'custom_text') {
    const customRule = (replyCfg.rules || []).find((r) => r.action === 'custom_text') || {
      id: 'sample_custom',
      label: 'ประกาศแจ้งเตือนจากสำนักงาน',
      enabled: true,
      keywords: ['ประกาศ'],
      action: 'custom_text',
      custom_response: 'ติดต่อสอบถามเพิ่มเติมได้ที่สำนักงาน ปภ.จังหวัดระยอง โทร. 038-694-111 ในวันและเวลาราชการ',
    };
    return {
      flex: buildCustomTextFlexMessage(customRule, customRule.custom_response || 'ตัวอย่างข้อความตอบกลับกำหนดเอง', cfgOverride),
      usedLiveCount: 1,
    };
  }
  // single_event
  const firstReal = params.useSampleData
    ? null
    : (data.events || []).find((e) => !e.is_deleted && e.status === 'ปกติ' && e.date && e.date >= today) || null;
  return {
    flex: buildEventFlexMessage(firstReal || sampleEvent(0, 1), 'แจ้งเตือนภารกิจ', { flexConfigOverride: cfgOverride }),
    usedLiveCount: firstReal ? 1 : 0,
  };
}

export async function sendTodayDigest(explicitTargetId?: string): Promise<{ ok: boolean; message: string }> {
  const now = getBangkokNow();
  const today = formatYMD(now);
  const events = store.getData().events
    .filter((ev) => !ev.is_deleted && ev.date === today && ev.status === 'ปกติ')
    .sort((a, b) => (a.time_from || '').localeCompare(b.time_from || ''));

  const brand = store.getResolvedBranding();
  const thaiDate = formatThaiDate(today, true, true);
  const lines = [`📢 สรุปวาระงานประจำวัน (วันนี้) — ${thaiDate}`, brand.subtitle, ''];
  if (events.length === 0) {
    lines.push('✅ วันนี้ไม่มีวาระงานที่บันทึกไว้');
  } else {
    events.forEach((ev, idx) => {
      lines.push(`${idx + 1}. ⏰ ${formatTimeHM(ev.time_from)} – ${formatTimeHM(ev.time_to)} น.`);
      lines.push(`   📌 ${ev.title}`);
      if (ev.location) lines.push(`   📍 ${ev.location}`);
      if (ev.chairman) lines.push(`   👤 ประธาน: ${ev.chairman}`);
      lines.push('');
    });
  }
  lines.push(`🔗 ตารางงานทั้งหมด: ${getAppBaseUrl()}/desktop`);
  const preview = lines.join('\n');
  const flex = buildDigestFlexMessage(today, 'วันนี้', events);
  const res = await sendLinePush([flex], explicitTargetId, {
    eventTitle: `สรุปวาระงานวันนี้ (${thaiDate})`,
    mode: 'daily',
    preview,
  });
  return { ok: res.ok, message: res.message };
}

export async function sendTomorrowDigest(explicitTargetId?: string): Promise<{ ok: boolean; message: string }> {
  const now = getBangkokNow();
  const tomorrowYMD = addDays(now, 1);
  const events = store.getData().events
    .filter((ev) => !ev.is_deleted && ev.date === tomorrowYMD && ev.status === 'ปกติ')
    .sort((a, b) => (a.time_from || '').localeCompare(b.time_from || ''));

  const brand = store.getResolvedBranding();
  const thaiDate = formatThaiDate(tomorrowYMD, true, true);
  const lines = [`📢 สรุปวาระงานล่วงหน้า (วันพรุ่งนี้) — ${thaiDate}`, brand.subtitle, ''];
  if (events.length === 0) {
    lines.push('✅ วันพรุ่งนี้ไม่มีวาระงานที่บันทึกไว้');
  } else {
    events.forEach((ev, idx) => {
      lines.push(`${idx + 1}. ⏰ ${formatTimeHM(ev.time_from)} – ${formatTimeHM(ev.time_to)} น.`);
      lines.push(`   📌 ${ev.title}`);
      if (ev.location) lines.push(`   📍 ${ev.location}`);
      if (ev.chairman) lines.push(`   👤 ประธาน: ${ev.chairman}`);
      lines.push('');
    });
  }
  lines.push(`🔗 ตารางงานทั้งหมด: ${getAppBaseUrl()}/desktop`);
  const preview = lines.join('\n');
  const flex = buildDigestFlexMessage(tomorrowYMD, 'วันพรุ่งนี้', events);
  const res = await sendLinePush([flex], explicitTargetId, {
    eventTitle: `สรุปวาระงานวันพรุ่งนี้ (${thaiDate})`,
    mode: 'daily',
    preview,
  });
  return { ok: res.ok, message: res.message };
}

export async function sendWeekDigest(explicitTargetId?: string): Promise<{ ok: boolean; message: string }> {
  const now = getBangkokNow();
  const start = formatYMD(now);
  const preview = buildWeekAgendaText();
  const flex = buildWeekDigestFlexMessage();
  const res = await sendLinePush([flex], explicitTargetId, {
    eventTitle: `สรุปวาระงานล่วงหน้า 7 วัน (${formatThaiDate(start, false, true)})`,
    mode: 'daily',
    preview,
  });
  return { ok: res.ok, message: res.message };
}

function normalizeMatchText(raw?: string | null): string {
  return String(raw || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function stripThaiTitlePrefix(name: string): string {
  return name
    .replace(/^(?:ว่าที่\s*ร\.ต\.หญิง|ว่าที่\s*ร\.ต\.|ร\.ต\.อ\.|พ\.ต\.ท\.|พ\.ต\.อ\.|นางสาว|น\.ส\.|นาย|นาง|ดร\.|ผอ\.|หน\.)\s*/i, '')
    .trim();
}

function collectCollectiveNamesInEvent(
  ev: EventItem,
  allPersons: ResponsiblePerson[],
  groupMap: Map<number, string>,
  ceremonialTeams?: CeremonialTeam[]
): Set<number> {
  const matchedMemberIds = new Set<number>();
  const descNorm = normalizeMatchText(ev.description);
  if (!descNorm) return matchedMemberIds;

  const collectiveNames = new Set<string>();
  for (const p of allPersons) {
    if (isCollectivePersonName(p.name) || findMatchingCeremonialTeam(p.name, ceremonialTeams)) {
      collectiveNames.add(p.name.trim());
    }
  }
  for (const team of ceremonialTeams || []) {
    if (team.is_active !== false && team.name) {
      collectiveNames.add(team.name.trim());
    }
  }

  for (const cName of collectiveNames) {
    const cNorm = normalizeMatchText(cName);
    if (!cNorm || !descNorm.includes(cNorm)) continue;
    const members = resolveCollectiveMembers(cName, allPersons, groupMap, ceremonialTeams);
    for (const m of members) {
      matchedMemberIds.add(m.id);
    }
  }
  return matchedMemberIds;
}

export function isPersonAssignedToEvent(
  person: ResponsiblePerson,
  ev: EventItem,
  allPersons: ResponsiblePerson[],
  groupMap: Map<number, string>,
  ceremonialTeams?: CeremonialTeam[],
  precomputedCollectiveIds?: Set<number>
): boolean {
  if (person.is_transferred) return false;
  const descNorm = normalizeMatchText(ev.description);
  const descTokens = new Set(descNorm.split(/\s+/).filter(Boolean));
  const tagNorm = normalizeMatchText(person.name);
  const composedPersonFull =
    [person.first_name, person.last_name]
      .map((v) => String(v || '').trim())
      .filter(Boolean)
      .join(' ') || person.full_name;
  const fullNameNorm = normalizeMatchText(composedPersonFull);

  if (tagNorm && (descTokens.has(tagNorm) || (!tagNorm.startsWith('หน.') && descNorm.includes(tagNorm)))) {
    return true;
  }
  if (fullNameNorm && descNorm.includes(fullNameNorm)) {
    return true;
  }

  if (!person.is_transferred && person.acting_position) {
    const posLower = normalizeMatchText(person.acting_position);
    const actingTokens: string[] = [];
    if (posLower.includes('ยุทธศาสตร์')) actingTokens.push('รก.หน.กลุ่มฯ', 'รก.หน.กลุ่ม');
    else if (posLower.includes('ป้องกัน')) actingTokens.push('รก.หน.ปก', 'รก.หน.ปกฯ');
    else if (posLower.includes('สงเคราะห์')) actingTokens.push('รก.หน.สค', 'รก.หน.สคฯ');
    else if (posLower.includes('หัวหน้าสำนักงาน')) actingTokens.push('รก.หน.ปภ');
    if (actingTokens.some((tok) => descTokens.has(tok.toLowerCase()))) {
      return true;
    }
  }

  if (!isCollectivePersonName(person.name) && !person.is_transferred) {
    const shortName = normalizeMatchText(stripThaiTitlePrefix(composedPersonFull || person.name));
    if (shortName.length >= 6 && shortName.includes(' ') && descNorm.includes(shortName)) {
      return true;
    }

    const emailLower = String(person.email || '').trim().toLowerCase();
    if (emailLower && emailLower.includes('@')) {
      const attendees = String(ev.attendees || '')
        .toLowerCase()
        .split(/[\s,;]+/)
        .filter(Boolean);
      if (attendees.includes(emailLower)) {
        return true;
      }
    }

    const collectiveMemberIds =
      precomputedCollectiveIds ?? collectCollectiveNamesInEvent(ev, allPersons, groupMap, ceremonialTeams);
    if (collectiveMemberIds.has(person.id)) {
      return true;
    }
  }

  return false;
}

function buildPersonalAgendaPreview(
  targetDateYMD: string,
  heading: string,
  events: EventItem[],
  assigneeLabel: string
): string {
  const thaiDate = formatThaiDate(targetDateYMD, true, true);
  const lines: string[] = [
    `📌 ${heading} (${assigneeLabel})`,
    `📅 ${thaiDate}`,
    '',
  ];
  events.forEach((ev, idx) => {
    const duty = formatDutyOfficerForLine(ev.description);
    const icon = duty.isChief ? '👨‍💼' : '👥';
    lines.push(
      `${idx + 1}. ⏰ ${formatTimeHM(ev.time_from)}–${formatTimeHM(ev.time_to)} น.`,
      `   📌 ${ev.title}`,
      ev.location ? `   📍 ${ev.location}` : '',
      ev.chairman ? `   👤 ประธาน: ${ev.chairman}` : '',
      ev.Dress ? `   👔 แต่งกาย: ${ev.Dress}` : '',
      ev.description ? `   ${icon} ${duty.label} ${duty.formattedText}` : ''
    );
  });
  lines.push('', `🔗 ${getAppBaseUrl()}/desktop`);
  return lines.filter((l) => l !== '').join('\n');
}

function buildPersonalWeekAgendaText(events: EventItem[], assigneeLabel: string): string {
  const lines: string[] = [
    `📆 วาระงานที่ได้รับมอบหมาย 7 วันข้างหน้า`,
    `🎯 ผู้ได้รับมอบหมาย: ${assigneeLabel}`,
    '',
  ];
  events.slice(0, 12).forEach((ev, idx) => {
    const duty = formatDutyOfficerForLine(ev.description);
    lines.push(
      `${idx + 1}. ${formatThaiDate(ev.date || '', false, true)} (${formatTimeHM(ev.time_from)}–${formatTimeHM(ev.time_to)} น.)`,
      `   📌 ${ev.title}`,
      ev.location ? `   📍 ${ev.location}` : '',
      ev.description ? `   👥 ${duty.label} ${duty.formattedText}` : ''
    );
  });
  lines.push('', `🔗 ${getAppBaseUrl()}/desktop`);
  return lines.filter((l) => l !== '').join('\n');
}

interface TargetAssignmentBucket {
  targetId: string;
  assigneeNames: Set<string>;
  eventsById: Map<number, EventItem>;
}

function groupAssignedEventsByLineTarget(
  events: EventItem[],
  excludeTargetIds: Set<string>
): TargetAssignmentBucket[] {
  const data = store.getData();
  const allPersons = data.responsible_persons || [];
  const personsWithTarget = allPersons.filter(
    (p) => !p.is_transferred && String(p.line_target_id || '').trim().length > 0
  );
  if (personsWithTarget.length === 0 || events.length === 0) return [];

  const groupMap = new Map<number, string>();
  for (const g of data.group_options || []) {
    groupMap.set(Number(g.id), g.name);
  }
  const ceremonialTeams = data.ceremonial_teams || [];

  const buckets = new Map<string, TargetAssignmentBucket>();
  for (const ev of events) {
    const collectiveMemberIds = collectCollectiveNamesInEvent(ev, allPersons, groupMap, ceremonialTeams);
    for (const p of personsWithTarget) {
      const targetId = String(p.line_target_id || '').trim();
      if (!targetId || excludeTargetIds.has(targetId)) continue;
      if (!isPersonAssignedToEvent(p, ev, allPersons, groupMap, ceremonialTeams, collectiveMemberIds)) continue;

      let bucket = buckets.get(targetId);
      if (!bucket) {
        bucket = { targetId, assigneeNames: new Set<string>(), eventsById: new Map<number, EventItem>() };
        buckets.set(targetId, bucket);
      }
      bucket.assigneeNames.add(p.name.trim());
      bucket.eventsById.set(ev.id, ev);
    }
  }

  return Array.from(buckets.values());
}

export async function sendPersonalizedAssignedDigests(
  scope: LineDigestScope,
  excludeTargetIds: Set<string>
): Promise<{ attempted: number; okCount: number; messages: string[] }> {
  const data = store.getData();
  const now = getBangkokNow();
  const today = formatYMD(now);
  const tomorrow = addDays(now, 1);
  const weekEnd = addDays(now, 6);

  const sortByDateTime = (a: EventItem, b: EventItem) =>
    (a.date || '').localeCompare(b.date || '') || (a.time_from || '').localeCompare(b.time_from || '');

  let attempted = 0;
  let okCount = 0;
  const messages: string[] = [];

  const sendDayBuckets = async (dateYMD: string, dayBadge: string) => {
    const dayEvents = (data.events || [])
      .filter((ev) => !ev.is_deleted && ev.date === dateYMD && ev.status === 'ปกติ')
      .sort(sortByDateTime);
    const buckets = groupAssignedEventsByLineTarget(dayEvents, excludeTargetIds);
    const thaiDate = formatThaiDate(dateYMD, true, true);

    for (const bucket of buckets) {
      const matchedEvents = Array.from(bucket.eventsById.values()).sort(sortByDateTime);
      if (matchedEvents.length === 0) continue;
      const namesArr = Array.from(bucket.assigneeNames);
      const assigneeLabel = namesArr.join(', ');
      const flex = buildDigestFlexMessage(dateYMD, `มอบหมาย · ${dayBadge}`, matchedEvents, {
        assigneeNames: namesArr,
      });
      const preview = buildPersonalAgendaPreview(dateYMD, `วาระงานที่ได้รับมอบหมาย (${dayBadge})`, matchedEvents, assigneeLabel);
      const res = await sendLinePush([flex], bucket.targetId, {
        eventTitle: `วาระงานมอบหมาย (${dayBadge}): ${assigneeLabel} (${thaiDate})`,
        mode: 'daily',
        preview,
      });
      attempted++;
      if (res.ok) okCount++;
      messages.push(`${assigneeLabel}: ${res.message}`);
    }
  };

  if (scope === 'today') {
    await sendDayBuckets(today, 'วันนี้');
  } else if (scope === 'tomorrow') {
    await sendDayBuckets(tomorrow, 'วันพรุ่งนี้');
  } else if (scope === 'both') {
    await sendDayBuckets(today, 'วันนี้');
    await sendDayBuckets(tomorrow, 'วันพรุ่งนี้');
  } else if (scope === 'week') {
    const weekEvents = (data.events || [])
      .filter((ev) => !ev.is_deleted && ev.date && ev.date >= today && ev.date <= weekEnd && ev.status === 'ปกติ')
      .sort(sortByDateTime);
    const buckets = groupAssignedEventsByLineTarget(weekEvents, excludeTargetIds);
    for (const bucket of buckets) {
      const matchedEvents = Array.from(bucket.eventsById.values()).sort(sortByDateTime);
      if (matchedEvents.length === 0) continue;
      const namesArr = Array.from(bucket.assigneeNames);
      const assigneeLabel = namesArr.join(', ');
      const flex = buildWeekDigestFlexMessage({
        assigneeNames: namesArr,
        eventsOverride: matchedEvents,
      });
      const preview = buildPersonalWeekAgendaText(matchedEvents, assigneeLabel);
      const res = await sendLinePush([flex], bucket.targetId, {
        eventTitle: `วาระงานมอบหมาย 7 วัน: ${assigneeLabel}`,
        mode: 'daily',
        preview,
      });
      attempted++;
      if (res.ok) okCount++;
      messages.push(`${assigneeLabel}: ${res.message}`);
    }
  }

  return { attempted, okCount, messages };
}

export interface ScheduledLinePreviewTarget {
  target_id: string;
  assigneeNames: string[];
  dayLabel: string;
  eventCount: number;
  eventTitles: string[];
  previewText: string;
}

export interface ScheduledLineDryRunPreview {
  scope: LineDigestScope;
  mainTargetId: string;
  mainWillSend: boolean;
  mainEventCount: number;
  mainPreviewText: string;
  mainFlex: Record<string, unknown> | null;
  personalTargets: ScheduledLinePreviewTarget[];
}

export function previewScheduledLineQueue(params: {
  scope: LineDigestScope;
  target_id?: string | null;
}): ScheduledLineDryRunPreview {
  const data = store.getData();
  const cfgStatus = getLineConfigStatus();
  const targetOverride = params.target_id ? params.target_id.trim() : '';
  const resolvedMainTargetId = String(targetOverride || cfgStatus.targetId || '').trim();
  const excludeTargets = new Set<string>();
  if (resolvedMainTargetId) excludeTargets.add(resolvedMainTargetId);

  const now = getBangkokNow();
  const today = formatYMD(now);
  const tomorrow = addDays(now, 1);
  const weekEnd = addDays(now, 6);
  const sortByDateTime = (a: EventItem, b: EventItem) =>
    (a.date || '').localeCompare(b.date || '') || (a.time_from || '').localeCompare(b.time_from || '');

  const personalTargets: ScheduledLinePreviewTarget[] = [];

  const collectPersonalDay = (dateYMD: string, dayBadge: string) => {
    const dayEvents = (data.events || [])
      .filter((ev) => !ev.is_deleted && ev.date === dateYMD && ev.status === 'ปกติ')
      .sort(sortByDateTime);
    const buckets = groupAssignedEventsByLineTarget(dayEvents, excludeTargets);
    for (const bucket of buckets) {
      const matchedEvents = Array.from(bucket.eventsById.values()).sort(sortByDateTime);
      if (!matchedEvents.length) continue;
      const namesArr = Array.from(bucket.assigneeNames);
      const assigneeLabel = namesArr.join(', ');
      personalTargets.push({
        target_id: bucket.targetId,
        assigneeNames: namesArr,
        dayLabel: dayBadge,
        eventCount: matchedEvents.length,
        eventTitles: matchedEvents.map((e) => e.title),
        previewText: buildPersonalAgendaPreview(dateYMD, `วาระงานที่ได้รับมอบหมาย (${dayBadge})`, matchedEvents, assigneeLabel),
      });
    }
  };

  if (params.scope === 'today') {
    collectPersonalDay(today, 'วันนี้');
  } else if (params.scope === 'tomorrow') {
    collectPersonalDay(tomorrow, 'วันพรุ่งนี้');
  } else if (params.scope === 'both') {
    collectPersonalDay(today, 'วันนี้');
    collectPersonalDay(tomorrow, 'วันพรุ่งนี้');
  } else if (params.scope === 'week') {
    const weekEvents = (data.events || [])
      .filter((ev) => !ev.is_deleted && ev.date && ev.date >= today && ev.date <= weekEnd && ev.status === 'ปกติ')
      .sort(sortByDateTime);
    const buckets = groupAssignedEventsByLineTarget(weekEvents, excludeTargets);
    for (const bucket of buckets) {
      const matchedEvents = Array.from(bucket.eventsById.values()).sort(sortByDateTime);
      if (!matchedEvents.length) continue;
      const namesArr = Array.from(bucket.assigneeNames);
      const assigneeLabel = namesArr.join(', ');
      personalTargets.push({
        target_id: bucket.targetId,
        assigneeNames: namesArr,
        dayLabel: '7 วันข้างหน้า',
        eventCount: matchedEvents.length,
        eventTitles: matchedEvents.map((e) => e.title),
        previewText: buildPersonalWeekAgendaText(matchedEvents, assigneeLabel),
      });
    }
  }

  let mainEventCount = 0;
  let mainPreviewText = '';
  let mainFlex: Record<string, unknown> | null = null;

  if (params.scope === 'today' || params.scope === 'both') {
    const todayEvents = (data.events || [])
      .filter((ev) => !ev.is_deleted && ev.date === today && ev.status === 'ปกติ')
      .sort(sortByDateTime);
    mainEventCount += todayEvents.length;
    mainPreviewText = buildAgendaBriefingText(today, 'สรุปวาระงานประจำวัน (วันนี้)');
    mainFlex = buildDigestFlexMessage(today, 'วันนี้', todayEvents);
  }
  if (params.scope === 'tomorrow' || params.scope === 'both') {
    const tomorrowEvents = (data.events || [])
      .filter((ev) => !ev.is_deleted && ev.date === tomorrow && ev.status === 'ปกติ')
      .sort(sortByDateTime);
    mainEventCount += tomorrowEvents.length;
    const tmrText = buildAgendaBriefingText(tomorrow, 'สรุปวาระงานล่วงหน้า (วันพรุ่งนี้)');
    mainPreviewText = mainPreviewText ? `${mainPreviewText}\n\n━━━━━━━━━━\n\n${tmrText}` : tmrText;
    if (!mainFlex) {
      mainFlex = buildDigestFlexMessage(tomorrow, 'วันพรุ่งนี้', tomorrowEvents);
    }
  }
  if (params.scope === 'week') {
    const weekEvents = (data.events || [])
      .filter((ev) => !ev.is_deleted && ev.date && ev.date >= today && ev.date <= weekEnd && ev.status === 'ปกติ')
      .sort(sortByDateTime);
    mainEventCount = weekEvents.length;
    mainPreviewText = buildWeekAgendaText();
    mainFlex = buildWeekDigestFlexMessage();
  }

  const mainWillSend = Boolean(resolvedMainTargetId);

  return {
    scope: params.scope,
    mainTargetId: resolvedMainTargetId,
    mainWillSend,
    mainEventCount,
    mainPreviewText,
    mainFlex,
    personalTargets,
  };
}

export async function runScheduledLineQueue(
  q: LineScheduledQueueItem
): Promise<{ ok: boolean; statusMsg: string }> {
  const cfgStatus = getLineConfigStatus();
  const targetOverride = q.target_id ? q.target_id.trim() : undefined;
  const resolvedMainTargetId = String(targetOverride || cfgStatus.targetId || '').trim();
  const excludeTargets = new Set<string>();

  if (resolvedMainTargetId) {
    excludeTargets.add(resolvedMainTargetId);
  }

  const personalRes = await sendPersonalizedAssignedDigests(q.scope, excludeTargets);

  let mainOk = true;
  let mainMsg = '';
  const shouldRunMain = Boolean(resolvedMainTargetId) || personalRes.attempted === 0;

  if (shouldRunMain) {
    if (q.scope === 'today') {
      const r = await sendTodayDigest(targetOverride);
      mainOk = r.ok;
      mainMsg = r.message;
    } else if (q.scope === 'tomorrow') {
      const r = await sendTomorrowDigest(targetOverride);
      mainOk = r.ok;
      mainMsg = r.message;
    } else if (q.scope === 'both') {
      const r1 = await sendTodayDigest(targetOverride);
      const r2 = await sendTomorrowDigest(targetOverride);
      mainOk = r1.ok && r2.ok;
      mainMsg = `${r1.message} / ${r2.message}`;
    } else if (q.scope === 'week') {
      const r = await sendWeekDigest(targetOverride);
      mainOk = r.ok;
      mainMsg = r.message;
    }
  }

  if (personalRes.attempted === 0) {
    return { ok: mainOk, statusMsg: mainMsg || 'ส่งสำเร็จ' };
  }

  const personalAllOk = personalRes.okCount === personalRes.attempted;
  const personalSummary = `รายบุคคล ${personalRes.okCount}/${personalRes.attempted} เป้าหมาย`;
  if (!shouldRunMain) {
    return {
      ok: personalAllOk,
      statusMsg: personalAllOk ? personalSummary : `${personalSummary} (${personalRes.messages[0] || 'บางรายการไม่สำเร็จ'})`,
    };
  }

  return {
    ok: mainOk && personalAllOk,
    statusMsg: `${mainMsg} | ${personalSummary}`,
  };
}
