import { ImageFormat, Skia } from "@shopify/react-native-skia";
import { memo, useEffect, useMemo, useState } from "react";
import { Image, PixelRatio } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import {
  lookLayers4Dir,
  type SpriteDirection,
  type WalkFrame,
} from "@/components/achievements/luaArt4Dir";
import { useMyLook, type AvatarLook } from "@/lib/avatarLook";

/** Only 3 unique poses per direction; the 4-step cycle reuses the stand pose. */
const DISTINCT_FRAMES: readonly WalkFrame[] = [0, 1, 3];
const CYCLE = [0, 1, 0, 2] as const;
const MAX_CACHE_ENTRIES = 24;

type RenderedWalk = {
  frames: string[];
  widthDp: number;
  heightDp: number;
};

const cache = new Map<string, RenderedWalk>();

function lookKeyOf(look: AvatarLook): string {
  const eq = Object.entries(look.equipped)
    .filter(([, v]) => v != null)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => `${k}:${v}`)
    .join(",");
  return `${look.skin}|${look.costume ?? ""}|${eq}`;
}

/**
 * Renders the 3 distinct walk poses of `look` facing `direction` into crisp PNG
 * data URIs at a whole-device-pixel art scale closest to `targetHeight` dp, sharing
 * one bounding box so the figure never jumps between frames.
 */
function renderWalk(
  look: AvatarLook,
  direction: SpriteDirection,
  targetHeight: number,
  dpr: number,
): RenderedWalk | null {
  const key = `${lookKeyOf(look)}|${direction}|${targetHeight}|${dpr.toFixed(2)}`;
  const hit = cache.get(key);
  if (hit) return hit;

  // Pass 1: art-unit bounds (independent of scale).
  let minX = 0;
  let maxX = 12;
  let minY = 0;
  let maxY = 16;
  for (const frame of DISTINCT_FRAMES) {
    const { layers, lift } = lookLayers4Dir(look, direction, frame, 1);
    for (const l of layers) {
      minX = Math.min(minX, l.x);
      maxX = Math.max(maxX, l.x + l.w);
      minY = Math.min(minY, l.y - lift);
      maxY = Math.max(maxY, l.y - lift + l.h);
    }
  }

  const halfArtW = Math.max(6 - minX, maxX - 6);
  const artH = maxY - minY;
  const artPx = Math.max(1, Math.round((targetHeight * dpr) / artH));

  const totalW = Math.ceil(halfArtW * 2 * artPx);
  const totalH = Math.ceil(artH * artPx);
  const feetY = (16 - minY) * artPx;
  const cx = totalW / 2;

  const surface = Skia.Surface.Make(totalW, totalH);
  if (!surface) return null;
  const canvas = surface.getCanvas();
  const frames: string[] = [];

  for (const frame of DISTINCT_FRAMES) {
    const { layers, lift } = lookLayers4Dir(look, direction, frame, artPx);
    canvas.clear(Skia.Color("transparent"));
    const figureX = Math.round(cx - 6 * artPx);
    const figureY = Math.round(feetY - (16 + lift) * artPx);
    for (const l of layers) {
      canvas.drawImage(l.image, figureX + l.x * artPx, figureY + l.y * artPx);
    }
    const snap = surface.makeImageSnapshot();
    const base64 = snap.encodeToBase64(ImageFormat.PNG, 100);
    snap.dispose();
    if (!base64) {
      surface.dispose();
      return null;
    }
    frames.push(`data:image/png;base64,${base64}`);
  }
  surface.dispose();

  const result: RenderedWalk = { frames, widthDp: totalW / dpr, heightDp: totalH / dpr };
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, result);
  return result;
}

type AnimatedLuaSpriteProps = {
  direction: SpriteDirection;
  /** Approximate on-screen height in dp (snapped to whole device pixels per art pixel). */
  height: number;
  /** Milliseconds per walk frame. */
  frameMs?: number;
  /** Pause the walk cycle (e.g. while offscreen). */
  active?: boolean;
  /** Defaults to the signed-in player's current look. */
  look?: AvatarLook;
};

/** Pixel-crisp 4-frame walking Lua wearing the player's current outfit. */
export const AnimatedLuaSprite = memo(function AnimatedLuaSprite({
  direction,
  height,
  frameMs = 150,
  active = true,
  look: lookProp,
}: AnimatedLuaSpriteProps) {
  const myLook = useMyLook();
  const look = lookProp ?? myLook;
  const reducedMotion = useReducedMotion();
  const dpr = PixelRatio.get();
  const lookKey = lookKeyOf(look);

  const sprite = useMemo(
    () => renderWalk(look, direction, height, dpr),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lookKey, direction, height, dpr],
  );

  const [tick, setTick] = useState(0);
  const animate = active && !reducedMotion;

  useEffect(() => {
    if (!animate) {
      setTick(0);
      return;
    }
    const id = setInterval(() => setTick((p) => (p + 1) % CYCLE.length), frameMs);
    return () => clearInterval(id);
  }, [animate, frameMs]);

  if (!sprite) return null;
  const uri = sprite.frames[CYCLE[tick]] ?? sprite.frames[0];

  return (
    <Image
      source={{ uri }}
      fadeDuration={0}
      style={{ width: sprite.widthDp, height: sprite.heightDp }}
      accessibilityIgnoresInvertColors
    />
  );
});
