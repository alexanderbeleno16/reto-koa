import { CapturedImageFailure } from '../camera/capture/captured-image-controller';
import { CaptureInitializationTimeoutError } from '../camera/capture/live-capture-session';
import { SelfieGuidance } from './selfie-guidance';

export interface SelfieFeedbackLog {
  readonly level: 'error' | 'warn';
  readonly message: string;
  readonly error: unknown;
}

export interface SelfieFeedback {
  readonly userMessage: string;
  readonly log?: SelfieFeedbackLog;
}

export const SELFIE_CAPTURE_FRAME_NOT_READY_MESSAGE =
  'El cuadro de la cámara aún no está listo. Espera un momento y vuelve a intentarlo.';
export const SELFIE_CAMERA_NOT_READY_MESSAGE =
  'La cámara todavía no está lista. Reinicia la cámara para continuar.';

export function selfieCaptureFailureFeedback(failure: CapturedImageFailure): SelfieFeedback {
  switch (failure.kind) {
    case 'context-unavailable':
      return {
        userMessage: 'El navegador no pudo preparar la selfie. Selecciona «Intentar de nuevo».',
      };
    case 'encoding-timeout':
      return {
        userMessage: 'La selfie agotó el tiempo de preparación. Selecciona «Intentar de nuevo».',
        log: {
          level: 'warn',
          message: 'Selfie capture encoding failed.',
          error: failure.error,
        },
      };
    case 'encoding-failed':
      return {
        userMessage: 'No se pudo preparar la selfie. Selecciona «Intentar de nuevo».',
        log: {
          level: 'warn',
          message: 'Selfie capture encoding failed.',
          error: failure.error,
        },
      };
    case 'empty-blob':
      return {
        userMessage: 'El navegador devolvió una selfie vacía. Selecciona «Intentar de nuevo».',
      };
    case 'preview-failed':
      return {
        userMessage:
          'No se pudo crear la vista previa de la selfie. Selecciona «Intentar de nuevo».',
        log: {
          level: 'warn',
          message: 'Selfie preview creation failed.',
          error: failure.error,
        },
      };
  }
}

export function selfieInitializationFailureFeedback(error: unknown): SelfieFeedback {
  return {
    userMessage:
      error instanceof CaptureInitializationTimeoutError
        ? 'La guía en vivo agotó el tiempo de espera durante la carga. Selecciona «Reintentar guía».'
        : 'No se pudo iniciar la guía en vivo. Selecciona «Reintentar guía» o usa un navegador compatible.',
    log: {
      level: 'error',
      message: 'Selfie face detector initialization failed.',
      error,
    },
  };
}

export function selfieAnalysisFailureFeedback(error: unknown): SelfieFeedback {
  return {
    userMessage: 'La guía en vivo se detuvo inesperadamente. Selecciona «Reintentar guía».',
    log: {
      level: 'error',
      message: 'Selfie frame analysis failed.',
      error,
    },
  };
}

export function selfiePlaybackFailureFeedback(error: unknown): SelfieFeedback {
  return {
    userMessage: 'No se pudo reproducir la cámara en vivo. Reinicia la cámara para continuar.',
    log: {
      level: 'warn',
      message: 'Selfie camera playback failed.',
      error,
    },
  };
}

export function selfieGuidanceAnnouncement(guidance: SelfieGuidance): string {
  const pendingChecks = [
    guidance.lighting.passed ? null : 'iluminación',
    guidance.face.passed ? null : 'posición del rostro',
    guidance.sharpness.passed ? null : 'nitidez',
  ].filter((label): label is string => label !== null);

  return pendingChecks.length === 0
    ? 'Guía en vivo. Iluminación, posición del rostro y nitidez correctas.'
    : `Guía en vivo. Revisa: ${pendingChecks.join(', ')}.`;
}

export function selfieRejectionReasons(guidance: SelfieGuidance): readonly string[] {
  return Object.values(guidance).flatMap((check) =>
    check.passed || check.reason === null ? [] : [check.reason],
  );
}
