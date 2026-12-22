import type { Prisma } from '../generated/prisma/client.js';

const MAX_SEQ = 26 * 26 * 999; // AA001 .. ZZ999

/**
 * Derive a 2-letter uppercase prefix from an explicit code or business name.
 * "History Hotel" -> "HH", "Iki" -> "IK", fallback "CU".
 */
export function normalizeBusinessPrefix(explicit?: string | null, fallbackName?: string | null): string {
  if (explicit) {
    const letters = explicit.replace(/[^a-zA-Z]/g, '').toUpperCase();
    if (letters.length >= 2) return letters.slice(0, 2);
  }
  if (fallbackName) {
    const words = fallbackName
      .trim()
      .split(/\s+/)
      .map((w) => w.replace(/[^a-zA-Z]/g, '').toUpperCase())
      .filter((w) => w.length > 0);
    if (words.length >= 2) {
      return `${words[0][0]}${words[1][0]}`;
    }
    if (words.length === 1 && words[0].length >= 2) {
      return words[0].slice(0, 2);
    }
    if (words.length === 1 && words[0].length === 1) {
      return `${words[0][0]}X`;
    }
  }
  return 'CU';
}

/**
 * Format a 1-based sequence into `<PREFIX>-AA001` .. `<PREFIX>-AA999` -> `<PREFIX>-AB001` .. `ZZ999`.
 */
export function formatCustomerCode(prefix: string, seq: number): string {
  if (!Number.isInteger(seq) || seq < 1 || seq > MAX_SEQ) {
    throw new RangeError(`Customer sequence out of range: ${seq}`);
  }
  const zeroBased = seq - 1;
  const numPart = (zeroBased % 999) + 1;
  const letterIdx = Math.floor(zeroBased / 999);
  const first = String.fromCharCode(65 + Math.floor(letterIdx / 26));
  const second = String.fromCharCode(65 + (letterIdx % 26));
  const padded = String(numPart).padStart(3, '0');
  return `${prefix}-${first}${second}${padded}`;
}

/**
 * Atomically increments the business's customer counter inside `tx` and returns
 * the next `<PREFIX>-AA001` code.
 */
export async function allocateCustomerCode(
  tx: Prisma.TransactionClient,
  businessId: string,
): Promise<string> {
  const updated = await tx.business.update({
    where: { id: businessId },
    data: { nextCustomerSeq: { increment: 1 } },
    select: { name: true, customerIdPrefix: true, nextCustomerSeq: true },
  });
  const prefix = normalizeBusinessPrefix(updated.customerIdPrefix, updated.name);
  return formatCustomerCode(prefix, updated.nextCustomerSeq);
}
