import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { VerificationStep, VerificationStepStatus } from '../../flow/verification.models';

@Component({
  selector: 'app-verification-stepper',
  templateUrl: './verification-stepper.component.html',
  styleUrl: './verification-stepper.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VerificationStepperComponent {
  readonly steps = input.required<readonly VerificationStep[]>();

  statusLabel(status: VerificationStepStatus): string {
    switch (status) {
      case 'completed':
        return 'Completado';
      case 'active':
        return 'Paso actual';
      case 'pending':
        return 'Pendiente';
    }
  }
}
