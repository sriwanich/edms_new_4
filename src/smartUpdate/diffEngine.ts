import fs from 'fs';
import { computeBufferSha256 } from './security.ts';

export interface DiffLineItem {
  type: 'context' | 'add' | 'del' | 'hunk';
  oldLine: number | null;
  newLine: number | null;
  text: string;
}

export interface FileDiffResult {
  path: string;
  action: 'add' | 'modify' | 'delete' | 'unchanged';
  isBinary: boolean;
  truncated: boolean;
  notice?: string;
  oldSize: number;
  newSize: number;
  oldSha256: string | null;
  newSha256: string | null;
  stats: {
    added: number;
    removed: number;
    oldLines: number;
    newLines: number;
  };
  lines: DiffLineItem[];
}

const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp', '.tiff', '.avif',
  '.woff', '.woff2', '.ttf', '.otf', '.eot',
  '.pdf', '.zip', '.tar', '.gz', '.tgz', '.7z', '.rar',
  '.mp3', '.mp4', '.wav', '.ogg', '.webm', '.mov',
  '.exe', '.dll', '.so', '.dylib', '.bin', '.db', '.sqlite',
]);

export function isProbablyBinaryBuffer(filePath: string, buf: Buffer): boolean {
  const lower = String(filePath || '').toLowerCase();
  const dot = lower.lastIndexOf('.');
  if (dot !== -1 && BINARY_EXTENSIONS.has(lower.slice(dot))) {
    return true;
  }
  const sampleLen = Math.min(buf.length, 4096);
  if (sampleLen === 0) return false;
  let suspicious = 0;
  for (let i = 0; i < sampleLen; i++) {
    const b = buf[i];
    if (b === 0) return true;
    if (b < 7 || (b > 14 && b < 32)) suspicious++;
  }
  return suspicious / sampleLen > 0.15;
}

interface RawOp {
  type: 'context' | 'add' | 'del';
  oldLine: number | null;
  newLine: number | null;
  text: string;
}

function splitLinesNormalized(text: string): string[] {
  if (!text) return [];
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const arr = normalized.split('\n');
  if (arr.length > 0 && arr[arr.length - 1] === '') {
    arr.pop();
  }
  return arr;
}

function computeLineOps(oldLines: string[], newLines: string[]): { ops: RawOp[]; truncated: boolean } {
  const n = oldLines.length;
  const m = newLines.length;

  let prefix = 0;
  while (prefix < n && prefix < m && oldLines[prefix] === newLines[prefix]) {
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < n - prefix &&
    suffix < m - prefix &&
    oldLines[n - 1 - suffix] === newLines[m - 1 - suffix]
  ) {
    suffix++;
  }

  const ops: RawOp[] = [];
  for (let i = 0; i < prefix; i++) {
    ops.push({ type: 'context', oldLine: i + 1, newLine: i + 1, text: oldLines[i] });
  }

  const midOld = oldLines.slice(prefix, n - suffix);
  const midNew = newLines.slice(prefix, m - suffix);
  const midN = midOld.length;
  const midM = midNew.length;

  let truncated = false;

  if (midN === 0 && midM > 0) {
    for (let j = 0; j < midM; j++) {
      ops.push({ type: 'add', oldLine: null, newLine: prefix + j + 1, text: midNew[j] });
    }
  } else if (midM === 0 && midN > 0) {
    for (let i = 0; i < midN; i++) {
      ops.push({ type: 'del', oldLine: prefix + i + 1, newLine: null, text: midOld[i] });
    }
  } else if (midN > 0 && midM > 0) {
    // Guard DP memory/CPU on very large diffs: use LCS DP up to 1600x1600 mid-section (~2.5M cells max)
    if (midN * midM <= 1_800_000) {
      const cols = midM + 1;
      const dp = new Int32Array((midN + 1) * cols);
      for (let i = midN - 1; i >= 0; i--) {
        const rowOff = i * cols;
        const nextRowOff = (i + 1) * cols;
        const a = midOld[i];
        for (let j = midM - 1; j >= 0; j--) {
          if (a === midNew[j]) {
            dp[rowOff + j] = dp[nextRowOff + j + 1] + 1;
          } else {
            const down = dp[nextRowOff + j];
            const right = dp[rowOff + j + 1];
            dp[rowOff + j] = down >= right ? down : right;
          }
        }
      }

      let i = 0;
      let j = 0;
      while (i < midN && j < midM) {
        if (midOld[i] === midNew[j]) {
          ops.push({ type: 'context', oldLine: prefix + i + 1, newLine: prefix + j + 1, text: midOld[i] });
          i++;
          j++;
        } else if (dp[(i + 1) * cols + j] >= dp[i * cols + j + 1]) {
          ops.push({ type: 'del', oldLine: prefix + i + 1, newLine: null, text: midOld[i] });
          i++;
        } else {
          ops.push({ type: 'add', oldLine: null, newLine: prefix + j + 1, text: midNew[j] });
          j++;
        }
      }
      while (i < midN) {
        ops.push({ type: 'del', oldLine: prefix + i + 1, newLine: null, text: midOld[i] });
        i++;
      }
      while (j < midM) {
        ops.push({ type: 'add', oldLine: null, newLine: prefix + j + 1, text: midNew[j] });
        j++;
      }
    } else {
      truncated = true;
      const cap = 400;
      for (let i = 0; i < Math.min(midN, cap); i++) {
        ops.push({ type: 'del', oldLine: prefix + i + 1, newLine: null, text: midOld[i] });
      }
      for (let j = 0; j < Math.min(midM, cap); j++) {
        ops.push({ type: 'add', oldLine: null, newLine: prefix + j + 1, text: midNew[j] });
      }
    }
  }

  for (let s = 0; s < suffix; s++) {
    const oldIdx = n - suffix + s;
    const newIdx = m - suffix + s;
    ops.push({ type: 'context', oldLine: oldIdx + 1, newLine: newIdx + 1, text: oldLines[oldIdx] });
  }

  return { ops, truncated };
}

function buildHunkLines(ops: RawOp[], contextLines = 3, maxOutputLines = 900): { lines: DiffLineItem[]; truncated: boolean } {
  const changedIndices: number[] = [];
  for (let i = 0; i < ops.length; i++) {
    if (ops[i].type !== 'context') changedIndices.push(i);
  }
  if (changedIndices.length === 0) {
    return { lines: [], truncated: false };
  }

  const ranges: Array<{ start: number; end: number }> = [];
  for (const idx of changedIndices) {
    const start = Math.max(0, idx - contextLines);
    const end = Math.min(ops.length - 1, idx + contextLines);
    const last = ranges[ranges.length - 1];
    if (last && start <= last.end + 1) {
      last.end = Math.max(last.end, end);
    } else {
      ranges.push({ start, end });
    }
  }

  const out: DiffLineItem[] = [];
  let truncated = false;

  for (const r of ranges) {
    const slice = ops.slice(r.start, r.end + 1);
    const firstOld = slice.find((x) => x.oldLine !== null)?.oldLine ?? 0;
    const firstNew = slice.find((x) => x.newLine !== null)?.newLine ?? 0;
    const oldCount = slice.filter((x) => x.type !== 'add').length;
    const newCount = slice.filter((x) => x.type !== 'del').length;
    out.push({
      type: 'hunk',
      oldLine: null,
      newLine: null,
      text: `@@ -${firstOld},${oldCount} +${firstNew},${newCount} @@`,
    });
    for (const item of slice) {
      if (out.length >= maxOutputLines) {
        truncated = true;
        break;
      }
      out.push(item);
    }
    if (truncated) break;
  }

  return { lines: out, truncated };
}

export function buildFileDiffFromBuffers(options: {
  path: string;
  action: 'add' | 'modify' | 'delete' | 'unchanged';
  oldBuffer: Buffer | null;
  newBuffer: Buffer | null;
  notice?: string;
}): FileDiffResult {
  const oldBuf = options.oldBuffer;
  const newBuf = options.newBuffer;
  const oldSize = oldBuf ? oldBuf.length : 0;
  const newSize = newBuf ? newBuf.length : 0;
  const oldSha256 = oldBuf ? computeBufferSha256(oldBuf) : null;
  const newSha256 = newBuf ? computeBufferSha256(newBuf) : null;

  const binary =
    (oldBuf ? isProbablyBinaryBuffer(options.path, oldBuf) : false) ||
    (newBuf ? isProbablyBinaryBuffer(options.path, newBuf) : false);

  if (binary) {
    return {
      path: options.path,
      action: options.action,
      isBinary: true,
      truncated: false,
      notice: options.notice || 'ไฟล์ไบนารีหรือรูปภาพ — แสดงการเปรียบเทียบขนาดและ SHA256 แทนข้อความรายบรรทัด',
      oldSize,
      newSize,
      oldSha256,
      newSha256,
      stats: { added: 0, removed: 0, oldLines: 0, newLines: 0 },
      lines: [],
    };
  }

  const MAX_DIFF_BYTES = 512 * 1024;
  if (oldSize > MAX_DIFF_BYTES || newSize > MAX_DIFF_BYTES) {
    return {
      path: options.path,
      action: options.action,
      isBinary: false,
      truncated: true,
      notice: options.notice || 'ไฟล์มีขนาดใหญ่เกิน 512 KB — แสดงการเปรียบเทียบ SHA256 และขนาดไฟล์',
      oldSize,
      newSize,
      oldSha256,
      newSha256,
      stats: { added: 0, removed: 0, oldLines: 0, newLines: 0 },
      lines: [],
    };
  }

  const oldLines = oldBuf ? splitLinesNormalized(oldBuf.toString('utf8')) : [];
  const newLines = newBuf ? splitLinesNormalized(newBuf.toString('utf8')) : [];

  const { ops, truncated: dpTruncated } = computeLineOps(oldLines, newLines);
  let added = 0;
  let removed = 0;
  for (const op of ops) {
    if (op.type === 'add') added++;
    else if (op.type === 'del') removed++;
  }

  // If added or deleted file, cap preview at 350 lines so UI stays snappy
  let lines: DiffLineItem[];
  let hunkTruncated = false;
  if (!oldBuf && newBuf) {
    const cap = 350;
    const shown = ops.slice(0, cap);
    hunkTruncated = ops.length > cap;
    lines = [
      {
        type: 'hunk',
        oldLine: null,
        newLine: null,
        text: `@@ -0,0 +1,${newLines.length} @@ (ไฟล์ใหม่)`,
      },
      ...shown,
    ];
  } else if (oldBuf && !newBuf) {
    const cap = 350;
    const shown = ops.slice(0, cap);
    hunkTruncated = ops.length > cap;
    lines = [
      {
        type: 'hunk',
        oldLine: null,
        newLine: null,
        text: `@@ -1,${oldLines.length} +0,0 @@ (ลบไฟล์)`,
      },
      ...shown,
    ];
  } else {
    const built = buildHunkLines(ops, 3, 900);
    lines = built.lines;
    hunkTruncated = built.truncated;
  }

  return {
    path: options.path,
    action: options.action,
    isBinary: false,
    truncated: dpTruncated || hunkTruncated,
    notice: options.notice,
    oldSize,
    newSize,
    oldSha256,
    newSha256,
    stats: {
      added,
      removed,
      oldLines: oldLines.length,
      newLines: newLines.length,
    },
    lines,
  };
}

export function readFileBufferSafe(absPath: string): Buffer | null {
  try {
    if (fs.existsSync(absPath) && fs.statSync(absPath).isFile()) {
      return fs.readFileSync(absPath);
    }
  } catch {
    // ignore
  }
  return null;
}
