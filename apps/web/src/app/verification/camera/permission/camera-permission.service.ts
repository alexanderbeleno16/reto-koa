import { computed, inject, Injectable, InjectionToken, OnDestroy, signal } from '@angular/core';

interface CameraPermissionStatus {
  readonly state: PermissionState;
  addEventListener(type: 'change', listener: EventListener): void;
  removeEventListener(type: 'change', listener: EventListener): void;
}

interface CameraPermissions {
  query(descriptor: PermissionDescriptor): Promise<CameraPermissionStatus>;
}

interface CameraMediaDevices {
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

interface ActiveCameraRequest {
  readonly id: number;
  readonly promise: Promise<void>;
  readonly resolve: () => void;
  readonly timeoutId: ReturnType<typeof setTimeout>;
}

interface NativeCameraRequest {
  readonly id: number;
  acceptResult: boolean;
}

const DEFAULT_CAMERA_REQUEST_TIMEOUT_MS = 12_000;
const DEFAULT_CAMERA_PERMISSION_QUERY_TIMEOUT_MS = 1_500;
const IDEAL_CAMERA_WIDTH_PIXELS = 1920;
const IDEAL_CAMERA_HEIGHT_PIXELS = 1080;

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

@Injectable({ providedIn: 'root' })
export class CameraPermissionService implements OnDestroy {
  private readonly cameraNavigator = inject(CAMERA_NAVIGATOR);
  private readonly requestTimeoutMs = inject(CAMERA_REQUEST_TIMEOUT_MS);
  private readonly permissionQueryTimeoutMs = inject(CAMERA_PERMISSION_QUERY_TIMEOUT_MS);
  private permissionStatus: CameraPermissionStatus | null = null;
  private activeRequest: ActiveCameraRequest | null = null;
  private nativeRequest: NativeCameraRequest | null = null;
  private readonly trackEndListeners = new Map<MediaStreamTrack, EventListener>();
  private requestSequence = 0;
  private permissionQuerySequence = 0;
  private initializationPromise: Promise<void> | null = null;
  private destroyed = false;

  readonly permissionState = signal<CameraPermissionState>('checking');
  readonly errorMessage = signal<string | null>(null);
  readonly stream = signal<MediaStream | null>(null);
  readonly permissionRequired = computed(() => this.permissionState() !== 'granted');
  readonly isRequesting = computed(() => this.permissionState() === 'requesting');
  readonly canRequestCamera = computed(() => {
    const state = this.permissionState();
    return this.hasUsableMediaDevices() && state !== 'checking' && state !== 'requesting';
  });

  private readonly handlePermissionChange: EventListener = () => {
    if (this.permissionStatus === null || this.destroyed) {
      return;
    }

    const browserState = this.permissionStatus.state;
    if (browserState === 'granted' && this.permissionState() === 'requesting') {
      return;
    }

    if (browserState === 'denied' || browserState === 'prompt') {
      this.cancelActiveRequest();
      this.stopCurrentStream();
    }

    this.applyBrowserPermission(browserState);
  };

  initialize(): Promise<void> {
    this.initializationPromise ??= this.performInitialization();
    return this.initializationPromise;
  }

  private async performInitialization(): Promise<void> {
    if (!this.hasUsableMediaDevices()) {
      this.setUnsupportedEnvironment();
      return;
    }

    const permissions = this.cameraNavigator.permissions;
    if (permissions === undefined) {
      this.permissionState.set('unsupported');
      this.errorMessage.set(
        'Tu navegador no puede comprobar el permiso de la cámara. Selecciona «Habilitar cámara» para continuar.',
      );
      return;
    }

    const queryId = ++this.permissionQuerySequence;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;

    try {
      const result = await Promise.race([
        permissions.query({
          name: 'camera' as PermissionName,
        }),
        new Promise<null>((resolve) => {
          timeoutId = setTimeout(() => resolve(null), this.permissionQueryTimeoutMs);
        }),
      ]);

      if (timeoutId !== undefined) {
        clearTimeout(timeoutId);
      }

      if (this.destroyed || queryId !== this.permissionQuerySequence) {
        return;
      }

      if (result === null) {
        this.setPermissionQueryFallback();
        return;
      }

      this.permissionStatus = result;
      this.permissionStatus.addEventListener('change', this.handlePermissionChange);
      this.applyBrowserPermission(this.permissionStatus.state);
    } catch (error: unknown) {
      if (timeoutId !== undefined) {
        clearTimeout(timeoutId);
      }

      if (this.destroyed || queryId !== this.permissionQuerySequence) {
        return;
      }
      console.warn('Camera permission query failed.', error);
      this.setPermissionQueryFallback();
    }
  }

  enableCamera(facingMode: CameraFacingMode = 'user'): Promise<void> {
    if (this.destroyed) {
      return Promise.resolve();
    }

    if (!this.hasUsableMediaDevices()) {
      this.setUnsupportedEnvironment();
      return Promise.resolve();
    }

    if (this.activeRequest !== null) {
      return this.activeRequest.promise;
    }

    this.errorMessage.set(null);
    this.permissionState.set('requesting');

    if (this.nativeRequest === null) {
      const requestId = ++this.requestSequence;
      this.nativeRequest = { id: requestId, acceptResult: true };
      void this.cameraNavigator.mediaDevices
        ?.getUserMedia({
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: IDEAL_CAMERA_WIDTH_PIXELS },
            height: { ideal: IDEAL_CAMERA_HEIGHT_PIXELS },
          },
          audio: false,
        })
        .then((stream) => this.handleAcquiredStream(requestId, stream))
        .catch((error: unknown) => this.handleAcquisitionFailure(requestId, error));
    }

    return this.createBoundedRequest(this.nativeRequest.id);
  }

  private createBoundedRequest(requestId: number): Promise<void> {
    let resolveRequest!: () => void;
    const promise = new Promise<void>((resolve) => {
      resolveRequest = resolve;
    });
    const timeoutId = setTimeout(() => this.handleRequestTimeout(requestId), this.requestTimeoutMs);
    this.activeRequest = {
      id: requestId,
      promise,
      resolve: resolveRequest,
      timeoutId,
    };

    return promise;
  }

  releaseCamera(): void {
    this.cancelActiveRequest();
    this.stopCurrentStream();

    if (!this.destroyed && this.permissionState() === 'granted') {
      this.permissionState.set('prompt');
    }
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.permissionQuerySequence += 1;
    this.permissionStatus?.removeEventListener('change', this.handlePermissionChange);
    this.permissionStatus = null;
    this.cancelActiveRequest();
    this.stopCurrentStream();
  }

  private handleAcquiredStream(requestId: number, stream: MediaStream): void {
    const nativeRequest = this.nativeRequest;
    if (
      this.destroyed ||
      nativeRequest === null ||
      nativeRequest.id !== requestId ||
      !nativeRequest.acceptResult
    ) {
      if (nativeRequest?.id === requestId) {
        this.nativeRequest = null;
        this.completeRequest(requestId);
        this.restoreRetryAfterDiscardedNativeRequest();
      }
      this.stopStream(stream);
      return;
    }

    this.nativeRequest = null;
    this.stopCurrentStream();
    this.stream.set(stream);
    this.observeStreamEnd(stream);
    this.permissionState.set('granted');
    this.errorMessage.set(null);
    this.completeRequest(requestId);
  }

  private handleAcquisitionFailure(requestId: number, error: unknown): void {
    const nativeRequest = this.nativeRequest;
    if (this.destroyed || nativeRequest === null || nativeRequest.id !== requestId) {
      return;
    }

    this.nativeRequest = null;
    if (!nativeRequest.acceptResult) {
      this.completeRequest(requestId);
      this.restoreRetryAfterDiscardedNativeRequest();
      return;
    }

    this.mapCameraError(error);
    this.completeRequest(requestId);
  }

  private handleRequestTimeout(requestId: number): void {
    if (this.activeRequest === null || this.activeRequest.id !== requestId || this.destroyed) {
      return;
    }

    this.permissionState.set('error');
    this.errorMessage.set(
      'La solicitud de acceso a la cámara agotó el tiempo de espera. Revisa el permiso en el navegador y vuelve a intentarlo.',
    );
    if (this.nativeRequest?.id === requestId) {
      this.nativeRequest.acceptResult = false;
    }
    this.completeRequest(requestId);
  }

  private completeRequest(requestId: number): void {
    if (this.activeRequest === null || this.activeRequest.id !== requestId) {
      return;
    }

    const request = this.activeRequest;
    this.activeRequest = null;
    clearTimeout(request.timeoutId);
    request.resolve();
  }

  private cancelActiveRequest(): void {
    if (this.nativeRequest !== null) {
      this.nativeRequest.acceptResult = false;
    }

    if (this.activeRequest === null) {
      return;
    }

    const request = this.activeRequest;
    this.activeRequest = null;
    clearTimeout(request.timeoutId);
    request.resolve();
  }

  private applyBrowserPermission(state: PermissionState): void {
    this.permissionState.set(state);
    this.errorMessage.set(
      state === 'denied'
        ? 'El acceso a la cámara está bloqueado. Restablece el permiso en la configuración del navegador y vuelve a intentarlo.'
        : null,
    );
  }

  private mapCameraError(error: unknown): void {
    const name =
      typeof error === 'object' && error !== null && 'name' in error ? String(error.name) : '';

    if (name === 'NotAllowedError' || name === 'SecurityError') {
      this.permissionState.set('denied');
      this.errorMessage.set(
        'El acceso a la cámara está bloqueado. Restablece el permiso en la configuración del navegador y vuelve a intentarlo.',
      );
      return;
    }

    if (name === 'AbortError') {
      this.permissionState.set('error');
      this.errorMessage.set(
        'La solicitud de acceso a la cámara se interrumpió. Revisa la cámara y vuelve a intentarlo.',
      );
      return;
    }

    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      this.permissionState.set('error');
      this.errorMessage.set(
        'No se encontró ninguna cámara. Conecta una cámara y vuelve a intentarlo.',
      );
      return;
    }

    console.error('Unexpected camera acquisition failure.', error);
    this.permissionState.set('error');
    this.errorMessage.set(
      'No se pudo iniciar la cámara. Comprueba que esté disponible y vuelve a intentarlo.',
    );
  }

  private setUnsupportedEnvironment(): void {
    this.permissionState.set('unsupported');
    this.errorMessage.set(
      'El acceso a la cámara requiere un navegador compatible y una conexión HTTPS segura.',
    );
  }

  private setPermissionQueryFallback(): void {
    this.permissionState.set('unsupported');
    this.errorMessage.set(
      'Tu navegador no puede comprobar el permiso de la cámara. Selecciona «Habilitar cámara» para continuar.',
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

  private hasUsableMediaDevices(): boolean {
    return (
      this.cameraNavigator.isSecureContext !== false &&
      this.cameraNavigator.mediaDevices !== undefined
    );
  }

  private stopCurrentStream(): void {
    const currentStream = this.stream();
    if (currentStream === null) {
      return;
    }

    this.removeStreamEndListeners(currentStream);
    this.stream.set(null);
    this.stopStream(currentStream);
  }

  private observeStreamEnd(stream: MediaStream): void {
    for (const track of stream.getTracks()) {
      if (typeof track.addEventListener !== 'function') {
        continue;
      }

      const listener: EventListener = () => this.handleTrackEnded(stream);
      this.trackEndListeners.set(track, listener);
      track.addEventListener('ended', listener);
    }
  }

  private removeStreamEndListeners(stream: MediaStream): void {
    for (const track of stream.getTracks()) {
      const listener = this.trackEndListeners.get(track);
      if (listener === undefined) {
        continue;
      }

      track.removeEventListener('ended', listener);
      this.trackEndListeners.delete(track);
    }
  }

  private handleTrackEnded(stream: MediaStream): void {
    if (this.destroyed || this.stream() !== stream) {
      return;
    }

    console.warn('Active camera track ended unexpectedly.');
    this.stopCurrentStream();
    this.permissionState.set('error');
    this.errorMessage.set(
      'La cámara se detuvo inesperadamente. Revisa la cámara y vuelve a intentarlo.',
    );
  }

  private stopStream(stream: MediaStream): void {
    for (const track of stream.getTracks()) {
      track.stop();
    }
  }
}
