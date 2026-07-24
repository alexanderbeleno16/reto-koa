import {
  BrowserPermissionMonitor,
  BrowserPermissionMonitorCallbacks,
} from './browser-permission-monitor';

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
    setState(nextState) {
      state = nextState;
      changeListener?.(new Event('change'));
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

function callbacks(): BrowserPermissionMonitorCallbacks {
  return {
    onPermissionChange: vi.fn(),
    onUnavailable: vi.fn(),
  };
}

describe('BrowserPermissionMonitor', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('queries, observes, and disposes the browser permission status', async () => {
    const permissionStatus = createPermissionStatus('prompt');
    const query = vi.fn().mockResolvedValue(permissionStatus.status);
    const monitorCallbacks = callbacks();
    const monitor = new BrowserPermissionMonitor({ query }, 250, monitorCallbacks);

    await monitor.initialize();
    permissionStatus.setState('denied');

    expect(query).toHaveBeenCalledWith({ name: 'camera' });
    expect(monitorCallbacks.onPermissionChange).toHaveBeenNthCalledWith(1, 'prompt');
    expect(monitorCallbacks.onPermissionChange).toHaveBeenNthCalledWith(2, 'denied');
    expect(permissionStatus.addListener).toHaveBeenCalledWith('change', expect.any(Function));

    monitor.destroy();
    permissionStatus.setState('granted');

    expect(permissionStatus.removeListener).toHaveBeenCalledWith('change', expect.any(Function));
    expect(monitorCallbacks.onPermissionChange).toHaveBeenCalledTimes(2);
  });

  it('bounds a pending query and ignores its late result', async () => {
    vi.useFakeTimers();
    const query = deferred<FakePermissionStatus['status']>();
    const lateStatus = createPermissionStatus('denied');
    const monitorCallbacks = callbacks();
    const monitor = new BrowserPermissionMonitor(
      { query: vi.fn().mockReturnValue(query.promise) },
      100,
      monitorCallbacks,
    );

    const initialization = monitor.initialize();
    await vi.advanceTimersByTimeAsync(100);
    await initialization;

    expect(monitorCallbacks.onUnavailable).toHaveBeenCalledWith();
    expect(monitorCallbacks.onPermissionChange).not.toHaveBeenCalled();

    query.resolve(lateStatus.status);
    await Promise.resolve();

    expect(lateStatus.addListener).not.toHaveBeenCalled();
    expect(monitorCallbacks.onPermissionChange).not.toHaveBeenCalled();
  });

  it('reports missing and rejected permission APIs without retaining resources', async () => {
    const unavailableCallbacks = callbacks();
    const unavailable = new BrowserPermissionMonitor(undefined, 250, unavailableCallbacks);
    const queryError = new Error('Permissions unavailable');
    const rejectedCallbacks = callbacks();
    const rejected = new BrowserPermissionMonitor(
      { query: vi.fn().mockRejectedValue(queryError) },
      250,
      rejectedCallbacks,
    );

    await unavailable.initialize();
    await rejected.initialize();

    expect(unavailableCallbacks.onUnavailable).toHaveBeenCalledWith();
    expect(rejectedCallbacks.onUnavailable).toHaveBeenCalledWith(queryError);
  });
});
