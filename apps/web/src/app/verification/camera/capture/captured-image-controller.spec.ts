import { signal } from '@angular/core';
import { CaptureEncodingTimeoutError } from './capture-lifecycle';
import {
  CapturedImageController,
  CapturedImageControllerHooks,
  CapturedImageFailure,
} from './captured-image-controller';

interface ControllerHarness {
  readonly controller: CapturedImageController;
  readonly canvas: HTMLCanvasElement;
  readonly context: CanvasRenderingContext2D;
  readonly session: {
    readonly isActive: ReturnType<typeof vi.fn>;
    readonly encodeCanvas: ReturnType<typeof vi.fn>;
    readonly resume: ReturnType<typeof vi.fn>;
  };
  readonly objectUrls: {
    readonly createObjectURL: ReturnType<typeof vi.fn>;
    readonly revokeObjectURL: ReturnType<typeof vi.fn>;
  };
  readonly drawFrame: ReturnType<typeof vi.fn>;
  readonly onFailure: ReturnType<typeof vi.fn>;
  readonly onPlaybackUnavailable: ReturnType<typeof vi.fn>;
  readonly onPreviewReady: ReturnType<typeof vi.fn>;
}

function createHarness(overrides: Partial<CapturedImageControllerHooks> = {}): ControllerHarness {
  const context = {
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
  const canvas = {
    width: 0,
    height: 0,
    getContext: vi.fn(() => context),
  } as unknown as HTMLCanvasElement;
  const session = {
    isActive: vi.fn(() => true),
    encodeCanvas: vi.fn(() => Promise.resolve(new Blob(['capture'], { type: 'image/jpeg' }))),
    resume: vi.fn(() => Promise.resolve()),
  };
  const objectUrls = {
    createObjectURL: vi.fn(() => 'blob:capture'),
    revokeObjectURL: vi.fn(),
  };
  const drawFrame = vi.fn();
  const onFailure = vi.fn();
  const onPlaybackUnavailable = vi.fn();
  const onPreviewReady = vi.fn();
  const hooks: CapturedImageControllerHooks = {
    document: {
      createElement: vi.fn(() => canvas),
    } as unknown as Document,
    session,
    state: {
      capturing: signal(false),
      previewUrl: signal<string | null>(null),
      capturedBlob: signal<Blob | null>(null),
    },
    encodingTimeoutMs: 4_000,
    isCaptureCurrent: () => true,
    getVideo: () => video(),
    drawFrame,
    onFailure,
    onPlaybackUnavailable,
    onPreviewReady,
    objectUrls,
    ...overrides,
  };

  return {
    controller: new CapturedImageController(hooks),
    canvas,
    context,
    session,
    objectUrls,
    drawFrame,
    onFailure,
    onPlaybackUnavailable,
    onPreviewReady,
  };
}

function video(width = 1_280, height = 720): HTMLVideoElement {
  return {
    videoWidth: width,
    videoHeight: height,
  } as HTMLVideoElement;
}

describe('CapturedImageController', () => {
  it('encodes the rendered frame and publishes one owned preview', async () => {
    const harness = createHarness();

    harness.controller.capture(video(), 7);
    expect(harness.controller.capturing()).toBe(true);

    await vi.waitFor(() => expect(harness.controller.previewUrl()).toBe('blob:capture'));

    expect(harness.canvas.width).toBe(1_280);
    expect(harness.canvas.height).toBe(720);
    expect(harness.drawFrame).toHaveBeenCalledWith(
      harness.context,
      harness.canvas,
      expect.objectContaining({ videoWidth: 1_280, videoHeight: 720 }),
    );
    expect(harness.session.encodeCanvas).toHaveBeenCalledWith(
      harness.canvas,
      7,
      4_000,
      'image/jpeg',
      0.9,
    );
    expect(harness.controller.capturedBlob()).toBeInstanceOf(Blob);
    expect(harness.controller.capturing()).toBe(false);
    expect(harness.onPreviewReady).toHaveBeenCalledOnce();
    expect(harness.onFailure).not.toHaveBeenCalled();
  });

  it('classifies a missing canvas context without leaving capture pending', () => {
    const failure = vi.fn();
    const harness = createHarness({
      document: {
        createElement: vi.fn(() => ({
          width: 0,
          height: 0,
          getContext: () => null,
        })),
      } as unknown as Document,
      onFailure: failure,
    });

    harness.controller.capture(video(), 3);

    expect(harness.controller.capturing()).toBe(false);
    expect(failure).toHaveBeenCalledWith({
      kind: 'context-unavailable',
      generation: 3,
    } satisfies CapturedImageFailure);
    expect(harness.session.encodeCanvas).not.toHaveBeenCalled();
    expect(harness.session.resume).toHaveBeenCalledOnce();
  });

  it('distinguishes encoding timeouts from other capture failures', async () => {
    const timeout = new CaptureEncodingTimeoutError();
    const failure = vi.fn();
    const harness = createHarness({
      session: {
        isActive: vi.fn(() => true),
        encodeCanvas: vi.fn(() => Promise.reject(timeout)),
        resume: vi.fn(() => Promise.resolve()),
      },
      onFailure: failure,
    });

    harness.controller.capture(video(), 11);

    await vi.waitFor(() =>
      expect(failure).toHaveBeenCalledWith({
        kind: 'encoding-timeout',
        generation: 11,
        error: timeout,
      } satisfies CapturedImageFailure),
    );
    expect(harness.controller.capturing()).toBe(false);
  });

  it('ignores a late encoded result after its session is no longer current', async () => {
    let resolveEncoding!: (blob: Blob | null) => void;
    const harness = createHarness({
      session: {
        isActive: vi.fn(() => false),
        encodeCanvas: vi.fn(
          () =>
            new Promise<Blob | null>((resolve) => {
              resolveEncoding = resolve;
            }),
        ),
        resume: vi.fn(() => Promise.resolve()),
      },
    });

    harness.controller.capture(video(), 5);
    resolveEncoding(new Blob(['late']));
    await Promise.resolve();
    await Promise.resolve();

    expect(harness.controller.previewUrl()).toBeNull();
    expect(harness.objectUrls.createObjectURL).not.toHaveBeenCalled();
    expect(harness.onPreviewReady).not.toHaveBeenCalled();
    expect(harness.onFailure).not.toHaveBeenCalled();
  });

  it('classifies empty captures and object URL failures separately', async () => {
    const emptyFailure = vi.fn();
    const empty = createHarness({
      session: {
        isActive: vi.fn(() => true),
        encodeCanvas: vi.fn(() => Promise.resolve(null)),
        resume: vi.fn(() => Promise.resolve()),
      },
      onFailure: emptyFailure,
    });

    empty.controller.capture(video(), 13);
    await vi.waitFor(() =>
      expect(emptyFailure).toHaveBeenCalledWith({
        kind: 'empty-blob',
        generation: 13,
      } satisfies CapturedImageFailure),
    );

    const previewError = new Error('Object URL unavailable');
    const previewFailure = vi.fn();
    const preview = createHarness({
      objectUrls: {
        createObjectURL: vi.fn(() => {
          throw previewError;
        }),
        revokeObjectURL: vi.fn(),
      },
      onFailure: previewFailure,
    });

    preview.controller.capture(video(), 14);
    await vi.waitFor(() =>
      expect(previewFailure).toHaveBeenCalledWith({
        kind: 'preview-failed',
        generation: 14,
        error: previewError,
      } satisfies CapturedImageFailure),
    );
    expect(preview.controller.capturedBlob()).toBeNull();
    expect(preview.controller.previewUrl()).toBeNull();
  });

  it('revokes its owned object URL when cleared', async () => {
    const harness = createHarness();
    harness.controller.capture(video(), 17);
    await vi.waitFor(() => expect(harness.controller.previewUrl()).toBe('blob:capture'));

    harness.controller.clear();

    expect(harness.objectUrls.revokeObjectURL).toHaveBeenCalledWith('blob:capture');
    expect(harness.controller.previewUrl()).toBeNull();
    expect(harness.controller.capturedBlob()).toBeNull();
    expect(harness.controller.capturing()).toBe(false);
  });

  it('reports an unavailable recovery video instead of resuming', () => {
    const playbackUnavailable = vi.fn();
    const harness = createHarness({
      document: {
        createElement: vi.fn(() => ({
          width: 0,
          height: 0,
          getContext: () => null,
        })),
      } as unknown as Document,
      getVideo: () => undefined,
      onPlaybackUnavailable: playbackUnavailable,
    });

    harness.controller.capture(video(), 19);

    expect(playbackUnavailable).toHaveBeenCalledWith(expect.any(Error));
    expect(harness.session.resume).not.toHaveBeenCalled();
  });
});
