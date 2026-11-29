import * as Haptics from "expo-haptics";
import { router } from "expo-router";

import {
  FREE_HISTORY_WINDOW_DAYS,
  FREE_MAX_ACTIVE_CHALLENGES,
  FREE_MAX_ACTIVE_SHARED_STREAKS,
  FREE_MAX_CUSTOM_GOAL_TYPES,
  FREE_MAX_GOALS_PER_DAY,
} from "@/constants/tierLimits";
import { MONETIZATION_ENABLED } from "@/constants/monetization";
import { showAppAlert, showAppNotice, type AppAlert } from "@/lib/appAlert";
import i18n from "@/lib/i18n";
import {
  canEnableRestModeToday,
  disableRestMode,
  enableRestMode,
  isRestModeActive,
  isRestModeLockedToday,
} from "@/lib/restMode";

export type LuarlyPlusLimitReason =
  | "dailyGoals"
  | "customGoalTypes"
  | "history"
  | "challenges"
  | "sharedStreaks"
  | "sharedStreakFreeze"
  | "restMode"
  | "customStepGoal"
  | "scheduleTemplates"
  | "cloudSync";

type UpsellOptions = {
  /**
   * Called right before navigating to `/luarly-plus` (use to close any native
   * `<Modal>` sheet so the subscription screen isn't pushed behind it).
   */
  beforeNavigate?: () => void;
};

/**
 * Opens `/luarly-plus`, closing any parent modal first when requested.
 * Does nothing in the free build, which has no Luarly+ screen.
 */
export function openLuarlyPlusScreen(beforeNavigate?: () => void): void {
  if (!MONETIZATION_ENABLED) return;
  beforeNavigate?.();
  router.push("/luarly-plus");
}

/**
 * Free-build version of a limit prompt: says what the limit is, with no upgrade
 * button. Luarly+-only features have no entry point in the free build, so they
 * return null here.
 */
function freeLimitNotice(
  reason: LuarlyPlusLimitReason,
): Pick<AppAlert, "icon" | "title" | "message"> | null {
  switch (reason) {
    case "dailyGoals":
      return {
        icon: "calendar-outline",
        title: i18n.t("luarlyPlus.limits.dailyGoalsTitle"),
        message: i18n.t("freeLimits.dailyGoalsMessage", { max: FREE_MAX_GOALS_PER_DAY }),
      };
    case "customGoalTypes":
      return {
        icon: "pricetags-outline",
        title: i18n.t("luarlyPlus.limits.customTypesTitle"),
        message: i18n.t("freeLimits.customTypesMessage", { max: FREE_MAX_CUSTOM_GOAL_TYPES }),
      };
    case "history":
      return {
        icon: "time-outline",
        title: i18n.t("freeLimits.historyTitle", { days: FREE_HISTORY_WINDOW_DAYS }),
        message: i18n.t("freeLimits.historyStatsMessage", { days: FREE_HISTORY_WINDOW_DAYS }),
      };
    case "challenges":
      return {
        icon: "trophy-outline",
        title: i18n.t("freeLimits.challengesTitle"),
        message: i18n.t("freeLimits.challengesMessage"),
      };
    case "sharedStreaks":
      return {
        icon: "flame-outline",
        title: i18n.t("freeLimits.sharedStreaksTitle"),
        message: i18n.t("freeLimits.sharedStreaksMessage"),
      };
    default:
      return null;
  }
}

/**
 * Shows a consistent Luarly+ upgrade alert when a Free-tier limit is reached,
 * or a plain notice about the limit in the free build.
 */
export function showLuarlyPlusLimitPrompt(
  reason: LuarlyPlusLimitReason,
  options?: UpsellOptions,
): void {
  if (!MONETIZATION_ENABLED) {
    const notice = freeLimitNotice(reason);
    if (notice) showAppNotice({ ...notice, tone: "primary" }, i18n.t("common.ok"));
    return;
  }

  const { title, message } = (() => {
    switch (reason) {
      case "dailyGoals":
        return {
          title: i18n.t("luarlyPlus.limits.dailyGoalsTitle"),
          message: i18n.t("luarlyPlus.limits.dailyGoalsMessage", { max: FREE_MAX_GOALS_PER_DAY }),
        };
      case "customGoalTypes":
        return {
          title: i18n.t("luarlyPlus.limits.customTypesTitle"),
          message: i18n.t("luarlyPlus.limits.customTypesMessage", {
            max: FREE_MAX_CUSTOM_GOAL_TYPES,
          }),
        };
      case "history":
        return {
          title: i18n.t("luarlyPlus.limits.historyTitle"),
          message: i18n.t("luarlyPlus.limits.historyStatsMessage", {
            days: FREE_HISTORY_WINDOW_DAYS,
          }),
        };
      case "challenges":
        return {
          title: i18n.t("luarlyPlus.limits.challengesTitle"),
          message: i18n.t("luarlyPlus.limits.challengesMessage", {
            max: FREE_MAX_ACTIVE_CHALLENGES,
          }),
        };
      case "sharedStreaks":
        return {
          title: i18n.t("luarlyPlus.limits.sharedStreaksTitle"),
          message: i18n.t("luarlyPlus.limits.sharedStreaksMessage", {
            max: FREE_MAX_ACTIVE_SHARED_STREAKS,
          }),
        };
      case "sharedStreakFreeze":
        return {
          title: i18n.t("luarlyPlus.limits.sharedStreakFreezeTitle"),
          message: i18n.t("luarlyPlus.limits.sharedStreakFreezeMessage"),
        };
      case "restMode":
        return {
          title: i18n.t("luarlyPlus.limits.restModeTitle"),
          message: i18n.t("luarlyPlus.limits.restModeMessage"),
        };
      case "customStepGoal":
        return {
          title: i18n.t("luarlyPlus.limits.customStepGoalTitle"),
          message: i18n.t("luarlyPlus.limits.customStepGoalMessage"),
        };
      case "scheduleTemplates":
        return {
          title: i18n.t("luarlyPlus.limits.templatesTitle"),
          message: i18n.t("luarlyPlus.limits.templatesMessage"),
        };
      case "cloudSync":
        return {
          title: i18n.t("luarlyPlus.limits.cloudSyncTitle"),
          message: i18n.t("luarlyPlus.limits.cloudSyncMessage"),
        };
    }
  })();

  showAppAlert({
    icon: "sparkles",
    tone: "plus",
    title,
    message,
    buttons: [
      {
        label: i18n.t("luarlyPlus.limits.upgradeCta"),
        tone: "primary",
        onPress: () => openLuarlyPlusScreen(options?.beforeNavigate),
      },
    ],
    cancelLabel: i18n.t("common.notNow"),
  });
}

/** Handles tapping the Rest / Sick Day Mode control from Health Status or Profile. */
export function promptToggleRestMode(isPlus: boolean): void {
  if (!isPlus) {
    showLuarlyPlusLimitPrompt("restMode");
    return;
  }

  if (isRestModeActive()) {
    if (isRestModeLockedToday()) {
      showAppNotice(
        {
          icon: "lock-closed-outline",
          tone: "primary",
          title: i18n.t("restMode.lockedOnTitle"),
          message: i18n.t("restMode.lockedOnMessage"),
        },
        i18n.t("common.ok"),
      );
      return;
    }
    showAppAlert({
      icon: "sunny-outline",
      tone: "primary",
      title: i18n.t("restMode.confirmOffTitle"),
      message: i18n.t("restMode.confirmOffMessage"),
      buttons: [
        {
          label: i18n.t("restMode.resumeAction"),
          tone: "primary",
          onPress: () => {
            const res = disableRestMode();
            if (res.ok) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          },
        },
      ],
      cancelLabel: i18n.t("common.cancel"),
    });
    return;
  }

  if (!canEnableRestModeToday()) {
    showAppNotice(
      {
        icon: "time-outline",
        tone: "primary",
        title: i18n.t("restMode.lockedOffTitle"),
        message: i18n.t("restMode.lockedOffMessage"),
      },
      i18n.t("common.ok"),
    );
    return;
  }

  showAppAlert({
    icon: "shield-checkmark-outline",
    tone: "primary",
    title: i18n.t("restMode.confirmOnTitle"),
    message: i18n.t("restMode.confirmOnMessage"),
    buttons: [
      {
        label: i18n.t("restMode.enableAction"),
        tone: "primary",
        onPress: () => {
          const res = enableRestMode();
          if (res.ok) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        },
      },
    ],
    cancelLabel: i18n.t("common.cancel"),
  });
}
