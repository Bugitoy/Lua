import { Ionicons } from "@expo/vector-icons";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { router, useFocusEffect } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useCallback, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AppState, Linking, Pressable, ScrollView, Switch, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Pixelify } from "@/constants/fonts";
import { LUA_GREEN } from "@/constants/mapAssets";
import { showAppAlert, showAppNotice } from "@/lib/appAlert";
import { applyNotificationSettings } from "@/lib/goalNotifications";
import {
  notificationsWanted,
  setNotificationChoice,
  setNotificationPref,
  useNotificationPrefs,
  type NotificationPrefs,
} from "@/lib/notificationPrefs";
import { applyPushNotificationSettings } from "@/lib/pushNotifications";
import { useScreenLayout } from "@/lib/screenLayout";

const CARD_SHADOW = {
  shadowColor: "#000",
  shadowOffset: { width: 0, height: 2 },
  shadowOpacity: 0.06,
  shadowRadius: 8,
  elevation: 2,
} as const;

function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <Text
      className="mb-2 ml-1 text-xs uppercase tracking-widest text-neutral-400"
      style={{ fontFamily: Pixelify.semibold }}
    >
      {children}
    </Text>
  );
}

function Card({ children }: { children: ReactNode }) {
  return (
    <View className="overflow-hidden rounded-2xl bg-white" style={CARD_SHADOW}>
      {children}
    </View>
  );
}

function Note({ children }: { children: ReactNode }) {
  return (
    <Text className="mb-5 ml-1 mt-1.5 text-xs text-neutral-500" style={{ fontFamily: Pixelify.regular }}>
      {children}
    </Text>
  );
}

type ToggleRowProps = {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  sublabel: string;
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
};

function ToggleRow({ icon, label, sublabel, value, onChange, disabled }: ToggleRowProps) {
  return (
    <View className="flex-row items-center gap-3 px-4 py-3.5" style={{ opacity: disabled ? 0.45 : 1 }}>
      <View className="size-9 items-center justify-center rounded-xl" style={{ backgroundColor: `${LUA_GREEN}18` }}>
        <Ionicons name={icon} size={20} color={LUA_GREEN} />
      </View>
      <View className="min-w-0 flex-1">
        <Text className="text-sm text-neutral-900" style={{ fontFamily: Pixelify.semibold }}>
          {label}
        </Text>
        <Text className="text-xs text-neutral-500" style={{ fontFamily: Pixelify.regular }}>
          {sublabel}
        </Text>
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        trackColor={{ true: LUA_GREEN, false: "#d4d4d4" }}
        thumbColor="#fff"
        accessibilityLabel={label}
      />
    </View>
  );
}

function Divider() {
  return <View className="mx-4 h-px bg-neutral-100" />;
}

/**
 * Every notification Lua sends, each with its own switch, under a main switch
 * that turns them all off. Screen-off tracking lives here too, since on
 * Android it comes with a "Lua is tracking your walk" notice.
 */
export default function NotificationSettingsScreen() {
  const insets = useSafeAreaInsets();
  const { gutter } = useScreenLayout();
  const { t } = useTranslation();
  const prefs = useNotificationPrefs();
  const [allowed, setAllowed] = useState<boolean | null>(null);

  // The phone's permission can change in its settings while Lua is in the background.
  useFocusEffect(
    useCallback(() => {
      let active = true;
      const check = () =>
        void notificationsWanted().then((wanted) => {
          if (active) setAllowed(wanted);
        });
      check();
      const sub = AppState.addEventListener("change", (state) => {
        if (state === "active") check();
      });
      return () => {
        active = false;
        sub.remove();
      };
    }, []),
  );

  const failed = useCallback(
    (message: string) =>
      showAppNotice({ icon: "alert-circle-outline", tone: "danger", title: t("notifications.errorTitle"), message }, t("common.ok")),
    [t],
  );

  const onToggleAll = useCallback(
    async (value: boolean) => {
      if (!value) {
        try {
          setAllowed(false);
          await setNotificationChoice(false);
          await Notifications.cancelAllScheduledNotificationsAsync();
          applyNotificationSettings();
          applyPushNotificationSettings();
        } catch {
          failed(t("notifications.errorDisabling"));
        }
        return;
      }

      if (!Device.isDevice) {
        showAppNotice(
          {
            icon: "phone-portrait-outline",
            tone: "primary",
            title: t("notifications.unsupportedTitle"),
            message: t("notifications.unsupportedMessage"),
          },
          t("common.ok"),
        );
        return;
      }
      try {
        let permission = await Notifications.getPermissionsAsync();
        if (permission.status !== "granted") permission = await Notifications.requestPermissionsAsync();
        if (permission.status !== "granted") {
          showAppAlert({
            icon: "notifications-off-outline",
            tone: "primary",
            title: t("notifications.permissionDeniedTitle"),
            message: t("notifications.permissionDeniedMessage"),
            buttons: [{ label: t("common.openSettings"), tone: "primary", onPress: () => void Linking.openSettings() }],
            cancelLabel: t("common.notNow"),
          });
          setAllowed(false);
          return;
        }
        setAllowed(true);
        await setNotificationChoice(true);
        applyNotificationSettings();
        applyPushNotificationSettings();
      } catch {
        failed(t("notifications.errorEnabling"));
      }
    },
    [failed, t],
  );

  const onToggle = useCallback(
    async (key: keyof NotificationPrefs, value: boolean) => {
      try {
        await setNotificationPref(key, value);
        applyNotificationSettings();
        applyPushNotificationSettings();
      } catch {
        failed(t(value ? "notifications.errorEnabling" : "notifications.errorDisabling"));
      }
    },
    [failed, t],
  );

  const kindsDisabled = allowed !== true;

  return (
    <View className="flex-1 bg-neutral-100">
      <StatusBar style="dark" />
      <ScrollView
        className="flex-1"
        contentContainerStyle={{ paddingTop: insets.top + 12, paddingHorizontal: gutter(20), paddingBottom: insets.bottom + 28 }}
        showsVerticalScrollIndicator={false}
      >
        <Pressable
          onPress={() => router.back()}
          className="mb-4 flex-row items-center gap-1 self-start active:opacity-70"
          hitSlop={8}
        >
          <Ionicons name="chevron-back" size={22} color="#525252" />
          <Text className="text-base text-neutral-600" style={{ fontFamily: Pixelify.medium }}>
            {t("common.back")}
          </Text>
        </Pressable>
        <Text className="mb-5 text-3xl text-neutral-900" style={{ fontFamily: Pixelify.bold }}>
          {t("notificationSettings.title")}
        </Text>

        <Card>
          <ToggleRow
            icon="notifications-outline"
            label={t("notificationSettings.allLabel")}
            sublabel={t("notificationSettings.allSublabel")}
            value={allowed === true}
            onChange={(v) => void onToggleAll(v)}
            disabled={allowed === null}
          />
        </Card>
        <Note>{t(allowed === false ? "notificationSettings.allOffNote" : "notificationSettings.allNote")}</Note>

        <SectionTitle>{t("notificationSettings.goalsTitle")}</SectionTitle>
        <Card>
          <ToggleRow
            icon="location-outline"
            label={t("notificationSettings.checkInsLabel")}
            sublabel={t("notificationSettings.checkInsSublabel")}
            value={prefs.checkIns}
            onChange={(v) => void onToggle("checkIns", v)}
            disabled={kindsDisabled}
          />
          <Divider />
          <ToggleRow
            icon="moon-outline"
            label={t("notificationSettings.eveningLabel")}
            sublabel={t("notificationSettings.eveningSublabel")}
            value={prefs.eveningReminder}
            onChange={(v) => void onToggle("eveningReminder", v)}
            disabled={kindsDisabled}
          />
        </Card>
        <Note>{t("notificationSettings.goalsNote")}</Note>

        <SectionTitle>{t("notificationSettings.socialTitle")}</SectionTitle>
        <Card>
          <ToggleRow
            icon="person-add-outline"
            label={t("notificationSettings.friendRequestsLabel")}
            sublabel={t("notificationSettings.friendRequestsSublabel")}
            value={prefs.friendRequests}
            onChange={(v) => void onToggle("friendRequests", v)}
            disabled={kindsDisabled}
          />
          <Divider />
          <ToggleRow
            icon="people-outline"
            label={t("notificationSettings.friendAcceptedLabel")}
            sublabel={t("notificationSettings.friendAcceptedSublabel")}
            value={prefs.friendAccepted}
            onChange={(v) => void onToggle("friendAccepted", v)}
            disabled={kindsDisabled}
          />
          <Divider />
          <ToggleRow
            icon="sparkles-outline"
            label={t("notificationSettings.cheersLabel")}
            sublabel={t("notificationSettings.cheersSublabel")}
            value={prefs.cheers}
            onChange={(v) => void onToggle("cheers", v)}
            disabled={kindsDisabled}
          />
          <Divider />
          <ToggleRow
            icon="trophy-outline"
            label={t("notificationSettings.challengesLabel")}
            sublabel={t("notificationSettings.challengesSublabel")}
            value={prefs.challenges}
            onChange={(v) => void onToggle("challenges", v)}
            disabled={kindsDisabled}
          />
          <Divider />
          <ToggleRow
            icon="flame-outline"
            label={t("notificationSettings.sharedStreaksLabel")}
            sublabel={t("notificationSettings.sharedStreaksSublabel")}
            value={prefs.sharedStreaks}
            onChange={(v) => void onToggle("sharedStreaks", v)}
            disabled={kindsDisabled}
          />
          <Divider />
          <ToggleRow
            icon="walk-outline"
            label={t("notificationSettings.coopGoalsLabel")}
            sublabel={t("notificationSettings.coopGoalsSublabel")}
            value={prefs.coopGoals}
            onChange={(v) => void onToggle("coopGoals", v)}
            disabled={kindsDisabled}
          />
        </Card>
        <Note>{t("notificationSettings.socialNote")}</Note>

        <SectionTitle>{t("notificationSettings.trackingTitle")}</SectionTitle>
        <Card>
          <ToggleRow
            icon="walk-outline"
            label={t("notificationSettings.trackingLabel")}
            sublabel={t("notificationSettings.trackingSublabel")}
            value={prefs.screenOffTracking}
            onChange={(v) => void onToggle("screenOffTracking", v)}
          />
        </Card>
        <Note>
          {prefs.screenOffTracking
            ? t("notificationSettings.trackingOnNote", { notice: t("backgroundTracking.notificationTitle") })
            : t("notificationSettings.trackingOffNote")}
        </Note>
      </ScrollView>
    </View>
  );
}
