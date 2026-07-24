import { CameraPermissions, CameraPermissionStatus } from './camera-permission.types';

export interface BrowserPermissionMonitorCallbacks {
  onPermissionChange(state: PermissionState): void;
  onUnavailable(error?: unknown): void;
}

export class BrowserPermissionMonitor {
  private permissionStatus: CameraPermissionStatus | null = null;
  private initializationPromise: Promise<void> | null = null;
  private cancelPendingQuery: (() => void) | null = null;
  private querySequence = 0;
  private destroyed = false;

  private readonly handlePermissionChange: EventListener = () => {
    if (this.permissionStatus !== null && !this.destroyed) {
      this.callbacks.onPermissionChange(this.permissionStatus.state);
    }
  };

  constructor(
    private readonly permissions: CameraPermissions | undefined,
    private readonly queryTimeoutMs: number,
    private readonly callbacks: BrowserPermissionMonitorCallbacks,
  ) {}

  initialize(): Promise<void> {
    this.initializationPromise ??= this.performInitialization();
    return this.initializationPromise;
  }

  destroy(): void {
    this.destroyed = true;
    this.querySequence += 1;
    this.cancelPendingQuery?.();
    this.cancelPendingQuery = null;
    this.permissionStatus?.removeEventListener('change', this.handlePermissionChange);
    this.permissionStatus = null;
  }

  private async performInitialization(): Promise<void> {
    if (this.permissions === undefined) {
      this.callbacks.onUnavailable();
      return;
    }

    const queryId = ++this.querySequence;
    try {
      const result = await this.queryPermission(this.permissions);
      if (this.destroyed || queryId !== this.querySequence) {
        return;
      }

      if (result === null) {
        this.callbacks.onUnavailable();
        return;
      }

      this.permissionStatus = result;
      result.addEventListener('change', this.handlePermissionChange);
      this.callbacks.onPermissionChange(result.state);
    } catch (error: unknown) {
      if (!this.destroyed && queryId === this.querySequence) {
        this.callbacks.onUnavailable(error);
      }
    }
  }

  private queryPermission(permissions: CameraPermissions): Promise<CameraPermissionStatus | null> {
    return new Promise<CameraPermissionStatus | null>((resolve, reject) => {
      let settled = false;
      const settle = (complete: () => void): void => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timeoutId);
        this.cancelPendingQuery = null;
        complete();
      };
      const timeoutId = setTimeout(() => settle(() => resolve(null)), this.queryTimeoutMs);
      this.cancelPendingQuery = () => settle(() => resolve(null));

      void permissions.query({ name: 'camera' as PermissionName }).then(
        (status) => settle(() => resolve(status)),
        (error: unknown) => settle(() => reject(error)),
      );
    });
  }
}
