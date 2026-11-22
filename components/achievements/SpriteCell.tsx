import {
  ClipOp,
  FilterMode,
  ImageFormat,
  MipmapMode,
  Skia,
  type SkImage,
} from "@shopify/react-native-skia";
import { memo, useMemo } from "react";
import { Image, PixelRatio, View } from "react-native";

import {
  ACH,
  AVATAR_GRID,
  BASELINE_ART_Y,
  ICON_GRID,
  snapToDevicePixels,
} from "@/components/achievements/theme";
import type { ArtBounds } from "@/constants/luaSprites";

/** Window inside one sheet cell, as fractions of the cell. */
type CellCrop = { x: number; y: number; w: number; h: number };

/** Fits the clothing icons, including the taller hats and wide headphones. */
const ICON_CROP: CellCrop = { x: 0.04, y: 0.1, w: 0.92, h: 0.8 };
/** Bare Lua in a skin-icon cell (12×16 art at 24 px, centred). */
export const SKIN_ICON_CROP: CellCrop = { x: 0.18, y: 0.08, w: 0.64, h: 0.84 };
/** Avatar from wizard-hat twinkles down to sneaker soles, mid-hop included. */
const PREVIEW_CROP: CellCrop = { x: 3.5 / 32, y: 3.5 / 32, w: 25 / 32, h: 27 / 32 };

const MAX_CACHE_ENTRIES = 256;
const cellCache = new Map<string, string>();
const imageIds = new WeakMap<SkImage, number>();
let nextImageId = 1;

function imageIdOf(img: SkImage): number {
  let id = imageIds.get(img);
  if (id === undefined) {
    id = nextImageId++;
    imageIds.set(img, id);
  }
  return id;
}

function storeCached(key: string, uri: string): string {
  if (cellCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cellCache.keys().next().value;
    if (oldest !== undefined) cellCache.delete(oldest);
  }
  cellCache.set(key, uri);
  return uri;
}

type CellLayout = {
  width: number;
  height: number;
  /** dp per art pixel, whole device pixels. */
  unit: number;
  /** dp per sheet cell. */
  cell: number;
  /** Top-left of the cell in canvas coordinates. */
  x: number;
  y: number;
};

function layoutCell(width: number, crop: CellCrop, grid: number): CellLayout {
  const unit = snapToDevicePixels(width / (crop.w * grid));
  const cell = unit * grid;
  const height = Math.round((width * crop.h) / crop.w);
  return {
    width,
    height,
    unit,
    cell,
    x: PixelRatio.roundToNearestPixel(width / 2 - (crop.x + crop.w / 2) * cell),
    y: PixelRatio.roundToNearestPixel(height / 2 - (crop.y + crop.h / 2) * cell),
  };
}

export function iconHeight(width: number): number {
  return layoutCell(width, ICON_CROP, ICON_GRID).height;
}

function renderSpriteIconUri(
  image: SkImage,
  row: number,
  col: number,
  l: CellLayout,
  dpr: number,
): string | null {
  const key = `icon|${imageIdOf(image)}|${row},${col}|${l.width}x${l.height}|${l.x},${l.y},${l.cell}|${dpr.toFixed(2)}`;
  const cached = cellCache.get(key);
  if (cached) return cached;

  const pxW = Math.max(1, Math.round(l.width * dpr));
  const pxH = Math.max(1, Math.round(l.height * dpr));
  const surface = Skia.Surface.Make(pxW, pxH);
  if (!surface) return null;

  const canvas = surface.getCanvas();
  canvas.clear(Skia.Color("transparent"));

  const srcCellW = image.width() / 4;
  const srcCellH = image.height() / 4;
  const dstRect = Skia.XYWHRect(l.x * dpr, l.y * dpr, l.cell * dpr, l.cell * dpr);
  canvas.save();
  canvas.clipRect(dstRect, ClipOp.Intersect, false);
  canvas.drawImageRectOptions(
    image,
    Skia.XYWHRect(col * srcCellW, row * srcCellH, srcCellW, srcCellH),
    dstRect,
    FilterMode.Nearest,
    MipmapMode.None,
  );
  canvas.restore();

  const snapshot = surface.makeImageSnapshot();
  const base64 = snapshot.encodeToBase64(ImageFormat.PNG, 100);
  snapshot.dispose();
  surface.dispose();
  if (!base64) return null;
  return storeCached(key, `data:image/png;base64,${base64}`);
}

function renderFittedIconUri(
  image: SkImage,
  row: number,
  col: number,
  bounds: ArtBounds,
  boxWidth: number,
  boxHeight: number,
  maxUnit: number,
  dpr: number,
): string | null {
  const key = `fit|${imageIdOf(image)}|${row},${col}|${bounds.x},${bounds.y},${bounds.w},${bounds.h}|${boxWidth}x${boxHeight}|${maxUnit.toFixed(2)}|${dpr.toFixed(2)}`;
  const cached = cellCache.get(key);
  if (cached) return cached;

  const unit = snapToDevicePixels(Math.min(maxUnit, boxWidth / bounds.w, boxHeight / bounds.h));
  const cell = unit * ICON_GRID;
  const artX = PixelRatio.roundToNearestPixel((boxWidth - bounds.w * unit) / 2);
  const artY = PixelRatio.roundToNearestPixel((boxHeight - bounds.h * unit) / 2);
  const cellX = artX - bounds.x * unit;
  const cellY = artY - bounds.y * unit;

  const pxW = Math.max(1, Math.round(boxWidth * dpr));
  const pxH = Math.max(1, Math.round(boxHeight * dpr));
  const surface = Skia.Surface.Make(pxW, pxH);
  if (!surface) return null;

  const canvas = surface.getCanvas();
  canvas.clear(Skia.Color("transparent"));

  const srcCellW = image.width() / 4;
  const srcCellH = image.height() / 4;
  canvas.save();
  canvas.clipRect(
    Skia.XYWHRect(artX * dpr, artY * dpr, bounds.w * unit * dpr, bounds.h * unit * dpr),
    ClipOp.Intersect,
    false,
  );
  canvas.drawImageRectOptions(
    image,
    Skia.XYWHRect(col * srcCellW, row * srcCellH, srcCellW, srcCellH),
    Skia.XYWHRect(cellX * dpr, cellY * dpr, cell * dpr, cell * dpr),
    FilterMode.Nearest,
    MipmapMode.None,
  );
  canvas.restore();

  const snapshot = surface.makeImageSnapshot();
  const base64 = snapshot.encodeToBase64(ImageFormat.PNG, 100);
  snapshot.dispose();
  surface.dispose();
  if (!base64) return null;
  return storeCached(key, `data:image/png;base64,${base64}`);
}

function renderSpriteStillUri(
  image: SkImage,
  row: number,
  col: number,
  size: number,
  l: CellLayout,
  dpr: number,
): string | null {
  const key = `still|${imageIdOf(image)}|${row},${col}|${size}|${dpr.toFixed(2)}`;
  const cached = cellCache.get(key);
  if (cached) return cached;

  const pxW = Math.max(1, Math.round(size * dpr));
  const pxH = Math.max(1, Math.round(l.height * dpr));
  const surface = Skia.Surface.Make(pxW, pxH);
  if (!surface) return null;

  const canvas = surface.getCanvas();
  canvas.clear(Skia.Color("transparent"));

  const baselineY = l.y + BASELINE_ART_Y * l.unit;
  const shadowPaint = Skia.Paint();
  shadowPaint.setAntiAlias(true);
  shadowPaint.setColor(Skia.Color(ACH.shadow));
  canvas.drawOval(
    Skia.XYWHRect(
      (size / 2 - 5.5 * l.unit) * dpr,
      (baselineY - 0.8 * l.unit) * dpr,
      11 * l.unit * dpr,
      1.6 * l.unit * dpr,
    ),
    shadowPaint,
  );

  const srcCellW = image.width() / 4;
  const srcCellH = image.height() / 4;
  const dstRect = Skia.XYWHRect(l.x * dpr, l.y * dpr, l.cell * dpr, l.cell * dpr);
  canvas.save();
  canvas.clipRect(dstRect, ClipOp.Intersect, false);
  canvas.drawImageRectOptions(
    image,
    Skia.XYWHRect(col * srcCellW, row * srcCellH, srcCellW, srcCellH),
    dstRect,
    FilterMode.Nearest,
    MipmapMode.None,
  );
  canvas.restore();

  const snapshot = surface.makeImageSnapshot();
  const base64 = snapshot.encodeToBase64(ImageFormat.PNG, 100);
  snapshot.dispose();
  surface.dispose();
  if (!base64) return null;
  return storeCached(key, `data:image/png;base64,${base64}`);
}

type SpriteIconProps = {
  image: SkImage | null;
  cell: [row: number, col: number];
  width: number;
  opacity?: number;
  crop?: CellCrop;
};

/**
 * Pixel-crisp icon slice rendered once offscreen into a cached PNG `<Image>` so
 * grids and path badges mount zero live Skia GPU `<Canvas>` (`TextureView`) surfaces.
 */
export const SpriteIcon = memo(function SpriteIcon({
  image,
  cell: [row, col],
  width,
  opacity = 1,
  crop = ICON_CROP,
}: SpriteIconProps) {
  const dpr = PixelRatio.get();
  const l = layoutCell(width, crop, ICON_GRID);
  const uri = useMemo(
    () => (image ? renderSpriteIconUri(image, row, col, l, dpr) : null),
    // `l` is derived deterministically from `width` and `crop`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [image, row, col, width, crop.x, crop.y, crop.w, crop.h, dpr],
  );

  if (!uri) {
    return <View style={{ width: l.width, height: l.height }} pointerEvents="none" />;
  }
  return (
    <Image
      source={{ uri }}
      fadeDuration={0}
      style={{ width: l.width, height: l.height, opacity }}
    />
  );
});

type FittedIconProps = {
  image: SkImage | null;
  cell: [row: number, col: number];
  bounds: ArtBounds;
  boxWidth: number;
  boxHeight: number;
  /** Cap on dp per art pixel, so small items don't balloon past the big ones. */
  maxUnit: number;
  opacity?: number;
};

/** Scales one icon's opaque art to fit a fixed box, centred, as a cached PNG `<Image>`. */
export const FittedIcon = memo(function FittedIcon({
  image,
  cell: [row, col],
  bounds,
  boxWidth,
  boxHeight,
  maxUnit,
  opacity = 1,
}: FittedIconProps) {
  const dpr = PixelRatio.get();
  const uri = useMemo(
    () => (image ? renderFittedIconUri(image, row, col, bounds, boxWidth, boxHeight, maxUnit, dpr) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [image, row, col, bounds.x, bounds.y, bounds.w, bounds.h, boxWidth, boxHeight, maxUnit, dpr],
  );

  if (!uri) {
    return <View style={{ width: boxWidth, height: boxHeight }} pointerEvents="none" />;
  }
  return (
    <Image
      source={{ uri }}
      fadeDuration={0}
      style={{ width: boxWidth, height: boxHeight, opacity }}
    />
  );
});

type SpriteStillProps = {
  image: SkImage | null;
  cell: [row: number, col: number];
  size: number;
};

/** One still cell from an avatar-sized sheet (wardrobe skins & costume shop tiles). */
export const SpriteStill = memo(function SpriteStill({
  image,
  cell: [row, col],
  size,
}: SpriteStillProps) {
  const dpr = PixelRatio.get();
  const l = layoutCell(size, PREVIEW_CROP, AVATAR_GRID);
  const uri = useMemo(
    () => (image ? renderSpriteStillUri(image, row, col, size, l, dpr) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [image, row, col, size, dpr],
  );

  if (!uri) {
    return <View style={{ width: size, height: l.height }} pointerEvents="none" />;
  }
  return (
    <Image
      source={{ uri }}
      fadeDuration={0}
      style={{ width: size, height: l.height }}
    />
  );
});
