import type { Application, NextFunction, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';

export interface ModulePreloadEntry {
  href: string;
  crossorigin: 'anonymous' | 'use-credentials' | null;
}

interface ViteManifestChunk {
  file?: string;
  imports?: string[];
  css?: string[];
  isEntry?: boolean;
}

const MAX_LINK_HEADER_ENTRIES = 8;
const MAX_LINK_HEADER_BYTES = 2048;

const SKIP_OR_SCRIPT_RE =
  /<!--[\s\S]*?-->|<script\b((?:"[^"]*"|'[^']*'|[^'">])*)>[\s\S]*?<\/script>|<noscript\b[^>]*>[\s\S]*?<\/noscript>|<style\b[^>]*>[\s\S]*?<\/style>|<textarea\b[^>]*>[\s\S]*?<\/textarea>|<template\b[^>]*>[\s\S]*?<\/template>/gi;

const LINK_TAG_RE = /<link\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi;

const ATTR_RE = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

const STATIC_IMPORT_RE =
  /(?:^|[\s;{}])(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

const manifestCache: { mtimeMs: number; byFile: Map<string, string[]> } = {
  mtimeMs: -1,
  byFile: new Map(),
};

const localImportCache = new Map<string, { mtimeMs: number; deps: string[] }>();

function parseAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  ATTR_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ATTR_RE.exec(raw)) !== null) {
    const name = m[1].toLowerCase();
    const val = m[2] ?? m[3] ?? m[4] ?? '';
    attrs[name] = val;
  }
  return attrs;
}

function isSafePreloadHref(raw: string): boolean {
  if (!raw || raw.length > 512) return false;
  if (/[\r\n\t\s<>"'`\\;,()]/.test(raw)) return false;
  if (raw.startsWith('/') && !raw.startsWith('//')) return true;
  if (/^https?:\/\/[^/\s]+/i.test(raw)) return true;
  return false;
}

function normalizeCrossorigin(attrs: Record<string, string>): 'anonymous' | 'use-credentials' | null {
  if (!Object.prototype.hasOwnProperty.call(attrs, 'crossorigin')) {
    return null;
  }
  const val = String(attrs.crossorigin || '').trim().toLowerCase();
  if (val === 'use-credentials') return 'use-credentials';
  return 'anonymous';
}

function escapeAttr(val: string): string {
  return val.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function loadViteManifestDeps(appRoot: string): Map<string, string[]> {
  const manifestPath = path.join(appRoot, 'dist', '.vite', 'manifest.json');
  try {
    if (!fs.existsSync(manifestPath)) {
      if (manifestCache.mtimeMs !== 0) {
        manifestCache.mtimeMs = 0;
        manifestCache.byFile.clear();
      }
      return manifestCache.byFile;
    }
    const stat = fs.statSync(manifestPath);
    if (stat.mtimeMs === manifestCache.mtimeMs) {
      return manifestCache.byFile;
    }
    const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<string, ViteManifestChunk>;
    const next = new Map<string, string[]>();

    const collectImports = (key: string, visited: Set<string>, out: Set<string>) => {
      if (visited.has(key)) return;
      visited.add(key);
      const chunk = raw[key];
      if (!chunk || !Array.isArray(chunk.imports)) return;
      for (const impKey of chunk.imports) {
        const dep = raw[impKey];
        if (dep?.file) {
          const href = dep.file.startsWith('/') ? dep.file : `/${dep.file}`;
          out.add(href);
        }
        collectImports(impKey, visited, out);
      }
    };

    for (const [key, chunk] of Object.entries(raw)) {
      if (!chunk?.file) continue;
      const entryHref = chunk.file.startsWith('/') ? chunk.file : `/${chunk.file}`;
      const deps = new Set<string>();
      collectImports(key, new Set<string>(), deps);
      if (deps.size > 0) {
        next.set(entryHref, Array.from(deps));
      }
    }

    manifestCache.mtimeMs = stat.mtimeMs;
    manifestCache.byFile = next;
  } catch {
    // Ignore malformed or mid-build manifest
  }
  return manifestCache.byFile;
}

function resolveLocalStaticImports(appRoot: string, href: string): string[] {
  if (!href.startsWith('/') || href.startsWith('//')) return [];
  const [pathname, query] = href.split('?');
  if (!/\.(m?js)$/i.test(pathname)) return [];
  if (pathname.startsWith('/assets/')) return [];

  const rel = pathname.replace(/^\/+/, '');
  if (!rel || rel.includes('..') || rel.includes('\0')) return [];

  const publicRoot = path.resolve(appRoot, 'public');
  const absFile = path.resolve(publicRoot, rel);
  if (!absFile.startsWith(publicRoot + path.sep)) return [];

  try {
    if (!fs.existsSync(absFile)) return [];
    const stat = fs.statSync(absFile);
    if (!stat.isFile() || stat.size > 256 * 1024) return [];

    const cached = localImportCache.get(absFile);
    if (cached && cached.mtimeMs === stat.mtimeMs) {
      return cached.deps.map((d) => (query && !d.includes('?') ? `${d}?${query}` : d));
    }

    const src = fs.readFileSync(absFile, 'utf8');
    // Fast skip when file has no ES module import/export keywords
    if (!src.includes('import') && !src.includes('export')) {
      localImportCache.set(absFile, { mtimeMs: stat.mtimeMs, deps: [] });
      return [];
    }

    const stripped = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/[^\r\n]*/g, '$1');
    const dirPosix = path.posix.dirname(pathname);
    const deps = new Set<string>();
    STATIC_IMPORT_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = STATIC_IMPORT_RE.exec(stripped)) !== null) {
      const spec = m[1]; // Only statically imported modules (not lazy dynamic import())
      if (!spec) continue;
      if (spec.startsWith('./') || spec.startsWith('../')) {
        const resolved = path.posix.normalize(path.posix.join(dirPosix, spec));
        if (resolved.startsWith('/') && !resolved.startsWith('/..') && /\.(m?js)(\?|$)/i.test(resolved)) {
          deps.add(resolved);
        }
      } else if (spec.startsWith('/') && !spec.startsWith('//') && /\.(m?js)(\?|$)/i.test(spec)) {
        deps.add(spec);
      }
    }

    const depList = Array.from(deps);
    if (localImportCache.size > 500) localImportCache.clear();
    localImportCache.set(absFile, { mtimeMs: stat.mtimeMs, deps: depList });
    return depList.map((d) => (query && !d.includes('?') ? `${d}?${query}` : d));
  } catch {
    return [];
  }
}

export function extractModulePreloads(
  html: string,
  appRoot: string,
  extraHrefs?: unknown
): { all: ModulePreloadEntry[]; toInject: ModulePreloadEntry[] } {
  const headMatch = /<head\b[^>]*>([\s\S]*?)<\/head>/i.exec(html);
  const headContent = headMatch ? headMatch[1] : '';

  const existing = new Set<string>();
  if (headContent) {
    LINK_TAG_RE.lastIndex = 0;
    let lm: RegExpExecArray | null;
    while ((lm = LINK_TAG_RE.exec(headContent)) !== null) {
      const attrs = parseAttributes(lm[1]);
      const rel = (attrs.rel || '').toLowerCase().split(/\s+/);
      if (rel.includes('modulepreload') && attrs.href) {
        existing.add(attrs.href.trim());
      }
    }
  }

  const ordered: ModulePreloadEntry[] = [];
  const seen = new Set<string>();
  const viteDeps = loadViteManifestDeps(appRoot);

  const addWithDeps = (href: string, crossorigin: 'anonymous' | 'use-credentials' | null, depth = 0) => {
    const clean = href.trim();
    if (!isSafePreloadHref(clean) || seen.has(clean)) return;
    seen.add(clean);
    ordered.push({ href: clean, crossorigin });

    if (depth >= 4) return;
    const basePath = clean.split('?')[0];
    const manifestChildren = viteDeps.get(basePath);
    if (manifestChildren) {
      for (const child of manifestChildren) {
        addWithDeps(child, crossorigin ?? 'anonymous', depth + 1);
      }
    }
    const localChildren = resolveLocalStaticImports(appRoot, clean);
    for (const child of localChildren) {
      addWithDeps(child, crossorigin, depth + 1);
    }
  };

  if (Array.isArray(extraHrefs)) {
    for (const item of extraHrefs) {
      if (typeof item === 'string') {
        addWithDeps(item, 'anonymous');
      } else if (item && typeof item === 'object' && typeof (item as ModulePreloadEntry).href === 'string') {
        const entry = item as ModulePreloadEntry;
        addWithDeps(entry.href, entry.crossorigin ?? 'anonymous');
      }
    }
  }

  SKIP_OR_SCRIPT_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = SKIP_OR_SCRIPT_RE.exec(html)) !== null) {
    if (m[1] === undefined) continue;
    const attrs = parseAttributes(m[1]);
    if ((attrs.type || '').trim().toLowerCase() !== 'module') continue;
    if (!attrs.src) continue;
    addWithDeps(attrs.src, normalizeCrossorigin(attrs));
  }

  const toInject = ordered.filter((entry) => !existing.has(entry.href));
  return { all: ordered, toInject };
}

export function injectModulePreloadTags(html: string, entries: ModulePreloadEntry[]): string {
  if (!entries.length) return html;

  const tags = entries
    .map((entry) => {
      const co = entry.crossorigin ? ` crossorigin="${entry.crossorigin}"` : '';
      return `<link rel="modulepreload" href="${escapeAttr(entry.href)}"${co}>`;
    })
    .join('\n');

  const headOpenMatch = /<head\b[^>]*>/i.exec(html);
  if (!headOpenMatch) return html;

  const headStart = headOpenMatch.index;
  const headOpenEnd = headStart + headOpenMatch[0].length;
  const headCloseIdx = html.toLowerCase().indexOf('</head>', headOpenEnd);
  if (headCloseIdx === -1) return html;

  const headInner = html.slice(headOpenEnd, headCloseIdx);

  // Place immediately after viewport or charset meta so the preload scanner fetches modules first
  const viewportMatch = /<meta\b[^>]*name=["']?viewport["']?[^>]*>/i.exec(headInner);
  const charsetMatch = /<meta\b[^>]*charset=[^>]*>/i.exec(headInner);
  const anchor = viewportMatch || charsetMatch;

  const insertAt = anchor ? headOpenEnd + anchor.index + anchor[0].length : headOpenEnd;
  return `${html.slice(0, insertAt)}\n${tags}${html.slice(insertAt)}`;
}

function appendModulePreloadLinkHeader(res: Response, entries: ModulePreloadEntry[]): void {
  if (!entries.length || res.headersSent) return;
  if (res.statusCode >= 300 && res.statusCode !== 304) return;

  const parts: string[] = [];
  let totalBytes = 0;

  for (const entry of entries) {
    if (parts.length >= MAX_LINK_HEADER_ENTRIES) break;
    if (!isSafePreloadHref(entry.href)) continue;
    const co = entry.crossorigin ? `; crossorigin=${entry.crossorigin}` : '';
    const part = `<${entry.href}>; rel=modulepreload${co}`;
    if (totalBytes + part.length + 2 > MAX_LINK_HEADER_BYTES) break;
    parts.push(part);
    totalBytes += part.length + 2;
  }

  if (!parts.length) return;

  const existing = res.getHeader('Link');
  const existingStr = Array.isArray(existing) ? existing.join(', ') : typeof existing === 'string' ? existing : '';
  const merged = existingStr ? `${existingStr}, ${parts.join(', ')}` : parts.join(', ');
  if (merged.length <= MAX_LINK_HEADER_BYTES + 1024) {
    res.setHeader('Link', merged);
  }
}

/**
 * Automatically injects `<link rel="modulepreload">` tags early in `<head>`
 * and RFC 8288 HTTP `Link` headers for every ES module (`<script type="module" src="...">`)
 * plus its transitive static imports (from local files or Vite `dist/.vite/manifest.json`).
 */
export function attachModulePreloadMiddleware(app: Application, appRoot: string): void {
  app.use((req: Request, res: Response, next: NextFunction) => {
    const origRender = res.render.bind(res);

    res.render = ((
      view: string,
      options?: Record<string, unknown> | ((err: Error, html: string) => void),
      callback?: (err: Error, html: string) => void
    ) => {
      let opts: Record<string, unknown> | undefined;
      let cb: ((err: Error, html: string) => void) | undefined;

      if (typeof options === 'function') {
        cb = options as (err: Error, html: string) => void;
        opts = undefined;
      } else {
        opts = options;
        cb = callback;
      }

      const wrappedCb = (err: Error, html: string) => {
        if (err) {
          if (cb) {
            cb(err, html);
            return;
          }
          if (typeof req.next === 'function') {
            req.next(err);
            return;
          }
          throw err;
        }

        let output = html;
        if (typeof html === 'string' && !res.locals.disableModulePreload) {
          try {
            const { all, toInject } = extractModulePreloads(html, appRoot, res.locals.modulePreloads);
            if (toInject.length > 0) {
              output = injectModulePreloadTags(html, toInject);
            }
            if (!cb && all.length > 0) {
              appendModulePreloadLinkHeader(res, all);
            }
          } catch {
            output = html;
          }
        }

        if (cb) {
          cb(err, output);
          return;
        }
        res.send(output);
      };

      if (opts !== undefined) {
        return origRender(view, opts as never, wrappedCb as never);
      }
      return origRender(view, wrappedCb as never);
    }) as typeof res.render;

    next();
  });
}
