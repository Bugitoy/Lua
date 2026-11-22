import { ImageFormat, PaintStyle, Skia } from "@shopify/react-native-skia";
import { PixelRatio } from "react-native";

export type MiniMonthCell = {
  /** Solid fill color, or null for transparent (e.g. future dashed cell). */
  fill: string | null;
  /** Optional inset border color (today / selected ring). */
  ring?: string | null;
  /** Draws a subtle dashed outline (used for future days in Stats calendar). */
  dashed?: boolean;
};

export type RenderedMiniMonth = {
  uri: string;
  widthDp: number;
  heightDp: number;
};

const MAX_CACHE_ENTRIES = 128;
const bitmapCache = new Map<string, RenderedMiniMonth>();

/**
 * Renders one mini-month calendar grid (5–6 rows × 7 columns) offscreen into a
 * cached PNG data URI so Year views mount 12 lightweight `<Image>` nodes instead
 * of 450–550 native `<View>` / `<Pressable>` nodes.
 */
export function renderMiniMonthBitmap({
  rows,
  widthDp,
  cellDp,
  gapDp,
  radiusDp,
  ringWidthDp,
}: {
  rows: (MiniMonthCell | null)[][];
  widthDp: number;
  cellDp: number;
  gapDp: number;
  radiusDp: number;
  ringWidthDp: number;
}): RenderedMiniMonth | null {
  const rowCount = rows.length;
  if (rowCount === 0 || widthDp <= 0 || cellDp <= 0) return null;

  const heightDp = rowCount * cellDp + Math.max(0, rowCount - 1) * gapDp;
  // 2x DPI is razor-sharp for small rounded squares and keeps PNG encoding sub-millisecond.
  const scale = Math.min(PixelRatio.get(), 2);

  let sig = `${Math.round(widthDp * 10)}|${Math.round(cellDp * 10)}|${gapDp}|${radiusDp}|${ringWidthDp}|${scale.toFixed(2)}|`;
  for (let r = 0; r < rowCount; r++) {
    const row = rows[r];
    for (let c = 0; c < 7; c++) {
      const cell = row[c];
      if (!cell) {
        sig += ".";
      } else {
        sig += `${cell.fill ?? ""}:${cell.ring ?? ""}:${cell.dashed ? "1" : "0"}`;
      }
      sig += ",";
    }
  }

  const cached = bitmapCache.get(sig);
  if (cached) return cached;

  const pxW = Math.max(1, Math.ceil(widthDp * scale));
  const pxH = Math.max(1, Math.ceil(heightDp * scale));
  const surface = Skia.Surface.Make(pxW, pxH);
  if (!surface) return null;

  const canvas = surface.getCanvas();
  canvas.clear(Skia.Color("transparent"));

  const fillPaint = Skia.Paint();
  fillPaint.setAntiAlias(true);

  const ringPaint = Skia.Paint();
  ringPaint.setAntiAlias(true);
  ringPaint.setStyle(PaintStyle.Stroke);
  ringPaint.setStrokeWidth(ringWidthDp * scale);

  const dashPaint = Skia.Paint();
  dashPaint.setAntiAlias(true);
  dashPaint.setStyle(PaintStyle.Stroke);
  dashPaint.setStrokeWidth(scale);
  dashPaint.setColor(Skia.Color("#d4d4d4"));
  dashPaint.setPathEffect(Skia.PathEffect.MakeDash([2 * scale, 2 * scale], 0));

  const stepPx = (cellDp + gapDp) * scale;
  const cellPx = cellDp * scale;
  const radiusPx = radiusDp * scale;
  const ringInset = (ringWidthDp * scale) / 2;
  const dashInset = scale / 2;

  for (let r = 0; r < rowCount; r++) {
    const row = rows[r];
    const y = r * stepPx;
    for (let c = 0; c < 7; c++) {
      const cell = row[c];
      if (!cell) continue;
      const x = c * stepPx;

      if (cell.fill) {
        fillPaint.setColor(Skia.Color(cell.fill));
        canvas.drawRRect(
          Skia.RRectXY(Skia.XYWHRect(x, y, cellPx, cellPx), radiusPx, radiusPx),
          fillPaint,
        );
      }

      if (cell.dashed) {
        const inner = Math.max(1, cellPx - dashInset * 2);
        const rInner = Math.max(0, radiusPx - dashInset);
        canvas.drawRRect(
          Skia.RRectXY(Skia.XYWHRect(x + dashInset, y + dashInset, inner, inner), rInner, rInner),
          dashPaint,
        );
      } else if (cell.ring) {
        ringPaint.setColor(Skia.Color(cell.ring));
        const inner = Math.max(1, cellPx - ringInset * 2);
        const rInner = Math.max(0, radiusPx - ringInset);
        canvas.drawRRect(
          Skia.RRectXY(Skia.XYWHRect(x + ringInset, y + ringInset, inner, inner), rInner, rInner),
          ringPaint,
        );
      }
    }
  }

  const snapshot = surface.makeImageSnapshot();
  const base64 = snapshot.encodeToBase64(ImageFormat.PNG, 100);
  snapshot.dispose();
  surface.dispose();

  if (!base64) return null;
  const result: RenderedMiniMonth = {
    uri: `data:image/png;base64,${base64}`,
    widthDp,
    heightDp,
  };
  if (bitmapCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = bitmapCache.keys().next().value;
    if (oldest !== undefined) bitmapCache.delete(oldest);
  }
  bitmapCache.set(sig, result);
  return result;
}
