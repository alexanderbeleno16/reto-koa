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
import {
  CapturedImageController,
  CapturedImageFailure,
} from '../../camera/capture/captured-image-controller';
import {
  CAPTURE_ENCODING_TIMEOUT_MS,
  CAPTURE_PLAYBACK_TIMEOUT_MS,
} from '../../camera/capture/capture-lifecycle';
import { IMAGE_GUIDANCE_THRESHOLDS } from '../../camera/capture/capture-guidance';
import {
  CaptureInitializationTimeoutError,
  LiveCaptureSessionController,
} from '../../camera/capture/live-capture-session';
import { ModalInteractionController } from '../../camera/capture/modal-interaction-controller';
import {
  focusPendingCaptureAction,
  scheduleStableAnnouncement,
} from '../../camera/capture/capture-view-state';
import {
  allDocumentGuidancePassed,
  DocumentGuidance,
  EMPTY_DOCUMENT_GUIDANCE,
  evaluateDocumentGuidance,
  NormalizedFaceBox,
  normalizeFaceBoxes,
} from '../document-guidance';
import { DOCUMENT_TYPE_LABELS, DocumentType } from '../../flow/verification.models';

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
  readonly documentTypeLabel = computed(() => DOCUMENT_TYPE_LABELS[this.documentType()]);
  readonly rejectionReasons = computed(() =>
    Object.values(this.guidance()).flatMap((check) =>
      check.passed || check.reason === null ? [] : [check.reason],
    ),
  );
  readonly guidanceStatusAnnouncement = signal('');
  private readonly updateGuidanceAnnouncement = effect((onCleanup) => {
    if (this.detectorStatus() !== 'ready' || this.previewUrl() !== null) {
      this.guidanceStatusAnnouncement.set('');
      return;
    }

    const guidance = this.guidance();
    const pendingChecks = [
      guidance.lighting.passed ? null : 'iluminación',
      guidance.face.passed ? null : 'rostro',
      guidance.sharpness.passed ? null : 'nitidez',
    ].filter((label): label is string => label !== null);

    const announcement =
      pendingChecks.length === 0
        ? 'Guía en vivo. Iluminación, rostro y nitidez correctos.'
        : `Guía en vivo. Revisa: ${pendingChecks.join(', ')}.`;
    scheduleStableAnnouncement(this.guidanceStatusAnnouncement, announcement, onCleanup);
  });

  private readonly document = inject(DOCUMENT);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly detector = inject(MediaPipeFaceDetectorAdapter);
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
    analysisIntervalMs: IMAGE_GUIDANCE_THRESHOLDS.analysisIntervalMilliseconds,
    getStream: () => this.stream(),
    getVideo: () => this.video()?.nativeElement,
    getPreviewUrl: () => this.previewUrl(),
    onPreparing: () => this.prepareGuidance(),
    onReady: () => this.markGuidanceReady(),
    onReset: () => this.resetViewState(),
    onPlaybackFailure: (error) => this.handlePlaybackFailure(error),
    onInitializationFailure: (error) => this.handleInitializationFailure(error),
    onAnalysisFailure: (error) => this.handleAnalysisFailure(error),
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
    onFailure: (failure) => this.handleCaptureFailure(failure),
    onPlaybackUnavailable: (error) => this.handlePlaybackFailure(error),
    onPreviewReady: () => {
      this.faceBoxes.set([]);
      this.pendingFocus.set('retake');
    },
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

  async handleVideoReady(): Promise<void> {
    const stream = this.stream();
    const video = this.video()?.nativeElement;
    if (stream === null || video === undefined || video.srcObject !== stream) {
      return;
    }

    await this.session.startInitial();
  }

  retryGuidance(): void {
    const stream = this.stream();
    const video = this.video()?.nativeElement;
    if (stream === null || video === undefined) {
      return;
    }

    this.rejectionVisible.set(false);
    this.technicalFailure.set(null);
    this.playbackFailure.set(false);
    this.faceBoxes.set([]);
    void this.session.retry();
  }

  captureDocument(): void {
    if (!this.captureReady() || this.previewUrl() !== null) {
      return;
    }

    if (!allDocumentGuidancePassed(this.guidance())) {
      this.rejectionVisible.set(true);
      queueMicrotask(() => this.rejectionAction()?.nativeElement.focus());
      return;
    }

    const video = this.video()?.nativeElement;
    if (video === undefined || video.videoWidth === 0 || video.videoHeight === 0) {
      this.showCaptureFailure(
        'El cuadro de la cámara aún no está listo. Espera un momento y vuelve a intentarlo.',
      );
      return;
    }

    const generation = this.session.beginWork();
    video.pause();
    this.captureReady.set(false);
    this.capturedImage.capture(video, generation);
  }

  retake(): void {
    const video = this.video()?.nativeElement;
    if (video === undefined || this.detectorStatus() !== 'ready') {
      return;
    }

    this.capturedImage.clearPreview();
    this.rejectionVisible.set(false);
    this.technicalFailure.set(null);
    this.playbackFailure.set(false);
    this.captureReady.set(false);
    this.capturing.set(false);
    this.faceBoxes.set([]);

    void this.session.resume().then(() => {
      if (this.captureReady()) {
        this.pendingFocus.set('capture');
      }
    });
  }

  continueWithDocument(): void {
    const blob = this.capturedBlob();
    if (this.previewUrl() !== null && blob !== null) {
      this.continue.emit(blob);
    }
  }

  dismissRejection(): void {
    this.rejectionVisible.set(false);
    this.pendingFocus.set('capture');
  }

  dismissTechnicalFailure(): void {
    if (!this.captureReady()) {
      this.technicalFailure.set(null);
      this.playbackFailure.set(true);
      this.detectorStatus.set('error');
      this.detectorError.set('La cámara todavía no está lista. Reinicia la cámara para continuar.');
      this.pendingFocus.set('camera');
      return;
    }

    this.technicalFailure.set(null);
    this.pendingFocus.set('capture');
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
    this.faceBoxes.set([]);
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

  private handleInitializationFailure(error: unknown): void {
    console.error('Document face detector initialization failed.', error);
    this.detectorStatus.set('error');
    this.detectorError.set(
      error instanceof CaptureInitializationTimeoutError
        ? 'La guía en vivo agotó el tiempo de espera durante la carga. Selecciona «Reintentar guía».'
        : 'No se pudo iniciar la guía en vivo. Selecciona «Reintentar guía» o usa un navegador compatible.',
    );
    this.captureReady.set(false);
    this.guidance.set(EMPTY_DOCUMENT_GUIDANCE);
    this.faceBoxes.set([]);
  }

  private handleCaptureFailure(failure: CapturedImageFailure): void {
    switch (failure.kind) {
      case 'context-unavailable':
        this.showCaptureFailure(
          'El navegador no pudo preparar la foto del documento. Selecciona «Intentar de nuevo».',
        );
        return;
      case 'encoding-timeout':
        console.warn('Document capture encoding failed.', failure.error);
        this.showCaptureFailure(
          'La foto del documento agotó el tiempo de preparación. Selecciona «Intentar de nuevo».',
        );
        return;
      case 'encoding-failed':
        console.warn('Document capture encoding failed.', failure.error);
        this.showCaptureFailure(
          'No se pudo preparar la foto del documento. Selecciona «Intentar de nuevo».',
        );
        return;
      case 'empty-blob':
        this.showCaptureFailure(
          'El navegador devolvió una foto vacía. Selecciona «Intentar de nuevo».',
        );
        return;
      case 'preview-failed':
        console.warn('Document preview creation failed.', failure.error);
        this.showCaptureFailure(
          'No se pudo crear la vista previa del documento. Selecciona «Intentar de nuevo».',
        );
    }
  }

  private analyzeFrame(video: HTMLVideoElement, timestamp: number): void {
    const faces = this.detector.detect(video, timestamp);
    const frame = this.readDownscaledFrame(video);
    this.guidance.set(evaluateDocumentGuidance(faces, frame));
    const displayWidth = video.clientWidth || video.videoWidth;
    const displayHeight = video.clientHeight || video.videoHeight;
    this.faceBoxes.set(
      normalizeFaceBoxes({
        faces,
        frame: { width: video.videoWidth, height: video.videoHeight },
        display: { width: displayWidth, height: displayHeight },
      }),
    );
  }

  private handleAnalysisFailure(error: unknown): void {
    console.error('Document frame analysis failed.', error);
    this.detectorStatus.set('error');
    this.detectorError.set(
      'La guía en vivo se detuvo inesperadamente. Selecciona «Reintentar guía».',
    );
    this.captureReady.set(false);
    this.guidance.set(EMPTY_DOCUMENT_GUIDANCE);
    this.faceBoxes.set([]);
  }

  private readDownscaledFrame(video: HTMLVideoElement): ImageData {
    const canvas = this.analysisCanvas().nativeElement;
    canvas.width = IMAGE_GUIDANCE_THRESHOLDS.analysisWidth;
    canvas.height = Math.max(
      1,
      Math.round((IMAGE_GUIDANCE_THRESHOLDS.analysisWidth * video.videoHeight) / video.videoWidth),
    );
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (context === null) {
      throw new Error('Canvas analysis is unavailable.');
    }
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    return context.getImageData(0, 0, canvas.width, canvas.height);
  }

  private handlePlaybackFailure(error: unknown): void {
    console.warn('Document camera playback failed.', error);
    this.detectorStatus.set('error');
    this.detectorError.set(
      'No se pudo reproducir la cámara en vivo. Reinicia la cámara para continuar.',
    );
    this.playbackFailure.set(true);
    this.captureReady.set(false);
    this.capturing.set(false);
    this.pendingFocus.set('camera');
  }

  private showCaptureFailure(reason: string): void {
    this.technicalFailure.set(reason);
    this.pendingFocus.set('technical');
  }
}
