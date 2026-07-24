import { WritableSignal } from '@angular/core';

interface CaptureInteractionSession {
  startInitial(): Promise<void>;
  retry(): Promise<void>;
  resume(): Promise<void>;
  beginWork(): number;
}

interface CaptureInteractionImage {
  capture(video: HTMLVideoElement, generation: number): void;
  clearPreview(): void;
}

export interface CaptureInteractionState {
  readonly captureReady: WritableSignal<boolean>;
  readonly capturing: WritableSignal<boolean>;
  readonly previewUrl: WritableSignal<string | null>;
  readonly capturedBlob: WritableSignal<Blob | null>;
  readonly rejectionVisible: WritableSignal<boolean>;
  readonly technicalFailure: WritableSignal<string | null>;
  readonly playbackFailure: WritableSignal<boolean>;
}

export interface CaptureInteractionControllerHooks {
  readonly session: CaptureInteractionSession;
  readonly capturedImage: CaptureInteractionImage;
  readonly state: CaptureInteractionState;
  getStream(): MediaStream | null;
  getVideo(): HTMLVideoElement | undefined;
  canRetake(): boolean;
  isGuidanceAccepted(): boolean;
  resetForRetry(): void;
  resetForRetake?(): void;
  onFrameUnavailable(): void;
  focusRejection(): void;
  requestCaptureFocus(): void;
  requestCameraFocus(): void;
  onCameraNotReady(): void;
  acceptBlob(blob: Blob): void;
}

export class CaptureInteractionController {
  constructor(private readonly hooks: CaptureInteractionControllerHooks) {}

  async videoReady(): Promise<void> {
    const stream = this.hooks.getStream();
    const video = this.hooks.getVideo();
    if (stream === null || video === undefined || video.srcObject !== stream) {
      return;
    }

    await this.hooks.session.startInitial();
  }

  retryGuidance(): void {
    const stream = this.hooks.getStream();
    const video = this.hooks.getVideo();
    if (stream === null || video === undefined) {
      return;
    }

    this.hooks.state.rejectionVisible.set(false);
    this.hooks.state.technicalFailure.set(null);
    this.hooks.state.playbackFailure.set(false);
    this.hooks.resetForRetry();
    void this.hooks.session.retry();
  }

  capture(): void {
    if (!this.hooks.state.captureReady() || this.hooks.state.previewUrl() !== null) {
      return;
    }

    if (!this.hooks.isGuidanceAccepted()) {
      this.hooks.state.rejectionVisible.set(true);
      queueMicrotask(() => this.hooks.focusRejection());
      return;
    }

    const video = this.hooks.getVideo();
    if (video === undefined || video.videoWidth === 0 || video.videoHeight === 0) {
      this.hooks.onFrameUnavailable();
      return;
    }

    const generation = this.hooks.session.beginWork();
    video.pause();
    this.hooks.state.captureReady.set(false);
    this.hooks.capturedImage.capture(video, generation);
  }

  retake(): void {
    const video = this.hooks.getVideo();
    if (video === undefined || !this.hooks.canRetake()) {
      return;
    }

    this.hooks.capturedImage.clearPreview();
    this.hooks.state.rejectionVisible.set(false);
    this.hooks.state.technicalFailure.set(null);
    this.hooks.state.playbackFailure.set(false);
    this.hooks.state.captureReady.set(false);
    this.hooks.state.capturing.set(false);
    this.hooks.resetForRetake?.();

    void this.hooks.session.resume().then(() => {
      if (this.hooks.state.captureReady()) {
        this.hooks.requestCaptureFocus();
      }
    });
  }

  accept(): void {
    const blob = this.hooks.state.capturedBlob();
    if (this.hooks.state.previewUrl() !== null && blob !== null) {
      this.hooks.acceptBlob(blob);
    }
  }

  dismissRejection(): void {
    this.hooks.state.rejectionVisible.set(false);
    this.hooks.requestCaptureFocus();
  }

  dismissTechnicalFailure(): void {
    if (!this.hooks.state.captureReady()) {
      this.hooks.state.technicalFailure.set(null);
      this.hooks.state.playbackFailure.set(true);
      this.hooks.onCameraNotReady();
      this.hooks.requestCameraFocus();
      return;
    }

    this.hooks.state.technicalFailure.set(null);
    this.hooks.requestCaptureFocus();
  }
}
