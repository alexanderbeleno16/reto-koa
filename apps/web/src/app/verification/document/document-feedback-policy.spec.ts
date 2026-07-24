import { CaptureInitializationTimeoutError } from '../camera/capture/live-capture-session';
import {
  DOCUMENT_CAMERA_NOT_READY_MESSAGE,
  DOCUMENT_CAPTURE_FRAME_NOT_READY_MESSAGE,
  documentAnalysisFailureFeedback,
  documentCaptureFailureFeedback,
  documentGuidanceAnnouncement,
  documentInitializationFailureFeedback,
  documentPlaybackFailureFeedback,
  documentRejectionReasons,
} from './document-feedback-policy';
import { DocumentGuidance } from './document-guidance';

describe('document feedback policy', () => {
  it.each([
    [
      'context-unavailable',
      'El navegador no pudo preparar la foto del documento. Selecciona «Intentar de nuevo».',
      undefined,
    ],
    [
      'encoding-timeout',
      'La foto del documento agotó el tiempo de preparación. Selecciona «Intentar de nuevo».',
      'Document capture encoding failed.',
    ],
    [
      'encoding-failed',
      'No se pudo preparar la foto del documento. Selecciona «Intentar de nuevo».',
      'Document capture encoding failed.',
    ],
    [
      'empty-blob',
      'El navegador devolvió una foto vacía. Selecciona «Intentar de nuevo».',
      undefined,
    ],
    [
      'preview-failed',
      'No se pudo crear la vista previa del documento. Selecciona «Intentar de nuevo».',
      'Document preview creation failed.',
    ],
  ] as const)(
    'maps %s capture failures to the established feedback',
    (kind, userMessage, logMessage) => {
      const error = new Error('capture failed');

      expect(documentCaptureFailureFeedback({ kind, generation: 1, error })).toEqual({
        userMessage,
        ...(logMessage === undefined ? {} : { log: { level: 'warn', message: logMessage, error } }),
      });
    },
  );

  it('classifies initialization timeout and generic failures', () => {
    const timeout = new CaptureInitializationTimeoutError();
    const generic = new Error('initialization failed');

    expect(documentInitializationFailureFeedback(timeout)).toEqual({
      userMessage:
        'La guía en vivo agotó el tiempo de espera durante la carga. Selecciona «Reintentar guía».',
      log: {
        level: 'error',
        message: 'Document face detector initialization failed.',
        error: timeout,
      },
    });
    expect(documentInitializationFailureFeedback(generic)).toEqual({
      userMessage:
        'No se pudo iniciar la guía en vivo. Selecciona «Reintentar guía» o usa un navegador compatible.',
      log: {
        level: 'error',
        message: 'Document face detector initialization failed.',
        error: generic,
      },
    });
  });

  it('returns the established analysis and playback feedback', () => {
    const error = new Error('live capture failed');

    expect(documentAnalysisFailureFeedback(error)).toEqual({
      userMessage: 'La guía en vivo se detuvo inesperadamente. Selecciona «Reintentar guía».',
      log: { level: 'error', message: 'Document frame analysis failed.', error },
    });
    expect(documentPlaybackFailureFeedback(error)).toEqual({
      userMessage: 'No se pudo reproducir la cámara en vivo. Reinicia la cámara para continuar.',
      log: { level: 'warn', message: 'Document camera playback failed.', error },
    });
  });

  it('builds stable live-guidance announcements in check order', () => {
    expect(documentGuidanceAnnouncement(guidance(false, false, false))).toBe(
      'Guía en vivo. Revisa: iluminación, rostro, nitidez.',
    );
    expect(documentGuidanceAnnouncement(guidance(true, true, true))).toBe(
      'Guía en vivo. Iluminación, rostro y nitidez correctos.',
    );
  });

  it('returns only failed rejection reasons in check order', () => {
    expect(
      documentRejectionReasons({
        lighting: { passed: false, reason: 'lighting' },
        face: { passed: true, reason: null },
        sharpness: { passed: false, reason: 'sharpness' },
      }),
    ).toEqual(['lighting', 'sharpness']);
  });

  it('preserves camera readiness feedback', () => {
    expect(DOCUMENT_CAPTURE_FRAME_NOT_READY_MESSAGE).toBe(
      'El cuadro de la cámara aún no está listo. Espera un momento y vuelve a intentarlo.',
    );
    expect(DOCUMENT_CAMERA_NOT_READY_MESSAGE).toBe(
      'La cámara todavía no está lista. Reinicia la cámara para continuar.',
    );
  });
});

function guidance(lighting: boolean, face: boolean, sharpness: boolean): DocumentGuidance {
  return {
    lighting: { passed: lighting, reason: lighting ? null : 'lighting' },
    face: { passed: face, reason: face ? null : 'face' },
    sharpness: { passed: sharpness, reason: sharpness ? null : 'sharpness' },
  };
}
