import { evaluateDocumentGuidance, normalizeFaceBoxes } from './document-guidance';

describe('document guidance', () => {
  const detectedFace = [{ originX: 64, originY: 48, width: 128, height: 96 }];

  it('requires at least one detected portrait face', () => {
    const guidance = evaluateDocumentGuidance([], frameWithAlternatingPixels(5, 5));

    expect(guidance.face).toEqual({
      passed: false,
      reason: 'No se detecta un rostro en el documento.',
    });
  });

  it('accepts a detected face with usable lighting and sharpness', () => {
    const guidance = evaluateDocumentGuidance(detectedFace, frameWithAlternatingPixels(5, 5));

    expect(guidance).toEqual({
      lighting: { passed: true, reason: null },
      face: { passed: true, reason: null },
      sharpness: { passed: true, reason: null },
    });
  });

  it.each([
    {
      name: 'dark',
      value: 20,
      expectedReason: 'Busca un lugar con más iluminación.',
    },
    {
      name: 'overexposed',
      value: 245,
      expectedReason: 'Reduce la luz intensa sobre el documento.',
    },
  ])('rejects $name document frames', ({ value, expectedReason }) => {
    const guidance = evaluateDocumentGuidance(detectedFace, solidFrame(5, 5, value));

    expect(guidance.lighting).toEqual({ passed: false, reason: expectedReason });
  });

  it('flags a blurred frame even when illumination is acceptable', () => {
    const guidance = evaluateDocumentGuidance(detectedFace, solidFrame(5, 5, 120));

    expect(guidance.lighting.passed).toBe(true);
    expect(guidance.sharpness).toEqual({
      passed: false,
      reason: 'Mantén el documento quieto y limpia el lente de la cámara.',
    });
  });

  it('normalizes and clamps detector boxes for responsive overlays', () => {
    expect(
      normalizeFaceBoxes({
        faces: [detectedFace[0], { originX: -20, originY: 450, width: 100, height: 80 }],
        frame: { width: 640, height: 480 },
      }),
    ).toEqual([
      { left: 10, top: 10, width: 20, height: 20 },
      { left: 0, top: 93.75, width: 12.5, height: 6.25 },
    ]);
    expect(normalizeFaceBoxes({ faces: detectedFace, frame: { width: 0, height: 480 } })).toEqual(
      [],
    );
  });

  it('accounts for object-fit cover cropping when positioning live face boxes', () => {
    expect(
      normalizeFaceBoxes({
        faces: detectedFace,
        frame: { width: 640, height: 480 },
        display: { width: 800, height: 500 },
      }),
    ).toEqual([{ left: 10, top: 2, width: 20, height: 24 }]);
  });

  it('clips partial horizontal cover crops and omits fully cropped boxes', () => {
    const boxes = normalizeFaceBoxes({
      faces: [detectedFace[0], { originX: 0, originY: 100, width: 50, height: 50 }],
      frame: { width: 640, height: 480 },
      display: { width: 500, height: 800 },
    });

    expect(boxes).toHaveLength(1);
    expect(boxes[0].left).toBe(0);
    expect(boxes[0].top).toBe(10);
    expect(boxes[0].width).toBeCloseTo(7.33, 2);
    expect(boxes[0].height).toBe(20);
  });
});

function solidFrame(width: number, height: number, value: number) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < width * height; index += 1) {
    data.set([value, value, value, 255], index * 4);
  }
  return { data, width, height };
}

function frameWithAlternatingPixels(width: number, height: number) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < width * height; index += 1) {
    const value = index % 2 === 0 ? 40 : 210;
    data.set([value, value, value, 255], index * 4);
  }
  return { data, width, height };
}
