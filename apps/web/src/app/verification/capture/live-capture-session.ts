import { CaptureLifecycleCancelledError, CaptureLifecycleController } from './capture-lifecycle';

export class CapturePlaybackTimeoutError extends Error {
  constructor() {
    super('Video playback timed out.');
  }
}

export class CaptureInitializationTimeoutError extends Error {
  constructor() {
    super('Live guidance initialization timed out.');
  }
}

export interface LiveCaptureDetector {
  initialize(): Promise<boolean>;
  close(): void;
}

export interface LiveCaptureSessionHooks {
  readonly detector: LiveCaptureDetector;
  readonly playbackTimeoutMs: number;
  readonly initializationTimeoutMs: number;
  readonly analysisIntervalMs: number;
  getStream(): MediaStream | null;
  getVideo(): HTMLVideoElement | undefined;
  getPreviewUrl(): string | null;
  onPreparing(): void;
  onReady(): void;
  onReset(): void;
  onPlaybackFailure(error: unknown): void;
  onInitializationFailure(error: unknown): void;
  onAnalysisFailure(error: unknown): void;
  analyzeFrame(video: HTMLVideoElement, timestamp: number): void;
}

export class LiveCaptureSessionController {
  private readonly lifecycle = new CaptureLifecycleController();
  private previousAnalysisTimestamp = Number.NEGATIVE_INFINITY;
  private boundStream: MediaStream | null = null;
  private destroyed = false;

  constructor(private readonly hooks: LiveCaptureSessionHooks) {}

  syncStream(stream: MediaStream | null, video: HTMLVideoElement | undefined): void {
    if (stream === null) {
      if (this.boundStream !== null) {
        this.boundStream = null;
        this.reset();
      }
      return;
    }

    if (video === undefined || (this.boundStream === stream && video.srcObject === stream)) {
      return;
    }

    this.boundStream = stream;
    this.reset();
    video.srcObject = stream;
  }

  cleanupStreamBinding(stream: MediaStream, video: HTMLVideoElement): void {
    if (!this.destroyed && this.hooks.getStream() === stream) {
      return;
    }

    video.pause();
    if (video.srcObject === stream) {
      video.srcObject = null;
    }
  }

  startInitial(): Promise<void> {
    return this.startWithDetector();
  }

  retry(): Promise<void> {
    return this.startWithDetector();
  }

  async resume(): Promise<void> {
    const generation = this.lifecycle.begin();
    if (!(await this.playVideo(generation))) {
      return;
    }

    if (!this.isCurrentSession(generation)) {
      return;
    }

    this.hooks.onReady();
    this.startAnalysis(generation);
  }

  beginWork(): number {
    return this.lifecycle.begin();
  }

  isActive(generation: number): boolean {
    return this.lifecycle.isActive(generation);
  }

  encodeCanvas(
    canvas: HTMLCanvasElement,
    generation: number,
    timeoutMilliseconds: number,
    type?: string,
    quality?: number,
  ): Promise<Blob | null> {
    return this.lifecycle.encodeCanvas(canvas, generation, timeoutMilliseconds, type, quality);
  }

  reset(): void {
    this.lifecycle.begin();
    this.hooks.detector.close();
    this.hooks.onReset();
  }

  destroy(): void {
    this.destroyed = true;
    this.boundStream = null;
    this.lifecycle.destroy();
    this.hooks.detector.close();
  }

  private async startWithDetector(): Promise<void> {
    const stream = this.hooks.getStream();
    const video = this.hooks.getVideo();
    if (stream === null || video === undefined || video.srcObject !== stream) {
      return;
    }

    const generation = this.lifecycle.begin();
    if (!this.lifecycle.isActive(generation)) {
      return;
    }
    this.hooks.onPreparing();

    if (!(await this.playVideo(generation)) || !this.isCurrentSession(generation, stream, video)) {
      return;
    }

    try {
      const initialized = await this.lifecycle.withTimeout(
        this.hooks.detector.initialize(),
        generation,
        this.hooks.initializationTimeoutMs,
        () => new CaptureInitializationTimeoutError(),
      );
      if (!initialized || !this.isCurrentSession(generation, stream, video)) {
        return;
      }

      this.hooks.onReady();
      this.startAnalysis(generation);
    } catch (error) {
      if (error instanceof CaptureLifecycleCancelledError || !this.isCurrentSession(generation)) {
        return;
      }
      this.hooks.detector.close();
      this.hooks.onInitializationFailure(error);
    }
  }

  private async playVideo(generation: number): Promise<boolean> {
    const video = this.hooks.getVideo();
    if (video === undefined || !this.lifecycle.isActive(generation)) {
      return false;
    }

    try {
      await this.lifecycle.withTimeout(
        video.play(),
        generation,
        this.hooks.playbackTimeoutMs,
        () => new CapturePlaybackTimeoutError(),
      );
      return this.isCurrentSession(generation);
    } catch (error) {
      if (error instanceof CaptureLifecycleCancelledError || !this.isCurrentSession(generation)) {
        return false;
      }
      this.hooks.onPlaybackFailure(error);
      return false;
    }
  }

  private startAnalysis(generation: number): void {
    if (!this.lifecycle.isActive(generation)) {
      return;
    }

    this.lifecycle.cancelFrame();
    this.previousAnalysisTimestamp = Number.NEGATIVE_INFINITY;
    this.lifecycle.scheduleFrame(generation, (timestamp) => this.analyze(timestamp, generation));
  }

  private analyze(timestamp: number, generation: number): void {
    if (!this.isCurrentSession(generation) || this.hooks.getPreviewUrl() !== null) {
      return;
    }

    if (timestamp - this.previousAnalysisTimestamp >= this.hooks.analysisIntervalMs) {
      const video = this.hooks.getVideo();
      if (
        video !== undefined &&
        video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
        video.videoWidth > 0 &&
        video.videoHeight > 0
      ) {
        try {
          this.previousAnalysisTimestamp = timestamp;
          this.hooks.analyzeFrame(video, timestamp);
        } catch (error) {
          this.lifecycle.cancelFrame();
          this.hooks.detector.close();
          if (this.lifecycle.isActive(generation)) {
            this.hooks.onAnalysisFailure(error);
          }
          return;
        }
      }
    }

    this.lifecycle.scheduleFrame(generation, (nextTimestamp) =>
      this.analyze(nextTimestamp, generation),
    );
  }

  private isCurrentSession(
    generation: number,
    stream = this.hooks.getStream(),
    video = this.hooks.getVideo(),
  ): boolean {
    return (
      this.lifecycle.isActive(generation) &&
      stream !== null &&
      video !== undefined &&
      this.hooks.getStream() === stream &&
      this.hooks.getVideo() === video &&
      video.srcObject === stream
    );
  }
}
