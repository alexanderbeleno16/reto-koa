import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  InjectionToken,
  input,
  OnDestroy,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { MediaPipeFaceDetectorAdapter } from '../../camera/detection/mediapipe-face-detector.adapter';
import { CaptureInteractionController } from '../../camera/capture/capture-interaction-controller';
import { CapturedImageController } from '../../camera/capture/captured-image-controller';
import {
  CAPTURE_ENCODING_TIMEOUT_MS,
  CAPTURE_PLAYBACK_TIMEOUT_MS,
} from '../../camera/capture/capture-lifecycle';
import { LiveCaptureSessionController } from '../../camera/capture/live-capture-session';
import { ModalInteractionController } from '../../camera/capture/modal-interaction-controller';
import {
  focusPendingCaptureAction,
  scheduleStableAnnouncement,
} from '../../camera/capture/capture-view-state';
import {
  allGuidancePassed,
  EMPTY_SELFIE_GUIDANCE,
  SelfieGuidance,
  SELFIE_GUIDANCE_THRESHOLDS,
} from '../selfie-guidance';
import { SelfieFrameAnalyzer } from '../selfie-frame-analyzer';
import {
  SELFIE_CAMERA_NOT_READY_MESSAGE,
  SELFIE_CAPTURE_FRAME_NOT_READY_MESSAGE,
  SelfieFeedback,
  selfieAnalysisFailureFeedback,
  selfieCaptureFailureFeedback,
  selfieGuidanceAnnouncement,
  selfieInitializationFailureFeedback,
  selfiePlaybackFailureFeedback,
  selfieRejectionReasons,
} from '../selfie-feedback-policy';

type DetectorStatus = 'waiting' | 'loading' | 'ready' | 'error';

const DEFAULT_GUIDANCE_INITIALIZATION_TIMEOUT_MS = 10_000;

export const SELFIE_GUIDANCE_INITIALIZATION_TIMEOUT_MS = new InjectionToken<number>(
  'Selfie guidance initialization timeout in milliseconds',
  { factory: () => DEFAULT_GUIDANCE_INITIALIZATION_TIMEOUT_MS },
);

@Component({
  selector: 'app-selfie-capture',
  templateUrl: './selfie-capture.component.html',
  styleUrl: './selfie-capture.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SelfieCaptureComponent implements OnDestroy {
  readonly stream = input<MediaStream | null>(null);
  readonly continue = output<Blob>();
  readonly reacquireCamera = output<void>();
  readonly detectorStatus = signal<DetectorStatus>('waiting');
  readonly detectorError = signal<string | null>(null);
  readonly captureReady = signal(false);
  readonly capturing = signal(false);
  readonly guidance = signal<SelfieGuidance>(EMPTY_SELFIE_GUIDANCE);
  readonly previewUrl = signal<string | null>(null);
  readonly capturedBlob = signal<Blob | null>(null);
  readonly rejectionVisible = signal(false);
  readonly technicalFailure = signal<string | null>(null);
  readonly playbackFailure = signal(false);
  readonly rejectionReasons = computed(() => selfieRejectionReasons(this.guidance()));
  readonly facePositioned = computed(() => this.guidance().face.passed);
  readonly guidanceStatusAnnouncement = signal('');
  private readonly updateGuidanceAnnouncement = effect((onCleanup) => {
    if (this.detectorStatus() !== 'ready' || this.previewUrl() !== null) {
      this.guidanceStatusAnnouncement.set('');
      return;
    }

    const announcement = selfieGuidanceAnnouncement(this.guidance());
    scheduleStableAnnouncement(this.guidanceStatusAnnouncement, announcement, onCleanup);
  });

  private readonly document = inject(DOCUMENT);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly detector = inject(MediaPipeFaceDetectorAdapter);
  private readonly frameAnalyzer = new SelfieFrameAnalyzer(this.detector);
  private readonly initializationTimeoutMs = inject(SELFIE_GUIDANCE_INITIALIZATION_TIMEOUT_MS);
  private readonly encodingTimeoutMs = inject(CAPTURE_ENCODING_TIMEOUT_MS);
  private readonly playbackTimeoutMs = inject(CAPTURE_PLAYBACK_TIMEOUT_MS);
  private readonly video = viewChild<ElementRef<HTMLVideoElement>>('video');
  private readonly analysisCanvas =
    viewChild.required<ElementRef<HTMLCanvasElement>>('analysisCanvas');
  private readonly rejectionAction = viewChild<ElementRef<HTMLButtonElement>>('rejectionAction');
  private readonly technicalRecoveryAction =
    viewChild<ElementRef<HTMLButtonElement>>('technicalRecoveryAction');
  private readonly cameraRecoveryAction =
    viewChild<ElementRef<HTMLButtonElement>>('cameraRecoveryAction');
  private readonly retakeAction = viewChild<ElementRef<HTMLButtonElement>>('retakeAction');
  private readonly captureAction = viewChild<ElementRef<HTMLButtonElement>>('captureAction');
  private readonly pendingFocus = signal<'capture' | 'retake' | 'technical' | 'camera' | null>(
    null,
  );
  private readonly focusPendingAction = effect(() => {
    focusPendingCaptureAction(this.pendingFocus, {
      capture: this.captureAction(),
      retake: this.retakeAction(),
      technical: this.technicalRecoveryAction(),
      camera: this.cameraRecoveryAction(),
    });
  });
  private readonly rejectionModal = new ModalInteractionController(this.document, this.host);
  private readonly session = new LiveCaptureSessionController({
    detector: this.detector,
    playbackTimeoutMs: this.playbackTimeoutMs,
    initializationTimeoutMs: this.initializationTimeoutMs,
    analysisIntervalMs: SELFIE_GUIDANCE_THRESHOLDS.analysisIntervalMilliseconds,
    getStream: () => this.stream(),
    getVideo: () => this.video()?.nativeElement,
    getPreviewUrl: () => this.previewUrl(),
    onPreparing: () => this.prepareGuidance(),
    onReady: () => this.markGuidanceReady(),
    onReset: () => this.resetViewState(),
    onPlaybackFailure: (error) => this.handlePlaybackFailure(selfiePlaybackFailureFeedback(error)),
    onInitializationFailure: (error) =>
      this.handleGuidanceFailure(selfieInitializationFailureFeedback(error)),
    onAnalysisFailure: (error) => this.handleGuidanceFailure(selfieAnalysisFailureFeedback(error)),
    analyzeFrame: (video, timestamp) => this.analyzeFrame(video, timestamp),
  });
  private readonly capturedImage = new CapturedImageController({
    document: this.document,
    session: this.session,
    state: {
      capturing: this.capturing,
      previewUrl: this.previewUrl,
      capturedBlob: this.capturedBlob,
    },
    encodingTimeoutMs: this.encodingTimeoutMs,
    isCaptureCurrent: () => this.stream() !== null,
    getVideo: () => this.video()?.nativeElement,
    drawFrame: (context, canvas, video) => {
      context.translate(canvas.width, 0);
      context.scale(-1, 1);
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
    },
    onFailure: (failure) => this.handleCaptureFailure(selfieCaptureFailureFeedback(failure)),
    onPlaybackUnavailable: (error) =>
      this.handlePlaybackFailure(selfiePlaybackFailureFeedback(error)),
    onPreviewReady: () => this.pendingFocus.set('retake'),
  });
  private readonly interaction = new CaptureInteractionController({
    session: this.session,
    capturedImage: this.capturedImage,
    state: {
      captureReady: this.captureReady,
      capturing: this.capturing,
      previewUrl: this.previewUrl,
      capturedBlob: this.capturedBlob,
      rejectionVisible: this.rejectionVisible,
      technicalFailure: this.technicalFailure,
      playbackFailure: this.playbackFailure,
    },
    getStream: () => this.stream(),
    getVideo: () => this.video()?.nativeElement,
    canRetake: () => this.detectorStatus() === 'ready',
    isGuidanceAccepted: () => allGuidancePassed(this.guidance()),
    resetForRetry: () => this.guidance.set(EMPTY_SELFIE_GUIDANCE),
    onFrameUnavailable: () => this.showCaptureFailure(SELFIE_CAPTURE_FRAME_NOT_READY_MESSAGE),
    focusRejection: () => this.rejectionAction()?.nativeElement.focus(),
    requestCaptureFocus: () => this.pendingFocus.set('capture'),
    requestCameraFocus: () => this.pendingFocus.set('camera'),
    onCameraNotReady: () => {
      this.detectorStatus.set('error');
      this.detectorError.set(SELFIE_CAMERA_NOT_READY_MESSAGE);
    },
    acceptBlob: (blob) => this.continue.emit(blob),
  });

  private readonly bindStream = effect((onCleanup) => {
    const stream = this.stream();
    const video = this.video()?.nativeElement;
    this.session.syncStream(stream, video);
    if (stream !== null && video !== undefined) {
      onCleanup(() => this.session.cleanupStreamBinding(stream, video));
    }
  });

  private readonly lockScrollForRejection = effect((onCleanup) => {
    if (!this.rejectionVisible() && this.technicalFailure() === null) {
      return;
    }

    this.rejectionModal.activate();
    onCleanup(() => {
      this.rejectionModal.restore();
    });
  });

  handleVideoReady(): Promise<void> {
    return this.interaction.videoReady();
  }

  retryGuidance(): void {
    this.interaction.retryGuidance();
  }

  captureSelfie(): void {
    this.interaction.capture();
  }

  retake(): void {
    this.interaction.retake();
  }

  continueWithSelfie(): void {
    this.interaction.accept();
  }

  dismissRejection(): void {
    this.interaction.dismissRejection();
  }

  dismissTechnicalFailure(): void {
    this.interaction.dismissTechnicalFailure();
  }

  containTechnicalFailureFocus(event: Event): void {
    event.preventDefault();
    this.technicalRecoveryAction()?.nativeElement.focus();
  }

  requestCameraRecovery(): void {
    this.reacquireCamera.emit();
  }

  containRejectionFocus(event: Event): void {
    event.preventDefault();
    this.rejectionAction()?.nativeElement.focus();
  }

  ngOnDestroy(): void {
    this.rejectionModal.restore();
    this.session.destroy();
    this.capturedImage.clear();
    const video = this.video()?.nativeElement;
    if (video !== undefined) {
      video.pause();
      video.srcObject = null;
    }
  }

  private prepareGuidance(): void {
    this.detectorStatus.set('loading');
    this.detectorError.set(null);
    this.captureReady.set(false);
    this.guidance.set(EMPTY_SELFIE_GUIDANCE);
  }

  private markGuidanceReady(): void {
    this.detectorStatus.set('ready');
    this.detectorError.set(null);
    this.playbackFailure.set(false);
    this.captureReady.set(true);
  }

  private resetViewState(): void {
    this.capturedImage.clearPreview();
    this.detectorStatus.set('waiting');
    this.detectorError.set(null);
    this.captureReady.set(false);
    this.capturing.set(false);
    this.rejectionVisible.set(false);
    this.technicalFailure.set(null);
    this.playbackFailure.set(false);
    this.guidance.set(EMPTY_SELFIE_GUIDANCE);
  }

  private handleGuidanceFailure(feedback: SelfieFeedback): void {
    this.writeFeedbackLog(feedback);
    this.detectorStatus.set('error');
    this.detectorError.set(feedback.userMessage);
    this.captureReady.set(false);
    this.guidance.set(EMPTY_SELFIE_GUIDANCE);
  }

  private handleCaptureFailure(feedback: SelfieFeedback): void {
    this.writeFeedbackLog(feedback);
    this.showCaptureFailure(feedback.userMessage);
  }

  private analyzeFrame(video: HTMLVideoElement, timestamp: number): void {
    this.guidance.set(
      this.frameAnalyzer.analyze(video, this.analysisCanvas().nativeElement, timestamp),
    );
  }

  private handlePlaybackFailure(feedback: SelfieFeedback): void {
    this.writeFeedbackLog(feedback);
    this.detectorStatus.set('error');
    this.detectorError.set(feedback.userMessage);
    this.playbackFailure.set(true);
    this.captureReady.set(false);
    this.capturing.set(false);
    this.pendingFocus.set('camera');
  }

  private showCaptureFailure(reason: string): void {
    this.technicalFailure.set(reason);
    this.pendingFocus.set('technical');
  }

  private writeFeedbackLog(feedback: SelfieFeedback): void {
    const log = feedback.log;
    if (log?.level === 'error') {
      console.error(log.message, log.error);
    } else if (log?.level === 'warn') {
      console.warn(log.message, log.error);
    }
  }
}
