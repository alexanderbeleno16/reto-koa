import { FaceBox, IMAGE_GUIDANCE_THRESHOLDS } from '../camera/capture/capture-guidance';
import { JPEG_CAPTURE_QUALITY } from '../camera/capture/captured-image-controller';
import { resolveCaptureDimensions } from '../camera/capture/capture-lifecycle';
import {
  allDocumentGuidancePassed,
  DocumentGuidance,
  evaluateDocumentGuidance,
} from './document-guidance';
import { documentRejectionReasons } from './document-feedback-policy';

export const DOCUMENT_UPLOAD_ACCEPT = 'image/jpeg,image/png';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

interface DocumentUploadSession {
  beginWork(): number;
  isActive(generation: number): boolean;
  resume(): Promise<void>;
  encodeCanvas(
    canvas: HTMLCanvasElement,
    generation: number,
    timeoutMilliseconds: number,
    type?: string,
    quality?: number,
  ): Promise<Blob | null>;
}

interface DocumentUploadDetector {
  detect(source: ImageBitmap, timestamp: number): readonly FaceBox[];
}

interface DocumentUploadHooks {
  readonly document: Document;
  readonly session: DocumentUploadSession;
  readonly detector: DocumentUploadDetector;
  readonly encodingTimeoutMs: number;
  readonly decode?: (file: Blob) => Promise<ImageBitmap>;
  readonly objectUrls?: Pick<typeof URL, 'createObjectURL'>;
  readonly now?: () => number;
  setProcessing(processing: boolean): void;
  setError(message: string | null): void;
  setGuidance(guidance: DocumentGuidance): void;
  clearPreview(): void;
  acceptPreview(blob: Blob, url: string): void;
}

export class DocumentUploadController {
  private readonly decode: (file: Blob) => Promise<ImageBitmap>;
  private readonly objectUrls: Pick<typeof URL, 'createObjectURL'>;
  private readonly now: () => number;
  private destroyed = false;

  constructor(private readonly hooks: DocumentUploadHooks) {
    this.decode = hooks.decode ?? ((file) => createImageBitmap(file));
    this.objectUrls = hooks.objectUrls ?? URL;
    this.now = hooks.now ?? (() => performance.now());
  }

  select(file: File): void {
    const generation = this.hooks.session.beginWork();
    this.hooks.setProcessing(true);
    this.hooks.setError(null);

    void this.process(file, generation);
  }

  cancel(): void {
    this.hooks.session.beginWork();
    this.hooks.setProcessing(false);
    this.hooks.setError(null);
  }

  destroy(): void {
    this.destroyed = true;
    this.hooks.session.beginWork();
    this.hooks.setProcessing(false);
  }

  private async process(file: File, generation: number): Promise<void> {
    try {
      const bytes = new Uint8Array(
        await file.slice(0, PNG_SIGNATURE.length).arrayBuffer(),
      );
      if (!this.isCurrent(generation)) {
        return;
      }
      if (!hasSupportedImageSignature(bytes)) {
        this.fail(generation, 'Selecciona una imagen JPG o PNG.');
        return;
      }
    } catch {
      this.fail(generation, 'No pudimos leer la imagen. Selecciona un archivo JPG o PNG válido.');
      return;
    }

    let image: ImageBitmap;
    try {
      image = await this.decode(file);
    } catch {
      this.fail(generation, 'No pudimos leer la imagen. Selecciona un archivo JPG o PNG válido.');
      return;
    }

    try {
      if (!this.isCurrent(generation)) {
        return;
      }
      if (image.width <= 0 || image.height <= 0) {
        this.fail(generation, 'No pudimos leer la imagen. Selecciona un archivo JPG o PNG válido.');
        return;
      }

      const guidance = this.analyze(image);
      this.hooks.setGuidance(guidance);
      if (!allDocumentGuidancePassed(guidance)) {
        this.fail(
          generation,
          `La imagen no cumple las comprobaciones: ${documentRejectionReasons(guidance).join(' ')}`,
        );
        return;
      }

      const canvas = this.hooks.document.createElement('canvas');
      const dimensions = resolveCaptureDimensions(image);
      canvas.width = dimensions.width;
      canvas.height = dimensions.height;
      const context = canvas.getContext('2d');
      if (context === null) {
        throw new Error('Canvas encoding is unavailable.');
      }
      context.drawImage(image, 0, 0, canvas.width, canvas.height);

      const blob = await this.hooks.session.encodeCanvas(
        canvas,
        generation,
        this.hooks.encodingTimeoutMs,
        'image/jpeg',
        JPEG_CAPTURE_QUALITY,
      );
      if (!this.isCurrent(generation)) {
        return;
      }
      if (blob === null) {
        throw new Error('Canvas encoding returned no image.');
      }

      const previewUrl = this.objectUrls.createObjectURL(blob);
      this.hooks.clearPreview();
      this.hooks.acceptPreview(blob, previewUrl);
      this.hooks.setProcessing(false);
    } catch {
      this.fail(generation, 'No pudimos analizar o preparar la imagen. Intenta con otra foto.');
    } finally {
      image.close();
    }
  }

  private analyze(image: ImageBitmap): DocumentGuidance {
    const canvas = this.hooks.document.createElement('canvas');
    canvas.width = IMAGE_GUIDANCE_THRESHOLDS.analysisWidth;
    canvas.height = Math.max(
      1,
      Math.round((IMAGE_GUIDANCE_THRESHOLDS.analysisWidth * image.height) / image.width),
    );
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (context === null) {
      throw new Error('Canvas analysis is unavailable.');
    }

    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const frame = context.getImageData(0, 0, canvas.width, canvas.height);
    return evaluateDocumentGuidance(this.hooks.detector.detect(image, this.now()), frame);
  }

  private fail(generation: number, message: string): void {
    if (!this.isCurrent(generation)) {
      return;
    }
    this.hooks.setProcessing(false);
    this.hooks.setError(message);
    void this.hooks.session.resume();
  }

  private isCurrent(generation: number): boolean {
    return !this.destroyed && this.hooks.session.isActive(generation);
  }
}

function hasSupportedImageSignature(bytes: Uint8Array): boolean {
  const isPng =
    bytes.length >= PNG_SIGNATURE.length &&
    PNG_SIGNATURE.every((byte, index) => bytes[index] === byte);
  const isJpeg =
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff;

  return isPng || isJpeg;
}
