import { FaceBox } from '../camera/capture/capture-guidance';
import { readDownscaledVideoFrame } from '../camera/capture/downscaled-frame-reader';
import {
  analyzeFramePixels,
  evaluateFaceGuidance,
  SelfieGuidance,
  SELFIE_GUIDANCE_THRESHOLDS,
} from './selfie-guidance';

interface SelfieFaceDetector {
  detect(video: HTMLVideoElement, timestamp: number): readonly FaceBox[];
}

export class SelfieFrameAnalyzer {
  constructor(private readonly detector: SelfieFaceDetector) {}

  analyze(video: HTMLVideoElement, canvas: HTMLCanvasElement, timestamp: number): SelfieGuidance {
    const faces = this.detector.detect(video, timestamp);
    const frame = readDownscaledVideoFrame(video, canvas, SELFIE_GUIDANCE_THRESHOLDS.analysisWidth);
    const pixels = analyzeFramePixels(frame);

    return {
      lighting: pixels.lighting,
      face: evaluateFaceGuidance(faces, video.videoWidth, video.videoHeight),
      sharpness: pixels.sharpness,
    };
  }
}
