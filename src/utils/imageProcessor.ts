import fs from 'fs';
import path from 'path';
import { Request, Response, NextFunction } from 'express';
import sharp from 'sharp';
import { invalidateUploadLookupCache } from './uploads.ts';

export type ImageOptimizationPreset = 'avatar' | 'person' | 'branding' | 'changelog' | 'attachment' | 'manual';

export const CONVERTIBLE_IMAGE_EXTS = [
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
  '.bmp',
  '.tif',
  '.tiff',
  '.avif',
  '.heic',
  '.heif',
] as const;

const CONVERTIBLE_IMAGE_EXT_SET = new Set<string>(CONVERTIBLE_IMAGE_EXTS);

const PRESET_OPTIONS: Record<ImageOptimizationPreset, { maxWidth: number; maxHeight: number; quality: number }> = {
  avatar: { maxWidth: 512, maxHeight: 512, quality: 82 },
  person: { maxWidth: 512, maxHeight: 512, quality: 82 },
  branding: { maxWidth: 1024, maxHeight: 1024, quality: 88 },
  changelog: { maxWidth: 1920, maxHeight: 1920, quality: 82 },
  attachment: { maxWidth: 1920, maxHeight: 1920, quality: 82 },
  manual: { maxWidth: 1920, maxHeight: 2400, quality: 88 },
};

export function isConvertibleImageExt(extOrFilename: string | null | undefined): boolean {
  const raw = String(extOrFilename || '').trim().toLowerCase();
  if (!raw) return false;
  const ext = raw.startsWith('.') ? raw : path.extname(raw);
  return CONVERTIBLE_IMAGE_EXT_SET.has(ext);
}

export function isImageMulterFile(file: Pick<Express.Multer.File, 'originalname' | 'mimetype' | 'path'> | null | undefined): boolean {
  if (!file) return false;
  if (isConvertibleImageExt(file.originalname) || isConvertibleImageExt(file.path)) {
    return true;
  }
  const mime = String(file.mimetype || '').toLowerCase();
  return mime.startsWith('image/') && !mime.includes('svg');
}

function replaceExtWithWebp(name: string): string {
  const ext = path.extname(name);
  const base = ext ? name.slice(0, -ext.length) : name;
  return `${base || 'image'}.webp`;
}

export async function convertImageFileToWebp(
  filePath: string,
  preset: ImageOptimizationPreset = 'attachment'
): Promise<{ path: string; filename: string; size: number; converted: boolean }> {
  const absInput = path.resolve(filePath);
  const statBefore = await fs.promises.stat(absInput);
  const parsed = path.parse(absInput);
  const targetPath = path.join(parsed.dir, `${parsed.name}.webp`);
  const tmpPath = `${targetPath}.webp_tmp_${process.pid}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const cfg = PRESET_OPTIONS[preset] || PRESET_OPTIONS.attachment;

  try {
    await sharp(absInput, { animated: true, limitInputPixels: false })
      .rotate()
      .resize({
        width: cfg.maxWidth,
        height: cfg.maxHeight,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({
        quality: cfg.quality,
        effort: 4,
      })
      .toFile(tmpPath);

    const tmpStat = await fs.promises.stat(tmpPath);
    // If already .webp and re-encoding made it larger without resizing benefits, keep the original .webp
    if (parsed.ext.toLowerCase() === '.webp' && tmpStat.size >= statBefore.size && statBefore.size < 250 * 1024) {
      await fs.promises.unlink(tmpPath).catch(() => {});
      return {
        path: absInput,
        filename: path.basename(absInput),
        size: statBefore.size,
        converted: true,
      };
    }

    await fs.promises.rename(tmpPath, targetPath);
    if (targetPath !== absInput) {
      await fs.promises.unlink(absInput).catch(() => {});
    }
    invalidateUploadLookupCache(absInput);
    invalidateUploadLookupCache(targetPath);

    return {
      path: targetPath,
      filename: path.basename(targetPath),
      size: tmpStat.size,
      converted: true,
    };
  } catch (err) {
    await fs.promises.unlink(tmpPath).catch(() => {});
    console.warn('[WebP Converter] Fallback to original file:', absInput, err instanceof Error ? err.message : err);
    return {
      path: absInput,
      filename: path.basename(absInput),
      size: statBefore.size,
      converted: false,
    };
  }
}

export async function convertMulterFileToWebp(
  file: Express.Multer.File,
  preset: ImageOptimizationPreset = 'attachment'
): Promise<Express.Multer.File> {
  if (!isImageMulterFile(file) || !file.path) {
    return file;
  }
  const result = await convertImageFileToWebp(file.path, preset);
  if (result.converted) {
    file.path = result.path;
    file.filename = result.filename;
    file.size = result.size;
    file.mimetype = 'image/webp';
    if (file.originalname) {
      file.originalname = replaceExtWithWebp(file.originalname);
    }
  }
  return file;
}

export function optimizeUploadedImages(preset: ImageOptimizationPreset = 'attachment') {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const tasks: Promise<unknown>[] = [];
      if (req.file) {
        tasks.push(convertMulterFileToWebp(req.file, preset));
      }
      if (req.files) {
        if (Array.isArray(req.files)) {
          for (const f of req.files) {
            tasks.push(convertMulterFileToWebp(f, preset));
          }
        } else {
          for (const fileArr of Object.values(req.files)) {
            if (Array.isArray(fileArr)) {
              for (const f of fileArr) {
                tasks.push(convertMulterFileToWebp(f, preset));
              }
            }
          }
        }
      }
      if (tasks.length > 0) {
        await Promise.all(tasks);
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

export async function saveBase64ImageAsWebp(
  base64DataUrl: string,
  targetDir: string,
  filenameBase: string,
  preset: ImageOptimizationPreset = 'avatar'
): Promise<{ fileName: string; filePath: string; size: number } | null> {
  const matches = String(base64DataUrl || '').trim().match(/^data:image\/([a-z0-9+.-]+);base64,(.+)$/i);
  if (!matches) return null;

  const rawSubtype = matches[1].toLowerCase();
  const buffer = Buffer.from(matches[2], 'base64');
  const cfg = PRESET_OPTIONS[preset] || PRESET_OPTIONS.avatar;
  const safeBase = String(filenameBase || `img_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '_');
  const webpFileName = `${safeBase}.webp`;
  const webpFilePath = path.join(targetDir, webpFileName);

  try {
    await sharp(buffer, { animated: true, limitInputPixels: false })
      .rotate()
      .resize({
        width: cfg.maxWidth,
        height: cfg.maxHeight,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({
        quality: cfg.quality,
        effort: 4,
      })
      .toFile(webpFilePath);

    const stat = await fs.promises.stat(webpFilePath);
    invalidateUploadLookupCache(webpFilePath);
    return {
      fileName: webpFileName,
      filePath: webpFilePath,
      size: stat.size,
    };
  } catch (err) {
    console.warn('[WebP Converter] Base64 conversion fallback:', err instanceof Error ? err.message : err);
    const fallbackExt = rawSubtype === 'jpeg' ? 'jpg' : rawSubtype.replace(/[^a-z0-9]/g, '').slice(0, 8) || 'png';
    const fallbackName = `${safeBase}.${fallbackExt}`;
    const fallbackPath = path.join(targetDir, fallbackName);
    await fs.promises.writeFile(fallbackPath, buffer);
    invalidateUploadLookupCache(fallbackPath);
    return {
      fileName: fallbackName,
      filePath: fallbackPath,
      size: buffer.length,
    };
  }
}
