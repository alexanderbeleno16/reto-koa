import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  effect,
  inject,
  OnDestroy,
  OnInit,
  signal,
  viewChild,
} from '@angular/core';
import { CameraPermissionService } from '../camera/permission/camera-permission.service';
import { CameraPermissionDialogComponent } from '../camera/permission/camera-permission-dialog/camera-permission-dialog.component';
import { DocumentCaptureComponent } from '../document/document-capture/document-capture.component';
import { DocumentTypeSelectionComponent } from '../document/document-type-selection/document-type-selection.component';
import { SelfieCaptureComponent } from '../selfie/selfie-capture/selfie-capture.component';
import { VerificationStepperComponent } from './verification-stepper/verification-stepper.component';
import {
  createVerificationSteps,
  initialVerificationState,
  verificationReducer,
} from '../flow/verification-machine';
import { DOCUMENT_TYPE_LABELS, DocumentType } from '../flow/verification.models';

@Component({
  selector: 'app-verification-page',
  imports: [
    CameraPermissionDialogComponent,
    DocumentCaptureComponent,
    DocumentTypeSelectionComponent,
    SelfieCaptureComponent,
    VerificationStepperComponent,
  ],
  templateUrl: './verification-page.component.html',
  styleUrl: './verification-page.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VerificationPageComponent implements OnInit, OnDestroy {
  readonly cameraPermission = inject(CameraPermissionService);
  private readonly verificationState = signal(initialVerificationState);
  readonly capturedSelfie = signal<Blob | null>(null);
  readonly capturedDocument = signal<Blob | null>(null);
  private readonly cameraWorkspace = viewChild<ElementRef<HTMLElement>>('cameraWorkspace');
  private readonly activeStepWorkspace = viewChild<ElementRef<HTMLElement>>('activeStepWorkspace');
  private wasPermissionRequired = true;
  private previousStep = initialVerificationState.currentStep;
  readonly steps = computed(() => createVerificationSteps(this.verificationState()));
  readonly currentStep = computed(() => this.verificationState().currentStep);
  readonly selectedDocumentType = computed(() => this.verificationState().documentType);
  readonly selectedDocumentTypeLabel = computed(() => {
    const documentType = this.selectedDocumentType();
    return documentType === null
      ? 'documento'
      : DOCUMENT_TYPE_LABELS[documentType].toLocaleLowerCase('es');
  });
  readonly cameraStepActive = computed(() => {
    const currentStep = this.currentStep();
    return currentStep === 'selfie' || currentStep === 'document-photo';
  });
  readonly cameraGateRequired = computed(
    () => this.cameraStepActive() && this.cameraPermission.permissionRequired(),
  );
  readonly progressText = computed(() => {
    const steps = this.steps();
    const activeIndex = steps.findIndex((step) => step.status === 'active');
    return `Paso ${activeIndex + 1} de ${steps.length}`;
  });
  private readonly restoreFocusAfterGate = effect(() => {
    const permissionRequired = this.cameraGateRequired();
    if (this.wasPermissionRequired && !permissionRequired) {
      queueMicrotask(() => this.cameraWorkspace()?.nativeElement.focus());
    }
    this.wasPermissionRequired = permissionRequired;
  });
  private readonly restoreFocusAfterStepChange = effect(() => {
    const currentStep = this.currentStep();
    if (currentStep === this.previousStep) {
      return;
    }

    this.previousStep = currentStep;
    if (currentStep !== 'selfie' && !this.cameraGateRequired()) {
      queueMicrotask(() => this.activeStepWorkspace()?.nativeElement.focus());
    }
  });

  ngOnInit(): void {
    void this.cameraPermission.initialize();
  }

  enableCamera(): void {
    void this.cameraPermission.enableCamera(
      this.currentStep() === 'document-photo' ? 'environment' : 'user',
    );
  }

  restartCamera(): void {
    this.cameraPermission.releaseCamera();
    this.enableCamera();
  }

  completeSelfie(blob: Blob): void {
    if (this.verificationState().currentStep !== 'selfie') {
      return;
    }

    this.capturedSelfie.set(blob);
    this.verificationState.update((state) =>
      verificationReducer(state, { type: 'selfie-completed' }),
    );
    this.cameraPermission.releaseCamera();
  }

  selectDocumentType(documentType: DocumentType): void {
    this.verificationState.update((state) =>
      verificationReducer(state, { type: 'document-type-selected', documentType }),
    );
  }

  continueDocumentType(): void {
    this.verificationState.update((state) => verificationReducer(state, { type: 'advance' }));
  }

  completeDocument(blob: Blob): void {
    if (this.verificationState().currentStep !== 'document-photo') {
      return;
    }

    this.capturedDocument.set(blob);
    this.verificationState.update((state) =>
      verificationReducer(verificationReducer(state, { type: 'document-photo-captured' }), {
        type: 'advance',
      }),
    );
    this.cameraPermission.releaseCamera();
  }

  ngOnDestroy(): void {
    this.cameraPermission.releaseCamera();
  }
}
