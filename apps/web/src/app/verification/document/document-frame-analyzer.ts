import { FaceBox, IMAGE_GUIDANCE_THRESHOLDS } from '../camera/capture/capture-guidance';
import { readDownscaledVideoFrame } from '../camera/capture/downscaled-frame-reader';
import {
  DocumentGuidance,
  evaluateDocumentGuidance,
  NormalizedFaceBox,
  normalizeFaceBoxes,
} from './document-guidance';

interface DocumentFaceDetector {
  detect(video: HTMLVideoElement, timestamp: number): readonly FaceBox[];
}

export interface DocumentFrameAnalysis {
  readonly guidance: DocumentGuidance;
  readonly faceBoxes: readonly NormalizedFaceBox[];
}

export class DocumentFrameAnalyzer {
  constructor(private readonly detector: DocumentFaceDetector) {}

  analyze(
    video: HTMLVideoElement,
    canvas: HTMLCanvasElement,
    timestamp: number,
  ): DocumentFrameAnalysis {
    const faces = this.detector.detect(video, timestamp);
    const frame = readDownscaledVideoFrame(video, canvas, IMAGE_GUIDANCE_THRESHOLDS.analysisWidth);
    const displayWidth = video.clientWidth || video.videoWidth;
    const displayHeight = video.clientHeight || video.videoHeight;

    return {
      guidance: evaluateDocumentGuidance(faces, frame),
      faceBoxes: normalizeFaceBoxes({
        faces,
        frame: { width: video.videoWidth, height: video.videoHeight },
        display: { width: displayWidth, height: displayHeight },
      }),
    };
  }
}
