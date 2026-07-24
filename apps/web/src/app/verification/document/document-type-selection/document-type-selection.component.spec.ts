import { TestBed } from '@angular/core/testing';
import { DocumentType } from '../../flow/verification.models';
import { DocumentTypeSelectionComponent } from './document-type-selection.component';

describe('DocumentTypeSelectionComponent', () => {
  const documentTypeMappings = [
    {
      type: DocumentType.Cedula,
      rawValue: 'cedula',
      label: 'Cédula de ciudadanía',
    },
    {
      type: DocumentType.Carne,
      rawValue: 'carne',
      label: 'Carné de identificación',
    },
    {
      type: DocumentType.LicenciaConduccion,
      rawValue: 'licencia-conduccion',
      label: 'Licencia de conducción',
    },
  ] as const;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [DocumentTypeSelectionComponent],
    }).compileComponents();
  });

  it('renders an accessible single-choice group and keeps Continue disabled without a selection', () => {
    const fixture = TestBed.createComponent(DocumentTypeSelectionComponent);
    fixture.detectChanges();

    const radios = fixture.nativeElement.querySelectorAll(
      'fieldset input[type="radio"][name="document-type"]',
    ) as NodeListOf<HTMLInputElement>;
    const labels = Array.from(
      fixture.nativeElement.querySelectorAll('.document-option strong') as NodeListOf<HTMLElement>,
      (label) => label.textContent?.trim(),
    );
    const continueButton = fixture.nativeElement.querySelector(
      '[data-continue-document-type]',
    ) as HTMLButtonElement;

    expect(fixture.nativeElement.querySelector('fieldset legend').textContent).toContain(
      'Elige el documento',
    );
    expect(radios).toHaveLength(3);
    expect(Array.from(radios).every((radio) => radio.closest('label') !== null)).toBe(true);
    expect(labels).toEqual([
      'Cédula de ciudadanía',
      'Carné de identificación',
      'Licencia de conducción',
    ]);
    expect(fixture.nativeElement.querySelectorAll('.document-option svg')).toHaveLength(3);
    expect(continueButton.disabled).toBe(true);
  });

  it.each(documentTypeMappings)(
    'maps $rawValue to its exact label and domain value',
    ({ type, rawValue, label }) => {
      const fixture = TestBed.createComponent(DocumentTypeSelectionComponent);
      const selectionChange = vi.fn();
      fixture.componentInstance.selectionChange.subscribe(selectionChange);
      fixture.detectChanges();

      const radio = fixture.nativeElement.querySelector(
        `input[value="${rawValue}"]`,
      ) as HTMLInputElement;
      expect(radio.closest('label')?.textContent).toContain(label);

      radio.click();

      expect(selectionChange).toHaveBeenCalledOnce();
      expect(selectionChange).toHaveBeenCalledWith(type);
    },
  );

  it('reflects controlled switching and only continues with the latest selection', () => {
    const fixture = TestBed.createComponent(DocumentTypeSelectionComponent);
    const selectionChange = vi.fn();
    const continueSelection = vi.fn();
    fixture.componentInstance.selectionChange.subscribe(selectionChange);
    fixture.componentInstance.continueSelection.subscribe(continueSelection);
    fixture.detectChanges();

    for (const { type, rawValue } of documentTypeMappings) {
      (
        fixture.nativeElement.querySelector(`input[value="${rawValue}"]`) as HTMLInputElement
      ).click();
      fixture.componentRef.setInput('selection', type);
      fixture.detectChanges();

      expect(selectionChange).toHaveBeenLastCalledWith(type);
      expect(
        Array.from(
          fixture.nativeElement.querySelectorAll(
            'input[name="document-type"]:checked',
          ) as NodeListOf<HTMLInputElement>,
          (radio) => radio.value,
        ),
      ).toEqual([rawValue]);
    }

    const continueButton = fixture.nativeElement.querySelector(
      '[data-continue-document-type]',
    ) as HTMLButtonElement;
    expect(continueButton.disabled).toBe(false);

    continueButton.click();

    expect(selectionChange).toHaveBeenCalledTimes(documentTypeMappings.length);
    expect(continueSelection).toHaveBeenCalledOnce();
  });
});
