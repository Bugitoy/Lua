import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSyncExternalStore } from "react";

import type { ScheduleIconName } from "@/components/schedule/scheduleTypes";
import { FREE_MAX_CUSTOM_GOAL_TYPES } from "@/constants/tierLimits";
import { getBillingState } from "@/lib/billing";
import i18n from "@/lib/i18n";

/**
 * The goal types a goal can have (Work, Meal, Social and the user's own),
 * saved on the phone. A goal may also have no type.
 *
 * Work is locked: it can't be renamed or deleted, because time at Work goals
 * is what counts as hours worked (Stats, leaderboard, account sync).
 *
 * This module only holds the list. Changing a type everywhere it's used
 * (goals, plans, past days) is `goalTypeActions`.
 */

const STORAGE_KEY = "goalTypes";

/** Work's id. Kept from when the type was called "academic", so saved goals still match. */
export const WORK_TYPE_ID = "academic";
export const MAX_TYPE_NAME = 20;

export type GoalType = {
  id: string;
  /** The user's name for it; null shows the built-in name in the app's language. */
  name: string | null;
  icon: ScheduleIconName;
  /** Can't be renamed or deleted. */
  locked: boolean;
};

/** A goal's type as it was when the goal's day was recorded. */
export type TypeSnapshot = {
  /** Left out when it had its built-in name, so that name follows the app's language. */
  typeName?: string;
  typeIcon?: string;
};

const BUILT_INS: readonly GoalType[] = [
  { id: WORK_TYPE_ID, name: null, icon: "briefcase-outline", locked: true },
  { id: "meal", name: null, icon: "restaurant-outline", locked: false },
  { id: "social", name: null, icon: "people-outline", locked: false },
];
const BUILT_IN_IDS = new Set(BUILT_INS.map((t) => t.id));

/** Icons to choose from for a type. */
export const TYPE_ICON_CHOICES: readonly ScheduleIconName[] = [
  "briefcase-outline",
  "restaurant-outline",
  "people-outline",
  "barbell-outline",
  "book-outline",
  "cafe-outline",
  "musical-notes-outline",
  "cart-outline",
  "medkit-outline",
  "football-outline",
  "school-outline",
  "home-outline",
  "game-controller-outline",
  "color-palette-outline",
  "leaf-outline",
  "heart-outline",
];

/** The icon a goal with no type (or an unknown one) shows. */
export const UNTYPED_ICON: ScheduleIconName = "flag-outline";

// ─── State ────────────────────────────────────────────────────────────────────

type StoreState = { types: readonly GoalType[]; hydrated: boolean };

let state: StoreState = { types: BUILT_INS, hydrated: false };
let loadPromise: Promise<void> | null = null;

type Listener = () => void;
const listeners = new Set<Listener>();

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  void startGoalTypes();
  return () => listeners.delete(listener);
}

/** Calls `listener` on every goal type list change, e.g. for Cloud Sync. */
export function subscribeGoalTypes(listener: Listener): () => void {
  return subscribe(listener);
}

/** Work is always there, first and locked, whatever was saved. */
function withWork(types: GoalType[]): GoalType[] {
  const rest = types.filter((t) => t.id !== WORK_TYPE_ID);
  return [BUILT_INS[0], ...rest];
}

function commit(types: GoalType[]): void {
  state = { ...state, types: withWork(types) };
  listeners.forEach((l) => l());
  if (!state.hydrated) return;
  AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(state.types)).catch(() => {});
}

function sanitize(raw: unknown): GoalType | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || typeof r.icon !== "string") return null;
  const name = typeof r.name === "string" && r.name.trim() ? r.name.trim().slice(0, MAX_TYPE_NAME) : null;
  // A custom type always has a name.
  if (!name && !BUILT_IN_IDS.has(r.id)) return null;
  return { id: r.id, name, icon: r.icon as ScheduleIconName, locked: r.id === WORK_TYPE_ID };
}

/** Loads the saved types once. Safe to call repeatedly. First run starts with Work, Meal and Social. */
export function startGoalTypes(): Promise<void> {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    let types: GoalType[] = [...BUILT_INS];
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      const list = raw ? (JSON.parse(raw) as unknown) : null;
      if (Array.isArray(list)) {
        types = list.map(sanitize).filter((t): t is GoalType => t != null);
      }
    } catch {
      // Keep the built-in types.
    }
    state = { ...state, hydrated: true };
    commit(types);
  })();
  return loadPromise;
}

// ─── Reads ────────────────────────────────────────────────────────────────────

export function getGoalTypes(): readonly GoalType[] {
  return state.types;
}

export function getGoalType(id: string | null | undefined): GoalType | undefined {
  return id ? state.types.find((t) => t.id === id) : undefined;
}

/** The types in order, Work first. The array keeps its identity until the list changes. */
export function useGoalTypes(): readonly GoalType[] {
  return useSyncExternalStore(subscribe, () => state.types);
}

export function isWorkType(id: string | null | undefined): boolean {
  return id === WORK_TYPE_ID;
}

/** True when `type` is a user-created custom goal type (not one of the 3 built-ins). */
export function isCustomGoalType(type: Pick<GoalType, "id">): boolean {
  return !BUILT_IN_IDS.has(type.id);
}

/** Number of user-created custom goal types currently saved. */
export function countCustomGoalTypes(types: readonly GoalType[] = state.types): number {
  let count = 0;
  for (const t of types) if (isCustomGoalType(t)) count++;
  return count;
}

/** True when the user can create another custom goal type on their current tier. */
export function canAddCustomGoalType(isPlus: boolean = getBillingState().isPlus): boolean {
  return isPlus || countCustomGoalTypes() < FREE_MAX_CUSTOM_GOAL_TYPES;
}

/** A type's name: the user's, or the built-in name in the app's language. */
export function goalTypeName(type: Pick<GoalType, "id" | "name">): string {
  return type.name ?? i18n.t(`schedule.addModal.types.${type.id}`);
}

/** What a recorded day saves about a goal's type, so later edits can leave that day alone. */
export function typeSnapshot(id: string | null | undefined): TypeSnapshot {
  const type = getGoalType(id);
  if (!type) return {};
  return { ...(type.name ? { typeName: type.name } : {}), typeIcon: type.icon };
}

/**
 * A recorded goal's type name and icon: its saved snapshot, else the type as
 * it is now. Null when the goal has no type, or its type is gone and nothing
 * was saved.
 */
export function recordedType(goal: {
  themeKey?: string | null;
  typeName?: string;
  typeIcon?: string;
}): { name: string; icon: ScheduleIconName } | null {
  if (!goal.themeKey) return null;
  const current = getGoalType(goal.themeKey);
  const builtIn = BUILT_INS.find((t) => t.id === goal.themeKey);
  const builtInName = builtIn ? goalTypeName({ id: builtIn.id, name: null }) : undefined;
  // A snapshot always has an icon; without a name it had its built-in name.
  const hasSnapshot = goal.typeIcon != null;
  const name = goal.typeName ?? (hasSnapshot ? builtInName : current ? goalTypeName(current) : builtInName);
  const icon = (goal.typeIcon as ScheduleIconName | undefined) ?? current?.icon ?? builtIn?.icon;
  return name && icon ? { name, icon } : null;
}

// ─── Changes to the list (see goalTypeActions for the whole change) ──────────

function cleanName(name: string): string {
  return name.trim().slice(0, MAX_TYPE_NAME);
}

/** Adds a type and returns its id, or null for an empty name or Free-tier cap reached. */
export function addGoalType(
  name: string,
  icon: ScheduleIconName,
  options?: { isPlus?: boolean },
): string | null {
  const clean = cleanName(name);
  if (!clean) return null;
  const isPlus = options?.isPlus ?? getBillingState().isPlus;
  if (!canAddCustomGoalType(isPlus)) return null;
  const id = `type-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  commit([...state.types, { id, name: clean, icon, locked: false }]);
  return id;
}

/** Renames a type or changes its icon. Returns false for Work or an unknown type. */
export function setGoalType(id: string, changes: { name: string; icon: ScheduleIconName }): boolean {
  const type = getGoalType(id);
  const clean = cleanName(changes.name);
  if (!type || type.locked || !clean) return false;
  // Keeping the built-in name exactly keeps it translated.
  const name = type.name == null && clean === goalTypeName(type) ? null : clean;
  commit(state.types.map((t) => (t.id === id ? { ...t, name, icon: changes.icon } : t)));
  return true;
}

/** Removes a type from the list. Returns false for Work or an unknown type. */
export function dropGoalType(id: string): boolean {
  const type = getGoalType(id);
  if (!type || type.locked) return false;
  commit(state.types.filter((t) => t.id !== id));
  return true;
}

/** Replaces saved goal types from a sanitized Cloud Sync snapshot (Work is always kept). */
export function applyCloudGoalTypes(rawList: unknown): void {
  if (!Array.isArray(rawList)) return;
  const cleaned: GoalType[] = [];
  const seen = new Set<string>();
  for (const entry of rawList) {
    const type = sanitize(entry);
    if (type && !seen.has(type.id)) {
      seen.add(type.id);
      cleaned.push(type);
    }
  }
  commit(cleaned);
}
