import { CaptureExperienceController } from './capture-experience-controller';

describe('CaptureExperienceController', () => {
  it('binds the current stream and registers its exact cleanup pair', () => {
    const session = {
      syncStream: vi.fn(),
      cleanupStreamBinding: vi.fn(),
      destroy: vi.fn(),
    };
    const controller = new CaptureExperienceController({
      session,
      capturedImage: { clear: vi.fn() },
      modal: { activate: vi.fn(), restore: vi.fn() },
    });
    const stream = {} as MediaStream;
    const video = document.createElement('video');
    const cleanups: (() => void)[] = [];

    controller.syncStream(null, undefined, (cleanup) => cleanups.push(cleanup));
    controller.syncStream(stream, video, (cleanup) => cleanups.push(cleanup));

    expect(session.syncStream).toHaveBeenNthCalledWith(1, null, undefined);
    expect(session.syncStream).toHaveBeenNthCalledWith(2, stream, video);
    expect(cleanups).toHaveLength(1);

    cleanups[0]();

    expect(session.cleanupStreamBinding).toHaveBeenCalledWith(stream, video);
  });

  it('owns blocking modal activation and cleanup without feature decisions', () => {
    const modal = { activate: vi.fn(), restore: vi.fn() };
    const controller = new CaptureExperienceController({
      session: {
        syncStream: vi.fn(),
        cleanupStreamBinding: vi.fn(),
        destroy: vi.fn(),
      },
      capturedImage: { clear: vi.fn() },
      modal,
    });
    const cleanups: (() => void)[] = [];

    controller.syncBlockingModal(false, (cleanup) => cleanups.push(cleanup));
    controller.syncBlockingModal(true, (cleanup) => cleanups.push(cleanup));

    expect(modal.activate).toHaveBeenCalledOnce();
    expect(cleanups).toHaveLength(1);

    cleanups[0]();

    expect(modal.restore).toHaveBeenCalledOnce();
  });

  it('preserves modal, session, image, feature, pause, and detach teardown ordering', () => {
    const order: string[] = [];
    const stream = {} as MediaStream;
    let source: MediaStream | null = stream;
    const video = {
      pause: vi.fn(() => order.push('video.pause')),
      get srcObject() {
        return source;
      },
      set srcObject(value: MediaStream | null) {
        source = value;
        order.push('video.detach');
      },
    } as unknown as HTMLVideoElement;
    const controller = new CaptureExperienceController({
      session: {
        syncStream: vi.fn(),
        cleanupStreamBinding: vi.fn(),
        destroy: vi.fn(() => order.push('session.destroy')),
      },
      capturedImage: { clear: vi.fn(() => order.push('image.clear')) },
      modal: {
        activate: vi.fn(),
        restore: vi.fn(() => order.push('modal.restore')),
      },
    });

    controller.destroy(video, () => order.push('feature.cleanup'));

    expect(order).toEqual([
      'modal.restore',
      'session.destroy',
      'image.clear',
      'feature.cleanup',
      'video.pause',
      'video.detach',
    ]);
    expect(source).toBeNull();
  });
});
