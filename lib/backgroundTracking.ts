import * as Location from "expo-location";
import * as Notifications from "expo-notifications";
import * as TaskManager from "expo-task-manager";
import { useEffect } from "react";
import { AppState, Platform } from "react-native";

import { isOnScreen, useIsOnScreen } from "@/hooks/useIsOnScreen";
import { haversineMeters, type LatLngPoint } from "@/lib/geo";
import { checkInAtGoals } from "@/lib/goalCheckIn";
import { startGoalNotifications } from "@/lib/goalNotifications";
import {
  needsGoalTracking,
  startGoalVisits,
  useNeedsGoalTracking,
} from "@/lib/goalVisits";
import i18n from "@/lib/i18n";
import {
  screenOffTrackingAllowed,
  useNotificationPrefs,
  useNotificationPrefsLoaded,
} from "@/lib/notificationPrefs";
import { recordOdometerFix } from "@/lib/odometerRecorder";
import { startSchedule } from "@/lib/scheduleStore";

const BACKGROUND_TRACKING_TASK = "lua-background-tracking";

/** Same steady-state gate the map applies in `useLocation`. */
const MAX_ACCURACY_METERS = 60;
/** Below this speed a fix counts as standing still for the odometer. */
const STATIONARY_SPEED_MPS = 0.4;

type BackgroundFix = LatLngPoint & { timestamp: number };

/** Calendar day tracking started on; tracking ends when the day rolls over. */
let trackingDay: string | null = null;
let lastFix: BackgroundFix | null = null;
let pendingChange: Promise<void> = Promise.resolve();
let askedForNotifications = false;
/**
 * `expo-task-manager` persists task registration in SharedPreferences across app
 * kills even when `killServiceOnDestroy: true` stopped the Android foreground
 * service. Track whether this app launch has actively started the service so a
 * fresh launch always re-binds `LocationTaskService` cleanly.
 */
let startedInThisSession = false;

function todayKey(): string {
  return new Date().toDateString();
}

function speedMps(loc: Location.LocationObject, fix: BackgroundFix): number | null {
  const reported = loc.coords.speed;
  if (reported != null && reported >= 0) return reported;
  if (!lastFix) return null;
  const dtSec = (fix.timestamp - lastFix.timestamp) / 1000;
  return dtSec > 0 ? haversineMeters(lastFix, fix) / dtSec : null;
}

function processFix(loc: Location.LocationObject): void {
  const accuracy = loc.coords.accuracy ?? null;
  if (accuracy != null && accuracy > MAX_ACCURACY_METERS) return;

  const fix: BackgroundFix = {
    latitude: loc.coords.latitude,
    longitude: loc.coords.longitude,
    timestamp: loc.timestamp,
  };
  const speed = speedMps(loc, fix);
  lastFix = fix;

  recordOdometerFix(
    {
      latitude: fix.latitude,
      longitude: fix.longitude,
      accuracy,
      speed,
      isStationary: (speed ?? 0) < STATIONARY_SPEED_MPS,
    },
    fix.timestamp,
  );
  checkInAtGoals(fix, fix.timestamp);
}

/** Android 13+ hides the tracking notification unless Lua may post notifications. */
async function askForNotificationsOnce(): Promise<void> {
  if (askedForNotifications) return;
  askedForNotifications = true;
  const current = await Notifications.getPermissionsAsync();
  if (current.granted || !current.canAskAgain) return;
  await Notifications.requestPermissionsAsync();
}

async function startTracking(): Promise<void> {
  trackingDay = todayKey();
  const alreadyRegistered = await Location.hasStartedLocationUpdatesAsync(
    BACKGROUND_TRACKING_TASK,
  );
  if (startedInThisSession && alreadyRegistered) {
    return;
  }

  const foreground = await Location.getForegroundPermissionsAsync();
  if (!foreground.granted) return;
  // Android keeps foreground-service updates alive without "Allow all the time"; iOS needs it.
  if (Platform.OS === "ios") {
    const background = await Location.requestBackgroundPermissionsAsync();
    if (!background.granted) return;
  } else {
    await askForNotificationsOnce();
  }

  // Clear stale task registration left behind by a killed previous session so
  // Android cleanly starts a fresh foreground service with its notification.
  if (alreadyRegistered) {
    await Location.stopLocationUpdatesAsync(BACKGROUND_TRACKING_TASK);
  }

  lastFix = null;
  await Location.startLocationUpdatesAsync(BACKGROUND_TRACKING_TASK, {
    accuracy: Location.Accuracy.High,
    timeInterval: 5000,
    distanceInterval: 10,
    activityType: Location.ActivityType.Fitness,
    pausesUpdatesAutomatically: false,
    showsBackgroundLocationIndicator: true,
    foregroundService: {
      notificationTitle: i18n.t("backgroundTracking.notificationTitle"),
      notificationBody: i18n.t("backgroundTracking.notificationBody"),
      // The schedule only lives in memory, so there is nothing to track once Lua is closed.
      killServiceOnDestroy: true,
    },
  });
  startedInThisSession = true;
}

async function stopTracking(): Promise<void> {
  trackingDay = null;
  startedInThisSession = false;
  if (await Location.hasStartedLocationUpdatesAsync(BACKGROUND_TRACKING_TASK)) {
    await Location.stopLocationUpdatesAsync(BACKGROUND_TRACKING_TASK);
  }
}

/** Applies start/stop requests one at a time so they can't interleave. */
function enqueue(change: () => Promise<void>): Promise<boolean> {
  let ok = true;
  pendingChange = pendingChange
    .then(change)
    .catch(() => {
      ok = false;
      // Leave tracking as-is; caller or next app-state/goal change retries.
    });
  return pendingChange.then(() => ok);
}

TaskManager.defineTask<{ locations: Location.LocationObject[] }>(
  BACKGROUND_TRACKING_TASK,
  async ({ data, error }) => {
    if (error || !data) return;

    // While Lua is on screen the map's own GPS pipeline handles every fix.
    if (isOnScreen(AppState.currentState)) {
      lastFix = null;
      return;
    }

    // The phone may start Lua in the background just for this task, before anything has loaded.
    await startSchedule();
    await startGoalVisits();
    // Leaving a place in the background posts a check-in notification.
    await startGoalNotifications();

    // Also stops if the user switched screen-off tracking off after it started.
    if (trackingDay !== todayKey() || !needsGoalTracking() || !(await screenOffTrackingAllowed())) {
      await enqueue(stopTracking);
      return;
    }

    for (const loc of data.locations) {
      processFix(loc);
    }

    if (!needsGoalTracking()) {
      await enqueue(stopTracking);
    }
  },
);

/**
 * Keeps screen-off tracking running while some goal today is still to be
 * reached, or the user is at a place with goals to tick off (so leaving it
 * is noticed), unless the user switched it off on the notification settings
 * screen. Android only allows the location service to start while Lua is on
 * screen.
 */
export function useBackgroundTracking(): void {
  const goalsPending = useNeedsGoalTracking();
  const onScreen = useIsOnScreen();
  const { screenOffTracking } = useNotificationPrefs();
  // Waits for the saved setting, so a user who switched tracking off never sees its notice flash up.
  const prefsLoaded = useNotificationPrefsLoaded();

  useEffect(() => {
    if (!onScreen || !prefsLoaded) return;
    if (!goalsPending || !screenOffTracking) {
      void enqueue(stopTracking);
      return;
    }

    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const attemptStart = (retriesLeft: number) => {
      if (cancelled) return;
      void enqueue(startTracking).then((ok) => {
        if (ok || cancelled || retriesLeft <= 0) return;
        // Android can briefly reject foreground-service start while an OS permission
        // dialog finishes dismissing; retry once the activity is top-resumed.
        retryTimer = setTimeout(() => attemptStart(retriesLeft - 1), 1000);
      });
    };

    attemptStart(3);
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [onScreen, goalsPending, screenOffTracking, prefsLoaded]);
}
