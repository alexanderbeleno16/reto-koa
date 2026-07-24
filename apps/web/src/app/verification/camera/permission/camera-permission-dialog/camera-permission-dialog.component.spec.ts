import { ComponentFixture, TestBed } from '@angular/core/testing';
import { CameraPermissionDialogComponent } from './camera-permission-dialog.component';

describe('CameraPermissionDialogComponent', () => {
  it('renders the authoritative KOA Verify logo as decorative content', async () => {
    await TestBed.configureTestingModule({
      imports: [CameraPermissionDialogComponent],
    }).compileComponents();
    const fixture = TestBed.createComponent(CameraPermissionDialogComponent);
    fixture.detectChanges();

    const logo = fixture.nativeElement.querySelector('img.dialog__logo') as HTMLImageElement | null;
    expect(logo).not.toBeNull();
    expect(logo?.getAttribute('src')).toBe('/assets/branding/koa-verify-logo.png');
    expect(logo?.getAttribute('width')).toBe('412');
    expect(logo?.getAttribute('height')).toBe('122');
    expect(logo?.getAttribute('alt')).toBe('');
  });

  it.each([
    [false, 'Habilitar cámara'],
    [true, 'Intentar de nuevo'],
  ])('renders the correct Spanish action for retry=%s', async (retry, label) => {
    await TestBed.configureTestingModule({
      imports: [CameraPermissionDialogComponent],
    }).compileComponents();
    const fixture = TestBed.createComponent(CameraPermissionDialogComponent);
    fixture.componentRef.setInput('requestable', true);
    fixture.componentRef.setInput('retry', retry);
    fixture.detectChanges();

    const button = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    expect(button.textContent?.trim()).toBe(label);
    expect(fixture.nativeElement.textContent).toContain('Se requiere acceso a la cámara');
  });

  it('does not prevent Tab from a non-edge element', async () => {
    await TestBed.configureTestingModule({
      imports: [CameraPermissionDialogComponent],
    }).compileComponents();
    const fixture = TestBed.createComponent(CameraPermissionDialogComponent);
    fixture.componentRef.setInput('requestable', true);
    fixture.detectChanges();
    await fixture.whenStable();
    const summary = fixture.nativeElement.querySelector('summary') as HTMLElement;
    const button = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    summary.focus();
    const forwardEvent = new KeyboardEvent('keydown', {
      key: 'Tab',
      bubbles: true,
      cancelable: true,
    });

    summary.dispatchEvent(forwardEvent);

    expect(forwardEvent.defaultPrevented).toBe(false);
    // JSDOM dispatches the event but does not emulate the browser's native Tab movement.
    expect(document.activeElement).toBe(summary);
    expect(button).not.toBe(document.activeElement);
  });

  it.each([
    ['Tab', false, 'summary'],
    ['Shift+Tab', true, 'button'],
  ])(
    'moves %s focus from the dialog container to the correct boundary',
    async (_label, shiftKey, expectedSelector) => {
      await TestBed.configureTestingModule({
        imports: [CameraPermissionDialogComponent],
      }).compileComponents();
      const fixture = TestBed.createComponent(CameraPermissionDialogComponent);
      fixture.componentRef.setInput('requestable', true);
      fixture.detectChanges();
      await fixture.whenStable();
      const dialog = fixture.nativeElement.querySelector('[role="dialog"]') as HTMLElement;
      const button = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
      dialog.focus();
      const event = new KeyboardEvent('keydown', {
        key: 'Tab',
        shiftKey,
        bubbles: true,
        cancelable: true,
      });

      dialog.dispatchEvent(event);

      expect(event.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(fixture.nativeElement.querySelector(expectedSelector));
    },
  );

  it('wraps Tab and Shift+Tab at the dialog boundaries', async () => {
    await TestBed.configureTestingModule({
      imports: [CameraPermissionDialogComponent],
    }).compileComponents();
    const fixture = TestBed.createComponent(CameraPermissionDialogComponent);
    fixture.componentRef.setInput('requestable', true);
    fixture.detectChanges();
    await fixture.whenStable();
    const summary = fixture.nativeElement.querySelector('summary') as HTMLElement;
    const button = fixture.nativeElement.querySelector('button') as HTMLButtonElement;

    button.focus();
    expect(document.activeElement).toBe(button);
    const forwardEvent = new KeyboardEvent('keydown', {
      key: 'Tab',
      bubbles: true,
      cancelable: true,
    });
    button.dispatchEvent(forwardEvent);

    expect(forwardEvent.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(summary);

    expect(document.activeElement).toBe(summary);
    const backwardEvent = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    summary.dispatchEvent(backwardEvent);

    expect(backwardEvent.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(button);
  });

  it('focuses the dialog itself while the primary action is unavailable', async () => {
    await TestBed.configureTestingModule({
      imports: [CameraPermissionDialogComponent],
    }).compileComponents();
    const fixture = TestBed.createComponent(CameraPermissionDialogComponent);
    fixture.componentRef.setInput('busy', true);
    fixture.componentRef.setInput('requestable', false);
    fixture.detectChanges();
    await fixture.whenStable();

    expect(document.activeElement).toBe(fixture.nativeElement.querySelector('[role="dialog"]'));
  });

  it('fixes the body at the current scroll position and restores the page on destroy', async () => {
    const previousRootOverflow = document.documentElement.style.overflow;
    const previousBodyOverflow = document.body.style.overflow;
    const previousBodyPosition = document.body.style.position;
    const previousBodyTop = document.body.style.top;
    const previousBodyWidth = document.body.style.width;
    const scrollY = vi.spyOn(window, 'scrollY', 'get').mockReturnValue(470);
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    let fixture: ComponentFixture<CameraPermissionDialogComponent> | undefined;

    try {
      document.documentElement.style.overflow = 'clip';
      document.body.style.overflow = 'scroll';
      document.body.style.position = 'relative';
      document.body.style.top = '2px';
      document.body.style.width = '80%';

      await TestBed.configureTestingModule({
        imports: [CameraPermissionDialogComponent],
      }).compileComponents();
      fixture = TestBed.createComponent(CameraPermissionDialogComponent);
      fixture.detectChanges();

      expect(document.documentElement.style.overflow).toBe('hidden');
      expect(document.body.style.overflow).toBe('hidden');
      expect(document.body.style.position).toBe('fixed');
      expect(document.body.style.top).toBe('-470px');
      expect(document.body.style.width).toBe('100%');

      fixture.destroy();
      fixture = undefined;

      expect(document.documentElement.style.overflow).toBe('clip');
      expect(document.body.style.overflow).toBe('scroll');
      expect(document.body.style.position).toBe('relative');
      expect(document.body.style.top).toBe('2px');
      expect(document.body.style.width).toBe('80%');
      expect(scrollTo).toHaveBeenCalledOnce();
      expect(scrollTo).toHaveBeenCalledWith(0, 470);
    } finally {
      fixture?.destroy();
      document.documentElement.style.overflow = previousRootOverflow;
      document.body.style.overflow = previousBodyOverflow;
      document.body.style.position = previousBodyPosition;
      document.body.style.top = previousBodyTop;
      document.body.style.width = previousBodyWidth;
      scrollY.mockRestore();
      scrollTo.mockRestore();
    }
  });
});
