import { Ionicons } from "@expo/vector-icons";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Linking, Pressable, ScrollView, Switch, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { formatXp } from "@/components/achievements/theme";
import { xpBarProgress } from "@/components/achievements/unlockRoute";
import { ProfileSummaryCard } from "@/components/profile/ProfileSummaryCard";
import { LanguagePickerModal } from "@/components/settings/LanguagePickerModal";
import { APP_VERSION } from "@/constants/appVersion";
import { Pixelify } from "@/constants/fonts";
import { LUA_GREEN } from "@/constants/mapAssets";
import { signOut, useAccount } from "@/lib/account";
import { useIncomingCount } from "@/lib/friends";
import { useAchievements } from "@/lib/achievementsStore";
import { showAppAlert, showAppNotice } from "@/lib/appAlert";
import { useGameStats } from "@/lib/gameStats";
import { syncEveningNudge } from "@/lib/goalNotifications";
import { getAppLocale } from "@/lib/i18n/formatLocale";
import { useLanguagePreference } from "@/lib/i18n/LanguageProvider";
import { notificationsWanted, setNotificationChoice } from "@/lib/notificationPrefs";
import { useProfile } from "@/lib/profileStore";
import { useStatsXp } from "@/lib/xp";


type SettingRowProps = {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  sublabel?: string;
  rightElement?: React.ReactNode;
  onPress?: () => void;
  tintColor?: string;
};

function SettingRow({
  icon,
  label,
  sublabel,
  rightElement,
  onPress,
  tintColor = LUA_GREEN,
}: SettingRowProps) {
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      className="flex-row items-center gap-3 px-4 py-3.5 active:bg-neutral-50"
    >
      <View
        className="size-9 items-center justify-center rounded-xl"
        style={{ backgroundColor: `${tintColor}18` }}
      >
        <Ionicons name={icon} size={20} color={tintColor} />
      </View>
      <View className="min-w-0 flex-1">
        <Text
          className="text-sm text-neutral-900"
          style={{ fontFamily: Pixelify.semibold }}
        >
          {label}
        </Text>
        {sublabel ? (
          <Text
            className="text-xs text-neutral-500"
            style={{ fontFamily: Pixelify.regular }}
          >
            {sublabel}
          </Text>
        ) : null}
      </View>
      {rightElement ?? (
        onPress ? (
          <Ionicons name="chevron-forward" size={18} color="#a3a3a3" />
        ) : null
      )}
    </Pressable>
  );
}

function SectionCard({ children }: { children: React.ReactNode }) {
  return (
    <View
      className="mb-4 overflow-hidden rounded-2xl bg-white"
      style={{
        shadowColor: "#000",
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.06,
        shadowRadius: 8,
        elevation: 2,
      }}
    >
      {children}
    </View>
  );
}

export default function ProfileScreen() {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const { languageLabel } = useLanguagePreference();
  const { stats } = useGameStats();
  const { devXpBonus } = useAchievements();
  const statsXp = useStatsXp();
  const { profile } = useProfile();
  const account = useAccount();
  const signedIn = account.status === "signedIn";
  const incomingRequests = useIncomingCount();
  const [notificationsEnabled, setNotificationsEnabled] = useState(false);
  const [languageModalVisible, setLanguageModalVisible] = useState(false);

  useEffect(() => {
    let active = true;
    // On unless the user turned it off, and only if the phone allows notifications.
    void notificationsWanted().then((wanted) => {
      if (active) setNotificationsEnabled(wanted);
    });
    return () => {
      active = false;
    };
  }, []);

  const onToggleNotifications = useCallback(
    async (value: boolean) => {
      const notificationError = (message: string) =>
        showAppNotice(
          { icon: "alert-circle-outline", tone: "danger", title: t("notifications.errorTitle"), message },
          t("common.ok"),
        );

      if (value) {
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

          if (permission.status !== "granted") {
            permission = await Notifications.requestPermissionsAsync();
          }

          if (permission.status !== "granted") {
            showAppAlert({
              icon: "notifications-off-outline",
              tone: "primary",
              title: t("notifications.permissionDeniedTitle"),
              message: t("notifications.permissionDeniedMessage"),
              buttons: [
                { label: t("common.openSettings"), tone: "primary", onPress: () => void Linking.openSettings() },
              ],
              cancelLabel: t("common.notNow"),
            });
            setNotificationsEnabled(false);
            return;
          }

          setNotificationsEnabled(true);
          await setNotificationChoice(true);
          syncEveningNudge(true);
        } catch {
          notificationError(t("notifications.errorEnabling"));
        }
      } else {
        try {
          setNotificationsEnabled(false);
          await setNotificationChoice(false);
          await Notifications.cancelAllScheduledNotificationsAsync();
          syncEveningNudge(true);
        } catch {
          notificationError(t("notifications.errorDisabling"));
        }
      }
    },
    [t],
  );

  const xp = Math.max(0, statsXp + devXpBonus);
  const xpLabel = formatXp(xp, getAppLocale());
  const xpProgress = xpBarProgress(xp);


  const onManageProfile = useCallback(() => {
    router.push("/manage-profile");
  }, []);

  const onOpenWardrobe = useCallback(() => {
    router.push("/achievements");
  }, []);

  const onOpenAppSettings = useCallback(() => {
    Linking.openSettings();
  }, []);

  const onSignOut = useCallback(() => {
    showAppAlert({
      icon: "log-out-outline",
      tone: "danger",
      title: t("common.signOutConfirmTitle"),
      message: t("common.signOutConfirmMessage"),
      buttons: [{ label: t("common.signOut"), tone: "danger", onPress: () => void signOut() }],
    });
  }, [t]);

  return (
    <View className="flex-1 bg-neutral-100">
      <ScrollView
        className="flex-1"
        contentContainerStyle={{
          paddingTop: insets.top + 12,
          paddingHorizontal: 20,
          paddingBottom: insets.bottom + 100,
        }}
        showsVerticalScrollIndicator={false}
      >
        <Text
          className="mb-5 text-3xl text-neutral-900"
          style={{ fontFamily: Pixelify.bold }}
        >
          {t("profile.title")}
        </Text>

        <ProfileSummaryCard
          displayName={profile.displayName}
          handle={profile.handle}
          xpLabel={xpLabel}
          xpProgress={xpProgress}
          onOpenWardrobe={onOpenWardrobe}
          goalsDone={stats.goalsDone}
          goalsTotal={stats.goalsTotal}
          goalStreak={stats.goalStreak}
          stepsToday={stats.stepsToday}
          distanceMiles={stats.distanceMiles}
          hoursWorked={stats.hoursStudied}
        />

        <Text
          className="mb-2 ml-1 text-xs uppercase tracking-widest text-neutral-400"
          style={{ fontFamily: Pixelify.semibold }}
        >
          {t("profile.sections.account")}
        </Text>
        <SectionCard>
          {signedIn ? (
            <SettingRow
              icon="mail-outline"
              label={t("profile.rows.signedIn")}
              sublabel={account.email ?? undefined}
            />
          ) : (
            <SettingRow
              icon="person-add-outline"
              label={t("profile.rows.signIn")}
              sublabel={t("profile.rows.signInSublabel")}
              onPress={() => router.push("/sign-in")}
            />
          )}
          <View className="mx-4 h-px bg-neutral-100" />
          <SettingRow
            icon="people-outline"
            label={t("profile.rows.friends")}
            sublabel={
              incomingRequests > 0
                ? t("profile.rows.friendsRequests", { count: incomingRequests })
                : t("profile.rows.friendsSublabel")
            }
            onPress={() => router.push("/friends")}
            rightElement={
              <View className="flex-row items-center gap-2">
                {incomingRequests > 0 ? (
                  <View className="min-w-5 items-center rounded-full bg-red-500 px-1.5 py-0.5">
                    <Text className="text-xs text-white" style={{ fontFamily: Pixelify.bold }}>
                      {incomingRequests > 9 ? "9+" : incomingRequests}
                    </Text>
                  </View>
                ) : null}
                <Ionicons name="chevron-forward" size={18} color="#a3a3a3" />
              </View>
            }
          />
          <View className="mx-4 h-px bg-neutral-100" />
          <SettingRow
            icon="person-outline"
            label={t("profile.rows.manageProfile")}
            sublabel={t("profile.rows.manageProfileSublabel")}
            onPress={onManageProfile}
          />
          <View className="mx-4 h-px bg-neutral-100" />
          <SettingRow
            icon="trophy-outline"
            label={t("profile.rows.achievements")}
            sublabel={t("profile.rows.achievementsSublabel", { xp: xpLabel })}
            onPress={() => router.push("/achievements")}
          />
        </SectionCard>

        <Text
          className="mb-2 ml-1 text-xs uppercase tracking-widest text-neutral-400"
          style={{ fontFamily: Pixelify.semibold }}
        >
          {t("profile.sections.preferences")}
        </Text>
        <SectionCard>
          <SettingRow
            icon="notifications-outline"
            label={t("profile.rows.notifications")}
            sublabel={t("profile.rows.notificationsSublabel")}
            rightElement={
              <Switch
                value={notificationsEnabled}
                onValueChange={onToggleNotifications}
                trackColor={{ true: LUA_GREEN, false: "#d4d4d4" }}
                thumbColor="#fff"
              />
            }
          />
          <View className="mx-4 h-px bg-neutral-100" />
          <SettingRow
            icon="language-outline"
            label={t("profile.rows.language")}
            sublabel={languageLabel}
            onPress={() => setLanguageModalVisible(true)}
          />
          <View className="mx-4 h-px bg-neutral-100" />
          <SettingRow
            icon="settings-outline"
            label={t("profile.rows.appSettings")}
            sublabel={t("settings.systemSettingsDescription")}
            onPress={onOpenAppSettings}
            tintColor="#6366f1"
          />
        </SectionCard>

        <Text
          className="mb-2 ml-1 text-xs uppercase tracking-widest text-neutral-400"
          style={{ fontFamily: Pixelify.semibold }}
        >
          {t("profile.sections.about")}
        </Text>
        <SectionCard>
          <SettingRow
            icon="information-circle-outline"
            label={t("profile.rows.appVersion")}
            sublabel={t("profile.rows.appVersionValue", { version: APP_VERSION })}
            tintColor="#64748b"
          />
          <View className="mx-4 h-px bg-neutral-100" />
          <SettingRow
            icon="people-outline"
            label={t("profile.rows.aboutUs")}
            onPress={() => router.push("/about-us")}
            tintColor="#64748b"
          />
          <View className="mx-4 h-px bg-neutral-100" />
          <SettingRow
            icon="help-circle-outline"
            label={t("profile.rows.helpCenter")}
            onPress={() => router.push("/help-center")}
            tintColor="#64748b"
          />
          <View className="mx-4 h-px bg-neutral-100" />
          <SettingRow
            icon="document-text-outline"
            label={t("profile.rows.termsConditions")}
            onPress={() => router.push("/terms")}
            tintColor="#64748b"
          />
          <View className="mx-4 h-px bg-neutral-100" />
          <SettingRow
            icon="shield-checkmark-outline"
            label={t("profile.rows.privacyPolicy")}
            onPress={() => router.push("/privacy-policy")}
            tintColor="#64748b"
          />
        </SectionCard>

        {signedIn ? (
          <Pressable
            onPress={onSignOut}
            className="items-center rounded-2xl bg-white py-4 active:opacity-80"
            style={{
              shadowColor: "#000",
              shadowOffset: { width: 0, height: 2 },
              shadowOpacity: 0.05,
              shadowRadius: 6,
              elevation: 2,
            }}
          >
            <Text
              className="text-base text-red-500"
              style={{ fontFamily: Pixelify.semibold }}
            >
              {t("common.signOut")}
            </Text>
          </Pressable>
        ) : null}
      </ScrollView>

      <LanguagePickerModal
        visible={languageModalVisible}
        onClose={() => setLanguageModalVisible(false)}
      />
    </View>
  );
}
