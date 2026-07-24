import { DocumentUploadController, normalizeQuarterTurns } from './document-upload-controller';

const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe('DocumentUploadController', () => {
  afterEach(() => vi.restoreAllMocks());

  it('normalizes clockwise and counter-clockwise quarter turns', () => {
    expect(normalizeQuarterTurns(1)).toBe(1);
    expect(normalizeQuarterTurns(-1)).toBe(3);
    expect(normalizeQuarterTurns(4)).toBe(0);
  });

  it.each([
    [1 as const, Math.PI / 2, [960, 1920]],
    [-1 as const, -Math.PI / 2, [960, 1920]],
  ])('rotates %i quarter turn, analyzes the rotated bitmap, and replaces the accepted preview', async (
    direction,
    angle,
    expectedDimensions,
  ) => {
    const harness = createHarness();
    harness.controller.select(createPngFile());
    await vi.waitFor(() => expect(harness.acceptPreview).toHaveBeenCalledTimes(1));
    harness.resetRotationSpies();

    expect(harness.controller.rotate(direction)).toBe(true);
    expect(harness.invalidateAcceptedBlob).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(harness.acceptPreview).toHaveBeenCalledTimes(1));

    const encodedCanvas = harness.encodeCanvas.mock.calls[0][0];
    expect([encodedCanvas.width, encodedCanvas.height]).toEqual(expectedDimensions);
    expect(harness.context.rotate).toHaveBeenCalledWith(angle);
    expect(harness.context.drawImage).toHaveBeenCalledWith(
      harness.rotationSource,
      0,
      0,
      1920,
      960,
    );
    expect(harness.detect).toHaveBeenCalledWith(harness.rotatedBitmap, expect.any(Number));
    expect(harness.acceptPreview).toHaveBeenCalledWith(harness.rotatedBlob, 'blob:rotated');
    expect(harness.revokedUrls).toEqual(['blob:initial']);
    expect(harness.rotationSource.close).toHaveBeenCalledOnce();
    expect(harness.rotatedBitmap.close).toHaveBeenCalledOnce();
  });

  it('cancels a stale rotation without accepting it and closes both bitmaps', async () => {
    const rotated = deferred<ImageBitmap>();
    const harness = createHarness(() => rotated.promise);
    harness.controller.select(createPngFile());
    await vi.waitFor(() => expect(harness.acceptPreview).toHaveBeenCalledTimes(1));
    harness.resetRotationSpies();

    harness.controller.rotate(1);
    await vi.waitFor(() => expect(harness.snapshot).toHaveBeenCalledOnce());
    harness.controller.cancel();
    rotated.resolve(harness.rotatedBitmap);
    await rotated.promise;
    await vi.waitFor(() => expect(harness.rotationSource.close).toHaveBeenCalledOnce());

    expect(harness.acceptPreview).not.toHaveBeenCalled();
    expect(harness.rotationSource.close).toHaveBeenCalledOnce();
    expect(harness.rotatedBitmap.close).toHaveBeenCalledOnce();
  });
});

function createHarness(snapshotResult?: () => Promise<ImageBitmap>) {
  let generation = 0;
  let currentUrl: string | null = null;
  const revokedUrls: string[] = [];
  const initialSource = imageBitmap(2400, 1200);
  const rotationSource = imageBitmap(2400, 1200);
  const rotatedBitmap = imageBitmap(960, 1920);
  const rotatedBlob = new Blob(['rotated'], { type: 'image/jpeg' });
  const decode = vi.fn().mockResolvedValueOnce(initialSource).mockResolvedValue(rotationSource);
  const snapshot = vi.fn(
    snapshotResult ?? (() => Promise.resolve(rotatedBitmap)),
  );
  const context = {
    translate: vi.fn(),
    rotate: vi.fn(),
    drawImage: vi.fn(),
    getImageData: vi.fn().mockReturnValue({
      data: alternatingPixels(8, 8),
      width: 8,
      height: 8,
    }),
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
  const detect = vi.fn().mockReturnValue([{ originX: 10, originY: 10, width: 40, height: 40 }]);
  const encodeCanvas = vi.fn().mockResolvedValueOnce(new Blob(['initial'])).mockResolvedValue(rotatedBlob);
  const acceptPreview = vi.fn((_: Blob, url: string) => {
    currentUrl = url;
  });
  const clearPreview = vi.fn(() => {
    if (currentUrl !== null) {
      revokedUrls.push(currentUrl);
      currentUrl = null;
    }
  });
  const invalidateAcceptedBlob = vi.fn();
  const createObjectURL = vi.fn().mockReturnValueOnce('blob:initial').mockReturnValue('blob:rotated');
  const controller = new DocumentUploadController({
    document,
    session: {
      beginWork: () => ++generation,
      isActive: (candidate) => candidate === generation,
      resume: async () => undefined,
      encodeCanvas,
    },
    detector: { detect },
    encodingTimeoutMs: 100,
    decode,
    snapshot,
    objectUrls: { createObjectURL },
    now: () => 1,
    setProcessing: vi.fn(),
    setError: vi.fn(),
    setGuidance: vi.fn(),
    invalidateAcceptedBlob,
    clearPreview,
    acceptPreview,
  });

  return {
    controller,
    context,
    detect,
    snapshot,
    encodeCanvas,
    acceptPreview,
    invalidateAcceptedBlob,
    revokedUrls,
    rotationSource,
    rotatedBitmap,
    rotatedBlob,
    resetRotationSpies: () => {
      context.translate.mockClear();
      context.rotate.mockClear();
      context.drawImage.mockClear();
      detect.mockClear();
      snapshot.mockClear();
      encodeCanvas.mockClear();
      acceptPreview.mockClear();
      invalidateAcceptedBlob.mockClear();
      clearPreview.mockClear();
    },
  };
}

function createPngFile(): File {
  return new File([PNG_SIGNATURE], 'document.png', { type: 'image/png' });
}

function imageBitmap(width: number, height: number): ImageBitmap {
  return { width, height, close: vi.fn() } as unknown as ImageBitmap;
}

function alternatingPixels(width: number, height: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < width * height; index += 1) {
    const value = index % 2 === 0 ? 32 : 224;
    data.set([value, value, value, 255], index * 4);
  }
  return data;
}

function deferred<T>(): { promise: Promise<T>; resolve(value: T): void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolver) => {
    resolve = resolver;
  });
  return { promise, resolve };
}
