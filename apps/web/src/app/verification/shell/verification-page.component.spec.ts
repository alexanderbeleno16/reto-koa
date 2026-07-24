import { By } from '@angular/platform-browser';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Observable, Subject } from 'rxjs';
import {
  CAMERA_NAVIGATOR,
  CameraNavigator,
  CameraPermissionService,
} from '../camera/permission/camera-permission.service';
import { deferred } from '../camera/testing/capture-test-helpers';
import { VerificationApiClient } from '../data-access/verification-api.client';
import {
  VerificationApiError,
  VerificationResult,
  VerificationSubmission,
} from '../data-access/verification-api.models';
import { DocumentCaptureComponent } from '../document/document-capture/document-capture.component';
import { DocumentType } from '../document/document.models';
import { SelfieCaptureComponent } from '../selfie/selfie-capture/selfie-capture.component';
import { VerificationPageComponent } from './verification-page.component';

interface TestPermissionStatus {
  readonly status: {
    readonly state: PermissionState;
    addEventListener(type: 'change', listener: EventListener): void;
    removeEventListener(type: 'change', listener: EventListener): void;
  };
  setState(state: PermissionState): void;
}

class TestVerificationApiClient {
  readonly requests: VerificationSubmission[] = [];
  readonly responses: Subject<VerificationResult>[] = [];

  verify(submission: VerificationSubmission): Observable<VerificationResult> {
    this.requests.push(submission);
    const response = new Subject<VerificationResult>();
    this.responses.push(response);
    return response.asObservable();
  }
}

function createPermissionStatus(initialState: PermissionState): TestPermissionStatus {
  let state = initialState;
  let listener: EventListener | null = null;

  return {
    status: {
      get state() {
        return state;
      },
      addEventListener: vi.fn((_type, nextListener) => {
        listener = nextListener;
      }),
      removeEventListener: vi.fn(),
    },
    setState(nextState) {
      state = nextState;
      listener?.(new Event('change'));
    },
  };
}

function createStream() {
  const track = { stop: vi.fn() } as unknown as MediaStreamTrack;
  const stream = {
    getTracks: () => [track],
  } as unknown as MediaStream;
  return { stream, track };
}

function createNavigator(
  permissionStatus: TestPermissionStatus,
  options?: {
    getUserMedia?: ReturnType<typeof vi.fn>;
    mediaDevices?: boolean;
  },
): CameraNavigator {
  return {
    isSecureContext: true,
    permissions: {
      query: vi.fn().mockResolvedValue(permissionStatus.status),
    },
    mediaDevices:
      options?.mediaDevices === false
        ? undefined
        : {
            getUserMedia: (options?.getUserMedia ?? vi.fn()) as unknown as (
              constraints: MediaStreamConstraints,
            ) => Promise<MediaStream>,
          },
  };
}

describe('VerificationPageComponent', () => {
  let pause: ReturnType<typeof vi.spyOn>;
  let play: ReturnType<typeof vi.spyOn>;
  let verificationClient: TestVerificationApiClient;

  beforeEach(() => {
    verificationClient = new TestVerificationApiClient();
    pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    pause.mockRestore();
    play.mockRestore();
  });

  async function render(cameraNavigator: CameraNavigator) {
    await TestBed.configureTestingModule({
      imports: [VerificationPageComponent],
      providers: [
        { provide: CAMERA_NAVIGATOR, useValue: cameraNavigator },
        { provide: VerificationApiClient, useValue: verificationClient },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(VerificationPageComponent);
    fixture.detectChanges();
    await fixture.componentInstance.cameraPermission.initialize();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  async function reachDocumentTypeStep(
    fixture: ComponentFixture<VerificationPageComponent>,
    blob = new Blob(['selfie'], { type: 'image/jpeg' }),
  ): Promise<Blob> {
    const capture = fixture.debugElement.query(By.directive(SelfieCaptureComponent))
      .componentInstance as SelfieCaptureComponent;

    capture.continue.emit(blob);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    return blob;
  }

  async function reachDocumentPhotoStep(
    fixture: ComponentFixture<VerificationPageComponent>,
    documentTypeValue = 'cedula',
  ): Promise<void> {
    await enterDocumentPhotoStep(fixture, documentTypeValue);
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function enterDocumentPhotoStep(
    fixture: ComponentFixture<VerificationPageComponent>,
    documentTypeValue = 'cedula',
  ): Promise<void> {
    await reachDocumentTypeStep(fixture);
    (
      fixture.nativeElement.querySelector(`input[value="${documentTypeValue}"]`) as HTMLInputElement
    ).click();
    fixture.detectChanges();
    (
      fixture.nativeElement.querySelector('[data-continue-document-type]') as HTMLButtonElement
    ).click();
    fixture.detectChanges();
  }

  it('gates the application while permission detection is still pending', async () => {
    const query = new Promise<never>(() => undefined);
    const cameraNavigator: CameraNavigator = {
      isSecureContext: true,
      permissions: { query: vi.fn().mockReturnValue(query) },
      mediaDevices: { getUserMedia: vi.fn() },
    };
    await TestBed.configureTestingModule({
      imports: [VerificationPageComponent],
      providers: [
        { provide: CAMERA_NAVIGATOR, useValue: cameraNavigator },
        { provide: VerificationApiClient, useValue: verificationClient },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(VerificationPageComponent);

    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('[role="dialog"]')).not.toBeNull();
    expect(element.querySelector('[data-app-content]')?.hasAttribute('inert')).toBe(true);
    expect(element.textContent).toContain('Comprobando cámara');
  });

  it('renders the four derived steps, progress text, and a real start action for pre-granted permission', async () => {
    const getUserMedia = vi.fn();
    const status = createPermissionStatus('granted');
    const fixture = await render(createNavigator(status, { getUserMedia }));
    const element = fixture.nativeElement as HTMLElement;

    expect(element.querySelectorAll('[data-step]')).toHaveLength(4);
    expect(element.textContent).toContain('Paso 1 de 4');
    expect(element.querySelector('[role="dialog"]')).toBeNull();
    expect(element.querySelector('[data-start-camera]')).not.toBeNull();
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it('renders the KOA Verify brand asset as a labeled home link', async () => {
    const fixture = await render(createNavigator(createPermissionStatus('granted')));
    const brand = fixture.nativeElement.querySelector('a.brand') as HTMLAnchorElement;
    const logo = brand.querySelector('img.brand__logo') as HTMLImageElement;

    expect(brand.getAttribute('href')).toBe('/');
    expect(brand.getAttribute('aria-label')).toBe('Inicio de KOA Verify');
    expect(logo.getAttribute('src')).toBe('/assets/branding/koa-verify-logo.png');
    expect(logo.getAttribute('alt')).toBe('');
  });

  it('wires an acquired stream to live video, restores focus, and releases tracks on teardown', async () => {
    const acquired = createStream();
    const status = createPermissionStatus('prompt');
    const fixture = await render(
      createNavigator(status, {
        getUserMedia: vi.fn().mockResolvedValue(acquired.stream),
      }),
    );
    const button = fixture.nativeElement.querySelector(
      '[role="dialog"] button',
    ) as HTMLButtonElement;

    button.click();
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();

    const video = fixture.nativeElement.querySelector('[data-camera-preview]') as HTMLVideoElement;
    expect(video.srcObject).toBe(acquired.stream);
    expect(document.activeElement).toBe(
      fixture.nativeElement.querySelector('[data-selfie-workspace]'),
    );

    fixture.destroy();

    expect(acquired.track.stop).toHaveBeenCalledOnce();
  });

  it('restores focus when a service-driven granted state closes the dialog', async () => {
    const status = createPermissionStatus('prompt');
    const fixture = await render(createNavigator(status));
    const appContent = fixture.nativeElement.querySelector('[data-app-content]') as HTMLElement;

    expect(appContent.hasAttribute('inert')).toBe(true);

    status.setState('granted');
    fixture.detectChanges();
    await fixture.whenStable();

    expect(fixture.nativeElement.querySelector('[role="dialog"]')).toBeNull();
    expect(appContent.hasAttribute('inert')).toBe(false);
    expect(document.activeElement).toBe(
      fixture.nativeElement.querySelector('[data-selfie-workspace]'),
    );
  });

  it('restarts camera ownership from the page through the rendered recovery action', async () => {
    const fixture = await render(createNavigator(createPermissionStatus('granted')));
    const capture = fixture.debugElement.query(By.directive(SelfieCaptureComponent))
      .componentInstance as SelfieCaptureComponent;
    const release = vi.spyOn(fixture.componentInstance.cameraPermission, 'releaseCamera');
    const enable = vi
      .spyOn(fixture.componentInstance.cameraPermission, 'enableCamera')
      .mockResolvedValue(undefined);
    capture.detectorError.set('No se pudo reproducir la cámara en vivo.');
    capture.playbackFailure.set(true);
    fixture.detectChanges();

    (fixture.nativeElement.querySelector('[data-reacquire-camera]') as HTMLButtonElement).click();

    expect(release).toHaveBeenCalledOnce();
    expect(enable).toHaveBeenCalledWith('user');
  });

  it('disables the permission action with supported-browser and HTTPS guidance when camera APIs are unavailable', async () => {
    const status = createPermissionStatus('prompt');
    const fixture = await render(createNavigator(status, { mediaDevices: false }));
    const button = fixture.nativeElement.querySelector(
      '[role="dialog"] button',
    ) as HTMLButtonElement;

    expect(button.disabled).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('HTTPS');
  });

  it('keeps the Spanish privacy action linked to meaningful information across rendered steps', async () => {
    const fixture = await render(createNavigator(createPermissionStatus('prompt')));
    const link = fixture.nativeElement.querySelector(
      'a[href="#privacy-information"]',
    ) as HTMLAnchorElement;

    expect(link.textContent).toContain('Privacidad y ayuda');
    expect(fixture.nativeElement.querySelector('#privacy-information')).not.toBeNull();

    await reachDocumentTypeStep(fixture);
    expect(fixture.nativeElement.querySelector('#privacy-information')).not.toBeNull();

    (fixture.nativeElement.querySelector('input[value="cedula"]') as HTMLInputElement).click();
    fixture.detectChanges();
    (
      fixture.nativeElement.querySelector('[data-continue-document-type]') as HTMLButtonElement
    ).click();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(fixture.nativeElement.querySelector('#privacy-information')).not.toBeNull();
  });

  it('retains the captured Blob, stops the camera, and advances atomically to Step 2', async () => {
    const acquired = createStream();
    const fixture = await render(
      createNavigator(createPermissionStatus('prompt'), {
        getUserMedia: vi.fn().mockResolvedValue(acquired.stream),
      }),
    );
    const permissionButton = fixture.nativeElement.querySelector(
      '[role="dialog"] button',
    ) as HTMLButtonElement;
    permissionButton.click();
    await fixture.whenStable();
    fixture.detectChanges();
    const capture = fixture.debugElement.query(By.directive(SelfieCaptureComponent))
      .componentInstance as SelfieCaptureComponent;
    const blob = new Blob(['selfie'], { type: 'image/jpeg' });

    capture.continue.emit(blob);
    fixture.detectChanges();
    await fixture.whenStable();

    expect(fixture.componentInstance.flow.capturedSelfie()).toBe(blob);
    expect(acquired.track.stop).toHaveBeenCalledOnce();
    expect(fixture.nativeElement.textContent).toContain('Paso 2 de 4');
    expect(fixture.nativeElement.textContent).toContain('Selecciona tu tipo de documento');
    expect(fixture.nativeElement.textContent).toContain(
      'La selfie fue capturada y está lista para la verificación.',
    );
    expect(fixture.nativeElement.textContent).not.toContain('selfie válida');
    expect(document.activeElement).toBe(
      fixture.nativeElement.querySelector('[data-step-workspace="document-type"]'),
    );
  });

  it('guards document type continuation, enters the Step 3 camera gate, and retains the selfie', async () => {
    const getUserMedia = vi.fn();
    const fixture = await render(
      createNavigator(createPermissionStatus('prompt'), { getUserMedia }),
    );
    const blob = await reachDocumentTypeStep(fixture);

    const radios = fixture.nativeElement.querySelectorAll(
      'input[type="radio"][name="document-type"]',
    ) as NodeListOf<HTMLInputElement>;
    const continueButton = fixture.nativeElement.querySelector(
      '[data-continue-document-type]',
    ) as HTMLButtonElement;
    expect(radios).toHaveLength(3);
    expect(continueButton.disabled).toBe(true);
    expect(fixture.nativeElement.querySelector('[role="dialog"]')).toBeNull();
    expect(fixture.nativeElement.querySelector('[data-app-content]').hasAttribute('inert')).toBe(
      false,
    );

    continueButton.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('Paso 2 de 4');

    const license = fixture.nativeElement.querySelector(
      'input[value="licencia-conduccion"]',
    ) as HTMLInputElement;
    license.click();
    fixture.detectChanges();
    expect(license.checked).toBe(true);
    expect(continueButton.disabled).toBe(false);

    continueButton.click();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(fixture.componentInstance.flow.capturedSelfie()).toBe(blob);
    expect(fixture.nativeElement.textContent).toContain('Paso 3 de 4');
    expect(fixture.nativeElement.textContent).toContain('Fotografía tu licencia de conducción');
    expect(fixture.nativeElement.querySelector('[role="dialog"]')).not.toBeNull();
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('[data-app-content]').hasAttribute('inert')).toBe(
      true,
    );
    expect(
      Array.from(
        fixture.nativeElement.querySelectorAll('[data-step]') as NodeListOf<HTMLElement>,
        (step) => step.dataset['status'],
      ),
    ).toEqual(['completed', 'completed', 'active', 'pending']);
    expect(document.activeElement).not.toBe(
      fixture.nativeElement.querySelector('[data-step-workspace="document-photo"]'),
    );
  });

  it('reacquires the rear-preferred camera for Step 3 and focuses its workspace after the gate', async () => {
    const request = deferred<MediaStream>();
    const acquired = createStream();
    const getUserMedia = vi.fn().mockReturnValue(request.promise);
    const fixture = await render(
      createNavigator(createPermissionStatus('granted'), { getUserMedia }),
    );
    await enterDocumentPhotoStep(fixture);
    fixture.detectChanges();

    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(fixture.nativeElement.textContent).toContain('Iniciando cámara');
    expect(
      (fixture.nativeElement.querySelector('[role="dialog"] button') as HTMLButtonElement).disabled,
    ).toBe(true);
    fixture.detectChanges();
    expect(getUserMedia).toHaveBeenCalledOnce();

    request.resolve(acquired.stream);
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(getUserMedia).toHaveBeenCalledWith({
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1920 },
        height: { ideal: 1080 },
      },
      audio: false,
    });
    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(fixture.nativeElement.querySelector('[role="dialog"]')).toBeNull();
    expect(
      (fixture.nativeElement.querySelector('[data-document-video]') as HTMLVideoElement).srcObject,
    ).toBe(acquired.stream);
    expect(document.activeElement).toBe(
      fixture.nativeElement.querySelector('[data-step-workspace="document-photo"]'),
    );
  });

  it('submits retained captures once, focuses Step 4, and renders the backend result', async () => {
    const acquired = createStream();
    const fixture = await render(
      createNavigator(createPermissionStatus('granted'), {
        getUserMedia: vi.fn().mockResolvedValue(acquired.stream),
      }),
    );
    await reachDocumentPhotoStep(fixture, 'carne');
    const documentCapture = fixture.debugElement.query(By.directive(DocumentCaptureComponent))
      .componentInstance as DocumentCaptureComponent;
    const documentBlob = new Blob(['document'], { type: 'image/jpeg' });

    documentCapture.capturedBlob.set(documentBlob);
    documentCapture.previewUrl.set('blob:document');
    fixture.detectChanges();
    (fixture.nativeElement.querySelector('[data-continue-document]') as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(fixture.componentInstance.flow.capturedDocument()).toBe(documentBlob);
    expect(fixture.componentInstance.flow.capturedSelfie()).not.toBeNull();
    expect(fixture.componentInstance.selectedDocumentType()).not.toBeNull();
    expect(acquired.track.stop).toHaveBeenCalledOnce();
    expect(fixture.nativeElement.textContent).toContain('Paso 4 de 4');
    expect(fixture.nativeElement.textContent).toContain('Comparando las imágenes');
    expect(verificationClient.requests).toHaveLength(1);
    expect(verificationClient.requests[0].document).toBe(documentBlob);
    expect(
      Array.from(
        fixture.nativeElement.querySelectorAll('[data-step]') as NodeListOf<HTMLElement>,
        (step) => step.dataset['status'],
      ),
    ).toEqual(['completed', 'completed', 'completed', 'active']);
    expect(fixture.nativeElement.querySelector('#privacy-information')).not.toBeNull();
    expect(document.activeElement).toBe(
      fixture.nativeElement.querySelector('[data-step-workspace="result"]'),
    );

    verificationClient.responses[0].next({
      outcome: 'match',
      similarity: 0.91,
      threshold: 0.8,
      documentType: DocumentType.Carne,
    });
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Coincidencia encontrada');
    expect(fixture.nativeElement.textContent).toContain('91 %');
    expect(fixture.nativeElement.textContent).toContain('80 %');
  });

  it('wires manual retry for a non-retryable error to the retained captures', async () => {
    const acquired = createStream();
    const fixture = await render(
      createNavigator(createPermissionStatus('granted'), {
        getUserMedia: vi.fn().mockResolvedValue(acquired.stream),
      }),
    );
    await reachDocumentPhotoStep(fixture, 'cedula');
    const documentBlob = new Blob(['document'], { type: 'image/jpeg' });

    fixture.componentInstance.completeDocument(documentBlob);
    fixture.detectChanges();
    verificationClient.responses[0].error(
      new VerificationApiError('INVALID_IMAGE', 'Invalid', false),
    );
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[data-restart-verification]')).not.toBeNull();
    expect(fixture.componentInstance.flow.capturedSelfie()).not.toBeNull();
    expect(fixture.componentInstance.flow.capturedDocument()).toBe(documentBlob);

    (fixture.nativeElement.querySelector('[data-retry-verification]') as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(verificationClient.requests).toHaveLength(2);
    expect(verificationClient.requests[1].selfie).toBe(
      fixture.componentInstance.flow.capturedSelfie(),
    );
    expect(verificationClient.requests[1].document).toBe(documentBlob);
    expect(fixture.nativeElement.textContent).toContain('Comparando las imágenes');
    expect(document.activeElement).toBe(
      fixture.nativeElement.querySelector('[data-verification-state="pending"]'),
    );
  });

  it('returns face detection errors to document capture with retained identity context', async () => {
    const acquired = createStream();
    const fixture = await render(
      createNavigator(createPermissionStatus('granted'), {
        getUserMedia: vi.fn().mockResolvedValue(acquired.stream),
      }),
    );
    await reachDocumentPhotoStep(fixture, 'carne');
    const selfie = fixture.componentInstance.flow.capturedSelfie();
    const reacquire = vi
      .spyOn(
        fixture.componentInstance.cameraPermission,
        'reacquireCameraIfPermissionGranted',
      )
      .mockResolvedValue(undefined);
    const documentBlob = new Blob(['document'], { type: 'image/jpeg' });

    fixture.componentInstance.completeDocument(documentBlob);
    fixture.detectChanges();
    verificationClient.responses[0].error(
      new VerificationApiError('face_not_detected', 'No se detectó un rostro.', false),
    );
    fixture.detectChanges();

    (
      fixture.nativeElement.querySelector('[data-correct-document]') as HTMLButtonElement
    ).click();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(fixture.componentInstance.currentStep()).toBe('document-photo');
    expect(fixture.componentInstance.flow.capturedSelfie()).toBe(selfie);
    expect(fixture.componentInstance.flow.selectedDocumentType()).toBe(DocumentType.Carne);
    expect(fixture.componentInstance.flow.capturedDocument()).toBeNull();
    expect(fixture.componentInstance.flow.verificationResult()).toEqual({ status: 'idle' });
    expect(reacquire).toHaveBeenCalledWith('environment');
    expect(fixture.componentInstance.cameraGateRequired()).toBe(true);
    expect(document.activeElement).toBe(
      fixture.nativeElement.querySelector('[role="dialog"] button'),
    );
  });

  it('restarts a non-retryable result and restores the selfie camera gate focus', async () => {
    const acquired = createStream();
    const fixture = await render(
      createNavigator(createPermissionStatus('granted'), {
        getUserMedia: vi.fn().mockResolvedValue(acquired.stream),
      }),
    );
    await reachDocumentPhotoStep(fixture);
    vi.spyOn(
      fixture.componentInstance.cameraPermission,
      'reacquireCameraIfPermissionGranted',
    ).mockResolvedValue(undefined);

    fixture.componentInstance.completeDocument(new Blob(['document'], { type: 'image/jpeg' }));
    fixture.detectChanges();
    verificationClient.responses[0].error(
      new VerificationApiError('INVALID_IMAGE', 'Invalid', false),
    );
    fixture.detectChanges();

    (
      fixture.nativeElement.querySelector('[data-restart-verification]') as HTMLButtonElement
    ).click();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(fixture.componentInstance.currentStep()).toBe('selfie');
    expect(fixture.componentInstance.flow.capturedSelfie()).toBeNull();
    expect(fixture.componentInstance.flow.capturedDocument()).toBeNull();
    expect(document.activeElement).toBe(
      fixture.nativeElement.querySelector('[role="dialog"] button'),
    );
  });

  it('ignores a stale duplicate document event outside Step 3', async () => {
    const acquired = createStream();
    const fixture = await render(
      createNavigator(createPermissionStatus('granted'), {
        getUserMedia: vi.fn().mockResolvedValue(acquired.stream),
      }),
    );
    await reachDocumentPhotoStep(fixture);
    const retainedBlob = new Blob(['document'], { type: 'image/jpeg' });
    fixture.componentInstance.completeDocument(retainedBlob);
    fixture.detectChanges();
    await fixture.whenStable();
    const release = vi.spyOn(fixture.componentInstance.cameraPermission, 'releaseCamera');
    const staleBlob = new Blob(['stale-document'], { type: 'image/jpeg' });

    fixture.componentInstance.completeDocument(staleBlob);
    fixture.detectChanges();

    expect(fixture.componentInstance.currentStep()).toBe('result');
    expect(fixture.componentInstance.flow.capturedDocument()).toBe(retainedBlob);
    expect(release).not.toHaveBeenCalled();
  });

  it('ignores a stale duplicate selfie event after Step 1 and retains the first Blob', async () => {
    const fixture = await render(createNavigator(createPermissionStatus('granted')));
    const retainedBlob = await reachDocumentTypeStep(fixture);
    const release = vi.spyOn(fixture.componentInstance.cameraPermission, 'releaseCamera');
    const staleBlob = new Blob(['stale-selfie'], { type: 'image/jpeg' });

    fixture.componentInstance.completeSelfie(staleBlob);
    fixture.detectChanges();

    expect(fixture.componentInstance.currentStep()).toBe('document-type');
    expect(fixture.componentInstance.flow.capturedSelfie()).toBe(retainedBlob);
    expect(release).not.toHaveBeenCalled();
  });

  it('keeps the camera stream active while Retake remains inside Step 1', async () => {
    const acquired = createStream();
    const fixture = await render(
      createNavigator(createPermissionStatus('prompt'), {
        getUserMedia: vi.fn().mockResolvedValue(acquired.stream),
      }),
    );
    (fixture.nativeElement.querySelector('[role="dialog"] button') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();
    const capture = fixture.debugElement.query(By.directive(SelfieCaptureComponent))
      .componentInstance as SelfieCaptureComponent;

    capture.previewUrl.set('blob:selfie');
    capture.capturedBlob.set(new Blob(['selfie'], { type: 'image/jpeg' }));
    capture.detectorStatus.set('ready');
    capture.retake();
    await fixture.whenStable();

    expect(acquired.track.stop).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('Paso 1 de 4');
  });

  it('keeps workspace entrance keyframes free of transformed containing blocks', async () => {
    await render(createNavigator(createPermissionStatus('granted')));

    // JSDOM does not execute keyframe geometry, so inspect Angular's compiled stylesheet contract.
    const componentStyles = (
      VerificationPageComponent as unknown as {
        ɵcmp: { styles: readonly string[] };
      }
    ).ɵcmp.styles.join('\n');
    const workspaceKeyframes = componentStyles.match(
      /@keyframes\s+\S*workspace-in\s*\{[\s\S]*?\}\s*\}/,
    )?.[0];

    expect(workspaceKeyframes).toBeDefined();
    expect(workspaceKeyframes).not.toMatch(/\btransform\s*:/);
  });
});
