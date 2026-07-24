export interface FaceBox {
  readonly originX: number;
  readonly originY: number;
  readonly width: number;
  readonly height: number;
}

export interface GuidanceCheck {
  readonly passed: boolean;
  readonly reason: string | null;
}

export interface FramePixelAnalysis {
  readonly averageLuminance: number;
  readonly sharpnessScore: number;
  readonly lighting: GuidanceCheck;
  readonly sharpness: GuidanceCheck;
}

export interface PixelFrame {
  readonly data: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

export interface ImageGuidanceMessages {
  readonly lowLight: string;
  readonly highLight: string;
  readonly blur: string;
}

export const IMAGE_GUIDANCE_THRESHOLDS = {
  analysisWidth: 160,
  analysisIntervalMilliseconds: 125,
  minimumLuminance: 65,
  maximumLuminance: 220,
  minimumSharpnessScore: 120,
} as const;

export function analyzeFramePixels(
  frame: PixelFrame,
  messages: ImageGuidanceMessages,
): FramePixelAnalysis {
  const luminance = new Float32Array(frame.width * frame.height);
  let luminanceTotal = 0;

  for (let pixelIndex = 0; pixelIndex < luminance.length; pixelIndex += 1) {
    const dataIndex = pixelIndex * 4;
    const value =
      frame.data[dataIndex] * 0.2126 +
      frame.data[dataIndex + 1] * 0.7152 +
      frame.data[dataIndex + 2] * 0.0722;
    luminance[pixelIndex] = value;
    luminanceTotal += value;
  }

  const averageLuminance = luminance.length === 0 ? 0 : luminanceTotal / luminance.length;
  const sharpnessScore = laplacianVariance(luminance, frame.width, frame.height);

  return {
    averageLuminance,
    sharpnessScore,
    ...evaluateImageGuidance(averageLuminance, sharpnessScore, messages),
  };
}

export function evaluateImageGuidance(
  averageLuminance: number,
  sharpnessScore: number,
  messages: ImageGuidanceMessages,
): Pick<FramePixelAnalysis, 'lighting' | 'sharpness'> {
  return {
    lighting:
      averageLuminance < IMAGE_GUIDANCE_THRESHOLDS.minimumLuminance
        ? failed(messages.lowLight)
        : averageLuminance > IMAGE_GUIDANCE_THRESHOLDS.maximumLuminance
          ? failed(messages.highLight)
          : passed(),
    sharpness:
      sharpnessScore < IMAGE_GUIDANCE_THRESHOLDS.minimumSharpnessScore
        ? failed(messages.blur)
        : passed(),
  };
}

function laplacianVariance(luminance: Float32Array, width: number, height: number): number {
  if (width < 3 || height < 3) {
    return 0;
  }

  let total = 0;
  let squaredTotal = 0;
  let count = 0;

  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const index = y * width + x;
      const laplacian =
        luminance[index] * 4 -
        luminance[index - 1] -
        luminance[index + 1] -
        luminance[index - width] -
        luminance[index + width];
      total += laplacian;
      squaredTotal += laplacian * laplacian;
      count += 1;
    }
  }

  if (count === 0) {
    return 0;
  }

  const mean = total / count;
  return squaredTotal / count - mean * mean;
}

function passed(): GuidanceCheck {
  return { passed: true, reason: null };
}

function failed(reason: string): GuidanceCheck {
  return { passed: false, reason };
}
