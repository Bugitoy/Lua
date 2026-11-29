import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSyncExternalStore } from "react";

import { dayKey } from "@/lib/dayKey";
import { getGameStats, subscribeGameStats } from "@/lib/gameStats";
import { haversineMeters, type LatLngPoint } from "@/lib/geo";
import { isRestModeActive, startRestMode, subscribeRestMode } from "@/lib/restMode";
import { getGpsMetersToday } from "@/lib/stepCounter";
import { getDailyStepGoal, startStepGoal, subscribeStepGoal } from "@/lib/stepGoal";
import {
  ARRIVAL_MIN_METERS,
  ARRIVAL_MIN_STEPS,
  DAILY_STEP_GOAL_XP,
  GOAL_ARRIVAL_XP,
  SAME_STOP_RADIUS_METERS,
  STEPS_PER_XP,
} from "@/lib/walkingRules";

/**
 * The player's XP, saved on the phone. The total only ever goes up.
 *
 * Tracks lifetime total XP, daily XP earned, a per-source daily breakdown, and
 * the last total XP the user saw on the XP Breakdown screen today so the fluid
 * bar animation always starts where they last left off.
 */

const STORAGE_KEY = "xpLedger";

export type XpSource =
  | "steps"
  | "stepGoal"
  | "goals"
  | "workTimer"
  | "coopGoal"
  | "walkTogether"
  | "cheers"
  | "challenges"
  | "sharedStreaks";

export type SocialXpSource = Exclude<XpSource, "steps" | "stepGoal" | "goals">;

export type XpDailyBreakdown = Record<XpSource, number>;

const XP_SOURCES: readonly XpSource[] = [
  "steps",
  "stepGoal",
  "goals",
  "workTimer",
  "coopGoal",
  "walkTogether",
  "cheers",
  "challenges",
  "sharedStreaks",
];

function emptyBreakdown(): XpDailyBreakdown {
  return {
    steps: 0,
    stepGoal: 0,
    goals: 0,
    workTimer: 0,
    coopGoal: 0,
    walkTogether: 0,
    cheers: 0,
    challenges: 0,
    sharedStreaks: 0,
  };
}

type Ledger = {
  totalXp: number;
  /** Day the daily fields below belong to. */
  day: string;
  /** XP already paid for today's steps. */
  stepXpPaid: number;
  stepGoalPaid: boolean;
  /** Steps and GPS metres at the last arrival that earned XP, or 0 at the start of the day. */
  baselineSteps: number;
  baselineMeters: number;
  /** Where the last arrival that earned XP was; goals right next to it earn nothing. */
  lastStop: LatLngPoint | null;
  /** Visits that were walked to but whose goals aren't ticked off yet; the first tick pays. */
  unpaidArrivals: string[];
  /** Total XP when the day began, so the day's earnings are `totalXp - dayStartXp`. */
  dayStartXp: number;
  /** XP earned today, broken down by source (resets at midnight). */
  dailyBreakdown: XpDailyBreakdown;
  /** Per-source breakdown the last time the user opened Today's XP today (for `+X new` badges & pours). */
  lastBreakdownBySource: XpDailyBreakdown;
  /** Total XP the last time the user opened the XP Breakdown screen today (starts at `dayStartXp` each day). */
  lastBreakdownXp: number;
};

type LedgerState = Ledger & { hydrated: boolean };

function freshDay(day: string, totalXp: number): Omit<Ledger, "totalXp"> {
  return {
    day,
    dayStartXp: totalXp,
    lastBreakdownXp: totalXp,
    dailyBreakdown: emptyBreakdown(),
    lastBreakdownBySource: emptyBreakdown(),
    stepXpPaid: 0,
    stepGoalPaid: false,
    baselineSteps: 0,
    baselineMeters: 0,
    lastStop: null,
    unpaidArrivals: [],
  };
}

let state: LedgerState = { totalXp: 0, ...freshDay(dayKey(), 0), hydrated: false };
let loadPromise: Promise<void> | null = null;
/** XP earned on the saved day that had already ended when Lua opened. */
let closedDay: { day: string; xpEarned: number } | null = null;

type Listener = () => void;
const listeners = new Set<Listener>();

function notify(): void {
  listeners.forEach((l) => l());
}

export type XpLedgerSnapshot = Ledger;

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  void startXpLedger();
  return () => {
    listeners.delete(listener);
  };
}

/** Calls `listener` on every XP ledger change, e.g. for Cloud Sync. */
export function subscribeXpLedger(listener: Listener): () => void {
  return subscribe(listener);
}

/** Synchronous snapshot of the XP ledger for Cloud Sync. */
export function getXpLedgerSnapshot(): XpLedgerSnapshot {
  const { hydrated: _hydrated, ...ledger } = state;
  return ledger;
}

/**
 * Losslessly merges a remote XP ledger snapshot into this device.
 * `totalXp` only ever moves upward; same-day per-source breakdowns and step
 * watermarks take the max so walking or goals completed on either device are kept.
 */
export function mergeCloudXpLedger(raw: unknown): boolean {
  const remote = sanitize(raw);
  if (!remote || !state.hydrated) return false;

  const nextTotalXp = Math.max(state.totalXp, remote.totalXp);
  if (remote.day === state.day) {
    const dailyBreakdown = emptyBreakdown();
    const lastBreakdownBySource = emptyBreakdown();
    for (const key of XP_SOURCES) {
      dailyBreakdown[key] = Math.max(state.dailyBreakdown[key], remote.dailyBreakdown[key]);
      lastBreakdownBySource[key] = Math.max(
        state.lastBreakdownBySource[key],
        remote.lastBreakdownBySource[key],
      );
    }
    const nextStepXpPaid = Math.max(state.stepXpPaid, remote.stepXpPaid);
    const nextStepGoalPaid = state.stepGoalPaid || remote.stepGoalPaid;
    const nextDayStartXp = Math.min(nextTotalXp, Math.min(state.dayStartXp, remote.dayStartXp));
    const nextLastBreakdownXp = Math.min(
      nextTotalXp,
      Math.max(nextDayStartXp, state.lastBreakdownXp, remote.lastBreakdownXp),
    );
    const nextUnpaid = Array.from(new Set([...state.unpaidArrivals, ...remote.unpaidArrivals]));
    const nextBaselineSteps = Math.max(state.baselineSteps, remote.baselineSteps);
    const nextBaselineMeters = Math.max(state.baselineMeters, remote.baselineMeters);
    const nextLastStop = state.lastStop ?? remote.lastStop;

    const changed =
      nextTotalXp !== state.totalXp ||
      nextStepXpPaid !== state.stepXpPaid ||
      nextStepGoalPaid !== state.stepGoalPaid ||
      nextDayStartXp !== state.dayStartXp ||
      nextLastBreakdownXp !== state.lastBreakdownXp ||
      nextBaselineSteps !== state.baselineSteps ||
      nextBaselineMeters !== state.baselineMeters ||
      nextUnpaid.length !== state.unpaidArrivals.length ||
      (!state.lastStop && remote.lastStop != null) ||
      XP_SOURCES.some(
        (k) =>
          dailyBreakdown[k] !== state.dailyBreakdown[k] ||
          lastBreakdownBySource[k] !== state.lastBreakdownBySource[k],
      );

    if (!changed) return false;
    commit({
      totalXp: nextTotalXp,
      stepXpPaid: nextStepXpPaid,
      stepGoalPaid: nextStepGoalPaid,
      dayStartXp: nextDayStartXp,
      lastBreakdownXp: nextLastBreakdownXp,
      dailyBreakdown,
      lastBreakdownBySource,
      unpaidArrivals: nextUnpaid,
      baselineSteps: nextBaselineSteps,
      baselineMeters: nextBaselineMeters,
      lastStop: nextLastStop,
    });
    return true;
  }

  if (nextTotalXp > state.totalXp) {
    const delta = nextTotalXp - state.totalXp;
    const earnedToday = Math.max(0, state.totalXp - state.dayStartXp);
    const nextDayStartXp = Math.max(0, nextTotalXp - earnedToday);
    const nextLastBreakdownXp = Math.min(nextTotalXp, state.lastBreakdownXp + delta);
    commit({
      totalXp: nextTotalXp,
      dayStartXp: nextDayStartXp,
      lastBreakdownXp: nextLastBreakdownXp,
    });
    return true;
  }

  return false;
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback;
}

function sanitizeBreakdown(
  raw: unknown,
  stepXpPaid: number,
  stepGoalPaid: boolean,
): XpDailyBreakdown {
  const out = emptyBreakdown();
  if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    for (const key of XP_SOURCES) {
      out[key] = finiteOr(obj[key], 0);
    }
  }
  // Backfill steps & step-goal from ledgers saved before `dailyBreakdown` existed.
  if (out.steps < stepXpPaid) out.steps = stepXpPaid;
  if (stepGoalPaid && out.stepGoal === 0) out.stepGoal = DAILY_STEP_GOAL_XP;
  return out;
}

function sanitize(raw: unknown): Ledger | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const stop = r.lastStop as Record<string, unknown> | null | undefined;
  const totalXp = finiteOr(r.totalXp, 0);
  const stepXpPaid = finiteOr(r.stepXpPaid, 0);
  const stepGoalPaid = r.stepGoalPaid === true;
  const dayStartXp = finiteOr(r.dayStartXp, totalXp);
  const dailyBreakdown = sanitizeBreakdown(r.dailyBreakdown, stepXpPaid, stepGoalPaid);
  const lastBreakdownBySource = r.lastBreakdownBySource
    ? sanitizeBreakdown(r.lastBreakdownBySource, 0, false)
    : emptyBreakdown();
  return {
    totalXp,
    day: typeof r.day === "string" ? r.day : "",
    stepXpPaid,
    stepGoalPaid,
    baselineSteps: finiteOr(r.baselineSteps, 0),
    baselineMeters: finiteOr(r.baselineMeters, 0),
    dayStartXp,
    dailyBreakdown,
    lastBreakdownBySource,
    // Ledgers saved before breakdown tracking start today's animation from `dayStartXp`.
    lastBreakdownXp: finiteOr(r.lastBreakdownXp, dayStartXp),
    lastStop:
      stop && typeof stop.latitude === "number" && typeof stop.longitude === "number"
        ? { latitude: stop.latitude, longitude: stop.longitude }
        : null,
    unpaidArrivals: Array.isArray(r.unpaidArrivals)
      ? r.unpaidArrivals.filter((id): id is string => typeof id === "string")
      : [],
  };
}

function commit(next: Partial<Ledger>): void {
  state = { ...state, ...next };
  notify();
  const { hydrated: _hydrated, ...ledger } = state;
  AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(ledger)).catch(() => {});
}

/** Pays XP for new steps and for reaching the daily step goal. */
function syncStepXp(): void {
  if (!state.hydrated) return;
  const steps = getGameStats().stepsToday;
  const stepGoal = getDailyStepGoal();
  const earned = Math.floor(steps / STEPS_PER_XP);
  if (isRestModeActive()) {
    // Absorb step watermark during Rest Mode so those steps earn 0 XP now and later.
    const absorbed: Partial<Ledger> = {};
    if (earned > state.stepXpPaid) absorbed.stepXpPaid = earned;
    if (!state.stepGoalPaid && steps >= stepGoal) absorbed.stepGoalPaid = true;
    if (Object.keys(absorbed).length > 0) commit(absorbed);
    return;
  }
  const next: Partial<Ledger> = {};
  let gained = 0;
  let nextBreakdown: XpDailyBreakdown | null = null;
  if (earned > state.stepXpPaid) {
    const delta = earned - state.stepXpPaid;
    gained += delta;
    next.stepXpPaid = earned;
    nextBreakdown = { ...state.dailyBreakdown, steps: state.dailyBreakdown.steps + delta };
  }
  if (!state.stepGoalPaid && steps >= stepGoal) {
    gained += DAILY_STEP_GOAL_XP;
    next.stepGoalPaid = true;
    nextBreakdown = {
      ...(nextBreakdown ?? state.dailyBreakdown),
      stepGoal: (nextBreakdown ?? state.dailyBreakdown).stepGoal + DAILY_STEP_GOAL_XP,
    };
  }
  if (gained > 0) {
    commit({
      ...next,
      ...(nextBreakdown ? { dailyBreakdown: nextBreakdown } : {}),
      totalXp: state.totalXp + gained,
    });
  }
}

/** Loads the saved XP once and starts paying for steps. Safe to call repeatedly. */
export function startXpLedger(): Promise<void> {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    let saved: Ledger | null = null;
    try {
      const [raw] = await Promise.all([
        AsyncStorage.getItem(STORAGE_KEY),
        startRestMode(),
        startStepGoal(),
      ]);
      if (raw) saved = sanitize(JSON.parse(raw));
    } catch {
      // Start from zero.
    }
    const today = dayKey();
    if (saved && saved.day !== today && saved.day) {
      closedDay = { day: saved.day, xpEarned: Math.max(0, saved.totalXp - saved.dayStartXp) };
    }
    const ledger: Ledger = saved
      ? saved.day === today
        ? saved
        : { totalXp: saved.totalXp, ...freshDay(today, saved.totalXp) }
      : { totalXp: 0, ...freshDay(today, 0) };
    state = { ...ledger, hydrated: true };
    notify();
    subscribeGameStats(syncStepXp);
    subscribeRestMode(syncStepXp);
    subscribeStepGoal(syncStepXp);
    syncStepXp();
  })();
  return loadPromise;
}

/**
 * Called when the player reaches goals, as visit `arrivalId`. The visit earns
 * GOAL_ARRIVAL_XP only when the player walked there: enough steps or GPS
 * distance since the last earning arrival, and not right next to it. The XP is
 * held until a goal from the visit is ticked off (`payGoalArrival`).
 * Returns whether the visit earned XP.
 */
export async function measureGoalArrival(goal: LatLngPoint, arrivalId: string): Promise<boolean> {
  // Read progress now, before waiting, so it matches the moment of arrival.
  const steps = getGameStats().stepsToday;
  const meters = getGpsMetersToday();
  await startXpLedger();
  if (isRestModeActive()) return false;

  const walkedSteps = steps - state.baselineSteps;
  const walkedMeters = meters - state.baselineMeters;
  const walked = walkedSteps >= ARRIVAL_MIN_STEPS || walkedMeters >= ARRIVAL_MIN_METERS;
  const sameStop =
    state.lastStop != null && haversineMeters(goal, state.lastStop) <= SAME_STOP_RADIUS_METERS;
  if (!walked || sameStop) return false;

  commit({
    baselineSteps: steps,
    baselineMeters: meters,
    lastStop: { latitude: goal.latitude, longitude: goal.longitude },
    unpaidArrivals: [...state.unpaidArrivals, arrivalId],
  });
  return true;
}

/** Pays a visit's held XP when the first of its goals is ticked off. Returns whether XP was paid. */
export async function payGoalArrival(arrivalId: string): Promise<boolean> {
  await startXpLedger();
  if (isRestModeActive()) return false;
  if (!state.unpaidArrivals.includes(arrivalId)) return false;
  commit({
    totalXp: state.totalXp + GOAL_ARRIVAL_XP,
    dailyBreakdown: {
      ...state.dailyBreakdown,
      goals: state.dailyBreakdown.goals + GOAL_ARRIVAL_XP,
    },
    unpaidArrivals: state.unpaidArrivals.filter((id) => id !== arrivalId),
  });
  return true;
}

/** Awards bonus XP from Work timer or social interactions (co-op, cheers, challenges, streaks). */
export async function awardSocialXp(amount: number, source?: SocialXpSource): Promise<boolean> {
  const bonus = Math.max(0, Math.round(amount));
  if (bonus <= 0) return false;
  await startXpLedger();
  if (isRestModeActive()) return false;
  commit({
    totalXp: state.totalXp + bonus,
    ...(source
      ? {
          dailyBreakdown: {
            ...state.dailyBreakdown,
            [source]: state.dailyBreakdown[source] + bonus,
          },
        }
      : {}),
  });
  return true;
}

/**
 * Starts a new day's XP bookkeeping. Call after today's steps reset to 0, so
 * yesterday's steps aren't paid twice.
 */
export function beginXpDay(day: string): void {
  if (!state.hydrated || state.day === day) return;
  commit(freshDay(day, state.totalXp));
}

/** Records the XP total and per-source breakdown the user has now seen today. */
export function markXpBreakdownSeen(seenTotalXp: number): void {
  if (!state.hydrated) return;
  const clamped = Math.max(0, Math.round(seenTotalXp));
  commit({
    lastBreakdownXp: clamped,
    lastBreakdownBySource: { ...state.dailyBreakdown },
  });
}

/** Synchronous snapshot used when opening the XP Breakdown screen. */
export function getXpBreakdownSnapshot(): {
  totalXp: number;
  dayStartXp: number;
  lastBreakdownXp: number;
  earnedToday: number;
  dailyBreakdown: XpDailyBreakdown;
  lastBreakdownBySource: XpDailyBreakdown;
} {
  return {
    totalXp: state.totalXp,
    dayStartXp: state.dayStartXp,
    lastBreakdownXp: state.lastBreakdownXp,
    earnedToday: Math.max(0, state.totalXp - state.dayStartXp),
    dailyBreakdown: state.dailyBreakdown,
    lastBreakdownBySource: state.lastBreakdownBySource,
  };
}

/** XP earned on `day`: today's running figure, or the day that ended while Lua was closed. */
export function xpEarnedOn(day: string): number {
  if (state.day === day) return Math.max(0, state.totalXp - state.dayStartXp);
  if (closedDay?.day === day) return closedDay.xpEarned;
  return 0;
}

function getTotalXp(): number {
  return state.totalXp;
}

function getXpEarnedToday(): number {
  return Math.max(0, state.totalXp - state.dayStartXp);
}

function getDailyBreakdown(): XpDailyBreakdown {
  return state.dailyBreakdown;
}

/** XP earned so far today. */
export function useXpEarnedToday(): number {
  return useSyncExternalStore(subscribe, getXpEarnedToday);
}

/** Today's per-source XP breakdown. */
export function useXpDailyBreakdown(): XpDailyBreakdown {
  return useSyncExternalStore(subscribe, getDailyBreakdown);
}

function getHydrated(): boolean {
  return state.hydrated;
}

/** Lifetime XP earned. Re-renders only when it changes. */
export function useLedgerXp(): number {
  return useSyncExternalStore(subscribe, getTotalXp);
}

/** False until saved XP has loaded, so screens don't treat the starting 0 as real. */
export function useXpLoaded(): boolean {
  return useSyncExternalStore(subscribe, getHydrated);
}
