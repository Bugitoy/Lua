import "@/global.css";
import "@/lib/i18n";
import {
  PixelifySans_400Regular,
  PixelifySans_500Medium,
  PixelifySans_600SemiBold,
  PixelifySans_700Bold,
} from "@expo-google-fonts/pixelify-sans";
import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { useCallback, useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";

import { CoopCelebrationBanner } from "@/components/coop/CoopCelebrationBanner";
import { OnboardingFlow } from "@/components/onboarding/OnboardingFlow";
import { GoalCheckInSync } from "@/components/schedule/GoalCheckInSync";
import { AppAlertHost } from "@/components/settings/AppAlertHost";
import { useDayRollover } from "@/hooks/useDayRollover";
import { AccountSync } from "@/lib/AccountSync";
import { useBackgroundTracking } from "@/lib/backgroundTracking";
import { startGoalNotifications } from "@/lib/goalNotifications";
import { LanguageProvider } from "@/lib/i18n/LanguageProvider";
import { initMonitoring, wrapRootComponent } from "@/lib/monitoring";
import {
  completeOnboarding,
  stopOnboardingReplay,
  useOnboardingState,
} from "@/lib/onboarding";
import { ProfileProvider } from "@/lib/ProfileProvider";

initMonitoring();
void SplashScreen.preventAutoHideAsync();

/**
 * Mounted ONLY after onboarding (and its prominent location/motion disclosure)
 * has been completed, guaranteeing no OS permission dialogs fire beforehand.
 */
function MainAppShell() {
  // Counts steps, loads saved health/XP, and grades each day at midnight
  useDayRollover();
  useBackgroundTracking();

  useEffect(() => {
    // Goal check-in notifications and the evening reminder
    void startGoalNotifications();
  }, []);

  return (
    <View className="flex-1 font-sans">
      <Stack screenOptions={{ headerShown: false }} />
      <GoalCheckInSync />
      <AccountSync />
      <CoopCelebrationBanner />
      <AppAlertHost />
    </View>
  );
}

function RootLayout() {
  const mountedRef = useRef(true);
  const onboarding = useOnboardingState();
  const [appMounted, setAppMounted] = useState(false);
  const [firstLaunchOverlayActive, setFirstLaunchOverlayActive] = useState(false);
  const resolvedInitialRef = useRef(false);

  const [loaded, error] = useFonts({
    PixelifySans_400Regular,
    PixelifySans_500Medium,
    PixelifySans_600SemiBold,
    PixelifySans_700Bold,
  });

  useEffect(() => {
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!onboarding.loaded || resolvedInitialRef.current) return;
    resolvedInitialRef.current = true;
    if (onboarding.completed) {
      setAppMounted(true);
      setFirstLaunchOverlayActive(false);
    } else {
      setAppMounted(false);
      setFirstLaunchOverlayActive(true);
    }
  }, [onboarding.loaded, onboarding.completed]);

  const ready = (loaded || !!error) && onboarding.loaded;

  useEffect(() => {
    if (!ready) return;
    if (!mountedRef.current) return;
    void SplashScreen.hideAsync();
  }, [ready]);

  const handleFirstLaunchRevealMidpoint = useCallback(() => {
    setAppMounted(true);
    void completeOnboarding();
  }, []);

  const handleFirstLaunchFinished = useCallback(() => {
    setFirstLaunchOverlayActive(false);
  }, []);

  const handleReplayMidpoint = useCallback(() => {
    // Main app is already mounted underneath during replay.
  }, []);

  const handleReplayFinished = useCallback(() => {
    stopOnboardingReplay();
  }, []);

  if (!ready) {
    return null;
  }

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <LanguageProvider>
        <ProfileProvider>
          <View className="flex-1">
            {appMounted ? <MainAppShell /> : null}
            {firstLaunchOverlayActive ? (
              <OnboardingFlow
                mode="firstLaunch"
                onRevealMidpoint={handleFirstLaunchRevealMidpoint}
                onFinished={handleFirstLaunchFinished}
              />
            ) : null}
            {onboarding.replaying ? (
              <OnboardingFlow
                mode="replay"
                onRevealMidpoint={handleReplayMidpoint}
                onFinished={handleReplayFinished}
              />
            ) : null}
          </View>
        </ProfileProvider>
      </LanguageProvider>
    </GestureHandlerRootView>
  );
}

export default wrapRootComponent(RootLayout);
