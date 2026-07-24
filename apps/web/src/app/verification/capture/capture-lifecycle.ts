import { InjectionToken } from '@angular/core';

const MAX_CAPTURE_WIDTH = 1920;
const MAX_CAPTURE_HEIGHT = 1080;
const MAX_CAPTURE_PIXELS = MAX_CAPTURE_WIDTH * MAX_CAPTURE_HEIGHT;
const DEFAULT_CAPTURE_ENCODING_TIMEOUT_MS = 4_000;
const DEFAULT_CAPTURE_PLAYBACK_TIMEOUT_MS = 4_000;

export const CAPTURE_ENCODING_TIMEOUT_MS = new InjectionToken<number>(
  'Capture encoding timeout in milliseconds',
  { factory: () => DEFAULT_CAPTURE_ENCODING_TIMEOUT_MS },
);

export const CAPTURE_PLAYBACK_TIMEOUT_MS = new InjectionToken<number>(
  'Capture playback timeout in milliseconds',
  { factory: () => DEFAULT_CAPTURE_PLAYBACK_TIMEOUT_MS },
);

export class CaptureEncodingTimeoutError extends Error {
  constructor() {
    super('Canvas encoding timed out.');
  }
}

export class CaptureLifecycleCancelledError extends Error {
  constructor(readonly generation: number) {
    super('Capture lifecycle work was cancelled.');
  }
}

export interface CaptureDimensions {
  readonly width: number;
  readonly height: number;
}

export function resolveCaptureDimensions(source: CaptureDimensions): CaptureDimensions {
  const widthScale = MAX_CAPTURE_WIDTH / source.width;
  const heightScale = MAX_CAPTURE_HEIGHT / source.height;
  const pixelScale = Math.sqrt(MAX_CAPTURE_PIXELS / (source.width * source.height));
  const scale = Math.min(1, widthScale, heightScale, pixelScale);

  return {
    width: Math.max(1, Math.round(source.width * scale)),
    height: Math.max(1, Math.round(source.height * scale)),
  };
}

export class CaptureLifecycleController {
  private generation = 0;
  private destroyed = false;
  private animationFrameId: number | null = null;
  private readonly pendingWork = new Map<symbol, () => void>();

  begin(): number {
    this.generation += 1;
    this.cancelPendingWork();
    return this.generation;
  }

  isActive(generation: number): boolean {
    return !this.destroyed && this.generation === generation;
  }

  withTimeout<T>(
    work: Promise<T>,
    generation: number,
    timeoutMilliseconds: number,
    createTimeoutError: () => Error,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const workId = Symbol('capture-work');
      let settled = false;
      const settle = (complete: () => void): void => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timeoutId);
        this.pendingWork.delete(workId);
        complete();
      };
      const timeoutId = setTimeout(() => {
        settle(() => reject(createTimeoutError()));
      }, timeoutMilliseconds);
      this.pendingWork.set(workId, () =>
        settle(() => reject(new CaptureLifecycleCancelledError(generation))),
      );

      void work.then(
        (value) => settle(() => resolve(value)),
        (error: unknown) => settle(() => reject(error)),
      );
    });
  }

  encodeCanvas(
    canvas: HTMLCanvasElement,
    generation: number,
    timeoutMilliseconds: number,
    type = 'image/jpeg',
    quality = 0.9,
  ): Promise<Blob | null> {
    const encoding = new Promise<Blob | null>((resolve, reject) => {
      try {
        canvas.toBlob(resolve, type, quality);
      } catch (error) {
        reject(error);
      }
    });

    return this.withTimeout(
      encoding,
      generation,
      timeoutMilliseconds,
      () => new CaptureEncodingTimeoutError(),
    );
  }

  scheduleFrame(generation: number, callback: FrameRequestCallback): void {
    if (!this.isActive(generation)) {
      return;
    }

    this.cancelFrame();
    this.animationFrameId = requestAnimationFrame((timestamp) => {
      this.animationFrameId = null;
      if (this.isActive(generation)) {
        callback(timestamp);
      }
    });
  }

  cancelFrame(): void {
    if (this.animationFrameId === null) {
      return;
    }

    cancelAnimationFrame(this.animationFrameId);
    this.animationFrameId = null;
  }

  destroy(): void {
    this.destroyed = true;
    this.generation += 1;
    this.cancelPendingWork();
  }

  private cancelPendingWork(): void {
    this.cancelFrame();
    for (const cancel of [...this.pendingWork.values()]) {
      cancel();
    }
    this.pendingWork.clear();
  }
}
