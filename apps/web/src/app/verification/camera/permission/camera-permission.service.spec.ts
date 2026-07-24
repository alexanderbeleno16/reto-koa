import { TestBed } from '@angular/core/testing';
import {
  CAMERA_NAVIGATOR,
  CAMERA_PERMISSION_QUERY_TIMEOUT_MS,
  CAMERA_REQUEST_TIMEOUT_MS,
  CameraNavigator,
  CameraPermissionService,
} from './camera-permission.service';

interface FakePermissionStatus {
  readonly status: {
    readonly state: PermissionState;
    addEventListener(type: 'change', listener: EventListener): void;
    removeEventListener(type: 'change', listener: EventListener): void;
  };
  readonly addListener: ReturnType<typeof vi.fn>;
  readonly removeListener: ReturnType<typeof vi.fn>;
  setState(state: PermissionState): void;
}

function createPermissionStatus(initialState: PermissionState): FakePermissionStatus {
  let state = initialState;
  let changeListener: EventListener | null = null;
  const addListener = vi.fn((_type: 'change', listener: EventListener) => {
    changeListener = listener;
  });
  const removeListener = vi.fn((_type: 'change', listener: EventListener) => {
    if (changeListener === listener) {
      changeListener = null;
    }
  });

  return {
    status: {
      get state() {
        return state;
      },
      addEventListener: addListener,
      removeEventListener: removeListener,
    },
    addListener,
    removeListener,
    setState(nextState: PermissionState) {
      state = nextState;
      changeListener?.(new Event('change'));
    },
  };
}

function createStream() {
  let endedListener: EventListener | null = null;
  const track = {
    stop: vi.fn(),
    addEventListener: vi.fn((_type: 'ended', listener: EventListener) => {
      endedListener = listener;
    }),
    removeEventListener: vi.fn((_type: 'ended', listener: EventListener) => {
      if (endedListener === listener) {
        endedListener = null;
      }
    }),
  } as unknown as MediaStreamTrack;
  const stream = {
    getTracks: () => [track],
  } as unknown as MediaStream;

  return {
    stream,
    track,
    end() {
      endedListener?.(new Event('ended'));
    },
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });

  return { promise, resolve, reject };
}

function createNavigator(options?: {
  permissionStatus?: FakePermissionStatus;
  permissionQuery?: ReturnType<typeof vi.fn>;
  queryError?: unknown;
  getUserMedia?: ReturnType<typeof vi.fn>;
  mediaDevices?: boolean;
  secureContext?: boolean;
}): CameraNavigator {
  const permissionStatus = options?.permissionStatus ?? createPermissionStatus('prompt');
  const getUserMedia = options?.getUserMedia ?? vi.fn();

  return {
    isSecureContext: options?.secureContext ?? true,
    permissions: {
      query: (options?.permissionQuery ??
        (options?.queryError === undefined
          ? vi.fn().mockResolvedValue(permissionStatus.status)
          : vi.fn().mockRejectedValue(options.queryError))) as unknown as (
        descriptor: PermissionDescriptor,
      ) => Promise<FakePermissionStatus['status']>,
    },
    mediaDevices:
      options?.mediaDevices === false
        ? undefined
        : {
            getUserMedia: getUserMedia as unknown as (
              constraints: MediaStreamConstraints,
            ) => Promise<MediaStream>,
          },
  };
}

describe('CameraPermissionService', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  function setup(
    cameraNavigator: CameraNavigator,
    timeoutMilliseconds = 1_000,
    queryTimeoutMilliseconds = 250,
  ) {
    TestBed.configureTestingModule({
      providers: [
        CameraPermissionService,
        { provide: CAMERA_NAVIGATOR, useValue: cameraNavigator },
        {
          provide: CAMERA_REQUEST_TIMEOUT_MS,
          useValue: timeoutMilliseconds,
        },
        {
          provide: CAMERA_PERMISSION_QUERY_TIMEOUT_MS,
          useValue: queryTimeoutMilliseconds,
        },
      ],
    });

    return TestBed.inject(CameraPermissionService);
  }

  it('gates the page while permission status is checking', () => {
    const service = setup(createNavigator());

    expect(service.permissionState()).toBe('checking');
    expect(service.permissionRequired()).toBe(true);
    expect(service.canRequestCamera()).toBe(false);
  });

  it('does not invoke getUserMedia while detecting an already-granted permission', async () => {
    const getUserMedia = vi.fn();
    const status = createPermissionStatus('granted');
    const service = setup(createNavigator({ permissionStatus: status, getUserMedia }));

    await service.initialize();

    expect(service.permissionState()).toBe('granted');
    expect(service.permissionRequired()).toBe(false);
    expect(service.stream()).toBeNull();
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it('warns and keeps an explicit user request available when permission query fails', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const service = setup(createNavigator({ queryError: new Error('Permissions unavailable') }));

    await service.initialize();

    expect(warning).toHaveBeenCalledWith('Camera permission query failed.', expect.any(Error));
    expect(service.permissionRequired()).toBe(true);
    expect(service.canRequestCamera()).toBe(true);
  });

  it('bounds a pending permission query and ignores its late result', async () => {
    vi.useFakeTimers();
    const query = deferred<FakePermissionStatus['status']>();
    const lateStatus = createPermissionStatus('denied');
    const service = setup(
      createNavigator({ permissionQuery: vi.fn().mockReturnValue(query.promise) }),
      1_000,
      100,
    );

    const initialization = service.initialize();
    await vi.advanceTimersByTimeAsync(100);
    await initialization;

    expect(service.permissionState()).toBe('unsupported');
    expect(service.canRequestCamera()).toBe(true);

    query.resolve(lateStatus.status);
    await Promise.resolve();

    expect(lateStatus.addListener).not.toHaveBeenCalled();
    expect(service.permissionState()).toBe('unsupported');
    expect(service.canRequestCamera()).toBe(true);
  });

  it('disables requests and explains browser or HTTPS requirements without mediaDevices', async () => {
    const getUserMedia = vi.fn();
    const service = setup(createNavigator({ mediaDevices: false, getUserMedia }));

    await service.initialize();
    await service.enableCamera();

    expect(service.canRequestCamera()).toBe(false);
    expect(service.errorMessage()).toContain('HTTPS');
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it('disables requests outside a secure context', async () => {
    const getUserMedia = vi.fn();
    const service = setup(createNavigator({ secureContext: false, getUserMedia }));

    await service.initialize();

    expect(service.canRequestCamera()).toBe(false);
    expect(service.errorMessage()).toContain('HTTPS');
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it('requests user-facing video by default and rear-facing video when explicitly preferred', async () => {
    const first = createStream();
    const second = createStream();
    const getUserMedia = vi
      .fn()
      .mockResolvedValueOnce(first.stream)
      .mockResolvedValueOnce(second.stream);
    const service = setup(createNavigator({ getUserMedia }));
    await service.initialize();

    await service.enableCamera();
    await service.enableCamera('environment');

    expect(getUserMedia).toHaveBeenNthCalledWith(1, {
      video: {
        facingMode: { ideal: 'user' },
        width: { ideal: 1920 },
        height: { ideal: 1080 },
      },
      audio: false,
    });
    expect(getUserMedia).toHaveBeenNthCalledWith(2, {
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1920 },
        height: { ideal: 1080 },
      },
      audio: false,
    });
  });

  it('retains the requested stream and replaces it without leaking tracks', async () => {
    const first = createStream();
    const second = createStream();
    const getUserMedia = vi
      .fn()
      .mockResolvedValueOnce(first.stream)
      .mockResolvedValueOnce(second.stream);
    const service = setup(createNavigator({ getUserMedia }));
    await service.initialize();

    await service.enableCamera();
    await service.enableCamera();

    expect(first.track.stop).toHaveBeenCalledOnce();
    expect(second.track.stop).not.toHaveBeenCalled();
    expect(service.stream()).toBe(second.stream);
  });

  it('returns one in-flight request and ignores granted permission changes until acquisition completes', async () => {
    const request = deferred<MediaStream>();
    const status = createPermissionStatus('prompt');
    const getUserMedia = vi.fn().mockReturnValue(request.promise);
    const service = setup(createNavigator({ permissionStatus: status, getUserMedia }));
    await service.initialize();

    const firstRequest = service.enableCamera();
    const secondRequest = service.enableCamera();
    status.setState('granted');

    expect(firstRequest).toBe(secondRequest);
    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(service.permissionState()).toBe('requesting');

    const acquired = createStream();
    request.resolve(acquired.stream);
    await firstRequest;

    expect(service.permissionState()).toBe('granted');
    expect(service.stream()).toBe(acquired.stream);
  });

  it('times out a bounded request, recovers the action, and stops a late stream', async () => {
    vi.useFakeTimers();
    const request = deferred<MediaStream>();
    const service = setup(
      createNavigator({
        getUserMedia: vi.fn().mockReturnValue(request.promise),
      }),
      100,
    );
    await service.initialize();

    const acquisition = service.enableCamera();
    await vi.advanceTimersByTimeAsync(100);
    await acquisition;

    expect(service.permissionState()).toBe('error');
    expect(service.errorMessage()).toContain('tiempo de espera');
    expect(service.canRequestCamera()).toBe(true);

    const late = createStream();
    request.resolve(late.stream);
    await Promise.resolve();

    expect(late.track.stop).toHaveBeenCalledOnce();
    expect(service.stream()).toBeNull();
  });

  it('coalesces retries while the timed-out native request remains unresolved', async () => {
    vi.useFakeTimers();
    const firstRequest = deferred<MediaStream>();
    const recovered = createStream();
    const getUserMedia = vi
      .fn()
      .mockReturnValueOnce(firstRequest.promise)
      .mockResolvedValueOnce(recovered.stream);
    const service = setup(createNavigator({ getUserMedia }), 100);
    await service.initialize();

    const timedOut = service.enableCamera();
    await vi.advanceTimersByTimeAsync(100);
    await timedOut;

    const coalescedRetry = service.enableCamera();

    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(service.permissionState()).toBe('requesting');

    const late = createStream();
    firstRequest.resolve(late.stream);
    await coalescedRetry;

    expect(late.track.stop).toHaveBeenCalledOnce();
    expect(service.stream()).toBeNull();
    expect(service.permissionState()).toBe('error');
    expect(service.canRequestCamera()).toBe(true);

    await service.enableCamera();

    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(service.stream()).toBe(recovered.stream);
  });

  it.each([
    ['NotAllowedError', 'bloqueado'],
    ['AbortError', 'interrumpió'],
    ['NotFoundError', 'No se encontró ninguna cámara'],
  ])('maps expected %s acquisition errors to accessible copy', async (name, message) => {
    const service = setup(
      createNavigator({
        getUserMedia: vi.fn().mockRejectedValue(new DOMException(name, name)),
      }),
    );
    await service.initialize();

    await service.enableCamera();

    expect(service.errorMessage()).toContain(message);
    expect(service.permissionRequired()).toBe(true);
  });

  it('retries getUserMedia after an explicit second click following NotAllowedError', async () => {
    const recovered = createStream();
    const getUserMedia = vi
      .fn()
      .mockRejectedValueOnce(new DOMException('Camera blocked', 'NotAllowedError'))
      .mockResolvedValueOnce(recovered.stream);
    const service = setup(createNavigator({ getUserMedia }));
    await service.initialize();

    await service.enableCamera();

    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(service.permissionState()).toBe('denied');
    expect(service.errorMessage()).toBe(
      'El acceso a la cámara está bloqueado. Restablece el permiso en la configuración del navegador y vuelve a intentarlo.',
    );
    expect(service.canRequestCamera()).toBe(true);
    expect(service.stream()).toBeNull();

    await service.enableCamera();

    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(service.permissionState()).toBe('granted');
    expect(service.canRequestCamera()).toBe(true);
    expect(service.stream()).toBe(recovered.stream);
  });

  it('logs unexpected acquisition failures without exposing implementation details', async () => {
    const unexpected = new Error('hardware driver exploded');
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const service = setup(
      createNavigator({
        getUserMedia: vi.fn().mockRejectedValue(unexpected),
      }),
    );
    await service.initialize();

    await service.enableCamera();

    expect(errorLog).toHaveBeenCalledWith('Unexpected camera acquisition failure.', unexpected);
    expect(service.errorMessage()).toContain('No se pudo iniciar');
  });

  it('releases the current stream when permission is revoked', async () => {
    const acquired = createStream();
    const status = createPermissionStatus('prompt');
    const service = setup(
      createNavigator({
        permissionStatus: status,
        getUserMedia: vi.fn().mockResolvedValue(acquired.stream),
      }),
    );
    await service.initialize();
    await service.enableCamera();

    status.setState('denied');

    expect(acquired.track.stop).toHaveBeenCalledOnce();
    expect(service.stream()).toBeNull();
    expect(service.permissionState()).toBe('denied');
    expect(service.permissionRequired()).toBe(true);
  });

  it('clears an interrupted stream, removes listeners, and exposes camera retry', async () => {
    const interrupted = createStream();
    const service = setup(
      createNavigator({
        getUserMedia: vi.fn().mockResolvedValue(interrupted.stream),
      }),
    );
    await service.initialize();
    await service.enableCamera();

    interrupted.end();

    expect(interrupted.track.removeEventListener).toHaveBeenCalledWith(
      'ended',
      expect.any(Function),
    );
    expect(interrupted.track.stop).toHaveBeenCalledOnce();
    expect(service.stream()).toBeNull();
    expect(service.permissionState()).toBe('error');
    expect(service.errorMessage()).toContain('se detuvo');
    expect(service.canRequestCamera()).toBe(true);
  });

  it('reacquires a fresh stream after the active camera track ends', async () => {
    const interrupted = createStream();
    const recovered = createStream();
    const getUserMedia = vi
      .fn()
      .mockResolvedValueOnce(interrupted.stream)
      .mockResolvedValueOnce(recovered.stream);
    const service = setup(createNavigator({ getUserMedia }));
    await service.initialize();
    await service.enableCamera();

    interrupted.end();
    await service.enableCamera();

    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(service.stream()).toBe(recovered.stream);
    expect(service.permissionState()).toBe('granted');
    expect(recovered.track.addEventListener).toHaveBeenCalledWith('ended', expect.any(Function));
  });

  it('stops every track and clears the retained stream on explicit release', async () => {
    const firstTrack = { stop: vi.fn() } as unknown as MediaStreamTrack;
    const secondTrack = { stop: vi.fn() } as unknown as MediaStreamTrack;
    const stream = {
      getTracks: () => [firstTrack, secondTrack],
    } as unknown as MediaStream;
    const service = setup(
      createNavigator({
        getUserMedia: vi.fn().mockResolvedValue(stream),
      }),
    );
    await service.initialize();
    await service.enableCamera();

    service.releaseCamera();

    expect(firstTrack.stop).toHaveBeenCalledOnce();
    expect(secondTrack.stop).toHaveBeenCalledOnce();
    expect(service.stream()).toBeNull();
  });

  it('removes listeners, resolves pending work, and stops late tracks on teardown', async () => {
    const request = deferred<MediaStream>();
    const status = createPermissionStatus('prompt');
    const service = setup(
      createNavigator({
        permissionStatus: status,
        getUserMedia: vi.fn().mockReturnValue(request.promise),
      }),
    );
    await service.initialize();
    const acquisition = service.enableCamera();

    service.ngOnDestroy();
    await acquisition;
    const late = createStream();
    request.resolve(late.stream);
    await Promise.resolve();

    expect(status.removeListener).toHaveBeenCalledOnce();
    expect(late.track.stop).toHaveBeenCalledOnce();
    expect(service.stream()).toBeNull();
  });
});
