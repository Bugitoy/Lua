import { ImageFormat, Skia } from "@shopify/react-native-skia";
import { useMemo } from "react";
import { PixelRatio, Platform } from "react-native";

import { lookLayers } from "@/components/achievements/luaArt";
import type { AvatarLook } from "@/lib/avatarLook";

export type RenderedFriendPin = {
  uri: string;
  /** Vertical anchor (0..1) aligned with Lua's feet. */
  anchorY: number;
};

const MAX_CACHE_ENTRIES = 64;
const pinCache = new Map<string, RenderedFriendPin>();

function lookCacheKey(look: AvatarLook): string {
  const eq = Object.entries(look.equipped)
    .filter(([, v]) => v != null)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => `${k}:${v}`)
    .join(",");
  return `${look.skin}|${look.costume ?? ""}|${eq}`;
}

/**
 * Renders a friend's actual dressed Lua standing on the map into a single PNG
 * data URI for `<Marker image={{ uri }} />`, matching the user's map sprite
 * scale and bypassing Android Fabric's 100×100 custom-view marker clip bug.
 */
function renderFriendPinBitmap(look: AvatarLook, scale: number): RenderedFriendPin | null {
  const key = `${lookCacheKey(look)}|${scale.toFixed(2)}`;
  const cached = pinCache.get(key);
  if (cached) return cached;

  // Match the user's 38 dp map sprite (32 art-px cell → ~1.3 dp per art pixel).
  const artPx = Math.max(2, Math.round(1.3 * scale));
  const { layers, lift } = lookLayers(look, artPx);

  let minArtX = 0;
  let maxArtX = 12;
  let minArtY = 0;
  for (const layer of layers) {
    minArtX = Math.min(minArtX, layer.x);
    maxArtX = Math.max(maxArtX, layer.x + layer.w);
    minArtY = Math.min(minArtY, layer.y - lift);
  }
  const halfSpritePx = Math.max(6 - minArtX, maxArtX - 6) * artPx;
  const spriteAboveFeetPx = (16 - minArtY) * artPx;

  const pad = Math.round(2 * scale);
  const totalW = Math.ceil(halfSpritePx * 2 + pad * 2);
  const feetY = pad + spriteAboveFeetPx;
  const totalH = Math.ceil(feetY + pad);

  const surface = Skia.Surface.Make(totalW, totalH);
  if (!surface) return null;
  const canvas = surface.getCanvas();
  canvas.clear(Skia.Color("transparent"));

  const cx = totalW / 2;
  const figureX = Math.round(cx - 6 * artPx);
  const figureY = Math.round(feetY - (16 + lift) * artPx);
  for (const layer of layers) {
    canvas.drawImage(layer.image, figureX + layer.x * artPx, figureY + layer.y * artPx);
  }

  const snapshot = surface.makeImageSnapshot();
  const base64 = snapshot.encodeToBase64(ImageFormat.PNG, 100);
  snapshot.dispose();
  surface.dispose();

  if (!base64) return null;
  const result: RenderedFriendPin = {
    uri: `data:image/png;base64,${base64}`,
    anchorY: Math.min(0.98, Math.max(0.5, feetY / totalH)),
  };

  if (pinCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = pinCache.keys().next().value;
    if (oldest !== undefined) pinCache.delete(oldest);
  }
  pinCache.set(key, result);
  return result;
}

/** Returns a memoized PNG data URI + ground anchor for a friend's map sprite. */
export function useFriendPinBitmap(look: AvatarLook): RenderedFriendPin | null {
  // Google Maps Android draws `data:` bitmaps 1:1 in physical device pixels;
  // iOS MKAnnotationView treats `data:` images as 1x points.
  const scale = Platform.OS === "android" ? PixelRatio.get() : 1;
  const lookKey = lookCacheKey(look);

  return useMemo(
    () => renderFriendPinBitmap(look, scale),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lookKey, scale],
  );
}
