import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MediaPipeFaceDetectorAdapter } from '../../camera/detection/mediapipe-face-detector.adapter';
import {
  CAPTURE_ENCODING_TIMEOUT_MS,
  CAPTURE_PLAYBACK_TIMEOUT_MS,
} from '../../camera/capture/capture-lifecycle';
import {
  alternatingPixels,
  deferred,
  restoreStyle,
  setVideoState,
} from '../../camera/testing/capture-test-helpers';
import { DocumentType } from '../document.models';
import {
  DOCUMENT_GUIDANCE_INITIALIZATION_TIMEOUT_MS,
  DocumentCaptureComponent,
} from './document-capture.component';

describe('DocumentCaptureComponent', () => {
  let fixture: ComponentFixture<DocumentCaptureComponent>;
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
    play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.stubGlobal('requestAnimationFrame', vi.fn().mockReturnValue(1));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    await TestBed.configureTestingModule({
      imports: [DocumentCaptureComponent],
      providers: [
        { provide: MediaPipeFaceDetectorAdapter, useValue: detector },
        { provide: DOCUMENT_GUIDANCE_INITIALIZATION_TIMEOUT_MS, useValue: 50 },
        { provide: CAPTURE_ENCODING_TIMEOUT_MS, useValue: 50 },
        { provide: CAPTURE_PLAYBACK_TIMEOUT_MS, useValue: 50 },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(DocumentCaptureComponent);
    fixture.componentRef.setInput('documentType', DocumentType.Cedula);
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

  it('waits for an acquired stream and video metadata before enabling capture', async () => {
    fixture.componentRef.setInput('stream', null);
    fixture.detectChanges();

    expect(detector.initialize).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('[data-capture-document]')).toBeNull();

    fixture.componentRef.setInput('stream', {} as MediaStream);
    fixture.detectChanges();
    expect(detector.initialize).not.toHaveBeenCalled();

    await fixture.componentInstance.handleVideoReady();
    fixture.detectChanges();

    expect(detector.initialize).toHaveBeenCalledOnce();
    expect(fixture.nativeElement.querySelector('[data-capture-document]')).not.toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Cédula de ciudadanía');
    expect(
      fixture.nativeElement.querySelector('[data-document-video]').getAttribute('aria-label'),
    ).toContain('documento');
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

  it('times out stalled guidance initialization and ignores its late result', async () => {
    vi.useFakeTimers();
    const initialization = deferred<boolean>();
    detector.initialize.mockReturnValueOnce(initialization.promise);
    fixture.componentRef.setInput('stream', {} as MediaStream);
    fixture.detectChanges();

    const attempt = fixture.componentInstance.handleVideoReady();
    await vi.advanceTimersByTimeAsync(50);
    await attempt;
    fixture.detectChanges();

    expect(fixture.componentInstance.captureReady()).toBe(false);
    expect(fixture.componentInstance.detectorStatus()).toBe('error');
    expect(fixture.nativeElement.textContent).toContain('tiempo de espera');
    expect(fixture.nativeElement.querySelector('[data-retry-document-guidance]')).not.toBeNull();

    initialization.resolve(true);
    await vi.advanceTimersByTimeAsync(0);
    fixture.detectChanges();

    expect(fixture.componentInstance.captureReady()).toBe(false);
    expect(fixture.componentInstance.detectorStatus()).toBe('error');
  });

  it('ignores an out-of-order detector result after stream replacement', async () => {
    vi.useFakeTimers();
    const firstInitialization = deferred<boolean>();
    const secondInitialization = deferred<boolean>();
    detector.initialize
      .mockReturnValueOnce(firstInitialization.promise)
      .mockReturnValueOnce(secondInitialization.promise);
    fixture.componentRef.setInput('stream', {} as MediaStream);
    fixture.detectChanges();

    const firstAttempt = fixture.componentInstance.handleVideoReady();
    await vi.advanceTimersByTimeAsync(0);
    expect(detector.initialize).toHaveBeenCalledOnce();

    fixture.componentRef.setInput('stream', {} as MediaStream);
    fixture.detectChanges();
    TestBed.flushEffects();
    const secondAttempt = fixture.componentInstance.handleVideoReady();
    await vi.advanceTimersByTimeAsync(0);
    expect(detector.initialize).toHaveBeenCalledTimes(2);

    firstInitialization.resolve(true);
    await firstAttempt;

    expect(fixture.componentInstance.detectorStatus()).toBe('loading');
    expect(fixture.componentInstance.captureReady()).toBe(false);

    secondInitialization.resolve(true);
    await secondAttempt;

    expect(fixture.componentInstance.detectorStatus()).toBe('ready');
    expect(fixture.componentInstance.captureReady()).toBe(true);
  });

  it('ignores a detector result that settles after component destruction', async () => {
    vi.useFakeTimers();
    const initialization = deferred<boolean>();
    detector.initialize.mockReturnValueOnce(initialization.promise);
    fixture.componentRef.setInput('stream', {} as MediaStream);
    fixture.detectChanges();

    const attempt = fixture.componentInstance.handleVideoReady();
    await vi.advanceTimersByTimeAsync(0);
    expect(detector.initialize).toHaveBeenCalledOnce();
    const closeCountBeforeDestroy = detector.close.mock.calls.length;

    fixture.destroy();
    initialization.resolve(true);
    await attempt;

    expect(detector.close).toHaveBeenCalledTimes(closeCountBeforeDestroy + 1);
    expect(fixture.componentInstance.captureReady()).toBe(false);
    expect(fixture.componentInstance.detectorStatus()).not.toBe('ready');
  });

  it('normalizes live detector boxes and announces one stable guidance summary', async () => {
    vi.useFakeTimers();
    const callbacks: FrameRequestCallback[] = [];
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn<(callback: FrameRequestCallback) => number>().mockImplementation((callback) => {
        callbacks.push(callback);
        return callbacks.length;
      }),
    );
    const context = {
      drawImage: vi.fn(),
      getImageData: vi.fn().mockReturnValue({ data: alternatingPixels(5, 5), width: 5, height: 5 }),
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
    detector.detect.mockReturnValue([{ originX: 64, originY: 48, width: 128, height: 96 }]);
    fixture.componentRef.setInput('stream', {} as MediaStream);
    fixture.detectChanges();
    TestBed.flushEffects();
    const video = fixture.nativeElement.querySelector('video') as HTMLVideoElement;
    setVideoState(video);

    await fixture.componentInstance.handleVideoReady();
    callbacks.at(-1)?.(125);
    await vi.advanceTimersByTimeAsync(749);
    fixture.detectChanges();
    expect(
      (
        fixture.nativeElement.querySelector('[data-guidance-status]') as HTMLElement
      ).textContent?.trim(),
    ).toBe('');

    await vi.advanceTimersByTimeAsync(1);
    fixture.detectChanges();

    expect(fixture.componentInstance.guidance()).toEqual({
      lighting: { passed: true, reason: null },
      face: { passed: true, reason: null },
      sharpness: { passed: true, reason: null },
    });
    expect(fixture.componentInstance.faceBoxes()).toEqual([
      { left: 10, top: 10, width: 20, height: 20 },
    ]);
    const box = fixture.nativeElement.querySelector('[data-face-box]') as HTMLElement;
    expect(box.style.left).toBe('10%');
    expect(box.style.top).toBe('10%');
    expect(box.classList.contains('document-frame__face-box--detected')).toBe(true);
    expect(
      (fixture.nativeElement.querySelector('[data-guidance-status]') as HTMLElement).textContent,
    ).toContain('Iluminación, rostro y nitidez correctos');
  });

  it('rejects invalid guidance with exact reasons and full modal behavior', async () => {
    document.documentElement.style.overflow = 'clip';
    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(96);
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const externalAction = document.createElement('button');
    fixture.nativeElement.parentElement!.append(externalAction);
    auxiliaryElements.push(externalAction);
    fixture.componentRef.setInput('stream', {} as MediaStream);
    fixture.detectChanges();
    fixture.componentInstance.detectorStatus.set('ready');
    fixture.componentInstance.captureReady.set(true);
    fixture.componentInstance.guidance.set({
      lighting: { passed: false, reason: 'Busca un lugar con más iluminación.' },
      face: { passed: false, reason: 'No se detecta un rostro en el documento.' },
      sharpness: {
        passed: false,
        reason: 'Mantén el documento quieto y limpia el lente de la cámara.',
      },
    });

    fixture.componentInstance.captureDocument();
    fixture.detectChanges();
    TestBed.flushEffects();
    await fixture.whenStable();

    const dialog = fixture.nativeElement.querySelector('[role="alertdialog"]') as HTMLElement;
    const retry = dialog.querySelector('button') as HTMLButtonElement;
    const backdrop = fixture.nativeElement.querySelector('.dialog-backdrop') as HTMLElement;
    expect(dialog.textContent).toContain('No se detecta un rostro');
    expect(dialog.textContent).toContain('Mantén el documento quieto');
    expect(getComputedStyle(backdrop).position).toBe('fixed');
    expect(getComputedStyle(backdrop).inset).toBe('0px');
    expect(
      (fixture.nativeElement.querySelector('[data-document-content]') as HTMLElement).hasAttribute(
        'inert',
      ),
    ).toBe(true);
    expect(document.body.style.position).toBe('fixed');
    expect(document.activeElement).toBe(retry);
    expect(externalAction.hasAttribute('inert')).toBe(true);

    const tab = new KeyboardEvent('keydown', {
      key: 'Tab',
      bubbles: true,
      cancelable: true,
    });
    retry.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(retry);

    fixture.componentInstance.dismissRejection();
    fixture.detectChanges();
    TestBed.flushEffects();

    expect(document.documentElement.style.overflow).toBe('clip');
    expect(document.body.style.position).toBe('');
    expect(scrollTo).toHaveBeenCalledWith(0, 96);
    expect(externalAction.hasAttribute('inert')).toBe(false);
  });

  it('captures an unmirrored JPEG, previews it, emits it, and safely retakes', async () => {
    const context = {
      translate: vi.fn(),
      scale: vi.fn(),
      drawImage: vi.fn(),
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
    const blob = new Blob(['document'], { type: 'image/jpeg' });
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) =>
      callback(blob),
    );
    const createObjectUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:document');
    const revokeObjectUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const continued = vi.fn();
    fixture.componentInstance.continue.subscribe(continued);
    prepareValidCapture(fixture);
    const video = fixture.nativeElement.querySelector('video') as HTMLVideoElement;

    (fixture.nativeElement.querySelector('[data-capture-document]') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(context.drawImage).toHaveBeenCalledWith(video, 0, 0, 640, 480);
    expect(context.translate).not.toHaveBeenCalled();
    expect(context.scale).not.toHaveBeenCalled();
    expect(createObjectUrl).toHaveBeenCalledWith(blob);
    expect(fixture.nativeElement.querySelector('img[alt*="documento capturado"]')).not.toBeNull();
    expect(document.activeElement).toBe(
      fixture.nativeElement.querySelector('[data-retake-document]'),
    );

    (fixture.nativeElement.querySelector('[data-continue-document]') as HTMLButtonElement).click();
    expect(continued).toHaveBeenCalledWith(blob);

    (fixture.nativeElement.querySelector('[data-retake-document]') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(revokeObjectUrl).toHaveBeenCalledWith('blob:document');
    expect(play).toHaveBeenCalled();
    expect(document.activeElement).toBe(
      fixture.nativeElement.querySelector('[data-capture-document]'),
    );
  });

  it('does not emit Continue without both a Blob and its preview', () => {
    const continued = vi.fn();
    fixture.componentInstance.continue.subscribe(continued);
    fixture.componentInstance.continueWithDocument();
    fixture.componentInstance.previewUrl.set('blob:document');
    fixture.componentInstance.continueWithDocument();

    expect(continued).not.toHaveBeenCalled();
  });

  it('shows a distinct technical recovery dialog when JPEG encoding stalls', async () => {
    vi.useFakeTimers();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(),
    } as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(() => undefined);
    prepareValidCapture(fixture);
    const originalSharpness = fixture.componentInstance.guidance().sharpness;

    (fixture.nativeElement.querySelector('[data-capture-document]') as HTMLButtonElement).click();
    await vi.advanceTimersByTimeAsync(50);
    fixture.detectChanges();
    await fixture.whenStable();

    const dialog = fixture.nativeElement.querySelector('[role="alertdialog"]') as HTMLElement;
    expect(dialog.textContent).toContain('No se pudo preparar la foto');
    expect(dialog.textContent).toContain('agotó el tiempo');
    expect(fixture.componentInstance.guidance().sharpness).toEqual(originalSharpness);
    expect(document.activeElement).toBe(
      fixture.nativeElement.querySelector('[data-retry-document-capture]'),
    );
  });

  it('ignores a late encoded Blob after the camera session resets', () => {
    let encode!: BlobCallback;
    const context = { drawImage: vi.fn() };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => {
      encode = callback;
    });
    const createObjectUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:stale');
    prepareValidCapture(fixture);

    fixture.componentInstance.captureDocument();
    fixture.componentRef.setInput('stream', null);
    fixture.detectChanges();
    encode(new Blob(['late'], { type: 'image/jpeg' }));

    expect(createObjectUrl).not.toHaveBeenCalled();
    expect(fixture.componentInstance.previewUrl()).toBeNull();
    expect(fixture.componentInstance.capturedBlob()).toBeNull();
  });

  it.each(['context', 'draw', 'encode', 'empty-blob', 'preview'] as const)(
    'recovers actionably from a %s capture failure',
    async (failure) => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const context = {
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
        callback(failure === 'empty-blob' ? null : new Blob(['document']));
      });
      vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
        if (failure === 'preview') {
          throw new Error('preview failed');
        }
        return 'blob:document';
      });
      prepareValidCapture(fixture);

      (fixture.nativeElement.querySelector('[data-capture-document]') as HTMLButtonElement).click();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(fixture.componentInstance.previewUrl()).toBeNull();
      expect(fixture.componentInstance.capturedBlob()).toBeNull();
      expect(fixture.componentInstance.capturing()).toBe(false);
      expect(fixture.nativeElement.querySelector('[role="alertdialog"]')).not.toBeNull();
      expect(fixture.componentInstance.captureReady()).toBe(true);
    },
  );

  it('reports detector and playback failures without faking readiness', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    detector.initialize.mockRejectedValueOnce(new Error('model unavailable'));
    fixture.componentRef.setInput('stream', {} as MediaStream);
    fixture.detectChanges();

    await fixture.componentInstance.handleVideoReady();
    fixture.detectChanges();

    expect(fixture.componentInstance.captureReady()).toBe(false);
    expect(fixture.nativeElement.querySelector('[data-retry-document-guidance]')).not.toBeNull();

    detector.initialize.mockResolvedValueOnce(true);
    (
      fixture.nativeElement.querySelector('[data-retry-document-guidance]') as HTMLButtonElement
    ).click();
    await fixture.whenStable();
    prepareValidCapture(fixture);
    fixture.componentInstance.previewUrl.set('blob:document');
    fixture.componentInstance.capturedBlob.set(new Blob(['document']));
    play.mockRejectedValueOnce(new DOMException('Camera paused', 'AbortError'));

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

  it('surfaces a scheduled detector failure as a visible retry state', async () => {
    const callbacks: FrameRequestCallback[] = [];
    const requestFrame = vi
      .fn<(callback: FrameRequestCallback) => number>()
      .mockImplementation((callback) => {
        callbacks.push(callback);
        return callbacks.length;
      });
    vi.stubGlobal('requestAnimationFrame', requestFrame);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    detector.detect.mockImplementation(() => {
      throw new Error('detector failed');
    });
    fixture.componentRef.setInput('stream', {} as MediaStream);
    fixture.detectChanges();
    const video = fixture.nativeElement.querySelector('video') as HTMLVideoElement;
    setVideoState(video);

    await fixture.componentInstance.handleVideoReady();
    const scheduledCountBeforeFailure = requestFrame.mock.calls.length;
    const scheduledFrameId = requestFrame.mock.results.at(-1)?.value;
    const throwingFrame = callbacks.at(-1);
    throwingFrame?.(125);
    fixture.detectChanges();

    expect(scheduledFrameId).toBe(scheduledCountBeforeFailure);
    expect(requestFrame).toHaveBeenCalledTimes(scheduledCountBeforeFailure);
    expect(detector.close).toHaveBeenCalled();
    expect(fixture.componentInstance.captureReady()).toBe(false);
    expect(fixture.componentInstance.detectorStatus()).toBe('error');
    expect(fixture.nativeElement.textContent).toContain('se detuvo inesperadamente');
    expect(fixture.nativeElement.querySelector('[data-retry-document-guidance]')).not.toBeNull();
  });

  it('revokes previews, cancels the exact scheduled frame, and closes the detector on teardown', async () => {
    const revokeObjectUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    let nextFrameId = 40;
    const requestFrame = vi.fn().mockImplementation(() => {
      nextFrameId += 1;
      return nextFrameId;
    });
    vi.stubGlobal('requestAnimationFrame', requestFrame);
    const cancelFrame = vi.fn();
    vi.stubGlobal('cancelAnimationFrame', cancelFrame);
    fixture.componentRef.setInput('stream', {} as MediaStream);
    fixture.detectChanges();
    const video = fixture.nativeElement.querySelector('video') as HTMLVideoElement;
    setVideoState(video);
    await fixture.componentInstance.handleVideoReady();
    fixture.componentInstance.previewUrl.set('blob:document');
    const scheduledFrameId = requestFrame.mock.results.at(-1)?.value;
    const cancellationCountBeforeDestroy = cancelFrame.mock.calls.length;
    const closeCountBeforeDestroy = detector.close.mock.calls.length;

    fixture.destroy();

    expect(scheduledFrameId).toBeTypeOf('number');
    expect(revokeObjectUrl).toHaveBeenCalledWith('blob:document');
    expect(cancelFrame).toHaveBeenCalledTimes(cancellationCountBeforeDestroy + 1);
    expect(cancelFrame).toHaveBeenLastCalledWith(scheduledFrameId);
    expect(detector.close).toHaveBeenCalledTimes(closeCountBeforeDestroy + 1);
  });

  it('validates, re-encodes, previews, accepts, and retakes an uploaded document photo', async () => {
    prepareValidCapture(fixture);
    const image = createImageBitmapDouble(2400, 1200);
    const decode = deferred<ImageBitmap>();
    vi.stubGlobal('createImageBitmap', vi.fn().mockReturnValue(decode.promise));
    detector.detect.mockReturnValue([{ originX: 10, originY: 10, width: 40, height: 40 }]);
    const context = {
      drawImage: vi.fn(),
      getImageData: vi
        .fn()
        .mockReturnValue({ data: alternatingPixels(5, 5), width: 5, height: 5 }),
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
    const encoded = new Blob(['encoded-document'], { type: 'image/jpeg' });
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback, type) => {
      expect(type).toBe('image/jpeg');
      callback(encoded);
    });
    const createObjectUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:uploaded');
    const revokeObjectUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const continued = vi.fn();
    fixture.componentInstance.continue.subscribe(continued);
    const input = fixture.nativeElement.querySelector(
      '[data-document-file-input]',
    ) as HTMLInputElement;
    expect(input.accept).toBe('image/jpeg,image/png');

    selectFile(input, new File([PNG_SIGNATURE], 'document.png'));
    fixture.detectChanges();

    expect((fixture.nativeElement.querySelector('[data-capture-document]') as HTMLButtonElement).disabled)
      .toBe(true);
    expect((fixture.nativeElement.querySelector('[data-upload-document]') as HTMLButtonElement).disabled)
      .toBe(true);
    decode.resolve(image);
    await vi.waitFor(() => expect(fixture.componentInstance.previewUrl()).toBe('blob:uploaded'));
    fixture.detectChanges();

    expect(
      fixture.nativeElement.querySelector('[data-document-rotation-guidance]').textContent,
    ).toContain('rostro del documento se vea vertical');
    expect(fixture.nativeElement.querySelector('[data-rotate-document-left]').textContent).toContain(
      'Girar a la izquierda',
    );
    expect(fixture.nativeElement.querySelector('[data-rotate-document-right]').textContent).toContain(
      'Girar a la derecha',
    );
    expect(context.drawImage).toHaveBeenCalledWith(image, 0, 0, 1920, 960);
    expect(createObjectUrl).toHaveBeenCalledWith(encoded);
    expect(fixture.componentInstance.capturedBlob()).toBe(encoded);
    (fixture.nativeElement.querySelector('[data-continue-document]') as HTMLButtonElement).click();
    expect(continued).toHaveBeenCalledWith(encoded);

    (fixture.nativeElement.querySelector('[data-retake-document]') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(revokeObjectUrl).toHaveBeenCalledWith('blob:uploaded');
    expect(fixture.componentInstance.previewUrl()).toBeNull();
    expect(play).toHaveBeenCalled();
    expect(image.close).toHaveBeenCalledOnce();
  });

  it('rejects a GIF with a forged PNG MIME type and allows the same file to be selected again', async () => {
    prepareValidCapture(fixture);
    const decode = vi.fn();
    vi.stubGlobal('createImageBitmap', decode);
    const input = fixture.nativeElement.querySelector(
      '[data-document-file-input]',
    ) as HTMLInputElement;
    const selection = vi.spyOn(fixture.componentInstance, 'selectDocumentFile');
    const file = new File([GIF_SIGNATURE], 'document.png', { type: 'image/png' });

    selectFile(input, file);
    await fixture.whenStable();
    fixture.detectChanges();
    selectFile(input, file);
    await fixture.whenStable();
    fixture.detectChanges();

    expect(selection).toHaveBeenCalledTimes(2);
    expect(input.value).toBe('');
    expect(decode).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('[data-document-upload-error]').textContent).toContain(
      'JPG o PNG',
    );
  });

  it('reports decode and no-face analysis failures without creating a preview', async () => {
    prepareValidCapture(fixture);
    const input = fixture.nativeElement.querySelector(
      '[data-document-file-input]',
    ) as HTMLInputElement;
    vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValue(new Error('decode failed')));

    selectFile(input, new File([JPEG_SIGNATURE], 'document.jpg', { type: 'image/jpeg' }));
    await vi.waitFor(() => expect(fixture.componentInstance.uploadProcessing()).toBe(false));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-document-upload-error]').textContent).toContain(
      'leer la imagen',
    );

    const image = createImageBitmapDouble(800, 600);
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(image));
    detector.detect.mockReturnValue([]);
    const context = {
      drawImage: vi.fn(),
      getImageData: vi
        .fn()
        .mockReturnValue({ data: alternatingPixels(5, 5), width: 5, height: 5 }),
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
    selectFile(input, new File([PNG_SIGNATURE], 'document.png', { type: 'image/png' }));
    await vi.waitFor(() => expect(fixture.componentInstance.uploadProcessing()).toBe(false));
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[data-document-upload-error]').textContent).toContain(
      'rostro',
    );
    expect(fixture.componentInstance.previewUrl()).toBeNull();
    expect(fixture.componentInstance.capturedBlob()).toBeNull();
    expect(image.close).toHaveBeenCalledOnce();
  });

  it('ignores and cleans up a decoded upload that finishes after destroy', async () => {
    prepareValidCapture(fixture);
    const decoded = deferred<ImageBitmap>();
    const image = createImageBitmapDouble(800, 600);
    const decode = vi.fn().mockReturnValue(decoded.promise);
    vi.stubGlobal('createImageBitmap', decode);
    const createObjectUrl = vi.spyOn(URL, 'createObjectURL');
    const input = fixture.nativeElement.querySelector(
      '[data-document-file-input]',
    ) as HTMLInputElement;

    selectFile(input, new File([JPEG_SIGNATURE], 'document.jpg', { type: 'image/jpeg' }));
    await vi.waitFor(() => expect(decode).toHaveBeenCalledOnce());
    fixture.destroy();
    decoded.resolve(image);
    await Promise.resolve();
    await Promise.resolve();

    expect(image.close).toHaveBeenCalledOnce();
    expect(createObjectUrl).not.toHaveBeenCalled();
  });
});

const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_SIGNATURE = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
const GIF_SIGNATURE = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);

function prepareValidCapture(fixture: ComponentFixture<DocumentCaptureComponent>): void {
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

function selectFile(input: HTMLInputElement, file: File): void {
  Object.defineProperty(input, 'files', {
    configurable: true,
    value: {
      0: file,
      length: 1,
      item: (index: number) => (index === 0 ? file : null),
    },
  });
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function createImageBitmapDouble(width: number, height: number): ImageBitmap {
  return {
    width,
    height,
    close: vi.fn(),
  } as unknown as ImageBitmap;
}
