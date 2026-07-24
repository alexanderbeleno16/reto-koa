import { TestBed } from '@angular/core/testing';
import { deferred } from '../testing/capture-test-helpers';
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

  it.each(['prompt', 'denied'] as const)(
    'does not reacquire while the observed browser permission is %s',
    async (permissionState) => {
      const getUserMedia = vi.fn();
      const service = setup(
        createNavigator({
          permissionStatus: createPermissionStatus(permissionState),
          getUserMedia,
        }),
      );
      await service.initialize();

      await service.reacquireCameraIfPermissionGranted('environment');

      expect(getUserMedia).not.toHaveBeenCalled();
    },
  );

  it('warns and keeps an explicit user request available when permission query fails', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const service = setup(createNavigator({ queryError: new Error('Permissions unavailable') }));

    await service.initialize();

    expect(warning).toHaveBeenCalledWith('Camera permission query failed.', expect.any(Error));
    expect(service.permissionRequired()).toBe(true);
    expect(service.canRequestCamera()).toBe(true);
  });

  it('disables requests and explains browser or HTTPS requirements without mediaDevices', async () => {
    const getUserMedia = vi.fn();
    const service = setup(createNavigator({ mediaDevices: false, getUserMedia }));

    await service.initialize();
    await service.enableCamera();
    await service.reacquireCameraIfPermissionGranted('environment');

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

  it('records granted browser permission and deduplicates reacquisition after release', async () => {
    const initialRequest = deferred<MediaStream>();
    const reacquisition = deferred<MediaStream>();
    const status = createPermissionStatus('prompt');
    const getUserMedia = vi
      .fn()
      .mockReturnValueOnce(initialRequest.promise)
      .mockReturnValueOnce(reacquisition.promise);
    const service = setup(createNavigator({ permissionStatus: status, getUserMedia }));
    await service.initialize();

    const firstRequest = service.enableCamera();
    const secondRequest = service.enableCamera();
    status.setState('granted');

    expect(firstRequest).toBe(secondRequest);
    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(service.permissionState()).toBe('requesting');

    const acquired = createStream();
    initialRequest.resolve(acquired.stream);
    await firstRequest;

    expect(service.permissionState()).toBe('granted');
    expect(service.stream()).toBe(acquired.stream);

    service.releaseCamera();
    const rearRequest = service.reacquireCameraIfPermissionGranted('environment');
    await service.reacquireCameraIfPermissionGranted('environment');

    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(getUserMedia).toHaveBeenNthCalledWith(2, {
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1920 },
        height: { ideal: 1080 },
      },
      audio: false,
    });
    expect(service.permissionState()).toBe('requesting');

    const reacquired = createStream();
    reacquisition.resolve(reacquired.stream);
    await rearRequest;

    expect(service.permissionState()).toBe('granted');
    expect(service.stream()).toBe(reacquired.stream);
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

  it('does not reacquire after an unexpected acquisition failure', async () => {
    const unexpected = new Error('hardware driver exploded');
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const getUserMedia = vi.fn().mockRejectedValue(unexpected);
    const service = setup(
      createNavigator({
        permissionStatus: createPermissionStatus('granted'),
        getUserMedia,
      }),
    );
    await service.initialize();

    await service.enableCamera();
    await service.reacquireCameraIfPermissionGranted('environment');

    expect(errorLog).toHaveBeenCalledWith('Unexpected camera acquisition failure.', unexpected);
    expect(service.errorMessage()).toContain('No se pudo iniciar');
    expect(getUserMedia).toHaveBeenCalledOnce();
  });

  it('releases the current stream when permission is revoked', async () => {
    const acquired = createStream();
    const status = createPermissionStatus('prompt');
    const getUserMedia = vi.fn().mockResolvedValue(acquired.stream);
    const service = setup(
      createNavigator({
        permissionStatus: status,
        getUserMedia,
      }),
    );
    await service.initialize();
    await service.enableCamera();

    status.setState('denied');
    await service.reacquireCameraIfPermissionGranted('environment');

    expect(acquired.track.stop).toHaveBeenCalledOnce();
    expect(getUserMedia).toHaveBeenCalledOnce();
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
