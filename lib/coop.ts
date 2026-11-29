import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";

import { themePreset } from "@/components/schedule/scheduleTypes";
import { getAccount, subscribeAccount, useAccount } from "@/lib/account";
import { parseLook, type AvatarLook } from "@/lib/avatarLook";
import { dayKey } from "@/lib/dayKey";
import { haversineMeters, type LatLngPoint } from "@/lib/geo";
import { getGoalType, UNTYPED_ICON } from "@/lib/goalTypes";
import { HOME_PLACE_ID } from "@/lib/homeAddress";
import i18n from "@/lib/i18n";
import { formatAppTime } from "@/lib/i18n/formatLocale";
import { getProfile, loadProfile } from "@/lib/profileStore";
import { notifyCoopBonus, notifyCoopInvite } from "@/lib/pushNotifications";
import { isRestModeActive } from "@/lib/restMode";
import { addGoal, isGoalDayAtLimit } from "@/lib/scheduleActions";
import type { ScheduledItem } from "@/lib/scheduleStore";
import type { SocialPerson } from "@/lib/social";
import { supabase } from "@/lib/supabase";
import { awardSocialXp } from "@/lib/xpLedger";

/**
 * Stage 4: Co-op Goals, Walk-Together Bonus & Active Co-op Study Sessions.
 *
 * - Friends can invite each other to non-private, non-home goals; accepting
 *   adds the exact same pin to the recipient's Schedule in one tap.
 * - Arriving within 50 m of an accepted friend on the same day awards
 *   +50 XP (Co-op Goal bonus) and, if within 5 minutes of each other,
 *   an extra +35 XP (Walk-Together bonus) to both friends.
 * - Active work/study sessions publish lightweight presence (respecting all
 *   privacy guardrails) so friends within 50 m see each other's Luas side
 *   by side and earn the boosted co-op Work timer XP rate (3.5 XP / 10 min).
 */

const HOME_PRIVACY_RADIUS_METERS = 75;
const NEARBY_POLL_INTERVAL_MS = 20_000;
const BUILTIN_THEMES = new Set(["academic", "meal", "social"]);

export type CoopInviteStatus = "pending" | "accepted" | "declined";

export type CoopInvite = {
  id: string;
  isSender: boolean;
  friend: SocialPerson;
  day: string;
  title: string;
  placeName: string;
  latitude: number;
  longitude: number;
  scheduledTime: string | null;
  scheduledMinutes: number | null;
  themeKey: string | null;
  status: CoopInviteStatus;
  createdAt: string;
};

export type CoopBonusKind = "coop_goal" | "walk_together";

export type CoopCelebration = {
  id: string;
  friendName: string;
  friendLook: AvatarLook;
  friendIsPlus?: boolean;
  placeName: string;
  hasCoopGoal: boolean;
  hasWalkTogether: boolean;
  isStudySession?: boolean;
  totalXp: number;
};

export type NearbyCoopFriend = {
  userId: string;
  username: string;
  displayName: string;
  look: AvatarLook;
  isPlus?: boolean;
  placeName: string;
  isStudying: boolean;
  studyMode: "work" | "typed" | "untyped" | null;
  startedAt: string;
  distanceMeters: number;
};

export type CoopState = {
  status: "idle" | "loading" | "ready" | "error";
  invites: CoopInvite[];
  celebrations: CoopCelebration[];
};

const EMPTY: CoopState = { status: "idle", invites: [], celebrations: [] };

let state: CoopState = EMPTY;
let started = false;
let activeUserId: string | null = null;
let generation = 0;

const listeners = new Set<() => void>();

function set(next: Partial<CoopState>) {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  startCoop();
  return () => {
    listeners.delete(listener);
  };
}

function isNetwork(message: string | undefined): boolean {
  return !!message && /network request failed|failed to fetch|fetch failed/i.test(message);
}

function parsePerson(row: Record<string, unknown>): SocialPerson {
  const username = String(row.friend_username ?? "");
  const rawHealth = typeof row.friend_health_ratio === "number" ? row.friend_health_ratio : 1;
  return {
    id: String(row.friend_id),
    username,
    displayName: String(row.friend_display_name || username),
    look: parseLook(row.friend_look),
    xp: typeof row.friend_xp === "number" ? row.friend_xp : 0,
    streak: typeof row.friend_streak === "number" ? row.friend_streak : 0,
    healthRatio: Math.min(1, Math.max(0, rawHealth)),
    challengeWins: typeof row.friend_challenge_wins === "number" ? row.friend_challenge_wins : 0,
    isPlus: row.friend_is_plus === true,
  };
}

function parseInvite(row: Record<string, unknown>): CoopInvite {
  const rawStatus = row.status;
  const status: CoopInviteStatus =
    rawStatus === "accepted" || rawStatus === "declined" ? rawStatus : "pending";
  return {
    id: String(row.id),
    isSender: row.is_sender === true,
    friend: parsePerson(row),
    day: String(row.day ?? dayKey()),
    title: String(row.title ?? ""),
    placeName: String(row.place_name ?? ""),
    latitude: typeof row.latitude === "number" ? row.latitude : 0,
    longitude: typeof row.longitude === "number" ? row.longitude : 0,
    scheduledTime: typeof row.scheduled_time === "string" && row.scheduled_time ? row.scheduled_time : null,
    scheduledMinutes: typeof row.scheduled_minutes === "number" ? row.scheduled_minutes : null,
    themeKey: typeof row.theme_key === "string" && row.theme_key ? row.theme_key : null,
    status,
    createdAt: String(row.created_at ?? ""),
  };
}

/** Reloads today's and upcoming co-op goal invites from Supabase. */
export async function refreshCoop(): Promise<void> {
  if (!supabase || !activeUserId) return;
  const mine = generation;
  const today = dayKey();
  if (state.status !== "ready") set({ status: "loading" });

  const { data, error } = await supabase.rpc("list_coop_invites", { today });
  if (mine !== generation) return;
  if (error || !Array.isArray(data)) {
    set({ status: state.status === "ready" ? "ready" : "error" });
    return;
  }

  const invites = (data as Record<string, unknown>[]).map(parseInvite);
  set({ status: "ready", invites });
}

function follow(nextUser: string | null) {
  if (nextUser === activeUserId) return;
  generation++;
  activeUserId = nextUser;
  set(EMPTY);
  if (nextUser && supabase) void refreshCoop();
}

export function startCoop(): void {
  if (started) return;
  started = true;
  const sync = () => {
    const account = getAccount();
    follow(account.status === "signedIn" ? account.userId : null);
  };
  subscribeAccount(sync);
  sync();
  AppState.addEventListener("change", (s) => {
    if (s === "active") void refreshCoop();
  });
}

export function useCoop(): CoopState {
  return useSyncExternalStore(subscribe, () => state);
}

/** Number of incoming pending co-op goal invites waiting for a tap. */
export function usePendingCoopCount(): number {
  return useSyncExternalStore(
    subscribe,
    () => state.invites.filter((inv) => !inv.isSender && inv.status === "pending").length,
  );
}

/** Queues a celebration banner (auto-shown at root by `CoopCelebrationBanner`). */
export function pushCoopCelebration(celebration: Omit<CoopCelebration, "id">): void {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  set({ celebrations: [...state.celebrations, { ...celebration, id }] });
}

/** Dismisses the currently visible celebration banner. */
export function dismissCoopCelebration(): void {
  if (state.celebrations.length === 0) return;
  set({ celebrations: state.celebrations.slice(1) });
}

// ─── Co-op Goal Invites ──────────────────────────────────────────────────────

export type CoopInvitePayload = {
  day: string;
  title: string;
  placeName: string;
  latitude: number;
  longitude: number;
  scheduledTime?: string | null;
  scheduledMinutes?: number | null;
  themeKey?: string | null;
};

/** Checks whether coordinates are safe to share (not Home and > 75 m from saved home). */
export async function isLocationShareable(
  point: LatLngPoint,
  options?: { isPrivate?: boolean; placeId?: string },
): Promise<boolean> {
  if (options?.isPrivate === true) return false;
  if (options?.placeId === HOME_PLACE_ID) return false;
  await loadProfile();
  const home = getProfile().home;
  if (home && haversineMeters(point, home) <= HOME_PRIVACY_RADIUS_METERS) return false;
  return true;
}

/** Sends co-op goal invites to one or more accepted friends. */
export async function sendCoopInvites(
  recipientIds: string[],
  goal: CoopInvitePayload,
): Promise<
  | { ok: true; created: number; alreadyInvited: number; limitReached: boolean }
  | { ok: false; error: "notSignedIn" | "network" | "unknown" }
> {
  if (!supabase || getAccount().status !== "signedIn") return { ok: false, error: "notSignedIn" };
  const uniqueIds = Array.from(new Set(recipientIds.filter(Boolean)));
  if (uniqueIds.length === 0) return { ok: true, created: 0, alreadyInvited: 0, limitReached: false };

  let created = 0;
  let alreadyInvited = 0;
  let limitReached = false;
  let lastError: "network" | "unknown" | null = null;

  const builtInTheme = goal.themeKey && BUILTIN_THEMES.has(goal.themeKey) ? goal.themeKey : null;

  await Promise.all(
    uniqueIds.map(async (recipientId) => {
      if (!supabase) return;
      const { data, error } = await supabase.rpc("create_coop_invite", {
        p_recipient: recipientId,
        p_day: goal.day,
        p_title: goal.title,
        p_place_name: goal.placeName,
        p_latitude: goal.latitude,
        p_longitude: goal.longitude,
        p_scheduled_time: goal.scheduledTime ?? null,
        p_scheduled_minutes: goal.scheduledMinutes ?? null,
        p_theme_key: builtInTheme,
      });
      if (error) {
        lastError = isNetwork(error.message) ? "network" : "unknown";
        return;
      }
      const res = data as { status?: string; invite_id?: string } | null;
      if (res?.status === "created" && res.invite_id) {
        created++;
        void notifyCoopInvite(recipientId, {
          coopInviteId: res.invite_id,
          coopEvent: "invited",
          goalTitle: goal.title,
          placeName: goal.placeName,
        });
      } else if (res?.status === "already_invited") {
        alreadyInvited++;
      } else if (res?.status === "limit") {
        limitReached = true;
      }
    }),
  );

  if (created > 0) void refreshCoop();
  if (created === 0 && alreadyInvited === 0 && !limitReached && lastError) {
    return { ok: false, error: lastError };
  }
  return { ok: true, created, alreadyInvited, limitReached };
}

function formattedInviteTime(minutes: number | null, fallback: string | null): string {
  if (minutes != null && Number.isFinite(minutes)) {
    const d = new Date();
    d.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
    return formatAppTime(d, { hour: "numeric", minute: "2-digit" });
  }
  return fallback && fallback.trim() ? fallback : i18n.t("common.emDash");
}

/**
 * Accepts or declines an incoming co-op goal invite.
 * Accepting auto-adds the goal to the user's Schedule with the exact same pin.
 */
export async function respondCoopInvite(
  invite: CoopInvite,
  accept: boolean,
): Promise<{ ok: true; status: string } | { ok: false; error: "notSignedIn" | "network" | "unknown" }> {
  if (!supabase || getAccount().status !== "signedIn") return { ok: false, error: "notSignedIn" };
  const today = dayKey();
  const targetDay = invite.day >= today ? invite.day : today;
  if (accept && isGoalDayAtLimit(targetDay, today)) {
    return { ok: true, status: "daily_limit" };
  }

  const { data, error } = await supabase.rpc("respond_coop_invite", {
    p_invite_id: invite.id,
    p_accept: accept,
  });
  if (error) return { ok: false, error: isNetwork(error.message) ? "network" : "unknown" };
  const status = String((data as { status?: string } | null)?.status ?? "");

  if (accept && status === "accepted") {
    const themeKey = invite.themeKey && getGoalType(invite.themeKey) ? invite.themeKey : null;
    const preset = themePreset(themeKey);
    const goalType = getGoalType(themeKey);
    addGoal(
      {
        day: targetDay,
        repeat: null,
        until: null,
        fields: {
          themeKey,
          time: formattedInviteTime(invite.scheduledMinutes, invite.scheduledTime),
          minutes: invite.scheduledMinutes,
          title: invite.title,
          location: invite.placeName,
          latitude: invite.latitude,
          longitude: invite.longitude,
          icon: goalType?.icon ?? UNTYPED_ICON,
          gradientColors: preset.gradientColors,
          glowColor: preset.glowColor,
          coopWith: invite.friend.displayName,
        },
      },
      today,
    );
    void notifyCoopInvite(invite.friend.id, {
      coopInviteId: invite.id,
      coopEvent: "accepted",
      goalTitle: invite.title,
      placeName: invite.placeName,
    });
  }

  void refreshCoop();
  return { ok: true, status };
}

export async function cancelCoopInvite(
  inviteId: string,
): Promise<{ ok: true } | { ok: false; error: "notSignedIn" | "network" | "unknown" }> {
  if (!supabase || getAccount().status !== "signedIn") return { ok: false, error: "notSignedIn" };
  const { error } = await supabase.rpc("cancel_coop_invite", { p_invite_id: inviteId });
  if (error) return { ok: false, error: isNetwork(error.message) ? "network" : "unknown" };
  void refreshCoop();
  return { ok: true };
}

// ─── Co-op & Walk-Together Proximity Bonuses ─────────────────────────────────

type RawBonusRow = {
  bonus_id?: unknown;
  friend_id?: unknown;
  friend_username?: unknown;
  friend_display_name?: unknown;
  friend_look?: unknown;
  friend_is_plus?: unknown;
  place_name?: unknown;
  kind?: unknown;
  xp?: unknown;
};

/** Groups raw bonus rows by friend so a simultaneous co-op + walk-together shows one crisp banner. */
function groupBonusesByFriend(rows: RawBonusRow[]): {
  friendId: string;
  friendName: string;
  friendLook: AvatarLook;
  friendIsPlus: boolean;
  placeName: string;
  hasCoopGoal: boolean;
  hasWalkTogether: boolean;
  totalXp: number;
}[] {
  const byFriend = new Map<
    string,
    {
      friendId: string;
      friendName: string;
      friendLook: AvatarLook;
      friendIsPlus: boolean;
      placeName: string;
      hasCoopGoal: boolean;
      hasWalkTogether: boolean;
      totalXp: number;
    }
  >();

  for (const r of rows) {
    const friendId = String(r.friend_id ?? "");
    if (!friendId) continue;
    const xp = typeof r.xp === "number" && r.xp > 0 ? r.xp : 0;
    const kind = r.kind === "walk_together" ? "walk_together" : "coop_goal";
    const existing = byFriend.get(friendId);
    if (existing) {
      if (kind === "coop_goal") existing.hasCoopGoal = true;
      if (kind === "walk_together") existing.hasWalkTogether = true;
      if (r.friend_is_plus === true) existing.friendIsPlus = true;
      existing.totalXp += xp;
    } else {
      const username = String(r.friend_username ?? "");
      byFriend.set(friendId, {
        friendId,
        friendName: String(r.friend_display_name || username || i18n.t("cheers.receivedSomeone")),
        friendLook: parseLook(r.friend_look),
        friendIsPlus: r.friend_is_plus === true,
        placeName: String(r.place_name ?? ""),
        hasCoopGoal: kind === "coop_goal",
        hasWalkTogether: kind === "walk_together",
        totalXp: xp,
      });
    }
  }
  return Array.from(byFriend.values());
}

/**
 * Runs server-side 50 m / 5-min proximity matching for a newly published
 * arrival pin, awards any earned XP immediately, queues the celebration banner,
 * and sends push notifications to the matched friend(s).
 */
export async function checkCoopBonuses(pinId: string): Promise<number> {
  if (!supabase || getAccount().status !== "signedIn" || !pinId) return 0;
  try {
    const { data, error } = await supabase.rpc("check_coop_bonuses", { p_pin_id: pinId });
    if (error || !Array.isArray(data) || data.length === 0) return 0;

    const rawRows = data as RawBonusRow[];
    const groups = groupBonusesByFriend(rawRows);
    let coopGoalXp = 0;
    let walkTogetherXp = 0;
    for (const r of rawRows) {
      const xp = typeof r.xp === "number" && r.xp > 0 ? r.xp : 0;
      if (r.kind === "walk_together") walkTogetherXp += xp;
      else coopGoalXp += xp;
    }
    if (isRestModeActive()) return 0;
    let totalAwarded = 0;
    for (const g of groups) {
      if (g.totalXp <= 0) continue;
      totalAwarded += g.totalXp;
      pushCoopCelebration({
        friendName: g.friendName,
        friendLook: g.friendLook,
        friendIsPlus: g.friendIsPlus,
        placeName: g.placeName,
        hasCoopGoal: g.hasCoopGoal,
        hasWalkTogether: g.hasWalkTogether,
        totalXp: g.totalXp,
      });
      void notifyCoopBonus(g.friendId, {
        placeName: g.placeName,
        walkTogether: g.hasWalkTogether,
        bonusXp: g.totalXp,
      });
    }
    if (coopGoalXp > 0) await awardSocialXp(coopGoalXp, "coopGoal");
    if (walkTogetherXp > 0) await awardSocialXp(walkTogetherXp, "walkTogether");
    return totalAwarded;
  } catch {
    return 0;
  }
}

let claimingBonuses = false;

/**
 * Claims any unclaimed co-op / walk-together bonuses earned while the user was
 * away (e.g., when a friend arrived at the same spot later).
 */
export async function claimIncomingCoopBonuses(): Promise<number> {
  if (claimingBonuses || !supabase || getAccount().status !== "signedIn" || isRestModeActive()) return 0;
  claimingBonuses = true;
  try {
    const { data, error } = await supabase.rpc("claim_incoming_coop_bonuses");
    if (error || !Array.isArray(data) || data.length === 0) return 0;

    const rawRows = data as RawBonusRow[];
    const groups = groupBonusesByFriend(rawRows);
    let coopGoalXp = 0;
    let walkTogetherXp = 0;
    for (const r of rawRows) {
      const xp = typeof r.xp === "number" && r.xp > 0 ? r.xp : 0;
      if (r.kind === "walk_together") walkTogetherXp += xp;
      else coopGoalXp += xp;
    }
    let totalAwarded = 0;
    for (const g of groups) {
      if (g.totalXp <= 0) continue;
      totalAwarded += g.totalXp;
      pushCoopCelebration({
        friendName: g.friendName,
        friendLook: g.friendLook,
        friendIsPlus: g.friendIsPlus,
        placeName: g.placeName,
        hasCoopGoal: g.hasCoopGoal,
        hasWalkTogether: g.hasWalkTogether,
        totalXp: g.totalXp,
      });
    }
    if (coopGoalXp > 0) await awardSocialXp(coopGoalXp, "coopGoal");
    if (walkTogetherXp > 0) await awardSocialXp(walkTogetherXp, "walkTogether");
    return totalAwarded;
  } catch {
    return 0;
  } finally {
    claimingBonuses = false;
  }
}

// ─── Active Co-op Study / Work Sessions ──────────────────────────────────────

/** Publishes or heartbeats the caller's live study session presence (respects all privacy rules). */
export async function syncStudySessionPresence(
  goal: Pick<ScheduledItem, "location" | "title" | "latitude" | "longitude" | "isPrivate" | "placeId">,
  mode: "work" | "typed" | "untyped",
): Promise<void> {
  if (!supabase || getAccount().status !== "signedIn") return;
  const shareable = await isLocationShareable(
    { latitude: goal.latitude, longitude: goal.longitude },
    { isPrivate: goal.isPrivate, placeId: goal.placeId },
  );
  if (!shareable) return;

  try {
    await supabase.rpc("upsert_study_session", {
      p_day: dayKey(),
      p_place_name: goal.location || goal.title,
      p_latitude: goal.latitude,
      p_longitude: goal.longitude,
      p_mode: mode,
    });
  } catch {
    // Best-effort; never interrupt the study timer.
  }
}

/** Clears the caller's live study session presence on the server. */
export async function clearStudySessionPresence(): Promise<void> {
  if (!supabase || getAccount().status !== "signedIn") return;
  try {
    await supabase.rpc("end_study_session");
  } catch {
    // Best-effort.
  }
}

function parseNearbyFriend(row: Record<string, unknown>): NearbyCoopFriend {
  const username = String(row.username ?? "");
  const rawMode = row.study_mode;
  const studyMode =
    rawMode === "work" || rawMode === "typed" || rawMode === "untyped" ? rawMode : null;
  return {
    userId: String(row.user_id),
    username,
    displayName: String(row.display_name || username),
    look: parseLook(row.look),
    isPlus: row.is_plus === true,
    placeName: String(row.place_name ?? ""),
    isStudying: row.is_studying === true,
    studyMode,
    startedAt: String(row.started_at ?? ""),
    distanceMeters: typeof row.distance_meters === "number" ? row.distance_meters : 0,
  };
}

/** Fetches accepted friends who are actively studying or checked in within 50 m of `point`. */
export async function fetchNearbyCoopFriends(point: LatLngPoint): Promise<NearbyCoopFriend[]> {
  if (!supabase || getAccount().status !== "signedIn") return [];
  try {
    const { data, error } = await supabase.rpc("list_nearby_coop_sessions", {
      p_latitude: point.latitude,
      p_longitude: point.longitude,
      p_day: dayKey(),
    });
    if (error || !Array.isArray(data)) return [];
    return (data as Record<string, unknown>[]).map(parseNearbyFriend);
  } catch {
    return [];
  }
}

/**
 * Keeps the list of accepted friends studying or checked in within 50 m of
 * `point` fresh while the user is at a goal on the Map screen.
 */
export function useNearbyCoopFriends(point: LatLngPoint | null, active: boolean): NearbyCoopFriend[] {
  const { status, userId } = useAccount();
  const signedIn = status === "signedIn" && userId !== null && supabase !== null;
  const [partners, setPartners] = useState<NearbyCoopFriend[]>([]);
  const lat = point?.latitude ?? null;
  const lng = point?.longitude ?? null;

  const refresh = useCallback(async () => {
    if (!signedIn || lat == null || lng == null) {
      setPartners([]);
      return;
    }
    const next = await fetchNearbyCoopFriends({ latitude: lat, longitude: lng });
    setPartners(next);
  }, [signedIn, lat, lng]);

  useEffect(() => {
    if (!signedIn || lat == null || lng == null) {
      setPartners([]);
      return;
    }
    if (!active) return;
    void refresh();
    const interval = setInterval(() => {
      if (AppState.currentState === "active") void refresh();
    }, NEARBY_POLL_INTERVAL_MS);
    const sub = AppState.addEventListener("change", (next) => {
      if (next === "active") void refresh();
    });
    return () => {
      clearInterval(interval);
      sub.remove();
    };
  }, [active, signedIn, lat, lng, refresh]);

  return partners;
}
