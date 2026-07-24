import { ComponentFixture, TestBed } from '@angular/core/testing';
import { DocumentType } from '../document/document.models';
import { VerificationRequestState } from '../flow/verification.models';
import { VerificationResultComponent } from './verification-result.component';

describe('VerificationResultComponent', () => {
  let fixture: ComponentFixture<VerificationResultComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [VerificationResultComponent],
    }).compileComponents();
    fixture = TestBed.createComponent(VerificationResultComponent);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  function render(state: VerificationRequestState): HTMLElement {
    fixture.componentRef.setInput('state', state);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  function accessibleName(element: Element, root: HTMLElement): string {
    const labelledByName = (element.getAttribute('aria-labelledby') ?? '')
      .split(/\s+/)
      .filter(Boolean)
      .map((id) => root.querySelector<HTMLElement>(`#${id}`)?.textContent?.trim() ?? '')
      .join(' ')
      .trim();
    return (
      labelledByName ||
      element.getAttribute('aria-label')?.trim() ||
      element.textContent?.trim() ||
      ''
    );
  }

  it('announces the pending comparison without exposing a retry action', () => {
    const element = render({ status: 'pending' });
    const status = element.querySelector('[data-verification-state="pending"]');

    expect(status?.getAttribute('role')).toBe('status');
    expect(status?.getAttribute('aria-live')).toBe('polite');
    expect(status?.getAttribute('tabindex')).toBe('-1');
    expect(accessibleName(status as Element, element)).toBe('Comparando las imágenes');
    expect(element.textContent).toContain('Comparando las imágenes');
    expect(element.querySelector('button')).toBeNull();
  });

  it('defensively presents an idle input as the pending status instead of dead UI', () => {
    const element = render({ status: 'idle' });

    expect(element.querySelector('[data-verification-state="idle"]')).toBeNull();
    expect(element.querySelector('[data-verification-state="pending"]')).not.toBeNull();
  });

  it('renders a match with an accessible label, formatted score, threshold, and document type', () => {
    const restart = vi.fn();
    fixture.componentInstance.restart.subscribe(restart);
    const element = render({
      status: 'match',
      similarity: 0.875,
      threshold: 0.8,
      documentType: DocumentType.Cedula,
    });
    const outcome = element.querySelector('[data-verification-state="match"]');
    const icon = element.querySelector('.result-card__outcome-icon');
    const restartAction = element.querySelector(
      '[data-restart-verification]',
    ) as HTMLButtonElement;

    expect(accessibleName(outcome as Element, element)).toBe('Coincidencia encontrada');
    expect(element.textContent).toContain('Coincidencia encontrada');
    expect(element.textContent).toContain('87,5 %');
    expect(element.textContent).toContain('80 %');
    expect(element.textContent).toContain('Cédula de ciudadanía');
    expect(element.textContent).toContain('no constituye una prueba absoluta de identidad');
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
    expect(accessibleName(restartAction, element)).toBe('Reiniciar verificación');

    restartAction.click();

    expect(restart).toHaveBeenCalledOnce();
  });

  it('renders the labelled backend no-match decision with its document and a decorative X', () => {
    const restart = vi.fn();
    fixture.componentInstance.restart.subscribe(restart);
    const element = render({
      status: 'no-match',
      similarity: 0.42,
      threshold: 0.75,
      documentType: DocumentType.Carne,
    });
    const outcome = element.querySelector('[data-verification-state="no-match"]');
    const icon = element.querySelector('.result-card__outcome-icon');
    const restartAction = element.querySelector(
      '[data-restart-verification]',
    ) as HTMLButtonElement;

    expect(accessibleName(outcome as Element, element)).toBe('No se encontró coincidencia');
    expect(element.textContent).toContain('No se encontró coincidencia');
    expect(element.textContent).toContain('42 %');
    expect(element.textContent).toContain('75 %');
    expect(element.textContent).toContain('Carné de identificación');
    expect(icon?.textContent).toContain('×');
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
    expect(accessibleName(restartAction, element)).toBe('Reiniciar verificación');

    restartAction.click();

    expect(restart).toHaveBeenCalledOnce();
  });

  it('offers restart and explicit retry, then moves focus to the new pending status', async () => {
    const retry = vi.fn();
    fixture.componentInstance.retry.subscribe(() => {
      retry();
      fixture.componentRef.setInput('state', { status: 'pending' });
    });
    const element = render({
      status: 'error',
      code: 'DEPENDENCY_UNAVAILABLE',
      message: 'No pudimos completar la verificación. Intenta de nuevo.',
      retryable: true,
    });
    const alert = element.querySelector('[data-verification-state="error"]');
    const action = element.querySelector('[data-retry-verification]') as HTMLButtonElement;
    const restart = element.querySelector('[data-restart-verification]') as HTMLButtonElement;
    const actions = element.querySelector('.result-card__actions') as HTMLElement;

    expect(alert?.getAttribute('role')).toBe('alert');
    expect(actions.getAttribute('role')).toBe('group');
    expect(accessibleName(actions, element)).toBe('Acciones de recuperación');
    expect(accessibleName(restart, element)).toBe('Reiniciar verificación');
    expect(accessibleName(action, element)).toBe('Intentar nuevamente');

    action.click();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(retry).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(
      element.querySelector('[data-verification-state="pending"]'),
    );
  });

  it('emits restart and manual retry for a non-retryable error', () => {
    const restart = vi.fn();
    const retry = vi.fn();
    fixture.componentInstance.restart.subscribe(restart);
    fixture.componentInstance.retry.subscribe(retry);
    const element = render({
      status: 'error',
      code: 'INVALID_IMAGE',
      message: 'No pudimos procesar las imágenes.',
      retryable: false,
    });
    const restartAction = element.querySelector(
      '[data-restart-verification]',
    ) as HTMLButtonElement;
    const retryAction = element.querySelector(
      '[data-retry-verification]',
    ) as HTMLButtonElement;

    expect(accessibleName(restartAction, element)).toBe('Reiniciar verificación');
    expect(accessibleName(retryAction, element)).toBe('Intentar nuevamente');

    restartAction.click();
    retryAction.click();

    expect(restart).toHaveBeenCalledOnce();
    expect(retry).toHaveBeenCalledOnce();
  });

  it('offers document correction instead of retry when no document face was detected', () => {
    const correctDocument = vi.fn();
    fixture.componentInstance.correctDocument.subscribe(correctDocument);
    const element = render({
      status: 'error',
      code: 'face_not_detected',
      message: 'No se detectó un rostro.',
      retryable: false,
    });
    const action = element.querySelector('[data-correct-document]') as HTMLButtonElement;

    expect(action.textContent).toContain('Corregir documento');
    expect(element.querySelector('[data-retry-verification]')).toBeNull();
    action.click();
    expect(correctDocument).toHaveBeenCalledOnce();
  });
});
