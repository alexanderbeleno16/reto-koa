import type { DocumentType } from '../document/document.models';

export type VerificationStepId = 'selfie' | 'document-type' | 'document-photo' | 'result';

export type VerificationStepStatus = 'completed' | 'active' | 'pending';

export interface VerificationStep {
  readonly id: VerificationStepId;
  readonly label: string;
  readonly status: VerificationStepStatus;
}

export interface VerificationState {
  readonly currentStep: VerificationStepId;
  readonly completedSteps: readonly VerificationStepId[];
  readonly selfieCaptured: boolean;
  readonly documentType: DocumentType | null;
  readonly documentPhotoCaptured: boolean;
}

export type VerificationAction =
  | { readonly type: 'selfie-completed' }
  | {
      readonly type: 'document-type-selected';
      readonly documentType: DocumentType;
    }
  | { readonly type: 'document-photo-captured' }
  | { readonly type: 'advance' };
