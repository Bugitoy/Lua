import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSyncExternalStore } from "react";

import type { ScheduleThemeKey } from "@/components/schedule/scheduleTypes";
import { startOfDay } from "@/lib/dayKey";

/**
 * One saved record per finished day: steps, distance, work time, XP, how
 * Lua's health changed, and every goal marked done or missed. Written by
 * `dailyProgress` when a day ends; read by the Stats calendar.
 */

const STORAGE_KEY = "dayHistory";
/** Records older than this many days are dropped. */
const KEEP_DAYS = 731;

export type GoalRecord = {
  id: string;
  title: string;
  location: string;
  time: string;
  /** The goal's type id, or null for a goal with no type. */
  themeKey: ScheduleThemeKey | null;
  /**
   * The type as it was that day (see `typeSnapshot` in lib/goalTypes), so
   * later renames or deletes can leave the day alone. `typeName` is left out
   * when the type had its built-in name.
   */
  typeName?: string;
  typeIcon?: string;
  completed: boolean;
  completedAtMs: number | null;
  /** XP the goal paid when ticked off, when it paid any. */
  xpEarned?: number;
  /** Time the goal's timer ran, for a goal with a type. */
  timeSpentMs?: number;
  note?: string;
  /** One day of a repeating goal. */
  repeating?: boolean;
  /** Optional location/time/privacy metadata preserved so past days can be saved as templates. */
  latitude?: number;
  longitude?: number;
  placeId?: string;
  minutes?: number | null;
  isPrivate?: boolean;
};

export type DayRecord = {
  day: string;
  steps: number;
  /** GPS distance walked, in metres. */
  meters: number;
  workHours: number;
  xpEarned: number;
  /** Health when the day started and after it was graded; null when unknown or still in progress. */
  healthBefore: number | null;
  healthAfter: number | null;
  /** Step goal reached and every goal done (the day that heals Lua). */
  fullDay: boolean;
  /** Daily step goal that was active on this day (defaults to 6,000 when omitted). */
  stepGoal?: number;
  /** True when Luarly+ Rest / Sick Day Mode was active: 0 health loss, streak preserved without incrementing. */
  restDay?: boolean;
  goals: GoalRecord[];
  /** Made-up test day (from the old sample-data tool); removable with `removeSampleDays` without touching real days. */
  sample?: boolean;
};

export type DayHistory = Readonly<Record<string, DayRecord>>;

let history: DayHistory = {};
let hydrated = false;
let loadPromise: Promise<void> | null = null;

type Listener = () => void;
const listeners = new Set<Listener>();

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  void startDayHistory();
  return () => listeners.delete(listener);
}

/** Calls `listener` on every day-history change, e.g. for Cloud Sync. */
export function subscribeDayHistory(listener: Listener): () => void {
  return subscribe(listener);
}

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

function sanitize(raw: unknown): DayRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.day !== "string") return null;
  const health = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return {
    day: r.day,
    steps: num(r.steps),
    meters: num(r.meters),
    workHours: num(r.workHours),
    xpEarned: num(r.xpEarned),
    healthBefore: health(r.healthBefore),
    healthAfter: health(r.healthAfter),
    fullDay: r.fullDay === true,
    ...(typeof r.stepGoal === "number" && Number.isFinite(r.stepGoal) && r.stepGoal > 0
      ? { stepGoal: Math.round(r.stepGoal) }
      : {}),
    ...(r.restDay === true ? { restDay: true } : {}),
    goals: Array.isArray(r.goals)
      ? (r.goals as Record<string, unknown>[])
          .filter((g) => g && typeof g.id === "string")
          .map((g) => ({
            id: String(g.id),
            title: String(g.title ?? ""),
            location: String(g.location ?? ""),
            time: String(g.time ?? ""),
            // A saved null means no type; only records from before types were optional lack the key.
            themeKey: typeof g.themeKey === "string" ? g.themeKey : g.themeKey === null ? null : "academic",
            ...(typeof g.typeName === "string" && g.typeName ? { typeName: g.typeName } : {}),
            ...(typeof g.typeIcon === "string" && g.typeIcon ? { typeIcon: g.typeIcon } : {}),
            ...(typeof g.timeSpentMs === "number" && g.timeSpentMs > 0 ? { timeSpentMs: g.timeSpentMs } : {}),
            completed: g.completed === true,
            completedAtMs: typeof g.completedAtMs === "number" ? g.completedAtMs : null,
            ...(typeof g.note === "string" && g.note ? { note: g.note } : {}),
            ...(g.repeating === true ? { repeating: true } : {}),
            ...(typeof g.xpEarned === "number" && g.xpEarned > 0 ? { xpEarned: g.xpEarned } : {}),
            ...(typeof g.latitude === "number" && Number.isFinite(g.latitude) ? { latitude: g.latitude } : {}),
            ...(typeof g.longitude === "number" && Number.isFinite(g.longitude) ? { longitude: g.longitude } : {}),
            ...(typeof g.placeId === "string" && g.placeId ? { placeId: g.placeId } : {}),
            ...(typeof g.minutes === "number" && Number.isFinite(g.minutes)
              ? { minutes: g.minutes }
              : g.minutes === null
                ? { minutes: null }
                : {}),
            ...(g.isPrivate === true ? { isPrivate: true } : {}),
          }))
      : [],
    ...(r.sample === true ? { sample: true } : {}),
  };
}

function save(): void {
  AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(Object.values(history))).catch(() => {});
}

/** Loads saved history once. Safe to call repeatedly. */
export function startDayHistory(): Promise<void> {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    const loaded: Record<string, DayRecord> = {};
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      const list = raw ? (JSON.parse(raw) as unknown) : [];
      if (Array.isArray(list)) {
        for (const entry of list) {
          const record = sanitize(entry);
          if (record) loaded[record.day] = record;
        }
      }
    } catch {
      // Start with no history.
    }
    history = { ...loaded, ...history };
    hydrated = true;
    listeners.forEach((l) => l());
  })();
  return loadPromise;
}

/** Saves (or replaces) one day's record and drops records past the keep window. */
export function recordDay(record: DayRecord): void {
  recordDays([record]);
}

/** Saves several records with one write. */
export function recordDays(records: DayRecord[]): void {
  if (records.length === 0) return;
  const next: Record<string, DayRecord> = { ...history };
  let newest = records[0].day;
  for (const record of records) {
    next[record.day] = record;
    if (record.day > newest) newest = record.day;
  }
  const cutoff = startOfDay(newest).getTime() - KEEP_DAYS * 86_400_000;
  for (const day of Object.keys(next)) {
    if (startOfDay(day).getTime() < cutoff) delete next[day];
  }
  history = next;
  listeners.forEach((l) => l());
  if (hydrated) save();
}

function recordRichness(r: DayRecord): number {
  const completedGoals = r.goals.filter((g) => g.completed).length;
  return (
    completedGoals * 1_000_000 +
    r.goals.length * 10_000 +
    r.xpEarned * 100 +
    (r.restDay ? 50 : 0) +
    Math.round(r.workHours * 60) +
    Math.round(r.steps / 100)
  );
}

/**
 * Losslessly merges remote day-history records into local history (union by date).
 * Never drops non-sample local days; when both devices have a record for the same
 * date, keeps the richer record so progress made offline on either device survives.
 */
export function mergeCloudDayHistory(rawRecords: unknown): boolean {
  if (!Array.isArray(rawRecords) || rawRecords.length === 0) return false;
  const next: Record<string, DayRecord> = { ...history };
  let changed = false;
  let newest = "";
  for (const day of Object.keys(next)) {
    if (day > newest) newest = day;
  }
  for (const entry of rawRecords) {
    const remote = sanitize(entry);
    if (!remote || remote.sample) continue;
    const local = next[remote.day];
    if (!local || local.sample) {
      next[remote.day] = remote;
      changed = true;
    } else if (recordRichness(remote) > recordRichness(local)) {
      next[remote.day] = remote;
      changed = true;
    }
    if (remote.day > newest) newest = remote.day;
  }
  if (!changed) return false;
  if (newest) {
    const cutoff = startOfDay(newest).getTime() - KEEP_DAYS * 86_400_000;
    for (const day of Object.keys(next)) {
      if (startOfDay(day).getTime() < cutoff) delete next[day];
    }
  }
  history = next;
  listeners.forEach((l) => l());
  if (hydrated) save();
  return true;
}

/** Removes every sample day, leaving real days alone. Returns how many were removed. */
export function removeSampleDays(): number {
  const next: Record<string, DayRecord> = {};
  let removed = 0;
  for (const [day, record] of Object.entries(history)) {
    if (record.sample) removed++;
    else next[day] = record;
  }
  if (removed === 0) return 0;
  history = next;
  listeners.forEach((l) => l());
  if (hydrated) save();
  return removed;
}

// ─── Goal types on past days ─────────────────────────────────────────────────

/** True when any recorded day has a goal of type `typeId`. */
export function historyUsesType(typeId: string): boolean {
  for (const record of Object.values(history)) {
    if (record.goals.some((g) => g.themeKey === typeId)) return true;
  }
  return false;
}

/**
 * Changes every past goal of type `typeId`:
 * - `snapshot`: saves that name and icon on them. With `onlyMissing`, only on
 *   goals that don't have one yet (pinning them to the type as it is now).
 * - `null`: takes the type off them; they become goals with no type.
 */
export function setHistoryGoalType(
  typeId: string,
  snapshot: { typeName?: string; typeIcon?: string } | null,
  { onlyMissing = false }: { onlyMissing?: boolean } = {},
): void {
  let changed = false;
  const next: Record<string, DayRecord> = {};
  for (const [day, record] of Object.entries(history)) {
    if (!record.goals.some((g) => g.themeKey === typeId)) {
      next[day] = record;
      continue;
    }
    const goals = record.goals.map((g) => {
      if (g.themeKey !== typeId) return g;
      const { typeName: _name, typeIcon: _icon, ...rest } = g;
      if (snapshot === null) return { ...rest, themeKey: null };
      if (onlyMissing && g.typeIcon != null) return g;
      return { ...rest, ...snapshot };
    });
    changed = true;
    next[day] = { ...record, goals };
  }
  if (!changed) return;
  history = next;
  listeners.forEach((l) => l());
  if (hydrated) save();
}

export function getDayHistory(): DayHistory {
  return history;
}

export function hasDayRecord(day: string): boolean {
  return day in history;
}

/** All saved day records. The object keeps its identity until a day is recorded. */
export function useDayHistory(): DayHistory {
  return useSyncExternalStore(subscribe, getDayHistory);
}

/**
 * A streak day: the day had at least one goal and every one was ticked off.
 * Steps don't matter here (they still count toward Lua's health); a day with
 * no goals doesn't count. A Rest / Sick Day never increments the streak.
 */
export function isStreakDay(record: DayRecord | undefined): boolean {
  return (
    record != null &&
    record.restDay !== true &&
    record.goals.length > 0 &&
    record.goals.every((g) => g.completed)
  );
}

/**
 * Streak days in a row, counting back from yesterday, plus today if every
 * goal today is already ticked off. Rest days bridge across without breaking
 * or incrementing the streak; any non-rest day without goals or with an
 * unticked goal breaks it, and so does a missing record.
 */
export function streakFrom(records: DayHistory, today: string, todayCounts: boolean): number {
  let streak = todayCounts ? 1 : 0;
  const cursor = startOfDay(today);
  for (let i = 0; i < KEEP_DAYS; i++) {
    cursor.setDate(cursor.getDate() - 1);
    const y = cursor.getFullYear();
    const m = String(cursor.getMonth() + 1).padStart(2, "0");
    const d = String(cursor.getDate()).padStart(2, "0");
    const rec = records[`${y}-${m}-${d}`];
    if (rec?.restDay) continue;
    if (!isStreakDay(rec)) break;
    streak++;
  }
  return streak;
}
