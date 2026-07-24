import { signal } from '@angular/core';
import {
  CaptureInteractionController,
  CaptureInteractionControllerHooks,
} from './capture-interaction-controller';

interface Harness {
  readonly controller: CaptureInteractionController;
  readonly hooks: CaptureInteractionControllerHooks;
  readonly stream: MediaStream;
  readonly video: HTMLVideoElement;
  readonly state: CaptureInteractionControllerHooks['state'];
  readonly session: {
    readonly startInitial: ReturnType<typeof vi.fn>;
    readonly retry: ReturnType<typeof vi.fn>;
    readonly resume: ReturnType<typeof vi.fn>;
    readonly beginWork: ReturnType<typeof vi.fn>;
  };
  readonly capturedImage: {
    readonly capture: ReturnType<typeof vi.fn>;
    readonly clearPreview: ReturnType<typeof vi.fn>;
  };
}

function createHarness(overrides: Partial<CaptureInteractionControllerHooks> = {}): Harness {
  const stream = {} as MediaStream;
  const video = {
    srcObject: stream,
    videoWidth: 640,
    videoHeight: 480,
    pause: vi.fn(),
  } as unknown as HTMLVideoElement;
  const state = {
    captureReady: signal(true),
    capturing: signal(false),
    previewUrl: signal<string | null>(null),
    capturedBlob: signal<Blob | null>(null),
    rejectionVisible: signal(false),
    technicalFailure: signal<string | null>(null),
    playbackFailure: signal(false),
  };
  const session = {
    startInitial: vi.fn(() => Promise.resolve()),
    retry: vi.fn(() => Promise.resolve()),
    resume: vi.fn(() => Promise.resolve()),
    beginWork: vi.fn(() => 7),
  };
  const capturedImage = {
    capture: vi.fn(),
    clearPreview: vi.fn(),
  };
  const hooks: CaptureInteractionControllerHooks = {
    session,
    capturedImage,
    state,
    getStream: () => stream,
    getVideo: () => video,
    canRetake: () => true,
    isGuidanceAccepted: () => true,
    resetForRetry: vi.fn(),
    resetForRetake: vi.fn(),
    onFrameUnavailable: vi.fn(),
    focusRejection: vi.fn(),
    requestCaptureFocus: vi.fn(),
    requestCameraFocus: vi.fn(),
    onCameraNotReady: vi.fn(),
    acceptBlob: vi.fn(),
    ...overrides,
  };

  return {
    controller: new CaptureInteractionController(hooks),
    hooks,
    stream,
    video,
    state,
    session,
    capturedImage,
  };
}

describe('CaptureInteractionController', () => {
  it('starts initial capture only for the currently bound stream and video', async () => {
    const valid = createHarness();
    await valid.controller.videoReady();
    expect(valid.session.startInitial).toHaveBeenCalledOnce();

    const missingStream = createHarness({ getStream: () => null });
    const missingVideo = createHarness({ getVideo: () => undefined });
    const staleVideo = createHarness({
      getVideo: () => ({ srcObject: {} }) as HTMLVideoElement,
    });

    await missingStream.controller.videoReady();
    await missingVideo.controller.videoReady();
    await staleVideo.controller.videoReady();

    expect(missingStream.session.startInitial).not.toHaveBeenCalled();
    expect(missingVideo.session.startInitial).not.toHaveBeenCalled();
    expect(staleVideo.session.startInitial).not.toHaveBeenCalled();
  });

  it('rejects invalid guidance and reports unavailable frames without starting capture', async () => {
    const focusRejection = vi.fn();
    const invalidGuidance = createHarness({
      isGuidanceAccepted: () => false,
      focusRejection,
    });

    invalidGuidance.controller.capture();
    await Promise.resolve();

    expect(invalidGuidance.state.rejectionVisible()).toBe(true);
    expect(focusRejection).toHaveBeenCalledOnce();
    expect(invalidGuidance.session.beginWork).not.toHaveBeenCalled();

    const onFrameUnavailable = vi.fn();
    const unavailableFrame = createHarness({
      getVideo: () =>
        ({ videoWidth: 0, videoHeight: 480, pause: vi.fn() }) as unknown as HTMLVideoElement,
      onFrameUnavailable,
    });

    unavailableFrame.controller.capture();

    expect(onFrameUnavailable).toHaveBeenCalledOnce();
    expect(unavailableFrame.session.beginWork).not.toHaveBeenCalled();
  });

  it('does nothing when capture is disabled or already has a preview', () => {
    const disabled = createHarness();
    disabled.state.captureReady.set(false);
    disabled.controller.capture();

    const previewed = createHarness();
    previewed.state.previewUrl.set('blob:preview');
    previewed.controller.capture();

    expect(disabled.session.beginWork).not.toHaveBeenCalled();
    expect(previewed.session.beginWork).not.toHaveBeenCalled();
  });

  it('starts validated capture in the established session and video order', () => {
    const events: string[] = [];
    const harness = createHarness({
      session: {
        startInitial: vi.fn(() => Promise.resolve()),
        retry: vi.fn(() => Promise.resolve()),
        resume: vi.fn(() => Promise.resolve()),
        beginWork: vi.fn(() => {
          events.push('begin');
          return 17;
        }),
      },
      getVideo: () =>
        ({
          videoWidth: 640,
          videoHeight: 480,
          pause: vi.fn(() => events.push('pause')),
        }) as unknown as HTMLVideoElement,
      capturedImage: {
        clearPreview: vi.fn(),
        capture: vi.fn(() => events.push('capture')),
      },
    });

    harness.controller.capture();

    expect(events).toEqual(['begin', 'pause', 'capture']);
    expect(harness.state.captureReady()).toBe(false);
  });

  it('resets recoverable state before retrying guidance', () => {
    const events: string[] = [];
    const harness = createHarness({
      resetForRetry: vi.fn(() => events.push('reset')),
      session: {
        startInitial: vi.fn(() => Promise.resolve()),
        retry: vi.fn(() => {
          events.push('retry');
          return Promise.resolve();
        }),
        resume: vi.fn(() => Promise.resolve()),
        beginWork: vi.fn(() => 7),
      },
    });
    harness.state.rejectionVisible.set(true);
    harness.state.technicalFailure.set('failure');
    harness.state.playbackFailure.set(true);

    harness.controller.retryGuidance();

    expect(harness.state.rejectionVisible()).toBe(false);
    expect(harness.state.technicalFailure()).toBeNull();
    expect(harness.state.playbackFailure()).toBe(false);
    expect(events).toEqual(['reset', 'retry']);

    const unavailable = createHarness({ getStream: () => null });
    unavailable.controller.retryGuidance();
    expect(unavailable.session.retry).not.toHaveBeenCalled();
  });

  it('focuses capture only after retake resumes into ready state', async () => {
    let resolveResume!: () => void;
    const resume = new Promise<void>((resolve) => {
      resolveResume = resolve;
    });
    const requestCaptureFocus = vi.fn();
    const resetForRetake = vi.fn();
    const harness = createHarness({
      session: {
        startInitial: vi.fn(() => Promise.resolve()),
        retry: vi.fn(() => Promise.resolve()),
        resume: vi.fn(() => resume),
        beginWork: vi.fn(() => 7),
      },
      requestCaptureFocus,
      resetForRetake,
    });
    harness.state.previewUrl.set('blob:preview');
    harness.state.capturedBlob.set(new Blob(['capture']));
    harness.state.capturing.set(true);
    harness.state.rejectionVisible.set(true);
    harness.state.technicalFailure.set('failure');
    harness.state.playbackFailure.set(true);

    harness.controller.retake();

    expect(harness.capturedImage.clearPreview).toHaveBeenCalledOnce();
    expect(harness.state.captureReady()).toBe(false);
    expect(harness.state.capturing()).toBe(false);
    expect(harness.state.rejectionVisible()).toBe(false);
    expect(harness.state.technicalFailure()).toBeNull();
    expect(harness.state.playbackFailure()).toBe(false);
    expect(resetForRetake).toHaveBeenCalledOnce();
    expect(requestCaptureFocus).not.toHaveBeenCalled();

    harness.state.captureReady.set(true);
    resolveResume();
    await resume;
    await Promise.resolve();

    expect(requestCaptureFocus).toHaveBeenCalledOnce();
  });

  it('does not focus after stale or failed retake readiness', async () => {
    const requestCaptureFocus = vi.fn();
    const failedReadiness = createHarness({ requestCaptureFocus });

    failedReadiness.controller.retake();
    await Promise.resolve();

    expect(requestCaptureFocus).not.toHaveBeenCalled();

    const staleReadiness = createHarness({
      canRetake: () => false,
      requestCaptureFocus,
    });
    staleReadiness.controller.retake();

    expect(staleReadiness.capturedImage.clearPreview).not.toHaveBeenCalled();
    expect(staleReadiness.session.resume).not.toHaveBeenCalled();
    expect(requestCaptureFocus).not.toHaveBeenCalled();
  });

  it('accepts only a captured blob with an owned preview', () => {
    const acceptBlob = vi.fn();
    const harness = createHarness({ acceptBlob });
    const blob = new Blob(['capture']);

    harness.state.capturedBlob.set(blob);
    harness.controller.accept();
    expect(acceptBlob).not.toHaveBeenCalled();

    harness.state.capturedBlob.set(null);
    harness.state.previewUrl.set('blob:preview');
    harness.controller.accept();
    expect(acceptBlob).not.toHaveBeenCalled();

    harness.state.capturedBlob.set(blob);
    harness.controller.accept();
    expect(acceptBlob).toHaveBeenCalledWith(blob);
  });

  it('applies rejection and both technical dismissal branches', () => {
    const requestCaptureFocus = vi.fn();
    const requestCameraFocus = vi.fn();
    const onCameraNotReady = vi.fn();
    const ready = createHarness({
      requestCaptureFocus,
      requestCameraFocus,
      onCameraNotReady,
    });
    ready.state.rejectionVisible.set(true);
    ready.state.technicalFailure.set('failure');

    ready.controller.dismissRejection();
    ready.controller.dismissTechnicalFailure();

    expect(ready.state.rejectionVisible()).toBe(false);
    expect(ready.state.technicalFailure()).toBeNull();
    expect(requestCaptureFocus).toHaveBeenCalledTimes(2);
    expect(onCameraNotReady).not.toHaveBeenCalled();
    expect(requestCameraFocus).not.toHaveBeenCalled();

    const notReady = createHarness({
      requestCaptureFocus,
      requestCameraFocus,
      onCameraNotReady,
    });
    notReady.state.captureReady.set(false);
    notReady.state.technicalFailure.set('failure');

    notReady.controller.dismissTechnicalFailure();

    expect(notReady.state.technicalFailure()).toBeNull();
    expect(notReady.state.playbackFailure()).toBe(true);
    expect(onCameraNotReady).toHaveBeenCalledOnce();
    expect(requestCameraFocus).toHaveBeenCalledOnce();
  });
});
