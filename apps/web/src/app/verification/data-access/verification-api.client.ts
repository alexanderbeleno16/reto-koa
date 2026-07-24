import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { catchError, map, Observable, throwError } from 'rxjs';
import { DocumentType } from '../document/document.models';
import {
  VerificationApiError,
  VerificationResult,
  VerificationSubmission,
} from './verification-api.models';

export const VERIFICATION_API_ENDPOINT = '/api/v1/verifications';

interface VerificationErrorDetailDto {
  readonly code: string;
  readonly message: string;
  readonly retryable: boolean;
}

const RETRYABLE_STATUSES = new Set([0, 502, 503]);
const DOCUMENT_TYPES = new Set<string>(Object.values(DocumentType));

@Injectable({ providedIn: 'root' })
export class VerificationApiClient {
  private readonly http = inject(HttpClient);

  verify(submission: VerificationSubmission): Observable<VerificationResult> {
    const body = new FormData();
    body.set('selfie', submission.selfie);
    body.set('document', submission.document);
    body.set('document_type', submission.documentType);

    return this.http.post<unknown>(VERIFICATION_API_ENDPOINT, body).pipe(
      map((response) => normalizeResponse(response)),
      catchError((error: unknown) => throwError(() => normalizeError(error))),
    );
  }
}

function normalizeResponse(response: unknown): VerificationResult {
  if (!isRecord(response)) {
    throw new VerificationApiError(
      'INVALID_RESPONSE',
      'La respuesta de verificación no tiene el formato esperado.',
      false,
    );
  }

  const outcome = response['outcome'];
  const similarity = response['similarity'];
  const threshold = response['threshold'];
  const documentType = response['document_type'];
  if (
    (outcome !== 'match' && outcome !== 'no_match') ||
    !isUnitIntervalNumber(similarity) ||
    !isUnitIntervalNumber(threshold) ||
    !isDocumentType(documentType)
  ) {
    throw new VerificationApiError(
      'INVALID_RESPONSE',
      'La respuesta de verificación no tiene el formato esperado.',
      false,
    );
  }

  return {
    outcome: outcome === 'match' ? 'match' : 'no-match',
    similarity,
    threshold,
    documentType,
  };
}

function normalizeError(error: unknown): VerificationApiError {
  if (error instanceof VerificationApiError) {
    return error;
  }

  if (!(error instanceof HttpErrorResponse)) {
    return new VerificationApiError(
      'UNEXPECTED_ERROR',
      'No se pudo completar la verificación.',
      false,
    );
  }

  const detail = readErrorDetail(error.error);
  const retryable = detail?.retryable ?? RETRYABLE_STATUSES.has(error.status);

  return new VerificationApiError(
    detail?.code ?? (error.status === 0 ? 'NETWORK_ERROR' : 'HTTP_ERROR'),
    detail?.message?.trim() || 'No se pudo completar la verificación.',
    retryable,
  );
}

function readErrorDetail(value: unknown): VerificationErrorDetailDto | null {
  if (!isRecord(value) || !isRecord(value['detail'])) {
    return null;
  }

  const detail = value['detail'];
  return typeof detail['code'] === 'string' &&
    typeof detail['message'] === 'string' &&
    typeof detail['retryable'] === 'boolean'
    ? {
        code: detail['code'],
        message: detail['message'],
        retryable: detail['retryable'],
      }
    : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isUnitIntervalNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}

function isDocumentType(value: unknown): value is DocumentType {
  return typeof value === 'string' && DOCUMENT_TYPES.has(value);
}
