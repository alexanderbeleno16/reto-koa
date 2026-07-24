import { DOCUMENT } from '@angular/common';
import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  inject,
  input,
  OnDestroy,
  OnInit,
  output,
  viewChild,
} from '@angular/core';
import { ModalInteractionController } from '../../capture/modal-interaction-controller';

@Component({
  selector: 'app-camera-permission-dialog',
  templateUrl: './camera-permission-dialog.component.html',
  styleUrl: './camera-permission-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CameraPermissionDialogComponent implements AfterViewInit, OnDestroy, OnInit {
  readonly busy = input(false);
  readonly checking = input(false);
  readonly requestable = input(false);
  readonly retry = input(false);
  readonly error = input<string | null>(null);
  readonly enableCamera = output<void>();
  private readonly document = inject(DOCUMENT);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly dialog = viewChild.required<ElementRef<HTMLElement>>('dialog');
  private readonly primaryAction =
    viewChild.required<ElementRef<HTMLButtonElement>>('primaryAction');
  private readonly modal = new ModalInteractionController(this.document, this.host, {
    manageExternalInert: false,
  });

  ngOnInit(): void {
    this.modal.activate();
  }

  ngAfterViewInit(): void {
    queueMicrotask(() => this.focusInitialElement());
  }

  ngOnDestroy(): void {
    this.modal.restore();
  }

  containFocus(event: KeyboardEvent): void {
    if (event.key !== 'Tab') {
      return;
    }

    const focusableElements = Array.from(
      this.dialog().nativeElement.querySelectorAll<HTMLElement>(
        'summary, button:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])',
      ),
    );

    if (focusableElements.length === 0) {
      event.preventDefault();
      this.dialog().nativeElement.focus();
      return;
    }

    const first = focusableElements[0];
    const last = focusableElements.at(-1);
    const activeElement = this.document.activeElement;
    const movingBeforeFirst = event.shiftKey && activeElement === first;
    const movingAfterLast = !event.shiftKey && activeElement === last;
    const movingFromOutsideFocusableElements = !focusableElements.includes(
      activeElement as HTMLElement,
    );

    if (movingBeforeFirst || movingAfterLast || movingFromOutsideFocusableElements) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    }
  }

  private focusInitialElement(): void {
    const primaryAction = this.primaryAction().nativeElement;
    (primaryAction.disabled ? this.dialog().nativeElement : primaryAction).focus();
  }
}
