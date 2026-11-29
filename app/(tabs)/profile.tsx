import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, Linking, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { formatXp } from "@/components/achievements/theme";
import { xpBarProgress } from "@/components/achievements/unlockRoute";
import { ProfileSummaryCard } from "@/components/profile/ProfileSummaryCard";
import { LanguagePickerModal } from "@/components/settings/LanguagePickerModal";
import { StepGoalModal } from "@/components/settings/StepGoalModal";
import { APP_VERSION } from "@/constants/appVersion";
import { Pixelify } from "@/constants/fonts";
import { LUA_GREEN } from "@/constants/mapAssets";
import { MONETIZATION_ENABLED } from "@/constants/monetization";
import { signOut, useAccount } from "@/lib/account";
import { useAchievements } from "@/lib/achievementsStore";
import { showAppAlert } from "@/lib/appAlert";
import { useBilling } from "@/lib/billing";
import { syncCloudNow, useCloudSyncStatus } from "@/lib/cloudSync";
import { dayKey } from "@/lib/dayKey";
import { useIncomingCount } from "@/lib/friends";
import { useGameStats } from "@/lib/gameStats";
import { getAppLocale } from "@/lib/i18n/formatLocale";
import { useLanguagePreference } from "@/lib/i18n/LanguageProvider";
import { startOnboardingReplay } from "@/lib/onboarding";
import { promptToggleRestMode, showLuarlyPlusLimitPrompt } from "@/lib/plusUpsell";
import { useProfile } from "@/lib/profileStore";
import { useRestMode } from "@/lib/restMode";
import { useDailyStepGoal } from "@/lib/stepGoal";
import { useStatsXp } from "@/lib/xp";
import { useScreenLayout } from "@/lib/screenLayout";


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
  const { gutter } = useScreenLayout();
  const { t } = useTranslation();
  const { languageLabel } = useLanguagePreference();
  const { stats } = useGameStats();
  const { devXpBonus } = useAchievements();
  const statsXp = useStatsXp();
  const { profile } = useProfile();
  const account = useAccount();
  const billing = useBilling();
  const cloudSync = useCloudSyncStatus();
  const restMode = useRestMode();
  const dailyStepGoal = useDailyStepGoal();
  const today = dayKey();
  const resting = restMode.active;
  const lockedOnToday = resting && restMode.activatedDay === today;
  const lockedOffToday = !resting && restMode.deactivatedDay === today;
  const signedIn = account.status === "signedIn";
  const incomingRequests = useIncomingCount();
  const [languageModalVisible, setLanguageModalVisible] = useState(false);
  const [stepGoalModalVisible, setStepGoalModalVisible] = useState(false);

  const xp = Math.max(0, statsXp + devXpBonus);
  const xpLabel = formatXp(xp, getAppLocale());
  const xpProgress = xpBarProgress(xp);


  const onManageProfile = useCallback(() => {
    router.push("/manage-profile");
  }, []);

  const onOpenWardrobe = useCallback(() => {
    router.push("/achievements");
  }, []);

  const onOpenXpBreakdown = useCallback(() => {
    router.push("/xp-breakdown");
  }, []);

  const onOpenAppSettings = useCallback(() => {
    Linking.openSettings();
  }, []);

  const onPressCloudSync = useCallback(() => {
    if (!billing.isPlus) {
      showLuarlyPlusLimitPrompt("cloudSync");
      return;
    }
    if (!signedIn) {
      router.push("/sign-in");
      return;
    }
    if (cloudSync.status === "syncing") return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    void syncCloudNow({ force: true }).then((result) => {
      if (result.ok) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      }
    });
  }, [billing.isPlus, signedIn, cloudSync.status]);

  const cloudSyncSublabel = (() => {
    if (!billing.isPlus) return t("cloudSync.freeSublabel");
    if (!signedIn) return t("cloudSync.signInSublabel");
    if (cloudSync.status === "syncing") return t("cloudSync.syncing");
    if (cloudSync.status === "preview") return t("cloudSync.previewSublabel");
    if (cloudSync.status === "error") return t("cloudSync.errorSublabel");
    if (cloudSync.lastSyncedAtMs != null) {
      const diffMs = Math.max(0, Date.now() - cloudSync.lastSyncedAtMs);
      const mins = Math.floor(diffMs / 60_000);
      if (mins < 1) return t("cloudSync.syncedJustNow");
      if (mins < 60) return t("cloudSync.syncedMinsAgo", { count: mins });
      const hours = Math.floor(mins / 60);
      if (hours < 24) return t("cloudSync.syncedHoursAgo", { count: hours });
      const formatted = new Date(cloudSync.lastSyncedAtMs).toLocaleDateString(getAppLocale(), {
        month: "short",
        day: "numeric",
      });
      return t("cloudSync.syncedOnDate", { date: formatted });
    }
    return t("cloudSync.readySublabel");
  })();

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
          paddingHorizontal: gutter(20),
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
          onOpenXpBreakdown={onOpenXpBreakdown}
          goalsDone={stats.goalsDone}
          goalsTotal={stats.goalsTotal}
          goalStreak={stats.goalStreak}
          stepsToday={stats.stepsToday}
          distanceMiles={stats.distanceMiles}
          hoursWorked={stats.hoursStudied}
          isPlus={billing.isPlus}
        />

        {/* Luarly+ Membership Entry Card */}
        {MONETIZATION_ENABLED ? (
          <Pressable
            onPress={() => router.push("/luarly-plus")}
            accessibilityRole="button"
            accessibilityLabel={
              billing.isPlus
                ? t("profile.luarlyPlus.activeTitle")
                : t("profile.luarlyPlus.upgradeTitle")
            }
            className="mb-4 overflow-hidden rounded-2xl active:opacity-85"
            style={{
              shadowColor: "#000",
              shadowOffset: { width: 0, height: 2 },
              shadowOpacity: 0.05,
              shadowRadius: 8,
              elevation: 2,
            }}
          >
            <LinearGradient
              colors={billing.isPlus ? ["#ffffff", "#f4fbf7"] : ["#ffffff", "#fdfaf0"]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 12,
                paddingHorizontal: 16,
                paddingVertical: 14,
                borderWidth: 1,
                borderColor: billing.isPlus ? "#d1fae5" : "#efe6cc",
                borderRadius: 16,
              }}
            >
              <View
                className="size-9 items-center justify-center rounded-xl"
                style={{ backgroundColor: billing.isPlus ? "#ecfdf5" : "#fbf3d5" }}
              >
                <Ionicons
                  name="sparkles-outline"
                  size={19}
                  color={billing.isPlus ? LUA_GREEN : "#b4831d"}
                />
              </View>
              <View className="min-w-0 flex-1">
                <Text
                  className="text-sm text-neutral-900"
                  style={{ fontFamily: Pixelify.semibold }}
                >
                  {billing.isPlus
                    ? t("profile.luarlyPlus.activeTitle")
                    : billing.winbackEligible
                      ? t("profile.luarlyPlus.winbackTitle")
                      : t("profile.luarlyPlus.upgradeTitle")}
                </Text>
                <Text
                  className="mt-0.5 text-xs text-neutral-500"
                  style={{ fontFamily: Pixelify.regular }}
                  numberOfLines={1}
                >
                  {billing.isPlus
                    ? t("profile.luarlyPlus.activeSubtitle")
                    : billing.winbackEligible
                      ? t("profile.luarlyPlus.winbackSubtitle")
                      : t("profile.luarlyPlus.upgradeSubtitle")}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color="#a3a3a3" />
            </LinearGradient>
          </Pressable>
        ) : null}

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
          {/* Cloud Backup is Luarly+ only, so the free build leaves it out. */}
          {MONETIZATION_ENABLED ? (
            <>
              <View className="mx-4 h-px bg-neutral-100" />
              <SettingRow
                icon={
                  cloudSync.status === "synced" && billing.isPlus && signedIn
                    ? "cloud-done-outline"
                    : "cloud-upload-outline"
                }
                label={t("cloudSync.rowLabel")}
                sublabel={cloudSyncSublabel}
                onPress={onPressCloudSync}
                tintColor="#0284c7"
                rightElement={
                  !billing.isPlus ? (
                    <View
                      className="flex-row items-center gap-1 rounded-full px-2 py-0.5"
                      style={{ backgroundColor: "#fef3c7", borderWidth: 1, borderColor: "#f3d98b" }}
                    >
                      <Ionicons name="sparkles" size={10} color="#b45309" />
                      <Text style={{ fontFamily: Pixelify.bold, fontSize: 10, color: "#92400e" }}>
                        {t("luarlyPlus.limits.plusBadge")}
                      </Text>
                    </View>
                  ) : !signedIn ? (
                    <Ionicons name="chevron-forward" size={18} color="#a3a3a3" />
                  ) : cloudSync.status === "syncing" ? (
                    <ActivityIndicator size="small" color="#0284c7" />
                  ) : (
                    <View
                      className="rounded-full px-2.5 py-1"
                      style={{
                        backgroundColor: cloudSync.status === "error" ? "#fef2f2" : "#f0f9ff",
                        borderWidth: 1,
                        borderColor: cloudSync.status === "error" ? "#fecaca" : "#bae6fd",
                      }}
                    >
                      <Text
                        style={{
                          fontFamily: Pixelify.bold,
                          fontSize: 11,
                          color: cloudSync.status === "error" ? "#dc2626" : "#0369a1",
                        }}
                      >
                        {cloudSync.status === "error" ? t("cloudSync.retryCta") : t("cloudSync.syncNowCta")}
                      </Text>
                    </View>
                  )
                }
              />
            </>
          ) : null}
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
        </SectionCard>

        <Text
          className="mb-2 ml-1 text-xs uppercase tracking-widest text-neutral-400"
          style={{ fontFamily: Pixelify.semibold }}
        >
          {t("profile.sections.preferences")}
        </Text>
        <SectionCard>
          {/* Rest Mode and a custom step goal are Luarly+ only, so the free build leaves them out. */}
          {MONETIZATION_ENABLED ? (
            <>
              <SettingRow
                icon={resting ? "shield-checkmark" : "shield-checkmark-outline"}
                label={t("restMode.title")}
                sublabel={
                  !billing.isPlus
                    ? t("restMode.freeSublabel")
                    : resting
                      ? lockedOnToday
                        ? t("restMode.lockedOnSublabel")
                        : t("restMode.activeSublabel")
                      : lockedOffToday
                        ? t("restMode.lockedOffSublabel")
                        : t("restMode.offSublabel")
                }
                onPress={() => promptToggleRestMode(billing.isPlus)}
                tintColor="#0d9488"
                rightElement={
                  !billing.isPlus ? (
                    <View
                      className="flex-row items-center gap-1 rounded-full px-2 py-0.5"
                      style={{ backgroundColor: "#fef3c7", borderWidth: 1, borderColor: "#f3d98b" }}
                    >
                      <Ionicons name="sparkles" size={10} color="#b45309" />
                      <Text style={{ fontFamily: Pixelify.bold, fontSize: 10, color: "#92400e" }}>
                        {t("luarlyPlus.limits.plusBadge")}
                      </Text>
                    </View>
                  ) : resting ? (
                    <View
                      className="flex-row items-center gap-1 rounded-full px-2.5 py-1"
                      style={{ backgroundColor: "#0d9488" }}
                    >
                      {lockedOnToday ? <Ionicons name="lock-closed" size={10} color="#ffffff" /> : null}
                      <Text style={{ fontFamily: Pixelify.bold, fontSize: 11, color: "#ffffff" }}>
                        {t("restMode.onBadge")}
                      </Text>
                    </View>
                  ) : (
                    <View
                      className="rounded-full px-2.5 py-1"
                      style={{
                        backgroundColor: lockedOffToday ? "#f5f5f5" : "#fafafa",
                        borderWidth: 1,
                        borderColor: "#e5e5e5",
                      }}
                    >
                      <Text
                        style={{
                          fontFamily: Pixelify.bold,
                          fontSize: 11,
                          color: lockedOffToday ? "#a3a3a3" : "#525252",
                        }}
                      >
                        {t("restMode.offBadge")}
                      </Text>
                    </View>
                  )
                }
              />
              <View className="mx-4 h-px bg-neutral-100" />
              <SettingRow
                icon="walk-outline"
                label={t("stepGoal.rowLabel")}
                sublabel={t("stepGoal.rowSublabel", { steps: formatXp(dailyStepGoal, getAppLocale()) })}
                onPress={() => {
                  if (!billing.isPlus) {
                    showLuarlyPlusLimitPrompt("customStepGoal");
                    return;
                  }
                  setStepGoalModalVisible(true);
                }}
                rightElement={
                  !billing.isPlus ? (
                    <View
                      className="flex-row items-center gap-1 rounded-full px-2 py-0.5"
                      style={{ backgroundColor: "#fef3c7", borderWidth: 1, borderColor: "#f3d98b" }}
                    >
                      <Ionicons name="sparkles" size={10} color="#b45309" />
                      <Text style={{ fontFamily: Pixelify.bold, fontSize: 10, color: "#92400e" }}>
                        {t("luarlyPlus.limits.plusBadge")}
                      </Text>
                    </View>
                  ) : undefined
                }
              />
              <View className="mx-4 h-px bg-neutral-100" />
            </>
          ) : null}
          <SettingRow
            icon="notifications-outline"
            label={t("profile.rows.notifications")}
            sublabel={t("profile.rows.notificationsSublabel")}
            onPress={() => router.push("/notification-settings")}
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
            icon="sparkles-outline"
            label={t("profile.rows.replayOnboarding")}
            onPress={startOnboardingReplay}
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
      <StepGoalModal
        visible={stepGoalModalVisible}
        onClose={() => setStepGoalModalVisible(false)}
      />
    </View>
  );
}
