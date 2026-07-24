import { DocumentType } from '../document/document.models';
import {
  createVerificationSteps,
  initialVerificationState,
  verificationReducer,
} from './verification-machine';

describe('verificationReducer', () => {
  const documentTypeMappings = [
    ['Cedula', DocumentType.Cedula, 'cedula'],
    ['Carne', DocumentType.Carne, 'carne'],
    ['LicenciaConduccion', DocumentType.LicenciaConduccion, 'licencia-conduccion'],
  ] as const;

  it('starts on the selfie step with the remaining steps pending', () => {
    expect(initialVerificationState.currentStep).toBe('selfie');
    const steps = createVerificationSteps(initialVerificationState);
    expect(steps.map((step) => step.status)).toEqual(['active', 'pending', 'pending', 'pending']);
    expect(steps.map((step) => step.label)).toEqual([
      'Selfie',
      'Tipo de documento',
      'Foto del documento',
      'Resultado',
    ]);
  });

  it('does not advance until the current step requirements are satisfied', () => {
    const unchanged = verificationReducer(initialVerificationState, {
      type: 'advance',
    });

    expect(unchanged).toBe(initialVerificationState);
  });

  it('completes the selfie and advances atomically before preserving later domain values', () => {
    const documentTypeStep = verificationReducer(initialVerificationState, {
      type: 'selfie-completed',
    });

    expect(documentTypeStep.currentStep).toBe('document-type');
    expect(documentTypeStep.completedSteps).toEqual(['selfie']);
    expect(documentTypeStep.selfieCaptured).toBe(true);

    const stillOnDocumentType = verificationReducer(documentTypeStep, {
      type: 'advance',
    });
    expect(stillOnDocumentType).toBe(documentTypeStep);

    const withDocumentType = verificationReducer(documentTypeStep, {
      type: 'document-type-selected',
      documentType: DocumentType.Cedula,
    });
    const documentPhotoStep = verificationReducer(withDocumentType, {
      type: 'advance',
    });

    expect(DocumentType).toEqual({
      Cedula: 'cedula',
      Carne: 'carne',
      LicenciaConduccion: 'licencia-conduccion',
    });
    expect(documentPhotoStep.currentStep).toBe('document-photo');
    expect(documentPhotoStep.completedSteps).toEqual(['selfie', 'document-type']);
    expect(documentPhotoStep.selfieCaptured).toBe(true);
    expect(documentPhotoStep.documentType).toBe(DocumentType.Cedula);
    expect(createStatuses(documentPhotoStep)).toEqual([
      'completed',
      'completed',
      'active',
      'pending',
    ]);
  });

  it('does not enter the result step without a captured document photo', () => {
    const state = {
      ...initialVerificationState,
      currentStep: 'document-photo' as const,
      completedSteps: ['selfie', 'document-type'] as const,
      selfieCaptured: true,
      documentType: DocumentType.LicenciaConduccion,
    };

    expect(verificationReducer(state, { type: 'advance' })).toBe(state);
  });

  it.each(documentTypeMappings)(
    'preserves the exact %s reducer value through Step 2',
    (_name, documentType, serializedValue) => {
      const documentTypeStep = verificationReducer(initialVerificationState, {
        type: 'selfie-completed',
      });
      const selected = verificationReducer(documentTypeStep, {
        type: 'document-type-selected',
        documentType,
      });
      const advanced = verificationReducer(selected, { type: 'advance' });

      expect(documentType).toBe(serializedValue);
      expect(selected.documentType).toBe(documentType);
      expect(advanced.documentType).toBe(documentType);
      expect(advanced.currentStep).toBe('document-photo');
    },
  );

  it('replaces the controlled document type when the user switches options', () => {
    const documentTypeStep = verificationReducer(initialVerificationState, {
      type: 'selfie-completed',
    });
    const firstSelection = verificationReducer(documentTypeStep, {
      type: 'document-type-selected',
      documentType: DocumentType.Cedula,
    });
    const switchedSelection = verificationReducer(firstSelection, {
      type: 'document-type-selected',
      documentType: DocumentType.Carne,
    });

    expect(switchedSelection.documentType).toBe(DocumentType.Carne);
    expect(switchedSelection.currentStep).toBe('document-type');
  });

  it('marks completed steps and enters result after a document photo is captured', () => {
    const documentPhotoState = {
      ...initialVerificationState,
      currentStep: 'document-photo' as const,
      completedSteps: ['selfie', 'document-type'] as const,
      selfieCaptured: true,
      documentType: DocumentType.Carne,
    };
    const captured = verificationReducer(documentPhotoState, {
      type: 'document-photo-captured',
    });
    const result = verificationReducer(captured, { type: 'advance' });

    expect(result.currentStep).toBe('result');
    expect(result.completedSteps).toEqual(['selfie', 'document-type', 'document-photo']);
    expect(createStatuses(result)).toEqual(['completed', 'completed', 'completed', 'active']);
  });

  it('ignores actions that do not belong to the active step', () => {
    expect(
      verificationReducer(initialVerificationState, {
        type: 'document-type-selected',
        documentType: DocumentType.Cedula,
      }),
    ).toBe(initialVerificationState);
    expect(
      verificationReducer(initialVerificationState, {
        type: 'document-photo-captured',
      }),
    ).toBe(initialVerificationState);
  });

  it('returns from result to document capture while preserving the selfie and document type', () => {
    const resultState = {
      ...initialVerificationState,
      currentStep: 'result' as const,
      completedSteps: ['selfie', 'document-type', 'document-photo'] as const,
      selfieCaptured: true,
      documentType: DocumentType.Carne,
      documentPhotoCaptured: true,
    };

    const corrected = verificationReducer(resultState, { type: 'correct-document' });

    expect(corrected).toMatchObject({
      currentStep: 'document-photo',
      completedSteps: ['selfie', 'document-type'],
      selfieCaptured: true,
      documentType: DocumentType.Carne,
      documentPhotoCaptured: false,
    });
    expect(
      verificationReducer(initialVerificationState, { type: 'correct-document' }),
    ).toBe(initialVerificationState);
  });
});

function createStatuses(state: Parameters<typeof verificationReducer>[0]): string[] {
  return createVerificationSteps(state).map((step) => step.status);
}
