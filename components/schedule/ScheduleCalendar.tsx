import { Ionicons } from "@expo/vector-icons";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { Image, Pressable, Text, View, type LayoutChangeEvent } from "react-native";
import { useTranslation } from "react-i18next";

import { renderMiniMonthBitmap, type MiniMonthCell } from "@/components/schedule/miniMonthBitmap";
import { Pixelify } from "@/constants/fonts";
import { LUA_GREEN } from "@/constants/mapAssets";
import { monthWeeks, shiftPeriod, type Week } from "@/lib/calendarGrid";
import { startOfDay } from "@/lib/dayKey";
import { formatAppDate, getWeekdayLabels } from "@/lib/i18n/formatLocale";

/** A day shows one line per goal, up to this many. */
const MAX_LINES = 4;

const CARD_SHADOW = {
  shadowColor: "#000",
  shadowOffset: { width: 0, height: 2 },
  shadowOpacity: 0.06,
  shadowRadius: 10,
  elevation: 2,
} as const;

/** Year view squares: no goals, then 1, 2, 3 and 4+ goals, light to dark green. */
const YEAR_SHADES = ["#ececec", "#c6f6d5", "#86efac", "#4ade80", "#22c55e"] as const;
const YEAR_SELECTED = "#15803d";
const YEAR_TODAY_RING = "#14532d";
const YEAR_COLS = 3;
const YEAR_COL_GAP = 14;
const YEAR_CELL_GAP = 2;

type ScheduleCalendarProps = {
  selectedDay: string;
  today: string;
  onSelectDay: (day: string) => void;
  /** Goals on a day: lines under its date, or the shade of its square in the year view. */
  countFor?: (day: string) => number;
  /** Days before this can't be picked (the sheet's date picker). */
  minDay?: string;
  /** Days strictly before this are locked behind Luarly+ (tappable to show upgrade prompt, counts hidden). */
  lockedBeforeDay?: string;
  /** Just the month, with no year view (the sheet's date picker). */
  monthOnly?: boolean;
};

/**
 * The Schedule calendar: a month with ‹ › arrows. Tapping the month name
 * opens the whole year as twelve small months, each day shaded by how many
 * goals it has; tapping one of them opens that month again. Today is
 * outlined; the chosen day is filled green.
 */
export const ScheduleCalendar = memo(function ScheduleCalendar({
  selectedDay,
  today,
  onSelectDay,
  countFor,
  minDay,
  lockedBeforeDay,
  monthOnly = false,
}: ScheduleCalendarProps) {
  const { t, i18n } = useTranslation();
  const [view, setView] = useState<"month" | "year">("month");
  const [anchor, setAnchor] = useState(selectedDay);
  const [width, setWidth] = useState(0);

  // Jump to the chosen day when it changes from outside (e.g. the Today chip).
  useEffect(() => {
    setAnchor(selectedDay);
    setView("month");
  }, [selectedDay]);

  const showYear = !monthOnly && view === "year";
  const stepBack = useCallback(
    () => setAnchor((prev) => shiftPeriod(prev, showYear ? "year" : "month", -1)),
    [showYear],
  );
  const stepForward = useCallback(
    () => setAnchor((prev) => shiftPeriod(prev, showYear ? "year" : "month", 1)),
    [showYear],
  );
  // The date picker can't go back to a month that is all before `minDay`.
  const canGoBack = !minDay || `${anchor.slice(0, 8)}01` > minDay;

  const toggleView = useCallback(() => {
    // The year view opens on the year of the month on screen, and back.
    setView((v) => (v === "month" ? "year" : "month"));
  }, []);

  const openMonth = useCallback((firstOfMonth: string) => {
    setAnchor(firstOfMonth);
    setView("month");
  }, []);

  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const nextW = e.nativeEvent.layout.width;
    setWidth((prev) => (prev === nextW ? prev : nextW));
  }, []);

  const monthKey = anchor.slice(0, 7);
  const weeks = useMemo(() => monthWeeks(`${monthKey}-01`), [monthKey]);
  const weekdays = getWeekdayLabels("short");
  const title = useMemo(
    () =>
      showYear
        ? anchor.slice(0, 4)
        : formatAppDate(startOfDay(`${monthKey}-01`), { month: "long", year: "numeric" }),
    // Recompute if the active language changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [showYear, monthKey, i18n.language],
  );

  return (
    <View
      className={monthOnly ? "rounded-xl border border-neutral-200 bg-white p-3" : "rounded-3xl bg-white px-4 pb-3 pt-3"}
      style={monthOnly ? undefined : CARD_SHADOW}
      onLayout={onLayout}
    >
      <View className={`${monthOnly ? "mb-3" : "mb-2"} flex-row items-center justify-between`}>
        <ArrowButton
          icon="chevron-back"
          label={t("schedule.calendar.previous")}
          enabled={showYear || canGoBack}
          onPress={stepBack}
        />
        {monthOnly ? (
          <Text className="text-neutral-900" style={{ fontFamily: Pixelify.bold, fontSize: 15 }}>
            {title}
          </Text>
        ) : (
          <Pressable
            onPress={toggleView}
            accessibilityRole="button"
            accessibilityLabel={t(showYear ? "schedule.calendar.showMonth" : "schedule.calendar.showYear")}
            accessibilityState={{ expanded: showYear }}
            hitSlop={8}
            className="active:opacity-70"
          >
            <Text className="text-neutral-900" style={{ fontFamily: Pixelify.bold, fontSize: 15 }}>
              {title}
            </Text>
          </Pressable>
        )}
        <ArrowButton icon="chevron-forward" label={t("schedule.calendar.next")} enabled onPress={stepForward} />
      </View>

      {showYear ? (
        width > 0 ? (
          <YearGrid
            year={Number(anchor.slice(0, 4))}
            today={today}
            selectedDay={selectedDay}
            countFor={countFor}
            lockedBeforeDay={lockedBeforeDay}
            // The card's own padding (16 each side) isn't room for the months.
            width={width - 32}
            onOpenMonth={openMonth}
          />
        ) : null
      ) : (
        <MonthGrid
          weeks={weeks}
          weekdays={weekdays}
          monthTitle={title}
          today={today}
          selectedDay={selectedDay}
          countFor={countFor}
          minDay={minDay}
          lockedBeforeDay={lockedBeforeDay}
          compact={monthOnly}
          onSelectDay={onSelectDay}
        />
      )}
    </View>
  );
});

// ─── Month ────────────────────────────────────────────────────────────────────

const MonthGrid = memo(function MonthGrid({
  weeks,
  weekdays,
  monthTitle,
  today,
  selectedDay,
  countFor,
  minDay,
  lockedBeforeDay,
  compact,
  onSelectDay,
}: {
  weeks: Week[];
  weekdays: readonly string[];
  monthTitle: string;
  today: string;
  selectedDay: string;
  countFor?: (day: string) => number;
  minDay?: string;
  lockedBeforeDay?: string;
  compact: boolean;
  onSelectDay: (day: string) => void;
}) {
  return (
    <>
      <View className="mb-1.5 flex-row">
        {weekdays.map((label, i) => (
          <Text
            key={i}
            className="flex-1 text-center text-neutral-400"
            style={{ fontFamily: Pixelify.medium, fontSize: 11 }}
          >
            {label}
          </Text>
        ))}
      </View>

      {/* Fixed positional keys (w, i) let React reuse native day views in place on month switch. */}
      <View style={{ gap: 2 }}>
        {weeks.map((week, w) => (
          <View key={w} className="flex-row">
            {week.map((day, i) =>
              day ? (
                <DayCell
                  key={i}
                  day={day}
                  dayNum={Number(day.slice(8, 10))}
                  monthTitle={monthTitle}
                  isToday={day === today}
                  past={day < today}
                  locked={lockedBeforeDay != null && day < lockedBeforeDay}
                  selected={day === selectedDay}
                  count={lockedBeforeDay != null && day < lockedBeforeDay ? 0 : (countFor?.(day) ?? 0)}
                  disabled={minDay != null && day < minDay}
                  compact={compact}
                  onPress={onSelectDay}
                />
              ) : (
                <View key={i} className="flex-1" />
              ),
            )}
          </View>
        ))}
      </View>
    </>
  );
});

const DayCell = memo(function DayCell({
  day,
  dayNum,
  monthTitle,
  isToday,
  past,
  locked,
  selected,
  count,
  disabled,
  compact,
  onPress,
}: {
  day: string;
  dayNum: number;
  monthTitle: string;
  isToday: boolean;
  past: boolean;
  locked: boolean;
  selected: boolean;
  count: number;
  disabled: boolean;
  compact: boolean;
  onPress: (day: string) => void;
}) {
  const textColor = selected
    ? "#ffffff"
    : disabled
      ? "#d4d4d4"
      : locked
        ? "#c4c4c4"
        : past
          ? "#8a8a8a"
          : "#171717";
  const lineColor = selected ? "#ffffff" : LUA_GREEN;
  const lines = locked ? 0 : Math.min(count, MAX_LINES);
  const a11yLabel = count > 0 ? `${monthTitle} ${dayNum}, ${count}` : `${monthTitle} ${dayNum}`;

  return (
    <View className="flex-1 items-center">
      <Pressable
        onPress={() => onPress(day)}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={a11yLabel}
        accessibilityState={{ selected, disabled }}
        className="items-center justify-center active:opacity-70"
        style={{
          width: "92%",
          maxWidth: compact ? 38 : 44,
          height: compact ? 40 : 38,
          borderRadius: 12,
          backgroundColor: selected ? (locked ? "#d97706" : LUA_GREEN) : "transparent",
          borderWidth: isToday && !selected ? 1.5 : 0,
          borderColor: LUA_GREEN,
        }}
      >
        <Text style={{ fontFamily: Pixelify.bold, fontSize: compact ? 14 : 15, color: textColor }}>
          {dayNum}
        </Text>
        <View className={`${compact ? "mt-1.5" : "mt-1"} flex-row items-center`} style={{ height: 2.5, gap: 2 }}>
          {locked ? (
            <View
              style={{
                width: 4,
                height: 4,
                borderRadius: 2,
                backgroundColor: selected ? "#fef3c7" : "#d4d4d4",
              }}
            />
          ) : (
            <>
              {lines >= 1 ? <View style={{ width: 6, height: 2.5, borderRadius: 1.25, backgroundColor: lineColor }} /> : null}
              {lines >= 2 ? <View style={{ width: 6, height: 2.5, borderRadius: 1.25, backgroundColor: lineColor }} /> : null}
              {lines >= 3 ? <View style={{ width: 6, height: 2.5, borderRadius: 1.25, backgroundColor: lineColor }} /> : null}
              {lines >= 4 ? <View style={{ width: 6, height: 2.5, borderRadius: 1.25, backgroundColor: lineColor }} /> : null}
            </>
          )}
        </View>
      </Pressable>
    </View>
  );
});

// ─── Year ─────────────────────────────────────────────────────────────────────

/** Twelve small months, three to a row; each month grid is rendered as one cached bitmap. */
const YearGrid = memo(function YearGrid({
  year,
  today,
  selectedDay,
  countFor,
  lockedBeforeDay,
  width,
  onOpenMonth,
}: {
  year: number;
  today: string;
  selectedDay: string;
  countFor?: (day: string) => number;
  lockedBeforeDay?: string;
  width: number;
  onOpenMonth: (firstOfMonth: string) => void;
}) {
  const { i18n } = useTranslation();
  const tileW = (width - YEAR_COL_GAP * (YEAR_COLS - 1)) / YEAR_COLS;
  const cell = (tileW - YEAR_CELL_GAP * 6) / 7;
  const todayMonth = today.slice(0, 7);

  const months = useMemo(
    () =>
      Array.from({ length: 12 }, (_, m) => {
        const first = `${year}-${String(m + 1).padStart(2, "0")}-01`;
        const date = startOfDay(first);
        const weeks = monthWeeks(first);
        let total = 0;
        let hasUnlockedDay = false;
        const rows: (MiniMonthCell | null)[][] = weeks.map((week) =>
          week.map((day) => {
            if (!day) return null;
            const dayLocked = lockedBeforeDay != null && day < lockedBeforeDay;
            if (!dayLocked) hasUnlockedDay = true;
            const n = dayLocked ? 0 : (countFor?.(day) ?? 0);
            total += n;
            const selected = day === selectedDay;
            const shade = dayLocked ? "#f3f4f6" : YEAR_SHADES[Math.min(n, YEAR_SHADES.length - 1)];
            return {
              fill: selected ? (dayLocked ? "#d97706" : YEAR_SELECTED) : shade,
              ring: day === today ? YEAR_TODAY_RING : null,
            };
          }),
        );
        const bitmap = renderMiniMonthBitmap({
          rows,
          widthDp: tileW,
          cellDp: cell,
          gapDp: YEAR_CELL_GAP,
          radiusDp: 2.5,
          ringWidthDp: 1.5,
        });
        return {
          m,
          first,
          shortName: formatAppDate(date, { month: "short" }),
          longName: formatAppDate(date, { month: "long", year: "numeric" }),
          bitmap,
          total,
          fullyLocked: lockedBeforeDay != null && !hasUnlockedDay,
        };
      }),
    // Recompute month names if locale changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [year, today, selectedDay, countFor, lockedBeforeDay, tileW, cell, i18n.language],
  );

  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: YEAR_COL_GAP, rowGap: 14 }}>
      {months.map(({ m, first, shortName, longName, bitmap, total, fullyLocked }) => {
        const isNow = first.slice(0, 7) === todayMonth;
        return (
          <Pressable
            key={m}
            onPress={() => onOpenMonth(first)}
            accessibilityRole="button"
            accessibilityLabel={longName}
            style={({ pressed }) => ({ width: tileW, opacity: pressed ? 0.55 : fullyLocked ? 0.6 : 1 })}
          >
            <View className="mb-1.5 flex-row items-baseline justify-between">
              <Text style={{ fontFamily: Pixelify.bold, fontSize: 12, color: isNow ? LUA_GREEN : "#262626" }}>
                {shortName}
              </Text>
              {fullyLocked ? (
                <Ionicons name="lock-closed" size={10} color="#a3a3a3" />
              ) : total > 0 ? (
                <Text style={{ fontFamily: Pixelify.medium, fontSize: 10, color: "#737373" }}>{total}</Text>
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
});

const ArrowButton = memo(function ArrowButton({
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
      className="size-8 items-center justify-center rounded-full active:opacity-70"
    >
      <Ionicons name={icon} size={18} color={enabled ? "#525252" : "#d4d4d4"} />
    </Pressable>
  );
});
