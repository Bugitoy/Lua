import { useSyncExternalStore } from "react";

import type { FriendArrivalPin, PinReaction, PinReactor } from "@/lib/arrivalPins";
import { randomAvatars, type AvatarLook } from "@/lib/avatarLook";
import type { LatLngPoint } from "@/lib/geo";

const DEV_PIN_PREFIX = "dev-pin-";

let enabled = true;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot() {
  return enabled;
}

export function setDevMapUsersEnabled(next: boolean) {
  if (enabled === next) return;
  enabled = next;
  emit();
}

export function useDevMapUsersEnabled(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function isDevFriendPinId(pinId: string): boolean {
  return pinId.startsWith(DEV_PIN_PREFIX);
}

/**
 * Generates realistic nearby friend arrival pins around `anchor` so the map
 * markers, friend stats card, reactions, and Compare flow can be previewed in dev.
 */
export function buildDevFriendPins(_anchor: LatLngPoint): FriendArrivalPin[] {
  const anchor: LatLngPoint = { latitude: 39.994547, longitude: -83.0053066 };
  const [maya, devon, chloe] = randomAvatars(["dev-maya", "dev-devon", "dev-chloe"]);
  const now = Date.now();
  const minutesAgo = (mins: number) => new Date(now - mins * 60_000).toISOString();

  return [
    {
      id: `${DEV_PIN_PREFIX}maya`,
      userId: "dev-user-maya",
      username: "maya_walks",
      displayName: "Maya",
      look: maya.look,
      xp: 4850,
      streak: 14,
      healthRatio: 0.92,
      challengeWins: 5,
      isPlus: false,
      placeName: "Thompson Library",
      latitude: anchor.latitude + 0.0011,
      longitude: anchor.longitude + 0.0013,
      arrivedAt: minutesAgo(18),
      counts: { heart: 2, fire: 1, clap: 1 },
      myReaction: null,
      reactors: [
        {
          userId: "dev-user-devon",
          username: "devon_k",
          displayName: "Devon",
          look: devon.look,
          isPlus: false,
          reaction: "heart",
          createdAt: minutesAgo(12),
        },
        {
          userId: "dev-user-chloe",
          username: "chloe_runs",
          displayName: "Chloe",
          look: chloe.look,
          isPlus: false,
          reaction: "fire",
          createdAt: minutesAgo(7),
        },
      ],
      todaySteps: 6420,
      todayDistanceMiles: 3.1,
      todayWorkHours: 2.5,
      todayGoalsDone: 3,
      todayGoalsTotal: 4,
    },
    {
      id: `${DEV_PIN_PREFIX}devon`,
      userId: "dev-user-devon",
      username: "devon_k",
      displayName: "Devon",
      look: devon.look,
      xp: 2140,
      streak: 6,
      healthRatio: 0.78,
      challengeWins: 2,
      isPlus: false,
      placeName: "Stauf's Coffee",
      latitude: anchor.latitude - 0.0009,
      longitude: anchor.longitude + 0.0016,
      arrivedAt: minutesAgo(42),
      counts: { heart: 1, fire: 2, clap: 0 },
      myReaction: "fire",
      reactors: [
        {
          userId: "dev-user-maya",
          username: "maya_walks",
          displayName: "Maya",
          look: maya.look,
          isPlus: false,
          reaction: "heart",
          createdAt: minutesAgo(30),
        },
      ],
      todaySteps: 3180,
      todayDistanceMiles: 1.4,
      todayWorkHours: 1.25,
      todayGoalsDone: 2,
      todayGoalsTotal: 3,
    },
    {
      id: `${DEV_PIN_PREFIX}chloe`,
      userId: "dev-user-chloe",
      username: "chloe_runs",
      displayName: "Chloe",
      look: chloe.look,
      xp: 7320,
      streak: 21,
      healthRatio: 1,
      challengeWins: 9,
      isPlus: false,
      placeName: "RPAC Gym",
      latitude: anchor.latitude + 0.0006,
      longitude: anchor.longitude - 0.0015,
      arrivedAt: minutesAgo(6),
      counts: { heart: 0, fire: 3, clap: 2 },
      myReaction: null,
      reactors: [
        {
          userId: "dev-user-maya",
          username: "maya_walks",
          displayName: "Maya",
          look: maya.look,
          isPlus: false,
          reaction: "clap",
          createdAt: minutesAgo(3),
        },
      ],
      todaySteps: 9840,
      todayDistanceMiles: 4.8,
      todayWorkHours: 0.75,
      todayGoalsDone: 4,
      todayGoalsTotal: 4,
    },
  ];
}

/** Toggles a reaction locally on a dev demo friend pin without touching Supabase. */
export function toggleDevPinReaction(
  pins: FriendArrivalPin[],
  pinId: string,
  reaction: PinReaction,
  me: { userId: string; username: string; displayName: string; look: AvatarLook; isPlus: boolean },
): FriendArrivalPin[] {
  return pins.map((pin) => {
    if (pin.id !== pinId) return pin;
    const counts = { ...pin.counts };
    const withoutMe = pin.reactors.filter((r) => r.userId !== me.userId);
    if (pin.myReaction === reaction) {
      counts[reaction] = Math.max(0, counts[reaction] - 1);
      return { ...pin, counts, myReaction: null, reactors: withoutMe };
    }
    if (pin.myReaction) {
      counts[pin.myReaction] = Math.max(0, counts[pin.myReaction] - 1);
    }
    counts[reaction] = counts[reaction] + 1;
    const myReactor: PinReactor = {
      userId: me.userId,
      username: me.username,
      displayName: me.displayName,
      look: me.look,
      isPlus: me.isPlus,
      reaction,
      createdAt: new Date().toISOString(),
    };
    return { ...pin, counts, myReaction: reaction, reactors: [myReactor, ...withoutMe] };
  });
}
