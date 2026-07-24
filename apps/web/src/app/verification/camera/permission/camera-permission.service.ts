import { computed, inject, Injectable, OnDestroy, signal } from '@angular/core';
import { BrowserPermissionMonitor } from './browser-permission-monitor';
import { cameraAcquisitionFailure } from './camera-acquisition-failure';
import {
  CAMERA_NAVIGATOR,
  CAMERA_PERMISSION_QUERY_TIMEOUT_MS,
  CAMERA_REQUEST_TIMEOUT_MS,
  CameraFacingMode,
  CameraPermissionState,
  hasUsableCameraEnvironment,
} from './camera-permission.types';
import { CameraStreamController } from './camera-stream-controller';

export {
  CAMERA_NAVIGATOR,
  CAMERA_PERMISSION_QUERY_TIMEOUT_MS,
  CAMERA_REQUEST_TIMEOUT_MS,
} from './camera-permission.types';
export type {
  CameraFacingMode,
  CameraNavigator,
  CameraPermissionState,
} from './camera-permission.types';

@Injectable({ providedIn: 'root' })
export class CameraPermissionService implements OnDestroy {
  private readonly cameraNavigator = inject(CAMERA_NAVIGATOR);
  private readonly requestTimeoutMs = inject(CAMERA_REQUEST_TIMEOUT_MS);
  private readonly permissionQueryTimeoutMs = inject(CAMERA_PERMISSION_QUERY_TIMEOUT_MS);
  private readonly browserPermissionState = signal<PermissionState | null>(null);
  private destroyed = false;

  readonly permissionState = signal<CameraPermissionState>('checking');
  readonly errorMessage = signal<string | null>(null);
  readonly stream = signal<MediaStream | null>(null);
  readonly permissionRequired = computed(() => this.permissionState() !== 'granted');
  readonly isRequesting = computed(() => this.permissionState() === 'requesting');
  readonly canRequestCamera = computed(() => {
    const state = this.permissionState();
    return (
      hasUsableCameraEnvironment(this.cameraNavigator) &&
      state !== 'checking' &&
      state !== 'requesting'
    );
  });

  private readonly permissionMonitor = new BrowserPermissionMonitor(
    this.cameraNavigator.permissions,
    this.permissionQueryTimeoutMs,
    {
      onPermissionChange: (state) => this.handleBrowserPermission(state),
      onUnavailable: (error) => this.handlePermissionQueryUnavailable(error),
    },
  );

  private readonly streamController = new CameraStreamController(
    this.cameraNavigator.mediaDevices,
    this.requestTimeoutMs,
    {
      onRequestStarted: () => {
        this.errorMessage.set(null);
        this.permissionState.set('requesting');
      },
      onStreamChanged: (stream) => this.stream.set(stream),
      onAcquired: () => {
        this.permissionState.set('granted');
        this.errorMessage.set(null);
      },
      onAcquisitionFailure: (error) => this.applyAcquisitionFailure(error),
      onRequestTimeout: () => {
        this.permissionState.set('error');
        this.errorMessage.set(
          'La solicitud de acceso a la cámara agotó el tiempo de espera. Revisa el permiso en el navegador y vuelve a intentarlo.',
        );
      },
      onDiscardedRequestSettled: () => this.restoreRetryAfterDiscardedNativeRequest(),
      onTrackEnded: () => {
        console.warn('Active camera track ended unexpectedly.');
        this.permissionState.set('error');
        this.errorMessage.set(
          'La cámara se detuvo inesperadamente. Revisa la cámara y vuelve a intentarlo.',
        );
      },
    },
  );

  initialize(): Promise<void> {
    if (!hasUsableCameraEnvironment(this.cameraNavigator)) {
      this.setUnsupportedEnvironment();
      return Promise.resolve();
    }

    return this.permissionMonitor.initialize();
  }

  enableCamera(facingMode: CameraFacingMode = 'user'): Promise<void> {
    if (this.destroyed) {
      return Promise.resolve();
    }

    if (!hasUsableCameraEnvironment(this.cameraNavigator)) {
      this.setUnsupportedEnvironment();
      return Promise.resolve();
    }

    return this.streamController.request(facingMode);
  }

  reacquireCameraIfPermissionGranted(facingMode: CameraFacingMode): Promise<void> {
    if (
      this.destroyed ||
      this.browserPermissionState() !== 'granted' ||
      this.permissionState() !== 'prompt' ||
      this.stream() !== null
    ) {
      return Promise.resolve();
    }

    return this.enableCamera(facingMode);
  }

  releaseCamera(): void {
    this.streamController.release();
    if (!this.destroyed && this.permissionState() === 'granted') {
      this.permissionState.set('prompt');
    }
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.permissionMonitor.destroy();
    this.streamController.destroy();
  }

  private handleBrowserPermission(state: PermissionState): void {
    if (this.destroyed) {
      return;
    }

    this.browserPermissionState.set(state);
    if (state === 'granted' && this.permissionState() === 'requesting') {
      return;
    }

    if (state === 'denied' || state === 'prompt') {
      this.streamController.release();
    }

    this.permissionState.set(state);
    this.errorMessage.set(
      state === 'denied'
        ? 'El acceso a la cámara está bloqueado. Restablece el permiso en la configuración del navegador y vuelve a intentarlo.'
        : null,
    );
  }

  private handlePermissionQueryUnavailable(error?: unknown): void {
    if (error !== undefined) {
      console.warn('Camera permission query failed.', error);
    }
    this.permissionState.set('unsupported');
    this.errorMessage.set(
      'Tu navegador no puede comprobar el permiso de la cámara. Selecciona «Habilitar cámara» para continuar.',
    );
  }

  private applyAcquisitionFailure(error: unknown): void {
    const failure = cameraAcquisitionFailure(error);
    if (failure.unexpected) {
      console.error('Unexpected camera acquisition failure.', error);
    }
    this.permissionState.set(failure.state);
    this.errorMessage.set(failure.message);
  }

  private setUnsupportedEnvironment(): void {
    this.permissionState.set('unsupported');
    this.errorMessage.set(
      'El acceso a la cámara requiere un navegador compatible y una conexión HTTPS segura.',
    );
  }

  private restoreRetryAfterDiscardedNativeRequest(): void {
    if (this.destroyed || this.permissionState() !== 'requesting') {
      return;
    }

    this.permissionState.set('error');
    this.errorMessage.set(
      'La solicitud anterior terminó después del tiempo de espera. Selecciona «Habilitar cámara» para intentarlo de nuevo.',
    );
  }
}
