import {
  analyzeFramePixels as analyzeGenericFramePixels,
  FaceBox,
  FramePixelAnalysis,
  GuidanceCheck,
  IMAGE_GUIDANCE_THRESHOLDS,
  PixelFrame,
} from '../camera/capture/capture-guidance';

export type {
  FaceBox,
  FramePixelAnalysis,
  GuidanceCheck,
} from '../camera/capture/capture-guidance';

export interface SelfieGuidance {
  readonly lighting: GuidanceCheck;
  readonly face: GuidanceCheck;
  readonly sharpness: GuidanceCheck;
}

/**
 * These deliberately conservative values provide immediate browser guidance only.
 * Definitive identity and image-quality acceptance remains a server responsibility.
 */
export const SELFIE_GUIDANCE_THRESHOLDS = {
  ...IMAGE_GUIDANCE_THRESHOLDS,
  minimumFaceWidthRatio: 0.2,
  maximumFaceWidthRatio: 0.72,
  minimumFaceHeightRatio: 0.28,
  maximumFaceHeightRatio: 0.88,
  maximumHorizontalCenterOffsetRatio: 0.14,
  maximumVerticalCenterOffsetRatio: 0.16,
} as const;

export const EMPTY_SELFIE_GUIDANCE: SelfieGuidance = {
  lighting: { passed: false, reason: 'Esperando el análisis de iluminación.' },
  face: { passed: false, reason: 'Esperando la detección del rostro.' },
  sharpness: { passed: false, reason: 'Esperando el análisis de nitidez.' },
};

export function evaluateFaceGuidance(
  faces: readonly FaceBox[],
  frameWidth: number,
  frameHeight: number,
): GuidanceCheck {
  if (faces.length === 0) {
    return failed('No se detecta ningún rostro. Mira directamente a la cámara.');
  }

  if (faces.length !== 1) {
    return failed('Asegúrate de que solo haya una persona visible.');
  }

  if (frameWidth <= 0 || frameHeight <= 0) {
    return failed('Las dimensiones de la cámara aún no están listas.');
  }

  const face = faces[0];
  const widthRatio = face.width / frameWidth;
  const heightRatio = face.height / frameHeight;

  if (
    widthRatio < SELFIE_GUIDANCE_THRESHOLDS.minimumFaceWidthRatio ||
    heightRatio < SELFIE_GUIDANCE_THRESHOLDS.minimumFaceHeightRatio
  ) {
    return failed('Acércate a la cámara.');
  }

  if (
    widthRatio > SELFIE_GUIDANCE_THRESHOLDS.maximumFaceWidthRatio ||
    heightRatio > SELFIE_GUIDANCE_THRESHOLDS.maximumFaceHeightRatio
  ) {
    return failed('Aléjate de la cámara.');
  }

  const horizontalCenterOffset =
    Math.abs(face.originX + face.width / 2 - frameWidth / 2) / frameWidth;
  const verticalCenterOffset =
    Math.abs(face.originY + face.height / 2 - frameHeight / 2) / frameHeight;

  if (
    horizontalCenterOffset > SELFIE_GUIDANCE_THRESHOLDS.maximumHorizontalCenterOffsetRatio ||
    verticalCenterOffset > SELFIE_GUIDANCE_THRESHOLDS.maximumVerticalCenterOffsetRatio
  ) {
    return failed('Centra tu rostro dentro del óvalo.');
  }

  return passed();
}

export function analyzeFramePixels(frame: PixelFrame): FramePixelAnalysis {
  return analyzeGenericFramePixels(frame, {
    lowLight: 'Busca un lugar con más iluminación.',
    highLight: 'Reduce la luz intensa sobre tu rostro.',
    blur: 'Mantente quieto y limpia el lente de la cámara.',
  });
}

export function allGuidancePassed(guidance: SelfieGuidance): boolean {
  return guidance.lighting.passed && guidance.face.passed && guidance.sharpness.passed;
}

function passed(): GuidanceCheck {
  return { passed: true, reason: null };
}

function failed(reason: string): GuidanceCheck {
  return { passed: false, reason };
}
