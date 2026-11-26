import { Ionicons } from "@expo/vector-icons";
import { memo, useEffect } from "react";
import { Text, View, type ViewStyle } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
  type AnimatedStyle,
} from "react-native-reanimated";

import {
  FingerDot,
  LuaSprite,
  MiniMapBackdrop,
  MiniTabBar,
  PixelArtCanvas,
  QR_RECTS,
  sampleKeyframes,
  ShowcaseCard,
  SoftRadialGlow,
  useLoopProgress,
  V2,
} from "@/components/onboarding/v2/shared";
import { SpriteAvatar } from "@/components/profile/SpriteAvatar";
import { Pixelify } from "@/constants/fonts";
import type { AvatarLook } from "@/lib/avatarLook";

const LIAM_LOOK: AvatarLook = { skin: "classic", costume: null, equipped: { head: "cap" } };
const JORDAN_LOOK: AvatarLook = { skin: "classic", costume: null, equipped: { face: "shades" } };
const YOU_LOOK: AvatarLook = { skin: "classic", costume: null, equipped: {} };
const MAYA_LOOK: AvatarLook = { skin: "classic", costume: null, equipped: { head: "beanie" } };

// ─── SCREEN 6: STEP 5 · BRING YOUR FRIENDS ────────────────────────────────────

export const FriendsCard = memo(function FriendsCard({
  scale,
  active,
}: {
  scale: number;
  active: boolean;
}) {
  // 6.5s loop, reduced motion shows You climbed to #2 (0.76)
  const p = useLoopProgress(6500, active, 0.76);

  const shareBtnStyle = useAnimatedStyle(() => ({
    transform: [{ scale: sampleKeyframes(p.value, [[0, 1], [0.08, 1], [0.105, 0.93], [0.13, 1], [1, 1]]) }],
  }));

  const joinToastStyle = useAnimatedStyle(() => ({
    opacity: sampleKeyframes(p.value, [[0, 0], [0.17, 0], [0.22, 1], [0.44, 1], [0.49, 0], [1, 0]]),
    transform: [
      { translateY: sampleKeyframes(p.value, [[0, -14], [0.17, -14], [0.22, 0], [0.44, 0], [0.49, -8], [1, -8]]) },
    ],
  }));

  const rowYStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: sampleKeyframes(p.value, [[0, 0], [0.54, 0], [0.63, -56], [0.92, -56], [0.97, 0], [1, 0]]) },
    ],
  }));

  const rowJStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: sampleKeyframes(p.value, [[0, 0], [0.54, 0], [0.63, 56], [0.92, 56], [0.97, 0], [1, 0]]) },
    ],
  }));

  const sc1Style = useAnimatedStyle(() => ({ opacity: p.value <= 0.52 || p.value >= 0.96 ? 1 : 0 }));
  const sc2Style = useAnimatedStyle(() => ({ opacity: p.value > 0.52 && p.value < 0.96 ? 1 : 0 }));

  const fingerStyle = useAnimatedStyle(() => {
    const t = p.value;
    const opacity = sampleKeyframes(t, [[0, 0], [0.04, 1], [0.12, 1], [0.16, 0], [1, 0]]);
    const sc = sampleKeyframes(t, [[0, 1], [0.04, 1], [0.09, 0.78], [0.12, 1], [1, 1]]);
    return { opacity, transform: [{ translateX: 156 }, { translateY: 100 }, { scale: sc }] };
  });

  return (
    <ShowcaseCard scale={scale} backgroundColor={V2.cardBg} active={active}>
      <Text style={{ position: "absolute", left: 18, top: 14, fontFamily: Pixelify.bold, fontSize: 19, color: V2.ink }}>
        Friends
      </Text>

      {/* Friend code card */}
      <View
        style={{
          position: "absolute",
          left: 12,
          right: 12,
          top: 44,
          height: 98,
          backgroundColor: "#FFFFFF",
          borderRadius: 18,
          flexDirection: "row",
          alignItems: "center",
          gap: 14,
          paddingHorizontal: 14,
          shadowColor: "#111827",
          shadowOffset: { width: 0, height: 1 },
          shadowOpacity: 0.06,
          shadowRadius: 3,
          elevation: 1,
        }}
      >
        <View style={{ padding: 5, borderRadius: 10, borderWidth: 1, borderColor: V2.border }}>
          <PixelArtCanvas width={60} height={60} gridW={21} gridH={21} rects={QR_RECTS} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ fontFamily: Pixelify.regular, fontSize: 9, color: V2.body }}>Your friend code</Text>
          <Text style={{ fontFamily: Pixelify.bold, fontSize: 15, letterSpacing: 1, color: V2.ink, marginTop: 2 }}>
            LUA-123456
          </Text>
          <Animated.View
            style={[
              {
                marginTop: 8,
                height: 27,
                width: 112,
                borderRadius: 10,
                backgroundColor: V2.green,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: 5,
              },
              shareBtnStyle,
            ]}
          >
            <Ionicons name="share-social-outline" size={12} color="#FFFFFF" />
            <Text style={{ fontFamily: Pixelify.bold, fontSize: 10.5, color: "#FFFFFF" }}>Share code</Text>
          </Animated.View>
        </View>
      </View>

      {/* Leaderboard header matching Stats / LeaderboardControls */}
      <View
        style={{
          position: "absolute",
          left: 16,
          right: 16,
          top: 152,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
        }}
      >
        <Text style={{ fontFamily: Pixelify.semibold, fontSize: 8.5, letterSpacing: 1.4, color: "#A3A3A3" }}>
          LEADERBOARD
        </Text>
        <View
          style={{
            height: 19,
            paddingHorizontal: 7,
            borderRadius: 6,
            backgroundColor: "#FFFFFF",
            borderWidth: 1,
            borderColor: "#E5E5E5",
            flexDirection: "row",
            alignItems: "center",
            gap: 3,
          }}
        >
          <Text style={{ fontFamily: Pixelify.bold, fontSize: 8, letterSpacing: 1, color: V2.green }}>
            TODAY
          </Text>
          <Ionicons name="chevron-down" size={9} color={V2.green} />
        </View>
      </View>

      {/* Sort metric pills: Goals / Distance / Work */}
      <View
        style={{
          position: "absolute",
          left: 14,
          right: 14,
          top: 177,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
        }}
      >
        <View
          style={{
            height: 21,
            paddingHorizontal: 10,
            borderRadius: 11,
            backgroundColor: "#FFFFFF",
            borderWidth: 1.5,
            borderColor: V2.green,
            justifyContent: "center",
          }}
        >
          <Text style={{ fontFamily: Pixelify.bold, fontSize: 9, color: V2.green }}>Goals</Text>
        </View>
        <Text style={{ fontFamily: Pixelify.medium, fontSize: 9, color: "#737373", paddingHorizontal: 6 }}>
          Distance
        </Text>
        <Text style={{ fontFamily: Pixelify.medium, fontSize: 9, color: "#737373", paddingHorizontal: 6 }}>
          Work
        </Text>
      </View>

      {/* Leaderboard card */}
      <View
        style={{
          position: "absolute",
          left: 12,
          right: 12,
          top: 205,
          height: 176,
          backgroundColor: "#FFFFFF",
          borderRadius: 18,
          overflow: "hidden",
          shadowColor: "#111827",
          shadowOffset: { width: 0, height: 1 },
          shadowOpacity: 0.06,
          shadowRadius: 3,
          elevation: 1,
        }}
      >
        <View style={{ position: "absolute", left: 0, right: 0, top: 4, height: 168 }}>
          {/* Row 1: @liamtorres (single-line username matching Stats leaderboard) */}
          <View style={{ position: "absolute", left: 0, right: 0, top: 0, height: 56, flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 44, paddingRight: 12 }}>
            <SpriteAvatar look={LIAM_LOOK} size={34} backdrop="#DBEAFE" />
            <Text numberOfLines={1} style={{ flex: 1, fontFamily: Pixelify.semibold, fontSize: 12, color: V2.ink }}>
              @liamtorres
            </Text>
            <Text style={{ fontFamily: Pixelify.bold, fontSize: 12, color: V2.ink }}>9/10</Text>
          </View>

          {/* Row 2: @jordanpark (slides down when overtaken) */}
          <Animated.View
            style={[
              { position: "absolute", left: 0, right: 0, top: 56, height: 56, flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 44, paddingRight: 12 },
              rowJStyle,
            ]}
          >
            <SpriteAvatar look={JORDAN_LOOK} size={34} backdrop="#FEF3C7" />
            <Text numberOfLines={1} style={{ flex: 1, fontFamily: Pixelify.semibold, fontSize: 12, color: V2.ink }}>
              @jordanpark
            </Text>
            <Text style={{ fontFamily: Pixelify.bold, fontSize: 12, color: V2.ink }}>8/12</Text>
          </Animated.View>

          {/* Row 3: You (climbs up to #2, clean single-line matching MyLeaderRow on Stats) */}
          <Animated.View
            style={[
              { position: "absolute", left: 0, right: 0, top: 112, height: 56, flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 44, paddingRight: 12, backgroundColor: V2.greenMint },
              rowYStyle,
            ]}
          >
            <SpriteAvatar look={YOU_LOOK} size={34} backdrop="#d1fae5" ringWidth={2} ringColor={V2.green} />
            <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 5 }}>
              <Text style={{ fontFamily: Pixelify.bold, fontSize: 12, color: V2.ink }}>You</Text>
              <View style={{ height: 15, paddingHorizontal: 5, borderRadius: 5, backgroundColor: V2.greenLight, justifyContent: "center" }}>
                <Text style={{ fontFamily: Pixelify.bold, fontSize: 8, color: V2.greenDark }}>YOU</Text>
              </View>
            </View>
            <View style={{ width: 34, height: 16, justifyContent: "center" }}>
              <Animated.Text style={[{ position: "absolute", right: 0, fontFamily: Pixelify.bold, fontSize: 12, color: V2.green }, sc1Style]}>
                7/10
              </Animated.Text>
              <Animated.Text style={[{ position: "absolute", right: 0, fontFamily: Pixelify.bold, fontSize: 12, color: V2.green }, sc2Style]}>
                9/11
              </Animated.Text>
            </View>
          </Animated.View>

          {/* Static Rank Column matching LeaderRow (Gold, Silver, Bronze medals) */}
          <View style={{ position: "absolute", left: 12, top: 0, width: 24, height: 168 }} pointerEvents="none">
            <Ionicons name="medal-outline" size={17} color="#f59e0b" style={{ position: "absolute", left: 3, top: 19 }} />
            <Ionicons name="medal-outline" size={17} color="#9ca3af" style={{ position: "absolute", left: 3, top: 75 }} />
            <Ionicons name="medal-outline" size={17} color="#c2410c" style={{ position: "absolute", left: 3, top: 131 }} />
          </View>
        </View>
      </View>

      {/* Maya joined toast */}
      <Animated.View
        style={[
          {
            position: "absolute",
            right: 12,
            top: 12,
            height: 32,
            paddingLeft: 5,
            paddingRight: 12,
            borderRadius: 16,
            backgroundColor: "#FFFFFF",
            flexDirection: "row",
            alignItems: "center",
            gap: 7,
            shadowColor: "#111827",
            shadowOffset: { width: 0, height: 6 },
            shadowOpacity: 0.16,
            shadowRadius: 14,
            elevation: 6,
            zIndex: 6,
          },
          joinToastStyle,
        ]}
      >
        <SpriteAvatar look={MAYA_LOOK} size={24} backdrop="#FCE7F3" />
        <Text style={{ fontFamily: Pixelify.semibold, fontSize: 10, color: V2.ink }}>
          Maya joined your friends
        </Text>
      </Animated.View>

      <FingerDot style={fingerStyle} />
    </ShowcaseCard>
  );
});

// ─── SCREEN 8: STEP 7 · SEE YOUR PROGRESS (STATS) ─────────────────────────────

type HeatmapCell = { left: number; top: number; color: string; delay: number; selected?: boolean };

const HEATMAP_CELLS: readonly HeatmapCell[] = [
  { left: 174, top: 0, color: "#166534", delay: 0.138 },
  { left: 0, top: 19, color: "#166534", delay: 0.144 },
  { left: 29, top: 19, color: "#166534", delay: 0.149 },
  { left: 58, top: 19, color: "#166534", delay: 0.155 },
  { left: 87, top: 19, color: "#166534", delay: 0.16 },
  { left: 116, top: 19, color: "#4ADE80", delay: 0.165 },
  { left: 145, top: 19, color: "#4ADE80", delay: 0.171 },
  { left: 174, top: 19, color: "#166534", delay: 0.176 },
  { left: 0, top: 38, color: "#166534", delay: 0.182 },
  { left: 29, top: 38, color: "#4ADE80", delay: 0.187 },
  { left: 58, top: 38, color: "#BBF7D0", delay: 0.192 },
  { left: 87, top: 38, color: "#166534", delay: 0.198 },
  { left: 116, top: 38, color: "#16A34A", delay: 0.203 },
  { left: 145, top: 38, color: "#4ADE80", delay: 0.208 },
  { left: 174, top: 38, color: "#BBF7D0", delay: 0.214 },
  { left: 0, top: 57, color: "#166534", delay: 0.219 },
  { left: 29, top: 57, color: "#E5E7EB", delay: 0.225 },
  { left: 58, top: 57, color: "#16A34A", delay: 0.23 },
  { left: 87, top: 57, color: "#166534", delay: 0.235 },
  { left: 116, top: 57, color: "#4ADE80", delay: 0.241 },
  { left: 145, top: 57, color: "#E5E7EB", delay: 0.246 },
  { left: 174, top: 57, color: "#166534", delay: 0.252 },
  { left: 0, top: 76, color: "#BBF7D0", delay: 0.257 },
  { left: 29, top: 76, color: "#E5E7EB", delay: 0.262 },
  { left: 58, top: 76, color: "#E5E7EB", delay: 0.268, selected: true },
  { left: 87, top: 76, color: "#F3F4F6", delay: 0.273 },
  { left: 116, top: 76, color: "#F3F4F6", delay: 0.278 },
  { left: 145, top: 76, color: "#F3F4F6", delay: 0.284 },
  { left: 174, top: 76, color: "#F3F4F6", delay: 0.289 },
  { left: 0, top: 95, color: "#F3F4F6", delay: 0.295 },
];

function AnimatedHeatCell({
  cell,
  progress,
}: {
  cell: HeatmapCell;
  progress: ReturnType<typeof useLoopProgress>;
}) {
  const style = useAnimatedStyle(() => {
    const t = progress.value;
    const local = t - cell.delay;
    if (local < 0 || t > 0.94) {
      return { opacity: 0, transform: [{ scale: 0.3 }] };
    }
    const pop = sampleKeyframes(local, [
      [0, 0.3], [0.03, 1.12], [0.055, 1],
      ...(cell.selected
        ? ([[0.29, 1], [0.32, 1.18], [0.36, 1]] as [number, number][])
        : []),
      [1, 1],
    ]);
    const opacity = t > 0.89 ? Math.max(0, 1 - (t - 0.89) / 0.05) : Math.min(1, local / 0.025);
    return { opacity, transform: [{ scale: pop }] };
  });

  return (
    <Animated.View
      style={[
        {
          position: "absolute",
          left: cell.left,
          top: cell.top,
          width: 24,
          height: 15,
          borderRadius: 5,
          backgroundColor: cell.color,
          ...(cell.selected ? { borderWidth: 2, borderColor: V2.ink } : null),
        },
        style,
      ]}
    />
  );
}

export const StatsCard = memo(function StatsCard({
  scale,
  active,
}: {
  scale: number;
  active: boolean;
}) {
  // 6.5s loop, reduced motion shows completed Stats calendar (0.62)
  const p = useLoopProgress(6500, active, 0.62);

  const mapOutOpacity = useDerivedValue(() =>
    sampleKeyframes(p.value, [[0, 1], [0.09, 1], [0.13, 0], [0.94, 0], [0.99, 1], [1, 1]]),
  );
  const tabInOpacity = useDerivedValue(() =>
    sampleKeyframes(p.value, [[0, 0], [0.08, 0], [0.11, 1], [0.94, 1], [0.99, 0], [1, 0]]),
  );
  const tabOutOpacity = useDerivedValue(() =>
    sampleKeyframes(p.value, [[0, 1], [0.08, 1], [0.11, 0], [0.94, 0], [0.99, 1], [1, 1]]),
  );

  const mapOutStyle = useAnimatedStyle(() => ({ opacity: mapOutOpacity.value }));

  const makeTileStyle = (start: number) =>
    // eslint-disable-next-line react-hooks/rules-of-hooks
    useAnimatedStyle(() => {
      const t = p.value;
      const opacity = sampleKeyframes(t, [
        [0, 0], [start, 0], [start + 0.05, 1], [0.89, 1], [0.94, 0], [1, 0],
      ]);
      const ty = sampleKeyframes(t, [[0, 8], [start, 8], [start + 0.05, 0], [1, 0]]);
      return { opacity, transform: [{ translateY: ty }] };
    });

  const tile0Style = makeTileStyle(0.07);
  const tile1Style = makeTileStyle(0.085);
  const tile2Style = makeTileStyle(0.1);

  const fingerStyle = useAnimatedStyle(() => {
    const t = p.value;
    const opacity = sampleKeyframes(t, [[0, 0], [0.03, 1], [0.1, 1], [0.14, 0], [1, 0]]);
    const sc = sampleKeyframes(t, [[0, 1], [0.03, 1], [0.07, 0.78], [0.1, 1], [1, 1]]);
    return { opacity, transform: [{ translateX: 255 }, { translateY: 359 }, { scale: sc }] };
  });

  const statTiles: {
    left: number;
    bg: string;
    color: string;
    icon: keyof typeof Ionicons.glyphMap;
    val: string;
    label: string;
    style: AnimatedStyle<ViewStyle>;
  }[] = [
    { left: 0, bg: V2.greenLight, color: V2.green, icon: "walk-outline", val: "3,178", label: "Steps", style: tile0Style },
    { left: 96, bg: "#DBEAFE", color: "#3B82F6", icon: "footsteps-outline", val: "1.0 mi", label: "Distance", style: tile1Style },
    { left: 192, bg: "#EDE9FE", color: "#8B5CF6", icon: "briefcase-outline", val: "4h 28m", label: "Work time", style: tile2Style },
  ];

  return (
    <ShowcaseCard scale={scale} backgroundColor={V2.cardBg} active={active}>
      <View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 52 }}>
        <Text style={{ position: "absolute", left: 18, top: 14, fontFamily: Pixelify.bold, fontSize: 20, color: V2.ink }}>
          Stats
        </Text>
        <Text style={{ position: "absolute", left: 18, top: 46, fontFamily: Pixelify.regular, fontSize: 8.5, letterSpacing: 1.5, color: V2.body }}>
          WEEKLY AVERAGE
        </Text>

        {/* 3 Weekly Average Tiles */}
        <View style={{ position: "absolute", left: 12, top: 62, width: 276, height: 66 }}>
          {statTiles.map((tile) => (
            <Animated.View
              key={tile.label}
              style={[
                {
                  position: "absolute",
                  left: tile.left,
                  top: 0,
                  width: 84,
                  height: 66,
                  backgroundColor: "#FFFFFF",
                  borderRadius: 14,
                  paddingVertical: 8,
                  paddingHorizontal: 9,
                  shadowColor: "#111827",
                  shadowOffset: { width: 0, height: 1 },
                  shadowOpacity: 0.06,
                  shadowRadius: 3,
                  elevation: 1,
                },
                tile.style,
              ]}
            >
              <View style={{ width: 22, height: 22, borderRadius: 7, backgroundColor: tile.bg, alignItems: "center", justifyContent: "center" }}>
                <Ionicons name={tile.icon} size={13} color={tile.color} />
              </View>
              <Text style={{ fontFamily: Pixelify.bold, fontSize: 12.5, color: V2.ink, marginTop: 5 }}>
                {tile.val}
              </Text>
              <Text style={{ fontFamily: Pixelify.regular, fontSize: 8.5, color: V2.body, marginTop: 1 }}>
                {tile.label}
              </Text>
            </Animated.View>
          ))}
        </View>

        {/* Calendar header row */}
        <View style={{ position: "absolute", left: 12, right: 12, top: 142, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
            <Text style={{ fontFamily: Pixelify.regular, fontSize: 8, letterSpacing: 1.2, color: V2.body }}>
              CALENDAR
            </Text>
            <View style={{ height: 18, paddingHorizontal: 5, borderRadius: 6, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: V2.border, flexDirection: "row", alignItems: "center", gap: 2 }}>
              <Text style={{ fontFamily: Pixelify.bold, fontSize: 8, color: V2.greenDark }}>MONTH</Text>
              <Ionicons name="chevron-down" size={8} color={V2.greenDark} />
            </View>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <View style={{ height: 19, paddingHorizontal: 7, borderRadius: 10, borderWidth: 1.5, borderColor: V2.green, justifyContent: "center" }}>
              <Text style={{ fontFamily: Pixelify.bold, fontSize: 8, color: V2.greenDark }}>Goals</Text>
            </View>
            <Text style={{ fontFamily: Pixelify.regular, fontSize: 8, color: V2.muted }}>Distance</Text>
            <Text style={{ fontFamily: Pixelify.regular, fontSize: 8, color: V2.muted }}>Work</Text>
            <Text style={{ fontFamily: Pixelify.regular, fontSize: 8, color: V2.muted }}>Steps</Text>
          </View>
        </View>

        {/* Calendar heatmap card */}
        <View
          style={{
            position: "absolute",
            left: 12,
            right: 12,
            top: 170,
            height: 166,
            backgroundColor: "#FFFFFF",
            borderRadius: 18,
            shadowColor: "#111827",
            shadowOffset: { width: 0, height: 1 },
            shadowOpacity: 0.06,
            shadowRadius: 3,
            elevation: 1,
          }}
        >
          <Text style={{ position: "absolute", left: 0, right: 0, top: 10, textAlign: "center", fontFamily: Pixelify.bold, fontSize: 10.5, color: V2.ink }}>
            November 2026
          </Text>
          <View style={{ position: "absolute", left: 37, top: 28, width: 200, height: 10 }}>
            {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => (
              <Text
                key={`${d}-${i}`}
                style={{ position: "absolute", left: i * 29, width: 24, textAlign: "center", fontFamily: Pixelify.regular, fontSize: 7.5, color: V2.muted }}
              >
                {d}
              </Text>
            ))}
          </View>
          <View style={{ position: "absolute", left: 37, top: 41, width: 200, height: 114 }}>
            {HEATMAP_CELLS.map((cell, idx) => (
              <AnimatedHeatCell key={idx} cell={cell} progress={p} />
            ))}
          </View>
        </View>
      </View>

      {/* Initial Map view */}
      <Animated.View pointerEvents="none" style={[{ position: "absolute", inset: 0, zIndex: 4 }, mapOutStyle]}>
        <MiniMapBackdrop />
      </Animated.View>

      <MiniTabBar targetTab="stats" switchedOpacity={tabInOpacity} mapOpacity={tabOutOpacity} />
      <FingerDot style={fingerStyle} />
    </ShowcaseCard>
  );
});

// ─── SCREEN 9: WHAT SHOULD LUA CALL YOU? ──────────────────────────────────────

export const NameStage = memo(function NameStage({
  greeting,
  scale = 1,
  active,
}: {
  greeting: string;
  scale?: number;
  active: boolean;
}) {
  const reduced = useReducedMotion();
  const floatY = useSharedValue(0);

  useEffect(() => {
    if (!active || reduced) {
      floatY.value = 0;
      return;
    }
    floatY.value = withRepeat(
      withSequence(
        withTiming(-10, { duration: 1200, easing: Easing.inOut(Easing.ease) }),
        withTiming(0, { duration: 1200, easing: Easing.inOut(Easing.ease) }),
      ),
      -1,
      false,
    );
  }, [active, reduced, floatY]);

  const floatStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: floatY.value }],
  }));

  return (
    <View style={{ width: 390 * scale, height: 300 * scale, alignItems: "center", justifyContent: "center" }}>
      <View style={{ width: 390, height: 300, transform: [{ scale }] }}>
        <SoftRadialGlow width={260} height={260} active={active} style={{ position: "absolute", left: 65, top: 22 }} />

        <Animated.View style={[{ position: "absolute", left: 121, top: 44 }, floatStyle]}>
          <LuaSprite size="L" row={0} cycleMs={900} active={active} />
        </Animated.View>

        <View
          style={{
            position: "absolute",
            left: 135,
            top: 266,
            width: 120,
            height: 12,
            borderRadius: 6,
            backgroundColor: "rgba(22, 101, 52, 0.12)",
          }}
        />

        <View style={{ position: "absolute", left: 0, right: 0, top: 2, alignItems: "center" }}>
          <View
            style={{
              paddingHorizontal: 14,
              paddingVertical: 6,
              borderRadius: 14,
              backgroundColor: "#FFFFFF",
              shadowColor: "#111827",
              shadowOffset: { width: 0, height: 2 },
              shadowOpacity: 0.08,
              shadowRadius: 8,
              elevation: 3,
            }}
          >
            <Text style={{ fontFamily: Pixelify.bold, fontSize: 15, color: V2.greenDark }}>
              {greeting}
            </Text>
          </View>
        </View>
      </View>
    </View>
  );
});

// ─── SCREEN 10: LET LUA WALK WITH YOU (PERMISSIONS STAGE) ─────────────────────

export const PermissionsStage = memo(function PermissionsStage({
  scale = 1,
  active,
}: {
  scale?: number;
  active: boolean;
}) {
  const reduced = useReducedMotion();
  const floatA = useSharedValue(0);
  const floatB = useSharedValue(0);

  useEffect(() => {
    if (!active || reduced) {
      floatA.value = 0;
      floatB.value = 0;
      return;
    }
    floatA.value = withRepeat(
      withSequence(
        withTiming(-10, { duration: 1200, easing: Easing.inOut(Easing.ease) }),
        withTiming(0, { duration: 1200, easing: Easing.inOut(Easing.ease) }),
      ),
      -1,
      false,
    );
    floatB.value = withDelay(
      800,
      withRepeat(
        withSequence(
          withTiming(-10, { duration: 1200, easing: Easing.inOut(Easing.ease) }),
          withTiming(0, { duration: 1200, easing: Easing.inOut(Easing.ease) }),
        ),
        -1,
        false,
      ),
    );
  }, [active, reduced, floatA, floatB]);

  const floatAStyle = useAnimatedStyle(() => ({ transform: [{ translateY: floatA.value }] }));
  const floatBStyle = useAnimatedStyle(() => ({ transform: [{ translateY: floatB.value }] }));

  return (
    <View style={{ width: 390 * scale, height: 286 * scale, alignItems: "center", justifyContent: "center" }}>
      <View style={{ width: 390, height: 286, transform: [{ scale }] }}>
        <SoftRadialGlow width={260} height={260} active={active} style={{ position: "absolute", left: 65, top: 14 }} />

        <Animated.View style={[{ position: "absolute", left: 121, top: 34 }, floatAStyle]}>
          <LuaSprite size="L" row={0} cycleMs={900} active={active} />
        </Animated.View>

        <View
          style={{
            position: "absolute",
            left: 135,
            top: 256,
            width: 120,
            height: 12,
            borderRadius: 6,
            backgroundColor: "rgba(22, 101, 52, 0.12)",
          }}
        />

        {/* Floating Location badge */}
        <Animated.View
          style={[
            {
              position: "absolute",
              left: 52,
              top: 56,
              width: 52,
              height: 52,
              borderRadius: 26,
              backgroundColor: "#FFFFFF",
              alignItems: "center",
              justifyContent: "center",
              shadowColor: "#111827",
              shadowOffset: { width: 0, height: 4 },
              shadowOpacity: 0.08,
              shadowRadius: 12,
              elevation: 4,
            },
            floatAStyle,
          ]}
        >
          <Ionicons name="location-outline" size={22} color={V2.green} />
        </Animated.View>

        {/* Floating Motion badge */}
        <Animated.View
          style={[
            {
              position: "absolute",
              left: 286,
              top: 136,
              width: 52,
              height: 52,
              borderRadius: 26,
              backgroundColor: "#FFFFFF",
              alignItems: "center",
              justifyContent: "center",
              shadowColor: "#111827",
              shadowOffset: { width: 0, height: 4 },
              shadowOpacity: 0.08,
              shadowRadius: 12,
              elevation: 4,
            },
            floatBStyle,
          ]}
        >
          <Ionicons name="walk-outline" size={22} color={V2.green} />
        </Animated.View>
      </View>
    </View>
  );
});
