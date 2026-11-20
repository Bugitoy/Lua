import { useSyncExternalStore } from "react";

import { updateGameStats } from "@/lib/gameStats";
import { addGoalTime } from "@/lib/scheduleStore";

/**
 * The goal timer: started from the map while the user is at a goal, stopped
 * by hand or by walking away (`goalCheckIn`). One runs at a time.
 *
 * What its time counts toward depends on the goal's type (`TimerMode`):
 * - "work": hours worked (Stats, leaderboard, account sync) and the goal's own time.
 * - "typed": only the goal's own time, which Stats shows per type.
 * - "untyped": nothing; the time shows while it runs and is dropped on stop.
 */

export type TimerMode = "work" | "typed" | "untyped";

type StudySessionState = {
  activeGoalId: string | null;
  startedAtMs: number | null;
  /** Hours worked when the timer started; a work timer adds its time on top. */
  baseHoursStudied: number;
  elapsedMs: number;
  mode: TimerMode;
};

let state: StudySessionState = {
  activeGoalId: null,
  startedAtMs: null,
  baseHoursStudied: 0,
  elapsedMs: 0,
  mode: "untyped",
};

type Listener = () => void;
const listeners = new Set<Listener>();
let tickTimer: ReturnType<typeof setInterval> | null = null;

function notify(): void {
  listeners.forEach((listener) => listener());
}

function setState(next: StudySessionState): void {
  state = next;
  notify();
}

function stopTick(): void {
  if (tickTimer) {
    clearInterval(tickTimer);
    tickTimer = null;
  }
}

function tick(): void {
  if (!state.startedAtMs || !state.activeGoalId) return;
  const elapsedMs = Math.max(0, Date.now() - state.startedAtMs);
  state = { ...state, elapsedMs };
  // Only Work time counts as hours worked, and it does so live.
  if (state.mode === "work") updateGameStats({ hoursStudied: state.baseHoursStudied + elapsedMs / 3_600_000 });
  notify();
}

function startTick(): void {
  stopTick();
  tickTimer = setInterval(tick, 1000);
}

/** Starts the timer at a goal. `currentHoursStudied` is today's hours worked so far. */
export function startStudySession(goalId: string, currentHoursStudied: number, mode: TimerMode): void {
  if (!goalId) return;
  if (state.activeGoalId === goalId && state.startedAtMs) return;

  // Ensure at most one active session at a time.
  if (state.activeGoalId && state.startedAtMs) {
    stopStudySession();
  }

  setState({
    activeGoalId: goalId,
    startedAtMs: Date.now(),
    baseHoursStudied: currentHoursStudied,
    elapsedMs: 0,
    mode,
  });
  startTick();
}

/** Stops the timer and saves its time as its mode says. Returns the hours it ran. */
export function stopStudySession(): number {
  if (!state.activeGoalId || !state.startedAtMs) return 0;

  const elapsedMs = Math.max(0, Date.now() - state.startedAtMs);
  const elapsedHours = elapsedMs / 3_600_000;
  const { activeGoalId, mode } = state;
  const finalHoursStudied = mode === "work" ? state.baseHoursStudied + elapsedHours : state.baseHoursStudied;

  stopTick();
  if (mode === "work") updateGameStats({ hoursStudied: finalHoursStudied });
  if (mode !== "untyped") addGoalTime(activeGoalId, elapsedMs);
  setState({
    activeGoalId: null,
    startedAtMs: null,
    baseHoursStudied: finalHoursStudied,
    elapsedMs: 0,
    mode: "untyped",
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
