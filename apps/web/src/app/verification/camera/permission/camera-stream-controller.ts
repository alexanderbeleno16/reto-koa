import { CameraFacingMode, CameraMediaDevices } from './camera-permission.types';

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

export interface CameraStreamControllerCallbacks {
  onRequestStarted(): void;
  onStreamChanged(stream: MediaStream | null): void;
  onAcquired(): void;
  onAcquisitionFailure(error: unknown): void;
  onRequestTimeout(): void;
  onDiscardedRequestSettled(): void;
  onTrackEnded(): void;
}

const IDEAL_CAMERA_WIDTH_PIXELS = 1920;
const IDEAL_CAMERA_HEIGHT_PIXELS = 1080;

export class CameraStreamController {
  private activeRequest: ActiveCameraRequest | null = null;
  private nativeRequest: NativeCameraRequest | null = null;
  private currentStream: MediaStream | null = null;
  private readonly trackEndListeners = new Map<MediaStreamTrack, EventListener>();
  private requestSequence = 0;
  private destroyed = false;

  constructor(
    private readonly mediaDevices: CameraMediaDevices | undefined,
    private readonly requestTimeoutMs: number,
    private readonly callbacks: CameraStreamControllerCallbacks,
  ) {}

  request(facingMode: CameraFacingMode): Promise<void> {
    if (this.destroyed || this.mediaDevices === undefined) {
      return Promise.resolve();
    }

    if (this.activeRequest !== null) {
      return this.activeRequest.promise;
    }

    this.callbacks.onRequestStarted();
    if (this.nativeRequest === null) {
      const requestId = ++this.requestSequence;
      this.nativeRequest = { id: requestId, acceptResult: true };
      void this.mediaDevices
        .getUserMedia({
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

  release(): void {
    this.cancelActiveRequest();
    this.stopCurrentStream();
  }

  destroy(): void {
    this.destroyed = true;
    this.cancelActiveRequest();
    this.stopCurrentStream();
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
        this.callbacks.onDiscardedRequestSettled();
      }
      this.stopStream(stream);
      return;
    }

    this.nativeRequest = null;
    this.stopCurrentStream();
    this.currentStream = stream;
    this.observeStreamEnd(stream);
    this.callbacks.onStreamChanged(stream);
    this.callbacks.onAcquired();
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
      this.callbacks.onDiscardedRequestSettled();
      return;
    }

    this.callbacks.onAcquisitionFailure(error);
    this.completeRequest(requestId);
  }

  private handleRequestTimeout(requestId: number): void {
    if (this.activeRequest === null || this.activeRequest.id !== requestId || this.destroyed) {
      return;
    }

    this.callbacks.onRequestTimeout();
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

  private stopCurrentStream(): void {
    const stream = this.currentStream;
    if (stream === null) {
      return;
    }

    this.removeStreamEndListeners(stream);
    this.currentStream = null;
    this.callbacks.onStreamChanged(null);
    this.stopStream(stream);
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
    if (this.destroyed || this.currentStream !== stream) {
      return;
    }

    this.stopCurrentStream();
    this.callbacks.onTrackEnded();
  }

  private stopStream(stream: MediaStream): void {
    for (const track of stream.getTracks()) {
      track.stop();
    }
  }
}
