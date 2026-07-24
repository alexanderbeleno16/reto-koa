import { DocumentFrameAnalyzer } from './document-frame-analyzer';

function alternatingFrame(width = 5, height = 5): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < width * height; index += 1) {
    const value = index % 2 === 0 ? 40 : 220;
    data.set([value, value, value, 255], index * 4);
  }
  return { data, width, height } as ImageData;
}

function canvas(): HTMLCanvasElement {
  return {
    width: 0,
    height: 0,
    getContext: vi.fn(() => ({
      drawImage: vi.fn(),
      getImageData: vi.fn(() => alternatingFrame()),
    })),
  } as unknown as HTMLCanvasElement;
}

describe('DocumentFrameAnalyzer', () => {
  it('returns document guidance and boxes normalized to the rendered video', () => {
    const video = {
      videoWidth: 640,
      videoHeight: 480,
      clientWidth: 320,
      clientHeight: 240,
    } as HTMLVideoElement;
    const detector = {
      detect: vi.fn(() => [{ originX: 64, originY: 48, width: 128, height: 96 }]),
    };

    const result = new DocumentFrameAnalyzer(detector).analyze(video, canvas(), 125);

    expect(detector.detect).toHaveBeenCalledWith(video, 125);
    expect(result).toEqual({
      guidance: {
        lighting: { passed: true, reason: null },
        face: { passed: true, reason: null },
        sharpness: { passed: true, reason: null },
      },
      faceBoxes: [{ left: 10, top: 10, width: 20, height: 20 }],
    });
  });

  it('falls back to source dimensions before rendered video size is available', () => {
    const detector = {
      detect: vi.fn(() => [{ originX: 64, originY: 48, width: 128, height: 96 }]),
    };
    const video = {
      videoWidth: 640,
      videoHeight: 480,
      clientWidth: 0,
      clientHeight: 0,
    } as HTMLVideoElement;

    const result = new DocumentFrameAnalyzer(detector).analyze(video, canvas(), 250);

    expect(result.faceBoxes).toEqual([{ left: 10, top: 10, width: 20, height: 20 }]);
  });
});
