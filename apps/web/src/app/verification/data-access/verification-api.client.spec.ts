import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { DocumentType } from '../document/document.models';
import { VerificationApiClient, VERIFICATION_API_ENDPOINT } from './verification-api.client';
import { VerificationResult, VerificationSubmission } from './verification-api.models';

describe('VerificationApiClient', () => {
  let client: VerificationApiClient;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    client = TestBed.inject(VerificationApiClient);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    TestBed.resetTestingModule();
  });

  function submission(): VerificationSubmission {
    return {
      selfie: new Blob(['selfie'], { type: 'image/jpeg' }),
      document: new Blob(['document'], { type: 'image/jpeg' }),
      documentType: DocumentType.Carne,
    };
  }

  it('posts exactly the three multipart fields and normalizes a match response', async () => {
    const payload = submission();
    const result = firstValueFrom(client.verify(payload));

    const request = http.expectOne(VERIFICATION_API_ENDPOINT);
    const body = request.request.body as FormData;
    const entries = Array.from(body.entries());

    expect(request.request.method).toBe('POST');
    expect(request.request.headers.has('Content-Type')).toBe(false);
    expect(entries).toHaveLength(3);
    expect(entries.map(([name]) => name)).toEqual(['selfie', 'document', 'document_type']);
    expect(entries[0]?.[1]).toBeInstanceOf(Blob);
    expect(entries[0]?.[1]).toMatchObject({
      size: payload.selfie.size,
      type: payload.selfie.type,
    });
    await expect((entries[0]?.[1] as Blob).text()).resolves.toBe('selfie');
    expect(entries[1]?.[1]).toBeInstanceOf(Blob);
    expect(entries[1]?.[1]).toMatchObject({
      size: payload.document.size,
      type: payload.document.type,
    });
    await expect((entries[1]?.[1] as Blob).text()).resolves.toBe('document');
    expect(entries[2]?.[1]).toBe(DocumentType.Carne);

    request.flush({
      outcome: 'match',
      similarity: 0.912,
      threshold: 0.8,
      document_type: DocumentType.Carne,
    });

    await expect(result).resolves.toEqual({
      outcome: 'match',
      similarity: 0.912,
      threshold: 0.8,
      documentType: DocumentType.Carne,
    });
  });

  it('normalizes no_match without deciding the threshold in Angular', () => {
    let result: VerificationResult | undefined;
    client.verify(submission()).subscribe((value) => {
      result = value;
    });
    const request = http.expectOne(VERIFICATION_API_ENDPOINT);

    request.flush({
      outcome: 'no_match',
      similarity: 0.42,
      threshold: 0.75,
      document_type: DocumentType.Carne,
    });

    expect(result?.outcome).toBe('no-match');
    expect(result?.similarity).toBe(0.42);
    expect(result?.threshold).toBe(0.75);
  });

  it('treats valid backend retryability as authoritative for a client-error status', async () => {
    const result = firstValueFrom(client.verify(submission()));
    const request = http.expectOne(VERIFICATION_API_ENDPOINT);

    request.flush(
      {
        detail: {
          code: 'INVALID_IMAGE',
          message: 'La imagen no es válida.',
          retryable: true,
        },
      },
      { status: 400, statusText: 'Invalid request' },
    );

    await expect(result).rejects.toMatchObject({
      code: 'INVALID_IMAGE',
      message: 'La imagen no es válida.',
      retryable: true,
    });
  });

  it('treats valid backend retryability as authoritative for a dependency status', async () => {
    const result = firstValueFrom(client.verify(submission()));
    const request = http.expectOne(VERIFICATION_API_ENDPOINT);

    request.flush(
      {
        detail: {
          code: 'DEPENDENCY_UNAVAILABLE',
          message: 'El servicio no está disponible.',
          retryable: false,
        },
      },
      { status: 503, statusText: 'Unavailable' },
    );

    await expect(result).rejects.toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
      retryable: false,
    });
  });

  it.each([502, 503])(
    'falls back to retryable for HTTP %i when no valid backend detail exists',
    async (status) => {
      const result = firstValueFrom(client.verify(submission()));
      const request = http.expectOne(VERIFICATION_API_ENDPOINT);

      request.flush(
        { detail: { code: 'MALFORMED', message: null, retryable: 'yes' } },
        { status, statusText: 'Unavailable' },
      );

      await expect(result).rejects.toMatchObject({
        code: 'HTTP_ERROR',
        retryable: true,
      });
    },
  );

  it.each([400, 413, 415, 418, 422, 500])(
    'falls back to non-retryable for HTTP %i when no valid backend detail exists',
    async (status) => {
      const result = firstValueFrom(client.verify(submission()));
      const request = http.expectOne(VERIFICATION_API_ENDPOINT);

      request.flush(null, { status, statusText: 'Request failed' });

      await expect(result).rejects.toMatchObject({
        code: 'HTTP_ERROR',
        retryable: false,
      });
    },
  );

  it('falls back to retryable for a network failure without backend detail', async () => {
    const result = firstValueFrom(client.verify(submission()));
    const request = http.expectOne(VERIFICATION_API_ENDPOINT);

    request.error(new ProgressEvent('error'));

    await expect(result).rejects.toMatchObject({
      code: 'NETWORK_ERROR',
      retryable: true,
    });
  });

  it.each([
    ['null', null],
    ['a string', 'invalid'],
    ['an array', []],
    ['an empty object', {}],
    [
      'an unknown outcome',
      {
        outcome: 'unknown',
        similarity: 0.5,
        threshold: 0.8,
        document_type: DocumentType.Carne,
      },
    ],
    [
      'an unknown document type',
      {
        outcome: 'match',
        similarity: 0.5,
        threshold: 0.8,
        document_type: 'passport',
      },
    ],
    [
      'a non-number similarity',
      {
        outcome: 'match',
        similarity: '0.5',
        threshold: 0.8,
        document_type: DocumentType.Carne,
      },
    ],
    [
      'a negative similarity',
      {
        outcome: 'match',
        similarity: -0.01,
        threshold: 0.8,
        document_type: DocumentType.Carne,
      },
    ],
    [
      'a similarity above one',
      {
        outcome: 'match',
        similarity: 1.01,
        threshold: 0.8,
        document_type: DocumentType.Carne,
      },
    ],
    [
      'a non-finite similarity',
      {
        outcome: 'match',
        similarity: Number.NaN,
        threshold: 0.8,
        document_type: DocumentType.Carne,
      },
    ],
    [
      'a non-number threshold',
      {
        outcome: 'match',
        similarity: 0.5,
        threshold: '0.8',
        document_type: DocumentType.Carne,
      },
    ],
    [
      'a negative threshold',
      {
        outcome: 'match',
        similarity: 0.5,
        threshold: -0.01,
        document_type: DocumentType.Carne,
      },
    ],
    [
      'a threshold above one',
      {
        outcome: 'match',
        similarity: 0.5,
        threshold: 1.01,
        document_type: DocumentType.Carne,
      },
    ],
    [
      'a non-finite threshold',
      {
        outcome: 'match',
        similarity: 0.5,
        threshold: Number.POSITIVE_INFINITY,
        document_type: DocumentType.Carne,
      },
    ],
  ])('normalizes %s as a safe invalid-response error', async (_label, response) => {
    const result = firstValueFrom(client.verify(submission()));
    const request = http.expectOne(VERIFICATION_API_ENDPOINT);

    request.flush(response);

    await expect(result).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
      retryable: false,
    });
  });

  it.each([
    [0, 1],
    [1, 0],
  ])(
    'accepts inclusive similarity and threshold boundaries (%s, %s)',
    async (similarity, threshold) => {
      const result = firstValueFrom(client.verify(submission()));
      const request = http.expectOne(VERIFICATION_API_ENDPOINT);

      request.flush({
        outcome: 'match',
        similarity,
        threshold,
        document_type: DocumentType.Carne,
      });

      await expect(result).resolves.toMatchObject({ similarity, threshold });
    },
  );

  it('cancels the HTTP request when its subscriber unsubscribes', () => {
    const subscription = client.verify(submission()).subscribe();
    const request = http.expectOne(VERIFICATION_API_ENDPOINT);

    subscription.unsubscribe();

    expect(request.cancelled).toBe(true);
  });
});
