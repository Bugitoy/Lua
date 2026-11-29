import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSyncExternalStore } from "react";

import { MONETIZATION_ENABLED } from "@/constants/monetization";
import {
  FREE_MAX_ACTIVE_CHALLENGES,
  FREE_MAX_ACTIVE_SHARED_STREAKS,
} from "@/constants/tierLimits";
import { getAccount, subscribeAccount } from "@/lib/account";
import { showAppNotice } from "@/lib/appAlert";
import { parseLook, type AvatarLook } from "@/lib/avatarLook";
import { getBillingState } from "@/lib/billing";
import { dayKey, daysBetween } from "@/lib/dayKey";
import i18n from "@/lib/i18n";
import {
  notifyChallenge,
  notifySharedStreakFreeze,
  notifySharedStreakWarning,
} from "@/lib/pushNotifications";
import { supabase } from "@/lib/supabase";
import { awardSocialXp } from "@/lib/xpLedger";

/**
 * Weekly 1-on-1 Challenges (distance or work/study hours) and opt-in Shared
 * Streaks, kept in a lightweight shared store so Friends and the Side-by-Side
 * Card stay instantly in sync.
 */

export type ChallengeMetric = "distance" | "study";
export type ChallengeStatus = "pending" | "active" | "completed" | "declined";

export type SocialPerson = {
  id: string;
  username: string;
  displayName: string;
  look: AvatarLook;
  streak: number;
  xp: number;
  healthRatio: number;
  challengeWins: number;
  isPlus?: boolean;
};

export type ChallengeItem = {
  id: string;
  metric: ChallengeMetric;
  status: ChallengeStatus;
  startDay: string;
  endDay: string;
  isChallenger: boolean;
  opponent: SocialPerson;
  /** Miles for "distance", hours for "study". */
  myValue: number;
  opponentValue: number;
  winnerId: string | null;
  claimed: boolean;
  /** Inclusive days remaining (0 once ended). */
  daysLeft: number;
};

export type SharedStreakDayState = "done" | "missed" | "frozen";

export type SharedStreakItem = {
  friend: SocialPerson;
  status: "pending" | "active";
  isRequester: boolean;
  currentStreak: number;
  bestStreak: number;
  myDoneToday: boolean;
  friendDoneToday: boolean;
  freezeAvailable: boolean;
  /** True when either friend in the pair has active Luarly+ (1 freeze/week). */
  pairHasPlus: boolean;
  /** True when the friend has active Luarly+. */
  friendIsPlus: boolean;
  /** Most recent YYYY-MM-DD day saved by a freeze on this shared streak, if any. */
  lastFreezeDay: string | null;
  /** True when a recent freeze was sponsored by the friend's Luarly+ subscription. */
  freezeSavedByFriend: boolean;
  /** True when the Free caller hasn't yet acknowledged the recent friend-sponsored freeze notice. */
  unseenFreezeNotice: boolean;
  /** True when the Luarly+ caller sponsored a recent freeze for a Free friend who should be pushed. */
  shouldPushFreezeToFriend: boolean;
  /** Up to the last 6 finished days in chronological order; the next slot is today. */
  recentDays: SharedStreakDayState[];
  /** Highest unclaimed milestone reached (3d, or every 7d: 7, 14, 21, ...), or 0 if none. */
  claimableMilestone: number;
  /** Total bonus XP waiting to be claimed (0 if none). */
  claimableXp: number;
};

export type SocialState = {
  status: "idle" | "loading" | "ready" | "error";
  challenges: ChallengeItem[];
  streaks: SharedStreakItem[];
  /** Friend IDs already nudged today from this phone. */
  nudgedToday: string[];
};

const MILES_PER_METER = 0.000621371;
const round1 = (n: number) => Math.round(n * 10) / 10;
const NUDGE_STORAGE_KEY = "sharedStreakNudged";

const EMPTY: SocialState = { status: "idle", challenges: [], streaks: [], nudgedToday: [] };

let state: SocialState = EMPTY;
let started = false;
let activeUserId: string | null = null;
let generation = 0;
const sentFreezePushes = new Set<string>();
const shownFreezeNotices = new Set<string>();

const listeners = new Set<() => void>();

function set(next: Partial<SocialState>) {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  startSocial();
  return () => {
    listeners.delete(listener);
  };
}

function isNetwork(message: string | undefined): boolean {
  return !!message && /network request failed|failed to fetch|fetch failed/i.test(message);
}

function toValue(metric: ChallengeMetric, raw: unknown): number {
  const num = typeof raw === "number" && Number.isFinite(raw) ? raw : 0;
  return metric === "distance" ? round1(num * MILES_PER_METER) : round1(num);
}

function toPerson(row: Record<string, unknown>, prefix: "opponent_" | "friend_"): SocialPerson {
  const username = String(row[`${prefix}username`] ?? "");
  const rawHealth = typeof row[`${prefix}health_ratio`] === "number" ? (row[`${prefix}health_ratio`] as number) : 1;
  return {
    id: String(row[`${prefix}id`]),
    username,
    displayName: String(row[`${prefix}display_name`] || username),
    look: parseLook(row[`${prefix}look`]),
    streak: typeof row[`${prefix}streak`] === "number" ? (row[`${prefix}streak`] as number) : 0,
    xp: typeof row[`${prefix}xp`] === "number" ? (row[`${prefix}xp`] as number) : 0,
    healthRatio: Math.min(1, Math.max(0, rawHealth)),
    challengeWins:
      typeof row[`${prefix}challenge_wins`] === "number" ? (row[`${prefix}challenge_wins`] as number) : 0,
    isPlus: row[`${prefix}is_plus`] === true,
  };
}

function parseChallenge(row: Record<string, unknown>, today: string): ChallengeItem {
  const metric: ChallengeMetric = row.metric === "study" ? "study" : "distance";
  const startDay = String(row.start_day ?? today);
  const endDay = String(row.end_day ?? today);
  const daysLeft = endDay >= today ? daysBetween(today, endDay).length + (endDay === today ? 1 : 2) : 0;
  return {
    id: String(row.id),
    metric,
    status: (row.status as ChallengeStatus) ?? "pending",
    startDay,
    endDay,
    isChallenger: row.is_challenger === true,
    opponent: toPerson(row, "opponent_"),
    myValue: toValue(metric, row.my_score),
    opponentValue: toValue(metric, row.opponent_score),
    winnerId: row.winner_id ? String(row.winner_id) : null,
    claimed: row.claimed === true,
    daysLeft,
  };
}

function parseStreak(row: Record<string, unknown>): SharedStreakItem {
  const rawDays = Array.isArray(row.recent_days) ? row.recent_days : [];
  const recentDays = rawDays.filter(
    (d): d is SharedStreakDayState => d === "done" || d === "missed" || d === "frozen",
  );
  return {
    friend: toPerson(row, "friend_"),
    status: row.status === "active" ? "active" : "pending",
    isRequester: row.is_requester === true,
    currentStreak: typeof row.current_streak === "number" ? row.current_streak : 0,
    bestStreak: typeof row.best_streak === "number" ? row.best_streak : 0,
    myDoneToday: row.my_done_today === true,
    friendDoneToday: row.friend_done_today === true,
    freezeAvailable: row.freeze_available === true,
    pairHasPlus: row.pair_has_plus === true,
    friendIsPlus: row.friend_is_plus === true,
    lastFreezeDay: typeof row.last_freeze_day === "string" && row.last_freeze_day ? row.last_freeze_day : null,
    freezeSavedByFriend: row.freeze_saved_by_friend === true,
    unseenFreezeNotice: row.unseen_freeze_notice === true,
    shouldPushFreezeToFriend: row.should_push_freeze_to_friend === true,
    recentDays,
    claimableMilestone: typeof row.claimable_milestone === "number" ? row.claimable_milestone : 0,
    claimableXp: typeof row.claimable_xp === "number" ? row.claimable_xp : 0,
  };
}

async function loadNudgedToday(today: string): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(NUDGE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { day?: string; ids?: unknown };
    if (parsed.day === today && Array.isArray(parsed.ids)) {
      return parsed.ids.filter((id): id is string => typeof id === "string");
    }
  } catch {
    // Ignore read errors.
  }
  return [];
}

async function saveNudgedToday(today: string, ids: string[]): Promise<void> {
  try {
    await AsyncStorage.setItem(NUDGE_STORAGE_KEY, JSON.stringify({ day: today, ids }));
  } catch {
    // Ignore write errors.
  }
}

/** Reloads challenges and shared streaks from Supabase. */
export async function refreshSocial(): Promise<void> {
  if (!supabase || !activeUserId) return;
  const mine = generation;
  const today = dayKey();
  if (state.status !== "ready") set({ status: "loading" });

  const [challengesRes, streaksRes, nudged] = await Promise.all([
    supabase.rpc("list_challenges", { today }),
    supabase.rpc("list_shared_streaks", { today }),
    loadNudgedToday(today),
  ]);
  if (mine !== generation) return;

  if (challengesRes.error || streaksRes.error) {
    set({ status: state.status === "ready" ? "ready" : "error", nudgedToday: nudged });
    return;
  }

  const challenges = Array.isArray(challengesRes.data)
    ? (challengesRes.data as Record<string, unknown>[]).map((r) => parseChallenge(r, today))
    : [];
  const streaks = Array.isArray(streaksRes.data)
    ? (streaksRes.data as Record<string, unknown>[]).map(parseStreak)
    : [];

  set({ status: "ready", challenges, streaks, nudgedToday: nudged });

  // Notify Free friends when our Luarly+ freeze saved a streak, and show a 1-time
  // in-app notice when a friend's Luarly+ freeze saved ours.
  let noticedThisPass = false;
  for (const s of streaks) {
    if (MONETIZATION_ENABLED && s.shouldPushFreezeToFriend && s.lastFreezeDay) {
      const pushKey = `${activeUserId}:${s.friend.id}:${s.lastFreezeDay}`;
      if (!sentFreezePushes.has(pushKey)) {
        sentFreezePushes.add(pushKey);
        void notifySharedStreakFreeze(s.friend.id, s.currentStreak);
      }
    }
    if (
      MONETIZATION_ENABLED &&
      !noticedThisPass &&
      s.unseenFreezeNotice &&
      s.lastFreezeDay &&
      !getBillingState().isPlus
    ) {
      const noticeKey = `${activeUserId}:${s.friend.id}:${s.lastFreezeDay}`;
      if (!shownFreezeNotices.has(noticeKey)) {
        shownFreezeNotices.add(noticeKey);
        noticedThisPass = true;
        void acknowledgeSharedStreakFreeze(s.friend.id, s.lastFreezeDay);
        showAppNotice(
          {
            icon: "snow",
            tone: "plus",
            title: i18n.t("sharedStreaks.freezeSavedTitle"),
            message: i18n.t("sharedStreaks.freezeSavedMessage", { name: s.friend.displayName }),
          },
          i18n.t("common.ok"),
        );
      }
    }
  }
}

async function acknowledgeSharedStreakFreeze(friendId: string, freezeDay: string): Promise<void> {
  if (!supabase || !activeUserId) return;
  try {
    await supabase.rpc("acknowledge_shared_streak_freeze", {
      friend: friendId,
      freeze_day: freezeDay,
    });
  } catch {
    // Non-critical; will retry on next refresh if needed.
  }
}

function follow(nextUser: string | null) {
  if (nextUser === activeUserId) return;
  generation++;
  activeUserId = nextUser;
  set(EMPTY);
  if (nextUser && supabase) void refreshSocial();
}

export function startSocial(): void {
  if (started) return;
  started = true;
  const sync = () => {
    const account = getAccount();
    follow(account.status === "signedIn" ? account.userId : null);
  };
  subscribeAccount(sync);
  sync();
}

export function useSocial(): SocialState {
  return useSyncExternalStore(subscribe, () => state);
}

// ─── Free-tier active-slot helpers ───────────────────────────────────────────

/** Active 1-on-1 challenges whose 7-day window has not ended yet. */
export function countActiveChallenges(
  challenges: readonly ChallengeItem[] = state.challenges,
  today: string = dayKey(),
): number {
  let count = 0;
  for (const c of challenges) {
    if (c.status === "active" && c.endDay >= today) count++;
  }
  return count;
}

/** Active challenges plus outgoing pending invites (used when starting a new duel). */
export function countActiveOrOutgoingChallenges(
  challenges: readonly ChallengeItem[] = state.challenges,
  today: string = dayKey(),
): number {
  let count = 0;
  for (const c of challenges) {
    if (c.status === "active" && c.endDay >= today) count++;
    else if (c.status === "pending" && c.isChallenger) count++;
  }
  return count;
}

/** Active Shared Streaks count. */
export function countActiveSharedStreaks(
  streaks: readonly SharedStreakItem[] = state.streaks,
): number {
  let count = 0;
  for (const s of streaks) if (s.status === "active") count++;
  return count;
}

/** Active Shared Streaks plus outgoing pending invites (used when starting a new streak). */
export function countActiveOrOutgoingSharedStreaks(
  streaks: readonly SharedStreakItem[] = state.streaks,
): number {
  let count = 0;
  for (const s of streaks) {
    if (s.status === "active" || (s.status === "pending" && s.isRequester)) count++;
  }
  return count;
}

// ─── Challenge actions ───────────────────────────────────────────────────────

function challengeMetricName(metric: ChallengeMetric): string {
  return i18n.t(metric === "distance" ? "challenges.metricDistance" : "challenges.metricStudy");
}

export async function createChallenge(
  opponentId: string,
  metric: ChallengeMetric,
): Promise<
  | { ok: true; status: "created" | "already_exists" | "not_friends" | "plus_required" }
  | { ok: false; error: "notSignedIn" | "network" | "unknown" }
> {
  if (!supabase || !activeUserId) return { ok: false, error: "notSignedIn" };
  const today = dayKey();
  if (!getBillingState().isPlus && countActiveOrOutgoingChallenges(state.challenges, today) >= FREE_MAX_ACTIVE_CHALLENGES) {
    return { ok: true, status: "plus_required" };
  }
  const { data, error } = await supabase.rpc("create_challenge", {
    opponent: opponentId,
    p_metric: metric,
    today,
  });
  if (error) return { ok: false, error: isNetwork(error.message) ? "network" : "unknown" };
  const status = (data as { status?: string } | null)?.status;
  if (status === "created") {
    void refreshSocial();
    void notifyChallenge(opponentId, {
      challengeName: challengeMetricName(metric),
      challengeEvent: "invited",
    });
    return { ok: true, status: "created" };
  }
  if (status === "plus_required") return { ok: true, status: "plus_required" };
  if (status === "already_exists") return { ok: true, status: "already_exists" };
  return { ok: true, status: "not_friends" };
}

export async function respondChallenge(
  challenge: ChallengeItem,
  accept: boolean,
): Promise<{ ok: true; status: string } | { ok: false; error: "notSignedIn" | "network" | "unknown" }> {
  if (!supabase || !activeUserId) return { ok: false, error: "notSignedIn" };
  const today = dayKey();
  if (accept && !getBillingState().isPlus && countActiveChallenges(state.challenges, today) >= FREE_MAX_ACTIVE_CHALLENGES) {
    return { ok: true, status: "plus_required" };
  }
  const { data, error } = await supabase.rpc("respond_challenge", {
    p_challenge_id: challenge.id,
    accept,
    today,
  });
  if (error) return { ok: false, error: isNetwork(error.message) ? "network" : "unknown" };
  const status = String(data ?? "");
  if (status !== "plus_required") void refreshSocial();
  if (accept && status === "accepted") {
    void notifyChallenge(challenge.opponent.id, {
      challengeName: challengeMetricName(challenge.metric),
      challengeEvent: "accepted",
    });
  }
  return { ok: true, status };
}

export async function cancelChallenge(
  challengeId: string,
): Promise<{ ok: true } | { ok: false; error: "notSignedIn" | "network" | "unknown" }> {
  if (!supabase || !activeUserId) return { ok: false, error: "notSignedIn" };
  const { error } = await supabase.rpc("cancel_challenge", { p_challenge_id: challengeId });
  if (error) return { ok: false, error: isNetwork(error.message) ? "network" : "unknown" };
  void refreshSocial();
  return { ok: true };
}

export async function claimChallengeReward(
  challenge: ChallengeItem,
): Promise<
  | { ok: true; xp: number; outcome: "won" | "tied" | "participated" }
  | { ok: false; error: "notSignedIn" | "network" | "unknown" }
> {
  if (!supabase || !activeUserId) return { ok: false, error: "notSignedIn" };
  const { data, error } = await supabase.rpc("claim_challenge_reward", {
    p_challenge_id: challenge.id,
  });
  if (error) return { ok: false, error: isNetwork(error.message) ? "network" : "unknown" };
  const rawXp = typeof data === "number" ? data : 0;
  const awarded = rawXp > 0 ? await awardSocialXp(rawXp, "challenges") : false;
  const xp = awarded ? rawXp : 0;
  void refreshSocial();
  const outcome: "won" | "tied" | "participated" =
    challenge.winnerId === activeUserId ? "won" : challenge.winnerId === null ? "tied" : "participated";
  return { ok: true, xp, outcome };
}

// ─── Shared streak actions ───────────────────────────────────────────────────

export async function requestSharedStreak(
  friendId: string,
): Promise<
  | {
      ok: true;
      status:
        | "requested"
        | "accepted"
        | "already_active"
        | "already_requested"
        | "not_friends"
        | "plus_required";
    }
  | { ok: false; error: "notSignedIn" | "network" | "unknown" }
> {
  if (!supabase || !activeUserId) return { ok: false, error: "notSignedIn" };
  if (!getBillingState().isPlus) {
    const existingWithFriend = state.streaks.find((s) => s.friend.id === friendId);
    const acceptingIncoming =
      existingWithFriend?.status === "pending" && !existingWithFriend.isRequester;
    if (acceptingIncoming) {
      if (countActiveSharedStreaks(state.streaks) >= FREE_MAX_ACTIVE_SHARED_STREAKS) {
        return { ok: true, status: "plus_required" };
      }
    } else if (!existingWithFriend) {
      if (countActiveOrOutgoingSharedStreaks(state.streaks) >= FREE_MAX_ACTIVE_SHARED_STREAKS) {
        return { ok: true, status: "plus_required" };
      }
    }
  }
  const { data, error } = await supabase.rpc("request_shared_streak", { friend: friendId });
  if (error) return { ok: false, error: isNetwork(error.message) ? "network" : "unknown" };
  const status = String(data ?? "not_friends") as
    | "requested"
    | "accepted"
    | "already_active"
    | "already_requested"
    | "not_friends"
    | "plus_required";
  if (status !== "plus_required") void refreshSocial();
  return { ok: true, status };
}

export async function respondSharedStreak(
  friendId: string,
  accept: boolean,
): Promise<
  | { ok: true; status: "accepted" | "declined" | "plus_required" | "not_found" }
  | { ok: false; error: "notSignedIn" | "network" | "unknown" }
> {
  if (!supabase || !activeUserId) return { ok: false, error: "notSignedIn" };
  if (accept && !getBillingState().isPlus && countActiveSharedStreaks(state.streaks) >= FREE_MAX_ACTIVE_SHARED_STREAKS) {
    return { ok: true, status: "plus_required" };
  }
  const { data, error } = await supabase.rpc("respond_shared_streak", { friend: friendId, accept });
  if (error) return { ok: false, error: isNetwork(error.message) ? "network" : "unknown" };
  const raw = typeof data === "boolean" ? (data ? (accept ? "accepted" : "declined") : "not_found") : String(data ?? "not_found");
  const status: "accepted" | "declined" | "plus_required" | "not_found" =
    raw === "accepted" || raw === "declined" || raw === "plus_required" ? raw : "not_found";
  if (status !== "plus_required") void refreshSocial();
  return { ok: true, status };
}

export async function removeSharedStreak(
  friendId: string,
): Promise<{ ok: true } | { ok: false; error: "notSignedIn" | "network" | "unknown" }> {
  if (!supabase || !activeUserId) return { ok: false, error: "notSignedIn" };
  const { error } = await supabase.rpc("remove_shared_streak", { friend: friendId });
  if (error) return { ok: false, error: isNetwork(error.message) ? "network" : "unknown" };
  void refreshSocial();
  return { ok: true };
}

/** Sends a 1-tap shared streak warning push notification to a friend who hasn't finished today. */
export async function nudgeSharedStreak(friendId: string, streakDays: number): Promise<void> {
  const today = dayKey();
  const next = Array.from(new Set([...state.nudgedToday, friendId]));
  set({ nudgedToday: next });
  await saveNudgedToday(today, next);
  await notifySharedStreakWarning(friendId, streakDays);
}

/** Claims all newly reached shared-streak milestone XP rewards (3d=50, then +150 every 7 days). */
export async function claimSharedStreakReward(
  friendId: string,
): Promise<
  | { ok: true; milestone: number; xp: number }
  | { ok: false; error: "notSignedIn" | "network" | "unknown" }
> {
  if (!supabase || !activeUserId) return { ok: false, error: "notSignedIn" };
  const { data, error } = await supabase.rpc("claim_shared_streak_reward", {
    friend: friendId,
    today: dayKey(),
  });
  if (error) return { ok: false, error: isNetwork(error.message) ? "network" : "unknown" };
  const row = Array.isArray(data) ? (data[0] as Record<string, unknown> | undefined) : undefined;
  const milestone = typeof row?.milestone === "number" ? row.milestone : 0;
  const rawXp = typeof row?.xp === "number" ? row.xp : 0;
  const awarded = rawXp > 0 ? await awardSocialXp(rawXp, "sharedStreaks") : false;
  const xp = awarded ? rawXp : 0;
  void refreshSocial();
  return { ok: true, milestone, xp };
}
