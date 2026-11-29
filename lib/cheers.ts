import AsyncStorage from "@react-native-async-storage/async-storage";

import { getAccount } from "@/lib/account";
import { parseLook, type AvatarLook } from "@/lib/avatarLook";
import { saveDailyProgress, startDailyProgress } from "@/lib/dailyProgress";
import { dayKey } from "@/lib/dayKey";
import { getGameStats, updateGameStats } from "@/lib/gameStats";
import { notifyCheer } from "@/lib/pushNotifications";
import { isRestModeActive } from "@/lib/restMode";
import { supabase } from "@/lib/supabase";
import { awardSocialXp } from "@/lib/xpLedger";

/**
 * Friend comparison card data and daily Cheers:
 * - Each user can cheer a friend once per day.
 * - Receiving a cheer heals Lua by +5% health (capped at +15% per day).
 * - If Lua is already at full health (or today's health cap is reached),
 *   each cheer grants +5 bonus XP instead so no cheer ever feels wasted.
 */

export const CHEER_HEALTH_PER_HEART = 0.05;
export const CHEER_MAX_HEALTH_PER_DAY = 0.15;
export const CHEER_FALLBACK_XP = 5;
/** Below this ratio, friends see a subtle "needs cheer" heart cue. */
export const NEEDS_CHEER_THRESHOLD = 0.75;

const DAILY_HEAL_KEY = "cheerDailyHeal";
const MILES_PER_METER = 0.000621371;
const round1 = (n: number) => Math.round(n * 10) / 10;

/** Level derived from lifetime XP (Level 1 at 0–499 XP, +1 every 500 XP). */
export function levelForXp(xp: number): number {
  return Math.floor(Math.max(0, xp) / 500) + 1;
}

export type FriendCardData = {
  id: string;
  username: string;
  displayName: string;
  look: AvatarLook;
  xp: number;
  streak: number;
  healthRatio: number;
  challengeWins: number;
  isPlus?: boolean;
  todayGoalsDone: number;
  todayGoalsTotal: number;
  todaySteps: number;
  todayDistanceMiles: number;
  todayWorkHours: number;
  cheeredToday: boolean;
  cheersReceivedToday: number;
};

export type CheerSendStatus = "sent" | "already_cheered" | "not_friends";
export type CheerResult =
  | { ok: true; status: CheerSendStatus }
  | { ok: false; error: "notSignedIn" | "network" | "unknown" };

export type ClaimedCheersResult = {
  count: number;
  senderNames: string[];
  /** Percentage points of health gained (0–15). */
  healthPercentGained: number;
  xpGained: number;
};

function isNetwork(message: string | undefined): boolean {
  return !!message && /network request failed|failed to fetch|fetch failed/i.test(message);
}

/** In-memory cache per `<userId>|<friendId>|<today>` so opening a friend card feels instant. */
const cardCache = new Map<string, FriendCardData>();

function cacheKeyFor(friendId: string, today: string): string | null {
  const { status, userId } = getAccount();
  return status === "signedIn" && userId ? `${userId}|${friendId}|${today}` : null;
}

/** Returns the last fetched friend card for today, if any. */
export function getCachedFriendCard(friendId: string, today = dayKey()): FriendCardData | null {
  const key = cacheKeyFor(friendId, today);
  return key ? (cardCache.get(key) ?? null) : null;
}

/** Updates the cached friend card in place (e.g. right after sending a cheer). */
export function updateCachedFriendCard(
  friendId: string,
  updater: (prev: FriendCardData) => FriendCardData,
  today = dayKey(),
): void {
  const key = cacheKeyFor(friendId, today);
  if (!key) return;
  const existing = cardCache.get(key);
  if (existing) cardCache.set(key, updater(existing));
}

/** Loads full side-by-side comparison details for an accepted friend. */
export async function fetchFriendCard(
  friendId: string,
  today = dayKey(),
): Promise<{ ok: true; card: FriendCardData | null } | { ok: false; error: "notSignedIn" | "network" | "unknown" }> {
  const key = cacheKeyFor(friendId, today);
  if (!supabase || !key) return { ok: false, error: "notSignedIn" };
  const { data, error } = await supabase.rpc("get_friend_card", { target: friendId, today });
  if (error) return { ok: false, error: isNetwork(error.message) ? "network" : "unknown" };
  const row = Array.isArray(data) ? (data[0] as Record<string, unknown> | undefined) : undefined;
  if (!row) return { ok: true, card: null };
  const username = String(row.username ?? "");
  const meters = typeof row.today_meters === "number" ? row.today_meters : 0;
  const workHours = typeof row.today_work_hours === "number" ? row.today_work_hours : 0;
  const rawHealth = typeof row.health_ratio === "number" ? row.health_ratio : 1;
  const card: FriendCardData = {
    id: String(row.id),
    username,
    displayName: String(row.display_name || username),
    look: parseLook(row.look),
    xp: typeof row.xp === "number" ? row.xp : 0,
    streak: typeof row.streak === "number" ? row.streak : 0,
    healthRatio: Math.min(1, Math.max(0, rawHealth)),
    challengeWins: typeof row.challenge_wins === "number" ? row.challenge_wins : 0,
    isPlus: row.is_plus === true,
    todayGoalsDone: typeof row.today_goals_done === "number" ? row.today_goals_done : 0,
    todayGoalsTotal: typeof row.today_goals_total === "number" ? row.today_goals_total : 0,
    todaySteps: typeof row.today_steps === "number" ? row.today_steps : 0,
    todayDistanceMiles: round1(meters * MILES_PER_METER),
    todayWorkHours: round1(workHours),
    cheeredToday: row.cheered_today === true,
    cheersReceivedToday: typeof row.cheers_received_today === "number" ? row.cheers_received_today : 0,
  };
  cardCache.set(key, card);
  return { ok: true, card };
}

/** Sends a daily cheer heart to a friend and fires a push notification on success. */
export async function sendCheer(friendId: string, today = dayKey()): Promise<CheerResult> {
  if (!supabase || getAccount().status !== "signedIn") return { ok: false, error: "notSignedIn" };
  const { data, error } = await supabase.rpc("send_cheer", { target: friendId, today });
  if (error) return { ok: false, error: isNetwork(error.message) ? "network" : "unknown" };
  const status: CheerSendStatus =
    data === "sent" || data === "already_cheered" || data === "not_friends" ? data : "not_friends";
  if (status === "sent") {
    updateCachedFriendCard(
      friendId,
      (prev) => ({ ...prev, cheeredToday: true, cheersReceivedToday: prev.cheersReceivedToday + 1 }),
      today,
    );
    void notifyCheer(friendId);
  } else if (status === "already_cheered") {
    updateCachedFriendCard(friendId, (prev) => ({ ...prev, cheeredToday: true }), today);
  }
  return { ok: true, status };
}

type SavedDailyHeal = { day: string; healed: number };

async function readDailyHeal(today: string): Promise<number> {
  try {
    const raw = await AsyncStorage.getItem(DAILY_HEAL_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as Partial<SavedDailyHeal>;
    if (parsed.day === today && typeof parsed.healed === "number" && Number.isFinite(parsed.healed)) {
      return Math.max(0, parsed.healed);
    }
  } catch {
    // Ignore storage read errors.
  }
  return 0;
}

async function writeDailyHeal(today: string, healed: number): Promise<void> {
  try {
    await AsyncStorage.setItem(DAILY_HEAL_KEY, JSON.stringify({ day: today, healed }));
  } catch {
    // Ignore storage write errors.
  }
}

let claiming = false;

/**
 * Claims any unclaimed cheers waiting on the server, heals Lua (up to +15%/day),
 * and awards +5 XP per cheer when Lua is already at full health or today's cap.
 */
export async function claimIncomingCheers(): Promise<ClaimedCheersResult | null> {
  if (claiming || !supabase || getAccount().status !== "signedIn") return null;
  claiming = true;
  try {
    const { data, error } = await supabase.rpc("claim_incoming_cheers");
    if (error || !Array.isArray(data) || data.length === 0) return null;

    const rows = data as Record<string, unknown>[];
    const senderNames = Array.from(
      new Set(
        rows
          .map((r) => String(r.sender_name || r.sender_username || "").trim())
          .filter(Boolean),
      ),
    );

    await startDailyProgress();
    const today = dayKey();
    let healedToday = await readDailyHeal(today);
    let currentHealth = getGameStats().healthRatio;
    let totalHealthGain = 0;
    let totalXpGain = 0;

    for (let i = 0; i < rows.length; i++) {
      const capLeft = Math.max(0, CHEER_MAX_HEALTH_PER_DAY - healedToday);
      const room = Math.max(0, 1 - currentHealth);
      const gain = Math.min(CHEER_HEALTH_PER_HEART, capLeft, room);
      if (gain >= 0.005) {
        currentHealth = Math.min(1, currentHealth + gain);
        healedToday += gain;
        totalHealthGain += gain;
      } else if (!isRestModeActive()) {
        totalXpGain += CHEER_FALLBACK_XP;
      }
    }

    if (totalHealthGain > 0) {
      updateGameStats({ healthRatio: currentHealth });
      saveDailyProgress();
      await writeDailyHeal(today, healedToday);
    }
    if (totalXpGain > 0) {
      await awardSocialXp(totalXpGain, "cheers");
    }

    return {
      count: rows.length,
      senderNames,
      healthPercentGained: Math.round(totalHealthGain * 100),
      xpGained: totalXpGain,
    };
  } catch {
    return null;
  } finally {
    claiming = false;
  }
}
