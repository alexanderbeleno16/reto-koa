import { computed, inject, Injectable, OnDestroy, signal } from '@angular/core';
import { Subscription } from 'rxjs';
import {
  createVerificationSteps,
  initialVerificationState,
  verificationReducer,
} from './verification-machine';
import { DOCUMENT_TYPE_LABELS, DocumentType } from '../document/document.models';
import {
  VerificationAction,
  VerificationRequestState,
  VerificationState,
} from './verification.models';
import { VerificationApiClient } from '../data-access/verification-api.client';
import { VerificationApiError, VerificationResult } from '../data-access/verification-api.models';

@Injectable()
export class VerificationFlowFacade implements OnDestroy {
  private readonly verificationClient = inject(VerificationApiClient);
  private readonly verificationState = signal<VerificationState>(createInitialState());
  private readonly capturedSelfieState = signal<Blob | null>(null);
  private readonly capturedDocumentState = signal<Blob | null>(null);
  private readonly verificationRequestState = signal<VerificationRequestState>({
    status: 'idle',
  });
  private activeRequest: Subscription | null = null;
  private requestGeneration = 0;

  readonly capturedSelfie = this.capturedSelfieState.asReadonly();
  readonly capturedDocument = this.capturedDocumentState.asReadonly();
  readonly verificationResult = this.verificationRequestState.asReadonly();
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
    this.startVerification();
    return true;
  }

  retryVerification(): boolean {
    const currentRequest = this.verificationRequestState();
    if (currentRequest.status !== 'error') {
      return false;
    }

    return this.startVerification();
  }

  correctDocument(): boolean {
    const request = this.verificationRequestState();
    if (request.status !== 'error' || request.code !== 'face_not_detected') {
      return false;
    }

    const currentState = this.verificationState();
    const nextState = verificationReducer(currentState, { type: 'correct-document' });
    if (nextState === currentState) {
      return false;
    }

    this.cancelActiveRequest();
    this.capturedDocumentState.set(null);
    this.verificationRequestState.set({ status: 'idle' });
    this.verificationState.set(nextState);
    return true;
  }

  restartVerification(): void {
    this.cancelActiveRequest();
    this.verificationState.set(createInitialState());
    this.capturedSelfieState.set(null);
    this.capturedDocumentState.set(null);
    this.verificationRequestState.set({ status: 'idle' });
  }

  ngOnDestroy(): void {
    this.cancelActiveRequest();
    this.capturedSelfieState.set(null);
    this.capturedDocumentState.set(null);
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

  private startVerification(): boolean {
    const selfie = this.capturedSelfieState();
    const document = this.capturedDocumentState();
    const documentType = this.verificationState().documentType;
    if (
      this.verificationState().currentStep !== 'result' ||
      selfie === null ||
      document === null ||
      documentType === null
    ) {
      return false;
    }

    this.cancelActiveRequest();
    const generation = this.requestGeneration;
    this.verificationRequestState.set({ status: 'pending' });

    const request = this.verificationClient.verify({ selfie, document, documentType }).subscribe({
      next: (result) => this.acceptVerificationResult(result, generation),
      error: (error: unknown) => this.acceptVerificationError(error, generation),
      complete: () => {
        if (generation === this.requestGeneration) {
          this.activeRequest = null;
        }
      },
    });
    this.activeRequest = request.closed ? null : request;
    return true;
  }

  private acceptVerificationResult(result: VerificationResult, generation: number): void {
    if (generation !== this.requestGeneration) {
      return;
    }

    this.verificationRequestState.set({
      status: result.outcome,
      similarity: result.similarity,
      threshold: result.threshold,
      documentType: result.documentType,
    });
  }

  private acceptVerificationError(error: unknown, generation: number): void {
    if (generation !== this.requestGeneration) {
      return;
    }

    this.activeRequest = null;
    const verificationError =
      error instanceof VerificationApiError
        ? error
        : new VerificationApiError(
            'UNEXPECTED_ERROR',
            'No se pudo completar la verificación.',
            false,
          );
    this.verificationRequestState.set({
      status: 'error',
      code: verificationError.code,
      message: verificationError.message,
      retryable: verificationError.retryable,
    });
  }

  private cancelActiveRequest(): void {
    this.requestGeneration += 1;
    this.activeRequest?.unsubscribe();
    this.activeRequest = null;
  }
}

function createInitialState(): VerificationState {
  return {
    ...initialVerificationState,
    completedSteps: [...initialVerificationState.completedSteps],
  };
}
