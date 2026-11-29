import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSyncExternalStore } from "react";

import {
  clearStudySessionPresence,
  pushCoopCelebration,
  syncStudySessionPresence,
  type NearbyCoopFriend,
} from "@/lib/coop";
import { dayKey } from "@/lib/dayKey";
import { updateGameStats } from "@/lib/gameStats";
import { isRestModeActive } from "@/lib/restMode";
import { addGoalTime, type ScheduledItem } from "@/lib/scheduleStore";
import {
  WORK_TIMER_COOP_XP_PER_10_MIN,
  WORK_TIMER_MAX_DAILY_MS,
  WORK_TIMER_SOLO_XP_PER_10_MIN,
} from "@/lib/walkingRules";
import { awardSocialXp } from "@/lib/xpLedger";

/**
 * The goal timer: started from the map while the user is at a goal, stopped
 * by hand or by walking away (`goalCheckIn`). One runs at a time.
 *
 * What its time counts toward depends on the goal's type (`TimerMode`):
 * - "work": hours worked (Stats, leaderboard, account sync), the goal's own
 *   time, AND Work timer XP:
 *     • Solo:  2.5 XP / 10 min (15 XP/hr)
 *     • Co-op (friend within 50 m): 3.5 XP / 10 min (21 XP/hr)
 *     • Shared daily cap of 3 hours/day (45 XP solo, up to 63 XP co-op).
 *   Fractional credit carries across Work sessions on the same day so no
 *   half-points are lost.
 * - "typed": only the goal's own time, which Stats shows per type (0 XP).
 * - "untyped": nothing; the time shows while it runs and is dropped on stop (0 XP).
 */

export type TimerMode = "work" | "typed" | "untyped";

const WORK_TIMER_XP_STORAGE_KEY = "workTimerDailyXp";
const HEARTBEAT_INTERVAL_MS = 60_000;
const TEN_MINUTES_MS = 10 * 60 * 1000;

type StudyGoalMeta = Pick<
  ScheduledItem,
  "id" | "title" | "location" | "latitude" | "longitude" | "isPrivate" | "placeId"
>;

type DailyWorkXp = {
  day: string;
  soloMs: number;
  coopMs: number;
  xpPaid: number;
};

type StudySessionState = {
  activeGoalId: string | null;
  startedAtMs: number | null;
  /** Hours worked when the timer started; a work timer adds its time on top. */
  baseHoursStudied: number;
  elapsedMs: number;
  mode: TimerMode;
  /** Primary nearby friend checked in / studying within 50 m, if any. */
  coopPartner: NearbyCoopFriend | null;
  /** Billable solo Work ms accumulated during this session (within today's 3h cap). */
  soloWorkMs: number;
  /** Billable co-op Work ms accumulated during this session (within today's 3h cap). */
  coopWorkMs: number;
  /** Live whole XP earned so far in this Work session (0 for non-work goals). */
  timerXpLive: number;
  /** True once today's 3-hour Work timer XP cap is reached. */
  timerCapReached: boolean;
};

let state: StudySessionState = {
  activeGoalId: null,
  startedAtMs: null,
  baseHoursStudied: 0,
  elapsedMs: 0,
  mode: "untyped",
  coopPartner: null,
  soloWorkMs: 0,
  coopWorkMs: 0,
  timerXpLive: 0,
  timerCapReached: false,
};

type Listener = () => void;
const listeners = new Set<Listener>();
let tickTimer: ReturnType<typeof setInterval> | null = null;
let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
let lastTickMs: number | null = null;
let activeGoalMeta: StudyGoalMeta | null = null;
/** Best partner seen during this session, preserved for the stop celebration banner. */
let sessionPartnerSnapshot: NearbyCoopFriend | null = null;
let cachedDaily: DailyWorkXp = { day: "", soloMs: 0, coopMs: 0, xpPaid: 0 };

function notify(): void {
  listeners.forEach((listener) => listener());
}

function setState(next: StudySessionState): void {
  state = next;
  notify();
}

function getTodayDaily(today: string): DailyWorkXp {
  return cachedDaily.day === today ? cachedDaily : { day: today, soloMs: 0, coopMs: 0, xpPaid: 0 };
}

async function readDailyWorkXp(today: string): Promise<DailyWorkXp> {
  if (cachedDaily.day === today) return cachedDaily;
  try {
    const raw = await AsyncStorage.getItem(WORK_TIMER_XP_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<DailyWorkXp>;
      if (parsed.day === today) {
        cachedDaily = {
          day: today,
          soloMs: typeof parsed.soloMs === "number" && Number.isFinite(parsed.soloMs) ? Math.max(0, parsed.soloMs) : 0,
          coopMs: typeof parsed.coopMs === "number" && Number.isFinite(parsed.coopMs) ? Math.max(0, parsed.coopMs) : 0,
          xpPaid: typeof parsed.xpPaid === "number" && Number.isFinite(parsed.xpPaid) ? Math.max(0, Math.floor(parsed.xpPaid)) : 0,
        };
        return cachedDaily;
      }
    }
  } catch {
    // Ignore storage read errors.
  }
  cachedDaily = { day: today, soloMs: 0, coopMs: 0, xpPaid: 0 };
  return cachedDaily;
}

async function commitDailyWorkXp(today: string, addedSoloMs: number, addedCoopMs: number): Promise<number> {
  const prev = await readDailyWorkXp(today);
  const remaining = Math.max(0, WORK_TIMER_MAX_DAILY_MS - (prev.soloMs + prev.coopMs));
  // Credit co-op ms first (higher rate) if somehow slightly over budget.
  const billableCoop = Math.min(addedCoopMs, remaining);
  const billableSolo = Math.min(addedSoloMs, Math.max(0, remaining - billableCoop));

  const nextSolo = prev.soloMs + billableSolo;
  const nextCoop = prev.coopMs + billableCoop;
  const totalCredit =
    (nextSolo / TEN_MINUTES_MS) * WORK_TIMER_SOLO_XP_PER_10_MIN +
    (nextCoop / TEN_MINUTES_MS) * WORK_TIMER_COOP_XP_PER_10_MIN;
  const totalWholeXp = Math.floor(totalCredit + 1e-9);
  const newlyEarned = Math.max(0, totalWholeXp - prev.xpPaid);

  cachedDaily = {
    day: today,
    soloMs: nextSolo,
    coopMs: nextCoop,
    xpPaid: prev.xpPaid + newlyEarned,
  };
  try {
    await AsyncStorage.setItem(WORK_TIMER_XP_STORAGE_KEY, JSON.stringify(cachedDaily));
  } catch {
    // Ignore storage write errors.
  }
  return newlyEarned;
}

/** Computes live whole XP earned so far this session and whether the 3h daily cap is hit. */
function previewWorkXp(
  mode: TimerMode,
  sessionSoloMs: number,
  sessionCoopMs: number,
): { xp: number; capReached: boolean } {
  if (mode !== "work" || isRestModeActive()) return { xp: 0, capReached: false };
  const daily = getTodayDaily(dayKey());
  const totalMs = daily.soloMs + daily.coopMs + sessionSoloMs + sessionCoopMs;
  const totalCredit =
    ((daily.soloMs + sessionSoloMs) / TEN_MINUTES_MS) * WORK_TIMER_SOLO_XP_PER_10_MIN +
    ((daily.coopMs + sessionCoopMs) / TEN_MINUTES_MS) * WORK_TIMER_COOP_XP_PER_10_MIN;
  const xp = Math.max(0, Math.floor(totalCredit + 1e-9) - daily.xpPaid);
  return { xp, capReached: totalMs >= WORK_TIMER_MAX_DAILY_MS };
}

function stopTick(): void {
  if (tickTimer) {
    clearInterval(tickTimer);
    tickTimer = null;
  }
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  lastTickMs = null;
}

function tick(): void {
  if (!state.startedAtMs || !state.activeGoalId) return;
  const now = Date.now();
  const dtMs = lastTickMs != null ? Math.max(0, Math.min(5_000, now - lastTickMs)) : 1000;
  lastTickMs = now;
  const elapsedMs = Math.max(0, now - state.startedAtMs);

  let soloWorkMs = state.soloWorkMs;
  let coopWorkMs = state.coopWorkMs;
  if (state.mode === "work") {
    const daily = getTodayDaily(dayKey());
    const remaining = Math.max(0, WORK_TIMER_MAX_DAILY_MS - (daily.soloMs + daily.coopMs + soloWorkMs + coopWorkMs));
    const billable = Math.min(dtMs, remaining);
    if (billable > 0) {
      if (state.coopPartner) coopWorkMs += billable;
      else soloWorkMs += billable;
    }
  }

  const { xp: timerXpLive, capReached: timerCapReached } = previewWorkXp(state.mode, soloWorkMs, coopWorkMs);
  state = { ...state, elapsedMs, soloWorkMs, coopWorkMs, timerXpLive, timerCapReached };

  // Only Work time counts as hours worked, and it does so live.
  if (state.mode === "work") {
    updateGameStats({ hoursStudied: state.baseHoursStudied + elapsedMs / 3_600_000 });
  }
  notify();
}

function startTick(): void {
  stopTick();
  lastTickMs = Date.now();
  tickTimer = setInterval(tick, 1000);
  if (activeGoalMeta) {
    const meta = activeGoalMeta;
    const mode = state.mode;
    void syncStudySessionPresence(meta, mode);
    heartbeatTimer = setInterval(() => {
      if (activeGoalMeta && state.activeGoalId) {
        void syncStudySessionPresence(activeGoalMeta, state.mode);
      }
    }, HEARTBEAT_INTERVAL_MS);
  }
}

/** Updates the active co-op partner detected within 50 m of the user's current goal. */
export function setStudyCoopPartner(partner: NearbyCoopFriend | null): void {
  if (partner && state.activeGoalId) {
    sessionPartnerSnapshot = partner;
  }
  const prevId = state.coopPartner?.userId ?? null;
  const prevStudying = state.coopPartner?.isStudying ?? false;
  const nextId = partner?.userId ?? null;
  const nextStudying = partner?.isStudying ?? false;
  if (prevId === nextId && prevStudying === nextStudying) return;
  setState({ ...state, coopPartner: partner });
}

/** Starts the timer at a goal. `currentHoursStudied` is today's hours worked so far. */
export function startStudySession(
  goal: StudyGoalMeta | string,
  currentHoursStudied: number,
  mode: TimerMode,
): void {
  const goalId = typeof goal === "string" ? goal : goal.id;
  if (!goalId) return;
  if (state.activeGoalId === goalId && state.startedAtMs) return;

  // Ensure at most one active session at a time.
  if (state.activeGoalId && state.startedAtMs) {
    stopStudySession();
  }

  activeGoalMeta = typeof goal === "string" ? null : goal;
  sessionPartnerSnapshot = state.coopPartner;
  const today = dayKey();
  void readDailyWorkXp(today).then(() => {
    if (state.activeGoalId === goalId) {
      const { xp, capReached } = previewWorkXp(state.mode, state.soloWorkMs, state.coopWorkMs);
      setState({ ...state, timerXpLive: xp, timerCapReached: capReached });
    }
  });

  const { capReached } = previewWorkXp(mode, 0, 0);
  setState({
    activeGoalId: goalId,
    startedAtMs: Date.now(),
    baseHoursStudied: currentHoursStudied,
    elapsedMs: 0,
    mode,
    coopPartner: state.coopPartner,
    soloWorkMs: 0,
    coopWorkMs: 0,
    timerXpLive: 0,
    timerCapReached: capReached,
  });
  startTick();
}

/** Stops the timer, clears server presence, awards any earned Work timer XP, and saves its time. */
export function stopStudySession(): number {
  if (!state.activeGoalId || !state.startedAtMs) return 0;

  const now = Date.now();
  const dtMs = lastTickMs != null ? Math.max(0, Math.min(5_000, now - lastTickMs)) : 0;
  const elapsedMs = Math.max(0, now - state.startedAtMs);
  const elapsedHours = elapsedMs / 3_600_000;
  const { activeGoalId, mode } = state;

  let finalSoloWorkMs = state.soloWorkMs;
  let finalCoopWorkMs = state.coopWorkMs;
  if (mode === "work" && dtMs > 0) {
    const daily = getTodayDaily(dayKey());
    const remaining = Math.max(
      0,
      WORK_TIMER_MAX_DAILY_MS - (daily.soloMs + daily.coopMs + finalSoloWorkMs + finalCoopWorkMs),
    );
    const billable = Math.min(dtMs, remaining);
    if (state.coopPartner) finalCoopWorkMs += billable;
    else finalSoloWorkMs += billable;
  }

  const partner = state.coopPartner ?? sessionPartnerSnapshot;
  const meta = activeGoalMeta;
  const finalHoursStudied = mode === "work" ? state.baseHoursStudied + elapsedHours : state.baseHoursStudied;

  stopTick();
  activeGoalMeta = null;
  sessionPartnerSnapshot = null;
  void clearStudySessionPresence();

  if (mode === "work") updateGameStats({ hoursStudied: finalHoursStudied });
  if (mode !== "untyped") addGoalTime(activeGoalId, elapsedMs);

  if (mode === "work" && !isRestModeActive() && (finalSoloWorkMs > 0 || finalCoopWorkMs > 0)) {
    const today = dayKey();
    void commitDailyWorkXp(today, finalSoloWorkMs, finalCoopWorkMs).then((earnedXp) => {
      if (earnedXp <= 0) return;
      void awardSocialXp(earnedXp, "workTimer");
      if (finalCoopWorkMs > 0 && partner) {
        pushCoopCelebration({
          friendName: partner.displayName,
          friendLook: partner.look,
          friendIsPlus: partner.isPlus,
          placeName: meta?.location || meta?.title || partner.placeName,
          hasCoopGoal: false,
          hasWalkTogether: false,
          isStudySession: true,
          totalXp: earnedXp,
        });
      }
    });
  }

  setState({
    activeGoalId: null,
    startedAtMs: null,
    baseHoursStudied: finalHoursStudied,
    elapsedMs: 0,
    mode: "untyped",
    coopPartner: state.coopPartner,
    soloWorkMs: 0,
    coopWorkMs: 0,
    timerXpLive: 0,
    timerCapReached: false,
  });
  return elapsedHours;
}

export function isStudyingGoal(goalId: string): boolean {
  return !!goalId && state.activeGoalId === goalId && state.startedAtMs != null;
}

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): StudySessionState {
  return state;
}

/** Current session for non-React callers such as background location tasks. */
export function getStudySession(): StudySessionState {
  return state;
}

export function useStudySession() {
  return useSyncExternalStore(subscribe, getSnapshot);
}

/**
 * Subscribes to one derived value from the study session, re-rendering only
 * when that value changes (`select` must return a primitive or stable ref).
 */
export function useStudySessionSelector<T>(select: (session: StudySessionState) => T): T {
  return useSyncExternalStore(subscribe, () => select(state));
}
