import { WritableSignal } from '@angular/core';
import { CaptureEncodingTimeoutError, resolveCaptureDimensions } from './capture-lifecycle';

export const JPEG_CAPTURE_QUALITY = 0.9;

export interface CapturedImageSession {
  isActive(generation: number): boolean;
  resume(): Promise<void>;
  encodeCanvas(
    canvas: HTMLCanvasElement,
    generation: number,
    timeoutMilliseconds: number,
    type?: string,
    quality?: number,
  ): Promise<Blob | null>;
}

export type CapturedImageFailureKind =
  'context-unavailable' | 'encoding-timeout' | 'encoding-failed' | 'empty-blob' | 'preview-failed';

export interface CapturedImageFailure {
  readonly kind: CapturedImageFailureKind;
  readonly generation: number;
  readonly error?: unknown;
}

export interface CapturedImageState {
  readonly capturing: WritableSignal<boolean>;
  readonly previewUrl: WritableSignal<string | null>;
  readonly capturedBlob: WritableSignal<Blob | null>;
}

interface ObjectUrlApi {
  createObjectURL(blob: Blob): string;
  revokeObjectURL(url: string): void;
}

export interface CapturedImageControllerHooks {
  readonly document: Document;
  readonly session: CapturedImageSession;
  readonly state: CapturedImageState;
  readonly encodingTimeoutMs: number;
  readonly objectUrls?: ObjectUrlApi;
  isCaptureCurrent(): boolean;
  getVideo(): HTMLVideoElement | undefined;
  drawFrame(
    context: CanvasRenderingContext2D,
    canvas: HTMLCanvasElement,
    video: HTMLVideoElement,
  ): void;
  onFailure(failure: CapturedImageFailure): void;
  onPlaybackUnavailable(error: unknown): void;
  onPreviewReady(): void;
}

export class CapturedImageController {
  private readonly objectUrls: ObjectUrlApi;

  constructor(private readonly hooks: CapturedImageControllerHooks) {
    this.objectUrls = hooks.objectUrls ?? URL;
  }

  get capturing(): WritableSignal<boolean> {
    return this.hooks.state.capturing;
  }

  get previewUrl(): WritableSignal<string | null> {
    return this.hooks.state.previewUrl;
  }

  get capturedBlob(): WritableSignal<Blob | null> {
    return this.hooks.state.capturedBlob;
  }

  capture(video: HTMLVideoElement, generation: number): void {
    this.capturing.set(true);
    this.capturedBlob.set(null);

    try {
      const canvas = this.hooks.document.createElement('canvas');
      const captureSize = resolveCaptureDimensions({
        width: video.videoWidth,
        height: video.videoHeight,
      });
      canvas.width = captureSize.width;
      canvas.height = captureSize.height;
      const context = canvas.getContext('2d');
      if (context === null) {
        this.fail({ kind: 'context-unavailable', generation });
        return;
      }

      this.hooks.drawFrame(context, canvas, video);
      void this.hooks.session
        .encodeCanvas(
          canvas,
          generation,
          this.hooks.encodingTimeoutMs,
          'image/jpeg',
          JPEG_CAPTURE_QUALITY,
        )
        .then(
          (blob) => this.acceptEncodedBlob(blob, generation),
          (error: unknown) => this.handleEncodingFailure(error, generation),
        );
    } catch (error) {
      this.fail({ kind: 'encoding-failed', generation, error });
    }
  }

  clear(): void {
    this.clearPreview();
    this.capturing.set(false);
  }

  clearPreview(): void {
    const previewUrl = this.previewUrl();
    if (previewUrl !== null) {
      this.objectUrls.revokeObjectURL(previewUrl);
    }
    this.previewUrl.set(null);
    this.capturedBlob.set(null);
  }

  private acceptEncodedBlob(blob: Blob | null, generation: number): void {
    if (!this.isCurrent(generation)) {
      return;
    }

    this.capturing.set(false);
    if (blob === null) {
      this.fail({ kind: 'empty-blob', generation });
      return;
    }

    try {
      const previewUrl = this.objectUrls.createObjectURL(blob);
      this.clearPreview();
      this.capturedBlob.set(blob);
      this.previewUrl.set(previewUrl);
      this.hooks.onPreviewReady();
    } catch (error) {
      this.fail({ kind: 'preview-failed', generation, error });
    }
  }

  private handleEncodingFailure(error: unknown, generation: number): void {
    if (!this.hooks.session.isActive(generation)) {
      return;
    }

    this.fail({
      kind: error instanceof CaptureEncodingTimeoutError ? 'encoding-timeout' : 'encoding-failed',
      generation,
      error,
    });
  }

  private fail(failure: CapturedImageFailure): void {
    if (!this.hooks.session.isActive(failure.generation)) {
      return;
    }

    this.capturing.set(false);
    this.capturedBlob.set(null);
    this.hooks.onFailure(failure);
    if (this.hooks.getVideo() === undefined) {
      this.hooks.onPlaybackUnavailable(new Error('Camera video is unavailable.'));
      return;
    }

    void this.hooks.session.resume();
  }

  private isCurrent(generation: number): boolean {
    return this.hooks.session.isActive(generation) && this.hooks.isCaptureCurrent();
  }
}
