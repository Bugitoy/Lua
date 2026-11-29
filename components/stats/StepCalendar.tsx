import { Ionicons } from "@expo/vector-icons";
import { createContext, useContext, useState, type ReactNode } from "react";
import { Image, Pressable, Text, View, type LayoutChangeEvent } from "react-native";
import { useTranslation } from "react-i18next";

import { renderMiniMonthBitmap, type MiniMonthCell } from "@/components/schedule/miniMonthBitmap";
import { BarChart, type ChartBar } from "@/components/stats/BarChart";
import {
  METRICS,
  formatMetric,
  metricShade,
  metricTotal,
  metricValue,
  timeTargetHours,
  typeHours,
  type MetricKey,
} from "@/components/stats/calendarMetrics";
import { DropdownMenu } from "@/components/stats/DropdownMenu";
import { LockedHistoryPrompt } from "@/components/stats/LockedHistoryCard";
import { MetricButtons } from "@/components/stats/MetricButtons";
import { Pixelify } from "@/constants/fonts";
import { LUA_GREEN } from "@/constants/mapAssets";
import { MONETIZATION_ENABLED } from "@/constants/monetization";
import { FREE_HISTORY_WINDOW_DAYS, freeHistoryCutoffDay } from "@/constants/tierLimits";
import { useIsPlus } from "@/lib/billing";
import { addDays, daysIn, monthWeeks, shiftPeriod, weekDays, type CalendarView, type Week } from "@/lib/calendarGrid";
import { startOfDay } from "@/lib/dayKey";
import { isStreakDay, type DayHistory, type DayRecord } from "@/lib/dayHistory";
import { goalTypeName, isWorkType, useGoalTypes } from "@/lib/goalTypes";
import { formatAppDate, getAppLocale, getWeekdayLabels } from "@/lib/i18n/formatLocale";
import { useDailyStepGoal } from "@/lib/stepGoal";
import { DAILY_STEP_GOAL } from "@/lib/walkingRules";

const VIEWS: CalendarView[] = ["week", "month", "year"];

type StepCalendarProps = {
  history: DayHistory;
  /** Today's live record. */
  today: DayRecord;
  selectedDay: string;
  onSelectDay: (day: string) => void;
  /** Week view: a day in the week on screen, sent whenever it changes; null in the Month and Year views. */
  onShownWeekChange?: (dayInWeek: string | null) => void;
  /** Which goal type's time the Work metric shows (Work itself by default). */
  timeType: string;
  onTimeTypeChange: (typeId: string) => void;
};

/** Hours for a full-colour day in the time metric: 8 for Work, 2 for other types. */
const TimeTargetContext = createContext(8);
/** Active daily step goal used as fallback for records that predate per-day stepGoal saving. */
const StepGoalContext = createContext(DAILY_STEP_GOAL);

const GAP = 6;
const YEAR_COLS = 3;
const YEAR_COL_GAP = 4;
const YEAR_CELL_GAP = 1.25;
const TODAY_RING = "#f59e0b";
const SELECTED_RING = "#111827";

const CARD_SHADOW = {
  shadowColor: "#000",
  shadowOffset: { width: 0, height: 2 },
  shadowOpacity: 0.06,
  shadowRadius: 8,
  elevation: 2,
} as const;

/**
 * The Stats calendar: a Week / Month / Year menu, the four metric
 * buttons, then the chart or grid for that period in the metric's colours.
 */
export function StepCalendar({
  history,
  today,
  selectedDay,
  onSelectDay,
  onShownWeekChange,
  timeType,
  onTimeTypeChange,
}: StepCalendarProps) {
  const { t } = useTranslation();
  const goalTypes = useGoalTypes();
  const isPlus = useIsPlus();
  const stepGoal = useDailyStepGoal();
  const lockedBeforeDay = isPlus ? null : freeHistoryCutoffDay(today.day);
  const [view, setView] = useState<CalendarView>("week");
  const [metric, setMetric] = useState<MetricKey>("goals");
  const [anchor, setAnchor] = useState(today.day);
  const [width, setWidth] = useState(0);

  /** Moves the calendar, telling the Stats page which week is on screen. */
  const show = (nextView: CalendarView, nextAnchor: string) => {
    setView(nextView);
    setAnchor(nextAnchor);
    onShownWeekChange?.(nextView === "week" ? nextAnchor : null);
  };

  const rawRecordFor = (day: string): DayRecord | undefined => (day === today.day ? today : history[day]);
  // For another goal type, the time metric reads that type's hours in place of
  // hours worked, so every chart, square and label below shows the chosen type.
  const otherType = metric === "work" && !isWorkType(timeType);
  const recordFor = (day: string): DayRecord | undefined => {
    const record = rawRecordFor(day);
    return otherType && record ? { ...record, workHours: typeHours(record, timeType) } : record;
  };
  const chosenType = goalTypes.find((type) => type.id === timeType);

  const nextStart = shiftPeriod(anchor, view, 1);
  const canGoForward = (view === "week" ? weekDays(nextStart)[0] : nextStart) <= today.day;

  const periodLabel = (() => {
    const d = startOfDay(anchor);
    if (view === "week") {
      const [mon, , , , , , sun] = weekDays(anchor);
      const fmt = { month: "short", day: "numeric" } as const;
      return `${formatAppDate(startOfDay(mon), fmt)} – ${formatAppDate(startOfDay(sun), fmt)}`;
    }
    if (view === "month") return formatAppDate(d, { month: "long", year: "numeric" });
    return String(d.getFullYear());
  })();

  const changeView = (next: CalendarView) => {
    show(next, today.day);
  };

  /** Year view: tapping a month opens it in the Month view, where each day can be tapped. */
  const openMonth = (firstOfMonth: string) => {
    show("month", firstOfMonth);
  };

  const onLayout = (e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width);

  const monthWeeksForAnchor = view === "month" ? monthWeeks(anchor) : null;
  const periodFullyLocked =
    lockedBeforeDay != null &&
    (view === "week"
      ? weekDays(anchor).every((d) => d < lockedBeforeDay)
      : view === "month" && monthWeeksForAnchor != null
        ? daysIn(monthWeeksForAnchor).every((d) => d < lockedBeforeDay)
        : view === "year"
          ? `${startOfDay(anchor).getFullYear()}-12-31` < lockedBeforeDay
          : false);

  return (
    <View className="mb-4">
      {/* Section label + view menu */}
      <View className="mb-3 ml-1 flex-row items-center gap-2">
        <Text className="text-xs uppercase tracking-widest text-neutral-400" style={{ fontFamily: Pixelify.semibold }}>
          {t("stats.calendar.title")}
        </Text>
        <DropdownMenu
          value={view}
          options={VIEWS.map((v) => ({ value: v, label: t(`stats.calendar.views.${v}`) }))}
          onChange={changeView}
          renderTrigger={(open) => (
            <View
              className="flex-row items-center gap-1.5 rounded-lg bg-white px-3 py-1.5"
              style={{ borderWidth: 1, borderColor: "#e5e5e5" }}
            >
              <Text
                className="text-xs uppercase tracking-widest"
                style={{ fontFamily: Pixelify.bold, color: LUA_GREEN }}
              >
                {t(`stats.calendar.views.${view}`)}
              </Text>
              <Ionicons name={open ? "chevron-up" : "chevron-down"} size={12} color={LUA_GREEN} />
            </View>
          )}
        />
      </View>

      <MetricButtons
        value={metric}
        onChange={setMetric}
        workLabel={chosenType && !isWorkType(timeType) ? goalTypeName(chosenType) : undefined}
        workIcon={chosenType && !isWorkType(timeType) ? chosenType.icon : undefined}
        timeTypes={goalTypes.map((type) => ({ value: type.id, label: goalTypeName(type) }))}
        timeType={timeType}
        onTimeTypeChange={onTimeTypeChange}
      />

      <TimeTargetContext.Provider value={timeTargetHours(timeType)}>
      <StepGoalContext.Provider value={stepGoal}>
      <View className="rounded-2xl bg-white px-4 pt-4 pb-4" style={CARD_SHADOW}>
        {/* Period + arrows */}
        <View className="mb-4 flex-row items-center justify-between">
          <ArrowButton
            icon="chevron-back"
            label={t("stats.calendar.previous")}
            enabled
            onPress={() => show(view, shiftPeriod(anchor, view, -1))}
          />
          <Text className="text-base text-neutral-900" style={{ fontFamily: Pixelify.bold }}>
            {periodLabel}
          </Text>
          <ArrowButton
            icon="chevron-forward"
            label={t("stats.calendar.next")}
            enabled={canGoForward}
            onPress={() => show(view, nextStart)}
          />
        </View>

        <View onLayout={onLayout} style={{ position: "relative" }}>
          <View
            pointerEvents={periodFullyLocked ? "none" : "auto"}
            style={periodFullyLocked ? { opacity: 0.2 } : undefined}
          >
            {view === "week" ? (
              <WeekChart
                anchor={anchor}
                metric={metric}
                todayKey={today.day}
                selectedDay={selectedDay}
                lockedBeforeDay={lockedBeforeDay}
                recordFor={recordFor}
                onSelectDay={onSelectDay}
              />
            ) : width > 0 && view === "year" ? (
              <YearGrid
                anchor={anchor}
                metric={metric}
                todayKey={today.day}
                selectedDay={selectedDay}
                lockedBeforeDay={lockedBeforeDay}
                recordFor={recordFor}
                onOpenMonth={openMonth}
                width={width}
              />
            ) : width > 0 && monthWeeksForAnchor ? (
              <MonthGrid
                weeks={monthWeeksForAnchor}
                metric={metric}
                todayKey={today.day}
                selectedDay={selectedDay}
                lockedBeforeDay={lockedBeforeDay}
                recordFor={recordFor}
                onSelectDay={onSelectDay}
                width={width}
              />
            ) : null}
          </View>
          {periodFullyLocked ? (
            <View
              style={{
                position: "absolute",
                inset: 0,
                alignItems: "center",
                justifyContent: "center",
                paddingHorizontal: 8,
              }}
            >
              <LockedHistoryPrompt
                compact
                title={t(
                  MONETIZATION_ENABLED
                    ? "luarlyPlus.limits.historyCalendarTitle"
                    : "freeLimits.historyTitle",
                  { days: FREE_HISTORY_WINDOW_DAYS },
                )}
                message={t(
                  MONETIZATION_ENABLED
                    ? "luarlyPlus.limits.historyCalendarMessage"
                    : "freeLimits.historyCalendarMessage",
                )}
              />
            </View>
          ) : null}
        </View>

        {/* Month: the shade key. Year: the year's best streak and the shade key. */}
        {(view === "month" || view === "year") && (
          <View className="mt-4 flex-row items-center justify-between gap-2">
            {view === "year" ? (
              <BestStreak
                anchor={anchor}
                metric={metric}
                todayKey={today.day}
                lockedBeforeDay={lockedBeforeDay}
                recordFor={recordFor}
              />
            ) : (
              <View />
            )}
            <ShadeKey metric={metric} />
          </View>
        )}
      </View>
      </StepGoalContext.Provider>
      </TimeTargetContext.Provider>
    </View>
  );
}

function ArrowButton({
  icon,
  label,
  enabled,
  onPress,
}: {
  icon: "chevron-back" | "chevron-forward";
  label: string;
  enabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={!enabled}
      accessibilityLabel={label}
      hitSlop={10}
      className="size-9 items-center justify-center rounded-full"
      style={{ backgroundColor: enabled ? "#f3f4f6" : "#f9fafb" }}
    >
      <Ionicons name={icon} size={18} color={enabled ? "#262626" : "#c4c4c4"} />
    </Pressable>
  );
}

function ShadeKey({ metric }: { metric: MetricKey }) {
  const { t } = useTranslation();
  return (
    <View className="flex-row items-center gap-1">
      <Text className="mr-1 text-neutral-400" style={{ fontFamily: Pixelify.regular, fontSize: 11 }}>
        {t("stats.calendar.fewer")}
      </Text>
      {METRICS[metric].shades.map((color) => (
        <View key={color} style={{ width: 11, height: 11, borderRadius: 3, backgroundColor: color }} />
      ))}
      <Text className="ml-1 text-neutral-400" style={{ fontFamily: Pixelify.regular, fontSize: 11 }}>
        {t("stats.calendar.more")}
      </Text>
    </View>
  );
}

/** The longest run of streak days (every goal ticked off) in the year shown. */
function BestStreak({
  anchor,
  metric,
  todayKey,
  lockedBeforeDay,
  recordFor,
}: {
  anchor: string;
  metric: MetricKey;
  todayKey: string;
  lockedBeforeDay: string | null;
  recordFor: (day: string) => DayRecord | undefined;
}) {
  const { t } = useTranslation();
  const year = startOfDay(anchor).getFullYear();
  const yearStart = `${year}-01-01`;
  const yearEnd = `${year}-12-31`;
  const startDay = lockedBeforeDay && lockedBeforeDay > yearStart ? lockedBeforeDay : yearStart;
  let best = 0;
  let run = 0;
  for (let day = startDay; day <= yearEnd && day <= todayKey; day = addDays(day, 1)) {
    const rec = recordFor(day);
    if (rec?.restDay) continue;
    run = isStreakDay(rec) ? run + 1 : 0;
    best = Math.max(best, run);
  }
  if (best === 0) return <View />;
  return (
    <View className="min-w-0 shrink flex-row items-center gap-1">
      <Ionicons name="flame" size={13} color={METRICS[metric].accent} />
      <Text className="shrink text-neutral-500" style={{ fontFamily: Pixelify.medium, fontSize: 11 }}>
        {t("stats.calendar.bestStreak", { count: best })}
      </Text>
    </View>
  );
}

// ─── Week: one bar per day ───────────────────────────────────────────────────

function WeekChart({
  anchor,
  metric,
  todayKey,
  selectedDay,
  lockedBeforeDay,
  recordFor,
  onSelectDay,
}: Omit<GridProps, "width"> & { anchor: string }) {
  const { t } = useTranslation();
  const locale = getAppLocale();
  const bars: ChartBar[] = weekDays(anchor).map((day) => {
    const future = day > todayKey;
    const locked = lockedBeforeDay != null && day < lockedBeforeDay;
    const record = future || locked ? undefined : recordFor(day);
    const date = startOfDay(day);
    const text = locked
      ? t(MONETIZATION_ENABLED ? "luarlyPlus.limits.plusBadge" : "freeLimits.lockedBadge")
      : formatMetric(metric, record, t, locale);
    return {
      key: day,
      label: formatAppDate(date, { weekday: "short" }),
      sublabel: String(date.getDate()),
      value: locked ? 0 : metricValue(metric, record),
      total: locked ? undefined : (metricTotal(metric, record) ?? undefined),
      text,
      accessibilityLabel: `${formatAppDate(date, { weekday: "long", month: "long", day: "numeric" })}: ${text}`,
      future,
      locked,
      current: day === todayKey,
    };
  });
  return (
    <BarChart
      bars={bars}
      accent={METRICS[metric].accent}
      selectedKey={selectedDay}
      onSelect={onSelectDay}
      showTotals={metric === "goals"}
    />
  );
}

// ─── Month and Year grids ────────────────────────────────────────────────────

type GridProps = {
  metric: MetricKey;
  todayKey: string;
  selectedDay: string;
  lockedBeforeDay: string | null;
  recordFor: (day: string) => DayRecord | undefined;
  onSelectDay: (day: string) => void;
  width: number;
};

type CellProps = {
  day: string;
  metric: MetricKey;
  todayKey: string;
  selected: boolean;
  locked: boolean;
  record: DayRecord | undefined;
  size: number;
  radius: number;
  ringWidth: number;
  /** Left out where the square isn't tappable on its own (the year view). */
  onSelectDay?: (day: string) => void;
  children?: ReactNode;
};

function DayCell({ day, metric, todayKey, selected, locked, record, size, radius, ringWidth, onSelectDay, children }: CellProps) {
  const future = day > todayKey;
  const isToday = day === todayKey;
  const target = useContext(TimeTargetContext);
  const stepGoal = useContext(StepGoalContext);
  const fill = locked ? "#f3f4f6" : METRICS[metric].shades[metricShade(metric, record, target, stepGoal)];
  const ring = selected ? (locked ? "#d97706" : SELECTED_RING) : isToday ? TODAY_RING : null;
  return (
    <Pressable
      onPress={onSelectDay ? () => onSelectDay(day) : undefined}
      disabled={future || !onSelectDay}
      accessibilityLabel={onSelectDay ? formatAppDate(startOfDay(day), { weekday: "long", month: "long", day: "numeric" }) : undefined}
      accessibilityState={onSelectDay ? { selected } : undefined}
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: future ? "transparent" : fill,
        borderWidth: future ? 1 : ring ? ringWidth : locked ? 1 : 0,
        borderStyle: future ? "dashed" : "solid",
        borderColor: future ? "#d4d4d4" : (ring ?? (locked ? "#e5e7eb" : "transparent")),
      }}
    >
      {children}
    </Pressable>
  );
}

function MonthGrid({ weeks, metric, todayKey, selectedDay, lockedBeforeDay, recordFor, onSelectDay, width }: GridProps & { weeks: Week[] }) {
  const target = useContext(TimeTargetContext);
  const stepGoal = useContext(StepGoalContext);
  const size = Math.floor((width - GAP * 6) / 7);
  const weekdays = getWeekdayLabels("narrow");

  return (
    <View style={{ gap: GAP }}>
      <View style={{ flexDirection: "row", gap: GAP }}>
        {weekdays.map((label, i) => (
          <Text
            key={i}
            style={{ width: size, textAlign: "center", fontFamily: Pixelify.medium, fontSize: 11, color: "#a3a3a3" }}
          >
            {label}
          </Text>
        ))}
      </View>
      {weeks.map((week, w) => (
        <View key={w} style={{ flexDirection: "row", gap: GAP }}>
          {week.map((day, i) => {
            if (!day) return <View key={i} style={{ width: size, height: size }} />;
            const locked = lockedBeforeDay != null && day < lockedBeforeDay;
            const record = locked ? undefined : recordFor(day);
            const future = day > todayKey;
            const color = future
              ? "#a3a3a3"
              : locked
                ? "#a3a3a3"
                : metricShade(metric, record, target, stepGoal) >= 3
                  ? "#ffffff"
                  : "#404040";
            return (
              <DayCell
                key={i}
                day={day}
                metric={metric}
                todayKey={todayKey}
                selected={day === selectedDay}
                locked={locked}
                record={record}
                size={size}
                radius={10}
                ringWidth={2}
                onSelectDay={onSelectDay}
              >
                <Text style={{ fontFamily: Pixelify.bold, fontSize: locked ? 11 : 13, color }}>
                  {Number(day.slice(8, 10))}
                </Text>
                {locked ? <Ionicons name="lock-closed" size={8} color="#a3a3a3" style={{ marginTop: -1 }} /> : null}
              </DayCell>
            );
          })}
        </View>
      ))}
    </View>
  );
}

/** Twelve small months, three to a row, each with how many of its days had any activity. */
function YearGrid({
  anchor,
  metric,
  todayKey,
  selectedDay,
  lockedBeforeDay,
  recordFor,
  onOpenMonth,
  width,
}: Omit<GridProps, "onSelectDay"> & { anchor: string; onOpenMonth: (firstOfMonth: string) => void }) {
  const year = startOfDay(anchor).getFullYear();
  const target = useContext(TimeTargetContext);
  const stepGoal = useContext(StepGoalContext);
  const { accent } = METRICS[metric];
  const tileW = (width - YEAR_COL_GAP * (YEAR_COLS - 1)) / YEAR_COLS;
  const pad = 3;
  const gridW = tileW - pad * 2;
  const cell = (gridW - YEAR_CELL_GAP * 6) / 7;
  const todayMonth = todayKey.slice(0, 7);
  const shades = METRICS[metric].shades;

  const months = Array.from({ length: 12 }, (_, m) => {
    const first = `${year}-${String(m + 1).padStart(2, "0")}-01`;
    const weeks = monthWeeks(first);
    let elapsed = 0;
    let active = 0;
    let hasUnlockedElapsed = false;
    const rows: (MiniMonthCell | null)[][] = weeks.map((week) =>
      week.map((day) => {
        if (!day) return null;
        const future = day > todayKey;
        const locked = lockedBeforeDay != null && day < lockedBeforeDay;
        const record = future || locked ? undefined : recordFor(day);
        const shadeIdx = future || locked ? 0 : metricShade(metric, record, target, stepGoal);
        if (!future && !locked) {
          hasUnlockedElapsed = true;
          elapsed++;
          if (shadeIdx > 0) active++;
        }
        return {
          fill: future ? null : locked ? "#f3f4f6" : shades[shadeIdx],
          ring: day === selectedDay ? (locked ? "#d97706" : SELECTED_RING) : day === todayKey ? TODAY_RING : null,
          dashed: future,
        };
      }),
    );
    const bitmap = renderMiniMonthBitmap({
      rows,
      widthDp: gridW,
      cellDp: cell,
      gapDp: YEAR_CELL_GAP,
      radiusDp: 3,
      ringWidthDp: 1.5,
    });
    const futureMonth = first > todayKey;
    return {
      m,
      first,
      bitmap,
      elapsed,
      active,
      fullyLocked: !futureMonth && lockedBeforeDay != null && !hasUnlockedElapsed,
    };
  });

  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: YEAR_COL_GAP, rowGap: 10 }}>
      {months.map(({ m, first, bitmap, elapsed, active, fullyLocked }) => {
        const isNow = first.slice(0, 7) === todayMonth;
        const future = first > todayKey;
        return (
          <Pressable
            key={m}
            onPress={() => onOpenMonth(first)}
            disabled={future}
            accessibilityRole="button"
            accessibilityLabel={formatAppDate(startOfDay(first), { month: "long", year: "numeric" })}
            style={({ pressed }) => ({
              width: tileW,
              padding: pad,
              borderRadius: 10,
              opacity: pressed ? 0.55 : fullyLocked ? 0.6 : 1,
            })}
          >
            <View className="mb-1.5 flex-row items-baseline justify-between">
              <Text style={{ fontFamily: Pixelify.bold, fontSize: 11, color: isNow ? accent : "#262626" }}>
                {formatAppDate(startOfDay(first), { month: "short" })}
              </Text>
              {fullyLocked ? (
                <Ionicons name="lock-closed" size={9} color="#a3a3a3" />
              ) : elapsed > 0 ? (
                <Text style={{ fontFamily: Pixelify.regular, fontSize: 9, color: "#a3a3a3" }}>
                  {active}/{elapsed}
                </Text>
              ) : null}
            </View>
            {bitmap ? (
              <Image
                source={{ uri: bitmap.uri }}
                fadeDuration={0}
                style={{ width: bitmap.widthDp, height: bitmap.heightDp }}
              />
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}
