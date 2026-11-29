import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSyncExternalStore } from "react";

import { getBillingState } from "@/lib/billing";
import { dayKey } from "@/lib/dayKey";

/**
 * Luarly+ Rest / Sick Day Mode.
 *
 * While active:
 * - Lua loses 0 health (day-end grading is paused; no decay and no full-day heal).
 * - Personal streak is preserved at N (neither breaks nor increments to N+1).
 * - 0 XP is earned across all sources (steps, goals, work timer, social).
 * - No cap on duration: stays on across consecutive days until the user resumes.
 *
 * Anti-exploit daily lock:
 * - Once turned ON on day D, it stays locked ON until D+1 (cannot toggle off same day).
 * - Once turned OFF on day D, it cannot be turned back ON until D+1 (prevents OFF→farm→ON).
 */

const STORAGE_KEY = "restMode";

export type RestModeState = {
  active: boolean;
  /** Local YYYY-MM-DD day when Rest Mode was turned on, or null when inactive. */
  activatedDay: string | null;
  /** Local YYYY-MM-DD day when Rest Mode was turned off, to prevent same-day re-enable. */
  deactivatedDay: string | null;
  hydrated: boolean;
};

export type RestModeCloudSnapshot = Omit<RestModeState, "hydrated">;

type PersistedRestMode = RestModeCloudSnapshot;

const INITIAL_STATE: RestModeState = {
  active: false,
  activatedDay: null,
  deactivatedDay: null,
  hydrated: false,
};

let state: RestModeState = INITIAL_STATE;
let loadPromise: Promise<void> | null = null;

type Listener = () => void;
const listeners = new Set<Listener>();

function notify(): void {
  listeners.forEach((l) => l());
}

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  void startRestMode();
  return () => {
    listeners.delete(listener);
  };
}

/** Subscribes a non-React listener (e.g. dailyProgress streak sync) to Rest Mode changes. */
export function subscribeRestMode(listener: Listener): () => void {
  return subscribe(listener);
}

function validDayOrNull(v: unknown): string | null {
  return typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}

function sanitize(raw: unknown): PersistedRestMode {
  if (!raw || typeof raw !== "object") {
    return { active: false, activatedDay: null, deactivatedDay: null };
  }
  const r = raw as Record<string, unknown>;
  const active = r.active === true;
  const activatedDay = active ? validDayOrNull(r.activatedDay) : null;
  const deactivatedDay = !active ? validDayOrNull(r.deactivatedDay) : null;
  return { active, activatedDay, deactivatedDay };
}

function commit(next: Partial<PersistedRestMode>): void {
  state = { ...state, ...next };
  notify();
  const persisted: PersistedRestMode = {
    active: state.active,
    activatedDay: state.activatedDay,
    deactivatedDay: state.deactivatedDay,
  };
  AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(persisted)).catch(() => {});
}

/** Loads persisted Rest Mode state once. Safe to call repeatedly. */
export function startRestMode(): Promise<void> {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    let loaded: PersistedRestMode = { active: false, activatedDay: null, deactivatedDay: null };
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      if (raw) loaded = sanitize(JSON.parse(raw));
    } catch {
      // Fall back to inactive.
    }
    state = { ...loaded, hydrated: true };
    notify();
  })();
  return loadPromise;
}

export function getRestMode(): RestModeState {
  return state;
}

/** True when Rest / Sick Day Mode is currently active. */
export function isRestModeActive(): boolean {
  return state.active;
}

/** True when Rest Mode was turned on today and is locked ON until midnight. */
export function isRestModeLockedToday(today = dayKey()): boolean {
  return state.active && state.activatedDay === today;
}

/** False if the user already ended Rest Mode earlier today (must wait until tomorrow). */
export function canEnableRestModeToday(today = dayKey()): boolean {
  if (state.active) return false;
  return state.deactivatedDay !== today;
}

export type RestModeToggleResult =
  | { ok: true }
  | { ok: false; reason: "not_plus" | "already_active" | "not_active" | "locked_today" };

/** Turns Rest Mode ON (Luarly+ only; locked for the rest of the current calendar day). */
export function enableRestMode(today = dayKey()): RestModeToggleResult {
  if (!getBillingState().isPlus) return { ok: false, reason: "not_plus" };
  if (state.active) return { ok: false, reason: "already_active" };
  if (state.deactivatedDay === today) return { ok: false, reason: "locked_today" };
  commit({ active: true, activatedDay: today, deactivatedDay: null });
  return { ok: true };
}

/** Turns Rest Mode OFF on a later calendar day than when it was enabled. */
export function disableRestMode(today = dayKey()): RestModeToggleResult {
  if (!state.active) return { ok: false, reason: "not_active" };
  if (state.activatedDay === today) return { ok: false, reason: "locked_today" };
  commit({ active: false, activatedDay: null, deactivatedDay: today });
  return { ok: true };
}

/**
 * Turns Rest Mode off automatically if Luarly+ expires so Free accounts never
 * stay permanently paused. Previously recorded rest days in history remain untouched.
 */
export function clearRestModeOnSubscriptionEnd(): void {
  if (!state.active && !state.deactivatedDay) return;
  commit({ active: false, activatedDay: null, deactivatedDay: null });
}

/** Dev-only helper: simulates crossing midnight so testers can try turning Rest Mode off/on. */
export function devUnlockRestModeDay(): void {
  if (state.active) {
    commit({ active: true, activatedDay: "2000-01-01", deactivatedDay: null });
  } else if (state.deactivatedDay) {
    commit({ active: false, activatedDay: null, deactivatedDay: null });
  }
}

/** Applies a sanitized Rest Mode snapshot from Cloud Sync. */
export function applyCloudRestMode(raw: unknown): void {
  const next = sanitize(raw);
  if (
    next.active === state.active &&
    next.activatedDay === state.activatedDay &&
    next.deactivatedDay === state.deactivatedDay
  ) {
    return;
  }
  commit(next);
}

export function useRestMode(): RestModeState {
  return useSyncExternalStore(subscribe, getRestMode);
}
