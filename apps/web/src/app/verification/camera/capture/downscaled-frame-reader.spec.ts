import { readDownscaledVideoFrame } from './downscaled-frame-reader';

function video(width: number, height: number): HTMLVideoElement {
  return {
    videoWidth: width,
    videoHeight: height,
  } as HTMLVideoElement;
}

function canvasWith(context: CanvasRenderingContext2D | null): HTMLCanvasElement {
  return {
    width: 0,
    height: 0,
    getContext: vi.fn(() => context),
  } as unknown as HTMLCanvasElement;
}

describe('readDownscaledVideoFrame', () => {
  it('preserves aspect ratio while sampling the configured analysis width', () => {
    const frame = {
      data: new Uint8ClampedArray(5 * 5 * 4),
      width: 5,
      height: 5,
    } as ImageData;
    const context = {
      drawImage: vi.fn(),
      getImageData: vi.fn(() => frame),
    } as unknown as CanvasRenderingContext2D;
    const canvas = canvasWith(context);
    const source = video(640, 480);

    const result = readDownscaledVideoFrame(source, canvas, 160);

    expect(canvas.width).toBe(160);
    expect(canvas.height).toBe(120);
    expect(canvas.getContext).toHaveBeenCalledWith('2d', { willReadFrequently: true });
    expect(context.drawImage).toHaveBeenCalledWith(source, 0, 0, 160, 120);
    expect(context.getImageData).toHaveBeenCalledWith(0, 0, 160, 120);
    expect(result).toBe(frame);
  });

  it('keeps the sampling canvas at least one pixel tall', () => {
    const context = {
      drawImage: vi.fn(),
      getImageData: vi.fn(() => ({ data: new Uint8ClampedArray(4), width: 1, height: 1 })),
    } as unknown as CanvasRenderingContext2D;
    const canvas = canvasWith(context);

    readDownscaledVideoFrame(video(1_000, 1), canvas, 160);

    expect(canvas.height).toBe(1);
  });

  it('throws the established error when canvas analysis is unavailable', () => {
    expect(() => readDownscaledVideoFrame(video(640, 480), canvasWith(null), 160)).toThrow(
      'Canvas analysis is unavailable.',
    );
  });
});
