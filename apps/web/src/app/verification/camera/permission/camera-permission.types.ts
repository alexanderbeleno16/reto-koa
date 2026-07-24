import { InjectionToken } from '@angular/core';

export interface CameraPermissionStatus {
  readonly state: PermissionState;
  addEventListener(type: 'change', listener: EventListener): void;
  removeEventListener(type: 'change', listener: EventListener): void;
}

export interface CameraPermissions {
  query(descriptor: PermissionDescriptor): Promise<CameraPermissionStatus>;
}

export interface CameraMediaDevices {
  getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream>;
}

export interface CameraNavigator {
  readonly isSecureContext?: boolean;
  readonly permissions?: CameraPermissions;
  readonly mediaDevices?: CameraMediaDevices;
}

export type CameraPermissionState =
  'checking' | 'granted' | 'prompt' | 'denied' | 'unsupported' | 'requesting' | 'error';

export type CameraFacingMode = 'user' | 'environment';

const DEFAULT_CAMERA_REQUEST_TIMEOUT_MS = 12_000;
const DEFAULT_CAMERA_PERMISSION_QUERY_TIMEOUT_MS = 1_500;

export const CAMERA_REQUEST_TIMEOUT_MS = new InjectionToken<number>(
  'Camera request timeout in milliseconds',
  { factory: () => DEFAULT_CAMERA_REQUEST_TIMEOUT_MS },
);

export const CAMERA_PERMISSION_QUERY_TIMEOUT_MS = new InjectionToken<number>(
  'Camera permission query timeout in milliseconds',
  { factory: () => DEFAULT_CAMERA_PERMISSION_QUERY_TIMEOUT_MS },
);

export const CAMERA_NAVIGATOR = new InjectionToken<CameraNavigator>('Camera navigator APIs', {
  factory: () => {
    if (typeof navigator === 'undefined') {
      return {};
    }

    return {
      isSecureContext: globalThis.isSecureContext,
      permissions: navigator.permissions,
      mediaDevices: navigator.mediaDevices,
    };
  },
});

export function hasUsableCameraEnvironment(cameraNavigator: CameraNavigator): boolean {
  return cameraNavigator.isSecureContext !== false && cameraNavigator.mediaDevices !== undefined;
}
