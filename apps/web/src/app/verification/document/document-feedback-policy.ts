import { CapturedImageFailure } from '../camera/capture/captured-image-controller';
import { CaptureInitializationTimeoutError } from '../camera/capture/live-capture-session';
import { DocumentGuidance } from './document-guidance';

export interface DocumentFeedbackLog {
  readonly level: 'error' | 'warn';
  readonly message: string;
  readonly error: unknown;
}

export interface DocumentFeedback {
  readonly userMessage: string;
  readonly log?: DocumentFeedbackLog;
}

export const DOCUMENT_CAPTURE_FRAME_NOT_READY_MESSAGE =
  'El cuadro de la cámara aún no está listo. Espera un momento y vuelve a intentarlo.';
export const DOCUMENT_CAMERA_NOT_READY_MESSAGE =
  'La cámara todavía no está lista. Reinicia la cámara para continuar.';

export function documentCaptureFailureFeedback(failure: CapturedImageFailure): DocumentFeedback {
  switch (failure.kind) {
    case 'context-unavailable':
      return {
        userMessage:
          'El navegador no pudo preparar la foto del documento. Selecciona «Intentar de nuevo».',
      };
    case 'encoding-timeout':
      return {
        userMessage:
          'La foto del documento agotó el tiempo de preparación. Selecciona «Intentar de nuevo».',
        log: {
          level: 'warn',
          message: 'Document capture encoding failed.',
          error: failure.error,
        },
      };
    case 'encoding-failed':
      return {
        userMessage: 'No se pudo preparar la foto del documento. Selecciona «Intentar de nuevo».',
        log: {
          level: 'warn',
          message: 'Document capture encoding failed.',
          error: failure.error,
        },
      };
    case 'empty-blob':
      return {
        userMessage: 'El navegador devolvió una foto vacía. Selecciona «Intentar de nuevo».',
      };
    case 'preview-failed':
      return {
        userMessage:
          'No se pudo crear la vista previa del documento. Selecciona «Intentar de nuevo».',
        log: {
          level: 'warn',
          message: 'Document preview creation failed.',
          error: failure.error,
        },
      };
  }
}

export function documentInitializationFailureFeedback(error: unknown): DocumentFeedback {
  return {
    userMessage:
      error instanceof CaptureInitializationTimeoutError
        ? 'La guía en vivo agotó el tiempo de espera durante la carga. Selecciona «Reintentar guía».'
        : 'No se pudo iniciar la guía en vivo. Selecciona «Reintentar guía» o usa un navegador compatible.',
    log: {
      level: 'error',
      message: 'Document face detector initialization failed.',
      error,
    },
  };
}

export function documentAnalysisFailureFeedback(error: unknown): DocumentFeedback {
  return {
    userMessage: 'La guía en vivo se detuvo inesperadamente. Selecciona «Reintentar guía».',
    log: {
      level: 'error',
      message: 'Document frame analysis failed.',
      error,
    },
  };
}

export function documentPlaybackFailureFeedback(error: unknown): DocumentFeedback {
  return {
    userMessage: 'No se pudo reproducir la cámara en vivo. Reinicia la cámara para continuar.',
    log: {
      level: 'warn',
      message: 'Document camera playback failed.',
      error,
    },
  };
}

export function documentGuidanceAnnouncement(guidance: DocumentGuidance): string {
  const pendingChecks = [
    guidance.lighting.passed ? null : 'iluminación',
    guidance.face.passed ? null : 'rostro',
    guidance.sharpness.passed ? null : 'nitidez',
  ].filter((label): label is string => label !== null);

  return pendingChecks.length === 0
    ? 'Guía en vivo. Iluminación, rostro y nitidez correctos.'
    : `Guía en vivo. Revisa: ${pendingChecks.join(', ')}.`;
}

export function documentRejectionReasons(guidance: DocumentGuidance): readonly string[] {
  return Object.values(guidance).flatMap((check) =>
    check.passed || check.reason === null ? [] : [check.reason],
  );
}
