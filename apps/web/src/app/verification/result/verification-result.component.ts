import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  input,
  output,
  viewChild,
} from '@angular/core';
import { DOCUMENT_TYPE_LABELS, DocumentType } from '../document/document.models';
import { VerificationRequestState } from '../flow/verification.models';

const percentageFormatter = new Intl.NumberFormat('es-CO', {
  maximumFractionDigits: 1,
  minimumFractionDigits: 0,
});

type VerificationResultPresentation =
  | { readonly kind: 'pending' }
  | {
      readonly kind: 'outcome';
      readonly status: 'match' | 'no-match';
      readonly title: string;
      readonly icon: string;
      readonly similarity: number;
      readonly threshold: number;
      readonly documentType: DocumentType;
    }
  | {
      readonly kind: 'error';
      readonly code: string;
      readonly message: string;
    };

@Component({
  selector: 'app-verification-result',
  templateUrl: './verification-result.component.html',
  styleUrl: './verification-result.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VerificationResultComponent {
  readonly state = input.required<VerificationRequestState>();
  readonly retry = output<void>();
  readonly restart = output<void>();
  readonly correctDocument = output<void>();
  readonly presentation = computed<VerificationResultPresentation>(() => {
    const state = this.state();
    if (state.status === 'idle' || state.status === 'pending') {
      return { kind: 'pending' };
    }
    if (state.status === 'error') {
      return {
        kind: 'error',
        code: state.code,
        message: state.message,
      };
    }
    return {
      kind: 'outcome',
      status: state.status,
      title: state.status === 'match' ? 'Coincidencia encontrada' : 'No se encontró coincidencia',
      icon: state.status === 'match' ? '✓' : '×',
      similarity: state.similarity,
      threshold: state.threshold,
      documentType: state.documentType,
    };
  });
  private readonly pendingRegion = viewChild<ElementRef<HTMLElement>>('pendingRegion');
  private previousPresentationKind: VerificationResultPresentation['kind'] | null = null;
  private readonly restorePendingFocusAfterRetry = effect(() => {
    const currentKind = this.presentation().kind;
    const shouldRestoreFocus =
      this.previousPresentationKind === 'error' && currentKind === 'pending';
    this.previousPresentationKind = currentKind;

    if (shouldRestoreFocus) {
      queueMicrotask(() => this.pendingRegion()?.nativeElement.focus());
    }
  });

  formatPercentage(value: number): string {
    return `${percentageFormatter.format(value * 100)} %`;
  }

  documentTypeLabel(documentType: DocumentType): string {
    return DOCUMENT_TYPE_LABELS[documentType];
  }
}
