import {
  CapturePlaybackTimeoutError,
  LiveCaptureSessionController,
  LiveCaptureSessionHooks,
} from './live-capture-session';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

describe('LiveCaptureSessionController', () => {
  let stream: MediaStream | null;
  let previewUrl: string | null;
  let video: HTMLVideoElement;
  let hooks: LiveCaptureSessionHooks;
  let detector: {
    initialize: ReturnType<typeof vi.fn<() => Promise<boolean>>>;
    close: ReturnType<typeof vi.fn<() => void>>;
  };

  beforeEach(() => {
    stream = {} as MediaStream;
    previewUrl = null;
    video = {
      srcObject: stream,
      readyState: HTMLMediaElement.HAVE_CURRENT_DATA,
      videoWidth: 640,
      videoHeight: 480,
      play: vi.fn().mockResolvedValue(undefined),
      pause: vi.fn(),
    } as unknown as HTMLVideoElement;
    detector = {
      initialize: vi.fn<() => Promise<boolean>>().mockResolvedValue(true),
      close: vi.fn<() => void>(),
    };
    hooks = {
      detector,
      playbackTimeoutMs: 100,
      initializationTimeoutMs: 100,
      analysisIntervalMs: 125,
      getStream: () => stream,
      getVideo: () => video,
      getPreviewUrl: () => previewUrl,
      onPreparing: vi.fn(),
      onReady: vi.fn(),
      onReset: vi.fn(),
      onPlaybackFailure: vi.fn(),
      onInitializationFailure: vi.fn(),
      onAnalysisFailure: vi.fn(),
      analyzeFrame: vi.fn(),
    };
    vi.spyOn(globalThis, 'requestAnimationFrame').mockReturnValue(73);
    vi.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('times out never-settling initial playback and ignores its late resolution', async () => {
    vi.useFakeTimers();
    const playback = deferred<void>();
    vi.mocked(video.play).mockReturnValue(playback.promise);
    const session = new LiveCaptureSessionController(hooks);

    const initialization = session.startInitial();
    await vi.advanceTimersByTimeAsync(100);
    await initialization;

    expect(hooks.onPlaybackFailure).toHaveBeenCalledWith(expect.any(CapturePlaybackTimeoutError));
    expect(detector.initialize).not.toHaveBeenCalled();
    expect(hooks.onReady).not.toHaveBeenCalled();

    playback.resolve();
    await Promise.resolve();

    expect(detector.initialize).not.toHaveBeenCalled();
    expect(hooks.onReady).not.toHaveBeenCalled();
  });

  it('settles stale playback on reset without mutating guidance or initializing a detector', async () => {
    const playback = deferred<void>();
    vi.mocked(video.play).mockReturnValue(playback.promise);
    const session = new LiveCaptureSessionController(hooks);

    const initialization = session.startInitial();
    session.reset();
    await initialization;
    playback.resolve();
    await Promise.resolve();

    expect(hooks.onReset).toHaveBeenCalledOnce();
    expect(detector.initialize).not.toHaveBeenCalled();
    expect(hooks.onPlaybackFailure).not.toHaveBeenCalled();
    expect(hooks.onReady).not.toHaveBeenCalled();
  });

  it('bounds the shared resume path used by retake and capture recovery', async () => {
    vi.useFakeTimers();
    const playback = deferred<void>();
    vi.mocked(video.play).mockReturnValue(playback.promise);
    const session = new LiveCaptureSessionController(hooks);

    const resumed = session.resume();
    await vi.advanceTimersByTimeAsync(100);
    await resumed;

    expect(hooks.onPlaybackFailure).toHaveBeenCalledWith(expect.any(CapturePlaybackTimeoutError));
    expect(detector.initialize).not.toHaveBeenCalled();
    expect(hooks.onReady).not.toHaveBeenCalled();

    playback.resolve();
    await vi.advanceTimersByTimeAsync(0);

    expect(hooks.onReady).not.toHaveBeenCalled();
  });

  it('settles playback on destroy without surfacing cancellation or late readiness', async () => {
    const playback = deferred<void>();
    vi.mocked(video.play).mockReturnValue(playback.promise);
    const session = new LiveCaptureSessionController(hooks);

    const resumed = session.resume();
    session.destroy();
    await resumed;
    playback.resolve();
    await Promise.resolve();

    expect(hooks.onPlaybackFailure).not.toHaveBeenCalled();
    expect(hooks.onReady).not.toHaveBeenCalled();
    expect(detector.close).toHaveBeenCalledOnce();
  });

  it('initializes after proven playback and owns the scheduled analysis loop', async () => {
    let frameCallback: FrameRequestCallback | null = null;
    vi.mocked(requestAnimationFrame).mockImplementation((callback) => {
      frameCallback = callback;
      return 73;
    });
    const session = new LiveCaptureSessionController(hooks);

    await session.startInitial();
    (frameCallback as FrameRequestCallback | null)?.(125);

    expect(hooks.onPreparing).toHaveBeenCalledOnce();
    expect(detector.initialize).toHaveBeenCalledOnce();
    expect(hooks.onReady).toHaveBeenCalledOnce();
    expect(hooks.analyzeFrame).toHaveBeenCalledWith(video, 125);
  });

  it('routes scheduled analysis failures to visible recovery and closes the detector', async () => {
    let frameCallback: FrameRequestCallback | null = null;
    const requestFrame = vi.mocked(requestAnimationFrame);
    requestFrame.mockImplementation((callback) => {
      frameCallback = callback;
      return 73;
    });
    vi.mocked(hooks.analyzeFrame).mockImplementation(() => {
      throw new Error('frame failed');
    });
    const session = new LiveCaptureSessionController(hooks);

    await session.startInitial();
    const scheduledCountBeforeFailure = requestFrame.mock.calls.length;
    const scheduledFrameId = requestFrame.mock.results.at(-1)?.value;
    (frameCallback as FrameRequestCallback | null)?.(125);

    expect(hooks.onAnalysisFailure).toHaveBeenCalledWith(expect.any(Error));
    expect(detector.close).toHaveBeenCalledOnce();
    expect(scheduledFrameId).toBe(73);
    expect(requestFrame).toHaveBeenCalledTimes(scheduledCountBeforeFailure);
  });
});
