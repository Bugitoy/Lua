import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { Fragment } from "react";
import { Pressable, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { formatXp } from "@/components/achievements/theme";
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
  goalsDone: number;
  goalsTotal: number;
  goalStreak: number;
  stepsToday: number;
  distanceMiles: number;
  hoursWorked: number;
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
  goalsDone,
  goalsTotal,
  goalStreak,
  stepsToday,
  distanceMiles,
  hoursWorked,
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
        {/* Goals today · Lua · streak */}
        <View className="flex-row items-start">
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

          <Pressable
            onPress={onOpenWardrobe}
            className="active:opacity-80"
            accessibilityRole="button"
            accessibilityLabel={t("a11y.profileAvatar")}
            accessibilityHint={t("a11y.customizeAvatarHint")}
          >
            <MySpriteAvatar size={76} ringWidth={2} ringColor={LUA_GREEN} />
            <View
              className="absolute bottom-0 right-0 size-6 items-center justify-center rounded-full border-2 border-white"
              style={{ backgroundColor: LUA_GREEN }}
            >
              <Ionicons name="shirt" size={11} color="#fff" />
            </View>
          </Pressable>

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

        {/* Name and handle */}
        <Text
          numberOfLines={1}
          className="mt-2 text-center text-neutral-900"
          style={{ fontFamily: Pixelify.bold, fontSize: 18 }}
        >
          {displayName}
        </Text>
        <Text numberOfLines={1} className="text-center text-neutral-500" style={{ fontFamily: Pixelify.regular, fontSize: 13 }}>
          {handle}
        </Text>

        {/* Steps, distance, work time */}
        <View className="mt-3.5 flex-row rounded-2xl border border-neutral-200 bg-white py-3">
          {[
            { icon: "walk" as const, accent: LUA_GREEN, value: formatXp(stepsToday, locale), label: t("profile.summary.steps") },
            {
              icon: "footsteps" as const,
              accent: "#2563eb",
              value: `${distanceMiles} ${t("units.milesShort")}`,
              label: t("profile.summary.walked"),
            },
            { icon: "briefcase" as const, accent: "#7c3aed", value: formatHours(hoursWorked), label: t("profile.summary.worked") },
          ].map((stat, i) => (
            <Fragment key={stat.label}>
              {i > 0 ? <View className="w-px bg-neutral-200" /> : null}
              <View className="min-w-0 flex-1 items-center px-1">
                <Ionicons name={stat.icon} size={16} color={stat.accent} />
                <Text
                  className="mt-1"
                  style={{ fontFamily: Pixelify.bold, fontSize: 15, color: "#171717" }}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.7}
                >
                  {stat.value}
                </Text>
                <Text numberOfLines={1} style={{ fontFamily: Pixelify.regular, fontSize: 11, color: "#737373" }}>
                  {stat.label}
                </Text>
              </View>
            </Fragment>
          ))}
        </View>

        {/* Experience: a bar the XP fills from the left, with the total written inside */}
        <View
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel={`${t("profile.experience")} ${t("achievements.xpAmount", { xp: xpLabel })}`}
          accessibilityValue={{ min: 0, max: 100, now: Math.round(xpProgress * 100) }}
          className="mt-3 justify-center overflow-hidden rounded-2xl border border-neutral-200 bg-white"
          style={{ height: 40 }}
        >
          <View
            className="absolute bottom-0 left-0 top-0"
            style={{ width: `${Math.min(1, Math.max(0, xpProgress)) * 100}%`, backgroundColor: "#bbf7d0" }}
          />
          <Text numberOfLines={1} className="px-3.5" style={{ fontFamily: Pixelify.semibold, fontSize: 13, color: "#262626" }}>
            {t("profile.experience")}{" "}
            <Text style={{ fontFamily: Pixelify.bold, color: "#171717" }}>{t("achievements.xpAmount", { xp: xpLabel })}</Text>
          </Text>
        </View>
      </LinearGradient>
    </View>
  );
}
