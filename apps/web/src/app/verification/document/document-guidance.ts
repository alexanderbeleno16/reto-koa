import {
  analyzeFramePixels,
  FaceBox,
  GuidanceCheck,
  PixelFrame,
} from '../camera/capture/capture-guidance';

export interface DocumentGuidance {
  readonly lighting: GuidanceCheck;
  readonly face: GuidanceCheck;
  readonly sharpness: GuidanceCheck;
}

export interface NormalizedFaceBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export const EMPTY_DOCUMENT_GUIDANCE: DocumentGuidance = {
  lighting: { passed: false, reason: 'Esperando el análisis de iluminación.' },
  face: { passed: false, reason: 'Esperando la detección del rostro del documento.' },
  sharpness: { passed: false, reason: 'Esperando el análisis de nitidez.' },
};

export function evaluateDocumentGuidance(
  faces: readonly FaceBox[],
  frame: PixelFrame,
): DocumentGuidance {
  const pixels = analyzeFramePixels(frame, {
    lowLight: 'Busca un lugar con más iluminación.',
    highLight: 'Reduce la luz intensa sobre el documento.',
    blur: 'Mantén el documento quieto y limpia el lente de la cámara.',
  });

  return {
    lighting: pixels.lighting,
    face:
      faces.length > 0
        ? { passed: true, reason: null }
        : { passed: false, reason: 'No se detecta un rostro en el documento.' },
    sharpness: pixels.sharpness,
  };
}

export function allDocumentGuidancePassed(guidance: DocumentGuidance): boolean {
  return guidance.lighting.passed && guidance.face.passed && guidance.sharpness.passed;
}

interface FaceBoxNormalization {
  readonly faces: readonly FaceBox[];
  readonly frame: { readonly width: number; readonly height: number };
  readonly display?: { readonly width: number; readonly height: number };
}

export function normalizeFaceBoxes({
  faces,
  frame,
  display = frame,
}: FaceBoxNormalization): readonly NormalizedFaceBox[] {
  const frameWidth = frame.width;
  const frameHeight = frame.height;
  const displayWidth = display.width;
  const displayHeight = display.height;
  if (frameWidth <= 0 || frameHeight <= 0 || displayWidth <= 0 || displayHeight <= 0) {
    return [];
  }

  const scale = Math.max(displayWidth / frameWidth, displayHeight / frameHeight);
  const horizontalOffset = (displayWidth - frameWidth * scale) / 2;
  const verticalOffset = (displayHeight - frameHeight * scale) / 2;

  return faces.flatMap((face) => {
    const left = clamp(face.originX * scale + horizontalOffset, 0, displayWidth);
    const top = clamp(face.originY * scale + verticalOffset, 0, displayHeight);
    const right = clamp((face.originX + face.width) * scale + horizontalOffset, 0, displayWidth);
    const bottom = clamp((face.originY + face.height) * scale + verticalOffset, 0, displayHeight);
    if (right <= left || bottom <= top) {
      return [];
    }

    return [
      {
        left: (left / displayWidth) * 100,
        top: (top / displayHeight) * 100,
        width: ((right - left) / displayWidth) * 100,
        height: ((bottom - top) / displayHeight) * 100,
      },
    ];
  });
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum);
}
