import type { ReactNode } from "react";
import { View } from "react-native";

/** The look shared by Lua's progress bars (XP, health): white, a soft grey border, a light green fill. */
export const SOFT_BAR = {
  height: 40,
  radius: 16,
  border: 2,
  borderColor: "#efefef",
  /** Gap between the border and the fill; none, so the fill meets the border. */
  inset: 0,
  fill: "#bbf7d0",
  /** Text drawn on the bar. */
  ink: "#15803d",
} as const;

type SoftBarProps = {
  /** How full the bar is, 0 to 1. */
  progress: number;
  height?: number;
  /** Drawn over the bar, e.g. "69 XP". */
  children?: ReactNode;
  accessibilityLabel?: string;
};

/**
 * A white bar with a soft grey border, filled light green from the left
 * right up to the border. The fill's end is rounded, so it never looks cut off.
 */
export function SoftBar({ progress, height = SOFT_BAR.height, children, accessibilityLabel }: SoftBarProps) {
  const p = Math.min(1, Math.max(0, progress || 0));
  // Matches the bar's inside corners, so the fill's rounded end curves like the bar.
  const innerRadius = Math.max(4, SOFT_BAR.radius - SOFT_BAR.border - SOFT_BAR.inset);
  return (
    <View
      accessible={accessibilityLabel != null}
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(p * 100) }}
      className="justify-center overflow-hidden bg-white"
      style={{
        height,
        borderRadius: SOFT_BAR.radius,
        borderWidth: SOFT_BAR.border,
        borderColor: SOFT_BAR.borderColor,
      }}
    >
      <View className="absolute" style={{ top: SOFT_BAR.inset, bottom: SOFT_BAR.inset, left: SOFT_BAR.inset, right: SOFT_BAR.inset }}>
        {p > 0 ? (
          <View
            style={{
              height: "100%",
              width: `${p * 100}%`,
              // Never thinner than its own rounded ends.
              minWidth: innerRadius * 2,
              borderRadius: innerRadius,
              backgroundColor: SOFT_BAR.fill,
            }}
          />
        ) : null}
      </View>
      {children}
    </View>
  );
}
