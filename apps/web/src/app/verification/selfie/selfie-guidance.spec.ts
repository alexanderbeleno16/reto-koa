import {
  analyzeFramePixels,
  evaluateFaceGuidance,
  SELFIE_GUIDANCE_THRESHOLDS,
} from './selfie-guidance';

describe('selfie guidance', () => {
  it('pins the numeric selfie-centering policy', () => {
    expect(SELFIE_GUIDANCE_THRESHOLDS).toMatchObject({
      maximumHorizontalCenterOffsetRatio: 0.14,
      maximumVerticalCenterOffsetRatio: 0.16,
    });
  });

  it('accepts exactly one centered face with a usable relative size', () => {
    const result = evaluateFaceGuidance(
      [{ originX: 240, originY: 90, width: 160, height: 240 }],
      640,
      480,
    );

    expect(result.passed).toBe(true);
    expect(result.reason).toBeNull();
  });

  it('rejects missing, multiple, off-center, and undersized faces with concrete guidance', () => {
    expect(evaluateFaceGuidance([], 640, 480).reason).toContain('ningún rostro');
    expect(
      evaluateFaceGuidance(
        [
          { originX: 240, originY: 90, width: 160, height: 240 },
          { originX: 20, originY: 20, width: 100, height: 150 },
        ],
        640,
        480,
      ).reason,
    ).toContain('una persona');
    expect(
      evaluateFaceGuidance([{ originX: 5, originY: 90, width: 160, height: 240 }], 640, 480).reason,
    ).toContain('Centra');
    expect(
      evaluateFaceGuidance([{ originX: 280, originY: 170, width: 80, height: 120 }], 640, 480)
        .reason,
    ).toContain('Acércate');
  });

  it('rejects oversized faces and invalid frame dimensions', () => {
    expect(
      evaluateFaceGuidance([{ originX: 40, originY: 20, width: 540, height: 430 }], 640, 480)
        .reason,
    ).toContain('Aléjate');
    expect(
      evaluateFaceGuidance([{ originX: 10, originY: 10, width: 20, height: 20 }], 0, 480).reason,
    ).toContain('dimensiones');
  });

  it('accepts exact inclusive face-size and lighting boundaries', () => {
    const minimumFace = evaluateFaceGuidance(
      [{ originX: 256, originY: 172.8, width: 128, height: 134.4 }],
      640,
      480,
    );
    const maximumFace = evaluateFaceGuidance(
      [{ originX: 89.6, originY: 28.8, width: 460.8, height: 422.4 }],
      640,
      480,
    );

    expect(minimumFace.passed).toBe(true);
    expect(maximumFace.passed).toBe(true);
    expect(uniformFrame(65).lighting.passed).toBe(true);
    expect(uniformFrame(220).lighting.passed).toBe(true);
  });

  it('rejects overexposure above the maximum boundary', () => {
    const result = uniformFrame(221);

    expect(result.lighting.passed).toBe(false);
    expect(result.lighting.reason).toContain('luz intensa');
  });

  it.each([
    ['horizontal just below', 489, 300, 300, 400, true],
    ['horizontal exact', 490, 300, 300, 400, true],
    ['horizontal just above', 491, 300, 300, 400, false],
    ['vertical just below', 350, 459, 300, 400, true],
    ['vertical exact', 350, 460, 300, 400, true],
    ['vertical just above', 350, 461, 300, 400, false],
  ])(
    'evaluates the %s center-offset boundary from literal geometry',
    (_case, originX, originY, width, height, passed) => {
      const result = evaluateFaceGuidance([{ originX, originY, width, height }], 1000, 1000);

      expect(result.passed).toBe(passed);
      expect(result.reason).toBe(passed ? null : 'Centra tu rostro dentro del óvalo.');
    },
  );

  it('computes explicit lighting and sharpness guidance from frame pixels', () => {
    const width = 5;
    const height = 5;
    const sharpPixels = new Uint8ClampedArray(width * height * 4);

    for (let index = 0; index < width * height; index += 1) {
      const value = index % 2 === 0 ? 40 : 210;
      sharpPixels.set([value, value, value, 255], index * 4);
    }

    const sharpResult = analyzeFramePixels({ data: sharpPixels, width, height });
    expect(sharpResult.averageLuminance).toBeGreaterThanOrEqual(
      SELFIE_GUIDANCE_THRESHOLDS.minimumLuminance,
    );
    expect(sharpResult.averageLuminance).toBeLessThanOrEqual(
      SELFIE_GUIDANCE_THRESHOLDS.maximumLuminance,
    );
    expect(sharpResult.lighting.passed).toBe(true);
    expect(sharpResult.sharpness.passed).toBe(true);

    const darkPixels = new Uint8ClampedArray(width * height * 4).fill(255);
    for (let index = 0; index < width * height; index += 1) {
      darkPixels.set([10, 10, 10, 255], index * 4);
    }

    const darkResult = analyzeFramePixels({ data: darkPixels, width, height });
    expect(darkResult.lighting.passed).toBe(false);
    expect(darkResult.lighting.reason).toContain('más iluminación');
    expect(darkResult.sharpness.passed).toBe(false);
  });
});

function uniformFrame(value: number) {
  const width = 3;
  const height = 3;
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < width * height; index += 1) {
    pixels.set([value, value, value, 255], index * 4);
  }
  return analyzeFramePixels({ data: pixels, width, height });
}
