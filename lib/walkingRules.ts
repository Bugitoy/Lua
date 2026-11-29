/**
 * The numbers behind Lua's walking-first rules: what earns XP and how a day
 * changes Lua's health. Kept in one place so they are easy to tune.
 */

/** Default daily step goal (fixed for Free users; default for Luarly+). */
export const DAILY_STEP_GOAL = 6000;
/** Minimum allowed custom daily step goal for Luarly+ users. */
export const MIN_DAILY_STEP_GOAL = 4000;
/** Maximum allowed custom daily step goal for Luarly+ users. */
export const MAX_DAILY_STEP_GOAL = 20000;
/** Stepper increment in the Custom Daily Step Goal UI. */
export const STEP_GOAL_INCREMENT = 500;
/** Average walking stride, for turning GPS distance into steps when there is no step counter. */
export const METERS_PER_STEP = 0.8;

/** Clamps a custom daily step goal strictly to [4,000, 20,000]. */
export function clampStepGoal(raw: number): number {
  if (!Number.isFinite(raw)) return DAILY_STEP_GOAL;
  return Math.min(MAX_DAILY_STEP_GOAL, Math.max(MIN_DAILY_STEP_GOAL, Math.round(raw)));
}

// ─── XP ───────────────────────────────────────────────────────────────────────

/** 1 XP for every this many steps. */
export const STEPS_PER_XP = 100;
/** Paid once a day when the step goal is reached. */
export const DAILY_STEP_GOAL_XP = 100;
/** Paid for a goal you walked to. */
export const GOAL_ARRIVAL_XP = 50;
/** A goal pays only after this many steps since the last paid arrival… */
export const ARRIVAL_MIN_STEPS = 200;
/** …or this much GPS walking, for when steps aren't counted. */
export const ARRIVAL_MIN_METERS = 150;
/** Goals this close to the last paid arrival count as the same stop and pay nothing. */
export const SAME_STOP_RADIUS_METERS = 25;
/** Adding a goal this close to where you stand warns that it won't earn XP. */
export const TOO_CLOSE_GOAL_METERS = 150;

// ─── Work Timer & Co-op ───────────────────────────────────────────────────────

/** Bonus XP when two friends both reach the same place (within 50 m) on the same day. */
export const COOP_GOAL_BONUS_XP = 50;
/** Extra bonus XP when both friends arrive within 5 minutes of each other at the same place. */
export const WALK_TOGETHER_BONUS_XP = 35;
/** Solo Work timer XP rate: 2.5 XP per 10 minutes (15 XP/hr). */
export const WORK_TIMER_SOLO_XP_PER_10_MIN = 2.5;
/** Co-op Work timer XP rate (with a friend within 50 m): 3.5 XP per 10 minutes (21 XP/hr). */
export const WORK_TIMER_COOP_XP_PER_10_MIN = 3.5;
/** Daily cap on rewarded Work timer duration: 3 hours/day (45 XP solo, up to 63 XP co-op). */
export const WORK_TIMER_MAX_DAILY_MS = 3 * 60 * 60 * 1000;
/** Proximity radius (meters) for co-op arrival matching & co-op study sessions. */
export const COOP_PROXIMITY_RADIUS_METERS = 50;

// ─── Health ───────────────────────────────────────────────────────────────────

/** Health gained for a full day: step goal reached and every goal done. */
export const FULL_DAY_HEAL = 0.1;
/** Health lost for a day with no steps and no goals done. */
export const MAX_DAILY_DAMAGE = 0.25;
/** Day-end damage never takes health below this. */
export const HEALTH_FLOOR = 0.05;
/** How much of the day's grade comes from steps; the rest comes from goals. */
const STEP_WEIGHT = 0.6;

export type DayResult = {
  stepsToday: number;
  goalsDone: number;
  goalsTotal: number;
};

/**
 * Grades a day from 0 to 1. Steps count for 60% and goals for 40%. With no
 * goals set the day is graded on steps alone, so setting none isn't a free pass.
 */
export function dayScore(
  { stepsToday, goalsDone, goalsTotal }: DayResult,
  stepGoal: number = DAILY_STEP_GOAL,
): number {
  const target = clampStepGoal(stepGoal);
  const stepScore = Math.min(Math.max(stepsToday, 0) / target, 1);
  if (goalsTotal <= 0) return stepScore;
  const goalScore = Math.min(Math.max(goalsDone, 0) / goalsTotal, 1);
  return STEP_WEIGHT * stepScore + (1 - STEP_WEIGHT) * goalScore;
}

/**
 * Health after a day ends. A full day heals; anything less costs health in
 * proportion to how far short it fell.
 *
 *   6,000 steps + all goals → +10%
 *   3,000 steps + all goals → −7.5%
 *   no steps, no goals      → −25%
 */
export function healthAfterDay(
  health: number,
  day: DayResult,
  stepGoal: number = DAILY_STEP_GOAL,
): number {
  const score = dayScore(day, stepGoal);
  const next =
    score >= 1
      ? Math.min(1, health + FULL_DAY_HEAL)
      : Math.max(HEALTH_FLOOR, health - (1 - score) * MAX_DAILY_DAMAGE);
  // Round to 3 decimal places to avoid floating-point noise.
  return Math.round(next * 1000) / 1000;
}
