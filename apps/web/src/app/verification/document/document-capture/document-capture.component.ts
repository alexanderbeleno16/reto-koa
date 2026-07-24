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
import { CaptureExperienceController } from '../../camera/capture/capture-experience-controller';
import { CaptureInteractionController } from '../../camera/capture/capture-interaction-controller';
import { CapturedImageController } from '../../camera/capture/captured-image-controller';
import {
  CAPTURE_ENCODING_TIMEOUT_MS,
  CAPTURE_PLAYBACK_TIMEOUT_MS,
} from '../../camera/capture/capture-lifecycle';
import { IMAGE_GUIDANCE_THRESHOLDS } from '../../camera/capture/capture-guidance';
import { LiveCaptureSessionController } from '../../camera/capture/live-capture-session';
import { ModalInteractionController } from '../../camera/capture/modal-interaction-controller';
import {
  focusPendingCaptureAction,
  scheduleStableAnnouncement,
} from '../../camera/capture/capture-view-state';
import {
  allDocumentGuidancePassed,
  DocumentGuidance,
  EMPTY_DOCUMENT_GUIDANCE,
  NormalizedFaceBox,
} from '../document-guidance';
import { DOCUMENT_TYPE_LABELS, DocumentType } from '../document.models';
import { DocumentFrameAnalyzer } from '../document-frame-analyzer';
import {
  DOCUMENT_CAMERA_NOT_READY_MESSAGE,
  DOCUMENT_CAPTURE_FRAME_NOT_READY_MESSAGE,
  DocumentFeedback,
  documentAnalysisFailureFeedback,
  documentCaptureFailureFeedback,
  documentGuidanceAnnouncement,
  documentInitializationFailureFeedback,
  documentPlaybackFailureFeedback,
  documentRejectionReasons,
} from '../document-feedback-policy';
import {
  DOCUMENT_UPLOAD_ACCEPT,
  DocumentUploadController,
} from '../document-upload-controller';

type DetectorStatus = 'waiting' | 'loading' | 'ready' | 'error';

const DEFAULT_GUIDANCE_INITIALIZATION_TIMEOUT_MS = 10_000;

export const DOCUMENT_GUIDANCE_INITIALIZATION_TIMEOUT_MS = new InjectionToken<number>(
  'Document guidance initialization timeout in milliseconds',
  { factory: () => DEFAULT_GUIDANCE_INITIALIZATION_TIMEOUT_MS },
);

@Component({
  selector: 'app-document-capture',
  templateUrl: './document-capture.component.html',
  styleUrl: './document-capture.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DocumentCaptureComponent implements OnDestroy {
  readonly stream = input<MediaStream | null>(null);
  readonly documentType = input.required<DocumentType>();
  readonly continue = output<Blob>();
  readonly reacquireCamera = output<void>();
  readonly detectorStatus = signal<DetectorStatus>('waiting');
  readonly detectorError = signal<string | null>(null);
  readonly captureReady = signal(false);
  readonly capturing = signal(false);
  readonly guidance = signal<DocumentGuidance>(EMPTY_DOCUMENT_GUIDANCE);
  readonly faceBoxes = signal<readonly NormalizedFaceBox[]>([]);
  readonly previewUrl = signal<string | null>(null);
  readonly capturedBlob = signal<Blob | null>(null);
  readonly rejectionVisible = signal(false);
  readonly technicalFailure = signal<string | null>(null);
  readonly playbackFailure = signal(false);
  readonly uploadProcessing = signal(false);
  readonly uploadError = signal<string | null>(null);
  readonly uploadedPreview = signal(false);
  readonly documentUploadAccept = DOCUMENT_UPLOAD_ACCEPT;
  readonly documentTypeLabel = computed(() => DOCUMENT_TYPE_LABELS[this.documentType()]);
  readonly rejectionReasons = computed(() => documentRejectionReasons(this.guidance()));
  readonly uploadDisabled = computed(
    () =>
      this.uploadProcessing() ||
      this.capturing() ||
      this.detectorStatus() !== 'ready' ||
      this.previewUrl() !== null,
  );
  readonly guidanceStatusAnnouncement = signal('');
  private readonly updateGuidanceAnnouncement = effect((onCleanup) => {
    if (this.detectorStatus() !== 'ready' || this.previewUrl() !== null) {
      this.guidanceStatusAnnouncement.set('');
      return;
    }

    const announcement = documentGuidanceAnnouncement(this.guidance());
    scheduleStableAnnouncement(this.guidanceStatusAnnouncement, announcement, onCleanup);
  });

  private readonly document = inject(DOCUMENT);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly detector = inject(MediaPipeFaceDetectorAdapter);
  private readonly frameAnalyzer = new DocumentFrameAnalyzer(this.detector);
  private readonly initializationTimeoutMs = inject(DOCUMENT_GUIDANCE_INITIALIZATION_TIMEOUT_MS);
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
  private readonly fileInput = viewChild<ElementRef<HTMLInputElement>>('fileInput');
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
  private readonly session = new LiveCaptureSessionController({
    detector: this.detector,
    playbackTimeoutMs: this.playbackTimeoutMs,
    initializationTimeoutMs: this.initializationTimeoutMs,
    analysisIntervalMs: IMAGE_GUIDANCE_THRESHOLDS.analysisIntervalMilliseconds,
    getStream: () => this.stream(),
    getVideo: () => this.video()?.nativeElement,
    getPreviewUrl: () => this.previewUrl(),
    onPreparing: () => this.prepareGuidance(),
    onReady: () => this.markGuidanceReady(),
    onReset: () => this.resetViewState(),
    onPlaybackFailure: (error) =>
      this.handlePlaybackFailure(documentPlaybackFailureFeedback(error)),
    onInitializationFailure: (error) =>
      this.handleGuidanceFailure(documentInitializationFailureFeedback(error)),
    onAnalysisFailure: (error) =>
      this.handleGuidanceFailure(documentAnalysisFailureFeedback(error)),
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
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
    },
    onFailure: (failure) => this.handleCaptureFailure(documentCaptureFailureFeedback(failure)),
    onPlaybackUnavailable: (error) =>
      this.handlePlaybackFailure(documentPlaybackFailureFeedback(error)),
    onPreviewReady: () => {
      this.uploadedPreview.set(false);
      this.faceBoxes.set([]);
      this.pendingFocus.set('retake');
    },
  });
  private readonly documentUpload = new DocumentUploadController({
    document: this.document,
    session: this.session,
    detector: this.detector,
    encodingTimeoutMs: this.encodingTimeoutMs,
    setProcessing: (processing) => {
      this.uploadProcessing.set(processing);
      if (processing) {
        this.captureReady.set(false);
      }
    },
    setError: (message) => this.uploadError.set(message),
    setGuidance: (guidance) => {
      this.guidance.set(guidance);
      this.faceBoxes.set([]);
    },
    invalidateAcceptedBlob: () => this.capturedBlob.set(null),
    clearPreview: () => this.capturedImage.clearPreview(),
    acceptPreview: (blob, url) => {
      this.uploadedPreview.set(true);
      this.capturedBlob.set(blob);
      this.previewUrl.set(url);
      this.pendingFocus.set('retake');
    },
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
    isGuidanceAccepted: () => allDocumentGuidancePassed(this.guidance()),
    resetForRetry: () => this.faceBoxes.set([]),
    resetForRetake: () => this.faceBoxes.set([]),
    onFrameUnavailable: () => this.showCaptureFailure(DOCUMENT_CAPTURE_FRAME_NOT_READY_MESSAGE),
    focusRejection: () => this.rejectionAction()?.nativeElement.focus(),
    requestCaptureFocus: () => this.pendingFocus.set('capture'),
    requestCameraFocus: () => this.pendingFocus.set('camera'),
    onCameraNotReady: () => {
      this.detectorStatus.set('error');
      this.detectorError.set(DOCUMENT_CAMERA_NOT_READY_MESSAGE);
    },
    acceptBlob: (blob) => this.continue.emit(blob),
  });
  private readonly experience = new CaptureExperienceController({
    session: this.session,
    capturedImage: this.capturedImage,
    modal: new ModalInteractionController(this.document, this.host),
  });

  private readonly bindStream = effect((onCleanup) => {
    this.experience.syncStream(this.stream(), this.video()?.nativeElement, onCleanup);
  });

  private readonly lockScrollForRejection = effect((onCleanup) => {
    this.experience.syncBlockingModal(
      this.rejectionVisible() || this.technicalFailure() !== null,
      onCleanup,
    );
  });

  handleVideoReady(): Promise<void> {
    return this.interaction.videoReady();
  }

  retryGuidance(): void {
    this.interaction.retryGuidance();
  }

  captureDocument(): void {
    if (this.uploadDisabled()) {
      return;
    }
    this.interaction.capture();
  }

  openDocumentUpload(): void {
    if (this.uploadDisabled()) {
      return;
    }
    const input = this.fileInput()?.nativeElement;
    if (input === undefined) {
      return;
    }
    input.value = '';
    input.click();
  }

  selectDocumentFile(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.item(0);
    input.value = '';
    if (file === null || file === undefined || this.uploadDisabled()) {
      return;
    }

    this.video()?.nativeElement.pause();
    this.documentUpload.select(file);
  }

  retake(): void {
    this.documentUpload.cancel();
    this.uploadedPreview.set(false);
    this.interaction.retake();
  }

  rotateUploadedDocument(direction: -1 | 1): void {
    this.documentUpload.rotate(direction);
  }

  continueWithDocument(): void {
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
    this.documentUpload.destroy();
    this.experience.destroy(this.video()?.nativeElement, () => this.faceBoxes.set([]));
  }

  private prepareGuidance(): void {
    this.detectorStatus.set('loading');
    this.detectorError.set(null);
    this.captureReady.set(false);
    this.guidance.set(EMPTY_DOCUMENT_GUIDANCE);
    this.faceBoxes.set([]);
  }

  private markGuidanceReady(): void {
    this.detectorStatus.set('ready');
    this.detectorError.set(null);
    this.playbackFailure.set(false);
    this.captureReady.set(true);
  }

  private resetViewState(): void {
    this.documentUpload.cancel();
    this.uploadedPreview.set(false);
    this.capturedImage.clearPreview();
    this.detectorStatus.set('waiting');
    this.detectorError.set(null);
    this.captureReady.set(false);
    this.capturing.set(false);
    this.rejectionVisible.set(false);
    this.technicalFailure.set(null);
    this.playbackFailure.set(false);
    this.guidance.set(EMPTY_DOCUMENT_GUIDANCE);
    this.faceBoxes.set([]);
  }

  private handleGuidanceFailure(feedback: DocumentFeedback): void {
    this.writeFeedbackLog(feedback);
    this.detectorStatus.set('error');
    this.detectorError.set(feedback.userMessage);
    this.captureReady.set(false);
    this.guidance.set(EMPTY_DOCUMENT_GUIDANCE);
    this.faceBoxes.set([]);
  }

  private handleCaptureFailure(feedback: DocumentFeedback): void {
    this.writeFeedbackLog(feedback);
    this.showCaptureFailure(feedback.userMessage);
  }

  private analyzeFrame(video: HTMLVideoElement, timestamp: number): void {
    const analysis = this.frameAnalyzer.analyze(
      video,
      this.analysisCanvas().nativeElement,
      timestamp,
    );
    this.guidance.set(analysis.guidance);
    this.faceBoxes.set(analysis.faceBoxes);
  }

  private handlePlaybackFailure(feedback: DocumentFeedback): void {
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

  private writeFeedbackLog(feedback: DocumentFeedback): void {
    const log = feedback.log;
    if (log?.level === 'error') {
      console.error(log.message, log.error);
    } else if (log?.level === 'warn') {
      console.warn(log.message, log.error);
    }
  }
}
