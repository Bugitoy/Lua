import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { FriendCompareModal, type FriendCompareTarget } from "@/components/friends/FriendCompareModal";
import { LeaderboardControls } from "@/components/leaderboard/LeaderboardControls";
import { LeaderRow, MyLeaderRow } from "@/components/leaderboard/LeaderRow";
import { formatXp } from "@/components/achievements/theme";
import { typeHours } from "@/components/stats/calendarMetrics";
import { DayDetailCard } from "@/components/stats/DayDetailCard";
import { DropdownMenu } from "@/components/stats/DropdownMenu";
import { StepCalendar } from "@/components/stats/StepCalendar";
import { Pixelify } from "@/constants/fonts";
import { LUA_GREEN } from "@/constants/mapAssets";
import { MONETIZATION_ENABLED } from "@/constants/monetization";
import { freeHistoryCutoffDay } from "@/constants/tierLimits";
import { useIsPlus } from "@/lib/billing";
import { weekDays } from "@/lib/calendarGrid";
import { useDayHistory, type DayRecord } from "@/lib/dayHistory";
import { formatHours } from "@/lib/formatters";
import { goalTypeName, isWorkType, useGoalTypes, WORK_TYPE_ID } from "@/lib/goalTypes";
import { getAppLocale } from "@/lib/i18n/formatLocale";
import {
  rankLeaderboard,
  useFriendsLeaderboard,
  useLeaderValue,
  useMyLeaderEntry,
  type LeaderboardPeriod,
  type LeaderboardSortKey,
} from "@/lib/leaderboard";
import { openLuarlyPlusScreen } from "@/lib/plusUpsell";
import { useTodayRecord } from "@/lib/todayRecord";
import { useScreenLayout, WIDE_MAX_WIDTH } from "@/lib/screenLayout";

/** Players shown on the Stats page before "See full leaderboard". */
const LEADER_PREVIEW = 3;

const CARD_SHADOW = {
  shadowColor: "#000",
  shadowOffset: { width: 0, height: 2 },
  shadowOpacity: 0.06,
  shadowRadius: 8,
  elevation: 2,
} as const;

const MILES_PER_METER = 0.000621371;

// ─── Screen ───────────────────────────────────────────────────────────────────

export default function StatsScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { gutter, isExpanded } = useScreenLayout();
  const history = useDayHistory();
  const todayRecord = useTodayRecord();
  const isPlus = useIsPlus();
  const freeCutoffDay = useMemo(() => freeHistoryCutoffDay(todayRecord.day), [todayRecord.day]);
  const [calendarDay, setCalendarDay] = useState(todayRecord.day);
  /** The week on screen in the calendar's Week view; null in Month and Year, where the picked day's week is used. */
  const [shownWeekDay, setShownWeekDay] = useState<string | null>(todayRecord.day);
  const [leaderSort, setLeaderSort] = useState<LeaderboardSortKey>("goals");
  const [leaderPeriod, setLeaderPeriod] = useState<LeaderboardPeriod>("today");
  const [selectedFriend, setSelectedFriend] = useState<FriendCompareTarget | null>(null);
  const leaderValue = useLeaderValue();

  // Which goal type's time the calendar's time metric, the weekly average and
  // the day card show. Starts on Work, the number the leaderboard uses.
  const goalTypes = useGoalTypes();
  const [timeType, setTimeType] = useState(WORK_TYPE_ID);
  // A type deleted while chosen falls back to Work.
  useEffect(() => {
    if (!goalTypes.some((type) => type.id === timeType)) setTimeType(WORK_TYPE_ID);
  }, [goalTypes, timeType]);
  const chosenType = goalTypes.find((type) => type.id === timeType);
  const showsWork = isWorkType(timeType);

  // Averages for the Monday–Sunday week on screen in the Week view (or, in Month
  // and Year, the picked day's week), over its unlocked days so far. A day with
  // nothing saved counts as zero.
  const averageWeek = useMemo(() => {
    const days = weekDays(shownWeekDay ?? calendarDay);
    const elapsed = days.filter((d) => d <= todayRecord.day);
    const counted = isPlus ? elapsed : elapsed.filter((d) => d >= freeCutoffDay);
    const locked = !isPlus && elapsed.length > 0 && counted.length === 0;
    const records = counted.map((d) => (d === todayRecord.day ? todayRecord : history[d]));
    const average = (pick: (r: DayRecord) => number) =>
      counted.length > 0 ? records.reduce((s, r) => s + (r ? pick(r) : 0), 0) / counted.length : 0;
    return {
      locked,
      steps: average((r) => r.steps),
      miles: average((r) => r.meters * MILES_PER_METER),
      timeHours: average((r) => typeHours(r, timeType)),
    };
  }, [shownWeekDay, calendarDay, history, todayRecord, timeType, isPlus, freeCutoffDay]);

  const averages = [
    {
      icon: "walk-outline" as const,
      label: t("stats.day.steps"),
      accent: LUA_GREEN,
      value: averageWeek.locked ? t("common.emDash") : formatXp(Math.round(averageWeek.steps), getAppLocale()),
    },
    {
      icon: "footsteps" as const,
      label: t("stats.summary.distance"),
      accent: "#3b82f6",
      value: averageWeek.locked
        ? t("common.emDash")
        : t("stats.summary.distanceValue", { distance: averageWeek.miles.toFixed(1) }),
    },
    {
      icon: showsWork || !chosenType ? ("briefcase-outline" as const) : chosenType.icon,
      label:
        showsWork || !chosenType
          ? t("stats.averages.workTime")
          : t("stats.time.typeTime", { type: goalTypeName(chosenType) }),
      accent: "#8b5cf6",
      value: averageWeek.locked ? t("common.emDash") : formatHours(averageWeek.timeHours),
      // Tapping it picks which type's time to show, like the calendar's menu.
      chooseType: true,
    },
  ];

  const me = useMyLeaderEntry(leaderPeriod);
  const { status: boardStatus, friends: boardFriends, refresh: refreshBoard } = useFriendsLeaderboard(leaderPeriod);
  const board = useMemo(() => rankLeaderboard(boardFriends, leaderSort, me), [boardFriends, leaderSort, me]);
  const preview = board.players.slice(0, LEADER_PREVIEW);

  useFocusEffect(
    useCallback(() => {
      void refreshBoard();
    }, [refreshBoard]),
  );

  // Stacked on phones and portrait tablets; side by side on landscape tablets.
  const weekSection = (
    <>
      {/* Averages for the calendar's chosen week */}
      <SectionLabel>{t("stats.averages.weekTitle")}</SectionLabel>
      <View className="mb-5 flex-row gap-2.5">
        {averages.map((card) => {
          // The wrapper below sets the width; flex-1 here would start the card at zero height
          // inside it, so the cards collapsed and their numbers shrank when the screen re-laid out.
          const body = (
            <View className="min-w-0 rounded-2xl bg-white p-3" style={[CARD_SHADOW, { flexGrow: 1 }]}>
              <View className="mb-3 flex-row items-center justify-between">
                <View
                  className="size-9 items-center justify-center rounded-xl"
                  style={{ backgroundColor: `${card.accent}15` }}
                >
                  <Ionicons name={card.icon} size={17} color={card.accent} />
                </View>
                {averageWeek.locked ? (
                  <Ionicons name="lock-closed" size={13} color="#d97706" />
                ) : null}
              </View>
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.7}
                className={averageWeek.locked ? "text-neutral-300" : "text-neutral-900"}
                style={{ fontFamily: Pixelify.bold, fontSize: 18 }}
              >
                {card.value}
              </Text>
              <Text numberOfLines={1} className="text-neutral-500" style={{ fontFamily: Pixelify.regular, fontSize: 11 }}>
                {card.label}
              </Text>
            </View>
          );
          if (averageWeek.locked) {
            // The free build has nothing to upgrade to, so the card just shows its dashes.
            if (!MONETIZATION_ENABLED) {
              return (
                <View key={"chooseType" in card ? "time" : card.label} className="min-w-0 flex-1">
                  {body}
                </View>
              );
            }
            return (
              <Pressable
                key={"chooseType" in card ? "time" : card.label}
                onPress={() => openLuarlyPlusScreen()}
                accessibilityRole="button"
                className="min-w-0 flex-1 active:opacity-80"
              >
                {body}
              </Pressable>
            );
          }
          return "chooseType" in card ? (
            <View key="time" className="min-w-0 flex-1">
              <DropdownMenu
                value={timeType}
                options={goalTypes.map((type) => ({ value: type.id, label: goalTypeName(type) }))}
                onChange={setTimeType}
                align="right"
                accessibilityLabel={t("stats.time.choose")}
                renderTrigger={() => body}
              />
            </View>
          ) : (
            <View key={card.label} className="min-w-0 flex-1">
              {body}
            </View>
          );
        })}
      </View>

      {/* Calendar + the tapped day */}
      <StepCalendar
        history={history}
        today={todayRecord}
        selectedDay={calendarDay}
        onSelectDay={setCalendarDay}
        onShownWeekChange={setShownWeekDay}
        timeType={timeType}
        onTimeTypeChange={setTimeType}
      />
    </>
  );
  const daySection = (
    <>
      <DayDetailCard
        day={calendarDay}
        todayDay={todayRecord.day}
        record={calendarDay === todayRecord.day ? todayRecord : history[calendarDay]}
        isToday={calendarDay === todayRecord.day}
        timeType={timeType}
      />

      {/* Leaderboard */}
      <View className="mt-2">
        <LeaderboardControls
          period={leaderPeriod}
          onPeriodChange={setLeaderPeriod}
          sort={leaderSort}
          onSortChange={setLeaderSort}
        />
      </View>
      <View className="overflow-hidden rounded-2xl bg-white" style={CARD_SHADOW}>
        {preview.map(({ entry, rank }) => (
          <View key={entry.id}>
            <LeaderRow
              entry={entry}
              rank={rank}
              value={leaderValue(entry, leaderSort)}
              onPress={() =>
                setSelectedFriend({
                  id: entry.id,
                  displayName: entry.name,
                  username: entry.username,
                  look: entry.look,
                  streak: entry.streak,
                  isPlus: entry.isPlus,
                  ...(leaderPeriod === "today"
                    ? {
                        todayGoalsDone: entry.goalsDone,
                        todayGoalsTotal: entry.goalsTotal,
                        todayDistanceMiles: entry.distanceMiles,
                        todayWorkHours: entry.hoursStudied,
                      }
                    : {}),
                })
              }
            />
            <View className="mx-4 h-px bg-neutral-100" />
          </View>
        ))}
        <MyLeaderRow entry={me} rank={board.myRank} value={leaderValue(me, leaderSort)} />
        {boardStatus === "signedOut" ? (
          <>
            <View className="mx-4 h-px bg-neutral-100" />
            <View className="items-center px-5 py-4">
              <Text className="text-center text-xs text-neutral-500" style={{ fontFamily: Pixelify.regular }}>
                {t("stats.leaderboard.signInPrompt")}
              </Text>
              <Pressable
                onPress={() => router.push("/sign-in")}
                accessibilityRole="button"
                className="mt-2.5 flex-row items-center gap-1 rounded-xl px-4 py-2 active:opacity-80"
                style={{ backgroundColor: `${LUA_GREEN}15` }}
              >
                <Text style={{ fontFamily: Pixelify.bold, fontSize: 13, color: LUA_GREEN }}>
                  {t("profile.rows.signIn")}
                </Text>
                <Ionicons name="chevron-forward" size={14} color={LUA_GREEN} />
              </Pressable>
            </View>
          </>
        ) : boardStatus === "loading" && preview.length === 0 ? (
          <>
            <View className="mx-4 h-px bg-neutral-100" />
            <ActivityIndicator className="my-4" color={LUA_GREEN} />
          </>
        ) : boardStatus === "error" && preview.length === 0 ? (
          <>
            <View className="mx-4 h-px bg-neutral-100" />
            <View className="items-center px-5 py-4">
              <Text className="text-center text-xs text-neutral-500" style={{ fontFamily: Pixelify.regular }}>
                {t("stats.leaderboard.loadError")}
              </Text>
              <Pressable
                onPress={() => void refreshBoard()}
                accessibilityRole="button"
                className="mt-2 py-1 active:opacity-70"
              >
                <Text style={{ fontFamily: Pixelify.bold, fontSize: 13, color: LUA_GREEN }}>
                  {t("stats.leaderboard.retry")}
                </Text>
              </Pressable>
            </View>
          </>
        ) : preview.length === 0 ? (
          <>
            <View className="mx-4 h-px bg-neutral-100" />
            <View className="items-center px-5 py-4">
              <Text className="text-center text-xs text-neutral-500" style={{ fontFamily: Pixelify.regular }}>
                {t("stats.leaderboard.emptyFriends")}
              </Text>
              <Pressable
                onPress={() => router.push("/friends")}
                accessibilityRole="button"
                className="mt-2.5 flex-row items-center gap-1 rounded-xl px-4 py-2 active:opacity-80"
                style={{ backgroundColor: `${LUA_GREEN}15` }}
              >
                <Text style={{ fontFamily: Pixelify.bold, fontSize: 13, color: LUA_GREEN }}>
                  {t("stats.leaderboard.addFriends")}
                </Text>
                <Ionicons name="chevron-forward" size={14} color={LUA_GREEN} />
              </Pressable>
            </View>
          </>
        ) : (
          <Pressable
            onPress={() => router.push({ pathname: "/leaderboard", params: { period: leaderPeriod, sort: leaderSort } })}
            accessibilityRole="button"
            className="flex-row items-center justify-center gap-1 py-3.5 active:bg-neutral-50"
          >
            <Text style={{ fontFamily: Pixelify.bold, fontSize: 13, color: LUA_GREEN }}>
              {t("stats.leaderboard.seeFull")}
            </Text>
            <Ionicons name="chevron-forward" size={14} color={LUA_GREEN} />
          </Pressable>
        )}
      </View>
    </>
  );

  return (
    <View className="flex-1 bg-neutral-100">
      <ScrollView
        className="flex-1"
        contentContainerStyle={{
          paddingTop: insets.top + 12,
          paddingHorizontal: isExpanded ? gutter(24, WIDE_MAX_WIDTH) : gutter(24),
          paddingBottom: insets.bottom + 100,
        }}
        showsVerticalScrollIndicator={false}
      >
        <Text className="mb-5 text-3xl text-neutral-900" style={{ fontFamily: Pixelify.bold }}>
          {t("stats.title")}
        </Text>

        {isExpanded ? (
          <View className="flex-row items-start" style={{ gap: 24 }}>
            <View className="min-w-0 flex-1">{weekSection}</View>
            {/* Starts level with the cards under the left pane's section label. */}
            <View className="min-w-0 flex-1" style={{ paddingTop: 26 }}>{daySection}</View>
          </View>
        ) : (
          <>
            {weekSection}
            {daySection}
          </>
        )}
      </ScrollView>

      <FriendCompareModal
        friend={selectedFriend}
        onClose={() => setSelectedFriend(null)}
        onFriendRemoved={() => void refreshBoard()}
      />
    </View>
  );
}

function SectionLabel({ children }: { children: string }) {
  return (
    <Text
      className="mb-2.5 ml-1 text-xs uppercase tracking-widest text-neutral-400"
      style={{ fontFamily: Pixelify.semibold }}
    >
      {children}
    </Text>
  );
}
