import { memo } from "react";
import { Pressable, Text, type StyleProp, type TextStyle } from "react-native";

import { Pixelify } from "@/constants/fonts";
import { LUA_GREEN } from "@/constants/mapAssets";
import { MONETIZATION_ENABLED } from "@/constants/monetization";

/** Crisp emerald-green accent for Luarly+ subscriber names (no hazy text shadow on pixel font). */
export const PLUS_GLOW_COLOR = "#15803d";

/** Text style applied to a Luarly+ subscriber's username or display name. */
export const PLUS_GLOW_TEXT_STYLE: TextStyle = {
  color: PLUS_GLOW_COLOR,
};

/**
 * Clean, crisp `Luarly+` wordmark for the Map top bar when subscribed:
 * matches the exact dark-green `Luarly` header with a vibrant green `+`.
 */
export const LuarlyPlusHeaderBadge = memo(function LuarlyPlusHeaderBadge({
  onPress,
  accessibilityLabel,
}: {
  onPress?: () => void;
  accessibilityLabel?: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      hitSlop={8}
      accessibilityRole={onPress ? "button" : "header"}
      accessibilityLabel={accessibilityLabel ?? "Luarly+"}
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
    >
      <Text
        style={{
          fontFamily: Pixelify.bold,
          fontSize: 20,
          lineHeight: 24,
          color: "#14532d",
        }}
      >
        Luarly
        <Text style={{ color: LUA_GREEN }}>+</Text>
      </Text>
    </Pressable>
  );
});

type GlowingUsernameProps = {
  text: string;
  isPlus?: boolean;
  style?: StyleProp<TextStyle>;
  numberOfLines?: number;
  /** Kept optional for backwards-compatible callers; ignored in the clean minimal style. */
  showSparkle?: boolean;
  sparkleSize?: number;
  centered?: boolean;
};

/**
 * Renders a user's display name or `@username` with a subtle green glow
 * when they have active Luarly+, and plain text when Free. The free build
 * shows every name plain, whatever the server says.
 */
export const GlowingUsername = memo(function GlowingUsername({
  text,
  isPlus = false,
  style,
  numberOfLines = 1,
}: GlowingUsernameProps) {
  return (
    <Text
      numberOfLines={numberOfLines}
      style={isPlus && MONETIZATION_ENABLED ? [style, PLUS_GLOW_TEXT_STYLE] : style}
    >
      {text}
    </Text>
  );
});

/**
 * Pure nested `<Text>` span for highlighting a Luarly+ friend's name inline
 * inside sentences (e.g. Co-op celebration & active study banners).
 */
export function GlowingInlineText({
  text,
  name,
  isPlus,
  style,
  numberOfLines,
}: {
  text: string;
  name: string;
  isPlus?: boolean;
  style?: StyleProp<TextStyle>;
  numberOfLines?: number;
}) {
  if (!isPlus || !MONETIZATION_ENABLED || !name) {
    return (
      <Text style={style} numberOfLines={numberOfLines}>
        {text}
      </Text>
    );
  }

  const idx = text.indexOf(name);
  if (idx < 0) {
    return (
      <Text style={style} numberOfLines={numberOfLines}>
        {text}
      </Text>
    );
  }

  return (
    <Text style={style} numberOfLines={numberOfLines}>
      {text.slice(0, idx)}
      <Text style={[{ fontFamily: Pixelify.bold }, PLUS_GLOW_TEXT_STYLE]}>{name}</Text>
      {text.slice(idx + name.length)}
    </Text>
  );
}
