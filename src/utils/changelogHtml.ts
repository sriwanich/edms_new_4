import fs from 'fs';
import path from 'path';

export interface ChangelogMediaItem {
  src: string;
  alt: string;
}

export interface FormattedChangelogContent {
  textHtml: string;
  fullHtml: string;
  images: ChangelogMediaItem[];
  plainText: string;
}

/**
 * Rewrites legacy external schedule.dpmpry.online/images/* URLs to local /images/*
 * when the image asset exists locally in public/images.
 */
export function normalizeChangelogImageUrl(rawSrc: string): string {
  const src = String(rawSrc || '').trim();
  if (!src) return '';

  // Block dangerous URI protocols
  if (/^(javascript|vbscript):/i.test(src)) return '';

  const legacyMatch = src.match(/^https?:\/\/(?:www\.)?schedule\.dpmpry\.online\/images\/([^?#\s]+)/i);
  if (legacyMatch && legacyMatch[1]) {
    const fileName = path.basename(legacyMatch[1]);
    const localPath = path.join(process.cwd(), 'public', 'images', fileName);
    if (fs.existsSync(localPath)) {
      return `/images/${fileName}`;
    }
  }
  return src;
}

/**
 * Sanitizes rich HTML from Quill / legacy MySQL changelog entries while preserving
 * formatting tags (headings, lists, bold, links, code) and images.
 */
export function sanitizeChangelogHtml(rawHtml: string): string {
  let html = String(rawHtml || '').trim();
  if (!html) return '';

  // Strip dangerous container tags completely
  html = html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, '')
    .replace(/<(iframe|object|embed|form|input|button|textarea|select|meta|link)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(iframe|object|embed|form|input|button|textarea|select|meta|link)\b[^>]*\/?>/gi, '');

  // Strip inline event handlers (onclick, onerror, onload, etc.)
  html = html.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

  // Strip javascript:/vbscript: in href/src
  html = html.replace(/(href|src)\s*=\s*(["'])\s*(?:javascript|vbscript):[\s\S]*?\2/gi, '$1="#"');

  // Rewrite legacy image URLs in <img src="...">
  html = html.replace(/<img\b([^>]*?)src\s*=\s*(["'])([^"']+)\2([^>]*?)>/gi, (_full, before, quote, srcVal, after) => {
    const normalized = normalizeChangelogImageUrl(srcVal);
    if (!normalized) return '';
    return `<img${before}src=${quote}${normalized}${quote}${after}>`;
  });

  // If plain text without HTML tags, convert newlines to paragraphs
  if (!/<[a-z][\s\S]*>/i.test(html)) {
    html = html
      .split(/\n{2,}/)
      .map((para) => `<p>${para.replace(/\n/g, '<br>')}</p>`)
      .join('');
  }

  return html;
}

/**
 * Extracts images for the dedicated responsive media gallery and returns clean
 * formatted text HTML alongside the image list.
 */
export function formatChangelogEntryContent(rawHtml: string): FormattedChangelogContent {
  const fullHtml = sanitizeChangelogHtml(rawHtml);
  const images: ChangelogMediaItem[] = [];
  const seenSrc = new Set<string>();

  const textWithoutImgs = fullHtml.replace(/<img\b([^>]*)>/gi, (_tag, attrs) => {
    const srcMatch = attrs.match(/src\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const altMatch = attrs.match(/alt\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const src = normalizeChangelogImageUrl(srcMatch ? (srcMatch[1] || srcMatch[2] || srcMatch[3] || '') : '');
    const alt = (altMatch ? (altMatch[1] || altMatch[2] || '') : '').trim();
    if (src && !seenSrc.has(src)) {
      seenSrc.add(src);
      images.push({ src, alt });
    }
    return '';
  });

  // Clean up empty paragraphs / wrappers left after extracting images
  const textHtml = textWithoutImgs
    .replace(/<p(?:\s+[^>]*)?>\s*(?:<br\s*\/?>|&nbsp;|\s)*<\/p>/gi, '')
    .replace(/<div(?:\s+[^>]*)?>\s*(?:<br\s*\/?>|&nbsp;|\s)*<\/div>/gi, '')
    .trim();

  const plainText = textHtml
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    textHtml,
    fullHtml,
    images,
    plainText,
  };
}
