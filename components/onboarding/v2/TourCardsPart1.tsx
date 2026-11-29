import { Ionicons } from "@expo/vector-icons";
import { Canvas, createPicture, Picture, Skia } from "@shopify/react-native-skia";
import { memo, useEffect } from "react";
import { Text, View } from "react-native";
import Animated, {
  Easing,
  interpolateColor,
  useAnimatedStyle,
  useDerivedValue,
  useFrameCallback,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";

import {
  BEANIE_RECTS,
  DIRT_BODY_RECTS,
  DIRT_HEAD_RECTS,
  DUST_PUFF_RECTS,
  FingerDot,
  LuaSprite,
  MiniMapBackdrop,
  MiniTabBar,
  PixelArtCanvas,
  sampleKeyframes,
  SHADES_RECTS,
  SHORTS_RECTS,
  ShowcaseCard,
  SoftRadialGlow,
  SparkleStar,
  useLoopProgress,
  V2,
} from "@/components/onboarding/v2/shared";
import { Pixelify } from "@/constants/fonts";
import { MONETIZATION_ENABLED } from "@/constants/monetization";

// ─── SCREEN 1: MEET LUA ───────────────────────────────────────────────────────

export const MeetLuaStage = memo(function MeetLuaStage({
  bubbleText,
  scale = 1,
  active,
}: {
  bubbleText: string;
  scale?: number;
  active: boolean;
}) {
  const reduced = useReducedMotion();
  const floatY = useSharedValue(0);
  const bubbleProg = useLoopProgress(4000, active, 0.5);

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

  const bubbleStyle = useAnimatedStyle(() => {
    const t = bubbleProg.value;
    const opacity = sampleKeyframes(t, [
      [0, 0],
      [0.08, 0],
      [0.14, 1],
      [0.82, 1],
      [0.9, 0],
      [1, 0],
    ]);
    const sc = sampleKeyframes(t, [
      [0, 0.6],
      [0.08, 0.6],
      [0.14, 1],
      [0.82, 1],
      [0.9, 0.8],
      [1, 0.8],
    ]);
    return {
      opacity,
      transform: [{ scale: sc }],
    };
  });

  return (
    <View
      style={{
        width: 390 * scale,
        height: 330 * scale,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <View style={{ width: 390, height: 330, transform: [{ scale }] }}>
        <SoftRadialGlow
          width={280}
          height={280}
          active={active}
          style={{ position: "absolute", left: 55, top: 24 }}
        />

        <Animated.View style={[{ position: "absolute", left: 121, top: 58 }, floatStyle]}>
          <LuaSprite size="L" row={0} cycleMs={900} active={active} />
        </Animated.View>

        <View
          style={{
            position: "absolute",
            left: 135,
            top: 282,
            width: 120,
            height: 12,
            borderRadius: 6,
            backgroundColor: "rgba(22, 101, 52, 0.12)",
          }}
        />

        <Animated.View
          style={[
            {
              position: "absolute",
              left: 214,
              top: 14,
              paddingHorizontal: 14,
              paddingVertical: 9,
              borderTopLeftRadius: 16,
              borderTopRightRadius: 16,
              borderBottomRightRadius: 16,
              borderBottomLeftRadius: 4,
              backgroundColor: "#FFFFFF",
              shadowColor: "#111827",
              shadowOffset: { width: 0, height: 6 },
              shadowOpacity: 0.1,
              shadowRadius: 14,
              elevation: 5,
            },
            bubbleStyle,
          ]}
        >
          <Text style={{ fontFamily: Pixelify.semibold, fontSize: 15, color: V2.greenDark }}>
            {bubbleText}
          </Text>
        </Animated.View>

        <SparkleStar size={18} delayMs={0} active={active} style={{ position: "absolute", left: 62, top: 76 }} />
        <SparkleStar size={14} delayMs={700} active={active} style={{ position: "absolute", left: 318, top: 104 }} />
        <SparkleStar size={20} delayMs={1200} active={active} style={{ position: "absolute", left: 300, top: 246 }} />
        <SparkleStar size={12} delayMs={400} active={active} style={{ position: "absolute", left: 70, top: 234 }} />
      </View>
    </View>
  );
});

// ─── SCREEN 2: STEP 1 · ADD A GOAL ────────────────────────────────────────────

const SCHEDULE_DAYS = [
  { d: "M", n: "23", dot: false, active: false },
  { d: "T", n: "24", dot: true, active: false },
  { d: "W", n: "25", dot: false, active: true },
  { d: "T", n: "26", dot: true, active: false },
  { d: "F", n: "27", dot: true, active: false },
  { d: "S", n: "28", dot: false, active: false },
  { d: "S", n: "29", dot: false, active: false },
];

export const AddGoalCard = memo(function AddGoalCard({
  scale,
  active,
}: {
  scale: number;
  active: boolean;
}) {
  // 7.0s loop, reduced motion shows filled New Goal sheet cleanly (0.60)
  const p = useLoopProgress(7000, active, 0.6);

  const mapOutOpacity = useDerivedValue(() =>
    sampleKeyframes(p.value, [[0, 1], [0.09, 1], [0.13, 0], [0.93, 0], [0.98, 1], [1, 1]]),
  );
  const tabInOpacity = useDerivedValue(() =>
    sampleKeyframes(p.value, [[0, 0], [0.09, 0], [0.12, 1], [0.93, 1], [0.98, 0], [1, 0]]),
  );
  const tabOutOpacity = useDerivedValue(() =>
    sampleKeyframes(p.value, [[0, 1], [0.09, 1], [0.12, 0], [0.93, 0], [0.98, 1], [1, 1]]),
  );

  const mapOutStyle = useAnimatedStyle(() => ({ opacity: mapOutOpacity.value }));
  const fabStyle = useAnimatedStyle(() => ({
    transform: [
      {
        scale: sampleKeyframes(p.value, [
          [0, 1], [0.21, 1], [0.24, 0.86], [0.27, 1], [1, 1],
        ]),
      },
    ],
  }));
  const scrimStyle = useAnimatedStyle(() => ({
    opacity: sampleKeyframes(p.value, [
      [0, 0], [0.29, 0], [0.35, 1], [0.71, 1], [0.77, 0], [1, 0],
    ]),
  }));
  const sheetStyle = useAnimatedStyle(() => ({
    transform: [
      {
        translateY: sampleKeyframes(p.value, [
          [0, 296], [0.29, 296], [0.36, 0], [0.71, 0], [0.77, 296], [1, 296],
        ]),
      },
    ],
  }));
  const ph1Style = useAnimatedStyle(() => ({ opacity: p.value < 0.402 ? 1 : 0 }));
  const type1Style = useAnimatedStyle(() => ({
    width: sampleKeyframes(p.value, [[0, 0], [0.4, 0], [0.46, 80], [1, 80]]),
  }));
  const ph2Style = useAnimatedStyle(() => ({ opacity: p.value < 0.485 ? 1 : 0 }));
  const pop2Style = useAnimatedStyle(() => ({
    opacity: sampleKeyframes(p.value, [[0, 0], [0.48, 0], [0.51, 1], [1, 1]]),
    transform: [{ translateY: sampleKeyframes(p.value, [[0, 4], [0.48, 4], [0.51, 0], [1, 0]]) }],
  }));
  const ph3Style = useAnimatedStyle(() => ({ opacity: p.value < 0.522 ? 1 : 0 }));
  const type3Style = useAnimatedStyle(() => ({
    width: sampleKeyframes(p.value, [[0, 0], [0.52, 0], [0.57, 130], [1, 130]]),
  }));
  const ckPopStyle = useAnimatedStyle(() => ({
    transform: [
      {
        scale: sampleKeyframes(p.value, [
          [0, 0], [0.57, 0], [0.6, 1.25], [0.62, 1], [1, 1],
        ]),
      },
    ],
  }));
  const btnPressStyle = useAnimatedStyle(() => ({
    transform: [
      { scale: sampleKeyframes(p.value, [[0, 1], [0.62, 1], [0.645, 0.94], [0.67, 1], [1, 1]]) },
    ],
  }));
  const emptyStyle = useAnimatedStyle(() => ({
    opacity: sampleKeyframes(p.value, [[0, 1], [0.77, 1], [0.79, 0], [0.93, 0], [0.98, 1], [1, 1]]),
  }));
  const goalInStyle = useAnimatedStyle(() => ({
    opacity: sampleKeyframes(p.value, [[0, 0], [0.77, 0], [0.81, 1], [0.93, 1], [0.98, 0], [1, 0]]),
    transform: [
      { translateY: sampleKeyframes(p.value, [[0, 10], [0.77, 10], [0.81, 0], [1, 0]]) },
    ],
  }));
  const fingerStyle = useAnimatedStyle(() => {
    const t = p.value;
    const opacity = sampleKeyframes(t, [
      [0, 0], [0.04, 1], [0.26, 1], [0.3, 0],
      [0.57, 0], [0.6, 1], [0.67, 1], [0.71, 0], [1, 0],
    ]);
    const tx = sampleKeyframes(t, [
      [0, 75], [0.11, 75], [0.19, 250], [0.3, 250], [0.57, 135], [1, 135],
    ]);
    const ty = sampleKeyframes(t, [
      [0, 359], [0.11, 359], [0.19, 298], [0.3, 298], [0.57, 355], [1, 355],
    ]);
    const sc = sampleKeyframes(t, [
      [0, 1], [0.04, 1], [0.08, 0.78], [0.11, 1],
      [0.19, 1], [0.23, 0.78], [0.26, 1],
      [0.6, 1], [0.64, 0.78], [0.67, 1], [1, 1],
    ]);
    return { opacity, transform: [{ translateX: tx }, { translateY: ty }, { scale: sc }] };
  });

  return (
    <ShowcaseCard scale={scale} backgroundColor={V2.cardBg} active={active}>
      {/* Schedule tab content */}
      <View style={{ position: "absolute", left: 16, top: 16, right: 16 }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" }}>
          <View>
            <Text style={{ fontFamily: Pixelify.bold, fontSize: 22, color: V2.ink }}>Schedule</Text>
            <Text style={{ fontFamily: Pixelify.regular, fontSize: 10, color: V2.body, marginTop: 2 }}>
              Wednesday, November 25
            </Text>
          </View>
          <View style={{ width: 34, height: 40, overflow: "hidden", alignItems: "center" }}>
            <LuaSprite
              size="XS"
              row={0}
              animate={false}
              active={active}
              style={{ transform: [{ scale: 0.78 }], marginTop: -4 }}
            />
          </View>
        </View>

        <View
          style={{
            marginTop: 12,
            backgroundColor: "#FFFFFF",
            borderRadius: 16,
            paddingTop: 10,
            paddingBottom: 8,
            paddingHorizontal: 6,
            shadowColor: "#111827",
            shadowOffset: { width: 0, height: 1 },
            shadowOpacity: 0.06,
            shadowRadius: 3,
            elevation: 1,
          }}
        >
          <Text style={{ fontFamily: Pixelify.bold, fontSize: 11, color: V2.ink, textAlign: "center", marginBottom: 8 }}>
            November 2026
          </Text>
          <View style={{ flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 4 }}>
            {SCHEDULE_DAYS.map((day) => (
              <View key={day.n} style={{ alignItems: "center", gap: 5, width: 30 }}>
                <Text style={{ fontFamily: Pixelify.regular, fontSize: 8.5, color: V2.muted }}>{day.d}</Text>
                <View
                  style={{
                    width: 26,
                    height: 26,
                    borderRadius: 8,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: day.active ? V2.green : "transparent",
                  }}
                >
                  <Text
                    style={{
                      fontFamily: Pixelify.semibold,
                      fontSize: 11,
                      color: day.active ? "#FFFFFF" : "#374151",
                    }}
                  >
                    {day.n}
                  </Text>
                </View>
                <View
                  style={{
                    width: day.dot ? 10 : 0,
                    height: 2,
                    borderRadius: 1,
                    backgroundColor: "#22C55E",
                  }}
                />
              </View>
            ))}
          </View>
        </View>

        <Text
          style={{
            marginTop: 14,
            fontFamily: Pixelify.regular,
            fontSize: 8.5,
            letterSpacing: 1.5,
            color: V2.body,
          }}
        >
          GOALS · TODAY
        </Text>

        <View
          style={{
            marginTop: 8,
            height: 64,
            backgroundColor: "#FFFFFF",
            borderRadius: 14,
            shadowColor: "#111827",
            shadowOffset: { width: 0, height: 1 },
            shadowOpacity: 0.06,
            shadowRadius: 3,
            elevation: 1,
          }}
        >
          <Animated.View
            style={[
              { position: "absolute", inset: 0, alignItems: "center", justifyContent: "center" },
              emptyStyle,
            ]}
          >
            <Text style={{ fontFamily: Pixelify.regular, fontSize: 10.5, color: V2.muted }}>
              No goals yet. Tap + to add one.
            </Text>
          </Animated.View>

          <Animated.View
            style={[
              {
                position: "absolute",
                inset: 0,
                flexDirection: "row",
                alignItems: "center",
                gap: 10,
                paddingHorizontal: 12,
              },
              goalInStyle,
            ]}
          >
            <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: "#D1D5DB" }} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontFamily: Pixelify.bold, fontSize: 12.5, color: V2.ink }}>Study</Text>
              <Text style={{ fontFamily: Pixelify.regular, fontSize: 9.5, color: V2.body, marginTop: 2 }}>
                6:30 PM · Library Hill
              </Text>
            </View>
            <Text style={{ fontFamily: Pixelify.regular, fontSize: 9, color: V2.body }}>Not reached</Text>
          </Animated.View>
        </View>
      </View>

      {/* Floating + FAB */}
      <Animated.View
        style={[
          {
            position: "absolute",
            right: 14,
            bottom: 66,
            width: 42,
            height: 42,
            borderRadius: 21,
            backgroundColor: V2.green,
            alignItems: "center",
            justifyContent: "center",
            shadowColor: V2.green,
            shadowOffset: { width: 0, height: 6 },
            shadowOpacity: 0.35,
            shadowRadius: 12,
            elevation: 5,
            zIndex: 3,
          },
          fabStyle,
        ]}
      >
        <Ionicons name="add" size={22} color="#FFFFFF" />
      </Animated.View>

      {/* Initial Map view that fades out when Schedule is tapped */}
      <Animated.View
        pointerEvents="none"
        style={[{ position: "absolute", inset: 0, zIndex: 4 }, mapOutStyle]}
      >
        <MiniMapBackdrop />
      </Animated.View>

      <MiniTabBar
        targetTab="schedule"
        switchedOpacity={tabInOpacity}
        mapOpacity={tabOutOpacity}
      />

      {/* Dark scrim + New Goal Bottom Sheet */}
      <Animated.View
        pointerEvents="none"
        style={[
          { position: "absolute", inset: 0, backgroundColor: "rgba(17,24,39,0.28)", zIndex: 8 },
          scrimStyle,
        ]}
      />
      <Animated.View
        style={[
          {
            position: "absolute",
            left: 0,
            right: 0,
            bottom: 0,
            height: 282,
            backgroundColor: "#FFFFFF",
            borderTopLeftRadius: 22,
            borderTopRightRadius: 22,
            zIndex: 9,
            shadowColor: "#111827",
            shadowOffset: { width: 0, height: -6 },
            shadowOpacity: 0.12,
            shadowRadius: 18,
            elevation: 10,
          },
          sheetStyle,
        ]}
      >
        <View
          style={{
            position: "absolute",
            left: 132,
            top: 8,
            width: 36,
            height: 4,
            borderRadius: 2,
            backgroundColor: V2.border,
          }}
        />
        <View
          style={{
            position: "absolute",
            left: 16,
            right: 16,
            top: 20,
            flexDirection: "row",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <Text style={{ fontFamily: Pixelify.bold, fontSize: 14, color: V2.ink }}>New goal</Text>
          <Ionicons name="close" size={14} color={V2.body} />
        </View>

        {/* Category pills */}
        <View style={{ position: "absolute", left: 16, top: 46, flexDirection: "row", gap: 6 }}>
          {["Work", "Meal", "Social", "Walk"].map((cat, idx) => (
            <View
              key={cat}
              style={{
                height: 20,
                paddingHorizontal: 9,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: idx === 0 ? V2.green : V2.border,
                backgroundColor: idx === 0 ? V2.greenMint : "#FFFFFF",
                justifyContent: "center",
              }}
            >
              <Text
                style={{
                  fontFamily: Pixelify.regular,
                  fontSize: 9,
                  color: idx === 0 ? V2.greenDark : "#4B5563",
                }}
              >
                {cat}
              </Text>
            </View>
          ))}
        </View>

        {/* Title field */}
        <View style={{ position: "absolute", left: 16, top: 74, width: 268 }}>
          <Text style={{ fontFamily: Pixelify.regular, fontSize: 8.5, color: V2.body, marginBottom: 4 }}>Title</Text>
          <View
            style={{
              height: 30,
              borderRadius: 9,
              backgroundColor: "#F9FAFB",
              borderWidth: 1,
              borderColor: V2.border,
              justifyContent: "center",
              paddingHorizontal: 9,
            }}
          >
            <Animated.Text
              style={[{ position: "absolute", left: 9, fontFamily: Pixelify.regular, fontSize: 11, color: V2.muted }, ph1Style]}
            >
              Add a title
            </Animated.Text>
            <Animated.View style={[{ overflow: "hidden" }, type1Style]}>
              <Text numberOfLines={1} style={{ fontFamily: Pixelify.semibold, fontSize: 11, color: V2.ink, width: 80 }}>
                Study
              </Text>
            </Animated.View>
          </View>
        </View>

        {/* Date & Time row */}
        <View style={{ position: "absolute", left: 16, top: 126, width: 128 }}>
          <Text style={{ fontFamily: Pixelify.regular, fontSize: 8.5, color: V2.body, marginBottom: 4 }}>Date</Text>
          <View
            style={{
              height: 30,
              borderRadius: 9,
              backgroundColor: "#F9FAFB",
              borderWidth: 1,
              borderColor: V2.border,
              justifyContent: "center",
              paddingHorizontal: 9,
            }}
          >
            <Text style={{ fontFamily: Pixelify.semibold, fontSize: 11, color: V2.ink }}>Wed, Nov 25</Text>
          </View>
        </View>

        <View style={{ position: "absolute", left: 156, top: 126, width: 128 }}>
          <Text style={{ fontFamily: Pixelify.regular, fontSize: 8.5, color: V2.body, marginBottom: 4 }}>Time</Text>
          <View
            style={{
              height: 30,
              borderRadius: 9,
              backgroundColor: "#F9FAFB",
              borderWidth: 1,
              borderColor: V2.border,
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              paddingHorizontal: 9,
            }}
          >
            <Ionicons name="time-outline" size={12} color={V2.body} />
            <View style={{ flex: 1, height: 14, justifyContent: "center" }}>
              <Animated.Text
                style={[{ position: "absolute", left: 0, fontFamily: Pixelify.regular, fontSize: 11, color: V2.muted }, ph2Style]}
              >
                Choose
              </Animated.Text>
              <Animated.Text
                style={[{ position: "absolute", left: 0, fontFamily: Pixelify.semibold, fontSize: 11, color: V2.ink }, pop2Style]}
              >
                6:30 PM
              </Animated.Text>
            </View>
          </View>
        </View>

        {/* Location field */}
        <View style={{ position: "absolute", left: 16, top: 178, width: 268 }}>
          <Text style={{ fontFamily: Pixelify.regular, fontSize: 8.5, color: V2.body, marginBottom: 4 }}>Location</Text>
          <View
            style={{
              height: 30,
              borderRadius: 9,
              backgroundColor: "#F9FAFB",
              borderWidth: 1,
              borderColor: V2.border,
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              paddingHorizontal: 9,
            }}
          >
            <Ionicons name="location-outline" size={13} color={V2.green} />
            <View style={{ flex: 1, height: 14, justifyContent: "center" }}>
              <Animated.Text
                style={[{ position: "absolute", left: 0, fontFamily: Pixelify.regular, fontSize: 11, color: V2.muted }, ph3Style]}
              >
                Search any place...
              </Animated.Text>
              <Animated.View style={[{ overflow: "hidden" }, type3Style]}>
                <Text numberOfLines={1} style={{ fontFamily: Pixelify.semibold, fontSize: 11, color: V2.ink, width: 130 }}>
                  Library Hill
                </Text>
              </Animated.View>
            </View>
          </View>
          <Animated.View
            style={[
              {
                position: "absolute",
                right: 8,
                top: 23,
                width: 16,
                height: 16,
                borderRadius: 8,
                backgroundColor: V2.green,
                alignItems: "center",
                justifyContent: "center",
              },
              ckPopStyle,
            ]}
          >
            <Ionicons name="checkmark" size={11} color="#FFFFFF" />
          </Animated.View>
        </View>

        <Animated.View
          style={[
            {
              position: "absolute",
              left: 16,
              right: 16,
              top: 234,
              height: 36,
              borderRadius: 12,
              backgroundColor: V2.green,
              alignItems: "center",
              justifyContent: "center",
            },
            btnPressStyle,
          ]}
        >
          <Text style={{ fontFamily: Pixelify.bold, fontSize: 12, color: "#FFFFFF" }}>
            Add to schedule
          </Text>
        </Animated.View>
      </Animated.View>

      <FingerDot style={fingerStyle} />
    </ShowcaseCard>
  );
});

// ─── SCREEN 3: STEP 2 · WALK THERE WITH LUA ───────────────────────────────────

export const WalkWithLuaCard = memo(function WalkWithLuaCard({
  scale,
  active,
}: {
  scale: number;
  active: boolean;
}) {
  // 6.5s loop, reduced motion shows Lua arrived at pin (0.84)
  const p = useLoopProgress(6500, active, 0.84);

  // Path: (50, 272) -> (150, 272) [100px] -> (150, 172) [100px] -> (224, 172) [74px], total = 274px
  const pathDist = useDerivedValue(() => {
    const t = p.value;
    if (t <= 0.05) return 0;
    if (t >= 0.7) return t >= 0.98 ? 0 : 274;
    return ((t - 0.05) / 0.65) * 274;
  });

  const walkerRow = useDerivedValue<number>(() => {
    const t = p.value;
    if (t < 0.05 || t >= 0.7) return 0; // idle front
    if (t < 0.287) return 1; // walking right
    if (t < 0.524) return 2; // walking away (up)
    return 1; // walking right
  });

  const mapPicture = useDerivedValue(() => {
    const dist = pathDist.value;
    const t = p.value;
    const trailOpacity = t >= 0.97 ? 0 : sampleKeyframes(t, [[0, 1], [0.92, 1], [0.97, 0], [1, 0]]);

    return createPicture(
      (canvas) => {
        "worklet";
        const paint = Skia.Paint();
        paint.setAntiAlias(true);
        paint.setColor(Skia.Color("#F1F2EF"));
        canvas.drawRect(Skia.XYWHRect(0, 0, 300, 400), paint);

        paint.setColor(Skia.Color("#D6F0DE"));
        canvas.drawRRect(Skia.RRectXY(Skia.XYWHRect(62, 186, 76, 74), 14, 14), paint);
        canvas.drawRRect(Skia.RRectXY(Skia.XYWHRect(164, 64, 64, 94), 14, 14), paint);

        paint.setColor(Skia.Color("#D3E7F5"));
        canvas.drawOval(Skia.XYWHRect(236, 270, 80, 60), paint);

        const casing = Skia.Paint();
        casing.setStyle(1);
        casing.setStrokeWidth(13);
        casing.setColor(Skia.Color("#E2E4DF"));

        const road = Skia.Paint();
        road.setStyle(1);
        road.setStrokeWidth(10);
        road.setColor(Skia.Color("#FFFFFF"));

        const roads = Skia.Path.Make();
        roads.moveTo(0, 272); roads.lineTo(300, 272);
        roads.moveTo(0, 172); roads.lineTo(300, 172);
        roads.moveTo(0, 52); roads.lineTo(300, 52);
        roads.moveTo(50, 0); roads.lineTo(50, 400);
        roads.moveTo(150, 0); roads.lineTo(150, 400);
        roads.moveTo(246, 0); roads.lineTo(246, 400);
        canvas.drawPath(roads, casing);
        canvas.drawPath(roads, road);

        // Dotted preview route
        const dotPaint = Skia.Paint();
        dotPaint.setAntiAlias(true);
        dotPaint.setColor(Skia.Color("#16A34A"));
        dotPaint.setAlphaf(0.75);
        for (let d = 0; d <= 274; d += 8) {
          let x = 50;
          let y = 272;
          if (d <= 100) {
            x = 50 + d;
          } else if (d <= 200) {
            x = 150;
            y = 272 - (d - 100);
          } else {
            x = 150 + (d - 200);
            y = 172;
          }
          canvas.drawCircle(x, y, 1.8, dotPaint);
        }

        // Solid green walked trail
        if (dist > 0.5 && trailOpacity > 0.01) {
          const trailPaint = Skia.Paint();
          trailPaint.setAntiAlias(true);
          trailPaint.setStyle(1);
          trailPaint.setStrokeWidth(5);
          trailPaint.setStrokeCap(1);
          trailPaint.setStrokeJoin(1);
          trailPaint.setColor(Skia.Color("#22C55E"));
          trailPaint.setAlphaf(trailOpacity);

          const tp = Skia.Path.Make();
          tp.moveTo(50, 272);
          if (dist <= 100) {
            tp.lineTo(50 + dist, 272);
          } else if (dist <= 200) {
            tp.lineTo(150, 272);
            tp.lineTo(150, 272 - (dist - 100));
          } else {
            tp.lineTo(150, 272);
            tp.lineTo(150, 172);
            tp.lineTo(150 + (dist - 200), 172);
          }
          canvas.drawPath(tp, trailPaint);
        }

        // Start marker dot
        const startFill = Skia.Paint();
        startFill.setAntiAlias(true);
        startFill.setColor(Skia.Color("#FFFFFF"));
        canvas.drawCircle(50, 272, 5, startFill);
        const startStroke = Skia.Paint();
        startStroke.setAntiAlias(true);
        startStroke.setStyle(1);
        startStroke.setStrokeWidth(3);
        startStroke.setColor(Skia.Color("#16A34A"));
        canvas.drawCircle(50, 272, 5, startStroke);
      },
      { width: 300, height: 400 },
    );
  });

  const walkerStyle = useAnimatedStyle(() => {
    const d = pathDist.value;
    let x = 50;
    let y = 272;
    if (d <= 100) {
      x = 50 + d;
    } else if (d <= 200) {
      x = 150;
      y = 272 - (d - 100);
    } else {
      x = 150 + (d - 200);
      y = 172;
    }
    const opacity = sampleKeyframes(p.value, [[0, 1], [0.92, 1], [0.97, 0], [1, 0]]);
    return {
      opacity,
      transform: [{ translateX: x - 19 }, { translateY: y - 56 }],
    };
  });

  const pinStyle = useAnimatedStyle(() => {
    const t = p.value;
    const ty = sampleKeyframes(t, [
      [0, 0], [0.72, 0], [0.75, -8], [0.78, 0], [0.805, -3], [0.83, 0], [1, 0],
    ]);
    const sc = sampleKeyframes(t, [
      [0, 1], [0.72, 1], [0.75, 1.08], [0.78, 1], [1, 1],
    ]);
    return { transform: [{ translateY: ty }, { scale: sc }] };
  });

  const reachTagStyle = useAnimatedStyle(() => ({
    opacity: sampleKeyframes(p.value, [[0, 0], [0.73, 0], [0.77, 1], [0.93, 1], [0.97, 0], [1, 0]]),
    transform: [
      { translateY: sampleKeyframes(p.value, [[0, 6], [0.73, 6], [0.77, 0], [1, 0]]) },
      { scale: sampleKeyframes(p.value, [[0, 0.8], [0.73, 0.8], [0.77, 1], [1, 1]]) },
    ],
  }));

  const hpFillStyle = useAnimatedStyle(() => ({
    width: `${sampleKeyframes(p.value, [[0, 36], [0.1, 36], [0.72, 64], [0.94, 64], [1, 36]])}%`,
  }));

  const stAStyle = useAnimatedStyle(() => ({
    opacity: sampleKeyframes(p.value, [[0, 1], [0.71, 1], [0.73, 0], [0.94, 0], [0.97, 1], [1, 1]]),
  }));
  const stBStyle = useAnimatedStyle(() => ({
    opacity: sampleKeyframes(p.value, [[0, 0], [0.71, 0], [0.73, 1], [0.94, 1], [0.97, 0], [1, 0]]),
  }));

  return (
    <ShowcaseCard scale={scale} backgroundColor="#F1F2EF" active={active}>
      <Canvas style={{ position: "absolute", width: 300, height: 400 }} pointerEvents="none">
        <Picture picture={mapPicture} />
      </Canvas>

      {/* Destination pin */}
      <Animated.View style={[{ position: "absolute", left: 235, top: 132 }, pinStyle]}>
        <Ionicons name="location-sharp" size={34} color={V2.green} />
      </Animated.View>

      {/* Reached badge */}
      <Animated.View
        style={[
          {
            position: "absolute",
            left: 204,
            top: 100,
            height: 22,
            paddingHorizontal: 9,
            borderRadius: 11,
            backgroundColor: V2.green,
            flexDirection: "row",
            alignItems: "center",
            gap: 3,
            shadowColor: V2.green,
            shadowOffset: { width: 0, height: 4 },
            shadowOpacity: 0.3,
            shadowRadius: 8,
            elevation: 4,
          },
          reachTagStyle,
        ]}
      >
        <Ionicons name="checkmark" size={11} color="#FFFFFF" />
        <Text style={{ fontFamily: Pixelify.bold, fontSize: 10, color: "#FFFFFF" }}>Reached!</Text>
      </Animated.View>

      {/* Walking Lua */}
      <Animated.View
        style={[{ position: "absolute", left: 0, top: 0, width: 38, height: 56 }, walkerStyle]}
      >
        <View
          style={{
            position: "absolute",
            left: 7,
            bottom: -2,
            width: 24,
            height: 6,
            borderRadius: 3,
            backgroundColor: "rgba(17,24,39,0.18)",
          }}
        />
        <LuaSprite size="XS" rowSV={walkerRow} cycleMs={600} active={active} />
      </Animated.View>

      {/* Top Health Bar pill */}
      <View
        style={{
          position: "absolute",
          left: 12,
          right: 12,
          top: 12,
          height: 50,
          backgroundColor: "#FFFFFF",
          borderRadius: 16,
          paddingVertical: 9,
          paddingHorizontal: 12,
          shadowColor: "#111827",
          shadowOffset: { width: 0, height: 4 },
          shadowOpacity: 0.08,
          shadowRadius: 12,
          elevation: 3,
        }}
      >
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <Text style={{ fontFamily: Pixelify.bold, fontSize: 10.5, color: V2.ink }}>Health Bar</Text>
          <Ionicons name="heart-outline" size={12} color="#E11D48" />
        </View>
        <View
          style={{
            marginTop: 6,
            height: 12,
            borderRadius: 6,
            backgroundColor: "#F3F4F6",
            borderWidth: 1,
            borderColor: V2.border,
            overflow: "hidden",
          }}
        >
          <Animated.View
            style={[{ height: "100%", borderRadius: 6, backgroundColor: V2.greenBar }, hpFillStyle]}
          />
        </View>
      </View>

      {/* Bottom goal summary card */}
      <View
        style={{
          position: "absolute",
          left: 12,
          right: 12,
          bottom: 12,
          height: 58,
          backgroundColor: "#FFFFFF",
          borderRadius: 18,
          paddingHorizontal: 12,
          justifyContent: "center",
          shadowColor: "#111827",
          shadowOffset: { width: 0, height: 6 },
          shadowOpacity: 0.1,
          shadowRadius: 14,
          elevation: 4,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <View
            style={{
              width: 32,
              height: 32,
              borderRadius: 10,
              backgroundColor: V2.greenLight,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Ionicons name="flag-outline" size={16} color={V2.green} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontFamily: Pixelify.bold, fontSize: 12.5, color: V2.ink }}>Study</Text>
            <Text style={{ fontFamily: Pixelify.regular, fontSize: 9.5, color: V2.body, marginTop: 2 }}>
              6:30 PM · Library Hill
            </Text>
          </View>
          <View style={{ width: 64, height: 18, justifyContent: "center" }}>
            <Animated.Text
              style={[{ position: "absolute", right: 0, fontFamily: Pixelify.regular, fontSize: 9, color: V2.body }, stAStyle]}
            >
              0.4 mi away
            </Animated.Text>
            <Animated.Text
              style={[{ position: "absolute", right: 0, fontFamily: Pixelify.bold, fontSize: 9, color: V2.green }, stBStyle]}
            >
              Reached
            </Animated.Text>
          </View>
        </View>
      </View>
    </ShowcaseCard>
  );
});

// ─── SCREEN 4: STEP 3 · EARN XP & DRESS UP LUA (COMBINED) ─────────────────────

export const EarnXpAndCustomizeCard = memo(function EarnXpAndCustomizeCard({
  scale,
  active,
}: {
  scale: number;
  active: boolean;
}) {
  // 7.2s seamless loop:
  //   0.00–0.44: Goal (+50 XP) & Daily steps (+100 XP) slide in and pour the XP bar 2,850 -> 3,000 XP
  //   0.44–0.92: XP rows morph into the Wardrobe tray, Cozy Beanie drops onto Lua & toast pops up!
  // Reduced motion shows the completed unlocked state (0.72).
  const p = useLoopProgress(7200, active, 0.72);
  const reduced = useReducedMotion();
  const bobElapsed = useSharedValue(0);

  const bobCb = useFrameCallback((info) => {
    "worklet";
    const dt = Math.min(50, info.timeSincePreviousFrame ?? 16);
    bobElapsed.value = (bobElapsed.value + dt) % 900;
  }, false);

  useEffect(() => {
    bobCb.setActive(active && !reduced);
  }, [active, reduced, bobCb]);

  const bobStyle = useAnimatedStyle(() => {
    const frame = Math.floor((bobElapsed.value / 900) * 4) % 4;
    return { transform: [{ translateY: !reduced && (frame === 1 || frame === 3) ? 8 : 0 }] };
  });

  // Lua hops when crossing 3,000 XP (0.37–0.44) and gently again when the beanie lands (0.55–0.61)
  const hopStyle = useAnimatedStyle(() => ({
    transform: [
      {
        translateY: sampleKeyframes(p.value, [
          [0, 0], [0.36, 0], [0.39, -13], [0.43, 0],
          [0.54, 0], [0.57, -9], [0.6, 0], [1, 0],
        ]),
      },
    ],
  }));

  // XP bar fills 52% (2,850 XP) -> 76% (2,900 XP) -> 100% (3,000 XP)
  const xpFillStyle = useAnimatedStyle(() => ({
    width: `${sampleKeyframes(p.value, [
      [0, 52], [0.16, 52], [0.24, 76], [0.32, 76], [0.4, 100], [0.94, 100], [1, 52],
    ])}%`,
  }));

  const n1Style = useAnimatedStyle(() => ({ opacity: p.value < 0.2 || p.value >= 0.96 ? 1 : 0 }));
  const n2Style = useAnimatedStyle(() => ({ opacity: p.value >= 0.2 && p.value < 0.36 ? 1 : 0 }));
  const n3Style = useAnimatedStyle(() => ({ opacity: p.value >= 0.36 && p.value < 0.96 ? 1 : 0 }));

  const tok1Style = useAnimatedStyle(() => ({
    opacity: sampleKeyframes(p.value, [[0, 0], [0.15, 0], [0.18, 1], [0.25, 1], [0.29, 0], [1, 0]]),
    transform: [{ translateY: sampleKeyframes(p.value, [[0, 6], [0.15, 6], [0.18, 0], [0.29, -14], [1, -14]]) }],
  }));
  const tok2Style = useAnimatedStyle(() => ({
    opacity: sampleKeyframes(p.value, [[0, 0], [0.31, 0], [0.34, 1], [0.41, 1], [0.45, 0], [1, 0]]),
    transform: [{ translateY: sampleKeyframes(p.value, [[0, 6], [0.31, 6], [0.34, 0], [0.45, -14], [1, -14]]) }],
  }));

  // Phase A: XP reward rows (0.04..0.46)
  const xpRowsWrapStyle = useAnimatedStyle(() => ({
    opacity: sampleKeyframes(p.value, [[0, 1], [0.42, 1], [0.47, 0], [0.96, 0], [1, 1]]),
    transform: [{ translateY: sampleKeyframes(p.value, [[0, 0], [0.42, 0], [0.47, 12], [1, 12]]) }],
  }));
  const r1Style = useAnimatedStyle(() => ({
    opacity: sampleKeyframes(p.value, [[0, 0], [0.04, 0], [0.11, 1], [1, 1]]),
    transform: [
      { translateX: sampleKeyframes(p.value, [[0, 260], [0.04, 260], [0.11, -6], [0.14, 0], [1, 0]]) },
    ],
  }));
  const r2Style = useAnimatedStyle(() => ({
    opacity: sampleKeyframes(p.value, [[0, 0], [0.21, 0], [0.28, 1], [1, 1]]),
    transform: [
      { translateX: sampleKeyframes(p.value, [[0, 260], [0.21, 260], [0.28, -6], [0.31, 0], [1, 0]]) },
    ],
  }));

  // Phase B: Wardrobe tray glides up as the beanie unlocks (0.45..0.94)
  const wardrobeWrapStyle = useAnimatedStyle(() => ({
    opacity: sampleKeyframes(p.value, [[0, 0], [0.44, 0], [0.5, 1], [0.92, 1], [0.96, 0], [1, 0]]),
    transform: [{ translateY: sampleKeyframes(p.value, [[0, 18], [0.44, 18], [0.5, 0], [0.92, 0], [0.96, 12], [1, 12]]) }],
  }));

  // Beanie drops onto Lua's head with bounce (0.49..0.60)
  const beanieDropStyle = useAnimatedStyle(() => ({
    opacity: sampleKeyframes(p.value, [[0, 0], [0.48, 0], [0.49, 1], [0.92, 1], [0.96, 0], [1, 0]]),
    transform: [
      {
        translateY: sampleKeyframes(p.value, [
          [0, -68], [0.49, -68], [0.55, 0], [0.575, -10], [0.6, 0], [1, 0],
        ]),
      },
    ],
  }));

  // Unlock pill toast ("Unlocked Cozy Beanie!")
  const toastStyle = useAnimatedStyle(() => ({
    opacity: sampleKeyframes(p.value, [[0, 0], [0.56, 0], [0.6, 1], [0.89, 1], [0.94, 0], [1, 0]]),
    transform: [{ translateY: sampleKeyframes(p.value, [[0, 8], [0.56, 8], [0.6, 0], [1, 0]]) }],
  }));

  const beanieTileStyle = useAnimatedStyle(() => {
    const wearing = p.value >= 0.52 && p.value <= 0.94;
    return {
      borderColor: wearing ? V2.green : V2.border,
      backgroundColor: wearing ? V2.greenMint : "#FFFFFF",
      transform: [{ scale: sampleKeyframes(p.value, [[0, 1], [0.49, 1], [0.515, 0.94], [0.54, 1], [1, 1]]) }],
    };
  });

  return (
    <ShowcaseCard scale={scale} backgroundColor="#FFFFFF" active={active}>
      {/* Header */}
      <View
        style={{
          position: "absolute",
          left: 18,
          right: 18,
          top: 16,
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <Text style={{ fontFamily: Pixelify.bold, fontSize: 18, color: V2.ink }}>Customize</Text>
        {/* Mirrors the real screen: the free build has no Costume Shop. */}
        {MONETIZATION_ENABLED ? (
          <View
            style={{
              height: 24,
              paddingHorizontal: 9,
              borderRadius: 9,
              backgroundColor: "#FBBF24",
              borderWidth: 2,
              borderColor: "#4B5563",
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
            }}
          >
            <Ionicons name="lock-closed-outline" size={10} color={V2.ink} />
            <Text style={{ fontFamily: Pixelify.bold, fontSize: 9.5, color: V2.ink }}>SHOP</Text>
          </View>
        ) : null}
      </View>

      {/* Live XP bar */}
      <View
        style={{
          position: "absolute",
          left: 16,
          right: 16,
          top: 50,
          height: 28,
          borderRadius: 14,
          backgroundColor: "#F3F4F6",
          borderWidth: 1,
          borderColor: V2.border,
          overflow: "hidden",
          justifyContent: "center",
        }}
      >
        <Animated.View
          style={[
            {
              position: "absolute",
              left: 0,
              top: 0,
              bottom: 0,
              backgroundColor: V2.greenXp,
              borderTopRightRadius: 14,
              borderBottomRightRadius: 14,
            },
            xpFillStyle,
          ]}
        />
        <View style={{ position: "absolute", left: 11, width: 84, height: 15, justifyContent: "center" }}>
          <Animated.Text style={[{ position: "absolute", left: 0, fontFamily: Pixelify.bold, fontSize: 11, color: V2.greenDark }, n1Style]}>
            2,850 XP
          </Animated.Text>
          <Animated.Text style={[{ position: "absolute", left: 0, fontFamily: Pixelify.bold, fontSize: 11, color: V2.greenDark }, n2Style]}>
            2,900 XP
          </Animated.Text>
          <Animated.Text style={[{ position: "absolute", left: 0, fontFamily: Pixelify.bold, fontSize: 11, color: V2.greenDark }, n3Style]}>
            3,000 XP
          </Animated.Text>
        </View>
        <Text style={{ position: "absolute", right: 11, fontFamily: Pixelify.regular, fontSize: 9.5, color: V2.muted }}>
          Goal: 3,000
        </Text>
      </View>

      {/* Floating +XP tokens above bar */}
      <Animated.Text style={[{ position: "absolute", left: 184, top: 34, fontFamily: Pixelify.bold, fontSize: 11.5, color: V2.green }, tok1Style]}>
        +50 XP
      </Animated.Text>
      <Animated.Text style={[{ position: "absolute", left: 214, top: 34, fontFamily: Pixelify.bold, fontSize: 11.5, color: V2.green }, tok2Style]}>
        +100 XP
      </Animated.Text>

      {/* Center Lua + Dropping Beanie */}
      <SoftRadialGlow width={164} height={164} active={active} style={{ position: "absolute", left: 68, top: 82 }} />

      <Animated.View style={[{ position: "absolute", left: 101, top: 104, width: 98, height: 140 }, hopStyle]}>
        <LuaSprite size="M" row={0} cycleMs={900} active={active} />
        <Animated.View style={[{ position: "absolute", left: -7, top: -35 }, beanieDropStyle]}>
          <Animated.View style={bobStyle}>
            <PixelArtCanvas width={112} height={49} gridW={16} gridH={7} rects={BEANIE_RECTS} />
          </Animated.View>
        </Animated.View>
      </Animated.View>

      <View
        style={{
          position: "absolute",
          left: 112,
          top: 240,
          width: 76,
          height: 9,
          borderRadius: 5,
          backgroundColor: "rgba(22, 101, 52, 0.12)",
        }}
      />

      <SparkleStar size={14} delayMs={200} active={active} style={{ position: "absolute", left: 72, top: 106 }} />
      <SparkleStar size={12} delayMs={800} active={active} style={{ position: "absolute", left: 214, top: 96 }} />
      <SparkleStar size={16} delayMs={1300} active={active} style={{ position: "absolute", left: 222, top: 186 }} />

      {/* Unlocked Toast Pill */}
      <View style={{ position: "absolute", left: 0, right: 0, top: 256, alignItems: "center" }} pointerEvents="none">
        <Animated.View
          style={[
            {
              height: 25,
              paddingLeft: 8,
              paddingRight: 11,
              borderRadius: 13,
              backgroundColor: V2.ink,
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
            },
            toastStyle,
          ]}
        >
          <PixelArtCanvas width={22} height={9.6} gridW={16} gridH={7} rects={BEANIE_RECTS} />
          <Text style={{ fontFamily: Pixelify.semibold, fontSize: 10, color: "#FFFFFF" }}>
            Unlocked Cozy Beanie!
          </Text>
        </Animated.View>
      </View>

      {/* Bottom Zone — Phase A: XP Reward Rows */}
      <Animated.View
        pointerEvents="none"
        style={[{ position: "absolute", left: 16, right: 16, top: 278, height: 110, gap: 8 }, xpRowsWrapStyle]}
      >
        <Animated.View
          style={[
            {
              height: 50,
              backgroundColor: "#FFFFFF",
              borderWidth: 1,
              borderColor: "#EEEEEE",
              borderRadius: 14,
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              paddingHorizontal: 11,
              shadowColor: "#111827",
              shadowOffset: { width: 0, height: 2 },
              shadowOpacity: 0.04,
              shadowRadius: 5,
              elevation: 1,
            },
            r1Style,
          ]}
        >
          <View style={{ width: 30, height: 30, borderRadius: 9, backgroundColor: V2.greenLight, alignItems: "center", justifyContent: "center" }}>
            <Ionicons name="flag-outline" size={15} color={V2.green} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontFamily: Pixelify.bold, fontSize: 11.5, color: V2.ink }}>Goal reached</Text>
            <Text style={{ fontFamily: Pixelify.regular, fontSize: 9, color: V2.body, marginTop: 1 }}>
              Study · Library Hill
            </Text>
          </View>
          <Text style={{ fontFamily: Pixelify.bold, fontSize: 12.5, color: V2.green }}>+50 XP</Text>
        </Animated.View>

        <Animated.View
          style={[
            {
              height: 50,
              backgroundColor: "#FFFFFF",
              borderWidth: 1,
              borderColor: "#EEEEEE",
              borderRadius: 14,
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              paddingHorizontal: 11,
              shadowColor: "#111827",
              shadowOffset: { width: 0, height: 2 },
              shadowOpacity: 0.04,
              shadowRadius: 5,
              elevation: 1,
            },
            r2Style,
          ]}
        >
          <View style={{ width: 30, height: 30, borderRadius: 9, backgroundColor: "#FFEDD5", alignItems: "center", justifyContent: "center" }}>
            <Ionicons name="walk-outline" size={15} color="#EA580C" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontFamily: Pixelify.bold, fontSize: 11.5, color: V2.ink }}>Daily step goal</Text>
            <Text style={{ fontFamily: Pixelify.regular, fontSize: 9, color: V2.body, marginTop: 1 }}>
              6,000 of 6,000 steps
            </Text>
          </View>
          <Text style={{ fontFamily: Pixelify.bold, fontSize: 12.5, color: V2.green }}>+100 XP</Text>
        </Animated.View>
      </Animated.View>

      {/* Bottom Zone — Phase B: Wardrobe Tray */}
      <Animated.View
        pointerEvents="none"
        style={[{ position: "absolute", left: 12, right: 12, top: 288, height: 102 }, wardrobeWrapStyle]}
      >
        <View style={{ position: "absolute", inset: 0, backgroundColor: "#F3F4F6", borderRadius: 18 }} />
        <View style={{ position: "absolute", left: 8, top: 7, right: 8, bottom: 7, flexDirection: "row", justifyContent: "space-between" }}>
          <Animated.View
            style={[
              {
                width: 82,
                height: 88,
                borderWidth: 1.5,
                borderRadius: 14,
                alignItems: "center",
                justifyContent: "flex-end",
                paddingBottom: 9,
              },
              beanieTileStyle,
            ]}
          >
            <View style={{ height: 32, alignItems: "center", justifyContent: "center" }}>
              <PixelArtCanvas width={44} height={19.25} gridW={16} gridH={7} rects={BEANIE_RECTS} />
            </View>
            <Text style={{ fontFamily: Pixelify.bold, fontSize: 9, color: V2.ink, marginTop: 5 }}>
              Cozy Beanie
            </Text>
            <Text style={{ fontFamily: Pixelify.bold, fontSize: 8.5, color: V2.green, marginTop: 1 }}>
              Wearing
            </Text>
          </Animated.View>

          <View
            style={{
              width: 82,
              height: 88,
              backgroundColor: "#FFFFFF",
              borderWidth: 1.5,
              borderColor: V2.border,
              borderRadius: 14,
              alignItems: "center",
              justifyContent: "flex-end",
              paddingBottom: 9,
            }}
          >
            <View style={{ height: 32, alignItems: "center", justifyContent: "center" }}>
              <PixelArtCanvas width={40} height={11.4} gridW={14} gridH={4} rects={SHADES_RECTS} />
            </View>
            <Text style={{ fontFamily: Pixelify.bold, fontSize: 9, color: V2.ink, marginTop: 5 }}>
              Pixel Shades
            </Text>
            <Text style={{ fontFamily: Pixelify.regular, fontSize: 8.5, color: V2.body, marginTop: 1 }}>
              Tap to wear
            </Text>
          </View>

          <View
            style={{
              width: 82,
              height: 88,
              backgroundColor: "#FFFFFF",
              borderWidth: 1.5,
              borderColor: V2.border,
              borderRadius: 14,
              alignItems: "center",
              justifyContent: "flex-end",
              paddingBottom: 9,
              opacity: 0.55,
            }}
          >
            <Ionicons name="lock-closed-outline" size={10} color={V2.muted} style={{ position: "absolute", right: 6, top: 6 }} />
            <View style={{ height: 32, alignItems: "center", justifyContent: "center" }}>
              <PixelArtCanvas width={34} height={17} gridW={12} gridH={6} rects={SHORTS_RECTS} />
            </View>
            <Text style={{ fontFamily: Pixelify.bold, fontSize: 9, color: V2.ink, marginTop: 5 }}>
              Track Shorts
            </Text>
            <Text style={{ fontFamily: Pixelify.regular, fontSize: 8.5, color: V2.body, marginTop: 1 }}>
              4,000 XP
            </Text>
          </View>
        </View>
      </Animated.View>
    </ShowcaseCard>
  );
});

// ─── SCREEN 5: STEP 4 · KEEP LUA HEALTHY ──────────────────────────────────────

export const KeepHealthyCard = memo(function KeepHealthyCard({
  scale,
  active,
}: {
  scale: number;
  active: boolean;
}) {
  // 7.5s loop, reduced motion shows healthy 96% state (0.52)
  const p = useLoopProgress(7500, active, 0.52);
  const reduced = useReducedMotion();
  const bobElapsed = useSharedValue(0);

  const bobCb = useFrameCallback((info) => {
    "worklet";
    const dt = Math.min(50, info.timeSincePreviousFrame ?? 16);
    bobElapsed.value = (bobElapsed.value + dt) % 900;
  }, false);

  useEffect(() => {
    bobCb.setActive(active && !reduced);
  }, [active, reduced, bobCb]);

  const bobStyle = useAnimatedStyle(() => {
    const frame = Math.floor((bobElapsed.value / 900) * 4) % 4;
    return { transform: [{ translateY: !reduced && (frame === 1 || frame === 3) ? 8 : 0 }] };
  });

  const sickMix = useDerivedValue(() =>
    sampleKeyframes(p.value, [
      [0, 1], [0.22, 1], [0.38, 0], [0.68, 0], [0.88, 1], [1, 1],
    ]),
  );

  const hpFillStyle = useAnimatedStyle(() => {
    const t = p.value;
    const widthPct = sampleKeyframes(t, [
      [0, 8], [0.1, 8], [0.16, 38], [0.22, 38], [0.28, 68], [0.32, 68],
      [0.38, 96], [0.66, 96], [0.74, 66.7], [0.82, 37.3], [0.9, 8], [1, 8],
    ]);
    const backgroundColor = interpolateColor(
      t,
      [0, 0.1, 0.16, 0.28, 0.38, 0.66, 0.74, 0.82, 0.9, 1],
      ["#FCA5A5", "#FCA5A5", "#FCD34D", "#BEF264", "#86EFAC", "#86EFAC", "#BEF264", "#FCD34D", "#FCA5A5", "#FCA5A5"],
    );
    return { width: `${widthPct}%`, backgroundColor };
  });

  const hpHopStyle = useAnimatedStyle(() => ({
    transform: [
      {
        translateY: sampleKeyframes(p.value, [
          [0, 0], [0.38, 0], [0.41, -14], [0.44, 0], [0.47, -6], [0.5, 0], [1, 0],
        ]),
      },
    ],
  }));

  const dirtStyle = useAnimatedStyle(() => ({
    opacity: sampleKeyframes(p.value, [[0, 1], [0.22, 1], [0.36, 0], [0.7, 0], [0.88, 1], [1, 1]]),
  }));

  const puff1Style = useAnimatedStyle(() => ({
    opacity: sampleKeyframes(p.value, [
      [0, 0], [0.06, 1], [0.14, 0], [0.86, 0], [0.92, 1], [1, 0],
    ]),
    transform: [
      {
        translateY: sampleKeyframes(p.value, [
          [0, 8], [0.06, 0], [0.14, -10], [0.15, 8], [0.86, 8], [0.92, 0], [1, -10],
        ]),
      },
    ],
  }));
  const puff2Style = useAnimatedStyle(() => ({
    opacity: sampleKeyframes(p.value, [
      [0, 0.8], [0.08, 0], [0.88, 0], [0.95, 1], [1, 0.8],
    ]),
    transform: [
      {
        translateY: sampleKeyframes(p.value, [
          [0, 2], [0.08, -12], [0.09, 8], [0.88, 8], [0.95, 0], [1, 2],
        ]),
      },
    ],
  }));

  // Discrete percentage labels matching HTML stops
  const pctStyle = (min: number, max: number, wrapHigh?: number) =>
    // eslint-disable-next-line react-hooks/rules-of-hooks
    useAnimatedStyle(() => {
      const t = p.value;
      const on = (t >= min && t < max) || (wrapHigh !== undefined && t >= wrapHigh);
      const red = t < 0.16 || t >= 0.86;
      return { opacity: on ? 1 : 0, color: red ? "#B91C1C" : V2.greenDark };
    });

  const p0Style = pctStyle(0, 0.16, 0.89);
  const p1Style = pctStyle(0.16, 0.28);
  const p2Style = pctStyle(0.28, 0.38);
  const p3Style = pctStyle(0.38, 0.7);
  const d1Style = pctStyle(0.7, 0.74);
  const d2Style = pctStyle(0.74, 0.78);
  const d3Style = pctStyle(0.78, 0.82);
  const d4Style = pctStyle(0.82, 0.86);
  const d5Style = pctStyle(0.86, 0.89);

  const tt0Style = useAnimatedStyle(() => ({ opacity: p.value <= 0.38 || p.value >= 0.9 ? 1 : 0 }));
  const tt1Style = useAnimatedStyle(() => ({ opacity: p.value > 0.38 && p.value <= 0.65 ? 1 : 0 }));
  const tt2Style = useAnimatedStyle(() => ({ opacity: p.value > 0.65 && p.value < 0.9 ? 1 : 0 }));

  const g0Style = useAnimatedStyle(() => ({ opacity: p.value <= 0.1 || p.value >= 0.66 ? 1 : 0 }));
  const g1Style = useAnimatedStyle(() => ({
    opacity: p.value > 0.1 && p.value < 0.22 ? 1 : 0,
    transform: [{ scale: sampleKeyframes(p.value, [[0.1, 1], [0.11, 1.25], [0.13, 1], [0.22, 1]]) }],
  }));
  const g2Style = useAnimatedStyle(() => ({
    opacity: p.value >= 0.22 && p.value < 0.66 ? 1 : 0,
    transform: [{ scale: sampleKeyframes(p.value, [[0.21, 1], [0.22, 1.25], [0.24, 1], [0.66, 1]]) }],
  }));

  const st0Style = useAnimatedStyle(() => ({ opacity: p.value <= 0.31 || p.value >= 0.66 ? 1 : 0 }));
  const st1Style = useAnimatedStyle(() => ({
    opacity: p.value > 0.31 && p.value < 0.66 ? 1 : 0,
    transform: [{ scale: sampleKeyframes(p.value, [[0.31, 1], [0.32, 1.25], [0.34, 1], [0.66, 1]]) }],
  }));

  const k0Style = useAnimatedStyle(() => ({ opacity: p.value <= 0.37 || p.value >= 0.66 ? 1 : 0 }));
  const k1Style = useAnimatedStyle(() => ({
    opacity: p.value > 0.37 && p.value < 0.66 ? 1 : 0,
    transform: [{ scale: sampleKeyframes(p.value, [[0.37, 1], [0.38, 1.25], [0.4, 1], [0.66, 1]]) }],
  }));

  return (
    <ShowcaseCard scale={scale} backgroundColor="#FFFFFF" active={active}>
      <Text
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: 15,
          textAlign: "center",
          fontFamily: Pixelify.bold,
          fontSize: 14,
          color: V2.ink,
        }}
      >
        Health Bar
      </Text>

      {/* Animated Health Bar */}
      <View
        style={{
          position: "absolute",
          left: 16,
          right: 16,
          top: 42,
          height: 28,
          borderRadius: 14,
          backgroundColor: "#FFFFFF",
          borderWidth: 2,
          borderColor: V2.border,
          overflow: "hidden",
        }}
      >
        <Animated.View
          style={[
            {
              position: "absolute",
              left: 0,
              top: 0,
              bottom: 0,
              borderTopRightRadius: 12,
              borderBottomRightRadius: 12,
            },
            hpFillStyle,
          ]}
        />
        <View style={{ position: "absolute", left: 10, top: 4, width: 42, height: 16 }}>
          {[
            { label: "8%", style: p0Style },
            { label: "38%", style: p1Style },
            { label: "68%", style: p2Style },
            { label: "96%", style: p3Style },
            { label: "81%", style: d1Style },
            { label: "66%", style: d2Style },
            { label: "52%", style: d3Style },
            { label: "37%", style: d4Style },
            { label: "23%", style: d5Style },
          ].map((item) => (
            <Animated.Text
              key={item.label}
              style={[{ position: "absolute", left: 0, fontFamily: Pixelify.bold, fontSize: 11.5 }, item.style]}
            >
              {item.label}
            </Animated.Text>
          ))}
        </View>
      </View>

      {/* Lua + Dirt Marks + Dust Puffs */}
      <Animated.View style={[{ position: "absolute", left: 101, top: 92, width: 98, height: 140 }, hpHopStyle]}>
        <LuaSprite size="M" row={0} cycleMs={900} active={active} sickMixSV={sickMix} />

        <Animated.View style={[{ position: "absolute", left: -14, top: 0 }, dirtStyle]}>
          <Animated.View style={bobStyle}>
            <PixelArtCanvas width={119} height={77} gridW={17} gridH={11} rects={DIRT_HEAD_RECTS} />
          </Animated.View>
        </Animated.View>
        <Animated.View style={[{ position: "absolute", left: 0, top: 91 }, dirtStyle]}>
          <PixelArtCanvas width={98} height={21} gridW={14} gridH={3} rects={DIRT_BODY_RECTS} />
        </Animated.View>
        <Animated.View style={[{ position: "absolute", left: -22, top: 70, width: 7, height: 7, backgroundColor: "#A86A43" }, dirtStyle]} />
        <Animated.View style={[{ position: "absolute", left: 112, top: 96, width: 7, height: 7, backgroundColor: "#8B5A3C" }, dirtStyle]} />
        <Animated.View style={[{ position: "absolute", left: 104, top: 116, width: 5, height: 5, backgroundColor: "#5C3A24" }, dirtStyle]} />

        <Animated.View style={[{ position: "absolute", left: 106, top: 2 }, puff1Style]}>
          <PixelArtCanvas width={18} height={18} gridW={3} gridH={3} rects={DUST_PUFF_RECTS} />
        </Animated.View>
        <Animated.View style={[{ position: "absolute", left: -30, top: -6 }, puff2Style]}>
          <PixelArtCanvas width={18} height={18} gridW={3} gridH={3} rects={DUST_PUFF_RECTS} />
        </Animated.View>
      </Animated.View>

      <View
        style={{
          position: "absolute",
          left: 112,
          top: 228,
          width: 76,
          height: 9,
          borderRadius: 5,
          backgroundColor: "rgba(17,24,39,0.10)",
        }}
      />

      {/* Status Title + Subtitle */}
      <View style={{ position: "absolute", left: 20, right: 20, top: 244, height: 22 }}>
        <Animated.Text style={[{ position: "absolute", left: 0, right: 0, textAlign: "center", fontFamily: Pixelify.bold, fontSize: 16, color: V2.ink }, tt0Style]}>
          Lua is critical
        </Animated.Text>
        <Animated.Text style={[{ position: "absolute", left: 0, right: 0, textAlign: "center", fontFamily: Pixelify.bold, fontSize: 16, color: V2.ink }, tt1Style]}>
          Lua is feeling great
        </Animated.Text>
        <Animated.Text style={[{ position: "absolute", left: 0, right: 0, textAlign: "center", fontFamily: Pixelify.bold, fontSize: 16, color: V2.ink }, tt2Style]}>
          Lua is losing health
        </Animated.Text>
      </View>

      <View style={{ position: "absolute", left: 24, right: 24, top: 268, height: 30 }}>
        <Animated.Text style={[{ position: "absolute", left: 0, right: 0, textAlign: "center", fontFamily: Pixelify.regular, fontSize: 9.5, lineHeight: 13.5, color: V2.body }, tt0Style]}>
          Get your steps in and complete your goals to recover!
        </Animated.Text>
        <Animated.Text style={[{ position: "absolute", left: 0, right: 0, textAlign: "center", fontFamily: Pixelify.regular, fontSize: 9.5, lineHeight: 13.5, color: V2.body }, tt1Style]}>
          Goals and steps done. Lua is full of energy!
        </Animated.Text>
        <Animated.Text style={[{ position: "absolute", left: 0, right: 0, textAlign: "center", fontFamily: Pixelify.regular, fontSize: 9.5, lineHeight: 13.5, color: V2.body }, tt2Style]}>
          Missed goals and steps drain Lua&apos;s health.
        </Animated.Text>
      </View>

      {/* Bottom stats box */}
      <View
        style={{
          position: "absolute",
          left: 12,
          right: 12,
          top: 304,
          height: 84,
          borderRadius: 16,
          backgroundColor: "#F5F5F5",
          borderWidth: 1,
          borderColor: "#EEEEEE",
        }}
      >
        <View style={{ position: "absolute", left: 14, right: 14, top: 2, height: 26, flexDirection: "row", alignItems: "center", gap: 9 }}>
          <Ionicons name="flag-outline" size={14} color={V2.body} />
          <Text style={{ flex: 1, fontFamily: Pixelify.regular, fontSize: 10.5, color: "#374151" }}>
            Goals completed today
          </Text>
          <View style={{ width: 52, height: 14, justifyContent: "center" }}>
            <Animated.Text style={[{ position: "absolute", right: 0, fontFamily: Pixelify.bold, fontSize: 11, color: "#DC2626" }, g0Style]}>
              0 / 2
            </Animated.Text>
            <Animated.Text style={[{ position: "absolute", right: 0, fontFamily: Pixelify.bold, fontSize: 11, color: "#D97706" }, g1Style]}>
              1 / 2
            </Animated.Text>
            <Animated.Text style={[{ position: "absolute", right: 0, fontFamily: Pixelify.bold, fontSize: 11, color: V2.green }, g2Style]}>
              2 / 2
            </Animated.Text>
          </View>
        </View>

        <View style={{ position: "absolute", left: 14, right: 14, top: 29, height: 26, flexDirection: "row", alignItems: "center", gap: 9 }}>
          <Ionicons name="footsteps-outline" size={14} color={V2.body} />
          <Text style={{ flex: 1, fontFamily: Pixelify.regular, fontSize: 10.5, color: "#374151" }}>
            Steps today
          </Text>
          <View style={{ width: 52, height: 14, justifyContent: "center" }}>
            <Animated.Text style={[{ position: "absolute", right: 0, fontFamily: Pixelify.bold, fontSize: 11, color: V2.ink }, st0Style]}>
              1,240
            </Animated.Text>
            <Animated.Text style={[{ position: "absolute", right: 0, fontFamily: Pixelify.bold, fontSize: 11, color: V2.green }, st1Style]}>
              6,000
            </Animated.Text>
          </View>
        </View>

        <View style={{ position: "absolute", left: 14, right: 14, top: 56, height: 26, flexDirection: "row", alignItems: "center", gap: 9 }}>
          <Ionicons name="flame-outline" size={14} color={V2.body} />
          <Text style={{ flex: 1, fontFamily: Pixelify.regular, fontSize: 10.5, color: "#374151" }}>
            Goal streak
          </Text>
          <View style={{ width: 52, height: 14, justifyContent: "center" }}>
            <Animated.Text style={[{ position: "absolute", right: 0, fontFamily: Pixelify.bold, fontSize: 11, color: V2.ink }, k0Style]}>
              0 days
            </Animated.Text>
            <Animated.Text style={[{ position: "absolute", right: 0, fontFamily: Pixelify.bold, fontSize: 11, color: V2.green }, k1Style]}>
              1 day
            </Animated.Text>
          </View>
        </View>
      </View>
    </ShowcaseCard>
  );
});
