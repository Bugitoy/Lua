import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useAccount } from "@/lib/account";
import { parseLook, useMyLook, type AvatarLook } from "@/lib/avatarLook";
import { useIsPlus } from "@/lib/billing";
import { weekStart } from "@/lib/calendarGrid";
import { useDayHistory } from "@/lib/dayHistory";
import { useFriends } from "@/lib/friends";
import { formatHours } from "@/lib/formatters";
import { useGameStatsSelector } from "@/lib/gameStats";
import { supabase } from "@/lib/supabase";
import { useTodayRecord } from "@/lib/todayRecord";

/**
 * The friends leaderboard: ranks the signed-in user alongside their accepted
 * friends using real synced `daily_stats` for today, this week (Mon–today),
 * or this month (1st–today).
 */

export type LeaderboardSortKey = "goals" | "distance" | "study";
export type LeaderboardPeriod = "today" | "week" | "month";

export const LEADERBOARD_SORT_KEYS: LeaderboardSortKey[] = ["goals", "distance", "study"];
export const LEADERBOARD_PERIODS: LeaderboardPeriod[] = ["today", "week", "month"];

export type LeaderEntry = {
  id: string;
  name: string;
  /** Username without `@` for friends; empty for the local "You" row. */
  username: string;
  look: AvatarLook;
  goalsDone: number;
  goalsTotal: number;
  distanceMiles: number;
  hoursStudied: number;
  streak: number;
  isPlus?: boolean;
};

export type LeaderboardStatus = "signedOut" | "loading" | "ready" | "error";

export type FriendsLeaderboardState = {
  status: LeaderboardStatus;
  friends: LeaderEntry[];
  refresh: () => Promise<void>;
};

const MILES_PER_METER = 0.000621371;
const round1 = (n: number) => Math.round(n * 10) / 10;

/** Local YYYY-MM-DD bounds (inclusive) for a leaderboard period. */
export function periodRange(period: LeaderboardPeriod, today: string): { since: string; through: string } {
  if (period === "today") return { since: today, through: today };
  if (period === "week") return { since: weekStart(today), through: today };
  return { since: `${today.slice(0, 7)}-01`, through: today };
}

function toLeaderEntry(row: Record<string, unknown>): LeaderEntry {
  const username = String(row.username ?? "");
  const meters = typeof row.meters === "number" ? row.meters : 0;
  const workHours = typeof row.work_hours === "number" ? row.work_hours : 0;
  return {
    id: String(row.id),
    name: String(row.display_name || username),
    username,
    look: parseLook(row.look),
    goalsDone: typeof row.goals_done === "number" ? row.goals_done : 0,
    goalsTotal: typeof row.goals_total === "number" ? row.goals_total : 0,
    distanceMiles: round1(meters * MILES_PER_METER),
    hoursStudied: round1(workHours),
    streak: typeof row.streak === "number" ? row.streak : 0,
    isPlus: row.is_plus === true,
  };
}

/** In-memory cache per `<userId>|<since>|<through>` so switching periods feels instant. */
const boardCache = new Map<string, LeaderEntry[]>();

/** Loads the signed-in user's friends and their stats for `period` from Supabase. */
export function useFriendsLeaderboard(period: LeaderboardPeriod): FriendsLeaderboardState {
  const { status: accountStatus, userId } = useAccount();
  const { connections } = useFriends();
  const today = useTodayRecord().day;
  const signedIn = accountStatus === "signedIn" && userId !== null && supabase !== null;

  const { since, through } = useMemo(() => periodRange(period, today), [period, today]);
  const cacheKey = signedIn ? `${userId}|${since}|${through}` : "";

  // Changes whenever a friend is added or removed so the board reloads automatically.
  const friendIdsKey = useMemo(
    () =>
      connections
        .filter((c) => c.relation === "friend")
        .map((c) => c.id)
        .sort()
        .join(","),
    [connections],
  );

  const [state, setState] = useState<{ status: LeaderboardStatus; friends: LeaderEntry[] }>(() => {
    if (!signedIn) return { status: "signedOut", friends: [] };
    const cached = boardCache.get(cacheKey);
    return cached ? { status: "ready", friends: cached } : { status: "loading", friends: [] };
  });

  const generationRef = useRef(0);

  const load = useCallback(async () => {
    const gen = ++generationRef.current;
    if (!signedIn || !supabase) {
      setState({ status: "signedOut", friends: [] });
      return;
    }

    const cached = boardCache.get(cacheKey);
    setState((prev) =>
      cached
        ? { status: "ready", friends: cached }
        : prev.friends.length > 0 && prev.status === "ready"
          ? prev
          : { status: "loading", friends: [] },
    );

    const { data, error } = await supabase.rpc("friends_leaderboard", {
      since_day: since,
      through_day: through,
    });
    if (gen !== generationRef.current) return;

    if (error || !Array.isArray(data)) {
      setState((prev) => ({
        status: prev.friends.length > 0 ? "ready" : "error",
        friends: prev.friends,
      }));
      return;
    }

    const entries = (data as Record<string, unknown>[]).map(toLeaderEntry);
    boardCache.set(cacheKey, entries);
    setState({ status: "ready", friends: entries });
  }, [signedIn, cacheKey, since, through]);

  useEffect(() => {
    void load();
  }, [load, friendIdsKey]);

  return { status: state.status, friends: state.friends, refresh: load };
}

function score(e: LeaderEntry, key: LeaderboardSortKey): number {
  if (key === "goals") return e.goalsTotal > 0 ? e.goalsDone / e.goalsTotal + e.goalsDone / 10_000 : 0;
  if (key === "distance") return e.distanceMiles;
  return e.hoursStudied;
}

export type RankedBoard = {
  /** The friends, best first. */
  players: { entry: LeaderEntry; rank: number }[];
  myRank: number;
};

/** Ranks real friends and the player (`me`) together. */
export function rankLeaderboard(
  friends: readonly LeaderEntry[],
  key: LeaderboardSortKey,
  me: LeaderEntry,
): RankedBoard {
  const ranked = [...friends, me].sort((a, b) => {
    const diff = score(b, key) - score(a, key);
    if (diff !== 0) return diff;
    if (b.streak !== a.streak) return b.streak - a.streak;
    return a.name.localeCompare(b.name);
  });
  return {
    players: ranked.flatMap((entry, i) => (entry.id === me.id ? [] : [{ entry, rank: i + 1 }])),
    myRank: ranked.findIndex((e) => e.id === me.id) + 1,
  };
}

/** The player's own row, summed from real local history + today's live record for `period`. */
export function useMyLeaderEntry(period: LeaderboardPeriod): LeaderEntry {
  const { t } = useTranslation();
  const today = useTodayRecord();
  const history = useDayHistory();
  const streak = useGameStatsSelector((s) => s.goalStreak);
  const look = useMyLook();
  const isPlus = useIsPlus();
  const name = t("common.you");

  return useMemo(() => {
    const { since, through } = periodRange(period, today.day);
    let goalsDone = 0;
    let goalsTotal = 0;
    let meters = 0;
    let workHours = 0;

    if (today.day >= since && today.day <= through) {
      goalsDone += today.goals.filter((g) => g.completed).length;
      goalsTotal += today.goals.length;
      meters += today.meters;
      workHours += today.workHours;
    }

    for (const record of Object.values(history)) {
      if (record.sample || record.day === today.day) continue;
      if (record.day < since || record.day > through) continue;
      goalsDone += record.goals.filter((g) => g.completed).length;
      goalsTotal += record.goals.length;
      meters += record.meters;
      workHours += record.workHours;
    }

    return {
      id: "me",
      name,
      username: "",
      look,
      goalsDone,
      goalsTotal,
      distanceMiles: round1(meters * MILES_PER_METER),
      hoursStudied: round1(workHours),
      streak,
      isPlus,
    };
  }, [period, today, history, streak, look, name, isPlus]);
}

/** Formats an entry's number for what the board is ranked by: "9/10", "5.8 mi" or "3h 30m". */
export function useLeaderValue(): (entry: LeaderEntry, key: LeaderboardSortKey) => string {
  const { t } = useTranslation();
  return (entry, key) => {
    if (key === "goals") return t("stats.summary.goalsValue", { done: entry.goalsDone, total: entry.goalsTotal });
    if (key === "distance") return t("stats.summary.distanceValue", { distance: entry.distanceMiles });
    return formatHours(entry.hoursStudied);
  };
}

export function isLeaderboardSortKey(value: unknown): value is LeaderboardSortKey {
  return typeof value === "string" && (LEADERBOARD_SORT_KEYS as string[]).includes(value);
}

export function isLeaderboardPeriod(value: unknown): value is LeaderboardPeriod {
  return typeof value === "string" && (LEADERBOARD_PERIODS as string[]).includes(value);
}
