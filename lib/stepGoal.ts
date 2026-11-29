import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSyncExternalStore } from "react";

import { getBillingState, useIsPlus } from "@/lib/billing";
import { clampStepGoal, DAILY_STEP_GOAL } from "@/lib/walkingRules";

/**
 * Custom daily step goal store (Luarly+ perk).
 *
 * - Free accounts are fixed at `DAILY_STEP_GOAL` (6,000 steps).
 * - Luarly+ subscribers can customize their target strictly within 4,000 – 20,000 steps.
 * - If Luarly+ lapses, the effective goal automatically falls back to 6,000 while keeping
 *   the saved preference ready if they re-subscribe later.
 */

const STORAGE_KEY = "customDailyStepGoal";

type StepGoalState = {
  /** Saved Luarly+ preference (always clamped to 4,000 – 20,000). */
  savedGoal: number;
  hydrated: boolean;
};

let state: StepGoalState = { savedGoal: DAILY_STEP_GOAL, hydrated: false };
let loadPromise: Promise<void> | null = null;

type Listener = () => void;
const listeners = new Set<Listener>();

function notify(): void {
  listeners.forEach((l) => l());
}

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  void startStepGoal();
  return () => {
    listeners.delete(listener);
  };
}

/** Subscribes a non-React caller (e.g. xpLedger) to step-goal changes. */
export function subscribeStepGoal(listener: Listener): () => void {
  return subscribe(listener);
}

/** Loads the saved custom step goal once. Safe to call repeatedly. */
export function startStepGoal(): Promise<void> {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    let loaded = DAILY_STEP_GOAL;
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      if (raw != null) {
        const parsed = Number(raw);
        if (Number.isFinite(parsed)) loaded = clampStepGoal(parsed);
      }
    } catch {
      // Fall back to default 6,000 steps.
    }
    state = { savedGoal: loaded, hydrated: true };
    notify();
  })();
  return loadPromise;
}

/** Returns the saved preference (4,000 – 20,000), regardless of subscription state. */
export function getSavedStepGoal(): number {
  return state.savedGoal;
}

/** Returns the active daily step goal (custom for Luarly+, fixed 6,000 for Free). */
export function getDailyStepGoal(): number {
  return getBillingState().isPlus ? state.savedGoal : DAILY_STEP_GOAL;
}

/** Saves a custom daily step goal (clamped strictly to 4,000 – 20,000; Luarly+ only). */
export function setCustomStepGoal(
  rawSteps: number,
): { ok: true; goal: number } | { ok: false; reason: "not_plus" } {
  if (!getBillingState().isPlus) return { ok: false, reason: "not_plus" };
  const goal = clampStepGoal(rawSteps);
  state = { ...state, savedGoal: goal };
  notify();
  AsyncStorage.setItem(STORAGE_KEY, String(goal)).catch(() => {});
  return { ok: true, goal };
}

/** Applies a custom daily step goal synced from the cloud (clamped to 4,000 – 20,000). */
export function applyCloudStepGoal(rawSteps: unknown): void {
  if (typeof rawSteps !== "number" || !Number.isFinite(rawSteps)) return;
  const goal = clampStepGoal(rawSteps);
  if (goal === state.savedGoal) return;
  state = { ...state, savedGoal: goal };
  notify();
  AsyncStorage.setItem(STORAGE_KEY, String(goal)).catch(() => {});
}

/** Reactive active daily step goal (automatically falls back to 6,000 when Free). */
export function useDailyStepGoal(): number {
  const savedGoal = useSyncExternalStore(subscribe, () => state.savedGoal);
  const isPlus = useIsPlus();
  return isPlus ? savedGoal : DAILY_STEP_GOAL;
}
