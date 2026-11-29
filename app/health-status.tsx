import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useTranslation } from "react-i18next";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { healthPercentFor, HealthStatusSprite } from "@/components/health/HealthStatusSprite";
import { damageStage } from "@/components/health/luaDamage/luaDamageCore";
import { REST_BAR, SOFT_BAR, SoftBar } from "@/components/profile/SoftBar";
import { Pixelify } from "@/constants/fonts";
import { LUA_GREEN } from "@/constants/mapAssets";
import { MONETIZATION_ENABLED } from "@/constants/monetization";
import { useIsPlus } from "@/lib/billing";
import { dayKey } from "@/lib/dayKey";
import { formatHours } from "@/lib/formatters";
import { useGameStats } from "@/lib/gameStats";
import { promptToggleRestMode } from "@/lib/plusUpsell";
import { useRestMode } from "@/lib/restMode";
import { useScreenLayout } from "@/lib/screenLayout";

function StatRow({
  icon,
  label,
  value,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value: string;
}) {
  return (
    <View className="flex-row items-center justify-between border-b border-neutral-100 py-3.5">
      <View className="flex-row items-center gap-3">
        <Ionicons name={icon} size={22} color="#525252" />
        <Text
          className="text-base text-neutral-700"
          style={{ fontFamily: Pixelify.medium }}
        >
          {label}
        </Text>
      </View>
      <Text
        className="text-base text-neutral-900"
        style={{ fontFamily: Pixelify.bold }}
      >
        {value}
      </Text>
    </View>
  );
}

export default function HealthStatusScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { gutter } = useScreenLayout();
  const { stats } = useGameStats();
  const isPlus = useIsPlus();
  const restMode = useRestMode();
  const today = dayKey();

  const { healthRatio, goalsDone, goalsTotal, distanceMiles, hoursStudied, goalStreak } =
    stats;

  const resting = restMode.active;
  const lockedOnToday = resting && restMode.activatedDay === today;
  const lockedOffToday = !resting && restMode.deactivatedDay === today;

  const healthPercent = Math.round(healthRatio * 100);
  // Same bands as the sprite: hurting first, then the crack appears, then critical.
  const stage = damageStage(healthPercentFor(healthRatio));
  const isDead = !resting && stage === "knockedOut";
  const copyKey = {
    healthy: "healthy",
    hurting: "hurting",
    dazed: "cracking",
    damaged: "critical",
    knockedOut: "dead",
  }[stage];

  const healthTitle = resting ? t("restMode.healthTitle") : t(`health.status.${copyKey}`);
  const healthSubtitle = resting
    ? t("restMode.healthSubtitle")
    : t(`health.subtitle.${copyKey}`, { done: goalsDone, total: goalsTotal });

  const restSublabel = !isPlus
    ? t("restMode.freeSublabel")
    : resting
      ? lockedOnToday
        ? t("restMode.lockedOnSublabel")
        : t("restMode.activeSublabel")
      : lockedOffToday
        ? t("restMode.lockedOffSublabel")
        : t("restMode.offSublabel");

  return (
    <View className="flex-1 bg-white">
      <StatusBar style="dark" />
      <ScrollView
        className="flex-1"
        contentContainerStyle={{
          paddingTop: insets.top + 12,
          paddingBottom: insets.bottom + 28,
          paddingHorizontal: gutter(24),
        }}
        showsVerticalScrollIndicator={false}
      >
        <Text
          className="mb-5 text-center text-lg text-neutral-800"
          style={{ fontFamily: Pixelify.semibold }}
        >
          {t("health.title")}
        </Text>

        <View className="z-10 px-1">
          <SoftBar
            progress={healthRatio}
            height={32}
            fillColor={resting ? REST_BAR.fill : SOFT_BAR.fill}
            borderColor={resting ? REST_BAR.borderColor : SOFT_BAR.borderColor}
            accessibilityLabel={`${t("health.title")} ${healthPercent}%`}
          >
            <View className="flex-row items-center justify-between px-3">
              <Text
                style={{
                  fontFamily: Pixelify.bold,
                  fontSize: 12,
                  color: resting ? REST_BAR.ink : SOFT_BAR.ink,
                }}
              >
                {`${healthPercent}%`}
              </Text>
              {resting ? (
                <View
                  className="flex-row items-center gap-1 rounded-full px-2 py-0.5"
                  style={{ backgroundColor: "#0d94881f" }}
                >
                  <Ionicons name="shield-checkmark" size={11} color="#0f766e" />
                  <Text style={{ fontFamily: Pixelify.bold, fontSize: 10, color: "#0f766e" }}>
                    {t("restMode.pausedPill")}
                  </Text>
                </View>
              ) : null}
            </View>
          </SoftBar>
        </View>

        <View className="-mt-4 mb-1 items-center">
          <HealthStatusSprite healthRatio={healthRatio} />
        </View>

        <Text
          className="mb-3 text-center text-neutral-900"
          style={{
            fontFamily: Pixelify.bold,
            fontSize: isDead ? 28 : 24,
            textTransform: isDead ? "uppercase" : "none",
            letterSpacing: isDead ? 0.5 : 0,
            color: resting ? "#0f766e" : "#171717",
          }}
        >
          {healthTitle}
        </Text>
        <Text
          className="mb-5 text-center text-neutral-500"
          style={{ fontFamily: Pixelify.regular, fontSize: 13, lineHeight: 19 }}
        >
          {healthSubtitle}
        </Text>

        <View
          className="relative mb-3 overflow-hidden rounded-2xl px-4"
          style={{
            backgroundColor: "#f5f5f5",
            shadowColor: "#000",
            shadowOffset: { width: 0, height: 2 },
            shadowOpacity: 0.06,
            shadowRadius: 8,
            elevation: 2,
          }}
        >
          <View className="pt-1">
            <StatRow
              icon="flag-outline"
              label={t("health.stats.goalsCompletedToday")}
              value={t("health.stats.goalsCompletedValue", {
                done: goalsDone,
                total: goalsTotal,
              })}
            />
            <StatRow
              icon="flame-outline"
              label={t("health.stats.goalStreak")}
              value={t("health.stats.goalStreakValue", { count: goalStreak })}
            />
            <StatRow
              icon="footsteps"
              label={t("health.stats.distanceWalked")}
              value={t("health.stats.distanceWalkedValue", {
                distance: distanceMiles,
              })}
            />
            <StatRow
              icon="briefcase-outline"
              label={t("health.stats.hoursStudied")}
              value={formatHours(hoursStudied)}
            />
          </View>
        </View>

        {/* Rest / Sick Day Mode Card (Luarly+; the free build leaves it out) */}
        {MONETIZATION_ENABLED ? (
          <Pressable
            onPress={() => promptToggleRestMode(isPlus)}
            accessibilityRole="button"
            accessibilityLabel={t("restMode.title")}
            accessibilityState={{ checked: resting }}
            className="mb-4 flex-row items-center gap-3 rounded-2xl px-4 py-3.5 active:opacity-85"
            style={{
              backgroundColor: resting ? "#f0fdfa" : "#f5f5f5",
              borderWidth: 1.5,
              borderColor: resting ? "#99f6e4" : "#ececec",
            }}
          >
            <View
              className="size-10 items-center justify-center rounded-xl"
              style={{ backgroundColor: resting ? "#ccfbf1" : "#0d948818" }}
            >
              <Ionicons
                name={resting ? "shield-checkmark" : "shield-checkmark-outline"}
                size={20}
                color="#0d9488"
              />
            </View>
            <View className="min-w-0 flex-1">
              <Text
                className="text-sm text-neutral-900"
                style={{ fontFamily: Pixelify.bold }}
              >
                {t("restMode.title")}
              </Text>
              <Text
                className="mt-0.5 text-xs"
                style={{
                  fontFamily: Pixelify.regular,
                  color: resting ? "#0f766e" : "#737373",
                }}
              >
                {restSublabel}
              </Text>
            </View>
            {!isPlus ? (
              <View
                className="flex-row items-center gap-1 rounded-full px-2.5 py-1"
                style={{ backgroundColor: "#fef3c7", borderWidth: 1, borderColor: "#f3d98b" }}
              >
                <Ionicons name="sparkles" size={11} color="#b45309" />
                <Text style={{ fontFamily: Pixelify.bold, fontSize: 10, color: "#92400e" }}>
                  {t("luarlyPlus.limits.plusBadge")}
                </Text>
              </View>
            ) : resting ? (
              <View
                className="flex-row items-center gap-1 rounded-full px-2.5 py-1"
                style={{ backgroundColor: "#0d9488" }}
              >
                {lockedOnToday ? <Ionicons name="lock-closed" size={10} color="#ffffff" /> : null}
                <Text style={{ fontFamily: Pixelify.bold, fontSize: 11, color: "#ffffff" }}>
                  {t("restMode.onBadge")}
                </Text>
              </View>
            ) : (
              <View
                className="rounded-full px-2.5 py-1"
                style={{
                  backgroundColor: lockedOffToday ? "#e5e5e5" : "#ffffff",
                  borderWidth: 1,
                  borderColor: "#d4d4d4",
                }}
              >
                <Text
                  style={{
                    fontFamily: Pixelify.bold,
                    fontSize: 11,
                    color: lockedOffToday ? "#a3a3a3" : "#525252",
                  }}
                >
                  {t("restMode.offBadge")}
                </Text>
              </View>
            )}
          </Pressable>
        ) : null}

        <Pressable
          onPress={() => router.back()}
          className="mb-3 items-center rounded-xl py-4 active:opacity-90"
          style={{ backgroundColor: LUA_GREEN }}
        >
          <Text
            className="text-base uppercase text-white"
            style={{ fontFamily: Pixelify.bold, letterSpacing: 0.5 }}
          >
            {t("health.actions.back")}
          </Text>
        </Pressable>

        <Pressable
          onPress={() => router.push("/stats")}
          className="items-center rounded-xl border border-neutral-200 bg-neutral-50 py-4 active:opacity-90"
        >
          <Text
            className="text-base text-neutral-700"
            style={{ fontFamily: Pixelify.medium }}
          >
            {t("health.actions.viewLastSessionStats")}
          </Text>
        </Pressable>
      </ScrollView>
    </View>
  );
}
