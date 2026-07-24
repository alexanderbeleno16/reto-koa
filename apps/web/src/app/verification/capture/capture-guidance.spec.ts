import { evaluateImageGuidance, IMAGE_GUIDANCE_THRESHOLDS } from './capture-guidance';

describe('capture guidance thresholds', () => {
  const messages = {
    lowLight: 'low',
    highLight: 'high',
    blur: 'blur',
  };

  it('pins the numeric image-guidance policy', () => {
    expect(IMAGE_GUIDANCE_THRESHOLDS).toMatchObject({
      minimumLuminance: 65,
      maximumLuminance: 220,
      minimumSharpnessScore: 120,
    });
  });

  it.each([
    [64, false, 'low'],
    [65, true, null],
    [66, true, null],
    [219, true, null],
    [220, true, null],
    [221, false, 'high'],
  ])('evaluates luminance %s at literal boundaries', (luminance, passed, reason) => {
    expect(evaluateImageGuidance(luminance, 120, messages).lighting).toEqual({ passed, reason });
  });

  it.each([
    [119, false, 'blur'],
    [120, true, null],
    [121, true, null],
  ])('evaluates sharpness %s at literal boundaries', (sharpness, passed, reason) => {
    expect(evaluateImageGuidance(128, sharpness, messages).sharpness).toEqual({
      passed,
      reason,
    });
  });
});
