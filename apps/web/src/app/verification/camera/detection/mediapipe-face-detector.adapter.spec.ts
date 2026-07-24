import { TestBed } from '@angular/core/testing';
import { FaceDetector, FilesetResolver } from '@mediapipe/tasks-vision';
import { deferred } from '../testing/capture-test-helpers';
import { MediaPipeFaceDetectorAdapter } from './mediapipe-face-detector.adapter';

vi.mock('@mediapipe/tasks-vision', () => ({
  FilesetResolver: {
    forVisionTasks: vi.fn(),
  },
  FaceDetector: {
    createFromOptions: vi.fn(),
  },
}));

describe('MediaPipeFaceDetectorAdapter', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it('loads local WASM and model assets in VIDEO mode and closes deterministically', async () => {
    const detector = {
      detectForVideo: vi.fn().mockReturnValue({
        detections: [
          {
            boundingBox: { originX: 10, originY: 20, width: 30, height: 40 },
          },
        ],
      }),
      close: vi.fn(),
    };
    vi.mocked(FilesetResolver.forVisionTasks).mockResolvedValue({} as never);
    vi.mocked(FaceDetector.createFromOptions).mockResolvedValue(detector as never);
    const adapter = TestBed.inject(MediaPipeFaceDetectorAdapter);

    await expect(adapter.initialize()).resolves.toBe(true);

    expect(FilesetResolver.forVisionTasks).toHaveBeenCalledWith(
      expect.stringContaining('/assets/mediapipe/wasm'),
    );
    expect(FaceDetector.createFromOptions).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        baseOptions: expect.objectContaining({
          modelAssetPath: expect.stringContaining(
            '/assets/mediapipe/models/blaze_face_short_range.tflite',
          ),
        }),
        runningMode: 'VIDEO',
      }),
    );
    expect(adapter.detect(document.createElement('video'), 125)).toEqual([
      { originX: 10, originY: 20, width: 30, height: 40 },
    ]);
    const stillImage = {} as ImageBitmap;
    expect(adapter.detect(stillImage, 126)).toEqual([
      { originX: 10, originY: 20, width: 30, height: 40 },
    ]);
    expect(detector.detectForVideo).toHaveBeenLastCalledWith(stillImage, 126);

    adapter.close();

    expect(detector.close).toHaveBeenCalledOnce();
  });

  it('keeps the newer detector active when overlapping initialization completes out of order', async () => {
    const firstCreation = deferred<never>();
    const firstDetector = createDetector('first');
    const secondDetector = createDetector('second');
    vi.mocked(FilesetResolver.forVisionTasks).mockResolvedValue({} as never);
    vi.mocked(FaceDetector.createFromOptions)
      .mockReturnValueOnce(firstCreation.promise)
      .mockResolvedValueOnce(secondDetector as never);
    const adapter = TestBed.inject(MediaPipeFaceDetectorAdapter);

    const firstInitialization = adapter.initialize();
    await Promise.resolve();
    const secondInitialization = adapter.initialize();

    await expect(secondInitialization).resolves.toBe(true);
    firstCreation.resolve(firstDetector as never);
    await expect(firstInitialization).resolves.toBe(false);

    expect(firstDetector.close).toHaveBeenCalledOnce();
    expect(secondDetector.close).not.toHaveBeenCalled();
    expect(adapter.detect(document.createElement('video'), 250)).toEqual([
      { originX: 2, originY: 2, width: 20, height: 20 },
    ]);
  });

  it('closes a late detector created after explicit teardown', async () => {
    const creation = deferred<never>();
    const lateDetector = createDetector('late');
    vi.mocked(FilesetResolver.forVisionTasks).mockResolvedValue({} as never);
    vi.mocked(FaceDetector.createFromOptions).mockReturnValue(creation.promise);
    const adapter = TestBed.inject(MediaPipeFaceDetectorAdapter);

    const initialization = adapter.initialize();
    await Promise.resolve();
    adapter.close();
    creation.resolve(lateDetector as never);

    await expect(initialization).resolves.toBe(false);
    expect(lateDetector.close).toHaveBeenCalledOnce();
  });
});

function createDetector(label: string) {
  return {
    detectForVideo: vi.fn().mockReturnValue({
      detections: [
        {
          boundingBox: { originX: label === 'second' ? 2 : 1, originY: 2, width: 20, height: 20 },
        },
      ],
    }),
    close: vi.fn(),
  };
}
