import { open, unlink } from 'node:fs/promises';
import { basename, join } from 'node:path';

/** Where uploaded service images live (served at /uploads, git-ignored). */
export const UPLOADS_DIR = join(process.cwd(), 'uploads');

/**
 * Private customer screenshot evidence. Lives under the persisted uploads
 * volume but main.ts explicitly blocks it from the public /uploads route.
 */
export const EVIDENCE_PRIVATE_DIR = join(UPLOADS_DIR, 'private-evidence');

/** MIME types accepted for service images, mapped to a safe extension. */
export const ALLOWED_IMAGE_TYPES: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
};

/** Evidence screenshots are PNG/JPEG only (what mobile screenshots/cameras emit). */
export const ALLOWED_EVIDENCE_IMAGE_TYPES: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
};

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
export const MAX_EVIDENCE_BYTES = 10 * 1024 * 1024;

/** Deletes a previously uploaded file under `/uploads/<filename>` if present. */
export async function deleteUploadedFile(url: string | null | undefined): Promise<void> {
  if (!url || !url.startsWith('/uploads/')) return;
  const filename = basename(url);
  if (!filename || filename === '.' || filename === '..') return;
  await unlink(join(UPLOADS_DIR, filename)).catch(() => undefined);
}

/**
 * Checks the real file signature, not just the client-declared MIME type:
 * an HTML/JS payload renamed to `logo.png` is rejected.
 */
export async function hasImageSignature(filePath: string, mimeType: string): Promise<boolean> {
  const handle = await open(filePath, 'r');
  try {
    const header = Buffer.alloc(12);
    await handle.read(header, 0, header.length, 0);

    if (mimeType === 'image/png') {
      return header.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    }
    if (mimeType === 'image/jpeg') {
      return header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
    }
    if (mimeType === 'image/webp') {
      return (
        header.subarray(0, 4).toString('ascii') === 'RIFF' &&
        header.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    }
    return false;
  } finally {
    await handle.close();
  }
}

/** Byte-signature validation for in-memory uploads (no temp file needed). */
export function hasImageSignatureBuffer(buffer: Buffer, mimeType: string): boolean {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return false;
  if (mimeType === 'image/png') {
    return buffer
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  }
  if (mimeType === 'image/jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mimeType === 'image/webp') {
    return (
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}
