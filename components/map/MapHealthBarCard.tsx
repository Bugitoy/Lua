import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import { memo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { type LayoutChangeEvent, Pressable, Text, View } from "react-native";

import { DualLuaSessionView } from "@/components/coop/DualLuaSessionView";
import { StudyProgressRingSkia } from "@/components/map/StudyProgressRingSkia";
import { REST_BAR, SOFT_BAR, SoftBar } from "@/components/profile/SoftBar";
import { Pixelify } from "@/constants/fonts";
import { LUA_GREEN } from "@/constants/mapAssets";
import type { NearbyCoopFriend } from "@/lib/coop";
import { useRestMode } from "@/lib/restMode";
import { useStudySessionSelector } from "@/lib/studySession";

export type MapHealthBarData = {
  healthRatio: number;
  studyEligible: boolean;
  isStudying: boolean;
  studyGoalLabel?: string;
  /** The goal's type name ("Meal"), or null for a goal with no type, whose time isn't kept. */
  timerTypeLabel?: string | null;
  /** True when the goal is a Work goal (only Work timers earn timer XP). */
  isWorkMode?: boolean;
  /** Friends checked in or studying within 50 m of the active goal. */
  coopPartners?: NearbyCoopFriend[];
  /** Whether the Map tab is currently visible (pauses Skia animation when blurred). */
  screenFocused?: boolean;
  onBeginStudy?: () => void;
  onStopStudy?: () => void;
};

type MapHealthBarCardProps = MapHealthBarData;

function formatStudyElapsed(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${hours}h ${String(minutes).padStart(2, "0")}m ${String(seconds).padStart(2, "0")}s`;
}

/** Isolates the 1-second timer tick so only this text node re-renders every second. */
const StudyElapsedText = memo(function StudyElapsedText({
  isStudying,
  timerTypeLabel,
}: {
  isStudying: boolean;
  timerTypeLabel: string | null;
}) {
  const { t } = useTranslation();
  const elapsedMs = useStudySessionSelector((s) => (isStudying ? s.elapsedMs : 0));
  return (
    <Text
      className="mt-0.5 text-xs"
      style={{ fontFamily: Pixelify.medium, color: LUA_GREEN }}
    >
      {timerTypeLabel ? t("map.timer.typeTime", { type: timerTypeLabel }) : t("map.timer.untypedTime")}:{" "}
      {formatStudyElapsed(elapsedMs)}
    </Text>
  );
});

/**
 * The Health Bar + optional goal timer block, shared between the standalone
 * phone top card and the unified tablet "You" card.
 */
export const HealthBarSection = memo(function HealthBarSection({
  healthRatio,
  studyEligible,
  isStudying,
  studyGoalLabel,
  timerTypeLabel = null,
  isWorkMode = false,
  coopPartners = [],
  screenFocused = true,
  onBeginStudy,
  onStopStudy,
  headerRight,
}: MapHealthBarData & { headerRight?: ReactNode }) {
  const { t } = useTranslation();
  const restMode = useRestMode();
  const resting = restMode.active;
  const timerXpLive = useStudySessionSelector((s) => (isStudying ? s.timerXpLive : 0));
  const timerCapReached = useStudySessionSelector((s) => isStudying && s.timerCapReached);
  const shouldShowStudyRow = studyEligible || isStudying;

  const openHealthStatus = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    router.push("/health-status");
  };

  const healthLabel = `${t("map.healthBar.title")} ${Math.round(healthRatio * 100)}%`;

  const restBadge = resting ? (
    <View
      className="flex-row items-center gap-1 rounded-full px-2 py-0.5"
      style={{ backgroundColor: "#ccfbf1" }}
    >
      <Ionicons name="shield-checkmark" size={11} color="#0f766e" />
      <Text style={{ fontFamily: Pixelify.bold, fontSize: 10, color: "#0f766e" }}>
        {t("restMode.mapBadge")}
      </Text>
    </View>
  ) : null;

  const progressBar = (
    <View className="mt-1.5">
      <SoftBar
        progress={healthRatio}
        height={32}
        fillColor={resting ? REST_BAR.fill : SOFT_BAR.fill}
        borderColor={resting ? REST_BAR.borderColor : SOFT_BAR.borderColor}
        accessibilityLabel={healthLabel}
      >
        <Text
          className="px-3"
          style={{
            fontFamily: Pixelify.bold,
            fontSize: 12,
            color: resting ? REST_BAR.ink : SOFT_BAR.ink,
          }}
        >
          {`${Math.round(healthRatio * 100)}%`}
        </Text>
      </SoftBar>
    </View>
  );

  return (
    <>
      {headerRight ? (
        <>
          <View className="flex-row items-center justify-between gap-2">
            <Pressable
              onPress={openHealthStatus}
              accessibilityRole="button"
              accessibilityLabel={healthLabel}
              className="flex-1 flex-row items-center gap-2 active:opacity-80"
            >
              <Text
                className="text-left text-sm text-neutral-800"
                style={{ fontFamily: Pixelify.bold }}
              >
                {t("map.healthBar.title")}
              </Text>
              {restBadge}
            </Pressable>
            {headerRight}
          </View>
          <Pressable
            onPress={openHealthStatus}
            accessibilityRole="button"
            accessibilityLabel={healthLabel}
            className="active:opacity-80"
          >
            {progressBar}
          </Pressable>
        </>
      ) : (
        <Pressable
          onPress={openHealthStatus}
          accessibilityRole="button"
          accessibilityLabel={healthLabel}
          className="active:opacity-80"
        >
          <View className="flex-row items-center justify-between">
            <Text
              className="text-left text-sm text-neutral-800"
              style={{ fontFamily: Pixelify.bold }}
            >
              {t("map.healthBar.title")}
            </Text>
            {restBadge}
          </View>
          {progressBar}
        </Pressable>
      )}

      {shouldShowStudyRow ? (
        <View className="mt-2.5 rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2.5">
          <Text
            numberOfLines={1}
            className="text-xs text-neutral-700"
            style={{ fontFamily: Pixelify.semibold }}
          >
            {studyGoalLabel ?? t("map.timer.nearby")}
          </Text>
          <StudyElapsedText isStudying={isStudying} timerTypeLabel={timerTypeLabel} />
          {timerTypeLabel ? null : (
            <Text className="mt-0.5 text-[11px] text-neutral-500" style={{ fontFamily: Pixelify.regular }}>
              {t("map.timer.untypedHint")}
            </Text>
          )}
          {coopPartners.length > 0 ? (
            <DualLuaSessionView
              partners={coopPartners}
              isStudying={isStudying}
              isWorkMode={isWorkMode}
              timerXpLive={timerXpLive}
              active={screenFocused}
            />
          ) : null}
          <Pressable
            onPress={isStudying ? onStopStudy : onBeginStudy}
            disabled={!isStudying && !studyEligible}
            className="mt-2 items-center rounded-lg py-2 active:opacity-80"
            style={{
              backgroundColor: isStudying ? "#ef4444" : LUA_GREEN,
              opacity: !isStudying && !studyEligible ? 0.5 : 1,
            }}
          >
            <Text
              className="text-sm text-white"
              style={{ fontFamily: Pixelify.bold }}
            >
              {isStudying ? t("map.timer.stop") : t("map.timer.start")}
            </Text>
          </Pressable>
          {isStudying && isWorkMode && (timerCapReached || (coopPartners.length === 0 && timerXpLive > 0)) ? (
            <View className="mt-1 flex-row items-center justify-between gap-2">
              {timerCapReached ? (
                <Text
                  className="shrink text-[11px]"
                  style={{ fontFamily: Pixelify.medium, color: "#737373" }}
                >
                  {t("map.timer.dailyCapReached")}
                </Text>
              ) : null}
              {coopPartners.length === 0 && timerXpLive > 0 ? (
                <View className="rounded-full bg-amber-100 px-2 py-0.5">
                  <Text style={{ fontFamily: Pixelify.bold, fontSize: 10, color: "#b45309" }}>
                    +{timerXpLive} XP
                  </Text>
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}
    </>
  );
});

export const MapHealthBarCard = memo(function MapHealthBarCard(props: MapHealthBarCardProps) {
  const { isStudying, screenFocused = true } = props;
  const studyStartedAtMs = useStudySessionSelector((s) => (isStudying ? s.startedAtMs : null));
  const [cardSize, setCardSize] = useState({ width: 0, height: 0 });

  const onCardLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setCardSize((prev) =>
      prev.width === width && prev.height === height ? prev : { width, height },
    );
  };

  return (
    <View className="mt-2 items-center px-4" pointerEvents="box-none">
      <View
        className="relative w-full max-w-[340px]"
        style={{ overflow: "visible" }}
        onLayout={onCardLayout}
        pointerEvents="auto"
      >
        <StudyProgressRingSkia
          width={cardSize.width}
          height={cardSize.height}
          isStudying={isStudying}
          studyStartedAtMs={studyStartedAtMs}
          active={screenFocused}
        />

        <View
          className="rounded-2xl bg-white p-3"
          style={{
            shadowColor: "#000",
            shadowOffset: { width: 0, height: 4 },
            shadowOpacity: 0.12,
            shadowRadius: 12,
            elevation: 6,
          }}
        >
          <HealthBarSection {...props} />
        </View>
      </View>
    </View>
  );
});
