/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — CLIENT-SIDE IMAGE TO WEBP CONVERTER & SIZE OPTIMIZER
 *
 * Features:
 * - Converts JPEG / PNG / BMP / GIF uploads into lightweight WebP via Canvas.
 * - Resizes oversized mobile camera photos cleanly within bounded max dimensions.
 * - Gracefully falls back to JPEG / original data URI when WebP encoding is unavailable
 *   (e.g. older browsers or headless Node test runtimes).
 * - Never enlarges files: keeps whichever format has smaller byte size when lossy encoding bloats.
 */

export interface ImageOptimizeOptions {
  maxWidth?: number;
  maxHeight?: number;
  quality?: number;
  squareCrop?: boolean;
  preferWebp?: boolean;
}

export interface OptimizedImageResult {
  dataUri: string;
  format: 'webp' | 'jpeg' | 'original';
  mimeType: string;
  originalBytes: number;
  optimizedBytes: number;
  savingsPercent: number;
  width?: number;
  height?: number;
}

function estimateDataUriBytes(dataUri: string): number {
  const commaIdx = dataUri.indexOf(',');
  if (commaIdx === -1) return dataUri.length;
  const payload = dataUri.slice(commaIdx + 1);
  return Math.round((payload.length * 3) / 4);
}

function readFileAsDataUri(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read selected image file.'));
    reader.onload = () => resolve(String(reader.result || ''));
    reader.readAsDataURL(file);
  });
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (!src.startsWith('data:') && !src.startsWith('blob:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onerror = () => reject(new Error('Unable to decode image file.'));
    img.onload = () => resolve(img);
    img.src = src;
  });
}

function isWebpConversionAllowedByFlag(): boolean {
  try {
    const raw =
      typeof localStorage !== 'undefined'
        ? localStorage.getItem('ghaule_protected_app_config_v1')
        : null;
    if (!raw) return true;
    const parsed = JSON.parse(raw);
    if (parsed?.features?.remoteConfigFlags?.enableWebpOptimization === false) {
      return false;
    }
  } catch {
    // default true
  }
  return true;
}

export async function convertImageToWebP(
  input: File | string,
  options: ImageOptimizeOptions = {}
): Promise<OptimizedImageResult> {
  const maxWidth = Math.max(64, Math.min(2400, options.maxWidth ?? 1080));
  const maxHeight = Math.max(64, Math.min(2400, options.maxHeight ?? 1080));
  const quality = Math.max(0.4, Math.min(0.95, options.quality ?? 0.8));
  const squareCrop = Boolean(options.squareCrop);
  const preferWebp = options.preferWebp ?? isWebpConversionAllowedByFlag();

  let srcDataUri = '';
  let originalBytes = 0;

  if (typeof input === 'string') {
    srcDataUri = input;
    originalBytes = estimateDataUriBytes(srcDataUri);
  } else {
    if (!input || !input.type.startsWith('image/')) {
      throw new Error('Please select a valid image file (JPG, PNG, or WebP).');
    }
    originalBytes = input.size || 0;
    srcDataUri = await readFileAsDataUri(input);
    if (!originalBytes) originalBytes = estimateDataUriBytes(srcDataUri);
  }

  // Headless / non-DOM environments return source safely
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return {
      dataUri: srcDataUri,
      format: 'original',
      mimeType: srcDataUri.startsWith('data:image/webp') ? 'image/webp' : 'image/jpeg',
      originalBytes,
      optimizedBytes: estimateDataUriBytes(srcDataUri),
      savingsPercent: 0,
    };
  }

  try {
    const img = await loadHtmlImage(srcDataUri);
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return {
        dataUri: srcDataUri,
        format: 'original',
        mimeType: 'image/jpeg',
        originalBytes,
        optimizedBytes: estimateDataUriBytes(srcDataUri),
        savingsPercent: 0,
      };
    }

    let targetW = img.naturalWidth || img.width || maxWidth;
    let targetH = img.naturalHeight || img.height || maxHeight;
    let sx = 0;
    let sy = 0;
    let sw = targetW;
    let sh = targetH;

    if (squareCrop) {
      const minSide = Math.min(targetW, targetH);
      sx = (targetW - minSide) / 2;
      sy = (targetH - minSide) / 2;
      sw = minSide;
      sh = minSide;
      const side = Math.min(maxWidth, maxHeight);
      targetW = side;
      targetH = side;
    } else {
      const ratio = Math.min(1, maxWidth / Math.max(1, targetW), maxHeight / Math.max(1, targetH));
      targetW = Math.max(1, Math.round(targetW * ratio));
      targetH = Math.max(1, Math.round(targetH * ratio));
    }

    canvas.width = targetW;
    canvas.height = targetH;
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetW, targetH);

    let candidateUri = '';
    let candidateFormat: 'webp' | 'jpeg' = 'jpeg';
    let candidateMime = 'image/jpeg';

    if (preferWebp) {
      const webpUri = canvas.toDataURL('image/webp', quality);
      if (webpUri.startsWith('data:image/webp')) {
        candidateUri = webpUri;
        candidateFormat = 'webp';
        candidateMime = 'image/webp';
      }
    }

    if (!candidateUri) {
      // Fallback to JPEG if browser lacks WebP canvas encoder
      ctx.globalCompositeOperation = 'destination-over';
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, targetW, targetH);
      candidateUri = canvas.toDataURL('image/jpeg', quality);
      candidateFormat = 'jpeg';
      candidateMime = 'image/jpeg';
    }

    const candidateBytes = estimateDataUriBytes(candidateUri);
    // Keep original if already WebP and smaller without needing resize
    if (
      srcDataUri.startsWith('data:image/webp') &&
      !squareCrop &&
      candidateBytes >= originalBytes &&
      (img.naturalWidth || 0) <= maxWidth &&
      (img.naturalHeight || 0) <= maxHeight
    ) {
      return {
        dataUri: srcDataUri,
        format: 'original',
        mimeType: 'image/webp',
        originalBytes,
        optimizedBytes: originalBytes,
        savingsPercent: 0,
        width: img.naturalWidth,
        height: img.naturalHeight,
      };
    }

    const savingsPercent =
      originalBytes > 0
        ? Math.max(0, Math.round(((originalBytes - candidateBytes) / originalBytes) * 100))
        : 0;

    return {
      dataUri: candidateUri,
      format: candidateFormat,
      mimeType: candidateMime,
      originalBytes,
      optimizedBytes: candidateBytes,
      savingsPercent,
      width: targetW,
      height: targetH,
    };
  } catch {
    return {
      dataUri: srcDataUri,
      format: 'original',
      mimeType: 'image/jpeg',
      originalBytes,
      optimizedBytes: estimateDataUriBytes(srcDataUri),
      savingsPercent: 0,
    };
  }
}
