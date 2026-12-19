/** Validation, EXIF orientation, and crop helpers for kiosk photo uploads. */

export const KIOSK_UPLOAD_JPEG_QUALITY = 0.9;
export const KIOSK_UPLOAD_MAX_BYTES = 25 * 1024 * 1024;

const IMAGE_EXTENSIONS = /\.(jpe?g|png|webp|gif|bmp|heic|heif|avif)$/i;

export type UploadFileLike = {
  type?: string;
  name?: string;
  size?: number;
};

export type UploadRejectReason = 'missing' | 'not-image' | 'empty' | 'too-large';

export type UploadValidation =
  | { ok: true }
  | { ok: false; reason: UploadRejectReason };

export function isAcceptedUploadImage(file: UploadFileLike | null | undefined): boolean {
  if (!file) return false;
  const type = (file.type || '').toLowerCase().trim();
  if (type.startsWith('image/')) return true;
  // Some OS file drops omit MIME type; fall back to the filename.
  if (!type && IMAGE_EXTENSIONS.test(file.name || '')) return true;
  return false;
}

export function validateUploadedPhotoFile(file: UploadFileLike | null | undefined): UploadValidation {
  if (!file) return { ok: false, reason: 'missing' };
  if (!isAcceptedUploadImage(file)) return { ok: false, reason: 'not-image' };
  if (typeof file.size === 'number' && file.size <= 0) return { ok: false, reason: 'empty' };
  if (typeof file.size === 'number' && file.size > KIOSK_UPLOAD_MAX_BYTES) {
    return { ok: false, reason: 'too-large' };
  }
  return { ok: true };
}

export function firstAcceptedImageFile<T extends UploadFileLike>(
  files: ArrayLike<T> | null | undefined,
): T | null {
  if (!files || files.length === 0) return null;
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    if (validateUploadedPhotoFile(file).ok) return file;
  }
  return null;
}

export function dataTransferHasFiles(types: ArrayLike<string> | readonly string[] | null | undefined): boolean {
  if (!types) return false;
  for (let i = 0; i < types.length; i++) {
    if (String(types[i]) === 'Files') return true;
  }
  return false;
}

/** JPEG EXIF orientation tag (1–8). Non-JPEG or missing EXIF returns 1 (normal). */
export function readJpegExifOrientation(buffer: ArrayBuffer): number {
  const view = new DataView(buffer);
  if (view.byteLength < 4 || view.getUint16(0, false) !== 0xffd8) return 1;

  let offset = 2;
  while (offset + 4 <= view.byteLength) {
    const marker = view.getUint16(offset, false);
    offset += 2;
    if (marker === 0xffda || marker === 0xffd9) break;
    if ((marker & 0xff00) !== 0xff00) break;
    if (offset + 2 > view.byteLength) break;
    const size = view.getUint16(offset, false);
    if (size < 2 || offset + size > view.byteLength) break;

    if (marker === 0xffe1 && size >= 8) {
      const start = offset + 2;
      if (
        view.getUint8(start) === 0x45 &&
        view.getUint8(start + 1) === 0x78 &&
        view.getUint8(start + 2) === 0x69 &&
        view.getUint8(start + 3) === 0x66 &&
        view.getUint8(start + 4) === 0x00 &&
        view.getUint8(start + 5) === 0x00
      ) {
        const orientation = readTiffOrientation(view, start + 6, offset + size);
        if (orientation) return orientation;
      }
    }
    offset += size;
  }
  return 1;
}

function readTiffOrientation(view: DataView, tiffStart: number, limit: number): number | null {
  if (tiffStart + 8 > limit) return null;
  const byteOrder = view.getUint16(tiffStart, false);
  const littleEndian = byteOrder === 0x4949;
  if (!littleEndian && byteOrder !== 0x4d4d) return null;
  if (view.getUint16(tiffStart + 2, littleEndian) !== 0x002a) return null;

  const ifdOffset = view.getUint32(tiffStart + 4, littleEndian);
  const ifdStart = tiffStart + ifdOffset;
  if (ifdStart + 2 > limit) return null;
  const entries = view.getUint16(ifdStart, littleEndian);
  for (let i = 0; i < entries; i++) {
    const entry = ifdStart + 2 + i * 12;
    if (entry + 12 > limit) break;
    const tag = view.getUint16(entry, littleEndian);
    if (tag !== 0x0112) continue;
    const type = view.getUint16(entry + 2, littleEndian);
    const count = view.getUint32(entry + 4, littleEndian);
    if (type !== 3 || count < 1) return null;
    const value = view.getUint16(entry + 8, littleEndian);
    return value >= 1 && value <= 8 ? value : 1;
  }
  return null;
}

export function orientedSize(
  width: number,
  height: number,
  orientation: number,
): { width: number; height: number } {
  if (orientation >= 5 && orientation <= 8) return { width: height, height: width };
  return { width, height };
}

/** Center-crop a source frame to a target aspect ratio, matching live camera capture. */
export function cropRectForAspect(
  sourceWidth: number,
  sourceHeight: number,
  targetWidth: number,
  targetHeight: number,
): { sourceX: number; sourceY: number; sourceWidth: number; sourceHeight: number } {
  const sourceAspect = sourceWidth / sourceHeight;
  const targetAspect = targetWidth / targetHeight;
  let sourceX = 0;
  let sourceY = 0;
  let cropWidth = sourceWidth;
  let cropHeight = sourceHeight;

  if (sourceAspect > targetAspect) {
    cropWidth = sourceHeight * targetAspect;
    sourceX = (sourceWidth - cropWidth) / 2;
  } else {
    cropHeight = sourceWidth / targetAspect;
    sourceY = (sourceHeight - cropHeight) / 2;
  }

  return { sourceX, sourceY, sourceWidth: cropWidth, sourceHeight: cropHeight };
}

export function applyExifOrientation(
  ctx: CanvasRenderingContext2D,
  orientation: number,
  width: number,
  height: number,
): void {
  switch (orientation) {
    case 2:
      ctx.translate(width, 0);
      ctx.scale(-1, 1);
      break;
    case 3:
      ctx.translate(width, height);
      ctx.rotate(Math.PI);
      break;
    case 4:
      ctx.translate(0, height);
      ctx.scale(1, -1);
      break;
    case 5:
      ctx.rotate(0.5 * Math.PI);
      ctx.scale(1, -1);
      break;
    case 6:
      ctx.rotate(0.5 * Math.PI);
      ctx.translate(0, -height);
      break;
    case 7:
      ctx.rotate(0.5 * Math.PI);
      ctx.translate(width, -height);
      ctx.scale(-1, 1);
      break;
    case 8:
      ctx.rotate(-0.5 * Math.PI);
      ctx.translate(-width, 0);
      break;
    default:
      break;
  }
}

type DecodedUpload = {
  source: CanvasImageSource;
  width: number;
  height: number;
  orientationApplied: boolean;
  close?: () => void;
};

async function decodeUploadedImage(file: Blob): Promise<DecodedUpload> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        orientationApplied: true,
        close: () => bitmap.close(),
      };
    } catch {
      // Fall through to HTMLImageElement decoding.
    }
  }

  const url = URL.createObjectURL(file);
  try {
    const image = await loadHtmlImage(url);
    return {
      source: image,
      width: image.naturalWidth || image.width,
      height: image.naturalHeight || image.height,
      orientationApplied: false,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function loadHtmlImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not read the uploaded photo'));
    image.src = url;
  });
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Could not encode the uploaded photo'));
      },
      'image/jpeg',
      quality,
    );
  });
}

/**
 * Decode an uploaded image, apply EXIF orientation when needed, center-crop to the
 * event aspect ratio, and encode a JPEG blob matching live camera capture (quality 0.9).
 */
export async function normalizeUploadedPhoto(
  file: Blob,
  targetDimensions: { width: number; height: number },
): Promise<Blob> {
  const validation = validateUploadedPhotoFile(file);
  if (validation.ok !== true) {
    const reason = 'reason' in validation ? validation.reason : 'not-image';
    throw new Error(`Invalid upload: ${reason}`);
  }

  const decoded = await decodeUploadedImage(file);
  try {
    let orientation = 1;
    if (!decoded.orientationApplied) {
      const buffer = await file.arrayBuffer();
      orientation = readJpegExifOrientation(buffer);
    }

    const oriented = orientedSize(decoded.width, decoded.height, orientation);
    const orientedCanvas = document.createElement('canvas');
    orientedCanvas.width = oriented.width;
    orientedCanvas.height = oriented.height;
    const orientedCtx = orientedCanvas.getContext('2d');
    if (!orientedCtx) throw new Error('Could not prepare the uploaded photo');

    orientedCtx.save();
    applyExifOrientation(orientedCtx, orientation, decoded.width, decoded.height);
    orientedCtx.drawImage(decoded.source, 0, 0);
    orientedCtx.restore();

    const crop = cropRectForAspect(
      oriented.width,
      oriented.height,
      targetDimensions.width,
      targetDimensions.height,
    );
    const output = document.createElement('canvas');
    output.width = targetDimensions.width;
    output.height = targetDimensions.height;
    const outputCtx = output.getContext('2d');
    if (!outputCtx) throw new Error('Could not prepare the uploaded photo');
    outputCtx.drawImage(
      orientedCanvas,
      crop.sourceX,
      crop.sourceY,
      crop.sourceWidth,
      crop.sourceHeight,
      0,
      0,
      output.width,
      output.height,
    );
    return canvasToJpegBlob(output, KIOSK_UPLOAD_JPEG_QUALITY);
  } finally {
    decoded.close?.();
  }
}
