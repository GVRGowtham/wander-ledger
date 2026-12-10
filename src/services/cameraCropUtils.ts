import type * as ImageManipulatorModule from 'expo-image-manipulator';

export interface ViewfinderCropInput {
  imageWidth: number;
  imageHeight: number;
  viewWidth: number;
  viewHeight: number;
  frameX: number;
  frameY: number;
  frameWidth: number;
  frameHeight: number;
  /** Breathing margin around the bright window as a fraction of frame size (default 4%). */
  paddingRatio?: number;
}

export interface PixelCropRect {
  originX: number;
  originY: number;
  width: number;
  height: number;
}

/**
 * Pure, deterministic mapper from a visible viewfinder cutout rectangle (in UI points)
 * onto the captured camera photo's pixel coordinates, accounting for `CameraView`'s
 * aspect-fill ("cover") scaling and a small breathing pad to prevent clipped edge digits.
 */
export function computeViewfinderCropRect(
  input: ViewfinderCropInput
): PixelCropRect | null {
  const {
    imageWidth,
    imageHeight,
    viewWidth,
    viewHeight,
    frameX,
    frameY,
    frameWidth,
    frameHeight,
    paddingRatio = 0.04,
  } = input;

  if (
    !Number.isFinite(imageWidth) ||
    !Number.isFinite(imageHeight) ||
    !Number.isFinite(viewWidth) ||
    !Number.isFinite(viewHeight) ||
    imageWidth < 20 ||
    imageHeight < 20 ||
    viewWidth < 20 ||
    viewHeight < 20 ||
    frameWidth < 20 ||
    frameHeight < 20
  ) {
    return null;
  }

  // CameraView uses aspect-fill ("cover") scaling so the larger scale ratio fills the box
  const scale = Math.max(viewWidth / imageWidth, viewHeight / imageHeight);
  const visibleImgW = viewWidth / scale;
  const visibleImgH = viewHeight / scale;
  const visibleOffsetX = (imageWidth - visibleImgW) / 2;
  const visibleOffsetY = (imageHeight - visibleImgH) / 2;

  const rawX = visibleOffsetX + frameX / scale;
  const rawY = visibleOffsetY + frameY / scale;
  const rawW = frameWidth / scale;
  const rawH = frameHeight / scale;

  const padX = rawW * Math.max(0, paddingRatio);
  const padY = rawH * Math.max(0, paddingRatio);

  const left = Math.max(0, Math.floor(rawX - padX));
  const top = Math.max(0, Math.floor(rawY - padY));
  const right = Math.min(imageWidth, Math.ceil(rawX + rawW + padX));
  const bottom = Math.min(imageHeight, Math.ceil(rawY + rawH + padY));

  const width = Math.max(1, right - left);
  const height = Math.max(1, bottom - top);

  if (width < 20 || height < 20) return null;
  return { originX: left, originY: top, width, height };
}

/**
 * Computes the bright document-scanner window rectangle inside the camera preview box.
 * Shared by BOTH the semi-opaque mask overlay and the post-capture pixel cropper so
 * what the user sees inside the bright frame is pixel-aligned with what gets OCR'd.
 */
export function getDocumentMaskFrame(viewWidth: number, viewHeight: number): {
  x: number;
  y: number;
  width: number;
  height: number;
  topInset: number;
  bottomInset: number;
  sideInset: number;
} {
  const sideInset = Math.max(16, Math.round(viewWidth * 0.06));
  const topInset = 44; // Room for the top Flash pill
  const bottomInset = 44; // Room for the bottom framing hint pill
  const width = Math.max(60, viewWidth - sideInset * 2);
  const height = Math.max(100, viewHeight - topInset - bottomInset);
  return {
    x: sideInset,
    y: topInset,
    width,
    height,
    topInset,
    bottomInset,
    sideInset,
  };
}

/**
 * Crops a newly captured camera photo strictly to the bright viewfinder frame
 * (with EXIF orientation already resolved by ImageManipulator) so stapled neighbors,
 * flipped-back ads, and countertop text outside the dotted box are excluded from OCR.
 * Falls back gracefully to `sourceUri` if anything fails.
 */
export async function cropPhotoToViewfinderFrame(
  sourceUri: string,
  viewWidth: number,
  viewHeight: number
): Promise<string> {
  if (!sourceUri || viewWidth < 40 || viewHeight < 40) {
    return sourceUri;
  }

  try {
    const { ImageManipulator, SaveFormat } =
      require('expo-image-manipulator') as typeof ImageManipulatorModule;

    // Probe exact post-EXIF decoded dimensions in memory without writing a temp file
    const probed = await ImageManipulator.manipulate(sourceUri).renderAsync();
    const imgW = probed.width;
    const imgH = probed.height;
    try {
      probed.release?.();
    } catch {
      // Ignore release errors on older runtimes
    }

    const frame = getDocumentMaskFrame(viewWidth, viewHeight);
    const cropRect = computeViewfinderCropRect({
      imageWidth: imgW,
      imageHeight: imgH,
      viewWidth,
      viewHeight,
      frameX: frame.x,
      frameY: frame.y,
      frameWidth: frame.width,
      frameHeight: frame.height,
      paddingRatio: 0.04,
    });

    if (!cropRect) return sourceUri;

    const rendered = await ImageManipulator.manipulate(sourceUri)
      .crop(cropRect)
      .renderAsync();
    const saved = await rendered.saveAsync({
      compress: 0.9,
      format: SaveFormat.JPEG,
    });
    try {
      rendered.release?.();
    } catch {
      // Ignore release errors
    }

    return saved.uri || sourceUri;
  } catch {
    return sourceUri;
  }
}

/**
 * Physically rotates a receipt/document image clockwise (default 90°) and writes a fresh
 * JPEG file so both the lightbox preview and on-device ML Kit OCR immediately read the
 * corrected upright orientation. Falls back gracefully to `sourceUri` on error.
 */
export async function rotateImage90Clockwise(
  sourceUri: string,
  degrees = 90
): Promise<string> {
  if (!sourceUri) return sourceUri;

  try {
    const { ImageManipulator, SaveFormat } =
      require('expo-image-manipulator') as typeof ImageManipulatorModule;

    const rendered = await ImageManipulator.manipulate(sourceUri)
      .rotate(degrees)
      .renderAsync();
    const saved = await rendered.saveAsync({
      compress: 0.9,
      format: SaveFormat.JPEG,
    });
    try {
      rendered.release?.();
    } catch {
      // Ignore release errors on older runtimes
    }

    return saved.uri || sourceUri;
  } catch {
    return sourceUri;
  }
}

