import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { LinearGradient } from "expo-linear-gradient";
import { Pressable, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { formatXp } from "@/components/achievements/theme";
import { GlowingUsername } from "@/components/plus/PlusFlair";
import { SOFT_BAR, SoftBar } from "@/components/profile/SoftBar";
import { MySpriteAvatar } from "@/components/profile/SpriteAvatar";
import { Pixelify } from "@/constants/fonts";
import { LUA_GREEN } from "@/constants/mapAssets";
import { formatHours } from "@/lib/formatters";
import { getAppLocale } from "@/lib/i18n/formatLocale";

const STREAK_ORANGE = "#f97316";

type ProfileSummaryCardProps = {
  displayName: string;
  handle: string;
  /** Total XP, already formatted for the app's language. */
  xpLabel: string;
  /** How far the XP bar is filled, 0 to 1. */
  xpProgress: number;
  /** Tapping the avatar opens the wardrobe. */
  onOpenWardrobe: () => void;
  /** Tapping the XP bar opens today's XP breakdown. */
  onOpenXpBreakdown?: () => void;
  goalsDone: number;
  goalsTotal: number;
  goalStreak: number;
  stepsToday: number;
  distanceMiles: number;
  hoursWorked: number;
  isPlus?: boolean;
};

/**
 * The top of the Profile screen in one card: today's goals and the streak
 * either side of Lua, the name and handle, today's steps, distance and work
 * time, then the XP bar.
 */
export function ProfileSummaryCard({
  displayName,
  handle,
  xpLabel,
  xpProgress,
  onOpenWardrobe,
  onOpenXpBreakdown,
  goalsDone,
  goalsTotal,
  goalStreak,
  stepsToday,
  distanceMiles,
  hoursWorked,
  isPlus = false,
}: ProfileSummaryCardProps) {
  const { t } = useTranslation();
  const locale = getAppLocale();
  const streakOn = goalStreak > 0;

  return (
    <View
      className="mb-4 overflow-hidden rounded-3xl bg-white"
      style={{
        shadowColor: "#000",
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.07,
        shadowRadius: 10,
        elevation: 3,
      }}
    >
      <LinearGradient colors={["#d1fae5", "#ffffff"]} start={{ x: 0, y: 0 }} end={{ x: 0, y: 0.6 }} style={{ padding: 16 }}>
        {/* Goals today · streak */}
        <View className="flex-row items-start justify-between">
          <View className="min-w-0 flex-1">
            <Text
              className="uppercase"
              numberOfLines={1}
              style={{ fontFamily: Pixelify.semibold, fontSize: 10, letterSpacing: 1.2, color: "#525252" }}
            >
              {t("profile.summary.goalsToday")}
            </Text>
            <View className="mt-0.5 flex-row items-baseline">
              <Text style={{ fontFamily: Pixelify.bold, fontSize: 22, lineHeight: 26, color: "#171717" }}>
                {goalsDone}
              </Text>
              <Text style={{ fontFamily: Pixelify.semibold, fontSize: 13, color: "#737373" }}>{` / ${goalsTotal}`}</Text>
            </View>
          </View>

          <View className="min-w-0 flex-1 items-end">
            <View
              accessible
              accessibilityLabel={t("profile.summary.streak", { count: goalStreak })}
              className="flex-row items-center gap-1 rounded-full px-2.5 py-1.5"
              style={{ backgroundColor: streakOn ? STREAK_ORANGE : "#f5f5f5" }}
            >
              <Ionicons name="flame" size={13} color={streakOn ? "#ffffff" : "#a3a3a3"} />
              <Text style={{ fontFamily: Pixelify.bold, fontSize: 13, color: streakOn ? "#ffffff" : "#a3a3a3" }}>
                {goalStreak}
              </Text>
            </View>
          </View>
        </View>

        {/* Lua avatar, centered lower below goals today and streak */}
        <View className="-mt-4 items-center">
          <Pressable
            onPress={onOpenWardrobe}
            className="active:opacity-80"
            accessibilityRole="button"
            accessibilityLabel={t("a11y.profileAvatar")}
            accessibilityHint={t("a11y.customizeAvatarHint")}
          >
            <MySpriteAvatar size={144} backdrop="transparent" />
          </Pressable>
        </View>

        {/* Name and handle */}
        <View className="mt-1">
          <GlowingUsername
            text={displayName}
            isPlus={isPlus}
            centered
            sparkleSize={14}
            style={{ fontFamily: Pixelify.bold, fontSize: 18, color: "#171717", textAlign: "center" }}
            numberOfLines={1}
          />
        </View>
        <Text numberOfLines={1} className="text-center text-neutral-500" style={{ fontFamily: Pixelify.regular, fontSize: 13 }}>
          {handle}
        </Text>

        {/* Steps, distance, work time */}
        <View className="mt-3.5 flex-row gap-2">
          {[
            { icon: "walk" as const, accent: LUA_GREEN, background: "#ecfdf3", value: formatXp(stepsToday, locale), label: t("profile.summary.steps") },
            {
              icon: "footsteps" as const,
              accent: "#2563eb",
              background: "#eff6ff",
              value: `${distanceMiles} ${t("units.milesShort")}`,
              label: t("profile.summary.walked"),
            },
            { icon: "briefcase" as const, accent: "#7c3aed", background: "#f5f3ff", value: formatHours(hoursWorked), label: t("profile.summary.worked") },
          ].map((stat) => (
            <View
              key={stat.label}
              className="min-w-0 flex-1 items-center rounded-2xl px-1 py-3"
              style={{ backgroundColor: stat.background }}
            >
                <Ionicons name={stat.icon} size={16} color={stat.accent} />
                <Text
                  className="mt-1"
                  style={{ fontFamily: Pixelify.bold, fontSize: 15, color: stat.accent }}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.7}
                >
                  {stat.value}
                </Text>
              <Text numberOfLines={1} style={{ fontFamily: Pixelify.medium, fontSize: 11, color: stat.accent }}>
                {stat.label}
              </Text>
            </View>
          ))}
        </View>

        {/* Experience: a bar the XP fills from the left, tappable for today's breakdown */}
        <Pressable
          onPress={
            onOpenXpBreakdown
              ? () => {
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  onOpenXpBreakdown();
                }
              : undefined
          }
          disabled={!onOpenXpBreakdown}
          accessibilityRole={onOpenXpBreakdown ? "button" : undefined}
          accessibilityLabel={`${t("profile.experience")} ${t("achievements.xpAmount", { xp: xpLabel })}`}
          accessibilityHint={onOpenXpBreakdown ? t("xpBreakdown.openHint") : undefined}
          className="mt-3 active:opacity-80"
        >
          <SoftBar
            progress={xpProgress}
            accessibilityLabel={`${t("profile.experience")} ${t("achievements.xpAmount", { xp: xpLabel })}`}
          >
            <View className="flex-row items-center justify-between px-3.5">
              <Text numberOfLines={1} style={{ fontFamily: Pixelify.bold, fontSize: 13, color: SOFT_BAR.ink }}>
                {t("achievements.xpAmount", { xp: xpLabel })}
              </Text>
              {onOpenXpBreakdown ? (
                <Ionicons name="chevron-forward" size={14} color={SOFT_BAR.ink} style={{ opacity: 0.65 }} />
              ) : null}
            </View>
          </SoftBar>
        </Pressable>
      </LinearGradient>
    </View>
  );
}
