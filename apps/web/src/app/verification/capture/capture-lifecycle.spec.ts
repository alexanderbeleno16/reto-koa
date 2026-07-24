import {
  CaptureEncodingTimeoutError,
  CaptureLifecycleCancelledError,
  CaptureLifecycleController,
  resolveCaptureDimensions,
} from './capture-lifecycle';

describe('CaptureLifecycleController', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each([
    [
      { width: 1280, height: 720 },
      { width: 1280, height: 720 },
    ],
    [
      { width: 1920, height: 1080 },
      { width: 1920, height: 1080 },
    ],
    [
      { width: 3840, height: 2160 },
      { width: 1920, height: 1080 },
    ],
    [
      { width: 3000, height: 3000 },
      { width: 1080, height: 1080 },
    ],
  ])('bounds capture pixels while preserving aspect ratio', (source, expected) => {
    expect(resolveCaptureDimensions(source)).toEqual(expected);
  });

  it('invalidates stale generations and cancels the exact scheduled animation frame', () => {
    const requestFrame = vi.spyOn(globalThis, 'requestAnimationFrame').mockReturnValue(73);
    const cancelFrame = vi.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(() => {});
    const lifecycle = new CaptureLifecycleController();
    const firstGeneration = lifecycle.begin();
    const requestCountBeforeScheduling = requestFrame.mock.calls.length;
    const cancellationCountBeforeScheduling = cancelFrame.mock.calls.length;

    lifecycle.scheduleFrame(firstGeneration, vi.fn());
    const secondGeneration = lifecycle.begin();

    expect(requestFrame).toHaveBeenCalledTimes(requestCountBeforeScheduling + 1);
    expect(cancelFrame).toHaveBeenCalledTimes(cancellationCountBeforeScheduling + 1);
    expect(cancelFrame).toHaveBeenLastCalledWith(73);
    expect(lifecycle.isActive(firstGeneration)).toBe(false);
    expect(lifecycle.isActive(secondGeneration)).toBe(true);
  });

  it('rejects encoding when toBlob never calls back and ignores a stale late callback', async () => {
    vi.useFakeTimers();
    let callback: BlobCallback | null = null;
    const canvas = {
      toBlob: vi.fn((nextCallback: BlobCallback) => {
        callback = nextCallback;
      }),
    } as unknown as HTMLCanvasElement;
    const lifecycle = new CaptureLifecycleController();
    const generation = lifecycle.begin();

    const encoding = lifecycle.encodeCanvas(canvas, generation, 100);
    const outcome = expect(encoding).rejects.toBeInstanceOf(CaptureEncodingTimeoutError);
    await vi.advanceTimersByTimeAsync(100);
    await outcome;

    (callback as BlobCallback | null)?.(new Blob(['late'], { type: 'image/jpeg' }));
    await Promise.resolve();

    expect(lifecycle.isActive(generation)).toBe(true);
  });

  it('rejects synchronous canvas encoding failures', async () => {
    const failure = new Error('encoder unavailable');
    const canvas = {
      toBlob: vi.fn(() => {
        throw failure;
      }),
    } as unknown as HTMLCanvasElement;
    const lifecycle = new CaptureLifecycleController();
    const generation = lifecycle.begin();

    await expect(lifecycle.encodeCanvas(canvas, generation, 100)).rejects.toBe(failure);
  });

  it('actively rejects pending wrappers on generation reset and ignores late resolution', async () => {
    let resolveWork!: (value: string) => void;
    const work = new Promise<string>((resolve) => {
      resolveWork = resolve;
    });
    const lifecycle = new CaptureLifecycleController();
    const generation = lifecycle.begin();
    const bounded = lifecycle.withTimeout(work, generation, 1_000, () => new Error('timeout'));

    lifecycle.begin();

    await expect(bounded).rejects.toBeInstanceOf(CaptureLifecycleCancelledError);
    resolveWork('late');
    await Promise.resolve();
    expect(lifecycle.isActive(generation)).toBe(false);
  });

  it('actively rejects pending wrappers on destroy without late callback resurrection', async () => {
    let rejectWork!: (reason: unknown) => void;
    const work = new Promise<string>((_resolve, reject) => {
      rejectWork = reject;
    });
    const lifecycle = new CaptureLifecycleController();
    const generation = lifecycle.begin();
    const bounded = lifecycle.withTimeout(work, generation, 1_000, () => new Error('timeout'));

    lifecycle.destroy();

    await expect(bounded).rejects.toBeInstanceOf(CaptureLifecycleCancelledError);
    rejectWork(new Error('late'));
    await Promise.resolve();
  });
});
