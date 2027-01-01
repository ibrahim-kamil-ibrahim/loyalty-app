import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';

/**
 * Camera-photo preprocessing for payment SMS/receipt OCR.
 *
 * Phone-screen photos are often tilted, dark, low-contrast and surrounded by
 * the photograph background. This pipeline derives a small set of image
 * variants (perspective/crop corrected, deskewed, contrast enhanced and
 * dark-boosted) so Tesseract can be tried with several layout modes. The
 * original evidence file is never modified.
 */
export type PreprocessVariant = {
  name: string;
  path: string;
  width: number;
  height: number;
  skewAngle: number;
  cropped: boolean;
};

export type PreprocessAnalysis = {
  width: number;
  height: number;
  meanLuma: number;
  skewAngle: number;
  cropApplied: boolean;
  darkImage: boolean;
};

export type PreprocessResult = {
  variants: PreprocessVariant[];
  analysis: PreprocessAnalysis;
  cleanup: () => Promise<void>;
};

type Point = { x: number; y: number };
type Quad = { tl: Point; tr: Point; br: Point; bl: Point };

type GrayImage = { data: Uint8Array; width: number; height: number };

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function otsuThreshold(histogram: Uint32Array, total: number): number {
  let sum = 0;
  for (let i = 0; i < 256; i += 1) sum += i * histogram[i];
  let sumB = 0;
  let weightB = 0;
  let bestVariance = -1;
  let threshold = 128;
  for (let i = 0; i < 256; i += 1) {
    weightB += histogram[i];
    if (weightB === 0) continue;
    const weightF = total - weightB;
    if (weightF === 0) break;
    sumB += i * histogram[i];
    const meanB = sumB / weightB;
    const meanF = (sum - sumB) / weightF;
    const variance = weightB * weightF * (meanB - meanF) * (meanB - meanF);
    if (variance > bestVariance) {
      bestVariance = variance;
      threshold = i;
    }
  }
  return threshold;
}

function rowProjectionVariance(gray: GrayImage): number {
  const sums = new Float64Array(gray.height);
  const width = gray.width;
  const height = gray.height;
  const data = gray.data;
  for (let y = 0; y < height; y += 1) {
    let row = 0;
    const offset = y * width;
    for (let x = 0; x < width; x += 1) row += data[offset + x];
    sums[y] = row;
  }
  let mean = 0;
  for (let y = 0; y < height; y += 1) mean += sums[y];
  mean /= Math.max(1, height);
  let variance = 0;
  for (let y = 0; y < height; y += 1) {
    const diff = sums[y] - mean;
    variance += diff * diff;
  }
  return variance / Math.max(1, height);
}

/**
 * Estimate the clockwise skew of text rows using horizontal projection
 * profile variance over candidate angles. Returns degrees to rotate clockwise
 * (Sharp convention is verified by the caller by scoring both signs).
 */
export function estimateSkewAngle(gray: GrayImage): number {
  const { width, height, data } = gray;
  if (width < 40 || height < 40) return 0;

  const points: Point[] = [];
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 12000)));
  for (let y = 1; y < height - 1; y += step) {
    for (let x = 1; x < width - 1; x += step) {
      const left = data[y * width + x - 1];
      const right = data[y * width + x + 1];
      const up = data[(y - 1) * width + x];
      const down = data[(y + 1) * width + x];
      const grad = Math.abs(right - left) + Math.abs(down - up);
      if (grad > 45) points.push({ x, y });
    }
  }
  if (points.length < 30) return 0;

  let bestAngle = 0;
  let bestVariance = -1;
  const score = (angleDeg: number): number => {
    const radians = (angleDeg * Math.PI) / 180;
    const sin = Math.sin(radians);
    const cos = Math.cos(radians);
    const bins = new Float64Array(height);
    for (const point of points) {
      const projected = Math.round(-point.x * sin + point.y * cos + height);
      if (projected >= 0 && projected < height * 2) bins[projected] += 1;
    }
    let mean = 0;
    const len = bins.length;
    for (let i = 0; i < len; i += 1) mean += bins[i];
    mean /= len;
    let variance = 0;
    for (let i = 0; i < len; i += 1) {
      const diff = bins[i] - mean;
      variance += diff * diff;
    }
    return variance;
  };

  for (let angle = -12; angle <= 12; angle += 2) {
    const variance = score(angle);
    if (variance > bestVariance) {
      bestVariance = variance;
      bestAngle = angle;
    }
  }
  for (let angle = bestAngle - 2; angle <= bestAngle + 2; angle += 0.5) {
    if (angle < -12 || angle > 12) continue;
    const variance = score(angle);
    if (variance > bestVariance) {
      bestVariance = variance;
      bestAngle = angle;
    }
  }
  return Math.round(bestAngle * 2) / 2;
}

function maskQuad(
  mask: Uint8Array,
  width: number,
  height: number,
): { quad: Quad; coverage: number; centerDistance: number } | null {
  let minX = width;
  let maxX = -1;
  let minY = height;
  let maxY = -1;
  let count = 0;
  let borderCount = 0;
  const border = Math.max(1, Math.round(Math.min(width, height) * 0.02));

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!mask[y * width + x]) continue;
      count += 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (x < border || y < border || x >= width - border || y >= height - border) {
        borderCount += 1;
      }
    }
  }
  const total = width * height;
  const coverage = count / total;
  if (count < 80 || maxX <= minX || maxY <= minY) return null;
  // A region touching almost the entire border is likely background, not a
  // phone screen/document inside the photo.
  if (borderCount / Math.max(1, count) > 0.35) return null;
  const boxWidth = maxX - minX + 1;
  const boxHeight = maxY - minY + 1;
  if (boxWidth < width * 0.25 || boxHeight < height * 0.2) return null;
  if (coverage < 0.08 || coverage > 0.94) return null;

  const band = Math.max(2, Math.round(boxHeight * 0.08));
  let tl: Point | null = null;
  let tr: Point | null = null;
  let bl: Point | null = null;
  let br: Point | null = null;
  for (let y = minY; y <= Math.min(maxY, minY + band); y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      if (!mask[y * width + x]) continue;
      if (!tl || x + y < tl.x + tl.y) tl = { x, y };
      if (!tr || x - y > tr.x - tr.y) tr = { x, y };
    }
  }
  for (let y = Math.max(minY, maxY - band); y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      if (!mask[y * width + x]) continue;
      if (!bl || x - y < bl.x - bl.y) bl = { x, y };
      if (!br || x + y > br.x + br.y) br = { x, y };
    }
  }
  if (!tl || !tr || !bl || !br) return null;
  const quad: Quad = { tl, tr, br, bl };
  const polygon =
    0.5 *
    Math.abs(
      tl.x * tr.y -
        tr.x * tl.y +
        tr.x * br.y -
        br.x * tr.y +
        br.x * bl.y -
        bl.x * br.y +
        bl.x * tl.y -
        tl.x * bl.y,
    );
  const areaRatio = polygon / total;
  if (areaRatio < 0.08 || areaRatio > 0.92) return null;
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  const centerDistance = Math.hypot(
    (centerX - width / 2) / width,
    (centerY - height / 2) / height,
  );
  return { quad, coverage, centerDistance };
}

function detectDocumentQuad(gray: GrayImage): Quad | null {
  const { data, width, height } = gray;
  const histogram = new Uint32Array(256);
  let lumaSum = 0;
  for (let i = 0; i < data.length; i += 1) {
    histogram[data[i]] += 1;
    lumaSum += data[i];
  }
  const threshold = otsuThreshold(histogram, data.length);
  const meanLuma = lumaSum / Math.max(1, data.length);
  if (meanLuma < 4 && threshold < 4) return null;

  const bright = new Uint8Array(data.length);
  const dark = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i += 1) {
    bright[i] = data[i] > threshold ? 1 : 0;
    dark[i] = data[i] <= threshold ? 1 : 0;
  }
  const candidates = [maskQuad(bright, width, height), maskQuad(dark, width, height)]
    .filter((candidate): candidate is NonNullable<typeof candidate> => candidate != null)
    .sort((a, b) => a.centerDistance - b.centerDistance || b.coverage - a.coverage);
  return candidates[0]?.quad ?? null;
}

function solveLinearSystem(matrix: number[][], vector: number[]): number[] | null {
  const n = vector.length;
  for (let i = 0; i < n; i += 1) {
    let pivot = i;
    for (let r = i + 1; r < n; r += 1) {
      if (Math.abs(matrix[r][i]) > Math.abs(matrix[pivot][i])) pivot = r;
    }
    if (Math.abs(matrix[pivot][i]) < 1e-10) return null;
    [matrix[i], matrix[pivot]] = [matrix[pivot], matrix[i]];
    [vector[i], vector[pivot]] = [vector[pivot], vector[i]];
    const divisor = matrix[i][i];
    for (let c = i; c < n; c += 1) matrix[i][c] /= divisor;
    vector[i] /= divisor;
    for (let r = 0; r < n; r += 1) {
      if (r === i) continue;
      const factor = matrix[r][i];
      if (factor === 0) continue;
      for (let c = i; c < n; c += 1) matrix[r][c] -= factor * matrix[i][c];
      vector[r] -= factor * vector[i];
    }
  }
  return vector;
}

function perspectiveCoefficients(dest: Point[], source: Point[]): number[] | null {
  const matrix: number[][] = [];
  const vector: number[] = [];
  for (let i = 0; i < 4; i += 1) {
    const { x: u, y: v } = dest[i];
    const { x, y } = source[i];
    matrix.push([u, v, 1, 0, 0, 0, -x * u, -x * v]);
    vector.push(x);
    matrix.push([0, 0, 0, u, v, 1, -y * u, -y * v]);
    vector.push(y);
  }
  return solveLinearSystem(matrix, vector);
}

function warpPerspectiveRgb(
  rgb: Buffer,
  width: number,
  height: number,
  channels: number,
  quad: Quad,
  outWidth: number,
  outHeight: number,
): Buffer {
  const out = Buffer.alloc(outWidth * outHeight * 3, 24);
  const coeffs = perspectiveCoefficients(
    [
      { x: 0, y: 0 },
      { x: outWidth, y: 0 },
      { x: outWidth, y: outHeight },
      { x: 0, y: outHeight },
    ],
    [quad.tl, quad.tr, quad.br, quad.bl],
  );
  if (!coeffs) return out;
  const [a, b, c, d, e, f, g, h] = coeffs;
  for (let y = 0; y < outHeight; y += 1) {
    for (let x = 0; x < outWidth; x += 1) {
      const denom = g * x + h * y + 1;
      const sx = (a * x + b * y + c) / denom;
      const sy = (d * x + e * y + f) / denom;
      const outOffset = (y * outWidth + x) * 3;
      if (sx < 0 || sy < 0 || sx >= width - 1 || sy >= height - 1) continue;
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const fx = sx - x0;
      const fy = sy - y0;
      for (let channel = 0; channel < 3; channel += 1) {
        const p00 = rgb[(y0 * width + x0) * channels + channel];
        const p10 = rgb[(y0 * width + x0 + 1) * channels + channel];
        const p01 = rgb[((y0 + 1) * width + x0) * channels + channel];
        const p11 = rgb[((y0 + 1) * width + x0 + 1) * channels + channel];
        out[outOffset + channel] = Math.round(
          p00 * (1 - fx) * (1 - fy) +
            p10 * fx * (1 - fy) +
            p01 * (1 - fx) * fy +
            p11 * fx * fy,
        );
      }
    }
  }
  return out;
}

async function enhancedPng(
  input: Buffer | string,
  outputPath: string,
  options: {
    gamma?: number;
    maxDimension?: number;
    raw?: { width: number; height: number; channels: 3 };
  } = {},
): Promise<{ width: number; height: number }> {
  let pipeline = options.raw
    ? sharp(input as Buffer, { raw: options.raw })
    : sharp(input).rotate();
  if (options.gamma) pipeline = pipeline.gamma(options.gamma);
  const metadata = await pipeline.metadata();
  const width = metadata.width ?? 0;
  const height = metadata.height ?? 0;
  const maxDimension = options.maxDimension ?? 2400;
  const largest = Math.max(width, height);
  if (largest > maxDimension) {
    pipeline = pipeline.resize({
      width: width >= height ? maxDimension : undefined,
      height: height > width ? maxDimension : undefined,
      fit: 'inside',
      withoutEnlargement: true,
    });
  } else if (largest > 0 && largest < 900) {
    const scale = Math.min(3, 1400 / largest);
    pipeline = pipeline.resize({
      width: Math.round(width * scale),
      height: Math.round(height * scale),
      fit: 'fill',
      withoutEnlargement: false,
    });
  }
  const info = await pipeline
    .grayscale()
    .normalise({ lower: 1, upper: 99 })
    .sharpen({ sigma: 1.1, m1: 0.8, m2: 1.4 })
    .png({ compressionLevel: 6 })
    .toFile(outputPath);
  return { width: info.width, height: info.height };
}

export async function preprocessEvidenceImage(imagePath: string): Promise<PreprocessResult> {
  const tempDir = await mkdtemp(join(tmpdir(), 'wafa-ocr-'));
  const cleanup = async () => {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  };

  try {
    // Base: EXIF-correct orientation and cap size before analysis/warping.
    const base = await sharp(imagePath)
      .rotate()
      .resize({ width: 2600, height: 2600, fit: 'inside', withoutEnlargement: true })
      .png()
      .toBuffer({ resolveWithObject: true });
    const baseWidth = base.info.width;
    const baseHeight = base.info.height;

    const analysisWidth = Math.min(360, baseWidth);
    const analysisHeight = Math.max(1, Math.round((baseHeight / baseWidth) * analysisWidth));
    const analysis = await sharp(base.data)
      .resize({ width: analysisWidth, height: analysisHeight, fit: 'fill' })
      .grayscale()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const gray: GrayImage = {
      data: new Uint8Array(analysis.data),
      width: analysis.info.width,
      height: analysis.info.height,
    };
    let meanLuma = 0;
    for (const value of gray.data) meanLuma += value;
    meanLuma /= Math.max(1, gray.data.length);

    let skewAngle = estimateSkewAngle(gray);
    if (Math.abs(skewAngle) < 1) skewAngle = 0;

    // Verify the rotation sign by scoring horizontal projection variance on
    // both candidate signs using the analysis-size image.
    let deskewRotateAngle = skewAngle;
    if (skewAngle !== 0) {
      const varianceFor = async (angle: number): Promise<number> => {
        const rotated = await sharp(base.data)
          .resize({ width: analysisWidth, height: analysisHeight, fit: 'fill' })
          .rotate(angle, { background: '#808080' })
          .grayscale()
          .raw()
          .toBuffer({ resolveWithObject: true });
        return rowProjectionVariance({
          data: new Uint8Array(rotated.data),
          width: rotated.info.width,
          height: rotated.info.height,
        });
      };
      const positive = await varianceFor(skewAngle);
      const negative = await varianceFor(-skewAngle);
      deskewRotateAngle = positive >= negative ? skewAngle : -skewAngle;
    }

    const quadSmall = detectDocumentQuad(gray);
    const scaleX = baseWidth / gray.width;
    const scaleY = baseHeight / gray.height;
    let quadBase: Quad | null = null;
    if (quadSmall) {
      quadBase = {
        tl: { x: quadSmall.tl.x * scaleX, y: quadSmall.tl.y * scaleY },
        tr: { x: quadSmall.tr.x * scaleX, y: quadSmall.tr.y * scaleY },
        br: { x: quadSmall.br.x * scaleX, y: quadSmall.br.y * scaleY },
        bl: { x: quadSmall.bl.x * scaleX, y: quadSmall.bl.y * scaleY },
      };
    }

    const variants: PreprocessVariant[] = [];
    let cropApplied = false;

    if (quadBase) {
      const topWidth = Math.hypot(quadBase.tr.x - quadBase.tl.x, quadBase.tr.y - quadBase.tl.y);
      const bottomWidth = Math.hypot(
        quadBase.br.x - quadBase.bl.x,
        quadBase.br.y - quadBase.bl.y,
      );
      const leftHeight = Math.hypot(quadBase.bl.x - quadBase.tl.x, quadBase.bl.y - quadBase.tl.y);
      const rightHeight = Math.hypot(
        quadBase.br.x - quadBase.tr.x,
        quadBase.br.y - quadBase.tr.y,
      );
      const outWidth = clamp(Math.round((topWidth + bottomWidth) / 2), 160, 2200);
      const outHeight = clamp(Math.round((leftHeight + rightHeight) / 2), 160, 2200);
      try {
        const raw = await sharp(base.data).removeAlpha().raw().toBuffer({ resolveWithObject: true });
        const warped = warpPerspectiveRgb(
          raw.data,
          raw.info.width,
          raw.info.height,
          raw.info.channels,
          quadBase,
          outWidth,
          outHeight,
        );
        const path = join(tempDir, 'perspective.png');
        const info = await enhancedPng(warped, path, {
          gamma: meanLuma < 110 ? 1.45 : undefined,
          maxDimension: 2400,
          raw: { width: outWidth, height: outHeight, channels: 3 },
        });
        // Recreate because sharp needs width/height metadata; enhancedPng
        // returns the actual written dimensions.
        variants.push({
          name: 'perspective',
          path,
          width: info.width,
          height: info.height,
          skewAngle,
          cropped: true,
        });
        cropApplied = true;
      } catch {
        // Fall through to uncropped variants.
      }
    }

    if (deskewRotateAngle !== 0) {
      const rotatedBuffer = await sharp(base.data)
        .rotate(deskewRotateAngle, { background: '#808080' })
        .png()
        .toBuffer();
      const path = join(tempDir, 'deskewed.png');
      const info = await enhancedPng(rotatedBuffer, path, {
        gamma: meanLuma < 110 ? 1.35 : undefined,
        maxDimension: 2400,
      });
      variants.push({
        name: 'deskewed',
        path,
        width: info.width,
        height: info.height,
        skewAngle: deskewRotateAngle,
        cropped: false,
      });
    }

    const fullPath = join(tempDir, 'full.png');
    const fullInfo = await enhancedPng(base.data, fullPath, {
      gamma: meanLuma < 110 ? 1.25 : undefined,
      maxDimension: 2400,
    });
    variants.push({
      name: 'full',
      path: fullPath,
      width: fullInfo.width,
      height: fullInfo.height,
      skewAngle,
      cropped: false,
    });

    if (meanLuma < 115) {
      const darkPath = join(tempDir, 'dark-boost.png');
      const darkInfo = await enhancedPng(base.data, darkPath, {
        gamma: 1.8,
        maxDimension: 2400,
      });
      variants.push({
        name: 'dark-boost',
        path: darkPath,
        width: darkInfo.width,
        height: darkInfo.height,
        skewAngle,
        cropped: false,
      });
    }

    return {
      variants,
      analysis: {
        width: baseWidth,
        height: baseHeight,
        meanLuma: Math.round(meanLuma),
        skewAngle,
        cropApplied,
        darkImage: meanLuma < 115,
      },
      cleanup,
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
