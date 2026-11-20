import { Ionicons } from "@expo/vector-icons";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { formatXp } from "@/components/achievements/theme";
import { Pixelify } from "@/constants/fonts";
import { LUA_GREEN } from "@/constants/mapAssets";
import { formatHours } from "@/lib/formatters";
import { getAppLocale } from "@/lib/i18n/formatLocale";
import { DAILY_STEP_GOAL } from "@/lib/walkingRules";

const STREAK_ORANGE = "#f97316";
const TRACK_GREY = "#e5e7eb";
/** More goals than this make the segments too thin; the bar is then one continuous fill. */
const MAX_SEGMENTS = 12;

type TodaySummaryCardProps = {
  goalsDone: number;
  goalsTotal: number;
  goalStreak: number;
  stepsToday: number;
  distanceMiles: number;
  hoursWorked: number;
};

/**
 * Today on the Profile screen: goals done out of today's goals with the
 * streak, a bar with one segment per goal, then steps, distance and work
 * time in three tinted tiles.
 */
export function TodaySummaryCard({
  goalsDone,
  goalsTotal,
  goalStreak,
  stepsToday,
  distanceMiles,
  hoursWorked,
}: TodaySummaryCardProps) {
  const { t } = useTranslation();
  const locale = getAppLocale();
  const stepPercent = Math.min(100, Math.round((stepsToday / DAILY_STEP_GOAL) * 100));
  const streakOn = goalStreak > 0;

  return (
    <View
      className="mb-4 rounded-3xl bg-white p-3.5"
      style={{
        shadowColor: "#000",
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.06,
        shadowRadius: 8,
        elevation: 2,
      }}
    >
      {/* GOALS TODAY · 1 / 4, and the streak */}
      <View className="flex-row items-start justify-between gap-3">
        <View className="min-w-0 shrink">
          <Text
            className="uppercase"
            style={{ fontFamily: Pixelify.semibold, fontSize: 10, letterSpacing: 1.4, color: "#737373" }}
          >
            {t("profile.summary.goalsToday")}
          </Text>
          <View className="mt-0.5 flex-row items-baseline">
            <Text style={{ fontFamily: Pixelify.bold, fontSize: 22, lineHeight: 26, color: "#171717" }}>
              {goalsDone}
            </Text>
            <Text style={{ fontFamily: Pixelify.semibold, fontSize: 14, color: "#737373" }}>
              {` / ${goalsTotal}`}
            </Text>
          </View>
        </View>
        <View
          accessible
          accessibilityLabel={t("profile.summary.streak", { count: goalStreak })}
          className="flex-row items-center gap-1 rounded-full px-2.5 py-1"
          style={{ backgroundColor: streakOn ? STREAK_ORANGE : "#f5f5f5" }}
        >
          <Ionicons name="flame" size={12} color={streakOn ? "#ffffff" : "#a3a3a3"} />
          <Text style={{ fontFamily: Pixelify.bold, fontSize: 12, color: streakOn ? "#ffffff" : "#a3a3a3" }}>
            {goalStreak}
          </Text>
        </View>
      </View>

      <GoalSegments done={goalsDone} total={goalsTotal} />

      {/* Steps, distance, work time */}
      <View className="mt-3 flex-row gap-2">
        <Tile
          icon="walk"
          accent={LUA_GREEN}
          background="#ecfdf3"
          value={formatXp(stepsToday, locale)}
          label={t("profile.summary.stepsPercent", { percent: stepPercent })}
        />
        <Tile
          icon="footsteps"
          accent="#2563eb"
          background="#eff6ff"
          value={`${distanceMiles} ${t("units.milesShort")}`}
          label={t("profile.summary.walked")}
        />
        <Tile
          icon="briefcase"
          accent="#7c3aed"
          background="#f5f3ff"
          value={formatHours(hoursWorked)}
          label={t("profile.summary.worked")}
        />
      </View>
    </View>
  );
}

/** One segment per goal, green once done; a single continuous bar when there are many goals. */
function GoalSegments({ done, total }: { done: number; total: number }) {
  const height = 5;
  if (total > MAX_SEGMENTS) {
    return (
      <View className="mt-2.5 overflow-hidden rounded-full" style={{ height, backgroundColor: TRACK_GREY }}>
        <View
          className="h-full rounded-full"
          style={{ width: `${Math.min(100, (done / total) * 100)}%`, backgroundColor: LUA_GREEN }}
        />
      </View>
    );
  }
  return (
    <View className="mt-2.5 flex-row" style={{ gap: 4 }}>
      {Array.from({ length: Math.max(1, total) }, (_, i) => (
        <View
          key={i}
          className="flex-1 rounded-full"
          style={{ height, backgroundColor: i < done ? LUA_GREEN : TRACK_GREY }}
        />
      ))}
    </View>
  );
}

function Tile({
  icon,
  accent,
  background,
  value,
  label,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  accent: string;
  background: string;
  value: string;
  label: string;
}) {
  return (
    <View className="min-w-0 flex-1 rounded-2xl p-2.5" style={{ backgroundColor: background }}>
      <Ionicons name={icon} size={14} color={accent} />
      <Text
        className="mt-1"
        style={{ fontFamily: Pixelify.bold, fontSize: 14, color: "#171717" }}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.7}
      >
        {value}
      </Text>
      <Text className="mt-0.5" style={{ fontFamily: Pixelify.medium, fontSize: 10, color: accent }} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}
