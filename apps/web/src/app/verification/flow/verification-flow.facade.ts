import { computed, Injectable, signal } from '@angular/core';
import {
  createVerificationSteps,
  initialVerificationState,
  verificationReducer,
} from './verification-machine';
import { DOCUMENT_TYPE_LABELS, DocumentType } from '../document/document.models';
import { VerificationAction, VerificationState } from './verification.models';

@Injectable()
export class VerificationFlowFacade {
  private readonly verificationState = signal<VerificationState>({
    ...initialVerificationState,
    completedSteps: [...initialVerificationState.completedSteps],
  });
  private readonly capturedSelfieState = signal<Blob | null>(null);
  private readonly capturedDocumentState = signal<Blob | null>(null);

  readonly capturedSelfie = this.capturedSelfieState.asReadonly();
  readonly capturedDocument = this.capturedDocumentState.asReadonly();
  readonly steps = computed(() => createVerificationSteps(this.verificationState()));
  readonly currentStep = computed(() => this.verificationState().currentStep);
  readonly selectedDocumentType = computed(() => this.verificationState().documentType);
  readonly selectedDocumentTypeLabel = computed(() => {
    const documentType = this.selectedDocumentType();
    return documentType === null
      ? 'documento'
      : DOCUMENT_TYPE_LABELS[documentType].toLocaleLowerCase('es');
  });
  readonly progressText = computed(() => {
    const steps = this.steps();
    const activeIndex = steps.findIndex((step) => step.status === 'active');
    return `Paso ${activeIndex + 1} de ${steps.length}`;
  });

  completeSelfie(blob: Blob): boolean {
    const currentState = this.verificationState();
    const nextState = verificationReducer(currentState, { type: 'selfie-completed' });
    if (nextState === currentState) {
      return false;
    }

    this.capturedSelfieState.set(blob);
    this.verificationState.set(nextState);
    return true;
  }

  selectDocumentType(documentType: DocumentType): boolean {
    return this.transition({ type: 'document-type-selected', documentType });
  }

  advanceDocumentType(): boolean {
    return this.transition({ type: 'advance' });
  }

  completeDocument(blob: Blob): boolean {
    const currentState = this.verificationState();
    const capturedState = verificationReducer(currentState, { type: 'document-photo-captured' });
    if (capturedState === currentState) {
      return false;
    }

    const completedState = verificationReducer(capturedState, { type: 'advance' });
    if (completedState === capturedState) {
      return false;
    }

    this.capturedDocumentState.set(blob);
    this.verificationState.set(completedState);
    return true;
  }

  private transition(action: VerificationAction): boolean {
    const currentState = this.verificationState();
    const nextState = verificationReducer(currentState, action);
    if (nextState === currentState) {
      return false;
    }

    this.verificationState.set(nextState);
    return true;
  }
}
