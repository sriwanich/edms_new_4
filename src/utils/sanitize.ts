export function sanitizeUrl(raw: string | undefined | null): string {
  if (!raw) return '#';
  const trimmed = String(raw).trim();
  if (!trimmed) return '#';
  if (trimmed.startsWith('/') || trimmed.startsWith('#') || trimmed.startsWith('?')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    const protocol = parsed.protocol.toLowerCase();
    if (protocol === 'http:' || protocol === 'https:' || protocol === 'mailto:' || protocol === 'tel:') {
      return trimmed;
    }
    return '#';
  } catch {
    return '#';
  }
}

export function sanitizeHtml(html: string | undefined | null): string {
  if (!html) return '';
  let out = String(html);
  // Remove script/style/iframe/object/embed tags and their contents
  out = out.replace(/<(script|style|iframe|object|embed|form|meta|link)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
  out = out.replace(/<(script|style|iframe|object|embed|meta|link)\b[^>]*\/?>/gi, '');
  // Strip inline event handlers (on*)
  out = out.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  // Neutralize javascript:/vbscript:/data:text/html URIs
  out = out.replace(/\b(href|src)\s*=\s*(["'])\s*(?:javascript|vbscript|data:text\/html)[^"']*\2/gi, '$1=$2#$2');
  return out;
}
