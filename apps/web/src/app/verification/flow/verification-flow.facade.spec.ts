import { TestBed } from '@angular/core/testing';
import { Observable, Subject } from 'rxjs';
import { VerificationApiClient } from '../data-access/verification-api.client';
import {
  VerificationApiError,
  VerificationResult,
  VerificationSubmission,
} from '../data-access/verification-api.models';
import { DocumentType } from '../document/document.models';
import { VerificationFlowFacade } from './verification-flow.facade';

class FakeVerificationApiClient {
  readonly requests: VerificationSubmission[] = [];
  readonly responses: Subject<VerificationResult>[] = [];

  verify(submission: VerificationSubmission): Observable<VerificationResult> {
    this.requests.push(submission);
    const response = new Subject<VerificationResult>();
    this.responses.push(response);
    return response.asObservable();
  }
}

describe('VerificationFlowFacade', () => {
  let client: FakeVerificationApiClient;
  let facade: VerificationFlowFacade;

  beforeEach(() => {
    client = new FakeVerificationApiClient();
    TestBed.configureTestingModule({
      providers: [VerificationFlowFacade, { provide: VerificationApiClient, useValue: client }],
    });
    facade = TestBed.inject(VerificationFlowFacade);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  function enterDocumentStep(
    selfie = new Blob(['selfie'], { type: 'image/jpeg' }),
    documentType = DocumentType.Carne,
  ): Blob {
    facade.completeSelfie(selfie);
    facade.selectDocumentType(documentType);
    facade.advanceDocumentType();
    return selfie;
  }

  it('starts each journey at the selfie step with empty captures and an idle request', () => {
    expect(facade.currentStep()).toBe('selfie');
    expect(facade.capturedSelfie()).toBeNull();
    expect(facade.capturedDocument()).toBeNull();
    expect(facade.selectedDocumentType()).toBeNull();
    expect(facade.verificationResult()).toEqual({ status: 'idle' });
    expect(facade.progressText()).toBe('Paso 1 de 4');
    expect(facade.steps().map(({ id, status }) => ({ id, status }))).toEqual([
      { id: 'selfie', status: 'active' },
      { id: 'document-type', status: 'pending' },
      { id: 'document-photo', status: 'pending' },
      { id: 'result', status: 'pending' },
    ]);
  });

  it('completes the selfie atomically and retains the first accepted Blob', () => {
    const retainedBlob = new Blob(['selfie'], { type: 'image/jpeg' });
    const staleBlob = new Blob(['stale-selfie'], { type: 'image/jpeg' });

    expect(facade.completeSelfie(retainedBlob)).toBe(true);
    expect(facade.completeSelfie(staleBlob)).toBe(false);

    expect(facade.capturedSelfie()).toBe(retainedBlob);
    expect(facade.currentStep()).toBe('document-type');
    expect(facade.progressText()).toBe('Paso 2 de 4');
  });

  it('guards document selection and advances only after a valid type is selected', () => {
    expect(facade.selectDocumentType(DocumentType.Cedula)).toBe(false);
    expect(facade.advanceDocumentType()).toBe(false);

    facade.completeSelfie(new Blob(['selfie']));

    expect(facade.advanceDocumentType()).toBe(false);
    expect(facade.selectDocumentType(DocumentType.LicenciaConduccion)).toBe(true);
    expect(facade.selectedDocumentTypeLabel()).toBe('licencia de conducción');
    expect(facade.advanceDocumentType()).toBe(true);
    expect(facade.currentStep()).toBe('document-photo');
  });

  it('submits exactly once after document completion and accepts the backend match decision', () => {
    const selfie = enterDocumentStep();
    const document = new Blob(['document'], { type: 'image/jpeg' });

    expect(facade.completeDocument(document)).toBe(true);
    expect(facade.completeDocument(new Blob(['stale-document']))).toBe(false);

    expect(client.requests).toEqual([{ selfie, document, documentType: DocumentType.Carne }]);
    expect(facade.verificationResult()).toEqual({ status: 'pending' });
    expect(facade.currentStep()).toBe('result');
    expect(facade.capturedSelfie()).toBe(selfie);
    expect(facade.capturedDocument()).toBe(document);

    client.responses[0].next({
      outcome: 'match',
      similarity: 0.91,
      threshold: 0.8,
      documentType: DocumentType.Carne,
    });

    expect(facade.verificationResult()).toEqual({
      status: 'match',
      similarity: 0.91,
      threshold: 0.8,
      documentType: DocumentType.Carne,
    });
  });

  it('preserves the backend no-match outcome without recalculating the threshold', () => {
    enterDocumentStep();
    facade.completeDocument(new Blob(['document']));

    client.responses[0].next({
      outcome: 'no-match',
      similarity: 0.49,
      threshold: 0.7,
      documentType: DocumentType.Carne,
    });

    expect(facade.verificationResult()).toMatchObject({
      status: 'no-match',
      similarity: 0.49,
      threshold: 0.7,
    });
  });

  it('does not retry automatically and explicitly retries with the retained Blob instances', () => {
    const selfie = enterDocumentStep();
    const document = new Blob(['document'], { type: 'image/jpeg' });
    facade.completeDocument(document);

    client.responses[0].error(
      new VerificationApiError('DEPENDENCY_UNAVAILABLE', 'Unavailable', true),
    );

    expect(client.requests).toHaveLength(1);
    expect(facade.verificationResult()).toMatchObject({
      status: 'error',
      retryable: true,
    });

    expect(facade.retryVerification()).toBe(true);
    expect(client.requests).toHaveLength(2);
    expect(client.requests[1]).toEqual({
      selfie,
      document,
      documentType: DocumentType.Carne,
    });
    expect(facade.verificationResult()).toEqual({ status: 'pending' });
  });

  it('explicitly retries a non-retryable error with retained Blobs and blocks duplicate submit', () => {
    const selfie = enterDocumentStep();
    const document = new Blob(['document'], { type: 'image/png' });
    const normalizedMessage =
      'No se detectó un rostro utilizable en una o ambas imágenes. Reinicia la verificación y vuelve a capturarlas.';
    facade.completeDocument(document);
    client.responses[0].error(
      new VerificationApiError('face_not_detected', normalizedMessage, false),
    );

    expect(facade.verificationResult()).toMatchObject({
      status: 'error',
      code: 'face_not_detected',
      message: normalizedMessage,
      retryable: false,
    });

    expect(facade.retryVerification()).toBe(true);
    expect(client.requests).toHaveLength(2);
    expect(client.requests[1]).toEqual({
      selfie,
      document,
      documentType: DocumentType.Carne,
    });
    expect(facade.capturedSelfie()).toBe(selfie);
    expect(facade.capturedDocument()).toBe(document);
    expect(facade.verificationResult()).toEqual({ status: 'pending' });

    expect(facade.retryVerification()).toBe(false);
    expect(client.requests).toHaveLength(2);
  });

  it('uses the controlled fallback for unexpected client errors', () => {
    enterDocumentStep();
    facade.completeDocument(new Blob(['document'], { type: 'image/jpeg' }));

    client.responses[0].error(new Error('SENSITIVE_UNEXPECTED_ERROR'));

    expect(facade.verificationResult()).toEqual({
      status: 'error',
      code: 'UNEXPECTED_ERROR',
      message: 'No se pudo completar la verificación.',
      retryable: false,
    });
    expect(facade.verificationResult()).not.toMatchObject({
      message: 'SENSITIVE_UNEXPECTED_ERROR',
    });
  });

  it('restart clears the journey and retained captures', () => {
    enterDocumentStep();
    facade.completeDocument(new Blob(['document']));
    facade.restartVerification();

    expect(facade.currentStep()).toBe('selfie');
    expect(facade.capturedSelfie()).toBeNull();
    expect(facade.capturedDocument()).toBeNull();
    expect(facade.selectedDocumentType()).toBeNull();
    expect(facade.verificationResult()).toEqual({ status: 'idle' });
  });

  it('cancels and ignores a stale pending response when the journey restarts', () => {
    enterDocumentStep();
    facade.completeDocument(new Blob(['document']));
    const staleResponse = client.responses[0];

    facade.restartVerification();
    staleResponse.next({
      outcome: 'match',
      similarity: 1,
      threshold: 0.8,
      documentType: DocumentType.Carne,
    });

    expect(staleResponse.observed).toBe(false);
    expect(facade.verificationResult()).toEqual({ status: 'idle' });
    expect(facade.currentStep()).toBe('selfie');
  });

  it('cancels a pending request and clears sensitive Blob references on destroy', () => {
    enterDocumentStep();
    facade.completeDocument(new Blob(['document']));
    const pendingResponse = client.responses[0];

    facade.ngOnDestroy();

    expect(pendingResponse.observed).toBe(false);
    expect(facade.capturedSelfie()).toBeNull();
    expect(facade.capturedDocument()).toBeNull();
  });
});
