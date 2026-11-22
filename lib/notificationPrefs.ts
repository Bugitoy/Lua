import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";
import { useSyncExternalStore } from "react";

/**
 * The notification settings screen's choices.
 *
 * - The main switch: whether Lua may send its own notifications at all. Until
 *   the user touches it, it follows the phone's notification permission, so a
 *   user who allowed notifications gets them without hunting for the switch.
 * - One switch per kind of notification, all on by default.
 * - Screen-off tracking. Android requires a "Lua is tracking your walk" notice
 *   while it runs, so turning it off is how that notice goes away; distance and
 *   goal arrivals then only count while Lua is open.
 */

export const NOTIFICATIONS_ENABLED_KEY = "notificationsEnabled";
const PREFS_KEY = "notificationPrefs";

export type NotificationKind =
  | "checkIns"
  | "eveningReminder"
  | "friendRequests"
  | "friendAccepted"
  | "cheers"
  | "challenges"
  | "sharedStreaks"
  | "coopGoals";

export type NotificationPrefs = Record<NotificationKind, boolean> & {
  screenOffTracking: boolean;
};

const DEFAULT_PREFS: NotificationPrefs = {
  checkIns: true,
  eveningReminder: true,
  friendRequests: true,
  friendAccepted: true,
  cheers: true,
  challenges: true,
  sharedStreaks: true,
  coopGoals: true,
  screenOffTracking: true,
};

let prefs: NotificationPrefs = DEFAULT_PREFS;
let loaded = false;
let loadPromise: Promise<NotificationPrefs> | null = null;
const listeners = new Set<() => void>();

function sanitize(raw: unknown): NotificationPrefs {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const flag = (key: keyof NotificationPrefs) => (typeof r[key] === "boolean" ? (r[key] as boolean) : DEFAULT_PREFS[key]);
  return {
    checkIns: flag("checkIns"),
    eveningReminder: flag("eveningReminder"),
    friendRequests: flag("friendRequests"),
    friendAccepted: flag("friendAccepted"),
    cheers: flag("cheers"),
    challenges: flag("challenges"),
    sharedStreaks: flag("sharedStreaks"),
    coopGoals: flag("coopGoals"),
    screenOffTracking: flag("screenOffTracking"),
  };
}

/** The saved settings, loaded once. Safe to call from background tasks before the app has started. */
export function loadNotificationPrefs(): Promise<NotificationPrefs> {
  if (!loadPromise) {
    loadPromise = (async () => {
      try {
        const stored = await AsyncStorage.getItem(PREFS_KEY);
        if (stored) prefs = sanitize(JSON.parse(stored));
      } catch {
        // Keep the defaults.
      }
      loaded = true;
      listeners.forEach((l) => l());
      return prefs;
    })();
  }
  return loadPromise;
}

export async function setNotificationPref(key: keyof NotificationPrefs, value: boolean): Promise<void> {
  await loadNotificationPrefs();
  prefs = { ...prefs, [key]: value };
  listeners.forEach((l) => l());
  await AsyncStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  void loadNotificationPrefs();
  return () => {
    listeners.delete(listener);
  };
}

export function useNotificationPrefs(): NotificationPrefs {
  return useSyncExternalStore(subscribe, () => prefs);
}

/** False until the saved settings have loaded; until then the switches read as their defaults. */
export function useNotificationPrefsLoaded(): boolean {
  return useSyncExternalStore(subscribe, () => loaded);
}

/** The user's choice on the main switch, or null if they never changed it. */
export async function getNotificationChoice(): Promise<boolean | null> {
  try {
    const stored = await AsyncStorage.getItem(NOTIFICATIONS_ENABLED_KEY);
    return stored === null ? null : stored === "true";
  } catch {
    return null;
  }
}

export async function setNotificationChoice(enabled: boolean): Promise<void> {
  await AsyncStorage.setItem(NOTIFICATIONS_ENABLED_KEY, enabled ? "true" : "false");
}

/**
 * True when the main switch isn't off and the phone lets Lua post
 * notifications, and, given a `kind`, that kind's switch is on too.
 */
export async function notificationsWanted(kind?: NotificationKind): Promise<boolean> {
  if ((await getNotificationChoice()) === false) return false;
  if (kind && !(await loadNotificationPrefs())[kind]) return false;
  try {
    return (await Notifications.getPermissionsAsync()).granted;
  } catch {
    return false;
  }
}

/** Whether Lua may track with the screen off. */
export async function screenOffTrackingAllowed(): Promise<boolean> {
  return (await loadNotificationPrefs()).screenOffTracking;
}
