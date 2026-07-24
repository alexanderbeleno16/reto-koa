import { CaptureInitializationTimeoutError } from '../camera/capture/live-capture-session';
import {
  SELFIE_CAMERA_NOT_READY_MESSAGE,
  SELFIE_CAPTURE_FRAME_NOT_READY_MESSAGE,
  selfieAnalysisFailureFeedback,
  selfieCaptureFailureFeedback,
  selfieGuidanceAnnouncement,
  selfieInitializationFailureFeedback,
  selfiePlaybackFailureFeedback,
  selfieRejectionReasons,
} from './selfie-feedback-policy';
import { SelfieGuidance } from './selfie-guidance';

describe('selfie feedback policy', () => {
  it.each([
    [
      'context-unavailable',
      'El navegador no pudo preparar la selfie. Selecciona «Intentar de nuevo».',
      undefined,
    ],
    [
      'encoding-timeout',
      'La selfie agotó el tiempo de preparación. Selecciona «Intentar de nuevo».',
      'Selfie capture encoding failed.',
    ],
    [
      'encoding-failed',
      'No se pudo preparar la selfie. Selecciona «Intentar de nuevo».',
      'Selfie capture encoding failed.',
    ],
    [
      'empty-blob',
      'El navegador devolvió una selfie vacía. Selecciona «Intentar de nuevo».',
      undefined,
    ],
    [
      'preview-failed',
      'No se pudo crear la vista previa de la selfie. Selecciona «Intentar de nuevo».',
      'Selfie preview creation failed.',
    ],
  ] as const)(
    'maps %s capture failures to the established feedback',
    (kind, userMessage, logMessage) => {
      const error = new Error('capture failed');

      expect(selfieCaptureFailureFeedback({ kind, generation: 1, error })).toEqual({
        userMessage,
        ...(logMessage === undefined ? {} : { log: { level: 'warn', message: logMessage, error } }),
      });
    },
  );

  it('classifies initialization timeout and generic failures', () => {
    const timeout = new CaptureInitializationTimeoutError();
    const generic = new Error('initialization failed');

    expect(selfieInitializationFailureFeedback(timeout)).toEqual({
      userMessage:
        'La guía en vivo agotó el tiempo de espera durante la carga. Selecciona «Reintentar guía».',
      log: {
        level: 'error',
        message: 'Selfie face detector initialization failed.',
        error: timeout,
      },
    });
    expect(selfieInitializationFailureFeedback(generic)).toEqual({
      userMessage:
        'No se pudo iniciar la guía en vivo. Selecciona «Reintentar guía» o usa un navegador compatible.',
      log: {
        level: 'error',
        message: 'Selfie face detector initialization failed.',
        error: generic,
      },
    });
  });

  it('returns the established analysis and playback feedback', () => {
    const error = new Error('live capture failed');

    expect(selfieAnalysisFailureFeedback(error)).toEqual({
      userMessage: 'La guía en vivo se detuvo inesperadamente. Selecciona «Reintentar guía».',
      log: { level: 'error', message: 'Selfie frame analysis failed.', error },
    });
    expect(selfiePlaybackFailureFeedback(error)).toEqual({
      userMessage: 'No se pudo reproducir la cámara en vivo. Reinicia la cámara para continuar.',
      log: { level: 'warn', message: 'Selfie camera playback failed.', error },
    });
  });

  it('builds stable live-guidance announcements in check order', () => {
    expect(selfieGuidanceAnnouncement(guidance(false, false, false))).toBe(
      'Guía en vivo. Revisa: iluminación, posición del rostro, nitidez.',
    );
    expect(selfieGuidanceAnnouncement(guidance(true, true, true))).toBe(
      'Guía en vivo. Iluminación, posición del rostro y nitidez correctas.',
    );
  });

  it('returns only failed rejection reasons in check order', () => {
    expect(
      selfieRejectionReasons({
        lighting: { passed: false, reason: 'lighting' },
        face: { passed: true, reason: null },
        sharpness: { passed: false, reason: 'sharpness' },
      }),
    ).toEqual(['lighting', 'sharpness']);
  });

  it('preserves camera readiness feedback', () => {
    expect(SELFIE_CAPTURE_FRAME_NOT_READY_MESSAGE).toBe(
      'El cuadro de la cámara aún no está listo. Espera un momento y vuelve a intentarlo.',
    );
    expect(SELFIE_CAMERA_NOT_READY_MESSAGE).toBe(
      'La cámara todavía no está lista. Reinicia la cámara para continuar.',
    );
  });
});

function guidance(lighting: boolean, face: boolean, sharpness: boolean): SelfieGuidance {
  return {
    lighting: { passed: lighting, reason: lighting ? null : 'lighting' },
    face: { passed: face, reason: face ? null : 'face' },
    sharpness: { passed: sharpness, reason: sharpness ? null : 'sharpness' },
  };
}
