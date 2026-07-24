import { signal } from '@angular/core';
import { scheduleStableAnnouncement } from './capture-view-state';

describe('scheduleStableAnnouncement', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('stays silent until the full delay and then publishes once', async () => {
    vi.useFakeTimers();
    const announcement = signal('');
    let cleanup = (): void => undefined;

    scheduleStableAnnouncement(announcement, 'Ready', (nextCleanup) => {
      cleanup = nextCleanup;
    });

    await vi.advanceTimersByTimeAsync(749);
    expect(announcement()).toBe('');

    await vi.advanceTimersByTimeAsync(1);
    expect(announcement()).toBe('Ready');
    cleanup();
  });

  it('cancels a pending announcement when replacement guidance arrives', async () => {
    vi.useFakeTimers();
    const announcement = signal('');
    let cleanup = (): void => undefined;

    scheduleStableAnnouncement(announcement, 'First', (nextCleanup) => {
      cleanup = nextCleanup;
    });
    await vi.advanceTimersByTimeAsync(400);
    cleanup();
    scheduleStableAnnouncement(announcement, 'Replacement', (nextCleanup) => {
      cleanup = nextCleanup;
    });

    await vi.advanceTimersByTimeAsync(350);
    expect(announcement()).toBe('');

    await vi.advanceTimersByTimeAsync(399);
    expect(announcement()).toBe('');

    await vi.advanceTimersByTimeAsync(1);
    expect(announcement()).toBe('Replacement');
    cleanup();
  });
});
