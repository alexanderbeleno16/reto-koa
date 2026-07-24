import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  effect,
  inject,
  OnDestroy,
  OnInit,
  viewChild,
} from '@angular/core';
import { CameraPermissionService } from '../camera/permission/camera-permission.service';
import { CameraPermissionDialogComponent } from '../camera/permission/camera-permission-dialog/camera-permission-dialog.component';
import { DocumentCaptureComponent } from '../document/document-capture/document-capture.component';
import { DocumentTypeSelectionComponent } from '../document/document-type-selection/document-type-selection.component';
import { DocumentType } from '../document/document.models';
import { VerificationResultComponent } from '../result/verification-result.component';
import { SelfieCaptureComponent } from '../selfie/selfie-capture/selfie-capture.component';
import { VerificationFlowFacade } from '../flow/verification-flow.facade';
import { VerificationStepperComponent } from './verification-stepper/verification-stepper.component';

@Component({
  selector: 'app-verification-page',
  imports: [
    CameraPermissionDialogComponent,
    DocumentCaptureComponent,
    DocumentTypeSelectionComponent,
    SelfieCaptureComponent,
    VerificationResultComponent,
    VerificationStepperComponent,
  ],
  providers: [VerificationFlowFacade],
  templateUrl: './verification-page.component.html',
  styleUrl: './verification-page.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VerificationPageComponent implements OnInit, OnDestroy {
  readonly cameraPermission = inject(CameraPermissionService);
  readonly flow = inject(VerificationFlowFacade);
  readonly steps = this.flow.steps;
  readonly currentStep = this.flow.currentStep;
  readonly selectedDocumentType = this.flow.selectedDocumentType;
  readonly selectedDocumentTypeLabel = this.flow.selectedDocumentTypeLabel;
  readonly verificationResult = this.flow.verificationResult;
  readonly progressText = this.flow.progressText;
  private readonly cameraWorkspace = viewChild<ElementRef<HTMLElement>>('cameraWorkspace');
  private readonly activeStepWorkspace = viewChild<ElementRef<HTMLElement>>('activeStepWorkspace');
  private wasPermissionRequired = true;
  private previousStep = this.flow.currentStep();
  readonly cameraStepActive = computed(() => {
    const currentStep = this.currentStep();
    return currentStep === 'selfie' || currentStep === 'document-photo';
  });
  readonly cameraGateRequired = computed(
    () => this.cameraStepActive() && this.cameraPermission.permissionRequired(),
  );
  readonly showCameraStartAction = computed(
    () =>
      this.cameraPermission.permissionState() === 'granted' &&
      this.cameraPermission.stream() === null,
  );
  readonly permissionDialogChecking = computed(
    () => this.cameraPermission.permissionState() === 'checking',
  );
  readonly permissionDialogBusy = computed(
    () => this.cameraPermission.isRequesting() || this.permissionDialogChecking(),
  );
  readonly permissionDialogRetry = computed(() => {
    const state = this.cameraPermission.permissionState();
    return state === 'denied' || state === 'error';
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
    if (currentStep === 'document-photo') {
      void this.cameraPermission.reacquireCameraIfPermissionGranted('environment');
    }
    if (!this.cameraGateRequired()) {
      queueMicrotask(() =>
        (currentStep === 'selfie'
          ? this.cameraWorkspace()
          : this.activeStepWorkspace()
        )?.nativeElement.focus(),
      );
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
    if (this.flow.completeSelfie(blob)) {
      this.cameraPermission.releaseCamera();
    }
  }

  selectDocumentType(documentType: DocumentType): void {
    this.flow.selectDocumentType(documentType);
  }

  continueDocumentType(): void {
    this.flow.advanceDocumentType();
  }

  completeDocument(blob: Blob): void {
    if (this.flow.completeDocument(blob)) {
      this.cameraPermission.releaseCamera();
    }
  }

  retryVerification(): void {
    this.flow.retryVerification();
  }

  correctDocument(): void {
    this.flow.correctDocument();
  }

  restartVerification(): void {
    this.cameraPermission.releaseCamera();
    this.flow.restartVerification();
    void this.cameraPermission.reacquireCameraIfPermissionGranted('user');
  }

  ngOnDestroy(): void {
    this.cameraPermission.releaseCamera();
  }
}
