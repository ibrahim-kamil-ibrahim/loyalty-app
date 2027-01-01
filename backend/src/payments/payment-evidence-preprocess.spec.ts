import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import {
  preprocessEvidenceImage,
  type PreprocessResult,
} from './payment-evidence-preprocess.js';
import { TesseractPaymentEvidenceOcr, type TesseractRunner } from './payment-evidence-ocr.js';
import { redactSensitivePaymentText } from './payment-evidence-matcher.js';

const tempDirs: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'wafa-ocr-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
});

function screenSvg(options: {
  angle?: number;
  dark?: boolean;
  text?: string[];
  screenColor?: string;
  textColor?: string;
}): string {
  const angle = options.angle ?? 0;
  const dark = options.dark ?? false;
  const screenColor = options.screenColor ?? (dark ? '#202b3a' : '#f7f7f2');
  const textColor = options.textColor ?? (dark ? '#f5f5f5' : '#111111');
  const lines = options.text ?? [
    'EBIRR-KAAFI-> Id: 803064047508',
    'ETB100 Received from Firomsa Abdi Kasim',
    '(903213990), Date: 01/01/27 10:43:48',
    'https://receipt.ebirr.com/kaafimf/abc123',
  ];
  const text = lines
    .map(
      (line, index) =>
        `<text x="90" y="${170 + index * 78}" font-family="Arial" font-size="34" fill="${textColor}">${line}</text>`,
    )
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1500">
    <rect width="1000" height="1500" fill="#171717"/>
    <g transform="rotate(${angle} 500 750)">
      <rect x="170" y="230" width="660" height="1030" rx="44" fill="${screenColor}" stroke="#444" stroke-width="10"/>
      <rect x="220" y="320" width="560" height="760" rx="12" fill="${screenColor}"/>
      ${text}
    </g>
  </svg>`;
}

async function makePhoto(
  dir: string,
  name: string,
  options: Parameters<typeof screenSvg>[0] & { blur?: number; brightness?: number },
): Promise<string> {
  let image = sharp(Buffer.from(screenSvg(options)));
  if (options.blur) image = image.blur(options.blur);
  if (options.brightness != null) image = image.linear(options.brightness, 0);
  const path = join(dir, name);
  await image.png().toFile(path);
  return path;
}

describe('camera-photo evidence preprocessing', () => {
  it('builds clear, tilted and dark variants and cleans temporary files', async () => {
    const dir = await tempDir();
    const clearPath = await makePhoto(dir, 'clear.png', {});
    let clear: PreprocessResult | null = null;
    try {
      clear = await preprocessEvidenceImage(clearPath);
      expect(clear.variants.length).toBeGreaterThanOrEqual(1);
      expect(clear.variants.some((variant) => variant.name === 'full')).toBe(true);
      for (const variant of clear.variants) {
        const info = await stat(variant.path);
        expect(info.size).toBeGreaterThan(100);
        const meta = await sharp(variant.path).metadata();
        expect(meta.width).toBeGreaterThanOrEqual(32);
        expect(meta.height).toBeGreaterThanOrEqual(32);
      }
      const tempFiles = clear.variants.map((variant) => variant.path);
      await clear.cleanup();
      for (const path of tempFiles) {
        await expect(stat(path)).rejects.toThrow();
      }
      clear = null;
    } finally {
      if (clear) await clear.cleanup();
    }

    const tiltedPath = await makePhoto(dir, 'tilted.png', { angle: 8 });
    const tilted = await preprocessEvidenceImage(tiltedPath);
    try {
      expect(Math.abs(tilted.analysis.skewAngle)).toBeGreaterThanOrEqual(2);
      expect(tilted.variants.some((v) => v.name === 'deskewed')).toBe(true);
      expect(tilted.variants.some((v) => v.name === 'perspective' || v.name === 'deskewed')).toBe(
        true,
      );
    } finally {
      await tilted.cleanup();
    }

    const darkPath = await makePhoto(dir, 'dark.png', { dark: true, brightness: 0.45 });
    const dark = await preprocessEvidenceImage(darkPath);
    try {
      expect(dark.analysis.darkImage).toBe(true);
      expect(dark.variants.some((v) => v.name === 'dark-boost')).toBe(true);
    } finally {
      await dark.cleanup();
    }

    const blurryPath = await makePhoto(dir, 'blurry.png', {
      angle: -6,
      dark: true,
      brightness: 0.4,
      blur: 1.4,
    });
    const blurry = await preprocessEvidenceImage(blurryPath);
    try {
      expect(blurry.variants.length).toBeGreaterThanOrEqual(2);
      expect(blurry.analysis.width).toBe(1000);
      expect(blurry.analysis.height).toBe(1500);
    } finally {
      await blurry.cleanup();
    }
  }, 30_000);

  it('redacts OTP, PIN and password values from stored OCR text', () => {
    const redacted = redactSensitivePaymentText(
      'Your OTP is 123456. PIN: 4321. Password=Secret99. Ref: ABC12345',
    );
    expect(redacted).not.toContain('123456');
    expect(redacted).not.toContain('4321');
    expect(redacted).not.toContain('Secret99');
    expect(redacted).toContain('Ref: ABC12345');
    expect(redacted).toContain('[REDACTED]');
  });

  it('returns UNKNOWN for unreadable OCR rather than classifying it as outgoing', async () => {
    const runner: TesseractRunner = async () => 'level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n';
    const ocr = new TesseractPaymentEvidenceOcr({ run: runner, preprocess: false });
    await expect(ocr.recognize('unused.png')).rejects.toThrow('OCR_EMPTY_TEXT');
  });

  it('selects a payment-rich outgoing pass even when another pass has garbage text', async () => {
    const dir = await tempDir();
    const path = await makePhoto(dir, 'outgoing.png', { angle: 5, dark: true, brightness: 0.5 });
    const tsvFor = (lines: string[], conf = 80): string => {
      const header =
        'level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext';
      const rows = lines.map(
        (line, index) =>
          `5\t1\t1\t1\t${index + 1}\t1\t0\t0\t100\t20\t${conf}\t${line}`,
      );
      return `${header}\n${rows.join('\n')}\n`;
    };
    const outgoingText = [
      'EBIRR-KAAFI-> Id: 803064047508, You sent ETB100, Charges:ETB1 with VAT:ETB0.20',
      'to adam omar yusuf(928078282) at 01/01/27 10:43:48, Your Balance is ETB8,370.24.',
    ];
    const runner: TesseractRunner = async (args) => {
      const file = (args[0] ?? '').toLowerCase();
      const psm = args[args.indexOf('--psm') + 1];
      const corrected = file.includes('perspective') || file.includes('deskewed');
      if (corrected && psm === '6') return tsvFor(outgoingText, 55);
      return tsvFor(['X#@ QQQ'], 82);
    };
    const ocr = new TesseractPaymentEvidenceOcr({ run: runner, preprocess: true });
    try {
      const result = await ocr.recognize(path);
      expect(result.text).toContain('You sent ETB100');
      expect(['perspective', 'deskewed']).toContain(result.variant);
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }, 30_000);
});
