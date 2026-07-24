import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { DOCUMENT_TYPE_LABELS, DocumentType } from '../../flow/verification.models';

interface DocumentTypeOption {
  readonly value: DocumentType;
  readonly label: string;
  readonly description: string;
}

@Component({
  selector: 'app-document-type-selection',
  templateUrl: './document-type-selection.component.html',
  styleUrl: './document-type-selection.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DocumentTypeSelectionComponent {
  readonly selection = input<DocumentType | null>(null);
  readonly selectionChange = output<DocumentType>();
  readonly continueSelection = output<void>();
  readonly options: readonly DocumentTypeOption[] = [
    {
      value: DocumentType.Cedula,
      label: DOCUMENT_TYPE_LABELS[DocumentType.Cedula],
      description: 'Documento nacional de ciudadanía.',
    },
    {
      value: DocumentType.Carne,
      label: DOCUMENT_TYPE_LABELS[DocumentType.Carne],
      description: 'Carné institucional o de identificación.',
    },
    {
      value: DocumentType.LicenciaConduccion,
      label: DOCUMENT_TYPE_LABELS[DocumentType.LicenciaConduccion],
      description: 'Licencia vigente para conducir.',
    },
  ];

  select(documentType: DocumentType): void {
    this.selectionChange.emit(documentType);
  }

  submit(event: Event): void {
    event.preventDefault();
    if (this.selection() !== null) {
      this.continueSelection.emit();
    }
  }
}
