import { Ionicons } from "@expo/vector-icons";
import { useEffect, useState } from "react";
import { Pressable, Text, View, type LayoutChangeEvent } from "react-native";
import { useTranslation } from "react-i18next";

import { Pixelify } from "@/constants/fonts";
import { LUA_GREEN } from "@/constants/mapAssets";
import { daysIn, monthWeeks, shiftPeriod, weekDays, type Week } from "@/lib/calendarGrid";
import { startOfDay } from "@/lib/dayKey";
import { formatAppDate } from "@/lib/i18n/formatLocale";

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
  /** Just the month, with no year view (the sheet's date picker). */
  monthOnly?: boolean;
};

/**
 * The Schedule calendar: a month with ‹ › arrows. Tapping the month name
 * opens the whole year as twelve small months, each day shaded by how many
 * goals it has; tapping one of them opens that month again. Today is
 * outlined; the chosen day is filled green.
 */
export function ScheduleCalendar({
  selectedDay,
  today,
  onSelectDay,
  countFor,
  minDay,
  monthOnly = false,
}: ScheduleCalendarProps) {
  const { t } = useTranslation();
  const [view, setView] = useState<"month" | "year">("month");
  const [anchor, setAnchor] = useState(selectedDay);
  const [width, setWidth] = useState(0);

  // Jump to the chosen day when it changes from outside (e.g. the Today chip).
  useEffect(() => {
    setAnchor(selectedDay);
    setView("month");
  }, [selectedDay]);

  const showYear = !monthOnly && view === "year";
  const step = (dir: 1 | -1) => setAnchor(shiftPeriod(anchor, showYear ? "year" : "month", dir));
  // The date picker can't go back to a month that is all before `minDay`.
  const canGoBack = !minDay || `${anchor.slice(0, 8)}01` > minDay;

  const toggleView = () => {
    // The year view opens on the year of the month on screen, and back.
    setView((v) => (v === "month" ? "year" : "month"));
  };

  const openMonth = (firstOfMonth: string) => {
    setAnchor(firstOfMonth);
    setView("month");
  };

  const title = showYear
    ? String(startOfDay(anchor).getFullYear())
    : formatAppDate(startOfDay(anchor), { month: "long", year: "numeric" });

  return (
    <View
      className={monthOnly ? "rounded-xl border border-neutral-200 bg-white p-3" : "rounded-3xl bg-white px-4 pb-3 pt-3"}
      style={monthOnly ? undefined : CARD_SHADOW}
      onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
    >
      <View className={`${monthOnly ? "mb-3" : "mb-2"} flex-row items-center justify-between`}>
        <ArrowButton
          icon="chevron-back"
          label={t("schedule.calendar.previous")}
          enabled={showYear || canGoBack}
          onPress={() => step(-1)}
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
            className="flex-row items-center gap-1.5 active:opacity-70"
          >
            <Text className="text-neutral-900" style={{ fontFamily: Pixelify.bold, fontSize: 15 }}>
              {title}
            </Text>
            <Ionicons name={showYear ? "chevron-up" : "chevron-down"} size={14} color="#262626" />
          </Pressable>
        )}
        <ArrowButton icon="chevron-forward" label={t("schedule.calendar.next")} enabled onPress={() => step(1)} />
      </View>

      {showYear ? (
        width > 0 ? (
          <YearGrid
            anchor={anchor}
            today={today}
            selectedDay={selectedDay}
            countFor={countFor}
            // The card's own padding (16 each side) isn't room for the months.
            width={width - 32}
            onOpenMonth={openMonth}
          />
        ) : null
      ) : (
        <MonthGrid
          weeks={monthWeeks(anchor)}
          anchor={anchor}
          today={today}
          selectedDay={selectedDay}
          countFor={countFor}
          minDay={minDay}
          compact={monthOnly}
          onSelectDay={onSelectDay}
        />
      )}
    </View>
  );
}

// ─── Month ────────────────────────────────────────────────────────────────────

function MonthGrid({
  weeks,
  anchor,
  today,
  selectedDay,
  countFor,
  minDay,
  compact,
  onSelectDay,
}: {
  weeks: Week[];
  anchor: string;
  today: string;
  selectedDay: string;
  countFor?: (day: string) => number;
  minDay?: string;
  compact: boolean;
  onSelectDay: (day: string) => void;
}) {
  return (
    <>
      <View className="mb-1.5 flex-row">
        {weekDays(anchor).map((day) => (
          <Text
            key={day}
            className="flex-1 text-center text-neutral-400"
            style={{ fontFamily: Pixelify.medium, fontSize: 11 }}
          >
            {formatAppDate(startOfDay(day), { weekday: "short" })}
          </Text>
        ))}
      </View>

      <View style={{ gap: 2 }}>
        {weeks.map((week, w) => (
          <View key={w} className="flex-row">
            {week.map((day, i) =>
              day ? (
                <DayCell
                  key={day}
                  day={day}
                  today={today}
                  selected={day === selectedDay}
                  count={countFor?.(day) ?? 0}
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
}

function DayCell({
  day,
  today,
  selected,
  count,
  disabled,
  compact,
  onPress,
}: {
  day: string;
  today: string;
  selected: boolean;
  count: number;
  disabled: boolean;
  compact: boolean;
  onPress: (day: string) => void;
}) {
  const { t } = useTranslation();
  const isToday = day === today;
  const past = day < today;
  const date = startOfDay(day);
  const textColor = selected ? "#ffffff" : disabled ? "#d4d4d4" : past ? "#8a8a8a" : "#171717";
  const lineColor = selected ? "#ffffff" : LUA_GREEN;
  const lines = Math.min(count, MAX_LINES);
  const dateLabel = formatAppDate(date, { weekday: "long", month: "long", day: "numeric" });

  return (
    <View className="flex-1 items-center">
      <Pressable
        onPress={() => onPress(day)}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={count > 0 ? t("schedule.calendar.dayGoals", { date: dateLabel, count }) : dateLabel}
        accessibilityState={{ selected, disabled }}
        className="items-center justify-center active:opacity-70"
        style={{
          width: "92%",
          maxWidth: compact ? 38 : 44,
          height: compact ? 40 : 38,
          borderRadius: 12,
          backgroundColor: selected ? LUA_GREEN : "transparent",
          borderWidth: isToday && !selected ? 1.5 : 0,
          borderColor: LUA_GREEN,
        }}
      >
        <Text style={{ fontFamily: Pixelify.bold, fontSize: compact ? 14 : 15, color: textColor }}>
          {date.getDate()}
        </Text>
        <View className={`${compact ? "mt-1.5" : "mt-1"} flex-row`} style={{ height: 2.5, gap: 2 }}>
          {Array.from({ length: lines }, (_, i) => (
            <View key={i} style={{ width: 6, height: 2.5, borderRadius: 1.25, backgroundColor: lineColor }} />
          ))}
        </View>
      </Pressable>
    </View>
  );
}

// ─── Year ─────────────────────────────────────────────────────────────────────

/** Twelve small months, three to a row; each square is a day, shaded by its goals. */
function YearGrid({
  anchor,
  today,
  selectedDay,
  countFor,
  width,
  onOpenMonth,
}: {
  anchor: string;
  today: string;
  selectedDay: string;
  countFor?: (day: string) => number;
  width: number;
  onOpenMonth: (firstOfMonth: string) => void;
}) {
  const year = startOfDay(anchor).getFullYear();
  const tileW = (width - YEAR_COL_GAP * (YEAR_COLS - 1)) / YEAR_COLS;
  const cell = (tileW - YEAR_CELL_GAP * 6) / 7;
  const todayMonth = today.slice(0, 7);

  const months = Array.from({ length: 12 }, (_, m) => {
    const first = `${year}-${String(m + 1).padStart(2, "0")}-01`;
    const weeks = monthWeeks(first);
    const counts = new Map(daysIn(weeks).map((d) => [d, countFor?.(d) ?? 0]));
    let total = 0;
    for (const n of counts.values()) total += n;
    return { m, first, weeks, counts, total };
  });

  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: YEAR_COL_GAP, rowGap: 14 }}>
      {months.map(({ m, first, weeks, counts, total }) => {
        const isNow = first.slice(0, 7) === todayMonth;
        const monthName = formatAppDate(startOfDay(first), { month: "long", year: "numeric" });
        return (
          <Pressable
            key={m}
            onPress={() => onOpenMonth(first)}
            accessibilityRole="button"
            accessibilityLabel={monthName}
            style={({ pressed }) => ({ width: tileW, opacity: pressed ? 0.55 : 1 })}
          >
            <View className="mb-1.5 flex-row items-baseline justify-between">
              <Text style={{ fontFamily: Pixelify.bold, fontSize: 12, color: isNow ? LUA_GREEN : "#262626" }}>
                {formatAppDate(startOfDay(first), { month: "short" })}
              </Text>
              {total > 0 && (
                <Text style={{ fontFamily: Pixelify.medium, fontSize: 10, color: "#737373" }}>{total}</Text>
              )}
            </View>
            {/* The whole month is one button; its squares don't take taps. */}
            <View style={{ gap: YEAR_CELL_GAP }} pointerEvents="none">
              {weeks.map((week, w) => (
                <View key={w} style={{ flexDirection: "row", gap: YEAR_CELL_GAP }}>
                  {week.map((day, i) => {
                    if (!day) return <View key={i} style={{ width: cell, height: cell }} />;
                    const selected = day === selectedDay;
                    const shade = YEAR_SHADES[Math.min(counts.get(day) ?? 0, YEAR_SHADES.length - 1)];
                    return (
                      <View
                        key={day}
                        style={{
                          width: cell,
                          height: cell,
                          borderRadius: 2.5,
                          backgroundColor: selected ? YEAR_SELECTED : shade,
                          borderWidth: day === today ? 1.5 : 0,
                          borderColor: YEAR_TODAY_RING,
                        }}
                      />
                    );
                  })}
                </View>
              ))}
            </View>
          </Pressable>
        );
      })}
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
      className="size-8 items-center justify-center rounded-full active:opacity-70"
    >
      <Ionicons name={icon} size={18} color={enabled ? "#525252" : "#d4d4d4"} />
    </Pressable>
  );
}
