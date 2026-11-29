import AsyncStorage from "@react-native-async-storage/async-storage";
import { useCallback, useEffect, useRef } from "react";
import { AppState } from "react-native";

import { isPlusCostumeId } from "@/constants/luaSprites";
import { useAccount } from "@/lib/account";
import { clearPlusCostumeIfEquipped, useAchievements } from "@/lib/achievementsStore";
import { showAppNotice } from "@/lib/appAlert";
import { useMyLook } from "@/lib/avatarLook";
import { startBilling, useBilling } from "@/lib/billing";
import { claimIncomingCheers } from "@/lib/cheers";
import { configureCloudSync, triggerCloudSyncIfDue } from "@/lib/cloudSync";
import { claimIncomingCoopBonuses, refreshCoop } from "@/lib/coop";
import { getDayHistory, startDayHistory, type DayRecord } from "@/lib/dayHistory";
import { refreshFriends } from "@/lib/friends";
import { useGameStatsSelector } from "@/lib/gameStats";
import i18n from "@/lib/i18n";
import { setMonitoringUser } from "@/lib/monitoring";
import { startPushNotifications, usePushNotificationNavigation } from "@/lib/pushNotifications";
import { clearRestModeOnSubscriptionEnd, useRestMode } from "@/lib/restMode";
import { useScheduleLoaded } from "@/lib/scheduleStore";
import { refreshSocial } from "@/lib/social";
import { supabase } from "@/lib/supabase";
import { useTodayRecord } from "@/lib/todayRecord";
import { useStatsXp, useXpLoaded } from "@/lib/xp";

/**
 * While the user is signed in, copies what friends will see to the server:
 * their XP, streak and Lua's outfit on the profile, and one stats row per day.
 * The phone stays the source of truth; nothing comes back down.
 *
 * Today's row changes with every few steps, so changes are sent at most once
 * every few seconds, always with the newest numbers. Finished days are sent
 * once: the last day sent is remembered per account, and only newer days go up.
 */

/** At most one send per this long for each kind of update (flushes immediately on background). */
const SEND_INTERVAL_MS = 30_000;
/** Rows per upsert when catching up on past days. */
const BATCH_SIZE = 200;

const syncedThroughKey = (userId: string) => `statsSyncedThrough:${userId}`;

function statsRow(userId: string, record: DayRecord) {
  return {
    user_id: userId,
    day: record.day,
    goals_done: record.goals.filter((g) => g.completed).length,
    goals_total: record.goals.length,
    steps: Math.round(record.steps),
    meters: record.meters,
    work_hours: record.workHours,
  };
}

/** Sends finished days newer than the last one sent from this phone. */
async function syncPastDays(userId: string, today: string): Promise<void> {
  if (!supabase) return;
  await startDayHistory();
  const syncedThrough = (await AsyncStorage.getItem(syncedThroughKey(userId))) ?? "";
  const days = Object.values(getDayHistory())
    .filter((r) => !r.sample && r.day > syncedThrough && r.day < today)
    .sort((a, b) => a.day.localeCompare(b.day));
  for (let i = 0; i < days.length; i += BATCH_SIZE) {
    const batch = days.slice(i, i + BATCH_SIZE);
    const { error } = await supabase.from("daily_stats").upsert(batch.map((r) => statsRow(userId, r)));
    if (error) return;
    await AsyncStorage.setItem(syncedThroughKey(userId), batch[batch.length - 1].day);
  }
}

/**
 * Queues the newest value and sends it once the interval is up. Walking keeps
 * changing today's numbers, so the timer isn't reset by each change, or it
 * would never fire while the user walks. A value equal to the last one sent is
 * skipped; a failed send is retried with the next change.
 */
function makeSender<T>(send: (payload: T) => Promise<boolean>) {
  let sentKey: string | null = null;
  let latest: { key: string; payload: T } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const dispatch = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    const next = latest;
    latest = null;
    if (!next) return;
    void send(next.payload)
      .then((ok) => {
        if (ok) sentKey = next.key;
      })
      .catch(() => {});
  };

  const queue = (key: string, payload: T) => {
    latest = key === sentKey ? null : { key, payload };
    if (!latest || timer) return;
    timer = setTimeout(dispatch, SEND_INTERVAL_MS);
  };

  queue.flush = dispatch;
  return queue;
}

type ProfilePayload = { userId: string; xp: number; streak: number; health_ratio: number; look: object };

const queueProfile = makeSender<ProfilePayload>(async ({ userId, ...fields }) => {
  if (!supabase) return false;
  const { error } = await supabase.from("profiles").update(fields).eq("id", userId);
  return !error;
});

const queueToday = makeSender<ReturnType<typeof statsRow>>(async (row) => {
  if (!supabase) return false;
  const { error } = await supabase.from("daily_stats").upsert(row);
  return !error;
});

/** Minimum interval between automatic cheer claim checks. */
const CHEER_CHECK_COOLDOWN_MS = 15_000;

export function AccountSync() {
  const { status, userId } = useAccount();
  const billing = useBilling();
  const achievements = useAchievements();
  const restMode = useRestMode();
  const xpLoaded = useXpLoaded();
  const scheduleLoaded = useScheduleLoaded();
  const xp = useStatsXp();
  const look = useMyLook();
  const streak = useGameStatsSelector((s) => s.goalStreak);
  const healthRatio = useGameStatsSelector((s) => s.healthRatio);
  const today = useTodayRecord();
  const lastCheerCheckRef = useRef(0);

  const onOpenFriendsFromPush = useCallback(() => {
    void refreshFriends();
    void refreshCoop();
    void refreshSocial();
  }, []);

  useEffect(() => {
    startPushNotifications();
    startBilling();
  }, []);

  // Automatically remove any Luarly+ exclusive costume and exit Rest Mode once
  // billing confirms the subscription is no longer active.
  useEffect(() => {
    const billingResolved =
      billing.status === "ready" ||
      billing.status === "unconfigured" ||
      billing.status === "unavailable" ||
      billing.devPreviewPlus !== null;
    if (!billingResolved) return;
    if (achievements.hydrated && !billing.isPlus && isPlusCostumeId(achievements.costume)) {
      clearPlusCostumeIfEquipped();
    }
    if (restMode.hydrated && !billing.isPlus && (restMode.active || restMode.deactivatedDay)) {
      clearRestModeOnSubscriptionEnd();
    }
  }, [
    billing.status,
    billing.isPlus,
    billing.devPreviewPlus,
    achievements.hydrated,
    achievements.costume,
    restMode.hydrated,
    restMode.active,
    restMode.deactivatedDay,
  ]);

  useEffect(() => {
    setMonitoringUser(status === "signedIn" ? userId : null);
  }, [status, userId]);

  usePushNotificationNavigation(onOpenFriendsFromPush);

  // Nothing is sent until the phone's own data has loaded, so zeros never overwrite real numbers.
  const ready = status === "signedIn" && userId !== null && xpLoaded && scheduleLoaded;
  const activeUser = ready ? userId : null;

  // Keep Luarly+ Cloud Backup & Multi-Device Sync aligned with auth and entitlement state.
  // Never deletes or touches local data when signed out or when Luarly+ expires.
  useEffect(() => {
    const billingResolved =
      billing.status === "ready" ||
      billing.status === "unconfigured" ||
      billing.status === "unavailable" ||
      billing.devPreviewPlus !== null;
    if (!billingResolved) return;
    configureCloudSync({
      userId: activeUser,
      isPlus: billing.isPlus,
      liveIsPlus: billing.liveIsPlus,
      devPreviewPlus: billing.devPreviewPlus,
    });
  }, [
    activeUser,
    billing.status,
    billing.isPlus,
    billing.liveIsPlus,
    billing.devPreviewPlus,
  ]);

  const checkIncomingCheers = useCallback(() => {
    if (!activeUser) return;
    const now = Date.now();
    if (now - lastCheerCheckRef.current < CHEER_CHECK_COOLDOWN_MS) return;
    lastCheerCheckRef.current = now;
    void claimIncomingCoopBonuses();
    void refreshSocial();
    void claimIncomingCheers().then((result) => {
      if (!result || result.count === 0) return;
      const who =
        result.senderNames.length === 1
          ? result.senderNames[0]
          : result.senderNames.length > 1
            ? i18n.t("cheers.receivedManySenders", {
                first: result.senderNames[0],
                others: result.senderNames.length - 1,
              })
            : i18n.t("cheers.receivedSomeone");
      let message: string;
      if (result.healthPercentGained > 0 && result.xpGained > 0) {
        message = i18n.t("cheers.receivedBoth", {
          name: who,
          health: result.healthPercentGained,
          xp: result.xpGained,
        });
      } else if (result.healthPercentGained > 0) {
        message = i18n.t("cheers.receivedHealth", { name: who, health: result.healthPercentGained });
      } else if (result.xpGained > 0) {
        message = i18n.t("cheers.receivedXp", { name: who, xp: result.xpGained });
      } else {
        message = i18n.t("restMode.cheerReceivedNoXp", { name: who });
      }
      showAppNotice(
        {
          icon: "heart",
          tone: "primary",
          title: i18n.t("cheers.receivedTitle", { count: result.count }),
          message,
        },
        i18n.t("common.ok"),
      );
    });
  }, [activeUser]);

  useEffect(() => {
    if (!activeUser) return;
    checkIncomingCheers();
    const sub = AppState.addEventListener("change", (next) => {
      if (next === "active") {
        checkIncomingCheers();
        triggerCloudSyncIfDue();
      } else {
        queueProfile.flush();
        queueToday.flush();
      }
    });
    return () => sub.remove();
  }, [activeUser, checkIncomingCheers]);

  useEffect(() => {
    if (!activeUser) return;
    void syncPastDays(activeUser, today.day).catch(() => {});
  }, [activeUser, today.day]);

  useEffect(() => {
    if (!activeUser) return;
    const clampedHealth = Math.round(Math.min(1, Math.max(0, healthRatio)) * 1000) / 1000;
    const payload = {
      userId: activeUser,
      xp: Math.max(0, Math.round(xp)),
      streak,
      health_ratio: clampedHealth,
      look,
    };
    queueProfile(JSON.stringify(payload), payload);
  }, [activeUser, xp, streak, healthRatio, look]);

  useEffect(() => {
    if (!activeUser) return;
    const row = statsRow(activeUser, today);
    queueToday(JSON.stringify(row), row);
  }, [activeUser, today]);

  return null;
}
