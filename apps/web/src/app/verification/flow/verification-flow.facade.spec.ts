import { DocumentType } from '../document/document.models';
import { VerificationFlowFacade } from './verification-flow.facade';

describe('VerificationFlowFacade', () => {
  it('starts each journey at the selfie step with empty captures and derived progress', () => {
    const facade = new VerificationFlowFacade();

    expect(facade.currentStep()).toBe('selfie');
    expect(facade.capturedSelfie()).toBeNull();
    expect(facade.capturedDocument()).toBeNull();
    expect(facade.selectedDocumentType()).toBeNull();
    expect(facade.selectedDocumentTypeLabel()).toBe('documento');
    expect(facade.progressText()).toBe('Paso 1 de 4');
    expect(facade.steps().map(({ id, status }) => ({ id, status }))).toEqual([
      { id: 'selfie', status: 'active' },
      { id: 'document-type', status: 'pending' },
      { id: 'document-photo', status: 'pending' },
      { id: 'result', status: 'pending' },
    ]);
  });

  it('completes the selfie atomically and retains the first accepted Blob', () => {
    const facade = new VerificationFlowFacade();
    const retainedBlob = new Blob(['selfie'], { type: 'image/jpeg' });
    const staleBlob = new Blob(['stale-selfie'], { type: 'image/jpeg' });

    expect(facade.completeSelfie(retainedBlob)).toBe(true);
    expect(facade.completeSelfie(staleBlob)).toBe(false);

    expect(facade.capturedSelfie()).toBe(retainedBlob);
    expect(facade.currentStep()).toBe('document-type');
    expect(facade.progressText()).toBe('Paso 2 de 4');
    expect(facade.steps().map((step) => step.status)).toEqual([
      'completed',
      'active',
      'pending',
      'pending',
    ]);
  });

  it('guards document selection and advances only after a valid type is selected', () => {
    const facade = new VerificationFlowFacade();

    expect(facade.selectDocumentType(DocumentType.Cedula)).toBe(false);
    expect(facade.advanceDocumentType()).toBe(false);

    facade.completeSelfie(new Blob(['selfie']));

    expect(facade.advanceDocumentType()).toBe(false);
    expect(facade.selectDocumentType(DocumentType.LicenciaConduccion)).toBe(true);
    expect(facade.selectedDocumentType()).toBe(DocumentType.LicenciaConduccion);
    expect(facade.selectedDocumentTypeLabel()).toBe('licencia de conducción');
    expect(facade.advanceDocumentType()).toBe(true);
    expect(facade.currentStep()).toBe('document-photo');
    expect(facade.progressText()).toBe('Paso 3 de 4');
    expect(facade.advanceDocumentType()).toBe(false);
  });

  it('completes the document atomically and ignores stale duplicate events', () => {
    const facade = new VerificationFlowFacade();
    const selfieBlob = new Blob(['selfie']);
    const retainedDocumentBlob = new Blob(['document']);
    const staleDocumentBlob = new Blob(['stale-document']);

    expect(facade.completeDocument(retainedDocumentBlob)).toBe(false);
    facade.completeSelfie(selfieBlob);
    facade.selectDocumentType(DocumentType.Carne);
    facade.advanceDocumentType();

    expect(facade.completeDocument(retainedDocumentBlob)).toBe(true);
    expect(facade.completeDocument(staleDocumentBlob)).toBe(false);

    expect(facade.capturedSelfie()).toBe(selfieBlob);
    expect(facade.capturedDocument()).toBe(retainedDocumentBlob);
    expect(facade.selectedDocumentType()).toBe(DocumentType.Carne);
    expect(facade.currentStep()).toBe('result');
    expect(facade.progressText()).toBe('Paso 4 de 4');
    expect(facade.steps().map((step) => step.status)).toEqual([
      'completed',
      'completed',
      'completed',
      'active',
    ]);
  });

  it('keeps state and captured Blobs isolated per facade instance', () => {
    const firstJourney = new VerificationFlowFacade();
    const secondJourney = new VerificationFlowFacade();
    const selfieBlob = new Blob(['first-selfie']);

    firstJourney.completeSelfie(selfieBlob);
    firstJourney.selectDocumentType(DocumentType.Cedula);

    expect(firstJourney.currentStep()).toBe('document-type');
    expect(firstJourney.capturedSelfie()).toBe(selfieBlob);
    expect(firstJourney.selectedDocumentType()).toBe(DocumentType.Cedula);
    expect(secondJourney.currentStep()).toBe('selfie');
    expect(secondJourney.capturedSelfie()).toBeNull();
    expect(secondJourney.selectedDocumentType()).toBeNull();
  });
});
