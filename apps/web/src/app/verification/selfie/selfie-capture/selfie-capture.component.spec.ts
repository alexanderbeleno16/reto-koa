import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MediaPipeFaceDetectorAdapter } from '../../camera/detection/mediapipe-face-detector.adapter';
import {
  CAPTURE_ENCODING_TIMEOUT_MS,
  CAPTURE_PLAYBACK_TIMEOUT_MS,
} from '../../camera/capture/capture-lifecycle';
import {
  SELFIE_GUIDANCE_INITIALIZATION_TIMEOUT_MS,
  SelfieCaptureComponent,
} from './selfie-capture.component';

describe('SelfieCaptureComponent', () => {
  let fixture: ComponentFixture<SelfieCaptureComponent>;
  let play: ReturnType<typeof vi.spyOn>;
  let rootStyle: string | null;
  let bodyStyle: string | null;
  let auxiliaryElements: HTMLElement[];
  const detector = {
    initialize: vi.fn().mockResolvedValue(true),
    detect: vi.fn().mockReturnValue([]),
    close: vi.fn(),
  };

  beforeEach(async () => {
    detector.initialize.mockReset().mockResolvedValue(true);
    detector.detect.mockReset().mockReturnValue([]);
    detector.close.mockReset();
    rootStyle = document.documentElement.getAttribute('style');
    bodyStyle = document.body.getAttribute('style');
    auxiliaryElements = [];
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
    vi.stubGlobal('requestAnimationFrame', vi.fn().mockReturnValue(1));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    await TestBed.configureTestingModule({
      imports: [SelfieCaptureComponent],
      providers: [
        { provide: MediaPipeFaceDetectorAdapter, useValue: detector },
        { provide: SELFIE_GUIDANCE_INITIALIZATION_TIMEOUT_MS, useValue: 50 },
        { provide: CAPTURE_ENCODING_TIMEOUT_MS, useValue: 50 },
        { provide: CAPTURE_PLAYBACK_TIMEOUT_MS, useValue: 50 },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(SelfieCaptureComponent);
  });

  afterEach(() => {
    if (!fixture.componentRef.hostView.destroyed) {
      fixture.destroy();
    }
    TestBed.resetTestingModule();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    auxiliaryElements.forEach((element) => element.remove());
    restoreStyle(document.documentElement, rootStyle);
    restoreStyle(document.body, bodyStyle);
  });

  it('does not initialize MediaPipe without an acquired MediaStream', () => {
    fixture.componentRef.setInput('stream', null);
    fixture.detectChanges();

    expect(detector.initialize).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('[data-capture-selfie]')).toBeNull();
  });

  it('initializes only after an acquired stream has produced video metadata', async () => {
    const stream = {} as MediaStream;
    fixture.componentRef.setInput('stream', stream);
    fixture.detectChanges();

    expect(detector.initialize).not.toHaveBeenCalled();

    await fixture.componentInstance.handleVideoReady();
    fixture.detectChanges();

    expect(detector.initialize).toHaveBeenCalledOnce();
    const captureButton = fixture.nativeElement.querySelector(
      '[data-capture-selfie]',
    ) as HTMLButtonElement;
    expect(captureButton.textContent?.trim()).toBe('Capturar selfie');
    expect(
      fixture.nativeElement.querySelector('[data-camera-preview]').getAttribute('aria-label'),
    ).toBe('Cámara en vivo para la selfie');
  });

  it('times out never-settling initial playback without late detector initialization', async () => {
    vi.useFakeTimers();
    const playback = deferred<void>();
    play.mockReturnValueOnce(playback.promise);
    fixture.componentRef.setInput('stream', {} as MediaStream);
    fixture.detectChanges();
    TestBed.flushEffects();

    const initialization = fixture.componentInstance.handleVideoReady();
    await vi.advanceTimersByTimeAsync(50);
    playback.resolve();
    await initialization;
    fixture.detectChanges();
    await fixture.whenStable();

    expect(detector.initialize).not.toHaveBeenCalled();
    expect(fixture.componentInstance.captureReady()).toBe(false);
    expect(fixture.nativeElement.querySelector('[data-reacquire-camera]')).not.toBeNull();
    expect(document.activeElement).toBe(
      fixture.nativeElement.querySelector('[data-reacquire-camera]'),
    );
  });

  it('ignores stale initial playback after the stream resets', async () => {
    const playback = deferred<void>();
    play.mockReturnValueOnce(playback.promise);
    fixture.componentRef.setInput('stream', {} as MediaStream);
    fixture.detectChanges();
    TestBed.flushEffects();

    const initialization = fixture.componentInstance.handleVideoReady();
    fixture.componentRef.setInput('stream', null);
    fixture.detectChanges();
    TestBed.flushEffects();
    playback.resolve();
    await initialization;

    expect(detector.initialize).not.toHaveBeenCalled();
    expect(fixture.componentInstance.detectorStatus()).toBe('waiting');
    expect(fixture.componentInstance.captureReady()).toBe(false);
  });

  it('announces one debounced live summary for the three dynamic guidance checks', async () => {
    vi.useFakeTimers();
    fixture.componentRef.setInput('stream', {} as MediaStream);
    fixture.detectChanges();
    fixture.componentInstance.detectorStatus.set('ready');
    fixture.componentInstance.guidance.set({
      lighting: { passed: false, reason: 'Busca un lugar con más iluminación.' },
      face: { passed: false, reason: 'Centra tu rostro dentro del óvalo.' },
      sharpness: { passed: true, reason: null },
    });
    fixture.detectChanges();

    const status = fixture.nativeElement.querySelector('[data-guidance-status]') as HTMLElement;
    expect(status.classList.contains('visually-hidden')).toBe(true);
    expect(status.getAttribute('role')).toBe('status');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.getAttribute('aria-atomic')).toBe('true');
    await vi.advanceTimersByTimeAsync(400);
    fixture.detectChanges();
    expect(status.textContent?.trim()).toBe('');

    fixture.componentInstance.guidance.set({
      lighting: { passed: true, reason: null },
      face: { passed: false, reason: 'Acércate a la cámara.' },
      sharpness: { passed: false, reason: 'Mantente quieto.' },
    });
    fixture.detectChanges();

    await vi.advanceTimersByTimeAsync(350);
    fixture.detectChanges();
    expect(status.textContent?.trim()).toBe('');

    await vi.advanceTimersByTimeAsync(399);
    fixture.detectChanges();
    expect(status.textContent?.trim()).toBe('');

    await vi.advanceTimersByTimeAsync(1);
    fixture.detectChanges();
    expect(status.textContent?.trim()).toBe('Guía en vivo. Revisa: posición del rostro, nitidez.');
  });

  it('uses the established live-guidance terminology while loading', () => {
    fixture.componentRef.setInput('stream', {} as MediaStream);
    fixture.detectChanges();
    fixture.componentInstance.detectorStatus.set('loading');
    fixture.detectChanges();

    const loadingStatus = fixture.nativeElement.querySelector(
      '.guidance-message[role="status"]',
    ) as HTMLElement;
    expect(loadingStatus.textContent?.trim()).toBe('Preparando la guía en vivo…');
  });

  it('renders the capture action before the live-guidance disclaimer', () => {
    fixture.componentRef.setInput('stream', {} as MediaStream);
    fixture.detectChanges();
    fixture.componentInstance.detectorStatus.set('ready');
    fixture.componentInstance.captureReady.set(true);
    fixture.detectChanges();

    const captureAction = fixture.nativeElement.querySelector(
      '[data-capture-selfie]',
    ) as HTMLElement;
    const disclaimer = fixture.nativeElement.querySelector('.guidance-note') as HTMLElement;
    const documentPosition = captureAction.compareDocumentPosition(disclaimer);

    expect(documentPosition & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  });

  it('times out stalled initialization and exposes a visible retry action', async () => {
    vi.useFakeTimers();
    detector.initialize.mockReturnValueOnce(new Promise<boolean>(() => undefined));
    fixture.componentRef.setInput('stream', {} as MediaStream);
    fixture.detectChanges();

    const initialization = fixture.componentInstance.handleVideoReady();
    await vi.advanceTimersByTimeAsync(50);
    await initialization;
    fixture.detectChanges();

    expect(detector.close).toHaveBeenCalled();
    expect(fixture.componentInstance.captureReady()).toBe(false);
    expect(fixture.componentInstance.detectorError()).toBe(
      'La guía en vivo agotó el tiempo de espera durante la carga. Selecciona «Reintentar guía».',
    );
    expect(fixture.nativeElement.textContent).toContain('tiempo de espera');
    expect(fixture.nativeElement.querySelector('[data-retry-guidance]')).not.toBeNull();
  });

  it('preserves the newer initialization timeout when an older attempt resolves stale', async () => {
    vi.useFakeTimers();
    const oldDetector = deferred<boolean>();
    const newDetector = deferred<boolean>();
    detector.initialize
      .mockReturnValueOnce(oldDetector.promise)
      .mockReturnValueOnce(newDetector.promise);
    fixture.componentRef.setInput('stream', {} as MediaStream);
    fixture.detectChanges();

    const oldAttempt = fixture.componentInstance.handleVideoReady();
    await vi.advanceTimersByTimeAsync(0);
    expect(detector.initialize).toHaveBeenCalledOnce();

    const newAttempt = fixture.componentInstance.handleVideoReady();
    await vi.advanceTimersByTimeAsync(0);
    expect(detector.initialize).toHaveBeenCalledTimes(2);

    let newAttemptSettled = false;
    void newAttempt.then(() => {
      newAttemptSettled = true;
    });

    oldDetector.resolve(true);
    await oldAttempt;
    await vi.advanceTimersByTimeAsync(50);
    fixture.detectChanges();

    expect(newAttemptSettled).toBe(true);
    expect(fixture.componentInstance.captureReady()).toBe(false);
    expect(fixture.componentInstance.detectorStatus()).toBe('error');
    expect(fixture.nativeElement.textContent).toContain('tiempo de espera');
    expect(fixture.nativeElement.querySelector('[data-retry-guidance]')).not.toBeNull();
  });

  it('retries rejected model initialization without faking readiness', async () => {
    const initializationError = new Error('model unavailable');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    detector.initialize.mockRejectedValueOnce(initializationError).mockResolvedValueOnce(true);
    fixture.componentRef.setInput('stream', {} as MediaStream);
    fixture.detectChanges();

    await fixture.componentInstance.handleVideoReady();
    fixture.detectChanges();

    expect(fixture.componentInstance.captureReady()).toBe(false);
    expect(fixture.componentInstance.detectorError()).toBe(
      'No se pudo iniciar la guía en vivo. Selecciona «Reintentar guía» o usa un navegador compatible.',
    );
    const retry = fixture.nativeElement.querySelector('[data-retry-guidance]') as HTMLButtonElement;
    expect(retry).not.toBeNull();

    retry.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(detector.initialize).toHaveBeenCalledTimes(2);
    expect(fixture.componentInstance.captureReady()).toBe(true);
  });

  it('lists concrete rejection reasons in an accessible dialog and does not continue', () => {
    const continued = vi.fn();
    fixture.componentRef.setInput('stream', {} as MediaStream);
    fixture.detectChanges();
    fixture.componentInstance.captureReady.set(true);
    fixture.componentInstance.guidance.set({
      lighting: { passed: false, reason: 'Busca un lugar con más iluminación.' },
      face: { passed: false, reason: 'Centra tu rostro dentro del óvalo.' },
      sharpness: { passed: false, reason: 'Mantente quieto y limpia el lente de la cámara.' },
    });
    fixture.componentInstance.continue.subscribe(continued);

    fixture.componentInstance.captureSelfie();
    fixture.detectChanges();

    const dialog = fixture.nativeElement.querySelector('[role="alertdialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain('Busca un lugar con más iluminación.');
    expect(dialog.textContent).toContain('Centra tu rostro dentro del óvalo.');
    expect(dialog.textContent).toContain('Mantente quieto');
    expect(continued).not.toHaveBeenCalled();
  });

  it('renders the rejection backdrop fixed to every viewport edge', () => {
    fixture.componentRef.setInput('stream', {} as MediaStream);
    fixture.detectChanges();
    fixture.componentInstance.captureReady.set(true);
    fixture.componentInstance.captureSelfie();
    fixture.detectChanges();

    const backdrop = fixture.nativeElement.querySelector('.dialog-backdrop') as HTMLElement;
    const style = getComputedStyle(backdrop);

    expect(style.position).toBe('fixed');
    expect(style.inset).toBe('0px');
  });

  it('sizes the live video and captured preview to fill the camera frame', () => {
    fixture.componentRef.setInput('stream', {} as MediaStream);
    fixture.detectChanges();
    TestBed.flushEffects();
    fixture.componentInstance.previewUrl.set('blob:selfie');
    fixture.detectChanges();

    const media = fixture.nativeElement.querySelectorAll(
      'video, .camera-frame__preview',
    ) as NodeListOf<HTMLElement>;
    expect(media).toHaveLength(2);
    for (const element of media) {
      const style = getComputedStyle(element);
      expect(style.width).toBe('100%');
      expect(style.height).toBe('100%');
    }
  });

  it('makes the selfie content inert, locks scroll, focuses retry, and restores on dismiss', async () => {
    document.documentElement.style.overflow = 'clip';
    document.body.style.overflow = 'auto';
    document.body.style.position = 'relative';
    document.body.style.top = '3px';
    document.body.style.width = '95%';
    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(180);
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const host = fixture.nativeElement as HTMLElement;
    const externalAction = document.createElement('button');
    const preInertContent = document.createElement('aside');
    preInertContent.setAttribute('inert', 'preserved');
    host.parentElement!.append(externalAction, preInertContent);
    auxiliaryElements.push(externalAction, preInertContent);
    fixture.componentRef.setInput('stream', {} as MediaStream);
    fixture.detectChanges();
    fixture.componentInstance.captureReady.set(true);

    fixture.componentInstance.captureSelfie();
    fixture.detectChanges();
    TestBed.flushEffects();
    await fixture.whenStable();

    const content = fixture.nativeElement.querySelector('[data-selfie-content]') as HTMLElement;
    const retry = fixture.nativeElement.querySelector(
      '[role="alertdialog"] button',
    ) as HTMLButtonElement;
    expect(content.hasAttribute('inert')).toBe(true);
    expect(document.documentElement.style.overflow).toBe('hidden');
    expect(document.body.style.overflow).toBe('hidden');
    expect(document.body.style.position).toBe('fixed');
    expect(document.body.style.top).toBe('-180px');
    expect(document.body.style.width).toBe('100%');
    expect(document.activeElement).toBe(retry);
    expect(externalAction.hasAttribute('inert')).toBe(true);
    expect(preInertContent.getAttribute('inert')).toBe('preserved');
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    retry.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(retry);

    fixture.componentInstance.dismissRejection();
    fixture.detectChanges();
    TestBed.flushEffects();

    expect(content.hasAttribute('inert')).toBe(false);
    expect(document.documentElement.style.overflow).toBe('clip');
    expect(document.body.style.overflow).toBe('auto');
    expect(document.body.style.position).toBe('relative');
    expect(document.body.style.top).toBe('3px');
    expect(document.body.style.width).toBe('95%');
    expect(scrollTo).toHaveBeenCalledWith(0, 180);
    expect(externalAction.hasAttribute('inert')).toBe(false);
    expect(preInertContent.getAttribute('inert')).toBe('preserved');
  });

  it('restores document scrolling when destroyed with the rejection dialog open', () => {
    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(72);
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const host = fixture.nativeElement as HTMLElement;
    const externalContent = document.createElement('main');
    const preInertContent = document.createElement('footer');
    preInertContent.setAttribute('inert', 'preserved');
    host.parentElement!.append(externalContent, preInertContent);
    auxiliaryElements.push(externalContent, preInertContent);
    fixture.componentRef.setInput('stream', {} as MediaStream);
    fixture.detectChanges();
    fixture.componentInstance.captureReady.set(true);
    fixture.componentInstance.captureSelfie();
    fixture.detectChanges();
    TestBed.flushEffects();
    expect(externalContent.hasAttribute('inert')).toBe(true);

    fixture.destroy();

    expect(document.documentElement.style.overflow).toBe('');
    expect(document.body.style.overflow).toBe('');
    expect(document.body.style.position).toBe('');
    expect(document.body.style.top).toBe('');
    expect(document.body.style.width).toBe('');
    expect(scrollTo).toHaveBeenCalledWith(0, 72);
    expect(externalContent.hasAttribute('inert')).toBe(false);
    expect(preInertContent.getAttribute('inert')).toBe('preserved');
  });

  it('only emits Continue with the captured Blob from a complete preview', () => {
    const continued = vi.fn();
    fixture.componentRef.setInput('stream', {} as MediaStream);
    fixture.detectChanges();
    fixture.componentInstance.continue.subscribe(continued);

    fixture.componentInstance.continueWithSelfie();
    expect(continued).not.toHaveBeenCalled();

    fixture.componentInstance.previewUrl.set('blob:selfie');
    expect(fixture.componentInstance.continueWithSelfie()).toBeUndefined();
    expect(continued).not.toHaveBeenCalled();

    const blob = new Blob(['selfie'], { type: 'image/jpeg' });
    fixture.componentInstance.capturedBlob.set(blob);
    fixture.componentInstance.continueWithSelfie();

    expect(continued).toHaveBeenCalledWith(blob);
  });

  it('executes a scheduled analysis frame and cancels the loop on cleanup', async () => {
    const callbacks: FrameRequestCallback[] = [];
    const requestFrame = vi
      .fn<(callback: FrameRequestCallback) => number>()
      .mockImplementation((callback) => {
        callbacks.push(callback);
        return callbacks.length;
      });
    vi.stubGlobal('requestAnimationFrame', requestFrame);
    const cancelFrame = vi.fn();
    vi.stubGlobal('cancelAnimationFrame', cancelFrame);
    const pixels = alternatingPixels(5, 5);
    const context = {
      drawImage: vi.fn(),
      getImageData: vi.fn().mockReturnValue({ data: pixels, width: 5, height: 5 }),
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
    detector.detect.mockReturnValue([{ originX: 240, originY: 90, width: 160, height: 240 }]);
    fixture.componentRef.setInput('stream', {} as MediaStream);
    fixture.detectChanges();
    TestBed.flushEffects();
    fixture.detectChanges();
    const video = fixture.nativeElement.querySelector('video') as HTMLVideoElement;
    setVideoState(video);

    await fixture.componentInstance.handleVideoReady();
    callbacks.at(-1)?.(125);

    expect(detector.detect).toHaveBeenCalledWith(video, 125);
    expect(context.drawImage).toHaveBeenCalled();
    expect(fixture.componentInstance.guidance()).toEqual({
      lighting: { passed: true, reason: null },
      face: { passed: true, reason: null },
      sharpness: { passed: true, reason: null },
    });

    fixture.destroy();

    expect(cancelFrame).toHaveBeenCalled();
  });

  it('uses the shared live-guidance terminology when frame analysis stops', async () => {
    const callbacks: FrameRequestCallback[] = [];
    const requestFrame = vi
      .fn<(callback: FrameRequestCallback) => number>()
      .mockImplementation((callback) => {
        callbacks.push(callback);
        return callbacks.length;
      });
    vi.stubGlobal('requestAnimationFrame', requestFrame);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    detector.detect.mockImplementationOnce(() => {
      throw new Error('analysis failed');
    });
    fixture.componentRef.setInput('stream', {} as MediaStream);
    fixture.detectChanges();
    TestBed.flushEffects();
    fixture.detectChanges();
    setVideoState(fixture.nativeElement.querySelector('video') as HTMLVideoElement);

    await fixture.componentInstance.handleVideoReady();
    const scheduledCountBeforeFailure = requestFrame.mock.calls.length;
    const scheduledFrameId = requestFrame.mock.results.at(-1)?.value;
    const throwingFrame = callbacks.at(-1);
    throwingFrame?.(125);

    expect(scheduledFrameId).toBe(scheduledCountBeforeFailure);
    expect(requestFrame).toHaveBeenCalledTimes(scheduledCountBeforeFailure);
    expect(fixture.componentInstance.detectorError()).toBe(
      'La guía en vivo se detuvo inesperadamente. Selecciona «Reintentar guía».',
    );
  });

  it('ignores and does not URL-wrap a late encoded Blob after the session resets', () => {
    let encode!: BlobCallback;
    const context = {
      translate: vi.fn(),
      scale: vi.fn(),
      drawImage: vi.fn(),
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => {
      encode = callback;
    });
    const createObjectUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:stale');
    prepareValidCapture(fixture);

    fixture.componentInstance.captureSelfie();
    fixture.componentRef.setInput('stream', null);
    fixture.detectChanges();
    encode(new Blob(['late'], { type: 'image/jpeg' }));

    expect(createObjectUrl).not.toHaveBeenCalled();
    expect(fixture.componentInstance.previewUrl()).toBeNull();
    expect(fixture.componentInstance.capturedBlob()).toBeNull();
    expect(fixture.componentInstance.capturing()).toBe(false);
  });

  it('does not restart analysis when a stale Retake play resolves after reset', async () => {
    const playback = deferred<void>();
    play.mockReturnValueOnce(playback.promise);
    prepareValidCapture(fixture);
    fixture.componentInstance.previewUrl.set('blob:selfie');
    fixture.componentInstance.capturedBlob.set(new Blob(['selfie']));

    fixture.componentInstance.retake();
    fixture.componentRef.setInput('stream', null);
    fixture.detectChanges();
    const scheduledFramesBeforeLatePlay = vi.mocked(requestAnimationFrame).mock.calls.length;
    playback.resolve();
    await playback.promise;
    await Promise.resolve();

    expect(fixture.componentInstance.captureReady()).toBe(false);
    expect(requestAnimationFrame).toHaveBeenCalledTimes(scheduledFramesBeforeLatePlay);
  });

  it('shows recoverable guidance when Retake playback is rejected', async () => {
    play.mockRejectedValueOnce(new DOMException('Camera paused', 'AbortError'));
    prepareValidCapture(fixture);
    fixture.componentInstance.previewUrl.set('blob:selfie');
    fixture.componentInstance.capturedBlob.set(new Blob(['selfie']));

    fixture.componentInstance.retake();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.componentInstance.captureReady()).toBe(false);
    expect(fixture.nativeElement.textContent).toContain('No se pudo reproducir');
    expect(fixture.nativeElement.querySelector('[data-reacquire-camera]')).not.toBeNull();
    expect(document.activeElement).toBe(
      fixture.nativeElement.querySelector('[data-reacquire-camera]'),
    );
  });

  it.each(['context', 'draw', 'encode', 'empty-blob', 'preview'] as const)(
    'recovers actionably from a %s capture failure',
    async (failure) => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const context = {
        translate: vi.fn(),
        scale: vi.fn(),
        drawImage:
          failure === 'draw'
            ? vi.fn().mockImplementation(() => {
                throw new Error('draw failed');
              })
            : vi.fn(),
      };
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
        failure === 'context' ? null : (context as never),
      );
      vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => {
        if (failure === 'encode') {
          throw new Error('encode failed');
        }
        callback(failure === 'empty-blob' ? null : new Blob(['selfie']));
      });
      vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
        if (failure === 'preview') {
          throw new Error('preview failed');
        }
        return 'blob:selfie';
      });
      prepareValidCapture(fixture);

      expect(() =>
        (fixture.nativeElement.querySelector('[data-capture-selfie]') as HTMLButtonElement).click(),
      ).not.toThrow();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(fixture.componentInstance.previewUrl()).toBeNull();
      expect(fixture.componentInstance.capturedBlob()).toBeNull();
      expect(fixture.componentInstance.capturing()).toBe(false);
      expect(fixture.nativeElement.querySelector('[role="alertdialog"]')).not.toBeNull();
      expect(fixture.componentInstance.captureReady()).toBe(true);
    },
  );

  it('creates an in-memory JPEG preview, pauses analysis, and revokes it on Retake', async () => {
    const context = {
      translate: vi.fn(),
      scale: vi.fn(),
      drawImage: vi.fn(),
    };
    const getContext = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(context as never);
    const toBlob = vi
      .spyOn(HTMLCanvasElement.prototype, 'toBlob')
      .mockImplementation((callback) => callback(new Blob(['selfie'], { type: 'image/jpeg' })));
    const createObjectUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:selfie');
    const revokeObjectUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const continued = vi.fn();
    fixture.componentInstance.continue.subscribe(continued);

    prepareValidCapture(fixture);
    detector.close.mockClear();

    (fixture.nativeElement.querySelector('[data-capture-selfie]') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(createObjectUrl).toHaveBeenCalledWith(expect.any(Blob));
    expect(
      fixture.nativeElement.querySelector('img[alt="Vista previa de la selfie capturada"]'),
    ).not.toBeNull();
    expect(document.activeElement).toBe(
      fixture.nativeElement.querySelector('[data-retake-selfie]'),
    );
    expect(detector.close).not.toHaveBeenCalled();

    (fixture.nativeElement.querySelector('[data-continue-selfie]') as HTMLButtonElement).click();
    expect(continued).toHaveBeenCalledWith(expect.any(Blob));

    (fixture.nativeElement.querySelector('[data-retake-selfie]') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(revokeObjectUrl).toHaveBeenCalledWith('blob:selfie');
    expect(play).toHaveBeenCalled();
    expect(document.activeElement).toBe(
      fixture.nativeElement.querySelector('[data-capture-selfie]'),
    );

    getContext.mockRestore();
    toBlob.mockRestore();
    createObjectUrl.mockRestore();
    revokeObjectUrl.mockRestore();
  });

  it('shows a distinct technical recovery dialog when selfie encoding stalls', async () => {
    vi.useFakeTimers();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      translate: vi.fn(),
      scale: vi.fn(),
      drawImage: vi.fn(),
    } as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(() => undefined);
    prepareValidCapture(fixture);
    const originalSharpness = fixture.componentInstance.guidance().sharpness;

    (fixture.nativeElement.querySelector('[data-capture-selfie]') as HTMLButtonElement).click();
    await vi.advanceTimersByTimeAsync(50);
    fixture.detectChanges();
    await fixture.whenStable();

    const dialog = fixture.nativeElement.querySelector('[role="alertdialog"]') as HTMLElement;
    expect(dialog.textContent).toContain('No se pudo preparar la selfie');
    expect(dialog.textContent).toContain('agotó el tiempo');
    expect(fixture.componentInstance.guidance().sharpness).toEqual(originalSharpness);
    expect(document.activeElement).toBe(
      fixture.nativeElement.querySelector('[data-retry-selfie-capture]'),
    );
  });
});

function prepareValidCapture(fixture: ComponentFixture<SelfieCaptureComponent>): void {
  fixture.componentRef.setInput('stream', {} as MediaStream);
  fixture.detectChanges();
  TestBed.flushEffects();
  fixture.detectChanges();
  setVideoState(fixture.nativeElement.querySelector('video') as HTMLVideoElement);
  fixture.componentInstance.detectorStatus.set('ready');
  fixture.componentInstance.captureReady.set(true);
  fixture.componentInstance.guidance.set({
    lighting: { passed: true, reason: null },
    face: { passed: true, reason: null },
    sharpness: { passed: true, reason: null },
  });
  fixture.detectChanges();
}

function setVideoState(video: HTMLVideoElement): void {
  Object.defineProperties(video, {
    videoWidth: { configurable: true, value: 640 },
    videoHeight: { configurable: true, value: 480 },
    readyState: { configurable: true, value: HTMLMediaElement.HAVE_CURRENT_DATA },
  });
}

function alternatingPixels(width: number, height: number): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < width * height; index += 1) {
    const value = index % 2 === 0 ? 40 : 210;
    pixels.set([value, value, value, 255], index * 4);
  }
  return pixels;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function restoreStyle(element: HTMLElement, style: string | null): void {
  if (style === null) {
    element.removeAttribute('style');
  } else {
    element.setAttribute('style', style);
  }
}
