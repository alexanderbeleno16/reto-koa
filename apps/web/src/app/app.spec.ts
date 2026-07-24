import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import {
  CAMERA_NAVIGATOR,
  CameraNavigator,
} from './verification/camera/permission/camera-permission.service';
import { App } from './app';

describe('App', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideHttpClient(),
        {
          provide: CAMERA_NAVIGATOR,
          useValue: {
            permissions: {
              query: vi.fn().mockResolvedValue({
                state: 'granted',
                addEventListener: vi.fn(),
                removeEventListener: vi.fn(),
              }),
            },
            mediaDevices: { getUserMedia: vi.fn() },
          } satisfies CameraNavigator,
        },
      ],
    }).compileComponents();
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it('should render the verification experience', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Toma una selfie clara');
  });
});
