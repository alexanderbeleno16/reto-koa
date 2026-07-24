interface CaptureExperienceSession {
  syncStream(stream: MediaStream | null, video: HTMLVideoElement | undefined): void;
  cleanupStreamBinding(stream: MediaStream, video: HTMLVideoElement): void;
  destroy(): void;
}

interface CaptureExperienceImage {
  clear(): void;
}

interface CaptureExperienceModal {
  activate(): void;
  restore(): void;
}

interface CaptureExperienceControllerConfig {
  readonly session: CaptureExperienceSession;
  readonly capturedImage: CaptureExperienceImage;
  readonly modal: CaptureExperienceModal;
}

type CleanupRegistrar = (cleanup: () => void) => void;

export class CaptureExperienceController {
  constructor(private readonly config: CaptureExperienceControllerConfig) {}

  syncStream(
    stream: MediaStream | null,
    video: HTMLVideoElement | undefined,
    registerCleanup: CleanupRegistrar,
  ): void {
    this.config.session.syncStream(stream, video);
    if (stream !== null && video !== undefined) {
      registerCleanup(() => this.config.session.cleanupStreamBinding(stream, video));
    }
  }

  syncBlockingModal(active: boolean, registerCleanup: CleanupRegistrar): void {
    if (!active) {
      return;
    }

    this.config.modal.activate();
    registerCleanup(() => this.config.modal.restore());
  }

  destroy(
    video: HTMLVideoElement | undefined,
    afterCapturedImageClear?: () => void,
  ): void {
    this.config.modal.restore();
    this.config.session.destroy();
    this.config.capturedImage.clear();
    afterCapturedImageClear?.();
    if (video !== undefined) {
      video.pause();
      video.srcObject = null;
    }
  }
}
