import {
  VerificationAction,
  VerificationState,
  VerificationStep,
  VerificationStepId,
} from './verification.models';

const orderedSteps: readonly Omit<VerificationStep, 'status'>[] = [
  { id: 'selfie', label: 'Selfie' },
  { id: 'document-type', label: 'Tipo de documento' },
  { id: 'document-photo', label: 'Foto del documento' },
  { id: 'result', label: 'Resultado' },
];

export const initialVerificationState: VerificationState = {
  currentStep: 'selfie',
  completedSteps: [],
  selfieCaptured: false,
  documentType: null,
  documentPhotoCaptured: false,
};

export function createVerificationSteps(state: VerificationState): readonly VerificationStep[] {
  return orderedSteps.map((step) => ({
    ...step,
    status: state.completedSteps.includes(step.id)
      ? 'completed'
      : step.id === state.currentStep
        ? 'active'
        : 'pending',
  }));
}

export function verificationReducer(
  state: VerificationState,
  action: VerificationAction,
): VerificationState {
  switch (action.type) {
    case 'selfie-completed':
      return state.currentStep === 'selfie'
        ? {
            ...state,
            selfieCaptured: true,
            currentStep: 'document-type',
            completedSteps: appendCompletedStep(state.completedSteps, 'selfie'),
          }
        : state;
    case 'document-type-selected':
      return state.currentStep === 'document-type'
        ? { ...state, documentType: action.documentType }
        : state;
    case 'document-photo-captured':
      return state.currentStep === 'document-photo'
        ? { ...state, documentPhotoCaptured: true }
        : state;
    case 'correct-document':
      return state.currentStep === 'result'
        ? {
            ...state,
            currentStep: 'document-photo',
            completedSteps: state.completedSteps.filter(
              (step) => step !== 'document-photo' && step !== 'result',
            ),
            documentPhotoCaptured: false,
          }
        : state;
    case 'advance':
      return advance(state);
  }
}

function advance(state: VerificationState): VerificationState {
  const nextStep = guardedNextStep(state);

  if (nextStep === null) {
    return state;
  }

  return {
    ...state,
    currentStep: nextStep,
    completedSteps: appendCompletedStep(state.completedSteps, state.currentStep),
  };
}

function guardedNextStep(state: VerificationState): VerificationStepId | null {
  switch (state.currentStep) {
    case 'selfie':
      return state.selfieCaptured ? 'document-type' : null;
    case 'document-type':
      return state.documentType !== null ? 'document-photo' : null;
    case 'document-photo':
      return state.documentPhotoCaptured ? 'result' : null;
    case 'result':
      return null;
  }
}

function appendCompletedStep(
  completedSteps: readonly VerificationStepId[],
  step: VerificationStepId,
): readonly VerificationStepId[] {
  return completedSteps.includes(step) ? completedSteps : [...completedSteps, step];
}
