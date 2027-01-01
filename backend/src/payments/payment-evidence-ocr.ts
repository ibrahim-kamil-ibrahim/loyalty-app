import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  preprocessEvidenceImage,
  type PreprocessResult,
  type PreprocessVariant,
} from './payment-evidence-preprocess.js';

const execFileAsync = promisify(execFile);

export const PAYMENT_EVIDENCE_OCR = Symbol('PAYMENT_EVIDENCE_OCR');

export type OcrRecognitionResult = {
  text: string;
  confidence: number;
  /** Optional diagnostics: which preprocessing variant/PSM produced the result. */
  variant?: string;
  psm?: string;
  preprocessing?: PreprocessResult['analysis'];
};

export interface PaymentEvidenceOcr {
  recognize(imagePath: string): Promise<OcrRecognitionResult>;
}

export type TesseractRunner = (args: string[]) => Promise<string>;

export type TesseractPaymentEvidenceOcrOptions = {
  /** Injectable runner for unit tests. */
  run?: TesseractRunner;
  /** Disable preprocessing for deterministic low-level tests. */
  preprocess?: boolean;
};

const PRIMARY_PSMS = ['6', '11'] as const;
const FALLBACK_PSMS = ['4'] as const;

function parseTsv(stdout: string): { text: string; confidence: number } | null {
  const lineWords = new Map<string, string[]>();
  let confidenceTotal = 0;
  let confidenceCount = 0;
  for (const row of stdout.split(/\r?\n/).slice(1)) {
    const columns = row.split('\t');
    if (columns.length < 12) continue;
    const text = columns.slice(11).join(' ').trim();
    const confidence = Number(columns[10]);
    if (!text || !Number.isFinite(confidence) || confidence < 0) continue;
    const key = `${columns[1]}:${columns[2]}:${columns[3]}:${columns[4]}`;
    const words = lineWords.get(key) ?? [];
    words.push(text);
    lineWords.set(key, words);
    confidenceTotal += confidence;
    confidenceCount += 1;
  }
  if (lineWords.size === 0 || confidenceCount === 0) return null;
  return {
    text: [...lineWords.values()].map((words) => words.join(' ')).join('\n'),
    confidence: Math.max(0, Math.min(1, confidenceTotal / confidenceCount / 100)),
  };
}

function extractionRichness(text: string): number {
  let score = 0;
  if (/\b(?:telebirr|telebir|ebirr|e-birr|coopay|kaafi|cbe|awash|zamzam)\b/i.test(text)) score += 2;
  if (/\b(?:etb|birr)\s*[0-9]|[0-9][0-9,.]*\s*(?:etb|birr)\b/i.test(text)) score += 1;
  if (/\b(?:ref(?:erence)?|transaction|txn|trx|id|receipt)\b[^\n]{0,24}[A-Z0-9]{4,}/i.test(text)) score += 1;
  if (/\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b|\b\d{4}-\d{2}-\d{2}\b/.test(text)) score += 1;
  if (/\b(?:received|credited|you sent|sent\s+etb|you have transferred|transferred\s+etb|debited|transfer money|transaction to|payment sent)\b/i.test(text)) {
    score += 2;
  }
  if (/\b(?:confirmed|successful|success)\b/i.test(text)) score += 1;
  return score;
}

function scoreCandidate(result: OcrRecognitionResult): number {
  const richness = extractionRichness(result.text);
  return result.confidence * 3 + richness * 0.4 + Math.min(result.text.length, 800) / 4000;
}

/**
 * Server-side Tesseract OCR with camera-image preprocessing.
 *
 * - Phone-screen photos are preprocessed into perspective/cropped/deskewed/
 *   contrast/dark-boost variants (see payment-evidence-preprocess.ts).
 * - Multiple Tesseract layout modes are attempted; the pass with the best
 *   confidence plus extracted-payment richness wins.
 * - The production backend image installs tesseract-ocr and tesseract-ocr-eng.
 */
export class TesseractPaymentEvidenceOcr implements PaymentEvidenceOcr {
  private readonly run: TesseractRunner;
  private readonly preprocess: boolean;

  constructor(options: TesseractPaymentEvidenceOcrOptions = {}) {
    this.preprocess = options.preprocess ?? true;
    this.run =
      options.run ??
      (async (args: string[]) => {
        try {
          const result = await execFileAsync('tesseract', args, {
            timeout: 25_000,
            maxBuffer: 8 * 1024 * 1024,
            windowsHide: true,
            env: { ...process.env, OMP_THREAD_LIMIT: '1' },
          });
          return result.stdout;
        } catch (error) {
          const code =
            typeof error === 'object' && error !== null && 'code' in error
              ? String((error as { code?: unknown }).code)
              : '';
          if (code === 'ENOENT') throw new Error('OCR_ENGINE_UNAVAILABLE');
          throw new Error('OCR_ENGINE_FAILED');
        }
      });
  }

  private async recognizePass(
    imagePath: string,
    psm: string,
    variant: string,
  ): Promise<OcrRecognitionResult> {
    const stdout = await this.run([imagePath, 'stdout', '--psm', psm, '-l', 'eng', 'tsv']);
    const parsed = parseTsv(stdout);
    if (!parsed) throw new Error('OCR_EMPTY_TEXT');
    return { ...parsed, variant, psm };
  }

  async recognize(imagePath: string): Promise<OcrRecognitionResult> {
    let prepared: PreprocessResult | null = null;
    if (this.preprocess) {
      try {
        prepared = await preprocessEvidenceImage(imagePath);
      } catch {
        prepared = null;
      }
    }
    const fallback: PreprocessVariant = {
      name: 'original',
      path: imagePath,
      width: 0,
      height: 0,
      skewAngle: 0,
      cropped: false,
    };
    const variants = prepared?.variants.length ? prepared.variants : [fallback];

    let best: OcrRecognitionResult | null = null;
    let bestScore = -1;
    let lastError: Error | null = null;
    let passes = 0;

    const tryPass = async (
      variant: PreprocessVariant,
      psm: string,
    ): Promise<{ result: OcrRecognitionResult; score: number } | null> => {
      passes += 1;
      try {
        const result = await this.recognizePass(variant.path, psm, variant.name);
        return { result, score: scoreCandidate(result) };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (message === 'OCR_ENGINE_UNAVAILABLE') throw error;
        lastError = error instanceof Error ? error : new Error(String(error));
        return null;
      }
    };

    try {
      // First pass: the most useful variants (perspective/crop and deskewed)
      // with the two most reliable layouts for SMS blocks.
      for (const variant of variants) {
        for (const psm of PRIMARY_PSMS) {
          const candidate = await tryPass(variant, psm);
          if (candidate) {
            if (candidate.score > bestScore) {
              best = candidate.result;
              bestScore = candidate.score;
            }
            const current: OcrRecognitionResult | null = best;
            if (
              current &&
              current.confidence >= 0.86 &&
              extractionRichness(current.text) >= 4
            ) {
              return {
                ...current,
                ...(prepared ? { preprocessing: prepared.analysis } : {}),
              };
            }
          }
        }
      }

      // Fallback: sparse/column layouts on top variants when the first passes
      // were weak (dark/blurry/far photos).
      const currentBest: OcrRecognitionResult | null = best;
      if (!currentBest || currentBest.confidence < 0.8 || extractionRichness(currentBest.text) < 3) {
        for (const variant of variants.slice(0, 3)) {
          for (const psm of FALLBACK_PSMS) {
            const candidate = await tryPass(variant, psm);
            if (candidate && candidate.score > bestScore) {
              best = candidate.result;
              bestScore = candidate.score;
            }
            if (passes >= 12) break;
          }
          if (passes >= 12) break;
        }
      }

      const finalBest: OcrRecognitionResult | null = best;
      if (finalBest) {
        return {
          ...finalBest,
          ...(prepared ? { preprocessing: prepared.analysis } : {}),
        };
      }
      throw lastError ?? new Error('OCR_EMPTY_TEXT');
    } finally {
      if (prepared) await prepared.cleanup();
    }
  }
}

export const defaultPaymentEvidenceOcr: PaymentEvidenceOcr =
  new TesseractPaymentEvidenceOcr();
