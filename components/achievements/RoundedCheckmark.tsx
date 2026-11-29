import { View } from "react-native";

type RoundedCheckmarkProps = {
  /** Overall box size in dp (default 12, drawn with rounded caps & join). */
  size?: number;
  color?: string;
};

/**
 * Pure-View rounded checkmark (no icon-font dependency or extra Skia canvas).
 * Built from two pill-capped bars sharing an exact pivot at the elbow vertex.
 */
export function RoundedCheckmark({ size = 12, color = "#ffffff" }: RoundedCheckmarkProps) {
  const s = size / 12;
  const stroke = 1.9 * s;
  const leftW = 5.1 * s;
  const rightW = 8.1 * s;

  return (
    <View style={{ width: size, height: size }} pointerEvents="none">
      <View
        style={{
          position: "absolute",
          left: 1.26 * s,
          top: 6.11 * s,
          width: leftW,
          height: stroke,
          borderRadius: stroke / 2,
          backgroundColor: color,
          transform: [{ rotate: "45deg" }],
        }}
      />
      <View
        style={{
          position: "absolute",
          left: 3.08 * s,
          top: 5.05 * s,
          width: rightW,
          height: stroke,
          borderRadius: stroke / 2,
          backgroundColor: color,
          transform: [{ rotate: "-45deg" }],
        }}
      />
    </View>
  );
}
