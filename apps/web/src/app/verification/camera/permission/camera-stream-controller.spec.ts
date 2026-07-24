import {
  CameraStreamController,
  CameraStreamControllerCallbacks,
} from './camera-stream-controller';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function createStream(trackCount = 1) {
  const listeners = new Map<MediaStreamTrack, EventListener | null>();
  const tracks = Array.from({ length: trackCount }, () => {
    const track = {
      stop: vi.fn(),
      addEventListener: vi.fn((_type: 'ended', listener: EventListener) => {
        listeners.set(track as unknown as MediaStreamTrack, listener);
      }),
      removeEventListener: vi.fn((_type: 'ended', listener: EventListener) => {
        if (listeners.get(track as unknown as MediaStreamTrack) === listener) {
          listeners.set(track as unknown as MediaStreamTrack, null);
        }
      }),
    } as unknown as MediaStreamTrack;
    listeners.set(track, null);
    return track;
  });
  const stream = {
    getTracks: () => tracks,
  } as unknown as MediaStream;

  return {
    stream,
    tracks,
    end(trackIndex = 0) {
      listeners.get(tracks[trackIndex])?.(new Event('ended'));
    },
  };
}

function callbacks(): CameraStreamControllerCallbacks {
  return {
    onRequestStarted: vi.fn(),
    onStreamChanged: vi.fn(),
    onAcquired: vi.fn(),
    onAcquisitionFailure: vi.fn(),
    onRequestTimeout: vi.fn(),
    onDiscardedRequestSettled: vi.fn(),
    onTrackEnded: vi.fn(),
  };
}

describe('CameraStreamController', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('coalesces an active request and preserves exact camera constraints', async () => {
    const request = deferred<MediaStream>();
    const getUserMedia = vi.fn().mockReturnValue(request.promise);
    const controllerCallbacks = callbacks();
    const controller = new CameraStreamController({ getUserMedia }, 1_000, controllerCallbacks);

    const first = controller.request('environment');
    const second = controller.request('user');

    expect(first).toBe(second);
    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(getUserMedia).toHaveBeenCalledWith({
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1920 },
        height: { ideal: 1080 },
      },
      audio: false,
    });
    expect(controllerCallbacks.onRequestStarted).toHaveBeenCalledOnce();

    const acquired = createStream();
    request.resolve(acquired.stream);
    await first;

    expect(controllerCallbacks.onStreamChanged).toHaveBeenCalledWith(acquired.stream);
    expect(controllerCallbacks.onAcquired).toHaveBeenCalledOnce();
  });

  it('replaces the retained stream without leaking tracks or listeners', async () => {
    const first = createStream();
    const second = createStream();
    const getUserMedia = vi
      .fn()
      .mockResolvedValueOnce(first.stream)
      .mockResolvedValueOnce(second.stream);
    const controllerCallbacks = callbacks();
    const controller = new CameraStreamController({ getUserMedia }, 1_000, controllerCallbacks);

    await controller.request('user');
    await controller.request('user');

    expect(first.tracks[0].removeEventListener).toHaveBeenCalledWith('ended', expect.any(Function));
    expect(first.tracks[0].stop).toHaveBeenCalledOnce();
    expect(second.tracks[0].stop).not.toHaveBeenCalled();
    expect(controllerCallbacks.onStreamChanged).toHaveBeenLastCalledWith(second.stream);
  });

  it('times out bounded work and disposes a late native stream', async () => {
    vi.useFakeTimers();
    const request = deferred<MediaStream>();
    const controllerCallbacks = callbacks();
    const controller = new CameraStreamController(
      { getUserMedia: vi.fn().mockReturnValue(request.promise) },
      100,
      controllerCallbacks,
    );

    const acquisition = controller.request('user');
    await vi.advanceTimersByTimeAsync(100);
    await acquisition;

    expect(controllerCallbacks.onRequestTimeout).toHaveBeenCalledOnce();

    const late = createStream();
    request.resolve(late.stream);
    await Promise.resolve();

    expect(late.tracks[0].stop).toHaveBeenCalledOnce();
    expect(controllerCallbacks.onDiscardedRequestSettled).toHaveBeenCalledOnce();
    expect(controllerCallbacks.onAcquired).not.toHaveBeenCalled();
  });

  it('coalesces retries until the timed-out native request settles', async () => {
    vi.useFakeTimers();
    const firstRequest = deferred<MediaStream>();
    const recovered = createStream();
    const getUserMedia = vi
      .fn()
      .mockReturnValueOnce(firstRequest.promise)
      .mockResolvedValueOnce(recovered.stream);
    const controllerCallbacks = callbacks();
    const controller = new CameraStreamController({ getUserMedia }, 100, controllerCallbacks);

    const timedOut = controller.request('user');
    await vi.advanceTimersByTimeAsync(100);
    await timedOut;
    const retry = controller.request('environment');

    expect(getUserMedia).toHaveBeenCalledOnce();

    const late = createStream();
    firstRequest.resolve(late.stream);
    await retry;

    expect(late.tracks[0].stop).toHaveBeenCalledOnce();
    expect(controllerCallbacks.onDiscardedRequestSettled).toHaveBeenCalledOnce();

    await controller.request('environment');

    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(controllerCallbacks.onStreamChanged).toHaveBeenLastCalledWith(recovered.stream);
  });

  it('forwards acquisition failures and permits a fresh request', async () => {
    const failure = new DOMException('Camera blocked', 'NotAllowedError');
    const recovered = createStream();
    const getUserMedia = vi
      .fn()
      .mockRejectedValueOnce(failure)
      .mockResolvedValueOnce(recovered.stream);
    const controllerCallbacks = callbacks();
    const controller = new CameraStreamController({ getUserMedia }, 1_000, controllerCallbacks);

    await controller.request('user');
    await controller.request('user');

    expect(controllerCallbacks.onAcquisitionFailure).toHaveBeenCalledWith(failure);
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(controllerCallbacks.onStreamChanged).toHaveBeenLastCalledWith(recovered.stream);
  });

  it('cleans an ended stream and supports reacquisition', async () => {
    const interrupted = createStream();
    const recovered = createStream();
    const getUserMedia = vi
      .fn()
      .mockResolvedValueOnce(interrupted.stream)
      .mockResolvedValueOnce(recovered.stream);
    const controllerCallbacks = callbacks();
    const controller = new CameraStreamController({ getUserMedia }, 1_000, controllerCallbacks);
    await controller.request('user');

    interrupted.end();
    await controller.request('user');

    expect(interrupted.tracks[0].removeEventListener).toHaveBeenCalledWith(
      'ended',
      expect.any(Function),
    );
    expect(interrupted.tracks[0].stop).toHaveBeenCalledOnce();
    expect(controllerCallbacks.onStreamChanged).toHaveBeenCalledWith(null);
    expect(controllerCallbacks.onTrackEnded).toHaveBeenCalledOnce();
    expect(controllerCallbacks.onStreamChanged).toHaveBeenLastCalledWith(recovered.stream);
  });

  it('releases all tracks and disposes native work after destroy', async () => {
    const active = createStream(2);
    const pending = deferred<MediaStream>();
    const getUserMedia = vi
      .fn()
      .mockResolvedValueOnce(active.stream)
      .mockReturnValueOnce(pending.promise);
    const controller = new CameraStreamController({ getUserMedia }, 1_000, callbacks());
    await controller.request('user');
    const acquisition = controller.request('user');

    controller.destroy();
    await acquisition;
    const late = createStream();
    pending.resolve(late.stream);
    await Promise.resolve();

    expect(active.tracks[0].stop).toHaveBeenCalledOnce();
    expect(active.tracks[1].stop).toHaveBeenCalledOnce();
    expect(late.tracks[0].stop).toHaveBeenCalledOnce();
  });
});
