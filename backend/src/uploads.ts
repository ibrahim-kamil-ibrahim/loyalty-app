import { open } from 'node:fs/promises';
import { join } from 'node:path';

/** Where uploaded service images live (served at /uploads, git-ignored). */
export const UPLOADS_DIR = join(process.cwd(), 'uploads');

/** MIME types accepted for service images, mapped to a safe extension. */
export const ALLOWED_IMAGE_TYPES: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
};

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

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
