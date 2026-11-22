import { ClipOp, ImageFormat, Skia } from "@shopify/react-native-skia";
import { memo, useMemo } from "react";
import { Image, PixelRatio, View } from "react-native";

import { lookLayers } from "@/components/achievements/luaArt";
import { ACH, BASELINE_ART_Y } from "@/components/achievements/theme";
import { useMyLook, type AvatarLook } from "@/lib/avatarLook";

/** Art px across the circle: Lua from hat to soles, wide brims and capes included. */
const WINDOW_ART_PX = 25;
/** Tighter than this and the feet clip on the circle's lower edge. */
const MIN_WINDOW_ART_PX = 23;
/** Circle centre in cell art px, a little below the middle where the figure stands. */
const CENTER_X = 16;
const CENTER_Y = 18.5;
/** Where the 12-wide figure's top-left sits in the 32×32 cell (as on the sprite sheets). */
const FIGURE_X = 10;
const FIGURE_Y = BASELINE_ART_Y - 16;

const MY_BACKDROP = "#d1fae5";
const MAX_CACHE_ENTRIES = 128;
const avatarCache = new Map<string, string>();

/** dp per art pixel, whole device pixels, as close to WINDOW_ART_PX across as the screen allows. */
function artUnit(diameter: number): number {
  const dpr = PixelRatio.get();
  const exact = (diameter / WINDOW_ART_PX) * dpr;
  const up = Math.ceil(exact) / dpr;
  return diameter / up >= MIN_WINDOW_ART_PX ? up : Math.max(1, Math.floor(exact)) / dpr;
}

function lookKeyOf(look: AvatarLook): string {
  const eq = Object.entries(look.equipped)
    .filter(([, v]) => v != null)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => `${k}:${v}`)
    .join(",");
  return `${look.skin}|${look.costume ?? ""}|${eq}`;
}

/**
 * Renders a crisp pixel-art avatar once offscreen into a cached PNG data URI so
 * callers render a lightweight native `<Image>` instead of mounting a live Skia
 * GPU `<Canvas>` (`TextureView`) for every avatar on screen.
 */
function renderAvatarUri(look: AvatarLook, inner: number, backdrop: string, dpr: number): string | null {
  const key = `${lookKeyOf(look)}|${inner}|${backdrop}|${dpr.toFixed(2)}`;
  const cached = avatarCache.get(key);
  if (cached) return cached;

  const pxSize = Math.max(1, Math.round(inner * dpr));
  const surface = Skia.Surface.Make(pxSize, pxSize);
  if (!surface) return null;

  const canvas = surface.getCanvas();
  canvas.clear(Skia.Color("transparent"));

  const circle = Skia.RRectXY(Skia.XYWHRect(0, 0, pxSize, pxSize), pxSize / 2, pxSize / 2);
  canvas.save();
  canvas.clipRRect(circle, ClipOp.Intersect, true);

  if (backdrop && backdrop !== "transparent") {
    canvas.drawColor(Skia.Color(backdrop));
  }

  const unit = artUnit(inner);
  const scale = Math.max(1, Math.round(unit * dpr));
  const { layers, lift } = lookLayers(look, scale);
  const cellXpx = Math.round((inner / 2 - CENTER_X * unit) * dpr);
  const cellYpx = Math.round((inner / 2 - CENTER_Y * unit) * dpr);
  const baselineYpx = cellYpx + BASELINE_ART_Y * scale;
  const figureXpx = cellXpx + FIGURE_X * scale;
  const figureYpx = cellYpx + (FIGURE_Y - lift) * scale;

  const shadowPaint = Skia.Paint();
  shadowPaint.setColor(Skia.Color("rgba(0,0,0,0.08)"));
  canvas.drawOval(
    Skia.XYWHRect(
      Math.round((inner / 2 - 5.5 * unit) * dpr),
      Math.round(baselineYpx - 0.8 * scale),
      Math.round(11 * scale),
      Math.round(1.6 * scale),
    ),
    shadowPaint,
  );

  for (const layer of layers) {
    canvas.drawImage(layer.image, figureXpx + layer.x * scale, figureYpx + layer.y * scale);
  }

  canvas.restore();

  const snapshot = surface.makeImageSnapshot();
  const base64 = snapshot.encodeToBase64(ImageFormat.PNG, 100);
  snapshot.dispose();
  surface.dispose();

  if (!base64) return null;
  const uri = `data:image/png;base64,${base64}`;
  if (avatarCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = avatarCache.keys().next().value;
    if (oldest !== undefined) avatarCache.delete(oldest);
  }
  avatarCache.set(key, uri);
  return uri;
}

type SpriteAvatarProps = {
  look: AvatarLook;
  /** Outer diameter, ring included. */
  size: number;
  backdrop?: string;
  ringWidth?: number;
  ringColor?: string;
  /** Leave unset when a parent Pressable already labels the avatar. */
  accessibilityLabel?: string;
};

/** A still of Lua in a round frame, used wherever a profile picture would go. */
export const SpriteAvatar = memo(function SpriteAvatar({
  look,
  size,
  backdrop = ACH.card,
  ringWidth = 0,
  ringColor = "transparent",
  accessibilityLabel,
}: SpriteAvatarProps) {
  const inner = Math.max(1, size - 2 * ringWidth);
  const dpr = PixelRatio.get();
  const lookKey = lookKeyOf(look);
  const uri = useMemo(
    () => renderAvatarUri(look, inner, backdrop, dpr),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lookKey, inner, backdrop, dpr],
  );

  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        borderWidth: ringWidth,
        borderColor: ringColor,
        overflow: "hidden",
      }}
      accessible={accessibilityLabel !== undefined}
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel}
    >
      {uri ? (
        <Image
          source={{ uri }}
          fadeDuration={0}
          style={{ width: inner, height: inner, borderRadius: inner / 2 }}
        />
      ) : null}
    </View>
  );
});

/** The signed-in player's own dressed Lua. */
export function MySpriteAvatar({
  backdrop = MY_BACKDROP,
  ...props
}: Omit<SpriteAvatarProps, "look">) {
  return <SpriteAvatar look={useMyLook()} backdrop={backdrop} {...props} />;
}
