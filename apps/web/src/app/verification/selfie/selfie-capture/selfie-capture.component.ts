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
  CAPTURE_ENCODING_TIMEOUT_MS,
  CAPTURE_PLAYBACK_TIMEOUT_MS,
  CaptureEncodingTimeoutError,
  resolveCaptureDimensions,
} from '../../camera/capture/capture-lifecycle';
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
  allGuidancePassed,
  analyzeFramePixels,
  EMPTY_SELFIE_GUIDANCE,
  evaluateFaceGuidance,
  SelfieGuidance,
  SELFIE_GUIDANCE_THRESHOLDS,
} from '../selfie-guidance';

type DetectorStatus = 'waiting' | 'loading' | 'ready' | 'error';

const DEFAULT_GUIDANCE_INITIALIZATION_TIMEOUT_MS = 10_000;
const JPEG_CAPTURE_QUALITY = 0.9;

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
  readonly rejectionReasons = computed(() =>
    Object.values(this.guidance()).flatMap((check) =>
      check.passed || check.reason === null ? [] : [check.reason],
    ),
  );
  readonly facePositioned = computed(() => this.guidance().face.passed);
  readonly guidanceStatusAnnouncement = signal('');
  private readonly updateGuidanceAnnouncement = effect((onCleanup) => {
    if (this.detectorStatus() !== 'ready' || this.previewUrl() !== null) {
      this.guidanceStatusAnnouncement.set('');
      return;
    }

    const guidance = this.guidance();
    const pendingChecks = [
      guidance.lighting.passed ? null : 'iluminación',
      guidance.face.passed ? null : 'posición del rostro',
      guidance.sharpness.passed ? null : 'nitidez',
    ].filter((label): label is string => label !== null);

    const announcement =
      pendingChecks.length === 0
        ? 'Guía en vivo. Iluminación, posición del rostro y nitidez correctas.'
        : `Guía en vivo. Revisa: ${pendingChecks.join(', ')}.`;
    scheduleStableAnnouncement(this.guidanceStatusAnnouncement, announcement, onCleanup);
  });

  private readonly document = inject(DOCUMENT);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly detector = inject(MediaPipeFaceDetectorAdapter);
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
    onPlaybackFailure: (error) => this.handlePlaybackFailure(error),
    onInitializationFailure: (error) => this.handleInitializationFailure(error),
    onAnalysisFailure: (error) => this.handleAnalysisFailure(error),
    analyzeFrame: (video, timestamp) => this.analyzeFrame(video, timestamp),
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
    this.guidance.set(EMPTY_SELFIE_GUIDANCE);
    void this.session.retry();
  }

  captureSelfie(): void {
    if (!this.captureReady() || this.previewUrl() !== null) {
      return;
    }

    if (!allGuidancePassed(this.guidance())) {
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
    this.capturing.set(true);
    this.capturedBlob.set(null);

    try {
      const canvas = this.document.createElement('canvas');
      const captureSize = resolveCaptureDimensions({
        width: video.videoWidth,
        height: video.videoHeight,
      });
      canvas.width = captureSize.width;
      canvas.height = captureSize.height;
      const context = canvas.getContext('2d');
      if (context === null) {
        this.recoverCaptureFailure(
          'El navegador no pudo preparar la selfie. Selecciona «Intentar de nuevo».',
          generation,
        );
        return;
      }

      context.translate(canvas.width, 0);
      context.scale(-1, 1);
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      void this.session
        .encodeCanvas(
          canvas,
          generation,
          this.encodingTimeoutMs,
          'image/jpeg',
          JPEG_CAPTURE_QUALITY,
        )
        .then(
          (blob) => this.handleEncodedSelfie(blob, generation),
          (error: unknown) => {
            if (!this.session.isActive(generation)) {
              return;
            }
            console.warn('Selfie capture encoding failed.', error);
            this.recoverCaptureFailure(
              error instanceof CaptureEncodingTimeoutError
                ? 'La selfie agotó el tiempo de preparación. Selecciona «Intentar de nuevo».'
                : 'No se pudo preparar la selfie. Selecciona «Intentar de nuevo».',
              generation,
            );
          },
        );
    } catch (error) {
      console.warn('Selfie capture encoding failed.', error);
      this.recoverCaptureFailure(
        'No se pudo preparar la selfie. Selecciona «Intentar de nuevo».',
        generation,
      );
    }
  }

  retake(): void {
    const video = this.video()?.nativeElement;
    if (video === undefined || this.detectorStatus() !== 'ready') {
      return;
    }

    this.revokePreviewUrl();
    this.capturedBlob.set(null);
    this.rejectionVisible.set(false);
    this.technicalFailure.set(null);
    this.playbackFailure.set(false);
    this.captureReady.set(false);
    this.capturing.set(false);

    void this.session.resume().then(() => {
      if (this.captureReady()) {
        this.pendingFocus.set('capture');
      }
    });
  }

  continueWithSelfie(): void {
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
    this.revokePreviewUrl();
    this.capturedBlob.set(null);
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
    this.revokePreviewUrl();
    this.capturedBlob.set(null);
    this.detectorStatus.set('waiting');
    this.detectorError.set(null);
    this.captureReady.set(false);
    this.capturing.set(false);
    this.rejectionVisible.set(false);
    this.technicalFailure.set(null);
    this.playbackFailure.set(false);
    this.guidance.set(EMPTY_SELFIE_GUIDANCE);
  }

  private handleInitializationFailure(error: unknown): void {
    console.error('Selfie face detector initialization failed.', error);
    this.detectorStatus.set('error');
    this.detectorError.set(
      error instanceof CaptureInitializationTimeoutError
        ? 'La guía en vivo agotó el tiempo de espera durante la carga. Selecciona «Reintentar guía».'
        : 'No se pudo iniciar la guía en vivo. Selecciona «Reintentar guía» o usa un navegador compatible.',
    );
    this.captureReady.set(false);
    this.guidance.set(EMPTY_SELFIE_GUIDANCE);
  }

  private handleEncodedSelfie(blob: Blob | null, generation: number): void {
    if (!this.session.isActive(generation) || this.stream() === null) {
      return;
    }

    this.capturing.set(false);
    if (blob === null) {
      this.recoverCaptureFailure(
        'El navegador devolvió una selfie vacía. Selecciona «Intentar de nuevo».',
        generation,
      );
      return;
    }

    try {
      const previewUrl = URL.createObjectURL(blob);
      this.revokePreviewUrl();
      this.capturedBlob.set(blob);
      this.previewUrl.set(previewUrl);
      this.pendingFocus.set('retake');
    } catch (error) {
      console.warn('Selfie preview creation failed.', error);
      this.recoverCaptureFailure(
        'No se pudo crear la vista previa de la selfie. Selecciona «Intentar de nuevo».',
        generation,
      );
    }
  }

  private analyzeFrame(video: HTMLVideoElement, timestamp: number): void {
    const faces = this.detector.detect(video, timestamp);
    const frame = this.readDownscaledFrame(video);
    const pixels = analyzeFramePixels(frame);
    this.guidance.set({
      lighting: pixels.lighting,
      face: evaluateFaceGuidance(faces, video.videoWidth, video.videoHeight),
      sharpness: pixels.sharpness,
    });
  }

  private handleAnalysisFailure(error: unknown): void {
    console.error('Selfie frame analysis failed.', error);
    this.detectorStatus.set('error');
    this.detectorError.set(
      'La guía en vivo se detuvo inesperadamente. Selecciona «Reintentar guía».',
    );
    this.captureReady.set(false);
    this.guidance.set(EMPTY_SELFIE_GUIDANCE);
  }

  private readDownscaledFrame(video: HTMLVideoElement): ImageData {
    const canvas = this.analysisCanvas().nativeElement;
    canvas.width = SELFIE_GUIDANCE_THRESHOLDS.analysisWidth;
    canvas.height = Math.max(
      1,
      Math.round((SELFIE_GUIDANCE_THRESHOLDS.analysisWidth * video.videoHeight) / video.videoWidth),
    );
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (context === null) {
      throw new Error('Canvas analysis is unavailable.');
    }
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    return context.getImageData(0, 0, canvas.width, canvas.height);
  }

  private recoverCaptureFailure(reason: string, generation: number): void {
    if (!this.session.isActive(generation)) {
      return;
    }

    this.capturing.set(false);
    this.capturedBlob.set(null);
    this.showCaptureFailure(reason);
    const video = this.video()?.nativeElement;
    if (video === undefined) {
      this.handlePlaybackFailure(new Error('Camera video is unavailable.'));
      return;
    }

    void this.session.resume();
  }

  private handlePlaybackFailure(error: unknown): void {
    console.warn('Selfie camera playback failed.', error);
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

  private revokePreviewUrl(): void {
    const previewUrl = this.previewUrl();
    if (previewUrl !== null) {
      URL.revokeObjectURL(previewUrl);
      this.previewUrl.set(null);
    }
  }
}
