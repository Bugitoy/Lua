import {
  PixelifySans_600SemiBold,
  PixelifySans_700Bold,
} from "@expo-google-fonts/pixelify-sans";
import { Canvas, Text as SkiaText, useFont } from "@shopify/react-native-skia";
import { View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useDerivedValue,
  type SharedValue,
} from "react-native-reanimated";

import { ACH, formatXpWorklet } from "@/components/achievements/theme";
import { SOFT_BAR } from "@/components/profile/SoftBar";
import { nextStopXp, xpBarProgress } from "@/components/achievements/unlockRoute";

const BAR_HEIGHT = 40;
const TEXT_INSET = 14;
const FONT_SIZE = 13;

type XpBarProps = {
  width: number;
  /** Counting-up XP. */
  xp: SharedValue<number>;
  separator: string;
  /** Localised text around the number in the total, e.g. "" and " XP". */
  amountPrefix: string;
  amountSuffix: string;
  accessibilityLabel: string;
};

/** The numbers are drawn with Skia so they count up on the UI thread with the fill. */
export function XpBar({
  width,
  xp,
  separator,
  amountPrefix,
  amountSuffix,
  accessibilityLabel,
}: XpBarProps) {
  const totalFont = useFont(PixelifySans_700Bold, FONT_SIZE);
  const nextFont = useFont(PixelifySans_600SemiBold, FONT_SIZE);

  const fillStyle = useAnimatedStyle(() => ({ width: `${xpBarProgress(xp.value) * 100}%` }));
  const totalText = useDerivedValue(
    () => amountPrefix + formatXpWorklet(xp.value, separator) + amountSuffix,
  );
  const nextText = useDerivedValue(() => formatXpWorklet(nextStopXp(xp.value), separator));
  // The numbers are drawn inside the border, like the Profile and map bars.
  const innerW = width - SOFT_BAR.border * 2;
  const innerH = BAR_HEIGHT - SOFT_BAR.border * 2;
  const innerRadius = SOFT_BAR.radius - SOFT_BAR.border - SOFT_BAR.inset;
  const nextX = useDerivedValue(() =>
    nextFont ? innerW - TEXT_INSET - nextFont.measureText(nextText.value).width : 0,
  );

  const metrics = totalFont?.getMetrics();
  const baseline = metrics ? innerH / 2 - (metrics.ascent + metrics.descent) / 2 : 0;

  return (
    <View
      className="overflow-hidden bg-white"
      style={{
        width,
        height: BAR_HEIGHT,
        borderRadius: SOFT_BAR.radius,
        borderWidth: SOFT_BAR.border,
        borderColor: SOFT_BAR.borderColor,
      }}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel}
    >
      {/* The fill runs right up to the border, with a rounded end so it never looks cut off. */}
      <View
        className="absolute"
        style={{ top: SOFT_BAR.inset, bottom: SOFT_BAR.inset, left: SOFT_BAR.inset, right: SOFT_BAR.inset }}
      >
        <Animated.View
          style={[
            { height: "100%", minWidth: innerRadius * 2, borderRadius: innerRadius, backgroundColor: SOFT_BAR.fill },
            fillStyle,
          ]}
        />
      </View>
      <Canvas style={{ position: "absolute", width: innerW, height: innerH }} pointerEvents="none">
        {totalFont ? (
          <SkiaText x={TEXT_INSET} y={baseline} text={totalText} font={totalFont} color={SOFT_BAR.ink} />
        ) : null}
        {nextFont ? (
          <SkiaText x={nextX} y={baseline} text={nextText} font={nextFont} color={ACH.textSecondary} />
        ) : null}
      </Canvas>
    </View>
  );
}
