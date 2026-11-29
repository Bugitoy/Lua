import { addDays } from "@/lib/calendarGrid";

/**
 * Canonical Free-tier limits unlocked by Luarly+.
 *
 * Free users keep full local data recording (including >30 days of history in
 * `dayHistory.ts`), and downgrading from Luarly+ never deletes existing goals,
 * custom types, challenges, shared streaks, or history.
 */

export const FREE_MAX_GOALS_PER_DAY = 10;
export const FREE_MAX_CUSTOM_GOAL_TYPES = 2;
export const FREE_HISTORY_WINDOW_DAYS = 30;
export const FREE_MAX_ACTIVE_CHALLENGES = 1;
export const FREE_MAX_ACTIVE_SHARED_STREAKS = 1;

/**
 * The oldest `YYYY-MM-DD` day visible on the Free tier (inclusive), giving
 * exactly `FREE_HISTORY_WINDOW_DAYS` calendar days including `todayKey`.
 */
export function freeHistoryCutoffDay(todayKey: string): string {
  return addDays(todayKey, -(FREE_HISTORY_WINDOW_DAYS - 1));
}

/** True when `day` falls outside the Free 30-day history window. */
export function isDayHistoryLocked(day: string, todayKey: string, isPlus: boolean): boolean {
  if (isPlus) return false;
  return day < freeHistoryCutoffDay(todayKey);
}
