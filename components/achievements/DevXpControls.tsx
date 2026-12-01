import * as Notifications from "expo-notifications";
import { router } from "expo-router";
import { Platform, Pressable, Text, View } from "react-native";

import { ACH } from "@/components/achievements/theme";
import { XP_STOPS } from "@/components/achievements/unlockRoute";
import { Pixelify } from "@/constants/fonts";
import { MONETIZATION_ENABLED } from "@/constants/monetization";
import { resetLook, setDevXpBonus } from "@/lib/achievementsStore";
import { showAppNotice } from "@/lib/appAlert";
import { setDevPreviewPlus, useBilling } from "@/lib/billing";
import { dayKey } from "@/lib/dayKey";
import { setDevMapUsersEnabled, useDevMapUsersEnabled } from "@/lib/devMapUsers";
import i18n from "@/lib/i18n";
import { devUnlockRestModeDay, useRestMode } from "@/lib/restMode";

type DevXpControlsProps = {
  /** XP from game stats, before the dev bonus. */
  statsXp: number;
  devXpBonus: number;
};

/** The prototype's demo buttons, for trying unlocks & Lua+ states locally. */
export function DevXpControls({ statsXp, devXpBonus }: DevXpControlsProps) {
  const billing = useBilling();
  const restMode = useRestMode();
  const devMapUsers = useDevMapUsersEnabled();
  const today = dayKey();
  const restLockedToday =
    (restMode.active && restMode.activatedDay === today) ||
    (!restMode.active && restMode.deactivatedDay === today);
  const xp = statsXp + devXpBonus;
  const maxXp = XP_STOPS[XP_STOPS.length - 1];
  const secondary = [
    { label: "+1,000 XP", onPress: () => setDevXpBonus(devXpBonus + 1000) },
    { label: "Max out", onPress: () => setDevXpBonus(devXpBonus + Math.max(0, maxXp - xp)) },
    {
      label: "Reset",
      onPress: () => {
        setDevXpBonus(-statsXp);
        resetLook();
      },
    },
  ];

  return (
    <View className="gap-2">
      <Text
        className="text-center text-[11px]"
        style={{ fontFamily: Pixelify.medium, color: ACH.textSecondary, letterSpacing: 0.3 }}
      >
        Dev only: simulate XP & Luarly+ billing
      </Text>
      <Pressable
        onPress={() => setDevXpBonus(devXpBonus + 150)}
        className="items-center justify-center rounded-xl active:opacity-80"
        style={{ height: 48, backgroundColor: ACH.green }}
      >
        <Text
          className="text-[13px] uppercase text-white"
          style={{ fontFamily: Pixelify.bold, letterSpacing: 1 }}
        >
          +150 XP · Finish a lesson
        </Text>
      </Pressable>
      <View className="flex-row gap-2">
        {secondary.map((action) => (
          <Pressable
            key={action.label}
            onPress={action.onPress}
            className="flex-1 items-center justify-center rounded-xl border active:opacity-70"
            style={{ height: 38, backgroundColor: ACH.card, borderColor: ACH.border }}
          >
            <Text className="text-xs" style={{ fontFamily: Pixelify.semibold, color: ACH.text }}>
              {action.label}
            </Text>
          </Pressable>
        ))}
      </View>
      {/* Luarly+ previews only make sense in a build that sells it. */}
      {MONETIZATION_ENABLED ? (
        <>
          <View className="flex-row gap-2">
            <Pressable
              onPress={() => setDevPreviewPlus(billing.isPlus ? false : true)}
              className="flex-1 items-center justify-center rounded-xl border active:opacity-70"
              style={{
                height: 38,
                backgroundColor: billing.isPlus ? ACH.greenTile : ACH.card,
                borderColor: billing.isPlus ? ACH.green : ACH.border,
              }}
            >
              <Text
                className="text-xs"
                style={{
                  fontFamily: Pixelify.semibold,
                  color: billing.isPlus ? ACH.green : ACH.text,
                }}
              >
                {billing.isPlus ? "Luarly+: ON (dev)" : "Luarly+: OFF (dev)"}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => router.push({ pathname: "/luarly-plus", params: { offer: "winback" } })}
              className="flex-1 items-center justify-center rounded-xl border active:opacity-70"
              style={{ height: 38, backgroundColor: ACH.card, borderColor: ACH.border }}
            >
              <Text className="text-xs" style={{ fontFamily: Pixelify.semibold, color: ACH.text }}>
                Preview Win-Back
              </Text>
            </Pressable>
          </View>
          <Pressable
            onPress={() =>
              showAppNotice(
                {
                  icon: "snow",
                  tone: "plus",
                  title: i18n.t("sharedStreaks.freezeSavedTitle"),
                  message: i18n.t("sharedStreaks.freezeSavedMessage", { name: "Alex" }),
                },
                i18n.t("common.ok"),
              )
            }
            className="items-center justify-center rounded-xl border active:opacity-70"
            style={{ height: 36, backgroundColor: "#f0f9ff", borderColor: "#bae6fd" }}
          >
            <Text className="text-xs" style={{ fontFamily: Pixelify.semibold, color: "#0369a1" }}>
              Preview Freeze Notice (dev)
            </Text>
          </Pressable>
        </>
      ) : null}
      <Pressable
        onPress={() => {
          const next = !devMapUsers;
          setDevMapUsersEnabled(next);
          if (next) router.navigate("/(tabs)");
        }}
        className="items-center justify-center rounded-xl border active:opacity-70"
        style={{
          height: 36,
          backgroundColor: devMapUsers ? ACH.greenTile : ACH.card,
          borderColor: devMapUsers ? ACH.green : ACH.border,
        }}
      >
        <Text
          className="text-xs"
          style={{
            fontFamily: Pixelify.semibold,
            color: devMapUsers ? ACH.green : ACH.text,
          }}
        >
          {devMapUsers ? "Hide demo users on map (dev)" : "Show demo users on map (dev)"}
        </Text>
      </Pressable>
      <Pressable
        onPress={() => {
          // Fires in 5 s so there's time to leave the app and see the status-bar icon.
          void Notifications.scheduleNotificationAsync({
            content: {
              title: "Luarly test notification",
              body: "Checking how the notification icon looks.",
              data: { kind: "test" },
            },
            trigger: {
              type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
              seconds: 5,
              ...(Platform.OS === "android" ? { channelId: "goal-check-ins" } : {}),
            },
          });
        }}
        className="items-center justify-center rounded-xl border active:opacity-70"
        style={{ height: 36, backgroundColor: ACH.card, borderColor: ACH.border }}
      >
        <Text className="text-xs" style={{ fontFamily: Pixelify.semibold, color: ACH.text }}>
          Send test notification in 5 s (dev)
        </Text>
      </Pressable>
      {restLockedToday ? (
        <Pressable
          onPress={devUnlockRestModeDay}
          className="items-center justify-center rounded-xl border active:opacity-70"
          style={{ height: 36, backgroundColor: "#f0fdfa", borderColor: "#99f6e4" }}
        >
          <Text className="text-xs" style={{ fontFamily: Pixelify.semibold, color: "#0f766e" }}>
            Unlock Rest Mode day lock (dev)
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}
