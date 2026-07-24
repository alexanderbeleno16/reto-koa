import { DOCUMENT } from '@angular/common';
import { inject, Injectable } from '@angular/core';
import { FaceDetector, FilesetResolver } from '@mediapipe/tasks-vision';
import { FaceBox } from '../capture/capture-guidance';

const MEDIAPIPE_WASM_PATH = 'assets/mediapipe/wasm';
const FACE_DETECTOR_MODEL_PATH = 'assets/mediapipe/models/blaze_face_short_range.tflite';
const FACE_DETECTION_CONFIDENCE = 0.6;

@Injectable({ providedIn: 'root' })
export class MediaPipeFaceDetectorAdapter {
  private readonly document = inject(DOCUMENT);
  private detector: FaceDetector | null = null;
  private generation = 0;

  async initialize(): Promise<boolean> {
    this.close();
    const generation = this.generation;
    const vision = await FilesetResolver.forVisionTasks(this.localAssetUrl(MEDIAPIPE_WASM_PATH));
    if (generation !== this.generation) {
      return false;
    }

    const detector = await FaceDetector.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: this.localAssetUrl(FACE_DETECTOR_MODEL_PATH),
        delegate: 'CPU',
      },
      runningMode: 'VIDEO',
      minDetectionConfidence: FACE_DETECTION_CONFIDENCE,
    });

    if (generation !== this.generation) {
      detector.close();
      return false;
    }

    this.detector = detector;
    return true;
  }

  detect(source: HTMLVideoElement | ImageBitmap, timestamp: number): readonly FaceBox[] {
    if (this.detector === null) {
      throw new Error('The face detector is not initialized.');
    }

    return this.detector.detectForVideo(source, timestamp).detections.flatMap((detection) => {
      const box = detection.boundingBox;
      return box === undefined
        ? []
        : [
            {
              originX: box.originX,
              originY: box.originY,
              width: box.width,
              height: box.height,
            },
          ];
    });
  }

  close(): void {
    this.generation += 1;
    this.detector?.close();
    this.detector = null;
  }

  private localAssetUrl(path: string): string {
    return new URL(path, this.document.baseURI).toString();
  }
}
