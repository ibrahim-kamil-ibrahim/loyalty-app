import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const PAYMENT_EVIDENCE_OCR = Symbol('PAYMENT_EVIDENCE_OCR');

export type OcrRecognitionResult = {
  text: string;
  confidence: number;
};

export interface PaymentEvidenceOcr {
  recognize(imagePath: string): Promise<OcrRecognitionResult>;
}

/**
 * Server-side Tesseract OCR. The production backend image installs the
 * tesseract-ocr and tesseract-ocr-eng packages. Tests inject a fake provider.
 */
export class TesseractPaymentEvidenceOcr implements PaymentEvidenceOcr {
  /**
   * Multi-pass Tesseract layout modes improve OCR for phone-screen photos and
   * wrapped SMS screenshots without extra native image dependencies. The best
   * confidence pass is returned; passes stop early once a strong result is read.
   */
  private async recognizePass(
    imagePath: string,
    psm: '6' | '11' | '3',
  ): Promise<OcrRecognitionResult> {
    let stdout: string;
    try {
      const result = await execFileAsync(
        'tesseract',
        [imagePath, 'stdout', '--psm', psm, '-l', 'eng', 'tsv'],
        {
          timeout: 20_000,
          maxBuffer: 5 * 1024 * 1024,
          windowsHide: true,
          env: { ...process.env, OMP_THREAD_LIMIT: '1' },
        },
      );
      stdout = result.stdout;
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code)
          : '';
      if (code === 'ENOENT') {
        throw new Error('OCR_ENGINE_UNAVAILABLE');
      }
      throw new Error('OCR_ENGINE_FAILED');
    }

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
    if (lineWords.size === 0 || confidenceCount === 0) {
      throw new Error('OCR_EMPTY_TEXT');
    }
    return {
      text: [...lineWords.values()].map((words) => words.join(' ')).join('\n'),
      confidence: Math.max(0, Math.min(1, confidenceTotal / confidenceCount / 100)),
    };
  }

  async recognize(imagePath: string): Promise<OcrRecognitionResult> {
    let best: OcrRecognitionResult | null = null;
    let lastError: Error | null = null;
    for (const psm of ['6', '11', '3'] as const) {
      try {
        const result = await this.recognizePass(imagePath, psm);
        if (!best || result.confidence > best.confidence) best = result;
        if (best.confidence >= 0.85) break;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (message === 'OCR_ENGINE_UNAVAILABLE') throw error;
        lastError = error instanceof Error ? error : new Error(String(error));
      }
    }
    if (best) return best;
    throw lastError ?? new Error('OCR_EMPTY_TEXT');
  }
}

export const defaultPaymentEvidenceOcr: PaymentEvidenceOcr =
  new TesseractPaymentEvidenceOcr();
