import { CameraPermissionState } from './camera-permission.types';

export interface CameraAcquisitionFailure {
  readonly state: Extract<CameraPermissionState, 'denied' | 'error'>;
  readonly message: string;
  readonly unexpected: boolean;
}

export function cameraAcquisitionFailure(error: unknown): CameraAcquisitionFailure {
  const name =
    typeof error === 'object' && error !== null && 'name' in error ? String(error.name) : '';

  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return {
      state: 'denied',
      message:
        'El acceso a la cámara está bloqueado. Restablece el permiso en la configuración del navegador y vuelve a intentarlo.',
      unexpected: false,
    };
  }

  if (name === 'AbortError') {
    return {
      state: 'error',
      message:
        'La solicitud de acceso a la cámara se interrumpió. Revisa la cámara y vuelve a intentarlo.',
      unexpected: false,
    };
  }

  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return {
      state: 'error',
      message: 'No se encontró ninguna cámara. Conecta una cámara y vuelve a intentarlo.',
      unexpected: false,
    };
  }

  return {
    state: 'error',
    message: 'No se pudo iniciar la cámara. Comprueba que esté disponible y vuelve a intentarlo.',
    unexpected: true,
  };
}
