import { ImageFormat, Skia } from "@shopify/react-native-skia";
import { useMemo } from "react";
import { PixelRatio, Platform } from "react-native";

import {
  DIR_ORDER,
  lookLayers4Dir,
  type WalkFrame,
} from "@/components/achievements/luaArt4Dir";
import type { AvatarLook } from "@/lib/avatarLook";

export type RenderedWalkSprites = {
  /**
   * 3 distinct poses per direction (`[dirRow][pose]`: 0=stand, 1=stepL, 2=stepR),
   * matching `SPRITE_FRAMES` row order: 0=down, 1=right, 2=up, 3=left.
   */
  poses: { uri: string }[][];
  /** Consistent vertical anchor (0..1) across all poses so Lua never jumps. */
  anchorY: number;
};

const MAX_CACHE_ENTRIES = 16;
const walkCache = new Map<string, RenderedWalkSprites>();

function lookCacheKey(look: AvatarLook): string {
  const eq = Object.entries(look.equipped)
    .filter(([, v]) => v != null)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => `${k}:${v}`)
    .join(",");
  return `${look.skin}|${look.costume ?? ""}|${eq}`;
}

/** Only 3 unique walk poses per direction (frame 2 reuses stand frame 0). */
const DISTINCT_FRAMES: readonly WalkFrame[] = [0, 1, 3];

/**
 * Pre-renders all 4 directions × 3 distinct walk poses (12 frames) of `look`
 * into pixel-crisp PNG data URIs sharing one unified bounding box and ground
 * anchor. Runs once per outfit change and is cached in memory.
 */
function renderUserWalkSprites(look: AvatarLook, scale: number): RenderedWalkSprites | null {
  const key = `${lookCacheKey(look)}|${scale.toFixed(2)}`;
  const cached = walkCache.get(key);
  if (cached) return cached;

  // Match the exact pixel-art scale of friend arrival pins and the original 38dp sprite.
  const artPx = Math.max(2, Math.round(1.3 * scale));

  // Pass 1: collect all 12 pose layer sets and compute one unified bounding box
  // so every direction and walk pose shares the exact same dimensions and anchor.
  const allLayers: { layers: ReturnType<typeof lookLayers4Dir>["layers"]; lift: number }[][] = [];
  let minArtX = 0;
  let maxArtX = 12;
  let minArtY = 0;
  let maxArtY = 16;

  for (let d = 0; d < DIR_ORDER.length; d++) {
    const dir = DIR_ORDER[d];
    const row: { layers: ReturnType<typeof lookLayers4Dir>["layers"]; lift: number }[] = [];
    for (let p = 0; p < DISTINCT_FRAMES.length; p++) {
      const built = lookLayers4Dir(look, dir, DISTINCT_FRAMES[p], artPx);
      row.push(built);
      for (const layer of built.layers) {
        minArtX = Math.min(minArtX, layer.x);
        maxArtX = Math.max(maxArtX, layer.x + layer.w);
        minArtY = Math.min(minArtY, layer.y - built.lift);
        maxArtY = Math.max(maxArtY, layer.y - built.lift + layer.h);
      }
    }
    allLayers.push(row);
  }

  const halfSpritePx = Math.max(6 - minArtX, maxArtX - 6) * artPx;
  const aboveFeetPx = (16 - minArtY) * artPx;
  const belowFeetPx = Math.max(0, maxArtY - 16) * artPx;
  const pad = Math.round(2 * scale);

  const totalW = Math.ceil(halfSpritePx * 2 + pad * 2);
  const feetY = pad + aboveFeetPx;
  const totalH = Math.ceil(feetY + belowFeetPx + pad);
  const cx = totalW / 2;

  // Pass 2: render each of the 12 poses onto a reused offscreen surface.
  const surface = Skia.Surface.Make(totalW, totalH);
  if (!surface) return null;
  const canvas = surface.getCanvas();
  const poses: { uri: string }[][] = [];

  for (let d = 0; d < DIR_ORDER.length; d++) {
    const rowUris: { uri: string }[] = [];
    for (let p = 0; p < DISTINCT_FRAMES.length; p++) {
      const { layers, lift } = allLayers[d][p];
      canvas.clear(Skia.Color("transparent"));
      const figureX = Math.round(cx - 6 * artPx);
      const figureY = Math.round(feetY - (16 + lift) * artPx);
      for (const layer of layers) {
        canvas.drawImage(layer.image, figureX + layer.x * artPx, figureY + layer.y * artPx);
      }
      const snapshot = surface.makeImageSnapshot();
      const base64 = snapshot.encodeToBase64(ImageFormat.PNG, 100);
      snapshot.dispose();
      if (!base64) {
        surface.dispose();
        return null;
      }
      rowUris.push({ uri: `data:image/png;base64,${base64}` });
    }
    poses.push(rowUris);
  }

  surface.dispose();

  const result: RenderedWalkSprites = {
    poses,
    anchorY: Math.min(0.95, Math.max(0.5, (feetY - 2 * artPx) / totalH)),
  };

  if (walkCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = walkCache.keys().next().value;
    if (oldest !== undefined) walkCache.delete(oldest);
  }
  walkCache.set(key, result);
  return result;
}

/**
 * Returns the 4×4 directional walk frames for the player's currently equipped
 * Lua outfit, cached per outfit & screen density.
 */
export function useUserWalkSpriteFrames(look: AvatarLook): RenderedWalkSprites | null {
  const scale = Platform.OS === "android" ? PixelRatio.get() : 1;
  const lookKey = lookCacheKey(look);

  return useMemo(
    () => renderUserWalkSprites(look, scale),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lookKey, scale],
  );
}
