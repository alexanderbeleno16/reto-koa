import type { DocumentType } from '../document/document.models';

export interface VerificationSubmission {
  readonly selfie: Blob;
  readonly document: Blob;
  readonly documentType: DocumentType;
}

export interface VerificationResult {
  readonly outcome: 'match' | 'no-match';
  readonly similarity: number;
  readonly threshold: number;
  readonly documentType: DocumentType;
}

export class VerificationApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'VerificationApiError';
  }
}
