import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { router } from "expo-router";
import { useEffect } from "react";
import { AppState, Platform } from "react-native";

import { getAccount, registerBeforeSignOut, subscribeAccount } from "@/lib/account";
import i18n from "@/lib/i18n";
import { loadNotificationPrefs, notificationsWanted } from "@/lib/notificationPrefs";
import { supabase } from "@/lib/supabase";

/**
 * Remote push notifications sent via the `send-push` Supabase Edge Function
 * and the Expo Push API (FCM on Android, APNs on iOS).
 *
 * - Registers this phone's Expo push token on the server while signed in and
 *   notifications are allowed, and removes it on sign-out or when switched off.
 * - Copies the user's social notification switches to `notification_settings`
 *   so the server honours them before delivering a push.
 * - Exposes helpers for all five social notification kinds (friend requests,
 *   accepted requests, cheers, challenges, and shared streak warnings).
 */

export const SOCIAL_CHANNEL_ID = "social";
const LAST_TOKEN_KEY = "lastRegisteredPushToken";

export type PushKind =
  | "friend_request"
  | "friend_accepted"
  | "cheer"
  | "challenge"
  | "shared_streak_warning"
  | "shared_streak_freeze"
  | "pin_reaction"
  | "coop_invite"
  | "coop_bonus";

export type ChallengeEvent = "invited" | "accepted" | "completed" | "won";
export type CoopEvent = "invited" | "accepted";

const REMOTE_PUSH_KINDS = new Set<string>([
  "friend_request",
  "friend_accepted",
  "cheer",
  "challenge",
  "shared_streak_warning",
  "shared_streak_freeze",
  "pin_reaction",
  "coop_invite",
  "coop_bonus",
]);

/** True when a notification payload belongs to one of Lua's server push types. */
export function isRemotePushKind(kind: unknown): kind is PushKind {
  return typeof kind === "string" && REMOTE_PUSH_KINDS.has(kind);
}

function getEasProjectId(): string | null {
  const extra = Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined;
  const fromConfig = extra?.eas?.projectId?.trim();
  const fromEas = Constants.easConfig?.projectId?.trim();
  const fromEnv = process.env.EXPO_PUBLIC_EAS_PROJECT_ID?.trim();
  return fromConfig || fromEas || fromEnv || null;
}

async function ensureSocialChannel(): Promise<void> {
  if (Platform.OS !== "android") return;
  await Notifications.setNotificationChannelAsync(SOCIAL_CHANNEL_ID, {
    name: i18n.t("push.channelName"),
    importance: Notifications.AndroidImportance.HIGH,
    sound: "default",
  }).catch(() => {});
}

// ─── Token & preference sync ─────────────────────────────────────────────────

let started = false;
let currentToken: string | null = null;
/** "<userId>|<token>|<locale>" of the last successful server registration. */
let lastRegisteredKey: string | null = null;
/** "<userId>|<serialized settings>" of the last successful settings sync. */
let lastSettingsKey: string | null = null;

/** Serializes registration/unregistration steps so toggles cannot race. */
let syncQueue: Promise<void> = Promise.resolve();
function enqueue(step: () => Promise<void>): Promise<void> {
  const next = syncQueue.then(step).catch(() => {});
  syncQueue = next;
  return next;
}

async function loadSavedToken(): Promise<string | null> {
  if (currentToken) return currentToken;
  try {
    currentToken = await AsyncStorage.getItem(LAST_TOKEN_KEY);
  } catch {
    currentToken = null;
  }
  return currentToken;
}

async function removeTokenFromServer(): Promise<void> {
  if (!supabase) return;
  const token = await loadSavedToken();
  lastRegisteredKey = null;
  if (!token) return;
  const { error } = await supabase.rpc("unregister_push_token", { p_token: token });
  if (!error) {
    currentToken = null;
    await AsyncStorage.removeItem(LAST_TOKEN_KEY).catch(() => {});
  }
}

async function syncSettingsNow(userId: string, enabled: boolean): Promise<void> {
  if (!supabase) return;
  const prefs = await loadNotificationPrefs();
  const row = {
    user_id: userId,
    enabled,
    friend_requests: prefs.friendRequests,
    friend_accepted: prefs.friendAccepted,
    cheers: prefs.cheers,
    challenges: prefs.challenges,
    shared_streaks: prefs.sharedStreaks,
    coop_goals: prefs.coopGoals,
  };
  const key = JSON.stringify(row);
  if (key === lastSettingsKey) return;
  const { error } = await supabase
    .from("notification_settings")
    .upsert(row, { onConflict: "user_id" });
  if (!error) lastSettingsKey = key;
}

async function syncTokenAndSettingsNow(): Promise<void> {
  if (!supabase) return;
  const account = getAccount();
  if (account.status !== "signedIn" || !account.userId) {
    lastRegisteredKey = null;
    lastSettingsKey = null;
    return;
  }

  const userId = account.userId;
  const allowed = await notificationsWanted();
  await syncSettingsNow(userId, allowed);

  if (!allowed) {
    await removeTokenFromServer();
    return;
  }

  if (!Device.isDevice || (Platform.OS !== "android" && Platform.OS !== "ios")) return;
  const projectId = getEasProjectId();
  if (!projectId) return;

  await ensureSocialChannel();

  let token: string;
  try {
    const res = await Notifications.getExpoPushTokenAsync({ projectId });
    token = res.data;
  } catch {
    // Missing google-services.json / APNs setup or offline — retry on next foreground/toggle.
    return;
  }

  const locale = i18n.language || "en";
  const regKey = `${userId}|${token}|${locale}`;
  if (regKey === lastRegisteredKey) return;

  const { error } = await supabase.rpc("register_push_token", {
    p_token: token,
    p_platform: Platform.OS,
    p_locale: locale,
  });
  if (!error) {
    currentToken = token;
    lastRegisteredKey = regKey;
    await AsyncStorage.setItem(LAST_TOKEN_KEY, token).catch(() => {});
  }
}

/**
 * Starts keeping this phone's push token and social notification switches in
 * sync with Supabase. Safe to call repeatedly.
 */
export function startPushNotifications(): void {
  if (started) return;
  started = true;

  void ensureSocialChannel();

  // Remove this phone's token while the session is still valid before sign-out.
  registerBeforeSignOut(() => enqueue(removeTokenFromServer));

  const sync = () => {
    void enqueue(syncTokenAndSettingsNow);
  };

  subscribeAccount(sync);
  sync();

  AppState.addEventListener("change", (state) => {
    if (state === "active") sync();
  });

  i18n.on("languageChanged", () => {
    void ensureSocialChannel();
    sync();
  });
}

/** Call after any notification setting changes to sync the server copy and token immediately. */
export function applyPushNotificationSettings(): void {
  void enqueue(syncTokenAndSettingsNow);
}

// ─── Triggering pushes via the `send-push` Edge Function ─────────────────────

type PushPayload =
  | { kind: "friend_request"; recipientId: string }
  | { kind: "friend_request"; friendCode: string }
  | { kind: "friend_accepted"; recipientId: string }
  | { kind: "cheer"; recipientId: string; message?: string }
  | {
      kind: "challenge";
      recipientId: string;
      challengeName?: string;
      challengeEvent?: ChallengeEvent;
    }
  | { kind: "shared_streak_warning"; recipientId: string; streakDays?: number }
  | { kind: "shared_streak_freeze"; recipientId: string; streakDays?: number }
  | {
      kind: "pin_reaction";
      recipientId: string;
      pinId: string;
      reaction: "heart" | "fire" | "clap";
      placeName?: string;
    }
  | {
      kind: "coop_invite";
      recipientId: string;
      coopInviteId: string;
      coopEvent: CoopEvent;
      goalTitle?: string;
      placeName?: string;
    }
  | {
      kind: "coop_bonus";
      recipientId: string;
      placeName?: string;
      walkTogether?: boolean;
      bonusXp?: number;
    };

/** Fire-and-forget call to `send-push`. Never throws or blocks the primary user action. */
export async function triggerPushNotification(payload: PushPayload): Promise<void> {
  if (!supabase) return;
  if (getAccount().status !== "signedIn") return;
  try {
    await supabase.functions.invoke("send-push", {
      method: "POST",
      body: payload,
    });
  } catch {
    // Delivery is best-effort; never disrupt the user action that succeeded.
  }
}

export function notifyFriendRequest(target: { recipientId: string } | { friendCode: string }): Promise<void> {
  return triggerPushNotification({ kind: "friend_request", ...target });
}

export function notifyFriendAccepted(recipientId: string): Promise<void> {
  return triggerPushNotification({ kind: "friend_accepted", recipientId });
}

export function notifyCheer(recipientId: string, message?: string): Promise<void> {
  return triggerPushNotification({ kind: "cheer", recipientId, message });
}

export function notifyChallenge(
  recipientId: string,
  options?: { challengeName?: string; challengeEvent?: ChallengeEvent },
): Promise<void> {
  return triggerPushNotification({ kind: "challenge", recipientId, ...options });
}

export function notifySharedStreakWarning(recipientId: string, streakDays?: number): Promise<void> {
  return triggerPushNotification({ kind: "shared_streak_warning", recipientId, streakDays });
}

export function notifySharedStreakFreeze(recipientId: string, streakDays?: number): Promise<void> {
  return triggerPushNotification({ kind: "shared_streak_freeze", recipientId, streakDays });
}

export function notifyPinReaction(
  recipientId: string,
  options: { pinId: string; reaction: "heart" | "fire" | "clap"; placeName?: string },
): Promise<void> {
  return triggerPushNotification({ kind: "pin_reaction", recipientId, ...options });
}

export function notifyCoopInvite(
  recipientId: string,
  options: { coopInviteId: string; coopEvent: CoopEvent; goalTitle?: string; placeName?: string },
): Promise<void> {
  return triggerPushNotification({ kind: "coop_invite", recipientId, ...options });
}

export function notifyCoopBonus(
  recipientId: string,
  options: { placeName?: string; walkTogether?: boolean; bonusXp?: number },
): Promise<void> {
  return triggerPushNotification({ kind: "coop_bonus", recipientId, ...options });
}

// ─── Tapping a push notification ─────────────────────────────────────────────

const ALLOWED_ROUTES = new Set<string>(["/friends", "/(tabs)", "/(tabs)/schedule", "/(tabs)/profile"]);

/**
 * Routes taps on remote social push notifications (including cold-start taps)
 * to the right screen, and refreshes friends when opening `/friends`.
 */
export function usePushNotificationNavigation(onOpenFriends?: () => void): void {
  const response = Notifications.useLastNotificationResponse();

  useEffect(() => {
    if (!response || response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
    const raw = response.notification.request.content.data;
    if (!raw || typeof raw !== "object") return;
    const data = raw as { kind?: unknown; route?: unknown };
    if (!isRemotePushKind(data.kind)) return;

    const fallback =
      data.kind === "shared_streak_warning" || data.kind === "pin_reaction" || data.kind === "coop_invite"
        ? "/(tabs)/schedule"
        : data.kind === "coop_bonus"
          ? "/(tabs)"
          : "/friends";
    const route = typeof data.route === "string" && ALLOWED_ROUTES.has(data.route) ? data.route : fallback;

    void Notifications.clearLastNotificationResponseAsync();
    if (route === "/friends" || data.kind === "coop_invite") onOpenFriends?.();

    const timer = setTimeout(() => {
      try {
        router.push(route as "/friends" | "/(tabs)" | "/(tabs)/schedule" | "/(tabs)/profile");
      } catch {
        // App still opens normally if navigation isn't ready yet.
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [response, onOpenFriends]);
}
