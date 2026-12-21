import crypto from 'crypto';
import { argon2id, argon2Verify } from 'hash-wasm';
import bcrypt from 'bcryptjs';

export const ARGON2ID_MEMORY_KIB = 65536; // 64 MB
export const ARGON2ID_ITERATIONS = 3;
export const ARGON2ID_PARALLELISM = 1;
export const ARGON2ID_HASH_LENGTH = 32;

export function isArgon2idHash(storedHash?: string | null): boolean {
  return Boolean(storedHash && String(storedHash).trim().startsWith('$argon2id$'));
}

function hasStrongArgon2idParams(storedHash: string): boolean {
  const match = storedHash.trim().match(/^\$argon2id\$v=\d+\$m=(\d+),t=(\d+),p=(\d+)\$/);
  if (!match) return false;
  const mem = Number(match[1]);
  const iter = Number(match[2]);
  const par = Number(match[3]);
  return (
    mem >= ARGON2ID_MEMORY_KIB &&
    iter >= ARGON2ID_ITERATIONS &&
    par >= ARGON2ID_PARALLELISM
  );
}

export function needsPasswordRehash(storedHash?: string | null): boolean {
  if (!storedHash) return true;
  const trimmed = String(storedHash).trim();
  if (!isArgon2idHash(trimmed)) return true;
  return !hasStrongArgon2idParams(trimmed);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = new Uint8Array(crypto.randomBytes(16));
  return argon2id({
    password,
    salt,
    parallelism: ARGON2ID_PARALLELISM,
    iterations: ARGON2ID_ITERATIONS,
    memorySize: ARGON2ID_MEMORY_KIB,
    hashLength: ARGON2ID_HASH_LENGTH,
    outputType: 'encoded',
  });
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  if (!storedHash) return false;
  const trimmed = String(storedHash).trim();
  try {
    if (trimmed.startsWith('$argon2')) {
      return await argon2Verify({ password, hash: trimmed });
    }
    // Verify legacy bcrypt hashes so existing users can transparently upgrade to Argon2id on login
    if (trimmed.startsWith('$2')) {
      const normalizedHash = trimmed.replace(/^\$2[yb]\$/, '$2a$');
      return bcrypt.compareSync(password, normalizedHash);
    }
    return false;
  } catch (err) {
    console.warn('[Argon2id] Verify error:', err);
    if (trimmed.startsWith('$2')) {
      try {
        const normalizedHash = trimmed.replace(/^\$2[yb]\$/, '$2a$');
        return bcrypt.compareSync(password, normalizedHash);
      } catch {
        return false;
      }
    }
    return false;
  }
}
