import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { LinearGradient } from "expo-linear-gradient";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, Text, View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { GlowingInlineText } from "@/components/plus/PlusFlair";
import { MySpriteAvatar, SpriteAvatar } from "@/components/profile/SpriteAvatar";
import { Pixelify } from "@/constants/fonts";
import { LUA_GREEN } from "@/constants/mapAssets";
import { dismissCoopCelebration, useCoop } from "@/lib/coop";
import { COOP_GOAL_BONUS_XP, WALK_TOGETHER_BONUS_XP } from "@/lib/walkingRules";

const AUTO_DISMISS_MS = 7_000;

/**
 * Floating celebration banner mounted at the app root that slides in whenever
 * the user earns a Co-op Goal bonus (+50 XP), Walk-Together bonus (+35 XP),
 * or completes a Co-op Work timer session.
 */
export function CoopCelebrationBanner() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { celebrations } = useCoop();
  const current = celebrations[0] ?? null;

  const progress = useSharedValue(0);

  useEffect(() => {
    if (!current) {
      progress.value = withTiming(0, { duration: 180, easing: Easing.in(Easing.quad) });
      return;
    }
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    progress.value = 0;
    progress.value = withSpring(1, { damping: 15, stiffness: 180 });
    const timer = setTimeout(() => {
      dismissCoopCelebration();
    }, AUTO_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [current, progress]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [
      { translateY: (1 - progress.value) * -28 },
      { scale: 0.96 + progress.value * 0.04 },
    ],
  }));

  if (!current) return null;

  const title = current.isStudySession
    ? t("coop.banner.studyTitle")
    : current.hasCoopGoal && current.hasWalkTogether
      ? t("coop.banner.bothTitle")
      : current.hasWalkTogether
        ? t("coop.banner.walkTogetherTitle")
        : t("coop.banner.coopGoalTitle");

  const subtitle = current.isStudySession
    ? t("coop.banner.studySubtitle", { name: current.friendName, place: current.placeName })
    : t("coop.banner.arrivalSubtitle", { name: current.friendName, place: current.placeName });

  return (
    <Animated.View
      pointerEvents="box-none"
      style={[
        {
          position: "absolute",
          top: insets.top + 10,
          left: 16,
          right: 16,
          zIndex: 90,
        },
        animatedStyle,
      ]}
    >
      <Pressable
        onPress={dismissCoopCelebration}
        accessibilityRole="button"
        accessibilityLabel={`${title} +${current.totalXp} XP`}
        style={{
          borderRadius: 22,
          overflow: "hidden",
          shadowColor: "#000",
          shadowOffset: { width: 0, height: 8 },
          shadowOpacity: 0.2,
          shadowRadius: 16,
          elevation: 12,
        }}
      >
        <LinearGradient
          colors={["#ecfdf5", "#ffffff"]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          className="border border-emerald-200 px-4 py-3.5"
          style={{ borderRadius: 22 }}
        >
          <View className="flex-row items-center gap-3">
            {/* Dual Lua avatars side by side */}
            <View className="flex-row items-center">
              <MySpriteAvatar size={40} backdrop="#d1fae5" ringWidth={2} ringColor="#ffffff" />
              <View style={{ marginLeft: -10 }}>
                <SpriteAvatar
                  look={current.friendLook}
                  size={40}
                  backdrop="#e0f2fe"
                  ringWidth={2}
                  ringColor="#ffffff"
                />
              </View>
            </View>

            <View className="min-w-0 flex-1">
              <View className="flex-row items-center gap-1.5 pr-5">
                <Text
                  numberOfLines={1}
                  className="shrink text-neutral-900"
                  style={{ fontFamily: Pixelify.bold, fontSize: 15 }}
                >
                  {title}
                </Text>
                <View className="rounded-full px-2 py-0.5" style={{ backgroundColor: LUA_GREEN }}>
                  <Text style={{ fontFamily: Pixelify.bold, fontSize: 11, color: "#ffffff" }}>
                    +{current.totalXp} XP
                  </Text>
                </View>
              </View>
              <GlowingInlineText
                numberOfLines={2}
                text={subtitle}
                name={current.friendName}
                isPlus={current.friendIsPlus}
                style={{
                  marginTop: 2,
                  paddingRight: 16,
                  color: "#525252",
                  fontFamily: Pixelify.regular,
                  fontSize: 12,
                  lineHeight: 16,
                }}
              />

              {!current.isStudySession && (current.hasCoopGoal || current.hasWalkTogether) ? (
                <View className="mt-2 flex-row items-center gap-1.5">
                  {current.hasCoopGoal ? (
                    <View className="shrink flex-row items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5">
                      <Ionicons name="people" size={10} color="#15803d" />
                      <Text
                        numberOfLines={1}
                        style={{ fontFamily: Pixelify.semibold, fontSize: 9.5, color: "#15803d" }}
                      >
                        {t("coop.banner.coopChip", { xp: COOP_GOAL_BONUS_XP })}
                      </Text>
                    </View>
                  ) : null}
                  {current.hasWalkTogether ? (
                    <View className="shrink flex-row items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5">
                      <Ionicons name="walk" size={10} color="#b45309" />
                      <Text
                        numberOfLines={1}
                        style={{ fontFamily: Pixelify.semibold, fontSize: 9.5, color: "#b45309" }}
                      >
                        {t("coop.banner.walkChip", { xp: WALK_TOGETHER_BONUS_XP })}
                      </Text>
                    </View>
                  ) : null}
                </View>
              ) : null}
            </View>
          </View>
          <Ionicons
            name="close"
            size={16}
            color="#a3a3a3"
            style={{ position: "absolute", top: 12, right: 12 }}
          />
        </LinearGradient>
      </Pressable>
    </Animated.View>
  );
}
