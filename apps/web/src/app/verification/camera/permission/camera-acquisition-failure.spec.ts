import { cameraAcquisitionFailure } from './camera-acquisition-failure';

describe('cameraAcquisitionFailure', () => {
  it.each([
    [
      'NotAllowedError',
      'denied',
      'El acceso a la cámara está bloqueado. Restablece el permiso en la configuración del navegador y vuelve a intentarlo.',
    ],
    [
      'SecurityError',
      'denied',
      'El acceso a la cámara está bloqueado. Restablece el permiso en la configuración del navegador y vuelve a intentarlo.',
    ],
    [
      'AbortError',
      'error',
      'La solicitud de acceso a la cámara se interrumpió. Revisa la cámara y vuelve a intentarlo.',
    ],
    [
      'NotFoundError',
      'error',
      'No se encontró ninguna cámara. Conecta una cámara y vuelve a intentarlo.',
    ],
    [
      'DevicesNotFoundError',
      'error',
      'No se encontró ninguna cámara. Conecta una cámara y vuelve a intentarlo.',
    ],
  ] as const)('maps %s without treating it as unexpected', (name, state, message) => {
    expect(cameraAcquisitionFailure(new DOMException(name, name))).toEqual({
      state,
      message,
      unexpected: false,
    });
  });

  it('returns safe copy and preserves the unexpected error for logging', () => {
    const error = new Error('hardware driver exploded');

    expect(cameraAcquisitionFailure(error)).toEqual({
      state: 'error',
      message: 'No se pudo iniciar la cámara. Comprueba que esté disponible y vuelve a intentarlo.',
      unexpected: true,
    });
  });
});
