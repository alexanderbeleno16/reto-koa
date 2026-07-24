import { Component } from '@angular/core';
import { VerificationPageComponent } from './verification/shell/verification-page.component';

@Component({
  selector: 'app-root',
  imports: [VerificationPageComponent],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {}
