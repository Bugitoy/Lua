import {
  BlurStyle,
  ImageFormat,
  PaintStyle,
  Skia,
  StrokeCap,
  StrokeJoin,
  TileMode,
} from "@shopify/react-native-skia";
import { useMemo } from "react";
import { PixelRatio, Platform } from "react-native";

export type MapPinVariant = "goalPending" | "goalCompleted" | "destination" | "place";

export type RenderedMapPin = {
  /** Stable `{ uri }` object so Android `<Marker>` never re-decodes on re-render. */
  image: { uri: string };
  widthDp: number;
  heightDp: number;
  /** Vertical anchor (0..1) aligned with the pin's ground tip. */
  anchorY: number;
};

type PinPalette = {
  /** Soft pastel-to-mid gradient matching Lua's `SoftBar` & Schedule card aesthetic. */
  topColor: string;
  bottomColor: string;
  /** Matching deep muted ink for the single clean center glyph. */
  inkColor: string;
  sizeScale: number;
  glyph: "dot" | "check";
};

const PIN_PALETTES: Record<MapPinVariant, PinPalette> = {
  goalPending: {
    topColor: "#fde047",
    bottomColor: "#eab308",
    inkColor: "#a16207",
    sizeScale: 1,
    glyph: "dot",
  },
  goalCompleted: {
    topColor: "#86efac",
    bottomColor: "#22c55e",
    inkColor: "#15803d",
    sizeScale: 1,
    glyph: "check",
  },
  destination: {
    topColor: "#86efac",
    bottomColor: "#22c55e",
    inkColor: "#15803d",
    sizeScale: 1,
    glyph: "dot",
  },
  place: {
    topColor: "#fed7aa",
    bottomColor: "#fb923c",
    inkColor: "#c2410c",
    sizeScale: 0.86,
    glyph: "dot",
  },
};

const BASE_WIDTH_DP = 36;
const BASE_HEIGHT_DP = 44;

const pinCache = new Map<string, RenderedMapPin>();

/**
 * Builds a smooth modern teardrop-badge silhouette with exact C1 tangent
 * continuity where the lower taper meets the circular head.
 */
function makePinPath(cx: number, cy: number, r: number, tipY: number) {
  const angleRad = (28 * Math.PI) / 180;
  const cosA = Math.cos(angleRad);
  const sinA = Math.sin(angleRad);
  const rightX = cx + r * cosA;
  const rightY = cy + r * sinA;
  const leftX = cx - r * cosA;
  const leftY = cy + r * sinA;

  const tLen = r * 0.46;
  const tipHalf = r * 0.06;
  const tipLift = r * 0.04;

  const path = Skia.Path.Make();
  path.moveTo(rightX, rightY);
  path.cubicTo(
    rightX - sinA * tLen,
    rightY + cosA * tLen,
    cx + r * 0.18,
    tipY - r * 0.24,
    cx + tipHalf,
    tipY - tipLift,
  );
  path.quadTo(cx, tipY + tipLift, cx - tipHalf, tipY - tipLift);
  path.cubicTo(
    cx - r * 0.18,
    tipY - r * 0.24,
    leftX + sinA * tLen,
    leftY + cosA * tLen,
    leftX,
    leftY,
  );
  path.arcToOval(Skia.XYWHRect(cx - r, cy - r, r * 2, r * 2), 152, 236, false);
  path.close();
  return path;
}

/**
 * Renders a crisp, modern vector map pin offscreen into a cached PNG data URI.
 * Used with `<Marker image={pin.image} tracksViewChanges={false} />` so Android
 * and iOS draw razor-sharp pins with zero Fabric view-clipping or re-render cost.
 */
function renderMapPinBitmap(variant: MapPinVariant, scale: number): RenderedMapPin | null {
  const key = `${variant}|${scale.toFixed(2)}`;
  const cached = pinCache.get(key);
  if (cached) return cached;

  const palette = PIN_PALETTES[variant];
  const widthDp = Math.round(BASE_WIDTH_DP * palette.sizeScale);
  const heightDp = Math.round(BASE_HEIGHT_DP * palette.sizeScale);
  const s = scale * palette.sizeScale;

  const pxW = Math.max(1, Math.round(widthDp * scale));
  const pxH = Math.max(1, Math.round(heightDp * scale));
  const surface = Skia.Surface.Make(pxW, pxH);
  if (!surface) return null;

  const canvas = surface.getCanvas();
  canvas.clear(Skia.Color("transparent"));

  const cx = pxW / 2;
  const cy = 15.5 * s;
  const outerR = 11.8 * s;
  const tipY = 36.2 * s;
  const borderWidth = 2.0 * s;
  const innerR = outerR - borderWidth;
  const innerTipY = tipY - borderWidth * 1.25;

  const outerPath = makePinPath(cx, cy, outerR, tipY);
  const innerPath = makePinPath(cx, cy, innerR, innerTipY);

  // 1. Soft ground contact shadow anchored directly beneath the pin tip.
  const groundPaint = Skia.Paint();
  groundPaint.setAntiAlias(true);
  groundPaint.setColor(Skia.Color("rgba(15, 23, 42, 0.16)"));
  groundPaint.setMaskFilter(Skia.MaskFilter.MakeBlur(BlurStyle.Normal, 1.8 * s, true));
  canvas.drawOval(
    Skia.XYWHRect(cx - 5.4 * s, tipY - 1.1 * s, 10.8 * s, 3.6 * s),
    groundPaint,
  );

  // 2. Subtle airy drop shadow behind the pin body.
  const dropPaint = Skia.Paint();
  dropPaint.setAntiAlias(true);
  dropPaint.setColor(Skia.Color("rgba(15, 23, 42, 0.13)"));
  dropPaint.setMaskFilter(Skia.MaskFilter.MakeBlur(BlurStyle.Normal, 2.2 * s, true));
  canvas.save();
  canvas.translate(0, 1.3 * s);
  canvas.drawPath(outerPath, dropPaint);
  canvas.restore();

  // 3. Crisp white outer shell with a faint edge so it stays defined on light map roads.
  const shellPaint = Skia.Paint();
  shellPaint.setAntiAlias(true);
  shellPaint.setColor(Skia.Color("#ffffff"));
  canvas.drawPath(outerPath, shellPaint);

  const edgePaint = Skia.Paint();
  edgePaint.setAntiAlias(true);
  edgePaint.setStyle(PaintStyle.Stroke);
  edgePaint.setStrokeWidth(0.7 * s);
  edgePaint.setColor(Skia.Color("rgba(15, 23, 42, 0.08)"));
  canvas.drawPath(outerPath, edgePaint);

  // 4. Soft faded pastel gradient fill matching Lua's cards and SoftBar.
  const fillPaint = Skia.Paint();
  fillPaint.setAntiAlias(true);
  fillPaint.setShader(
    Skia.Shader.MakeLinearGradient(
      Skia.Point(cx, cy - innerR),
      Skia.Point(cx, innerTipY),
      [Skia.Color(palette.topColor), Skia.Color(palette.bottomColor)],
      null,
      TileMode.Clamp,
    ),
  );
  canvas.drawPath(innerPath, fillPaint);

  // 5. Single clean matte center glyph (white dot, or deep green checkmark when completed).
  const glyphPaint = Skia.Paint();
  glyphPaint.setAntiAlias(true);

  if (palette.glyph === "dot") {
    glyphPaint.setColor(Skia.Color("#ffffff"));
    canvas.drawCircle(cx, cy, 3.8 * s, glyphPaint);
  } else if (palette.glyph === "check") {
    glyphPaint.setColor(Skia.Color(palette.inkColor));
    glyphPaint.setStyle(PaintStyle.Stroke);
    glyphPaint.setStrokeWidth(2.3 * s);
    glyphPaint.setStrokeCap(StrokeCap.Round);
    glyphPaint.setStrokeJoin(StrokeJoin.Round);
    const checkPath = Skia.Path.Make();
    checkPath.moveTo(cx - 4.0 * s, cy + 0.3 * s);
    checkPath.lineTo(cx - 1.2 * s, cy + 3.1 * s);
    checkPath.lineTo(cx + 4.3 * s, cy - 2.9 * s);
    canvas.drawPath(checkPath, glyphPaint);
  }

  const snapshot = surface.makeImageSnapshot();
  const base64 = snapshot.encodeToBase64(ImageFormat.PNG, 100);
  snapshot.dispose();
  surface.dispose();

  if (!base64) return null;
  const result: RenderedMapPin = {
    image: { uri: `data:image/png;base64,${base64}` },
    widthDp,
    heightDp,
    anchorY: Math.min(0.98, Math.max(0.5, tipY / pxH)),
  };
  pinCache.set(key, result);
  return result;
}

/** Returns a cached modern map pin bitmap for `<Marker>` or React Native `<Image>`. */
export function useMapPinBitmap(
  variant: MapPinVariant,
  forNativeMarker = true,
): RenderedMapPin | null {
  const scale = forNativeMarker
    ? Platform.OS === "android"
      ? PixelRatio.get()
      : 1
    : PixelRatio.get();

  return useMemo(() => renderMapPinBitmap(variant, scale), [variant, scale]);
}

/** Pre-renders all 4 modern map pin variants once for `GeoMapView`. */
export function useMapPinBitmaps() {
  const scale = Platform.OS === "android" ? PixelRatio.get() : 1;

  return useMemo(
    () => ({
      goalPending: renderMapPinBitmap("goalPending", scale),
      goalCompleted: renderMapPinBitmap("goalCompleted", scale),
      destination: renderMapPinBitmap("destination", scale),
      place: renderMapPinBitmap("place", scale),
    }),
    [scale],
  );
}
