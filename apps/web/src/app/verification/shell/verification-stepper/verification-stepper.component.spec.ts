import { TestBed } from '@angular/core/testing';
import { VerificationStepperComponent } from './verification-stepper.component';

describe('VerificationStepperComponent', () => {
  it('announces the progress and step states in Spanish', async () => {
    await TestBed.configureTestingModule({
      imports: [VerificationStepperComponent],
    }).compileComponents();
    const fixture = TestBed.createComponent(VerificationStepperComponent);
    fixture.componentRef.setInput('steps', [
      { id: 'selfie', label: 'Selfie', status: 'active' },
      { id: 'document-type', label: 'Tipo de documento', status: 'pending' },
      { id: 'document-photo', label: 'Foto del documento', status: 'completed' },
    ]);
    fixture.detectChanges();

    const navigation = fixture.nativeElement.querySelector('nav') as HTMLElement;
    const statuses = Array.from(
      fixture.nativeElement.querySelectorAll('.visually-hidden') as NodeListOf<HTMLElement>,
      (element) => element.textContent?.trim(),
    );

    expect(navigation.getAttribute('aria-label')).toBe('Progreso de la verificación');
    expect(statuses).toEqual(['Paso actual', 'Pendiente', 'Completado']);
  });

  it('contains marker z-index inside the step list stacking context', async () => {
    await TestBed.configureTestingModule({
      imports: [VerificationStepperComponent],
    }).compileComponents();
    const fixture = TestBed.createComponent(VerificationStepperComponent);
    fixture.componentRef.setInput('steps', [
      { id: 'selfie', label: 'Selfie', status: 'active' },
      { id: 'document-type', label: 'Tipo de documento', status: 'pending' },
    ]);
    fixture.detectChanges();

    const stepList = fixture.nativeElement.querySelector('.step-list') as HTMLElement;
    const marker = fixture.nativeElement.querySelector('.step__marker') as HTMLElement;

    expect(getComputedStyle(stepList).isolation).toBe('isolate');
    expect(getComputedStyle(marker).zIndex).toBe('1');
  });
});
