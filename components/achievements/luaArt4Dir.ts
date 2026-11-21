/**
 * Composition engine for true 4-direction animated Lua sprites (all 5 palette skins,
 * all 13 wardrobe items, and all 16 full costumes across down/right/up/left × 4 walk frames).
 */
import type { CostumeId, ItemId, PaletteSkinId, Slot } from "@/constants/luaSprites";
import {
  COSTUME_ART,
  ITEM_ART,
  makeLayer,
  SKIN_PAL,
  type Layer,
  type Palette,
  type Part,
} from "@/components/achievements/luaArt";
import { COSTUME_ART_4DIR } from "@/components/achievements/luaArt4DirCostumes";
import {
  baseFrameParts,
  flipPart,
  FRAME_HEAD_DY,
  ITEM_ART_4DIR,
  resolveAnimPart,
  type SpriteDirection,
  type WalkFrame,
} from "@/components/achievements/luaArt4DirItems";

export type { SpriteDirection, WalkFrame };
export const DIR_ORDER: readonly SpriteDirection[] = ["down", "right", "up", "left"];

const BODY_SLOTS: Slot[] = ["legs", "top", "feet", "neck"];
const HEAD_SLOTS: Slot[] = ["face", "head"];

type Look = {
  skin: PaletteSkinId;
  costume: CostumeId | null;
  equipped: Partial<Record<Slot, ItemId>>;
};

export type ResolvedPart = {
  part: Part;
  pal: Palette | null;
  palKey: string;
};

function orient(part: Part, mirror: boolean, dy = 0): Part {
  const oriented = mirror ? flipPart(part) : part;
  return dy === 0 ? oriented : { ...oriented, y: oriented.y + dy };
}

/**
 * Pure (Skia-free) layer list for `look` in `direction` & `frame`, ordered bottom → top.
 * Shared by both Skia bitmap rendering (`lookLayers4Dir`) and offscreen verification tools.
 */
export function resolveParts4Dir(
  look: Look,
  direction: SpriteDirection,
  frame: WalkFrame,
): { parts: ResolvedPart[]; lift: number } {
  const mirror = direction === "left";
  const baseDir: "down" | "right" | "up" = mirror ? "right" : direction;
  const headDy = FRAME_HEAD_DY[frame];
  const base = baseFrameParts(baseDir, frame);

  const out: ResolvedPart[] = [];
  const push = (part: Part | null, pal: Palette | null, palKey: string, dy = 0) => {
    if (!part || !part.rows.some((r) => r.length > 0)) return;
    out.push({ part: orient(part, mirror, dy), pal, palKey });
  };

  if (look.costume) {
    const costumeBase = COSTUME_ART[look.costume];
    const view = COSTUME_ART_4DIR[look.costume][baseDir];
    const pal = costumeBase.pal;
    const palKey = `costume:${look.costume}`;
    const hideEyes = view.hideEyes ?? costumeBase.hideEyes ?? false;

    // 1. Back layers drawn behind body (head-attached back layers like ninja tails ride headDy).
    for (const layer of view.layers) {
      if (layer.z !== "back" || layer.overBody) continue;
      const p = resolveAnimPart(layer.part, frame);
      if (p) push(p, pal, palKey, p.y < 10 ? headDy : 0);
    }

    // 2. Far arms + costume far sleeves (side view).
    for (const arm of base.farArms) push(arm, pal, palKey);
    for (const layer of view.layers) {
      if (layer.z !== "farHands") continue;
      push(resolveAnimPart(layer.part, frame), pal, palKey);
    }

    // 3. Base body + costume body.
    push(base.body, pal, palKey);
    for (const layer of view.layers) {
      if (layer.z !== "body") continue;
      push(resolveAnimPart(layer.part, frame), pal, palKey);
    }

    // 4. Near arms + costume hands/sleeves.
    for (const arm of base.nearArms) push(arm, pal, palKey);
    for (const layer of view.layers) {
      if (layer.z !== "hands") continue;
      push(resolveAnimPart(layer.part, frame), pal, palKey);
    }

    // 5. Back layers drawn over body when facing up (cape, backpack, jetpack).
    for (const layer of view.layers) {
      if (layer.z !== "back" || !layer.overBody) continue;
      push(resolveAnimPart(layer.part, frame), pal, palKey);
    }

    // 6. Head, eyes, and headwear/facewear (all ride headDy).
    push(base.head, pal, palKey, headDy);
    if (!hideEyes && base.eyes) push(base.eyes, pal, palKey, headDy);
    for (const layer of view.layers) {
      if (layer.z !== "head") continue;
      push(resolveAnimPart(layer.part, frame), pal, palKey, headDy);
    }

    return { parts: out, lift: 0 };
  }

  // Wardrobe look (palette skin + equipped clothing items).
  const pal = SKIN_PAL[look.skin];
  const palKey = look.skin;
  const wornId = (slot: Slot) => look.equipped[slot];
  const wornDir = (slot: Slot) => {
    const id = wornId(slot);
    return id ? ITEM_ART_4DIR[id][baseDir] : null;
  };

  // 1. Back slot behind body (cape on down/side).
  const backArt = wornDir("back");
  if (backArt && !backArt.backOverBody) {
    push(resolveAnimPart(backArt.main, frame), null, "");
  }

  // 2. Far arms & far sleeves (side view).
  const topArt = wornDir("top");
  for (const arm of base.farArms) push(arm, pal, palKey);
  if (topArt?.farSleeves) {
    for (const sl of topArt.farSleeves) push(resolveAnimPart(sl, frame), null, "");
  }

  // 3. Base body + body clothing slots.
  push(base.body, pal, palKey);
  for (const slot of BODY_SLOTS) {
    const art = wornDir(slot);
    if (art?.main) push(resolveAnimPart(art.main, frame), null, "");
  }

  // 4. Near arms & near sleeves.
  for (const arm of base.nearArms) push(arm, pal, palKey);
  if (topArt?.nearSleeves) {
    for (const sl of topArt.nearSleeves) push(resolveAnimPart(sl, frame), null, "");
  }

  // 5. Back slot drawn over body when facing up (cape).
  if (backArt && backArt.backOverBody) {
    push(resolveAnimPart(backArt.main, frame), null, "");
  }

  // 6. Head, eyes, hood, facewear, headwear (all ride headDy).
  push(base.head, pal, palKey, headDy);
  if (base.eyes) push(base.eyes, pal, palKey, headDy);
  if (topArt?.hood) push(topArt.hood, null, "", headDy);
  for (const slot of HEAD_SLOTS) {
    const art = wornDir(slot);
    if (art?.main) push(resolveAnimPart(art.main, frame), null, "", headDy);
  }

  const feetId = wornId("feet");
  return { parts: out, lift: feetId ? (ITEM_ART[feetId].lift ?? 0) : 0 };
}

/**
 * Skia bitmap layers for `look` facing `direction` on walk `frame`, at `scale`
 * bitmap px per art pixel.
 */
export function lookLayers4Dir(
  look: Look,
  direction: SpriteDirection,
  frame: WalkFrame,
  scale: number,
): { layers: Layer[]; lift: number } {
  const { parts, lift } = resolveParts4Dir(look, direction, frame);
  const layers: Layer[] = [];
  for (const { part, pal, palKey } of parts) {
    const layer = makeLayer(part, scale, pal, palKey);
    if (layer) layers.push(layer);
  }
  return { layers, lift };
}
