import { useMemo } from "react";
import { PixelRatio, useWindowDimensions, View } from "react-native";

import { LuaDamage } from "@/components/health/luaDamage/LuaDamage";
import type { LuaLook } from "@/components/health/luaDamage/luaDamageCore";
import { ITEMS } from "@/constants/luaSprites";
import { useIsOnScreen } from "@/hooks/useIsOnScreen";
import { useMyLook } from "@/lib/avatarLook";

/** Same cut-off the health screen uses for its "dead" title; at or below it Lua is knocked out. */
export const DEAD_RATIO = 0.001;

/** Health 0..100 as LuaDamage takes it, with anything at or below DEAD_RATIO counting as 0. */
export function healthPercentFor(ratio: number): number {
  return ratio <= DEAD_RATIO ? 0 : Math.min(100, ratio * 100);
}

const LAYOUT_REF_TILE_PX = 125;
/** On-screen size, as a multiple of 1% of the shorter screen side. */
const SIZE_PER_VMIN = 0.7;
/** LuaDamage fits Lua's whole reach (stars above, lying down sideways) into this box. */
const HEIGHT_RATIO = 0.75;

function frameWidthDp(pixelBase: number, floor = false): number {
  const dpr = PixelRatio.get();
  const scaled = pixelBase * dpr;
  const m = Math.max(4, floor ? Math.floor(scaled) : Math.round(scaled));
  return PixelRatio.roundToNearestPixel((LAYOUT_REF_TILE_PX * m) / dpr);
}

type HealthStatusSpriteProps = {
  healthRatio: number;
  /** Optional width cap (e.g. for a two-pane tablet column) while keeping pixel-aligned scaling. */
  maxWidth?: number;
};

/**
 * Lua drawn live with every damage effect blended by health (see luaDamage/LuaDamage.tsx):
 * flashes and shakes on a drop, hops on a rise, tips over at 0 and gets back up after.
 */
export function HealthStatusSprite({ healthRatio, maxWidth }: HealthStatusSpriteProps) {
  const { width: vw, height: vh } = useWindowDimensions();
  const { skin, costume, equipped } = useMyLook();
  const onScreen = useIsOnScreen();

  const width = useMemo(() => {
    const vmin = Math.min(vw, vh) / 100;
    const desired = frameWidthDp(Math.min(6, SIZE_PER_VMIN * vmin));
    if (maxWidth == null || desired <= maxWidth) return desired;
    return Math.min(maxWidth, frameWidthDp(maxWidth / LAYOUT_REF_TILE_PX, true));
  }, [vw, vh, maxWidth]);
  const height = Math.round(width * HEIGHT_RATIO);

  const look = useMemo<LuaLook>(
    () => ({
      skin,
      costume,
      items: ITEMS.filter((item) => equipped[item.slot] === item.id).map((item) => item.id),
    }),
    [skin, costume, equipped],
  );

  return (
    <View pointerEvents="none">
      <LuaDamage
        health={healthPercentFor(healthRatio)}
        look={look}
        width={width}
        height={height}
        paused={!onScreen}
      />
    </View>
  );
}
