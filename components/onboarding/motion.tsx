import * as Haptics from "expo-haptics";
import type { ReactNode } from "react";
import { Pressable, type PressableProps, type StyleProp, type ViewStyle } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";

/**
 * Shared spring & easing tokens for fluid, tactile UI motion.
 * Inspired by physics-driven motion systems (fast launch, soft settle).
 */
export const MOTION = {
  springSnappy: { damping: 18, stiffness: 260, mass: 0.85 },
  springSheet: { damping: 22, stiffness: 175, mass: 0.95 },
  springBounce: { damping: 13, stiffness: 210, mass: 0.9 },
  easeOutCubic: Easing.out(Easing.cubic),
  easeInOutCubic: Easing.inOut(Easing.cubic),
} as const;

type SpringPressableProps = Omit<PressableProps, "style"> & {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  scaleDown?: number;
  haptic?: boolean;
};

/**
 * Tactile pressable that compresses smoothly on the UI thread with spring physics
 * and optional light haptic feedback on press.
 */
export function SpringPressable({
  children,
  style,
  scaleDown = 0.96,
  haptic = true,
  disabled,
  onPressIn,
  onPressOut,
  onPress,
  ...rest
}: SpringPressableProps) {
  const scale = useSharedValue(1);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  return (
    <Animated.View style={animatedStyle}>
      <Pressable
        {...rest}
        disabled={disabled}
        style={style}
        onPressIn={(e) => {
          scale.value = withSpring(scaleDown, MOTION.springSnappy);
          onPressIn?.(e);
        }}
        onPressOut={(e) => {
          scale.value = withSpring(1, MOTION.springSnappy);
          onPressOut?.(e);
        }}
        onPress={(e) => {
          if (haptic) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          onPress?.(e);
        }}
      >
        {children}
      </Pressable>
    </Animated.View>
  );
}
