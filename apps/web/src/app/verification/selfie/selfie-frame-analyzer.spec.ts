import { SelfieFrameAnalyzer } from './selfie-frame-analyzer';

function alternatingFrame(width = 5, height = 5): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < width * height; index += 1) {
    const value = index % 2 === 0 ? 40 : 220;
    data.set([value, value, value, 255], index * 4);
  }
  return { data, width, height } as ImageData;
}

describe('SelfieFrameAnalyzer', () => {
  it('returns selfie guidance from one timestamped detection and sampled frame', () => {
    const video = {
      videoWidth: 640,
      videoHeight: 480,
    } as HTMLVideoElement;
    const detector = {
      detect: vi.fn(() => [{ originX: 240, originY: 90, width: 160, height: 240 }]),
    };
    const context = {
      drawImage: vi.fn(),
      getImageData: vi.fn(() => alternatingFrame()),
    };
    const canvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => context),
    } as unknown as HTMLCanvasElement;

    const result = new SelfieFrameAnalyzer(detector).analyze(video, canvas, 125);

    expect(detector.detect).toHaveBeenCalledWith(video, 125);
    expect(canvas.width).toBe(160);
    expect(canvas.height).toBe(120);
    expect(result).toEqual({
      lighting: { passed: true, reason: null },
      face: { passed: true, reason: null },
      sharpness: { passed: true, reason: null },
    });
  });

  it('keeps face guidance tied to the source video dimensions', () => {
    const detector = {
      detect: vi.fn(() => [{ originX: 10, originY: 10, width: 20, height: 20 }]),
    };
    const canvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => ({
        drawImage: vi.fn(),
        getImageData: vi.fn(() => alternatingFrame()),
      })),
    } as unknown as HTMLCanvasElement;

    const result = new SelfieFrameAnalyzer(detector).analyze(
      { videoWidth: 640, videoHeight: 480 } as HTMLVideoElement,
      canvas,
      250,
    );

    expect(result.face).toEqual({ passed: false, reason: 'Acércate a la cámara.' });
  });
});
