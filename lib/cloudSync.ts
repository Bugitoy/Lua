import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSyncExternalStore } from "react";

import {
  applyCloudWardrobe,
  getWardrobeSnapshot,
  startAchievements,
  subscribeAchievements,
} from "@/lib/achievementsStore";
import {
  applyCloudDailyProgress,
  getDailyProgressSnapshot,
  startDailyProgress,
  subscribeDailyProgress,
  syncStreak,
} from "@/lib/dailyProgress";
import {
  getDayHistory,
  mergeCloudDayHistory,
  subscribeDayHistory,
  type DayRecord,
} from "@/lib/dayHistory";
import { dayKey } from "@/lib/dayKey";
import {
  applyCloudGoalPlans,
  getGoalPlansSnapshot,
  subscribeGoalPlans,
} from "@/lib/goalPlans";
import {
  applyCloudGoalTypes,
  countCustomGoalTypes,
  getGoalTypes,
  subscribeGoalTypes,
} from "@/lib/goalTypes";
import {
  applyCloudRestMode,
  getRestMode,
  subscribeRestMode,
  type RestModeCloudSnapshot,
} from "@/lib/restMode";
import {
  applyCloudSchedule,
  getScheduleSnapshot,
  subscribeSchedule,
} from "@/lib/scheduleStore";
import {
  getScheduleTemplates,
  replaceScheduleTemplates,
  startScheduleTemplates,
  subscribeScheduleTemplates,
} from "@/lib/scheduleTemplates";
import {
  applyCloudStepGoal,
  getSavedStepGoal,
  subscribeStepGoal,
} from "@/lib/stepGoal";
import { supabase } from "@/lib/supabase";
import { DAILY_STEP_GOAL } from "@/lib/walkingRules";
import {
  getXpLedgerSnapshot,
  mergeCloudXpLedger,
  subscribeXpLedger,
} from "@/lib/xpLedger";

/**
 * Luarly+ Incremental Cloud Storage & Multi-Device Sync.
 *
 * Uses two lean, RLS-gated tables (`public.user_has_lua_plus(auth.uid())`):
 * 1. `public.user_cloud_state` — 1 row per lightweight domain (schedule, goalPlans,
 *    templates, goalTypes, dailyProgress, xpLedger, wardrobe, restMode, stepGoal).
 *    Pulls tiny `(domain, updated_at_ms)` headers first (~300 B), fetches only
 *    remote domains that changed, and upserts only local domains whose hash changed.
 * 2. `public.user_cloud_days` — 1 row per finished calendar day. Pulls incrementally
 *    by server `updated_at` cursor (paginated in 300-row batches on first sync) and
 *    upserts only new or modified days (100-row batches, typically 1 row at midnight).
 *
 * Scales cleanly to 10+ years of usage with ~1–3 KB per routine sync.
 *
 * Cancellation / Free-tier safety:
 * - Never reads or writes cloud tables when `!signedIn` or `!isPlus`.
 * - Never deletes or modifies local phone data when Luarly+ expires or is canceled.
 */

const SCHEMA_VERSION = 1;
const DEVICE_ID_KEY = "cloudSyncDeviceId:v1";
const metaKeyFor = (userId: string) => `cloudSyncMeta:v2:${userId}`;

/** Debounce discrete user edits (goals, templates, wardrobe, settings, history). */
const FAST_PUSH_DEBOUNCE_MS = 5_000;
/** Longer debounce when only high-frequency walking progress (steps/XP) changed. */
const WALKING_PUSH_DEBOUNCE_MS = 30_000;
/** Minimum interval between automatic foreground pull+merge checks. */
const AUTO_SYNC_COOLDOWN_MS = 20_000;
/** Pagination & batch limits for multi-year `user_cloud_days` sync. */
const DAYS_PULL_PAGE_SIZE = 300;
const DAYS_PUSH_BATCH_SIZE = 100;

export type StateDomain =
  | "schedule"
  | "goalPlans"
  | "templates"
  | "goalTypes"
  | "dailyProgress"
  | "xpLedger"
  | "wardrobe"
  | "restMode"
  | "stepGoal";

const STATE_DOMAINS: readonly StateDomain[] = [
  "schedule",
  "goalPlans",
  "templates",
  "goalTypes",
  "dailyProgress",
  "xpLedger",
  "wardrobe",
  "restMode",
  "stepGoal",
];

const HIGH_FREQ_DOMAINS = new Set<StateDomain>(["dailyProgress", "xpLedger"]);

type CloudSyncMeta = {
  deviceId: string;
  lastSyncedAtMs: number | null;
  /** Latest local or remote timestamp per lightweight domain. */
  domainUpdatedAt: Partial<Record<StateDomain, number>>;
  /** Last remote `updated_at_ms` already pulled for each domain. */
  pulledRemoteMs: Partial<Record<StateDomain, number>>;
  /** Compact FNV-1a hash of the last synced payload per domain. */
  syncedDomainHashes: Partial<Record<StateDomain, string>>;
  /** Server `updated_at` ISO timestamp cursor for incremental `user_cloud_days` pulls. */
  lastHistoryCursor: string | null;
  /** Compact FNV-1a hash per YYYY-MM-DD day already synced with `user_cloud_days`. */
  syncedDayHashes: Record<string, string>;
};

export type CloudSyncStatusKind =
  | "idle"
  | "syncing"
  | "synced"
  | "paused"
  | "preview"
  | "error";

export type CloudSyncState = {
  status: CloudSyncStatusKind;
  lastSyncedAtMs: number | null;
  lastError: string | null;
};

export type CloudSyncResult =
  | { ok: true; pulled: boolean; pushed: boolean; syncedAtMs: number }
  | {
      ok: false;
      reason: "unauthenticated" | "not_plus" | "unconfigured" | "preview" | "error";
      error?: string;
    };

type CloudSyncConfig = {
  userId: string | null;
  isPlus: boolean;
  liveIsPlus: boolean;
  devPreviewPlus: boolean | null;
};

let config: CloudSyncConfig = {
  userId: null,
  isPlus: false,
  liveIsPlus: false,
  devPreviewPlus: null,
};

let state: CloudSyncState = {
  status: "idle",
  lastSyncedAtMs: null,
  lastError: null,
};

let cachedDeviceId: string | null = null;
let loadedMetaUserId: string | null = null;
let meta: CloudSyncMeta | null = null;
let hydrationPromise: Promise<void> | null = null;
let listenersAttached = false;
let applyingRemote = false;
let pushTimer: ReturnType<typeof setTimeout> | null = null;
let pushTimerFast = false;
let metaSaveTimer: ReturnType<typeof setTimeout> | null = null;
let inflightSync: Promise<CloudSyncResult> | null = null;
let lastAutoSyncMs = 0;

const lastObservedDomainHashes: Partial<Record<StateDomain, string>> = {};
let lastObservedHistoryHash = "";

type Listener = () => void;
const listeners = new Set<Listener>();

function notify(): void {
  listeners.forEach((l) => l());
}

function setState(next: Partial<CloudSyncState>): void {
  const merged: CloudSyncState = { ...state, ...next };
  if (
    merged.status === state.status &&
    merged.lastSyncedAtMs === state.lastSyncedAtMs &&
    merged.lastError === state.lastError
  ) {
    return;
  }
  state = merged;
  notify();
}

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getCloudSyncState(): CloudSyncState {
  return state;
}

export function useCloudSyncStatus(): CloudSyncState {
  return useSyncExternalStore(subscribe, getCloudSyncState);
}

// ─── Hashing & Snapshot Helpers ───────────────────────────────────────────────

/** Deterministic JSON serializer (sorted object keys) so JS objects match Postgres `jsonb` key order. */
function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? "null" : canonicalJson(item))).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  const parts: string[] = [];
  for (const k of keys) {
    const v = obj[k];
    if (v === undefined) continue;
    parts.push(`${JSON.stringify(k)}:${canonicalJson(v)}`);
  }
  return `{${parts.join(",")}}`;
}

/** Fast, tiny 64-bit-ish hash (two 32-bit FNV-1a passes + length) for diffing JSON payloads. */
function hashJson(value: unknown): string {
  const str = canonicalJson(value);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(36)}:${(h2 >>> 0).toString(36)}:${str.length}`;
}

function realDayHistoryEntries(): DayRecord[] {
  return Object.values(getDayHistory())
    .filter((r) => !r.sample && /^\d{4}-\d{2}-\d{2}$/.test(r.day))
    .sort((a, b) => a.day.localeCompare(b.day));
}

function readStateDomain(domain: StateDomain): unknown {
  switch (domain) {
    case "schedule":
      return getScheduleSnapshot();
    case "goalPlans":
      return getGoalPlansSnapshot();
    case "templates":
      return getScheduleTemplates();
    case "goalTypes":
      return [...getGoalTypes()];
    case "dailyProgress":
      return getDailyProgressSnapshot();
    case "xpLedger":
      return getXpLedgerSnapshot();
    case "wardrobe":
      return getWardrobeSnapshot();
    case "restMode": {
      const rm = getRestMode();
      return {
        active: rm.active,
        activatedDay: rm.activatedDay,
        deactivatedDay: rm.deactivatedDay,
      } satisfies RestModeCloudSnapshot;
    }
    case "stepGoal":
      return getSavedStepGoal();
  }
}

function isDomainEmpty(domain: StateDomain): boolean {
  switch (domain) {
    case "schedule":
      return getScheduleSnapshot().items.length === 0;
    case "goalPlans":
      return getGoalPlansSnapshot().length === 0;
    case "templates":
      return getScheduleTemplates().length === 0;
    case "goalTypes":
      return countCustomGoalTypes() === 0 && getGoalTypes().length === 3;
    case "dailyProgress": {
      const dp = getDailyProgressSnapshot();
      if (!dp) return true;
      return (
        dp.stepsToday === 0 &&
        dp.gpsMeters === 0 &&
        dp.hoursStudied === 0 &&
        dp.distanceMiles === 0 &&
        dp.goalsTotal === 0 &&
        Math.abs(dp.healthRatio - 1) < 0.001
      );
    }
    case "xpLedger":
      return getXpLedgerSnapshot().totalXp === 0;
    case "wardrobe": {
      const w = getWardrobeSnapshot();
      return (
        w.skin === "classic" &&
        w.costume === null &&
        w.ownedCostumes.length === 0 &&
        Object.keys(w.equipped).length === 0 &&
        !w.shopOpened &&
        w.seenXp === 0
      );
    }
    case "restMode": {
      const rm = getRestMode();
      return !rm.active && !rm.activatedDay && !rm.deactivatedDay;
    }
    case "stepGoal":
      return getSavedStepGoal() === DAILY_STEP_GOAL;
  }
}

function snapshotObservedHashes(): void {
  for (const domain of STATE_DOMAINS) {
    lastObservedDomainHashes[domain] = hashJson(readStateDomain(domain));
  }
  lastObservedHistoryHash = hashJson(realDayHistoryEntries());
}

async function getDeviceId(): Promise<string> {
  if (cachedDeviceId) return cachedDeviceId;
  try {
    const saved = await AsyncStorage.getItem(DEVICE_ID_KEY);
    if (saved) {
      cachedDeviceId = saved;
      return saved;
    }
  } catch {
    // Generate below.
  }
  const generated = `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  cachedDeviceId = generated;
  AsyncStorage.setItem(DEVICE_ID_KEY, generated).catch(() => {});
  return generated;
}

async function loadMeta(userId: string): Promise<CloudSyncMeta> {
  if (meta && loadedMetaUserId === userId) return meta;
  const deviceId = await getDeviceId();
  let parsed: Partial<CloudSyncMeta> | null = null;
  try {
    const raw = await AsyncStorage.getItem(metaKeyFor(userId));
    if (raw) parsed = JSON.parse(raw) as Partial<CloudSyncMeta>;
  } catch {
    // Start fresh metadata for this account on this device.
  }
  const domainUpdatedAt: Partial<Record<StateDomain, number>> = {};
  const pulledRemoteMs: Partial<Record<StateDomain, number>> = {};
  const syncedDomainHashes: Partial<Record<StateDomain, string>> = {};
  const syncedDayHashes: Record<string, string> = {};

  for (const domain of STATE_DOMAINS) {
    const ts = parsed?.domainUpdatedAt?.[domain];
    if (typeof ts === "number" && Number.isFinite(ts) && ts > 0) domainUpdatedAt[domain] = ts;
    const pms = parsed?.pulledRemoteMs?.[domain];
    if (typeof pms === "number" && Number.isFinite(pms) && pms > 0) pulledRemoteMs[domain] = pms;
    const h = parsed?.syncedDomainHashes?.[domain];
    if (typeof h === "string" && h.length > 0) syncedDomainHashes[domain] = h;
  }

  if (parsed?.syncedDayHashes && typeof parsed.syncedDayHashes === "object") {
    for (const [day, h] of Object.entries(parsed.syncedDayHashes)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(day) && typeof h === "string" && h.length > 0) {
        syncedDayHashes[day] = h;
      }
    }
  }

  meta = {
    deviceId: typeof parsed?.deviceId === "string" && parsed.deviceId ? parsed.deviceId : deviceId,
    lastSyncedAtMs:
      typeof parsed?.lastSyncedAtMs === "number" && Number.isFinite(parsed.lastSyncedAtMs)
        ? parsed.lastSyncedAtMs
        : null,
    domainUpdatedAt,
    pulledRemoteMs,
    syncedDomainHashes,
    lastHistoryCursor:
      typeof parsed?.lastHistoryCursor === "string" && parsed.lastHistoryCursor.length > 0
        ? parsed.lastHistoryCursor
        : null,
    syncedDayHashes,
  };
  loadedMetaUserId = userId;
  return meta;
}

function persistMetaNow(): void {
  if (metaSaveTimer) {
    clearTimeout(metaSaveTimer);
    metaSaveTimer = null;
  }
  if (!meta || !loadedMetaUserId) return;
  AsyncStorage.setItem(metaKeyFor(loadedMetaUserId), JSON.stringify(meta)).catch(() => {});
}

function schedulePersistMeta(): void {
  if (metaSaveTimer) return;
  metaSaveTimer = setTimeout(persistMetaNow, 1_500);
}

function ensureLocalStoresHydrated(): Promise<void> {
  if (hydrationPromise) return hydrationPromise;
  hydrationPromise = Promise.all([
    startDailyProgress(),
    startScheduleTemplates(),
    startAchievements(),
  ]).then(() => {
    snapshotObservedHashes();
    attachStoreListeners();
  });
  return hydrationPromise;
}

function clearPushTimer(): void {
  if (pushTimer) {
    clearTimeout(pushTimer);
    pushTimer = null;
  }
  pushTimerFast = false;
}

function scheduleDebouncedSync(fast: boolean): void {
  if (!config.userId || !config.isPlus || !supabase) return;
  // Don't downgrade an already-pending fast timer to a slower walking timer.
  if (pushTimer && pushTimerFast && !fast) return;
  if (pushTimer && !fast) return;
  clearPushTimer();
  pushTimerFast = fast;
  pushTimer = setTimeout(() => {
    pushTimer = null;
    pushTimerFast = false;
    void syncCloudNow({ force: false });
  }, fast ? FAST_PUSH_DEBOUNCE_MS : WALKING_PUSH_DEBOUNCE_MS);
}

function onLocalStateDomainEvent(domain: StateDomain): void {
  if (applyingRemote) return;
  const h = hashJson(readStateDomain(domain));
  if (h === lastObservedDomainHashes[domain]) return;
  lastObservedDomainHashes[domain] = h;

  if (meta && loadedMetaUserId === config.userId) {
    meta.domainUpdatedAt[domain] = Date.now();
    schedulePersistMeta();
  }
  if (config.userId && config.isPlus && state.status !== "preview") {
    scheduleDebouncedSync(!HIGH_FREQ_DOMAINS.has(domain));
  }
}

function onLocalDayHistoryEvent(): void {
  if (applyingRemote) return;
  const h = hashJson(realDayHistoryEntries());
  if (h === lastObservedHistoryHash) return;
  lastObservedHistoryHash = h;

  if (config.userId && config.isPlus && state.status !== "preview") {
    scheduleDebouncedSync(true);
  }
}

function attachStoreListeners(): void {
  if (listenersAttached) return;
  listenersAttached = true;
  subscribeSchedule(() => onLocalStateDomainEvent("schedule"));
  subscribeGoalPlans(() => onLocalStateDomainEvent("goalPlans"));
  subscribeScheduleTemplates(() => onLocalStateDomainEvent("templates"));
  subscribeGoalTypes(() => onLocalStateDomainEvent("goalTypes"));
  subscribeDailyProgress(() => onLocalStateDomainEvent("dailyProgress"));
  subscribeXpLedger(() => onLocalStateDomainEvent("xpLedger"));
  subscribeAchievements(() => onLocalStateDomainEvent("wardrobe"));
  subscribeRestMode(() => onLocalStateDomainEvent("restMode"));
  subscribeStepGoal(() => onLocalStateDomainEvent("stepGoal"));
  subscribeDayHistory(onLocalDayHistoryEvent);
}

function isRlsDeniedError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === "42501") return true;
  const msg = (error.message ?? "").toLowerCase();
  return msg.includes("row-level security") || msg.includes("permission denied");
}

function isStateDomain(value: unknown): value is StateDomain {
  return typeof value === "string" && (STATE_DOMAINS as readonly string[]).includes(value);
}

// ─── Incremental State Domain Sync (`user_cloud_state`) ───────────────────────

async function syncStateDomains(
  userId: string,
  activeMeta: CloudSyncMeta,
  force: boolean,
): Promise<
  | { ok: true; pulled: boolean; pushed: boolean }
  | { ok: false; preview: boolean; error: string }
> {
  if (!supabase) return { ok: false, preview: false, error: "Supabase not configured" };

  // 1. Fetch tiny metadata headers (~300 bytes) for all 9 domains.
  const { data: headerRows, error: headerError } = await supabase
    .from("user_cloud_state")
    .select("domain, updated_at_ms")
    .eq("user_id", userId);

  if (headerError) {
    const preview =
      config.devPreviewPlus === true && !config.liveIsPlus && isRlsDeniedError(headerError);
    return { ok: false, preview, error: headerError.message };
  }

  const remoteUpdatedMap = new Map<StateDomain, number>();
  for (const row of headerRows ?? []) {
    if (!isStateDomain(row.domain)) continue;
    const ms = Number(row.updated_at_ms);
    remoteUpdatedMap.set(row.domain, Number.isFinite(ms) && ms >= 0 ? ms : 0);
  }

  // 2. Fetch payloads ONLY for domains whose remote timestamp advanced (or on forced first sync).
  const domainsToPull: StateDomain[] = [];
  for (const [domain, remoteMs] of remoteUpdatedMap.entries()) {
    const lastPulled = activeMeta.pulledRemoteMs[domain] ?? 0;
    if (remoteMs > lastPulled || (force && lastPulled === 0)) {
      domainsToPull.push(domain);
    }
  }

  let pulledAny = false;
  const today = dayKey();

  if (domainsToPull.length > 0) {
    const { data: payloadRows, error: payloadError } = await supabase
      .from("user_cloud_state")
      .select("domain, updated_at_ms, payload")
      .eq("user_id", userId)
      .in("domain", domainsToPull);

    if (payloadError) {
      const preview =
        config.devPreviewPlus === true && !config.liveIsPlus && isRlsDeniedError(payloadError);
      return { ok: false, preview, error: payloadError.message };
    }

    if (config.userId !== userId || !config.isPlus) {
      return { ok: true, pulled: false, pushed: false };
    }

    applyingRemote = true;
    try {
      for (const row of payloadRows ?? []) {
        if (!isStateDomain(row.domain)) continue;
        const domain = row.domain;
        const remoteTs = Number(row.updated_at_ms);
        const safeRemoteTs = Number.isFinite(remoteTs) && remoteTs >= 0 ? remoteTs : 0;
        const localTs = activeMeta.domainUpdatedAt[domain] ?? 0;
        const localEmpty = isDomainEmpty(domain);
        const remoteIsNewer =
          safeRemoteTs > localTs || (localTs === 0 && localEmpty && safeRemoteTs > 0);
        const beforeHash = hashJson(readStateDomain(domain));

        switch (domain) {
          case "xpLedger": {
            if (mergeCloudXpLedger(row.payload)) pulledAny = true;
            break;
          }
          case "dailyProgress": {
            applyCloudDailyProgress(row.payload, remoteIsNewer);
            break;
          }
          case "wardrobe": {
            applyCloudWardrobe(row.payload, {
              preferRemoteLook: remoteIsNewer,
              isPlus: config.isPlus,
            });
            break;
          }
          case "schedule": {
            const remoteSnap = row.payload as { day?: unknown; items?: unknown } | null;
            const remoteDay = typeof remoteSnap?.day === "string" ? remoteSnap.day : "";
            const localDay = getScheduleSnapshot().day;
            if (remoteDay && remoteDay >= localDay && remoteDay === today && remoteIsNewer) {
              applyCloudSchedule(row.payload);
            }
            break;
          }
          case "goalPlans": {
            if (remoteIsNewer) applyCloudGoalPlans(row.payload);
            break;
          }
          case "templates": {
            if (remoteIsNewer && Array.isArray(row.payload)) {
              replaceScheduleTemplates(row.payload);
            }
            break;
          }
          case "goalTypes": {
            if (remoteIsNewer) applyCloudGoalTypes(row.payload);
            break;
          }
          case "restMode": {
            if (remoteIsNewer) applyCloudRestMode(row.payload);
            break;
          }
          case "stepGoal": {
            if (remoteIsNewer) applyCloudStepGoal(row.payload);
            break;
          }
        }

        const afterData = readStateDomain(domain);
        const afterHash = hashJson(afterData);
        if (afterHash !== beforeHash) pulledAny = true;

        activeMeta.pulledRemoteMs[domain] = Math.max(
          activeMeta.pulledRemoteMs[domain] ?? 0,
          safeRemoteTs,
        );
        if (safeRemoteTs > localTs) {
          activeMeta.domainUpdatedAt[domain] = safeRemoteTs;
        }
        // If local matches the exact payload we just pulled, no echo push is needed.
        if (afterHash === hashJson(row.payload)) {
          activeMeta.syncedDomainHashes[domain] = afterHash;
        }
      }
      syncStreak();
      snapshotObservedHashes();
    } finally {
      applyingRemote = false;
    }
  }

  // 3. Upsert ONLY domains that changed locally or are missing on the server.
  const now = Date.now();
  const rowsToUpsert: {
    user_id: string;
    domain: StateDomain;
    schema_version: number;
    updated_at_ms: number;
    payload: unknown;
    last_device_id: string;
  }[] = [];
  const pendingHashes: Partial<Record<StateDomain, string>> = {};
  const pendingMs: Partial<Record<StateDomain, number>> = {};

  for (const domain of STATE_DOMAINS) {
    const data = readStateDomain(domain);
    const currentHash = hashJson(data);
    const remoteExists = remoteUpdatedMap.has(domain);
    const syncedHash = activeMeta.syncedDomainHashes[domain];
    const empty = isDomainEmpty(domain);

    // Skip pushing brand-new empty defaults if the server doesn't have this domain yet.
    if (!remoteExists && empty) continue;

    const needsPush = !remoteExists || currentHash !== syncedHash;
    if (!needsPush) continue;

    const remoteMs = remoteUpdatedMap.get(domain) ?? 0;
    const updatedAtMs = Math.max(activeMeta.domainUpdatedAt[domain] ?? 0, remoteMs + 1, now);
    rowsToUpsert.push({
      user_id: userId,
      domain,
      schema_version: SCHEMA_VERSION,
      updated_at_ms: updatedAtMs,
      payload: data,
      last_device_id: activeMeta.deviceId,
    });
    pendingHashes[domain] = currentHash;
    pendingMs[domain] = updatedAtMs;
  }

  let pushedAny = false;
  if (rowsToUpsert.length > 0) {
    const { error: upsertError } = await supabase
      .from("user_cloud_state")
      .upsert(rowsToUpsert, { onConflict: "user_id,domain" });

    if (upsertError) {
      const preview =
        config.devPreviewPlus === true && !config.liveIsPlus && isRlsDeniedError(upsertError);
      return { ok: false, preview, error: upsertError.message };
    }

    pushedAny = true;
    for (const row of rowsToUpsert) {
      const h = pendingHashes[row.domain];
      const ms = pendingMs[row.domain];
      if (h) activeMeta.syncedDomainHashes[row.domain] = h;
      if (ms != null) {
        activeMeta.domainUpdatedAt[row.domain] = ms;
        activeMeta.pulledRemoteMs[row.domain] = ms;
      }
    }
  }

  return { ok: true, pulled: pulledAny, pushed: pushedAny };
}

// ─── Incremental Day History Sync (`user_cloud_days`) ─────────────────────────

async function syncDayHistoryIncremental(
  userId: string,
  activeMeta: CloudSyncMeta,
): Promise<
  | { ok: true; pulled: boolean; pushed: boolean }
  | { ok: false; preview: boolean; error: string }
> {
  if (!supabase) return { ok: false, preview: false, error: "Supabase not configured" };

  let pulledAny = false;
  const cursor = activeMeta.lastHistoryCursor;
  let maxCursor = cursor;
  const pulledRecords: DayRecord[] = [];
  const remoteHashesByDay = new Map<string, string>();

  // 1. Cursor-based paginated pull (0 rows on normal syncs; full history paginated on fresh device).
  let offset = 0;
  while (true) {
    let query = supabase
      .from("user_cloud_days")
      .select("day, payload, updated_at")
      .eq("user_id", userId)
      .order("updated_at", { ascending: true })
      .order("day", { ascending: true })
      .range(offset, offset + DAYS_PULL_PAGE_SIZE - 1);

    if (cursor) {
      query = query.gte("updated_at", cursor);
    }

    const { data: rows, error: pullError } = await query;
    if (pullError) {
      const preview =
        config.devPreviewPlus === true && !config.liveIsPlus && isRlsDeniedError(pullError);
      return { ok: false, preview, error: pullError.message };
    }

    const batch = rows ?? [];
    for (const row of batch) {
      if (typeof row.updated_at === "string" && (!maxCursor || row.updated_at > maxCursor)) {
        maxCursor = row.updated_at;
      }
      if (row.payload && typeof row.payload === "object") {
        const record = row.payload as DayRecord;
        if (typeof record.day === "string") {
          pulledRecords.push(record);
          remoteHashesByDay.set(record.day, hashJson(record));
        }
      }
    }

    if (batch.length < DAYS_PULL_PAGE_SIZE) break;
    offset += DAYS_PULL_PAGE_SIZE;
  }

  if (config.userId !== userId || !config.isPlus) {
    return { ok: true, pulled: false, pushed: false };
  }

  if (pulledRecords.length > 0) {
    applyingRemote = true;
    try {
      if (mergeCloudDayHistory(pulledRecords)) {
        pulledAny = true;
        syncStreak();
      }
      const afterHistory = getDayHistory();
      for (const [day, remoteHash] of remoteHashesByDay.entries()) {
        const localRec = afterHistory[day];
        if (localRec && hashJson(localRec) === remoteHash) {
          activeMeta.syncedDayHashes[day] = remoteHash;
        }
      }
      lastObservedHistoryHash = hashJson(realDayHistoryEntries());
    } finally {
      applyingRemote = false;
    }
  }

  if (maxCursor) {
    activeMeta.lastHistoryCursor = maxCursor;
  }

  // 2. Push ONLY new or modified local days in compact batches.
  const localDays = realDayHistoryEntries();
  const dirtyDays: { record: DayRecord; hash: string }[] = [];
  for (const record of localDays) {
    const h = hashJson(record);
    if (activeMeta.syncedDayHashes[record.day] !== h) {
      dirtyDays.push({ record, hash: h });
    }
  }

  let pushedAny = false;
  for (let i = 0; i < dirtyDays.length; i += DAYS_PUSH_BATCH_SIZE) {
    const slice = dirtyDays.slice(i, i + DAYS_PUSH_BATCH_SIZE);
    const rows = slice.map(({ record }) => ({
      user_id: userId,
      day: record.day,
      payload: record,
      last_device_id: activeMeta.deviceId,
    }));

    const { data: upserted, error: pushError } = await supabase
      .from("user_cloud_days")
      .upsert(rows, { onConflict: "user_id,day" })
      .select("day, updated_at");

    if (pushError) {
      const preview =
        config.devPreviewPlus === true && !config.liveIsPlus && isRlsDeniedError(pushError);
      return { ok: false, preview, error: pushError.message };
    }

    pushedAny = true;
    for (const { record, hash } of slice) {
      activeMeta.syncedDayHashes[record.day] = hash;
    }
    for (const row of upserted ?? []) {
      if (
        typeof row.updated_at === "string" &&
        (!activeMeta.lastHistoryCursor || row.updated_at > activeMeta.lastHistoryCursor)
      ) {
        activeMeta.lastHistoryCursor = row.updated_at;
      }
    }
  }

  return { ok: true, pulled: pulledAny, pushed: pushedAny };
}

// ─── Orchestrator ─────────────────────────────────────────────────────────────

async function runSync(options?: { force?: boolean }): Promise<CloudSyncResult> {
  if (!supabase) {
    setState({ status: "idle", lastError: null });
    return { ok: false, reason: "unconfigured" };
  }
  const userId = config.userId;
  if (!userId) {
    setState({ status: "idle", lastError: null });
    return { ok: false, reason: "unauthenticated" };
  }
  if (!config.isPlus) {
    setState({ status: "paused", lastError: null });
    return { ok: false, reason: "not_plus" };
  }

  await ensureLocalStoresHydrated();
  const activeMeta = await loadMeta(userId);
  const previousLastSynced = activeMeta.lastSyncedAtMs;

  setState({ status: "syncing", lastError: null, lastSyncedAtMs: previousLastSynced });

  const stateRes = await syncStateDomains(userId, activeMeta, options?.force === true);
  if (!stateRes.ok) {
    if (stateRes.preview) {
      setState({ status: "preview", lastError: null });
      return { ok: false, reason: "preview" };
    }
    setState({ status: "error", lastError: stateRes.error });
    return { ok: false, reason: "error", error: stateRes.error };
  }

  if (config.userId !== userId || !config.isPlus) {
    setState({ status: config.userId ? "paused" : "idle", lastError: null });
    return { ok: false, reason: config.userId ? "not_plus" : "unauthenticated" };
  }

  const daysRes = await syncDayHistoryIncremental(userId, activeMeta);
  if (!daysRes.ok) {
    if (daysRes.preview) {
      setState({ status: "preview", lastError: null });
      return { ok: false, reason: "preview" };
    }
    setState({ status: "error", lastError: daysRes.error });
    return { ok: false, reason: "error", error: daysRes.error };
  }

  const syncedAtMs = Date.now();
  activeMeta.lastSyncedAtMs = syncedAtMs;
  persistMetaNow();
  lastAutoSyncMs = syncedAtMs;
  setState({ status: "synced", lastSyncedAtMs: syncedAtMs, lastError: null });

  return {
    ok: true,
    pulled: stateRes.pulled || daysRes.pulled,
    pushed: stateRes.pushed || daysRes.pushed,
    syncedAtMs,
  };
}

/**
 * Triggers an incremental 2-way Cloud Sync (per-domain + per-day diff).
 * Deduplicates concurrent calls. Safe to call manually from "Sync now" or on foreground.
 */
export function syncCloudNow(options?: { force?: boolean }): Promise<CloudSyncResult> {
  clearPushTimer();
  if (inflightSync) return inflightSync;
  inflightSync = runSync(options).finally(() => {
    inflightSync = null;
  });
  return inflightSync;
}

/** Foreground/lifecycle helper that respects a short cooldown between automatic syncs. */
export function triggerCloudSyncIfDue(): void {
  if (!config.userId || !config.isPlus || !supabase) return;
  if (state.status === "preview") return;
  if (Date.now() - lastAutoSyncMs < AUTO_SYNC_COOLDOWN_MS) return;
  void syncCloudNow({ force: false });
}

/**
 * Updates Cloud Sync lifecycle when account or Luarly+ billing status changes.
 * Called by `AccountSync`. Canceling/expiring Luarly+ pauses sync without touching local data.
 */
export function configureCloudSync(next: CloudSyncConfig): void {
  const prevUser = config.userId;
  const prevPlus = config.isPlus;
  const prevLivePlus = config.liveIsPlus;
  config = next;

  if (!next.userId) {
    clearPushTimer();
    loadedMetaUserId = null;
    meta = null;
    lastAutoSyncMs = 0;
    setState({ status: "idle", lastSyncedAtMs: null, lastError: null });
    return;
  }

  if (!next.isPlus) {
    clearPushTimer();
    lastAutoSyncMs = 0;
    void loadMeta(next.userId).then((loaded) => {
      if (config.userId === next.userId && !config.isPlus) {
        setState({
          status: "paused",
          lastSyncedAtMs: loaded.lastSyncedAtMs,
          lastError: null,
        });
      }
    });
    return;
  }

  const transitioned =
    prevUser !== next.userId ||
    !prevPlus ||
    (next.liveIsPlus && !prevLivePlus);

  if (transitioned) {
    void loadMeta(next.userId).then((loaded) => {
      if (config.userId !== next.userId || !config.isPlus) return;
      setState({ lastSyncedAtMs: loaded.lastSyncedAtMs });
      void syncCloudNow({ force: false });
    });
  }
}
