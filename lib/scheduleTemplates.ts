import AsyncStorage from "@react-native-async-storage/async-storage";
import { useMemo, useSyncExternalStore } from "react";

import { themePreset, type GoalFields } from "@/components/schedule/scheduleTypes";
import { getBillingState } from "@/lib/billing";
import { addGoalPlan, plansOn, removeGoalPlan } from "@/lib/goalPlans";
import { addScheduleItem, getScheduledItems, removeScheduleItem } from "@/lib/scheduleStore";

/**
 * 1-tap Schedule Templates (Luarly+ perk).
 *
 * Each template stores a named list of goal blueprints (title, place + coordinates,
 * time, goal type, optional note, private flag). Applying a template to a day
 * clones its blueprints into fresh goals for that date (skipping exact duplicates)
 * and returns the created IDs so the toast's Undo button can revert that exact run.
 * Later edits to any day's goals never mutate the template.
 */

const STORAGE_KEY = "scheduleTemplates";

export const MAX_TEMPLATE_NAME = 40;

export type TemplateGoalBlueprint = GoalFields & {
  /** Stable id inside the template for editing & reordering. */
  id: string;
};

export type ScheduleTemplate = {
  id: string;
  name: string;
  goals: TemplateGoalBlueprint[];
  createdAtMs: number;
  updatedAtMs: number;
};

type StoreState = {
  templates: ReadonlyMap<string, ScheduleTemplate>;
  hydrated: boolean;
};

let state: StoreState = { templates: new Map(), hydrated: false };
let loadPromise: Promise<void> | null = null;

type Listener = () => void;
const listeners = new Set<Listener>();

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  void startScheduleTemplates();
  return () => listeners.delete(listener);
}

/** Calls `listener` on every template change, e.g. for Cloud Sync. */
export function subscribeScheduleTemplates(listener: Listener): () => void {
  return subscribe(listener);
}

function commit(templates: ReadonlyMap<string, ScheduleTemplate>): void {
  state = { ...state, templates };
  listeners.forEach((l) => l());
  if (!state.hydrated) return;
  AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(templates.values()))).catch(() => {});
}

function newId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

/** Clones GoalFields cleanly and strips transient per-day/co-op properties. */
export function cloneGoalFields(fields: GoalFields): GoalFields {
  const preset = themePreset(fields.themeKey);
  const gradientColors: [string, string] =
    Array.isArray(fields.gradientColors) && fields.gradientColors.length === 2
      ? [fields.gradientColors[0], fields.gradientColors[1]]
      : [preset.gradientColors[0], preset.gradientColors[1]];
  return {
    themeKey: fields.themeKey ?? null,
    time: fields.time,
    ...(fields.minutes !== undefined ? { minutes: fields.minutes } : {}),
    title: fields.title,
    ...(fields.note ? { note: fields.note } : {}),
    location: fields.location,
    latitude: fields.latitude,
    longitude: fields.longitude,
    ...(fields.placeId ? { placeId: fields.placeId } : {}),
    icon: fields.icon ?? preset.icon,
    gradientColors,
    glowColor: fields.glowColor ?? preset.glowColor,
    ...(fields.isPrivate ? { isPrivate: true } : {}),
  };
}

function sortBlueprints(list: TemplateGoalBlueprint[]): TemplateGoalBlueprint[] {
  return [...list].sort((a, b) => (a.minutes ?? Infinity) - (b.minutes ?? Infinity));
}

function sanitizeBlueprint(raw: unknown): TemplateGoalBlueprint | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (
    typeof r.title !== "string" ||
    typeof r.location !== "string" ||
    typeof r.latitude !== "number" ||
    !Number.isFinite(r.latitude) ||
    typeof r.longitude !== "number" ||
    !Number.isFinite(r.longitude)
  ) {
    return null;
  }
  const themeKey = typeof r.themeKey === "string" ? r.themeKey : null;
  const preset = themePreset(themeKey);
  const grad =
    Array.isArray(r.gradientColors) &&
    r.gradientColors.length === 2 &&
    typeof r.gradientColors[0] === "string" &&
    typeof r.gradientColors[1] === "string"
      ? ([r.gradientColors[0], r.gradientColors[1]] as [string, string])
      : preset.gradientColors;

  return {
    id: typeof r.id === "string" && r.id.length > 0 ? r.id : newId("tplg"),
    themeKey,
    time: typeof r.time === "string" ? r.time : "—",
    ...(typeof r.minutes === "number" && Number.isFinite(r.minutes)
      ? { minutes: r.minutes }
      : r.minutes === null
        ? { minutes: null }
        : {}),
    title: r.title,
    ...(typeof r.note === "string" && r.note.length > 0 ? { note: r.note } : {}),
    location: r.location,
    latitude: r.latitude,
    longitude: r.longitude,
    ...(typeof r.placeId === "string" && r.placeId.length > 0 ? { placeId: r.placeId } : {}),
    icon: (typeof r.icon === "string" ? r.icon : preset.icon) as GoalFields["icon"],
    gradientColors: [grad[0], grad[1]],
    glowColor: typeof r.glowColor === "string" ? r.glowColor : preset.glowColor,
    ...(r.isPrivate === true ? { isPrivate: true } : {}),
  };
}

function sanitizeTemplate(raw: unknown): ScheduleTemplate | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || typeof r.name !== "string" || !Array.isArray(r.goals)) {
    return null;
  }
  const name = r.name.trim().slice(0, MAX_TEMPLATE_NAME);
  if (!name) return null;
  const goals: TemplateGoalBlueprint[] = [];
  for (const g of r.goals) {
    const clean = sanitizeBlueprint(g);
    if (clean) goals.push(clean);
  }
  const now = Date.now();
  return {
    id: r.id,
    name,
    goals,
    createdAtMs:
      typeof r.createdAtMs === "number" && Number.isFinite(r.createdAtMs) ? r.createdAtMs : now,
    updatedAtMs:
      typeof r.updatedAtMs === "number" && Number.isFinite(r.updatedAtMs) ? r.updatedAtMs : now,
  };
}

/** Loads saved templates once. Safe to call repeatedly. */
export function startScheduleTemplates(): Promise<void> {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    const templates = new Map(state.templates);
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      const list = raw ? (JSON.parse(raw) as unknown) : [];
      if (Array.isArray(list)) {
        for (const entry of list) {
          const tpl = sanitizeTemplate(entry);
          if (tpl && !templates.has(tpl.id)) templates.set(tpl.id, tpl);
        }
      }
    } catch {
      // Start empty.
    }
    state = { ...state, hydrated: true };
    commit(templates);
  })();
  return loadPromise;
}

// ─── Visual & Display Helpers ─────────────────────────────────────────────────

const CUSTOM_BADGE_PALETTES: readonly { bg: string; fg: string }[] = [
  { bg: "#DBEAFE", fg: "#2563EB" },
  { bg: "#DCFCE7", fg: "#16A34A" },
  { bg: "#EDE9FE", fg: "#7C3AED" },
  { bg: "#FCE7F3", fg: "#DB2777" },
  { bg: "#FFEDD5", fg: "#EA580C" },
  { bg: "#CCFBF1", fg: "#0D9488" },
];

/** Returns soft pastel badge colors matching the goal's type. */
export function goalTypeBadgeStyle(themeKey: string | null | undefined): { bg: string; fg: string } {
  if (!themeKey) return { bg: "#F3F4F6", fg: "#6B7280" };
  if (themeKey === "academic") return { bg: "#EDE9FE", fg: "#7C3AED" };
  if (themeKey === "meal") return { bg: "#FFEDD5", fg: "#EA580C" };
  if (themeKey === "social") return { bg: "#FCE7F3", fg: "#DB2777" };
  let hash = 0;
  for (let i = 0; i < themeKey.length; i++) {
    hash = (hash * 31 + themeKey.charCodeAt(i)) | 0;
  }
  return CUSTOM_BADGE_PALETTES[Math.abs(hash) % CUSTOM_BADGE_PALETTES.length];
}

/** Returns e.g. "9:00 AM – 7:30 PM", "9:00 AM", or null if no goals have a set time. */
export function templateTimeRange(tpl: ScheduleTemplate): string | null {
  const timed = tpl.goals
    .filter((g) => typeof g.minutes === "number" && Number.isFinite(g.minutes))
    .sort((a, b) => (a.minutes ?? 0) - (b.minutes ?? 0));
  if (timed.length === 0) return null;
  if (timed.length === 1) return timed[0].time;
  const first = timed[0].time;
  const last = timed[timed.length - 1].time;
  return first === last ? first : `${first} – ${last}`;
}

// ─── Reads ────────────────────────────────────────────────────────────────────

function sortedList(map: ReadonlyMap<string, ScheduleTemplate>): ScheduleTemplate[] {
  return Array.from(map.values()).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
}

export function getScheduleTemplates(): ScheduleTemplate[] {
  return sortedList(state.templates);
}

export function getScheduleTemplate(id: string): ScheduleTemplate | undefined {
  return state.templates.get(id);
}

export function useScheduleTemplates(): ScheduleTemplate[] {
  const snap = useSyncExternalStore(subscribe, () => state);
  return useMemo(() => sortedList(snap.templates), [snap]);
}

// ─── Mutations ────────────────────────────────────────────────────────────────

export function toBlueprint(fields: GoalFields, id?: string): TemplateGoalBlueprint {
  return {
    ...cloneGoalFields(fields),
    id: id ?? newId("tplg"),
  };
}

export function createScheduleTemplate(
  rawName: string,
  goals: readonly (GoalFields | TemplateGoalBlueprint)[],
): ScheduleTemplate | null {
  const name = rawName.trim().slice(0, MAX_TEMPLATE_NAME);
  if (!name || goals.length === 0) return null;
  const now = Date.now();
  const tpl: ScheduleTemplate = {
    id: newId("tpl"),
    name,
    goals: sortBlueprints(goals.map((g) => toBlueprint(g))),
    createdAtMs: now,
    updatedAtMs: now,
  };
  const next = new Map(state.templates);
  next.set(tpl.id, tpl);
  commit(next);
  return tpl;
}

/** Updates a template's name and/or goals (preserving manual drag-to-reorder order). */
export function updateScheduleTemplate(
  id: string,
  changes: { name?: string; goals?: readonly (GoalFields | TemplateGoalBlueprint)[] },
): boolean {
  const existing = state.templates.get(id);
  if (!existing) return false;

  const nextName =
    changes.name !== undefined ? changes.name.trim().slice(0, MAX_TEMPLATE_NAME) : existing.name;
  if (!nextName) return false;

  const nextGoals =
    changes.goals !== undefined
      ? changes.goals.map((g) =>
          toBlueprint(g, "id" in g && typeof g.id === "string" ? g.id : undefined),
        )
      : existing.goals;
  if (nextGoals.length === 0) return false;

  const next = new Map(state.templates);
  next.set(id, {
    ...existing,
    name: nextName,
    goals: nextGoals,
    updatedAtMs: Date.now(),
  });
  commit(next);
  return true;
}

export function renameScheduleTemplate(id: string, rawName: string): boolean {
  return updateScheduleTemplate(id, { name: rawName });
}

export function deleteScheduleTemplate(id: string): boolean {
  if (!state.templates.has(id)) return false;
  const next = new Map(state.templates);
  next.delete(id);
  commit(next);
  return true;
}

/** Takes a deleted goal type off every template blueprint cleanly. */
export function clearTemplatesGoalType(typeId: string): void {
  let next: Map<string, ScheduleTemplate> | null = null;
  for (const tpl of state.templates.values()) {
    if (!tpl.goals.some((g) => g.themeKey === typeId)) continue;
    next ??= new Map(state.templates);
    next.set(tpl.id, {
      ...tpl,
      goals: tpl.goals.map((g) => (g.themeKey === typeId ? { ...g, themeKey: null } : g)),
    });
  }
  if (next) commit(next);
}

/** Replaces the full template list (used by Cloud Sync). */
export function replaceScheduleTemplates(rawList: unknown[]): void {
  const next = new Map<string, ScheduleTemplate>();
  for (const entry of rawList) {
    const clean = sanitizeTemplate(entry);
    if (clean) next.set(clean.id, clean);
  }
  commit(next);
}

// ─── 1-Tap Apply & Undo ───────────────────────────────────────────────────────

function goalSignature(
  g: Pick<
    GoalFields,
    "title" | "location" | "latitude" | "longitude" | "time" | "minutes" | "themeKey"
  >,
): string {
  const timeKey = g.minutes != null ? `m:${g.minutes}` : `t:${g.time.trim().toLowerCase()}`;
  const lat = g.latitude.toFixed(5);
  const lng = g.longitude.toFixed(5);
  return [
    g.title.trim().toLowerCase(),
    g.location.trim().toLowerCase(),
    lat,
    lng,
    timeKey,
    g.themeKey ?? "",
  ].join("|");
}

export type ApplyTemplateResult =
  | {
      ok: true;
      runId: string;
      day: string;
      /** Exact item IDs (for today) or plan IDs (for future days) created by this apply run. */
      addedIds: string[];
      added: number;
      skippedTitles: string[];
      skipped: number;
    }
  | { ok: false; reason: "not_plus" | "not_found" | "past_day" };

/**
 * Applies all goal blueprints from `templateId` onto `day` in 1 tap.
 * - Skips exact duplicates already scheduled/planned on `day` (same title, time, place, type).
 * - Deep-clones each blueprint into a fresh goal so later edits never mutate the template.
 * - Returns `addedIds` so Undo removes exactly those goals and the UI can badge them `NEW`.
 */
export function applyTemplateToDay(
  templateId: string,
  day: string,
  today: string,
  options?: { isPlus?: boolean },
): ApplyTemplateResult {
  const isPlus = options?.isPlus ?? getBillingState().isPlus;
  if (!isPlus) return { ok: false, reason: "not_plus" };
  if (day < today) return { ok: false, reason: "past_day" };

  const tpl = state.templates.get(templateId);
  if (!tpl) return { ok: false, reason: "not_found" };

  const existing = day === today ? getScheduledItems() : plansOn(day);
  const existingSigs = new Set(existing.map(goalSignature));

  const addedIds: string[] = [];
  const skippedTitles: string[] = [];

  for (const blueprint of tpl.goals) {
    const sig = goalSignature(blueprint);
    if (existingSigs.has(sig)) {
      skippedTitles.push(blueprint.title);
      continue;
    }
    const fields = cloneGoalFields(blueprint);
    const id =
      day > today
        ? addGoalPlan({ ...fields, startDay: day, repeat: null, endDay: null })
        : addScheduleItem(fields);
    addedIds.push(id);
    existingSigs.add(sig);
  }

  return {
    ok: true,
    runId: newId("run"),
    day,
    addedIds,
    added: addedIds.length,
    skippedTitles,
    skipped: skippedTitles.length,
  };
}

/** Removes exactly the goals created by a prior `applyTemplateToDay` run. */
export function undoTemplateApply(day: string, today: string, addedIds: readonly string[]): void {
  for (const id of addedIds) {
    if (day > today) {
      removeGoalPlan(id);
    } else {
      removeScheduleItem(id);
    }
  }
}
