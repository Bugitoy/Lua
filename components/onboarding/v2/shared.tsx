import { Ionicons } from "@expo/vector-icons";
import {
  Canvas,
  createPicture,
  FilterMode,
  MipmapMode,
  Picture,
  Skia,
  useImage,
  type SkImage,
} from "@shopify/react-native-skia";
import { createContext, memo, useContext, useEffect, type ReactNode } from "react";
import { Text, View, type StyleProp, type ViewStyle } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useDerivedValue,
  useFrameCallback,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
  type AnimatedStyle,
  type SharedValue,
} from "react-native-reanimated";

import { Pixelify } from "@/constants/fonts";

const SPRITE_SHEET = require("@/assets/images/sprite-character.png");

const SpriteImageContext = createContext<SkImage | null | undefined>(undefined);

/**
 * Decodes `sprite-character.png` once at the onboarding root so every page's
 * `LuaSprite` has the GPU texture hot on frame 0 with zero load flash.
 */
export function OnboardingSpriteProvider({ children }: { children: ReactNode }) {
  const image = useImage(SPRITE_SHEET);
  return (
    <SpriteImageContext.Provider value={image}>
      {children}
    </SpriteImageContext.Provider>
  );
}

/**
 * Exact design tokens from `Luarly-onboarding-v2`.
 */
export const V2 = {
  green: "#16A34A",
  greenDark: "#15803D",
  greenLight: "#DCFCE7",
  greenMint: "#F0FDF4",
  greenBar: "#86EFAC",
  greenXp: "#BBF7D0",
  ink: "#111827",
  body: "#6B7280",
  muted: "#9CA3AF",
  border: "#E5E7EB",
  cardBg: "#F6F6F4",
  white: "#FFFFFF",
} as const;

/**
 * Sprite sizes matching the v2 CSS classes (.L, .M, .XS, .XXS).
 * Source sheet is 1024x1024 (4x4 cells of 256px). Lua occupies x 79..177, y 103..241.
 */
export const SPRITE_DIMS = {
  L: { width: 148, height: 208 },
  M: { width: 98, height: 140 },
  XS: { width: 38, height: 53 },
  XXS: { width: 26, height: 36 },
} as const;

export type SpriteSize = keyof typeof SPRITE_DIMS;

// Source crop inside each 256x256 cell matching the HTML background-position & box size
const CELL_SIZE = 256;
const CROP_X = 79;
const CROP_Y = 103;
const CROP_W = 98;
const CROP_H = 140;

type LuaSpriteProps = {
  size: SpriteSize;
  /** Fixed sprite row (0 = idle front, 1 = walk right, 2 = walk away, 3 = walk left). */
  row?: 0 | 1 | 2 | 3;
  /** Optional dynamic row shared value (used on Screen 3 when Lua turns corners). */
  rowSV?: SharedValue<number>;
  /** Animate through the 4 frames (`steps(4)`). Defaults to true. */
  animate?: boolean;
  /** Full 4-frame cycle duration in ms (900 idle, 600 walk). */
  cycleMs?: number;
  /** Whether this screen is currently visible. */
  active?: boolean;
  /** Optional 0..1 grayscale + 0.74 brightness sick filter (Screen 5). */
  sickMixSV?: SharedValue<number>;
  /** Optional fixed grayscale/sick state for reduced-motion stills. */
  sickStatic?: boolean;
  style?: StyleProp<ViewStyle>;
};

/**
 * Razor-sharp nearest-neighbor pixel-art sprite player backed by Skia.
 * Steps through the 4 columns of `sprite-character.png` identically to CSS `steps(4)`.
 */
export const LuaSprite = memo(function LuaSprite({
  size,
  row = 0,
  rowSV,
  animate = true,
  cycleMs = 900,
  active = true,
  sickMixSV,
  sickStatic = false,
  style,
}: LuaSpriteProps) {
  const sharedImage = useContext(SpriteImageContext);
  const fallbackImage = useImage(sharedImage === undefined ? SPRITE_SHEET : null);
  const image = sharedImage !== undefined ? sharedImage : fallbackImage;
  const reduced = useReducedMotion();
  const dims = SPRITE_DIMS[size];
  const elapsedMs = useSharedValue(0);

  const shouldAnimate = animate && active && !reduced;

  const frameCb = useFrameCallback((info) => {
    "worklet";
    const dt = Math.min(50, info.timeSincePreviousFrame ?? 16);
    elapsedMs.value = (elapsedMs.value + dt) % cycleMs;
  }, false);

  useEffect(() => {
    frameCb.setActive(shouldAnimate);
  }, [shouldAnimate, frameCb]);

  const picture = useDerivedValue(() => {
    const col = shouldAnimate ? Math.floor((elapsedMs.value / cycleMs) * 4) % 4 : 0;
    const activeRow = rowSV ? Math.max(0, Math.min(3, Math.round(rowSV.value))) : row;
    const sick = sickMixSV ? sickMixSV.value : sickStatic ? 1 : 0;

    return createPicture(
      (canvas) => {
        "worklet";
        if (!image) return;
        const paint = Skia.Paint();
        paint.setAntiAlias(false);

        if (sick > 0.01) {
          // Interpolate identity matrix -> grayscale(1) * brightness(0.74)
          const s = sick;
          const inv = 1 - s;
          const b = 1 - 0.26 * s;
          const rW = 0.2126 * s;
          const gW = 0.7152 * s;
          const bW = 0.0722 * s;
          const matrix = [
            (inv + rW) * b, gW * b, bW * b, 0, 0,
            rW * b, (inv + gW) * b, bW * b, 0, 0,
            rW * b, gW * b, (inv + bW) * b, 0, 0,
            0, 0, 0, 1, 0,
          ];
          paint.setColorFilter(Skia.ColorFilter.MakeMatrix(matrix));
        }

        const src = Skia.XYWHRect(
          col * CELL_SIZE + CROP_X,
          activeRow * CELL_SIZE + CROP_Y,
          CROP_W,
          CROP_H,
        );
        const dst = Skia.XYWHRect(0, 0, dims.width, dims.height);
        canvas.drawImageRectOptions(
          image,
          src,
          dst,
          FilterMode.Nearest,
          MipmapMode.None,
          paint,
        );
      },
      { width: dims.width, height: dims.height },
    );
  }, [image, dims.width, dims.height, row, shouldAnimate, cycleMs, sickStatic]);

  return (
    <View style={[{ width: dims.width, height: dims.height }, style]} pointerEvents="none">
      <Canvas style={{ width: dims.width, height: dims.height }}>
        <Picture picture={picture} />
      </Canvas>
    </View>
  );
});

/**
 * Smooth Skia radial mint halo behind Lua and every floating showcase card.
 */
export const SoftRadialGlow = memo(function SoftRadialGlow({
  width,
  height,
  color = "rgba(220, 252, 231, 0.95)",
  midColor = "rgba(220, 252, 231, 0.55)",
  pulse = true,
  active = true,
  style,
}: {
  width: number;
  height: number;
  color?: string;
  midColor?: string;
  pulse?: boolean;
  active?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const reduced = useReducedMotion();
  const scale = useSharedValue(1);
  const opacity = useSharedValue(0.92);

  useEffect(() => {
    if (!pulse || !active || reduced) {
      scale.value = 1;
      opacity.value = 0.95;
      return;
    }
    scale.value = withRepeat(
      withSequence(
        withTiming(1.06, { duration: 1500, easing: Easing.inOut(Easing.ease) }),
        withTiming(1, { duration: 1500, easing: Easing.inOut(Easing.ease) }),
      ),
      -1,
      false,
    );
    opacity.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 1500, easing: Easing.inOut(Easing.ease) }),
        withTiming(0.88, { duration: 1500, easing: Easing.inOut(Easing.ease) }),
      ),
      -1,
      false,
    );
  }, [pulse, active, reduced, scale, opacity]);

  const animStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ scale: scale.value }],
  }));

  const picture = useDerivedValue(() =>
    createPicture(
      (canvas) => {
        "worklet";
        const paint = Skia.Paint();
        paint.setAntiAlias(true);
        const r = Math.min(width, height) * 0.5;
        paint.setShader(
          Skia.Shader.MakeRadialGradient(
            { x: width / 2, y: height / 2 },
            r,
            [Skia.Color(color), Skia.Color(midColor), Skia.Color("rgba(240, 253, 244, 0)")],
            [0, 0.45, 0.72],
            0,
          ),
        );
        canvas.drawOval(Skia.XYWHRect(0, 0, width, height), paint);
      },
      { width, height },
    ),
  );

  return (
    <Animated.View
      pointerEvents="none"
      style={[{ width, height }, animStyle, style]}
    >
      <Canvas style={{ width, height }}>
        <Picture picture={picture} />
      </Canvas>
    </Animated.View>
  );
});

/**
 * 4-point twinkling emerald sparkle star (`#86EFAC`) used on Screens 1 & 4.
 */
export const SparkleStar = memo(function SparkleStar({
  size,
  delayMs = 0,
  active = true,
  style,
}: {
  size: number;
  delayMs?: number;
  active?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const reduced = useReducedMotion();
  const prog = useSharedValue(reduced ? 0.7 : 0);

  useEffect(() => {
    if (!active || reduced) {
      prog.value = 0.75;
      return;
    }
    prog.value = 0;
    prog.value = withDelay(
      delayMs,
      withRepeat(
        withSequence(
          withTiming(1, { duration: 1000, easing: Easing.inOut(Easing.ease) }),
          withTiming(0, { duration: 1000, easing: Easing.inOut(Easing.ease) }),
        ),
        -1,
        false,
      ),
    );
  }, [active, reduced, delayMs, prog]);

  const animStyle = useAnimatedStyle(() => ({
    opacity: prog.value,
    transform: [{ scale: 0.6 + prog.value * 0.4 }],
  }));

  const picture = useDerivedValue(() =>
    createPicture(
      (canvas) => {
        "worklet";
        const s = size / 24;
        const path = Skia.Path.Make();
        path.moveTo(12 * s, 0);
        path.lineTo(14.6 * s, 9.4 * s);
        path.lineTo(24 * s, 12 * s);
        path.lineTo(14.6 * s, 14.6 * s);
        path.lineTo(12 * s, 24 * s);
        path.lineTo(9.4 * s, 14.6 * s);
        path.lineTo(0, 12 * s);
        path.lineTo(9.4 * s, 9.4 * s);
        path.close();
        const paint = Skia.Paint();
        paint.setAntiAlias(true);
        paint.setColor(Skia.Color("#86EFAC"));
        canvas.drawPath(path, paint);
      },
      { width: size, height: size },
    ),
  );

  return (
    <Animated.View pointerEvents="none" style={[{ width: size, height: size }, animStyle, style]}>
      <Canvas style={{ width: size, height: size }}>
        <Picture picture={picture} />
      </Canvas>
    </Animated.View>
  );
});

export type PixelRect = [x: number, y: number, w: number, h: number, color: string];

/**
 * Renders crisp pixel-art vectors (Beanie, Pixel Shades, Track Shorts, Dirt marks,
 * Dust puffs, QR code) using Skia with exact integer grid coordinates.
 */
export const PixelArtCanvas = memo(function PixelArtCanvas({
  width,
  height,
  gridW,
  gridH,
  rects,
  style,
}: {
  width: number;
  height: number;
  gridW: number;
  gridH: number;
  rects: readonly PixelRect[];
  style?: StyleProp<ViewStyle>;
}) {
  const picture = useDerivedValue(() =>
    createPicture(
      (canvas) => {
        "worklet";
        const sx = width / gridW;
        const sy = height / gridH;
        const paint = Skia.Paint();
        paint.setAntiAlias(false);
        for (let i = 0; i < rects.length; i++) {
          const [x, y, w, h, color] = rects[i];
          paint.setColor(Skia.Color(color));
          canvas.drawRect(Skia.XYWHRect(x * sx, y * sy, w * sx + 0.35, h * sy + 0.35), paint);
        }
      },
      { width, height },
    ),
  );

  return (
    <View style={[{ width, height }, style]} pointerEvents="none">
      <Canvas style={{ width, height }}>
        <Picture picture={picture} />
      </Canvas>
    </View>
  );
});

// ─── Exact Pixel Art Matrices from Luarly-onboarding-v2 HTML ──────────────────

export const BEANIE_RECTS: readonly PixelRect[] = [
  [7, 0, 2, 1, "#2B1B1B"],
  [6, 1, 1, 1, "#2B1B1B"], [7, 1, 2, 1, "#F3F4F6"], [9, 1, 1, 1, "#2B1B1B"],
  [4, 2, 2, 1, "#2B1B1B"], [6, 2, 4, 1, "#E25141"], [10, 2, 2, 1, "#2B1B1B"],
  [2, 3, 2, 1, "#2B1B1B"], [4, 3, 1, 1, "#E25141"], [5, 3, 2, 1, "#F27A6C"], [7, 3, 5, 1, "#E25141"], [12, 3, 2, 1, "#2B1B1B"],
  [1, 4, 1, 1, "#2B1B1B"], [2, 4, 3, 1, "#E25141"], [5, 4, 1, 1, "#F27A6C"], [6, 4, 8, 1, "#E25141"], [14, 4, 1, 1, "#2B1B1B"],
  [0, 5, 1, 1, "#2B1B1B"], [1, 5, 14, 1, "#B33A2E"], [15, 5, 1, 1, "#2B1B1B"],
  [0, 6, 1, 1, "#2B1B1B"], [1, 6, 14, 1, "#8C2A21"], [15, 6, 1, 1, "#2B1B1B"],
];

export const SHADES_RECTS: readonly PixelRect[] = [
  [0, 0, 14, 1, "#1F2937"],
  [1, 1, 1, 1, "#1F2937"], [2, 1, 1, 1, "#BFDBFE"], [3, 1, 2, 1, "#3B82F6"], [5, 1, 1, 1, "#1F2937"],
  [8, 1, 1, 1, "#1F2937"], [9, 1, 1, 1, "#BFDBFE"], [10, 1, 2, 1, "#3B82F6"], [12, 1, 1, 1, "#1F2937"],
  [1, 2, 1, 1, "#1F2937"], [2, 2, 3, 1, "#3B82F6"], [5, 2, 1, 1, "#1F2937"],
  [8, 2, 1, 1, "#1F2937"], [9, 2, 3, 1, "#3B82F6"], [12, 2, 1, 1, "#1F2937"],
  [2, 3, 3, 1, "#1F2937"], [9, 3, 3, 1, "#1F2937"],
];

export const SHORTS_RECTS: readonly PixelRect[] = [
  [0, 0, 12, 1, "#14532D"],
  [0, 1, 1, 1, "#14532D"], [1, 1, 4, 1, "#22C55E"], [5, 1, 2, 1, "#F9FAFB"], [7, 1, 4, 1, "#22C55E"], [11, 1, 1, 1, "#14532D"],
  [0, 2, 1, 1, "#14532D"], [1, 2, 10, 1, "#22C55E"], [11, 2, 1, 1, "#14532D"],
  [0, 3, 1, 1, "#14532D"], [1, 3, 4, 1, "#22C55E"], [5, 3, 2, 1, "#14532D"], [7, 3, 4, 1, "#22C55E"], [11, 3, 1, 1, "#14532D"],
  [0, 4, 1, 1, "#14532D"], [1, 4, 3, 1, "#22C55E"], [4, 4, 1, 1, "#14532D"], [7, 4, 1, 1, "#14532D"], [8, 4, 3, 1, "#22C55E"], [11, 4, 1, 1, "#14532D"],
  [0, 5, 5, 1, "#14532D"], [7, 5, 5, 1, "#14532D"],
];

export const DIRT_HEAD_RECTS: readonly PixelRect[] = [
  [3, 3, 1, 1, "#8B5A3C"], [4, 3, 1, 1, "#5C3A24"], [12, 3, 1, 1, "#A86A43"], [13, 3, 1, 1, "#8B5A3C"],
  [3, 4, 1, 1, "#8B5A3C"], [13, 4, 1, 1, "#5C3A24"],
  [16, 6, 1, 1, "#60A5FA"], [16, 7, 1, 1, "#60A5FA"],
  [2, 9, 1, 1, "#5C3A24"], [3, 9, 1, 1, "#8B5A3C"], [12, 9, 1, 1, "#8B5A3C"],
];

export const DIRT_BODY_RECTS: readonly PixelRect[] = [
  [6, 0, 1, 1, "#5C3A24"], [5, 1, 1, 1, "#8B5A3C"], [8, 2, 1, 1, "#8B5A3C"],
];

export const DUST_PUFF_RECTS: readonly PixelRect[] = [
  [1, 0, 1, 1, "#C4C2D4"],
  [0, 1, 1, 1, "#C4C2D4"], [1, 1, 1, 1, "#E4E2EE"], [2, 1, 1, 1, "#C4C2D4"],
  [1, 2, 1, 1, "#C4C2D4"],
];

export const QR_RECTS: readonly PixelRect[] = [
  [0, 0, 7, 1, "#111827"], [8, 0, 5, 1, "#111827"], [14, 0, 7, 1, "#111827"],
  [0, 1, 1, 1, "#111827"], [6, 1, 1, 1, "#111827"], [10, 1, 1, 1, "#111827"], [12, 1, 1, 1, "#111827"], [14, 1, 1, 1, "#111827"], [20, 1, 1, 1, "#111827"],
  [0, 2, 1, 1, "#111827"], [2, 2, 3, 1, "#111827"], [6, 2, 1, 1, "#111827"], [9, 2, 2, 1, "#111827"], [12, 2, 1, 1, "#111827"], [14, 2, 1, 1, "#111827"], [16, 2, 3, 1, "#111827"], [20, 2, 1, 1, "#111827"],
  [0, 3, 1, 1, "#111827"], [2, 3, 3, 1, "#111827"], [6, 3, 1, 1, "#111827"], [12, 3, 1, 1, "#111827"], [14, 3, 1, 1, "#111827"], [16, 3, 3, 1, "#111827"], [20, 3, 1, 1, "#111827"],
  [0, 4, 1, 1, "#111827"], [2, 4, 3, 1, "#111827"], [6, 4, 1, 1, "#111827"], [10, 4, 3, 1, "#111827"], [14, 4, 1, 1, "#111827"], [16, 4, 3, 1, "#111827"], [20, 4, 1, 1, "#111827"],
  [0, 5, 1, 1, "#111827"], [6, 5, 1, 1, "#111827"], [10, 5, 1, 1, "#111827"], [14, 5, 1, 1, "#111827"], [20, 5, 1, 1, "#111827"],
  [0, 6, 7, 1, "#111827"], [8, 6, 1, 1, "#111827"], [11, 6, 2, 1, "#111827"], [14, 6, 7, 1, "#111827"],
  [8, 7, 1, 1, "#111827"], [10, 7, 1, 1, "#111827"],
  [0, 8, 2, 1, "#111827"], [8, 8, 1, 1, "#111827"], [10, 8, 5, 1, "#111827"], [17, 8, 1, 1, "#111827"],
  [0, 9, 5, 1, "#111827"], [8, 9, 1, 1, "#111827"], [11, 9, 1, 1, "#111827"], [16, 9, 2, 1, "#111827"], [19, 9, 1, 1, "#111827"],
  [1, 10, 2, 1, "#111827"], [5, 10, 3, 1, "#111827"], [10, 10, 1, 1, "#111827"], [14, 10, 1, 1, "#111827"], [16, 10, 2, 1, "#111827"],
  [1, 11, 1, 1, "#111827"], [4, 11, 4, 1, "#111827"], [9, 11, 3, 1, "#111827"], [13, 11, 2, 1, "#111827"], [17, 11, 1, 1, "#111827"],
  [1, 12, 4, 1, "#111827"], [6, 12, 2, 1, "#111827"], [10, 12, 1, 1, "#111827"], [14, 12, 1, 1, "#111827"], [16, 12, 2, 1, "#111827"],
  [9, 13, 1, 1, "#111827"], [14, 13, 1, 1, "#111827"], [18, 13, 3, 1, "#111827"],
  [0, 14, 7, 1, "#111827"], [9, 14, 1, 1, "#111827"], [12, 14, 1, 1, "#111827"], [14, 14, 1, 1, "#111827"], [18, 14, 2, 1, "#111827"],
  [0, 15, 1, 1, "#111827"], [6, 15, 1, 1, "#111827"], [8, 15, 1, 1, "#111827"], [11, 15, 1, 1, "#111827"], [15, 15, 3, 1, "#111827"], [19, 15, 2, 1, "#111827"],
  [0, 16, 1, 1, "#111827"], [2, 16, 3, 1, "#111827"], [6, 16, 1, 1, "#111827"], [8, 16, 2, 1, "#111827"], [11, 16, 2, 1, "#111827"], [16, 16, 1, 1, "#111827"], [18, 16, 1, 1, "#111827"], [20, 16, 1, 1, "#111827"],
  [0, 17, 1, 1, "#111827"], [2, 17, 3, 1, "#111827"], [6, 17, 1, 1, "#111827"], [8, 17, 5, 1, "#111827"], [14, 17, 1, 1, "#111827"], [16, 17, 5, 1, "#111827"],
  [0, 18, 1, 1, "#111827"], [2, 18, 3, 1, "#111827"], [6, 18, 1, 1, "#111827"], [10, 18, 1, 1, "#111827"], [14, 18, 1, 1, "#111827"], [18, 18, 3, 1, "#111827"],
  [0, 19, 1, 1, "#111827"], [6, 19, 1, 1, "#111827"], [9, 19, 7, 1, "#111827"], [19, 19, 1, 1, "#111827"],
  [0, 20, 7, 1, "#111827"], [8, 20, 8, 1, "#111827"],
];

/**
 * Floating 300×400 miniature phone preview card with soft mint glow behind it,
 * scaled proportionally to fit any phone width/height cleanly.
 */
export function ShowcaseCard({
  scale = 1,
  backgroundColor = V2.cardBg,
  active = true,
  children,
}: {
  scale?: number;
  backgroundColor?: string;
  active?: boolean;
  children: ReactNode;
}) {
  return (
    <View
      style={{
        width: 300 * scale,
        height: 400 * scale,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <View
        style={{
          width: 300,
          height: 400,
          transform: [{ scale }],
        }}
      >
        <SoftRadialGlow
          width={380}
          height={460}
          color="rgba(187, 247, 208, 0.58)"
          midColor="rgba(187, 247, 208, 0.25)"
          active={active}
          style={{ position: "absolute", left: -40, top: -30 }}
        />
        <View
          style={{
            position: "absolute",
            inset: 0,
            borderRadius: 32,
            backgroundColor,
            borderWidth: 1,
            borderColor: V2.border,
            shadowColor: "#15803D",
            shadowOffset: { width: 0, height: 18 },
            shadowOpacity: 0.22,
            shadowRadius: 28,
            elevation: 10,
            overflow: "hidden",
          }}
        >
          {children}
        </View>
      </View>
    </View>
  );
}

/**
 * Shared 5-tab miniature bottom bar inside the 300x400 cards (Screens 2 & 8).
 */
export function MiniTabBar({
  targetTab,
  switchedOpacity,
  mapOpacity,
}: {
  targetTab: "schedule" | "stats";
  switchedOpacity: SharedValue<number>;
  mapOpacity: SharedValue<number>;
}) {
  const mapActiveStyle = useAnimatedStyle(() => ({
    opacity: mapOpacity.value,
  }));
  const targetActiveStyle = useAnimatedStyle(() => ({
    opacity: switchedOpacity.value,
  }));

  const tabs: { key: string; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
    { key: "map", label: "Map", icon: "map-outline" },
    { key: "schedule", label: "Schedule", icon: "calendar-outline" },
    { key: "profile", label: "Profile", icon: "person-outline" },
    { key: "customize", label: "Customize", icon: "trophy-outline" },
    { key: "stats", label: "Stats", icon: "bar-chart-outline" },
  ];

  return (
    <View
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        height: 52,
        backgroundColor: "#FFFFFF",
        borderTopWidth: 1,
        borderTopColor: "#EDEDED",
        flexDirection: "row",
        zIndex: 5,
      }}
    >
      {tabs.map((tab) => (
        <View
          key={tab.key}
          style={{ flex: 1, alignItems: "center", justifyContent: "center" }}
        >
          <View style={{ alignItems: "center", gap: 2 }}>
            <Ionicons name={tab.icon} size={16} color="#6B7280" />
            <Text style={{ fontFamily: Pixelify.regular, fontSize: 8.5, color: "#6B7280" }}>
              {tab.label}
            </Text>
          </View>

          {tab.key === "map" ? (
            <Animated.View
              style={[
                {
                  position: "absolute",
                  inset: 0,
                  backgroundColor: "#FFFFFF",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 2,
                },
                mapActiveStyle,
              ]}
            >
              <Ionicons name={tab.icon} size={16} color={V2.green} />
              <Text style={{ fontFamily: Pixelify.semibold, fontSize: 8.5, color: V2.green }}>
                {tab.label}
              </Text>
            </Animated.View>
          ) : null}

          {tab.key === targetTab ? (
            <Animated.View
              style={[
                {
                  position: "absolute",
                  inset: 0,
                  backgroundColor: "#FFFFFF",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 2,
                },
                targetActiveStyle,
              ]}
            >
              <Ionicons name={tab.icon} size={16} color={V2.green} />
              <Text style={{ fontFamily: Pixelify.semibold, fontSize: 8.5, color: V2.green }}>
                {tab.label}
              </Text>
            </Animated.View>
          ) : null}
        </View>
      ))}
    </View>
  );
}

/**
 * Simple stylized miniature Map backdrop used before tab switches (Screens 2 & 8).
 */
export const MiniMapBackdrop = memo(function MiniMapBackdrop() {
  const picture = useDerivedValue(() =>
    createPicture(
      (canvas) => {
        "worklet";
        const p = Skia.Paint();
        p.setAntiAlias(true);
        p.setColor(Skia.Color("#F1F2EF"));
        canvas.drawRect(Skia.XYWHRect(0, 0, 300, 348), p);

        p.setColor(Skia.Color("#D6F0DE"));
        canvas.drawRRect(Skia.RRectXY(Skia.XYWHRect(30, 120, 120, 90), 18, 18), p);
        canvas.drawRRect(Skia.RRectXY(Skia.XYWHRect(190, 230, 90, 70), 16, 16), p);

        const casing = Skia.Paint();
        casing.setStyle(1);
        casing.setStrokeWidth(13);
        casing.setColor(Skia.Color("#E2E4DF"));

        const road = Skia.Paint();
        road.setStyle(1);
        road.setStrokeWidth(10);
        road.setColor(Skia.Color("#FFFFFF"));

        const roads = Skia.Path.Make();
        roads.moveTo(0, 100); roads.lineTo(300, 100);
        roads.moveTo(0, 230); roads.lineTo(300, 230);
        roads.moveTo(170, 0); roads.lineTo(170, 348);
        roads.moveTo(70, 0); roads.lineTo(70, 348);
        canvas.drawPath(roads, casing);
        canvas.drawPath(roads, road);
      },
      { width: 300, height: 348 },
    ),
  );

  return (
    <View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 52 }}>
      <Canvas style={{ width: 300, height: 348 }}>
        <Picture picture={picture} />
      </Canvas>
      <Text
        style={{
          position: "absolute",
          left: 16,
          top: 14,
          fontFamily: Pixelify.bold,
          fontSize: 20,
          color: "#14532D",
        }}
      >
        Lua
      </Text>
    </View>
  );
});

/**
 * Drives a repeating normalized 0..1 loop clock on the UI thread (respects reduced motion).
 */
export function useLoopProgress(
  durationMs: number,
  active: boolean,
  reducedStillValue: number,
): SharedValue<number> {
  const reduced = useReducedMotion();
  const progress = useSharedValue(reduced ? reducedStillValue : 0);

  const cb = useFrameCallback((info) => {
    "worklet";
    const dt = Math.min(50, info.timeSincePreviousFrame ?? 16);
    progress.value = (progress.value + dt / durationMs) % 1;
  }, false);

  useEffect(() => {
    if (reduced) {
      cb.setActive(false);
      progress.value = reducedStillValue;
      return;
    }
    if (!active) {
      // Pause in place without snapping back to 0 so the departing page never
      // flashes or jumps while sliding off-screen.
      cb.setActive(false);
      return;
    }
    cb.setActive(true);
  }, [active, reduced, reducedStillValue, progress, cb]);

  return progress;
}

/**
 * Helper worklet for piecewise linear interpolation over keyframe stops.
 */
export function sampleKeyframes(t: number, stops: readonly [number, number][]): number {
  "worklet";
  if (t <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    const [t1, v1] = stops[i];
    if (t <= t1) {
      const [t0, v0] = stops[i - 1];
      const span = t1 - t0;
      if (span <= 0.00001) return v1;
      const u = (t - t0) / span;
      return v0 + (v1 - v0) * u;
    }
  }
  return stops[stops.length - 1][1];
}

/**
 * Subtle translucent tap marker dot matching `.finger2/.finger3/.finger5/.finger6/.finger7`.
 */
export function FingerDot({
  style,
}: {
  style: StyleProp<AnimatedStyle<ViewStyle>>;
}) {
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: "absolute",
          left: 0,
          top: 0,
          width: 30,
          height: 30,
          borderRadius: 15,
          backgroundColor: "rgba(17, 24, 39, 0.22)",
          borderWidth: 2,
          borderColor: "#FFFFFF",
          shadowColor: "#111827",
          shadowOffset: { width: 0, height: 2 },
          shadowOpacity: 0.25,
          shadowRadius: 6,
          elevation: 6,
          zIndex: 30,
        },
        style,
      ]}
    />
  );
}
