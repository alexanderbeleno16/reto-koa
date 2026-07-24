import type { WritableSignal } from '@angular/core';

interface FocusableElementRef {
  readonly nativeElement: HTMLElement;
}

export function scheduleStableAnnouncement(
  target: WritableSignal<string>,
  announcement: string,
  onCleanup: (cleanup: () => void) => void,
  delayMilliseconds = 750,
): void {
  if (announcement === target()) {
    return;
  }

  const timeoutId = setTimeout(() => target.set(announcement), delayMilliseconds);
  onCleanup(() => clearTimeout(timeoutId));
}

export function focusPendingCaptureAction<Target extends PropertyKey>(
  pendingTarget: WritableSignal<Target | null>,
  actions: Readonly<Record<Target, FocusableElementRef | undefined>>,
): void {
  const target = pendingTarget();
  if (target === null) {
    return;
  }

  queueMicrotask(() => {
    actions[target]?.nativeElement.focus();
    if (pendingTarget() === target) {
      pendingTarget.set(null);
    }
  });
}
