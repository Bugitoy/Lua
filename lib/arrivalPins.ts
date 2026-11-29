import { useCallback, useEffect, useState } from "react";
import { AppState } from "react-native";

import { getAccount, useAccount } from "@/lib/account";
import { parseLook, useMyLook, type AvatarLook } from "@/lib/avatarLook";
import { getBillingState } from "@/lib/billing";
import { checkCoopBonuses } from "@/lib/coop";
import { dayKey } from "@/lib/dayKey";
import { haversineMeters, type LatLngPoint } from "@/lib/geo";
import { HOME_PLACE_ID } from "@/lib/homeAddress";
import { getProfile, loadProfile, useProfile } from "@/lib/profileStore";
import { notifyPinReaction } from "@/lib/pushNotifications";
import type { ScheduledItem } from "@/lib/scheduleStore";
import { supabase } from "@/lib/supabase";
import { COOP_PROXIMITY_RADIUS_METERS } from "@/lib/walkingRules";

/**
 * Friends' arrival pins on the map (#8):
 * - Opt-in only (`friend_settings.share_arrivals = true`, off by default).
 * - Private goals (`item.isPrivate === true`) are never published.
 * - Goals at Home or within 250 m of the user's saved home are never published.
 * - Supports one-tap reactions (heart / fire / clap) with optimistic updates,
 *   reactor lists (hold a reaction to see everyone who reacted), and push
 *   notifications + received reaction badges on the owner's own goals.
 */

export const HOME_PRIVACY_RADIUS_METERS = 75;
const REFRESH_INTERVAL_MS = 60_000;

export type PinReaction = "heart" | "fire" | "clap";

export type PinReactor = {
  userId: string;
  username: string;
  displayName: string;
  look: AvatarLook;
  isPlus: boolean;
  reaction: PinReaction;
  createdAt: string;
};

export type FriendArrivalPin = {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  look: AvatarLook;
  xp: number;
  streak: number;
  healthRatio: number;
  challengeWins: number;
  isPlus: boolean;
  placeName: string;
  latitude: number;
  longitude: number;
  arrivedAt: string;
  counts: Record<PinReaction, number>;
  myReaction: PinReaction | null;
  reactors: PinReactor[];
  todaySteps: number;
  todayDistanceMiles: number;
  todayWorkHours: number;
  todayGoalsDone: number;
  todayGoalsTotal: number;
};

export type MyArrivalPin = {
  id: string;
  goalId: string | null;
  placeName: string;
  latitude: number;
  longitude: number;
  arrivedAt: string;
  counts: Record<PinReaction, number>;
  reactors: PinReactor[];
};

function parseReaction(raw: unknown): PinReaction | null {
  return raw === "heart" || raw === "fire" || raw === "clap" ? raw : null;
}

function parseReactors(raw: unknown): PinReactor[] {
  if (!Array.isArray(raw)) return [];
  const out: PinReactor[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const reaction = parseReaction(r.reaction);
    if (!reaction) continue;
    const username = String(r.username ?? "");
    out.push({
      userId: String(r.user_id ?? ""),
      username,
      displayName: String(r.display_name || username),
      look: parseLook(r.look),
      isPlus: r.is_plus === true,
      reaction,
      createdAt: String(r.created_at ?? ""),
    });
  }
  return out;
}

const METERS_PER_MILE = 1609.344;

function parsePin(row: Record<string, unknown>): FriendArrivalPin {
  const username = String(row.username ?? "");
  const rawHealth = typeof row.health_ratio === "number" ? row.health_ratio : 1;
  const meters = typeof row.today_meters === "number" ? row.today_meters : 0;
  return {
    id: String(row.pin_id),
    userId: String(row.user_id),
    username,
    displayName: String(row.display_name || username),
    look: parseLook(row.look),
    xp: typeof row.xp === "number" ? row.xp : 0,
    streak: typeof row.streak === "number" ? row.streak : 0,
    healthRatio: Math.min(1, Math.max(0, rawHealth)),
    challengeWins: typeof row.challenge_wins === "number" ? row.challenge_wins : 0,
    isPlus: row.is_plus === true,
    placeName: String(row.place_name ?? ""),
    latitude: typeof row.latitude === "number" ? row.latitude : 0,
    longitude: typeof row.longitude === "number" ? row.longitude : 0,
    arrivedAt: String(row.arrived_at ?? ""),
    counts: {
      heart: typeof row.heart_count === "number" ? row.heart_count : 0,
      fire: typeof row.fire_count === "number" ? row.fire_count : 0,
      clap: typeof row.clap_count === "number" ? row.clap_count : 0,
    },
    myReaction: parseReaction(row.my_reaction),
    reactors: parseReactors(row.reactors),
    todaySteps: typeof row.today_steps === "number" ? row.today_steps : 0,
    todayDistanceMiles: Math.round((meters / METERS_PER_MILE) * 100) / 100,
    todayWorkHours: typeof row.today_work_hours === "number" ? row.today_work_hours : 0,
    todayGoalsDone: typeof row.today_goals_done === "number" ? row.today_goals_done : 0,
    todayGoalsTotal: typeof row.today_goals_total === "number" ? row.today_goals_total : 0,
  };
}

function parseMyPin(row: Record<string, unknown>): MyArrivalPin {
  return {
    id: String(row.pin_id),
    goalId: typeof row.goal_id === "string" && row.goal_id.length > 0 ? row.goal_id : null,
    placeName: String(row.place_name ?? ""),
    latitude: typeof row.latitude === "number" ? row.latitude : 0,
    longitude: typeof row.longitude === "number" ? row.longitude : 0,
    arrivedAt: String(row.arrived_at ?? ""),
    counts: {
      heart: typeof row.heart_count === "number" ? row.heart_count : 0,
      fire: typeof row.fire_count === "number" ? row.fire_count : 0,
      clap: typeof row.clap_count === "number" ? row.clap_count : 0,
    },
    reactors: parseReactors(row.reactors),
  };
}

/** Matches one of the current user's published arrival pins to a local goal. */
export function findMyPinForGoal(
  myPins: MyArrivalPin[],
  goal: { id: string; location?: string; title?: string },
): MyArrivalPin | undefined {
  const byId = myPins.find((p) => p.goalId === goal.id);
  if (byId) return byId;
  const label = (goal.location || goal.title || "").trim().toLowerCase();
  if (!label) return undefined;
  return myPins.find((p) => p.placeName.trim().toLowerCase() === label);
}

/**
 * Publishes an arrival pin for a goal the user just reached, enforcing all
 * client-side privacy guardrails (not private, not Home, > 250 m from home).
 * The server additionally enforces `friend_settings.share_arrivals = true`.
 * Once published, runs server-side 100 m / 15-min co-op & walk-together matching.
 */
export async function publishGoalArrival(item: ScheduledItem): Promise<string | null> {
  if (!supabase || getAccount().status !== "signedIn") return null;
  if (item.isPrivate === true) return null;
  if (item.placeId === HOME_PLACE_ID) return null;

  await loadProfile();
  const home = getProfile().home;
  if (home) {
    const distFromHome = haversineMeters(
      { latitude: item.latitude, longitude: item.longitude },
      { latitude: home.latitude, longitude: home.longitude },
    );
    if (distFromHome <= HOME_PRIVACY_RADIUS_METERS) return null;
  }

  try {
    const { data, error } = await supabase.rpc("publish_arrival_pin", {
      p_day: dayKey(),
      p_place_name: item.location || item.title,
      p_latitude: item.latitude,
      p_longitude: item.longitude,
      p_arrived_at: new Date(item.reachedAtMs ?? Date.now()).toISOString(),
      p_goal_id: item.id,
    });
    if (error || typeof data !== "string" || !data) return null;
    void checkCoopBonuses(data);
    return data;
  } catch {
    // Best-effort; never interrupt goal check-in.
    return null;
  }
}

let cachedPins: FriendArrivalPin[] = [];
let cachedDay = "";
let cachedUserId: string | null = null;

/** True when any accepted friend has a cached arrival pin today within `radiusMeters` of `point`. */
export function hasFriendArrivalNear(
  point: LatLngPoint,
  radiusMeters: number = COOP_PROXIMITY_RADIUS_METERS,
): boolean {
  const { status, userId } = getAccount();
  if (status !== "signedIn" || !userId || cachedUserId !== userId || cachedDay !== dayKey()) {
    return false;
  }
  return cachedPins.some(
    (pin) => haversineMeters(point, { latitude: pin.latitude, longitude: pin.longitude }) <= radiusMeters,
  );
}

let cachedMyPins: MyArrivalPin[] = [];
let cachedMyDay = "";
let cachedMyUserId: string | null = null;

/** Keeps today's friend arrival pins fresh while the Map tab is active. */
export function useFriendArrivalPins(active: boolean) {
  const account = useAccount();
  const { profile } = useProfile();
  const myLook = useMyLook();
  const signedIn = account.status === "signedIn" && account.userId !== null && supabase !== null;
  const userId = account.userId;
  const today = dayKey();

  const [pins, setPins] = useState<FriendArrivalPin[]>(() =>
    signedIn && cachedUserId === userId && cachedDay === today ? cachedPins : [],
  );

  const refresh = useCallback(async () => {
    if (!signedIn || !supabase) {
      cachedPins = [];
      cachedUserId = null;
      setPins([]);
      return;
    }
    const day = dayKey();
    const { data, error } = await supabase.rpc("list_friend_arrival_pins", { today: day });
    if (error || !Array.isArray(data)) return;
    const next = (data as Record<string, unknown>[]).map(parsePin);
    cachedPins = next;
    cachedDay = day;
    cachedUserId = userId;
    setPins(next);
  }, [signedIn, userId]);

  useEffect(() => {
    if (!active) return;
    void refresh();
    const interval = setInterval(() => {
      if (AppState.currentState === "active") void refresh();
    }, REFRESH_INTERVAL_MS);
    const sub = AppState.addEventListener("change", (next) => {
      if (next === "active") void refresh();
    });
    return () => {
      clearInterval(interval);
      sub.remove();
    };
  }, [active, refresh]);

  /** Optimistically toggles/sets a one-tap reaction on a friend's arrival pin. */
  const react = useCallback(
    async (pinId: string, reaction: PinReaction) => {
      if (!signedIn || !supabase || !userId) return;

      const myUsername = account.username ?? "";
      const myName = profile.displayName || account.username || "";

      let notifyTarget: { recipientId: string; placeName: string } | null = null;
      setPins((prev) =>
        prev.map((pin) => {
          if (pin.id !== pinId) return pin;
          const counts = { ...pin.counts };
          const withoutMe = pin.reactors.filter((r) => r.userId !== userId);
          if (pin.myReaction === reaction) {
            counts[reaction] = Math.max(0, counts[reaction] - 1);
            return { ...pin, counts, myReaction: null, reactors: withoutMe };
          }
          if (pin.myReaction) {
            counts[pin.myReaction] = Math.max(0, counts[pin.myReaction] - 1);
          }
          counts[reaction] = counts[reaction] + 1;
          notifyTarget = { recipientId: pin.userId, placeName: pin.placeName };
          const nextReactors: PinReactor[] = [
            {
              userId,
              username: myUsername,
              displayName: myName,
              look: myLook,
              isPlus: getBillingState().isPlus,
              reaction,
              createdAt: new Date().toISOString(),
            },
            ...withoutMe,
          ];
          return { ...pin, counts, myReaction: reaction, reactors: nextReactors };
        }),
      );

      const { error } = await supabase.rpc("react_to_arrival_pin", {
        p_pin_id: pinId,
        p_reaction: reaction,
      });
      if (error) {
        void refresh();
        return;
      }
      if (notifyTarget) {
        const target = notifyTarget as { recipientId: string; placeName: string };
        void notifyPinReaction(target.recipientId, {
          pinId,
          reaction,
          placeName: target.placeName,
        });
      }
    },
    [signedIn, userId, account.username, profile.displayName, myLook, refresh],
  );

  return { pins, refresh, react };
}

/** Keeps reactions received on the current user's own arrival pins today fresh. */
export function useMyArrivalPins(active: boolean) {
  const { status, userId } = useAccount();
  const signedIn = status === "signedIn" && userId !== null && supabase !== null;
  const today = dayKey();

  const [pins, setPins] = useState<MyArrivalPin[]>(() =>
    signedIn && cachedMyUserId === userId && cachedMyDay === today ? cachedMyPins : [],
  );

  const refresh = useCallback(async () => {
    if (!signedIn || !supabase) {
      cachedMyPins = [];
      cachedMyUserId = null;
      setPins([]);
      return;
    }
    const day = dayKey();
    const { data, error } = await supabase.rpc("list_my_arrival_pins", { today: day });
    if (error || !Array.isArray(data)) return;
    const next = (data as Record<string, unknown>[]).map(parseMyPin);
    cachedMyPins = next;
    cachedMyDay = day;
    cachedMyUserId = userId;
    setPins(next);
  }, [signedIn, userId]);

  useEffect(() => {
    if (!active) return;
    void refresh();
    const interval = setInterval(() => {
      if (AppState.currentState === "active") void refresh();
    }, REFRESH_INTERVAL_MS);
    const sub = AppState.addEventListener("change", (next) => {
      if (next === "active") void refresh();
    });
    return () => {
      clearInterval(interval);
      sub.remove();
    };
  }, [active, refresh]);

  return { pins, refresh };
}
