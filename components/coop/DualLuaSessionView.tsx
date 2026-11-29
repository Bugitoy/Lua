import { LinearGradient } from "expo-linear-gradient";
import { memo, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";

import { GlowingInlineText } from "@/components/plus/PlusFlair";
import { MySpriteAvatar, SpriteAvatar } from "@/components/profile/SpriteAvatar";
import { Pixelify } from "@/constants/fonts";
import type { NearbyCoopFriend } from "@/lib/coop";

type DualLuaSessionViewProps = {
  partners: NearbyCoopFriend[];
  isStudying: boolean;
  isWorkMode: boolean;
  timerXpLive: number;
  active: boolean;
};

/**
 * Compact dual-Lua strip shown inside `MapHealthBarCard` when a friend is
 * checked in or actively working/studying within 50 m of your goal.
 * Uses static crisp `SpriteAvatar` canvases with lightweight native-driver
 * breathing motion so switching back to the Map tab never causes GPU/SurfaceView
 * flashes on Android.
 */
export const DualLuaSessionView = memo(function DualLuaSessionView({
  partners,
  isStudying,
  isWorkMode,
  timerXpLive,
  active,
}: DualLuaSessionViewProps) {
  const { t } = useTranslation();
  const reduceMotion = useReducedMotion();

  const bobA = useSharedValue(0);
  const bobB = useSharedValue(0);

  useEffect(() => {
    if (!active || reduceMotion) {
      bobA.value = 0;
      bobB.value = 0;
      return;
    }
    bobA.value = withRepeat(
      withSequence(
        withTiming(-2, { duration: 900, easing: Easing.inOut(Easing.sin) }),
        withTiming(0, { duration: 900, easing: Easing.inOut(Easing.sin) }),
      ),
      -1,
      false,
    );
    bobB.value = withRepeat(
      withSequence(
        withTiming(0, { duration: 450 }),
        withTiming(-2, { duration: 900, easing: Easing.inOut(Easing.sin) }),
        withTiming(0, { duration: 450, easing: Easing.inOut(Easing.sin) }),
      ),
      -1,
      false,
    );
  }, [active, reduceMotion, bobA, bobB]);

  const styleA = useAnimatedStyle(() => ({ transform: [{ translateY: bobA.value }] }));
  const styleB = useAnimatedStyle(() => ({ transform: [{ translateY: bobB.value }] }));

  const primary = partners[0];
  if (!primary) return null;
  const extraCount = Math.max(0, partners.length - 1);

  const statusText = primary.isStudying
    ? extraCount > 0
      ? t("coop.session.studyingWithMany", { name: primary.displayName, count: extraCount })
      : t("coop.session.studyingWith", { name: primary.displayName })
    : extraCount > 0
      ? t("coop.session.nearbyMany", { name: primary.displayName, count: extraCount })
      : t("coop.session.nearbyOne", { name: primary.displayName });

  return (
    <View className="mt-2 overflow-hidden rounded-xl border border-emerald-200/80">
      <LinearGradient
        colors={["#ecfdf5", "#f0f9ff"]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0.5 }}
        className="flex-row items-center gap-2 px-2.5 py-2"
      >
        {/* Dual Luas side by side with gentle breathing bob */}
        <View className="flex-row items-end">
          <Animated.View style={styleA}>
            <MySpriteAvatar size={42} backdrop="transparent" />
          </Animated.View>
          <Animated.View style={[{ marginLeft: -6 }, styleB]}>
            <SpriteAvatar look={primary.look} size={42} backdrop="transparent" />
          </Animated.View>
        </View>

        <View className="min-w-0 flex-1">
          <GlowingInlineText
            numberOfLines={1}
            text={statusText}
            name={primary.displayName}
            isPlus={primary.isPlus}
            style={{ color: "#262626", fontFamily: Pixelify.semibold, fontSize: 12 }}
          />
          {isStudying && isWorkMode && timerXpLive > 0 ? (
            <View className="mt-1 self-start rounded-full bg-amber-100 px-2 py-0.5">
              <Text style={{ fontFamily: Pixelify.bold, fontSize: 10, color: "#b45309" }}>
                +{timerXpLive} XP
              </Text>
            </View>
          ) : null}
        </View>
      </LinearGradient>
    </View>
  );
});
