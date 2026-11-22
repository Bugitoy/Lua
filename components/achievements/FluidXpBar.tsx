import {
  PixelifySans_700Bold,
} from "@expo-google-fonts/pixelify-sans";
import {
  Canvas,
  ClipOp,
  createPicture,
  Picture,
  Skia,
  Text as SkiaText,
  useFont,
} from "@shopify/react-native-skia";
import * as Haptics from "expo-haptics";
import { memo, useCallback } from "react";
import { Text, View } from "react-native";
import Animated, {
  Easing,
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { formatXpWorklet } from "@/components/achievements/theme";
import {
  unlockedCountForXp,
  xpBarProgress,
} from "@/components/achievements/unlockRoute";

const BAR_HEIGHT = 34;
const BAR_RADIUS = 17;
const BAR_BORDER = 1.5;
const TEXT_INSET = 14;
const FONT_SIZE = 14;
const BUBBLE_SLOT_H = 22;

const C_FILL_NEW = Skia.Color("#BBF7D0");
const C_FILL_BASE = Skia.Color("#A7F0C1");
const C_GLOW = Skia.Color("#4ADE80");

type FluidXpBarProps = {
  width: number;
  /** Baseline XP before this pour sequence (drawn in the deeper `#A7F0C1` mint layer). */
  startXp: number;
  /** Live animated XP value driven on the UI thread by the choreography timeline. */
  currentXp: SharedValue<number>;
  /** Floating `+X` green bubble state riding above the advancing fill tip. */
  bubbleText: string;
  bubbleOpacity: SharedValue<number>;
  bubbleOffsetY: SharedValue<number>;
  separator: string;
  amountPrefix: string;
  amountSuffix: string;
  accessibilityLabel: string;
  /** Fired whenever the animated bar crosses a reward milestone threshold. */
  onMilestoneUnlock?: (unlockedCount: number) => void;
};

/**
 * Health-bar-styled XP progress pill with a two-tone base (`#A7F0C1`) and
 * advancing rounded pill fill (`#BBF7D0`), a floating `+X` green bubble tracking
 * the advancing tip, and a milestone-cross glow + haptic when a reward threshold is passed.
 */
export const FluidXpBar = memo(function FluidXpBar({
  width,
  startXp,
  currentXp,
  bubbleText,
  bubbleOpacity,
  bubbleOffsetY,
  separator,
  amountPrefix,
  amountSuffix,
  accessibilityLabel,
  onMilestoneUnlock,
}: FluidXpBarProps) {
  const font = useFont(PixelifySans_700Bold, FONT_SIZE);
  const innerW = Math.max(1, width - BAR_BORDER * 2);
  const innerH = BAR_HEIGHT - BAR_BORDER * 2;
  const innerR = BAR_RADIUS - BAR_BORDER;

  const startStopCount = unlockedCountForXp(startXp);
  const startProg = xpBarProgress(startXp);
  const milestoneGlow = useSharedValue(0);
  const bubbleWidth = useSharedValue(48);

  const handleMilestoneCross = useCallback(
    (count: number) => {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onMilestoneUnlock?.(count);
    },
    [onMilestoneUnlock],
  );

  // Celebratory pulse + haptic + callback whenever the animated XP crosses a reward stop.
  useAnimatedReaction(
    () => unlockedCountForXp(currentXp.value),
    (count, prev) => {
      if (prev !== null && count > prev) {
        milestoneGlow.value = 0.5;
        milestoneGlow.value = withTiming(0, { duration: 480, easing: Easing.out(Easing.cubic) });
        runOnJS(handleMilestoneCross)(count);
      }
    },
  );

  const fillPicture = useDerivedValue(() => {
    const xpVal = currentXp.value;
    const progress = xpBarProgress(xpVal);
    const fillW = Math.max(0, Math.min(innerW, progress * innerW));
    const glow = milestoneGlow.value;
    const sameSegment = unlockedCountForXp(xpVal) === startStopCount;
    const baseW = sameSegment ? Math.min(fillW, Math.max(0, startProg * innerW)) : 0;

    return createPicture(
      (canvas) => {
        "worklet";
        const paint = Skia.Paint();
        paint.setAntiAlias(true);
        const clipRRect = Skia.RRectXY(Skia.XYWHRect(0, 0, innerW, innerH), innerR, innerR);

        canvas.save();
        canvas.clipRRect(clipRRect, ClipOp.Intersect, true);

        // Advancing fill (`#BBF7D0`) with crisp rounded pill right edge.
        if (fillW > 0.5) {
          const r = Math.min(innerR, fillW / 2);
          paint.setColor(C_FILL_NEW);
          paint.setAlphaf(1);
          canvas.drawRRect(
            Skia.RRectXY(Skia.XYWHRect(-innerR, 0, fillW + innerR, innerH), r, r),
            paint,
          );
        }

        // Deeper mint `#A7F0C1` base showing where the bar started before this pour.
        if (baseW > 0.5) {
          const r = Math.min(innerR, baseW / 2);
          paint.setColor(C_FILL_BASE);
          paint.setAlphaf(1);
          canvas.drawRRect(
            Skia.RRectXY(Skia.XYWHRect(-innerR, 0, baseW + innerR, innerH), r, r),
            paint,
          );
        }

        // Brief luminous pulse on crossing a reward milestone.
        if (glow > 0.01) {
          paint.setColor(C_GLOW);
          paint.setAlphaf(glow);
          canvas.drawRect(Skia.XYWHRect(0, 0, innerW, innerH), paint);
        }

        canvas.restore();
      },
      { width: innerW, height: innerH },
    );
  });

  const totalText = useDerivedValue(
    () => amountPrefix + formatXpWorklet(currentXp.value, separator) + amountSuffix,
  );
  const metrics = font?.getMetrics();
  const baseline = metrics ? innerH / 2 - (metrics.ascent + metrics.descent) / 2 : 0;

  const bubbleStyle = useAnimatedStyle(() => {
    const prog = xpBarProgress(currentXp.value);
    const halfW = Math.max(24, bubbleWidth.value / 2);
    const centerX = Math.max(halfW, Math.min(width - halfW, prog * width));
    return {
      opacity: bubbleOpacity.value,
      transform: [
        { translateX: centerX - halfW },
        { translateY: bubbleOffsetY.value },
      ],
    };
  });

  return (
    <View style={{ width, paddingTop: BUBBLE_SLOT_H, marginTop: -12 }}>
      {/* Floating `+X` green pill tracking the advancing fill tip (clamped cleanly inside bar edges) */}
      <Animated.View
        pointerEvents="none"
        style={[
          {
            position: "absolute",
            top: 0,
            left: 0,
          },
          bubbleStyle,
        ]}
      >
        {bubbleText ? (
          <View
            onLayout={(e) => {
              const w = e.nativeEvent.layout.width;
              if (w > 0) bubbleWidth.value = w;
            }}
            className="rounded-lg px-2 py-0.5"
            style={{ backgroundColor: "#16A34A" }}
          >
            <Text style={{ fontFamily: "PixelifySans_700Bold", fontSize: 11, color: "#FFFFFF" }}>
              {bubbleText}
            </Text>
          </View>
        ) : null}
      </Animated.View>

      {/* Pill bar */}
      <View
        className="overflow-hidden bg-white"
        style={{
          width,
          height: BAR_HEIGHT,
          borderRadius: BAR_RADIUS,
          borderWidth: BAR_BORDER,
          borderColor: "#E5E7EB",
        }}
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={accessibilityLabel}
      >
        <Canvas style={{ width: innerW, height: innerH }} pointerEvents="none">
          <Picture picture={fillPicture} />
          {font ? (
            <SkiaText
              x={TEXT_INSET}
              y={baseline}
              text={totalText}
              font={font}
              color="#15803D"
            />
          ) : null}
        </Canvas>
      </View>
    </View>
  );
});
