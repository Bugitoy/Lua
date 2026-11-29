import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { LinearGradient } from "expo-linear-gradient";
import { Pedometer } from "expo-sensors";
import { StatusBar } from "expo-status-bar";
import { memo, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  ActivityIndicator,
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Easing,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { MOTION, SpringPressable } from "@/components/onboarding/motion";
import { OnboardingSpriteProvider, V2 } from "@/components/onboarding/v2/shared";
import {
  AddGoalCard,
  EarnXpAndCustomizeCard,
  KeepHealthyCard,
  MeetLuaStage,
  WalkWithLuaCard,
} from "@/components/onboarding/v2/TourCardsPart1";
import {
  FriendsCard,
  NameStage,
  PermissionsStage,
  StatsCard,
} from "@/components/onboarding/v2/TourCardsPart2";
import { Pixelify } from "@/constants/fonts";
import { ensureForegroundLocationPermission } from "@/lib/locationPermission";
import { setPermissionPromptDeferred } from "@/lib/onboarding";
import { DEFAULT_PROFILE, getProfile, loadProfile, updateProfile } from "@/lib/profileStore";
import { useScreenLayout } from "@/lib/screenLayout";

type OnboardingFlowProps = {
  /** `"firstLaunch"` runs on initial install; `"replay"` opens from Profile with a close control. */
  mode: "firstLaunch" | "replay";
  /** Called right before the exit transition so the parent can mount the main app underneath. */
  onRevealMidpoint: () => void;
  /** Called once the exit fade finishes cleanly. */
  onFinished: () => void;
};

const TOTAL_SCREENS = 9;
const TOUR_STEPS = 6;
const TOUR_DOT_COUNT = 7;
const NAME_SCREEN_INDEX = 7;
const PERMISSIONS_SCREEN_INDEX = 8;

const SLIDE_TIMING = {
  duration: 320,
  easing: Easing.out(Easing.cubic),
};

function ProgressDot({ active }: { active: boolean }) {
  const widthAnim = useSharedValue(active ? 22 : 7);

  useEffect(() => {
    widthAnim.value = withSpring(active ? 22 : 7, MOTION.springSnappy);
  }, [active, widthAnim]);

  const style = useAnimatedStyle(() => ({
    width: widthAnim.value,
  }));

  return (
    <Animated.View
      style={[
        {
          height: 7,
          borderRadius: 4,
          backgroundColor: active ? V2.green : "#D1D5DB",
        },
        style,
      ]}
    />
  );
}

/**
 * Single page slot inside the continuous horizontal pager.
 * Applies subtle GPU opacity & scale depth based on live scroll offset so
 * adjacent screens glide past each other with zero unmount/remount flash.
 */
const PagerSlot = memo(function PagerSlot({
  index,
  width,
  pagerOffset,
  mounted,
  children,
}: {
  index: number;
  width: number;
  pagerOffset: SharedValue<number>;
  mounted: boolean;
  children: ReactNode;
}) {
  const slotStyle = useAnimatedStyle(() => {
    const dist = Math.abs(pagerOffset.value - index);
    const opacity = interpolate(dist, [0, 0.75, 1.1], [1, 0.35, 0], "clamp");
    const scale = interpolate(dist, [0, 1], [1, 0.96], "clamp");
    return {
      opacity,
      transform: [{ scale }],
    };
  });

  return (
    <View style={{ width, flex: 1 }}>
      {mounted ? (
        <Animated.View
          style={[
            {
              flex: 1,
              alignItems: "center",
              justifyContent: "space-evenly",
              paddingHorizontal: 28,
              paddingBottom: 6,
            },
            slotStyle,
          ]}
        >
          {children}
        </Animated.View>
      ) : null}
    </View>
  );
});

/**
 * Luarly Onboarding v2 — continuous UI-thread horizontal sliding pager
 * with pre-mounted neighbor pages and shared preloaded Skia sprites for
 * zero-flash transitions between all 9 screens.
 */
function OnboardingFlowInner({
  mode,
  onRevealMidpoint,
  onFinished,
}: OnboardingFlowProps) {
  const { width: vw, height: vh } = useWindowDimensions();
  const { gutter } = useScreenLayout();
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();

  const [step, setStep] = useState(0);
  // Keeps the departing page mounted until its slide animation settles.
  const [settledStep, setSettledStep] = useState(0);
  const [displayName, setDisplayName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [exiting, setExiting] = useState(false);
  const hydratedRef = useRef(false);
  const finishedOnceRef = useRef(false);

  /** Continuous page index in [0 .. TOTAL_SCREENS - 1] driving the horizontal track on UI thread. */
  const pagerOffset = useSharedValue(0);
  const pagerFade = useSharedValue(1);
  const keyboardLift = useSharedValue(0);
  const exitOpacity = useSharedValue(1);
  const exitScale = useSharedValue(1);
  const stepSV = useSharedValue(0);

  useEffect(() => {
    void loadProfile().then(() => {
      if (hydratedRef.current) return;
      hydratedRef.current = true;
      const profile = getProfile();
      if (profile.displayName && profile.displayName !== DEFAULT_PROFILE.displayName) {
        setDisplayName(profile.displayName);
      }
    });
  }, []);

  useEffect(() => {
    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const showSub = Keyboard.addListener(showEvent, (e) => {
      keyboardLift.value = withTiming(-Math.min(e.endCoordinates.height * 0.52, 185), {
        duration: 240,
        easing: MOTION.easeOutCubic,
      });
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      keyboardLift.value = withTiming(0, { duration: 220, easing: MOTION.easeOutCubic });
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [keyboardLift]);

  const markSettled = useCallback((target: number) => {
    setSettledStep(target);
  }, []);

  const persistNameIfEntered = useCallback(async () => {
    const trimmed = displayName.trim();
    if (trimmed) {
      await updateProfile({ displayName: trimmed });
    }
  }, [displayName]);

  /** Smoothly slides to an adjacent page, or cleanly cross-fades on multi-page jumps (Skip). */
  const navigateTo = useCallback(
    (nextIndex: number) => {
      const clamped = Math.max(0, Math.min(TOTAL_SCREENS - 1, nextIndex));
      if (clamped === step) return;
      Keyboard.dismiss();
      if (step === NAME_SCREEN_INDEX) {
        void persistNameIfEntered();
      }

      const jumpDist = Math.abs(clamped - step);
      stepSV.value = clamped;

      if (jumpDist === 1) {
        setStep(clamped);
        pagerOffset.value = withTiming(clamped, SLIDE_TIMING, (done) => {
          if (done) runOnJS(markSettled)(clamped);
        });
      } else {
        // Multi-step jump (Skip -> Name): brief opacity dip so we never slide over unmounted pages
        pagerFade.value = withTiming(0, { duration: 130, easing: Easing.out(Easing.quad) }, (done) => {
          if (!done) return;
          pagerOffset.value = clamped;
          runOnJS(setStep)(clamped);
          runOnJS(markSettled)(clamped);
          pagerFade.value = withDelay(
            50,
            withTiming(1, { duration: 220, easing: Easing.out(Easing.cubic) }),
          );
        });
      }
    },
    [step, persistNameIfEntered, stepSV, pagerOffset, pagerFade, markSettled],
  );

  const markFinishedOnce = useCallback(() => {
    if (finishedOnceRef.current) return;
    finishedOnceRef.current = true;
    onFinished();
  }, [onFinished]);

  const finishWithFade = useCallback(() => {
    setExiting(true);
    onRevealMidpoint();
    exitScale.value = withTiming(1.03, { duration: 300, easing: Easing.out(Easing.cubic) });
    exitOpacity.value = withTiming(
      0,
      { duration: 300, easing: Easing.out(Easing.cubic) },
      (done) => {
        if (done) runOnJS(markFinishedOnce)();
      },
    );
    // Guarantee overlay unmount even if Android/Reanimated interrupts the fade callback.
    setTimeout(markFinishedOnce, 380);
  }, [onRevealMidpoint, markFinishedOnce, exitOpacity, exitScale]);

  const handleNext = useCallback(() => {
    if (step < TOTAL_SCREENS - 1) {
      navigateTo(step + 1);
    }
  }, [step, navigateTo]);

  const handleBack = useCallback(() => {
    if (step > 0) {
      navigateTo(step - 1);
    }
  }, [step, navigateTo]);

  const handleSkip = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    navigateTo(NAME_SCREEN_INDEX);
  }, [navigateTo]);

  const handleAllowAccess = useCallback(async () => {
    if (submitting) return;
    Keyboard.dismiss();
    setSubmitting(true);
    try {
      await persistNameIfEntered();
      setPermissionPromptDeferred(false);

      await ensureForegroundLocationPermission({ force: true });
      try {
        if (await Pedometer.isAvailableAsync()) {
          const current = await Pedometer.getPermissionsAsync();
          if (!current.granted && current.canAskAgain) {
            await Pedometer.requestPermissionsAsync();
          }
        }
      } catch {
        // Devices without a pedometer fall back to GPS step estimation.
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } finally {
      setSubmitting(false);
      finishWithFade();
    }
  }, [submitting, persistNameIfEntered, finishWithFade]);

  const handleMaybeLater = useCallback(async () => {
    if (submitting) return;
    Keyboard.dismiss();
    setSubmitting(true);
    try {
      await persistNameIfEntered();
      setPermissionPromptDeferred(true);
    } finally {
      setSubmitting(false);
      finishWithFade();
    }
  }, [submitting, persistNameIfEntered, finishWithFade]);

  const commitSwipeStep = useCallback(
    (target: number) => {
      if (step === NAME_SCREEN_INDEX) {
        void persistNameIfEntered();
      }
      setStep(target);
    },
    [step, persistNameIfEntered],
  );

  // Live 1:1 finger-tracking horizontal swipe gesture
  const swipeGesture = Gesture.Pan()
    .enabled(step !== NAME_SCREEN_INDEX && !submitting)
    .activeOffsetX([-14, 14])
    .failOffsetY([-22, 22])
    .onUpdate((e) => {
      "worklet";
      const base = stepSV.value;
      const raw = base - e.translationX / Math.max(1, vw);
      // Soft rubber-band resistance at the first and last pages
      if (raw < 0) {
        pagerOffset.value = raw * 0.25;
      } else if (raw > TOTAL_SCREENS - 1) {
        pagerOffset.value = TOTAL_SCREENS - 1 + (raw - (TOTAL_SCREENS - 1)) * 0.25;
      } else {
        pagerOffset.value = raw;
      }
    })
    .onEnd((e) => {
      "worklet";
      const base = stepSV.value;
      let target = base;
      const threshold = vw * 0.22;
      if ((e.translationX < -threshold || e.velocityX < -550) && base < TOTAL_SCREENS - 1) {
        target = base + 1;
      } else if ((e.translationX > threshold || e.velocityX > 550) && base > 0) {
        target = base - 1;
      }
      stepSV.value = target;
      if (target !== base) {
        runOnJS(commitSwipeStep)(target);
      }
      pagerOffset.value = withTiming(target, SLIDE_TIMING, (done) => {
        if (done) runOnJS(markSettled)(target);
      });
    });

  const containerExitStyle = useAnimatedStyle(() => ({
    opacity: exitOpacity.value,
    transform: [{ scale: exitScale.value }],
  }));

  const trackStyle = useAnimatedStyle(() => ({
    opacity: pagerFade.value,
    transform: [{ translateX: -pagerOffset.value * vw }],
  }));

  const nameLiftStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: keyboardLift.value }],
  }));

  // Consistent responsive geometry across all pages so cards align horizontally while sliding
  const topInset = Math.max(insets.top, 12);
  const bottomInset = Math.max(insets.bottom, 16);
  const headerH = topInset + 8 + 44;
  const footerReserve = 132 + bottomInset;
  const availH = Math.max(420, vh - headerH - footerReserve);

  const cardScale = Math.min(1, (vw - 56) / 300, Math.max(0.66, (availH - 178) / 400));
  const heroScale = Math.min(1, vw / 390, Math.max(0.7, (availH - 220) / 315));
  const permHeroScale = Math.min(1, vw / 390, Math.max(0.64, (availH - 235) / 286));

  const trimmedName = displayName.trim();
  const greetingName = trimmedName || t("onboarding.screen9.defaultName");

  const primaryCtaLabel =
    step === 0
      ? t("onboarding.screen1.cta")
      : step === 6
        ? t("onboarding.screen8.cta")
        : step === PERMISSIONS_SCREEN_INDEX
          ? mode === "replay"
            ? t("onboarding.screen10.replaySaveButton")
            : t("onboarding.screen10.allowButton")
          : t("onboarding.next");

  const showBack = step > 0;
  const showSkip = step <= TOUR_STEPS;

  // Keep current page, immediate neighbors, and departing page mounted so transitions never flash
  const isMounted = (idx: number) =>
    Math.abs(idx - step) <= 1 || idx === settledStep;

  const renderTourCopy = (tourStepNum: number, titleKey: string, bodyKey: string) => (
    <View style={{ width: "100%", alignItems: "center", gap: 10 }}>
      <View
        style={{
          height: 26,
          paddingHorizontal: 12,
          borderRadius: 13,
          backgroundColor: V2.greenLight,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Text
          style={{
            fontFamily: Pixelify.semibold,
            fontSize: 12,
            color: V2.greenDark,
            letterSpacing: 1,
          }}
        >
          {t("onboarding.stepBadge", { step: tourStepNum, total: TOUR_STEPS })}
        </Text>
      </View>
      <Text
        style={{
          fontFamily: Pixelify.bold,
          fontSize: 28,
          lineHeight: 34,
          color: V2.ink,
          textAlign: "center",
        }}
      >
        {t(titleKey)}
      </Text>
      <Text
        style={{
          fontFamily: Pixelify.regular,
          fontSize: 16,
          lineHeight: 24,
          color: V2.body,
          textAlign: "center",
          maxWidth: 304,
        }}
      >
        {t(bodyKey)}
      </Text>
    </View>
  );

  return (
    <Animated.View
      pointerEvents={exiting ? "none" : "auto"}
      style={[StyleSheet.absoluteFill, { zIndex: 50 }, containerExitStyle]}
    >
      <StatusBar style="dark" />
      <LinearGradient
        colors={[V2.greenMint, V2.white]}
        locations={[0, 0.58]}
        style={StyleSheet.absoluteFill}
      />

      {/* Top Navigation Bar */}
      <View
        style={{
          marginTop: topInset + 8,
          paddingHorizontal: 20,
          height: 44,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          zIndex: 10,
        }}
      >
        {showBack ? (
          <SpringPressable
            onPress={handleBack}
            accessibilityRole="button"
            accessibilityLabel={t("onboarding.back")}
            style={{
              width: 44,
              height: 44,
              borderRadius: 22,
              backgroundColor: "#FFFFFF",
              alignItems: "center",
              justifyContent: "center",
              shadowColor: "#111827",
              shadowOffset: { width: 0, height: 1 },
              shadowOpacity: 0.08,
              shadowRadius: 4,
              elevation: 2,
            }}
          >
            <Ionicons name="chevron-back" size={20} color="#374151" />
          </SpringPressable>
        ) : (
          <View style={{ width: 44, height: 44 }} />
        )}

        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          {showSkip ? (
            <Pressable
              onPress={handleSkip}
              hitSlop={10}
              style={{ height: 44, justifyContent: "center", paddingHorizontal: 6 }}
            >
              <Text style={{ fontFamily: Pixelify.regular, fontSize: 15, color: V2.body }}>
                {t("onboarding.skip")}
              </Text>
            </Pressable>
          ) : null}

          {mode === "replay" ? (
            <SpringPressable
              onPress={finishWithFade}
              accessibilityRole="button"
              accessibilityLabel={t("common.cancel")}
              style={{
                width: 40,
                height: 40,
                borderRadius: 20,
                backgroundColor: "#FFFFFF",
                alignItems: "center",
                justifyContent: "center",
                shadowColor: "#111827",
                shadowOffset: { width: 0, height: 1 },
                shadowOpacity: 0.08,
                shadowRadius: 4,
                elevation: 2,
              }}
            >
              <Ionicons name="close" size={18} color="#374151" />
            </SpringPressable>
          ) : null}
        </View>
      </View>

      {/* Continuous UI-Thread Horizontal Sliding Track */}
      <GestureDetector gesture={swipeGesture}>
        <View style={{ flex: 1, overflow: "hidden" }}>
          <Animated.View
            style={[
              {
                flex: 1,
                flexDirection: "row",
                width: vw * TOTAL_SCREENS,
              },
              trackStyle,
            ]}
          >
            {/* 0: Meet Lua */}
            <PagerSlot index={0} width={vw} pagerOffset={pagerOffset} mounted={isMounted(0)}>
              <MeetLuaStage
                bubbleText={t("onboarding.screen1.bubble")}
                scale={heroScale}
                active={step === 0}
              />
              <View style={{ width: "100%", alignItems: "center", gap: 10 }}>
                <Text
                  style={{
                    fontFamily: Pixelify.bold,
                    fontSize: 44,
                    color: V2.greenDark,
                    letterSpacing: 1,
                    lineHeight: 46,
                  }}
                >
                  {t("onboarding.brandName")}
                </Text>
                <Text
                  style={{
                    fontFamily: Pixelify.bold,
                    fontSize: 24,
                    lineHeight: 29,
                    color: V2.ink,
                    textAlign: "center",
                  }}
                >
                  {t("onboarding.screen1.title")}
                </Text>
                <Text
                  style={{
                    fontFamily: Pixelify.regular,
                    fontSize: 16,
                    lineHeight: 24,
                    color: V2.body,
                    textAlign: "center",
                    maxWidth: 304,
                  }}
                >
                  {t("onboarding.screen1.body")}
                </Text>
              </View>
            </PagerSlot>

            {/* 1: Step 1 · Add a goal */}
            <PagerSlot index={1} width={vw} pagerOffset={pagerOffset} mounted={isMounted(1)}>
              <AddGoalCard scale={cardScale} active={step === 1} />
              {renderTourCopy(1, "onboarding.screen2.title", "onboarding.screen2.body")}
            </PagerSlot>

            {/* 2: Step 2 · Walk there with Lua */}
            <PagerSlot index={2} width={vw} pagerOffset={pagerOffset} mounted={isMounted(2)}>
              <WalkWithLuaCard scale={cardScale} active={step === 2} />
              {renderTourCopy(2, "onboarding.screen3.title", "onboarding.screen3.body")}
            </PagerSlot>

            {/* 3: Step 3 · Earn XP, unlock gear */}
            <PagerSlot index={3} width={vw} pagerOffset={pagerOffset} mounted={isMounted(3)}>
              <EarnXpAndCustomizeCard scale={cardScale} active={step === 3} />
              {renderTourCopy(3, "onboarding.screen4.title", "onboarding.screen4.body")}
            </PagerSlot>

            {/* 4: Step 4 · Keep Lua healthy */}
            <PagerSlot index={4} width={vw} pagerOffset={pagerOffset} mounted={isMounted(4)}>
              <KeepHealthyCard scale={cardScale} active={step === 4} />
              {renderTourCopy(4, "onboarding.screen5.title", "onboarding.screen5.body")}
            </PagerSlot>

            {/* 5: Step 5 · Bring your friends */}
            <PagerSlot index={5} width={vw} pagerOffset={pagerOffset} mounted={isMounted(5)}>
              <FriendsCard scale={cardScale} active={step === 5} />
              {renderTourCopy(5, "onboarding.screen7.title", "onboarding.screen7.body")}
            </PagerSlot>

            {/* 6: Step 6 · See your progress */}
            <PagerSlot index={6} width={vw} pagerOffset={pagerOffset} mounted={isMounted(6)}>
              <StatsCard scale={cardScale} active={step === 6} />
              {renderTourCopy(6, "onboarding.screen8.title", "onboarding.screen8.body")}
            </PagerSlot>

            {/* 7: What should Lua call you? */}
            <PagerSlot index={7} width={vw} pagerOffset={pagerOffset} mounted={isMounted(7)}>
              <Animated.View
                style={[
                  { width: "100%", flex: 1, alignItems: "center", justifyContent: "space-evenly" },
                  nameLiftStyle,
                ]}
              >
                <NameStage
                  greeting={t("onboarding.screen9.bubble", { name: greetingName })}
                  scale={heroScale}
                  active={step === 7}
                />
                <View style={{ width: "100%", alignItems: "center", gap: 12 }}>
                  <Text
                    style={{
                      fontFamily: Pixelify.bold,
                      fontSize: 28,
                      lineHeight: 34,
                      color: V2.ink,
                      textAlign: "center",
                    }}
                  >
                    {t("onboarding.screen9.title")}
                  </Text>
                  <Text
                    style={{
                      fontFamily: Pixelify.regular,
                      fontSize: 16,
                      lineHeight: 24,
                      color: V2.body,
                      textAlign: "center",
                      maxWidth: 304,
                    }}
                  >
                    {t("onboarding.screen9.body")}
                  </Text>
                  <View
                    style={{
                      marginTop: 8,
                      width: "100%",
                      maxWidth: 300,
                      height: 56,
                      paddingHorizontal: 16,
                      borderRadius: 18,
                      borderWidth: 2,
                      borderColor: trimmedName ? V2.green : V2.border,
                      backgroundColor: "#FFFFFF",
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 10,
                    }}
                  >
                    <Ionicons name="person-outline" size={18} color={V2.muted} />
                    <TextInput
                      value={displayName}
                      onChangeText={setDisplayName}
                      placeholder={t("onboarding.screen9.placeholder")}
                      placeholderTextColor={V2.muted}
                      maxLength={16}
                      autoCapitalize="words"
                      returnKeyType="done"
                      onSubmitEditing={handleNext}
                      accessibilityLabel={t("onboarding.screen9.placeholder")}
                      style={{
                        flex: 1,
                        fontFamily: Pixelify.regular,
                        fontSize: 17,
                        color: V2.ink,
                        paddingVertical: 0,
                      }}
                    />
                  </View>
                </View>
              </Animated.View>
            </PagerSlot>

            {/* 8: Let Lua walk with you (Prominent Disclosure) */}
            <PagerSlot index={8} width={vw} pagerOffset={pagerOffset} mounted={isMounted(8)}>
              <PermissionsStage scale={permHeroScale} active={step === 8} />
              <View style={{ width: "100%", alignItems: "center", gap: 12 }}>
                <Text
                  style={{
                    fontFamily: Pixelify.bold,
                    fontSize: 28,
                    lineHeight: 34,
                    color: V2.ink,
                    textAlign: "center",
                  }}
                >
                  {t("onboarding.screen10.title")}
                </Text>
                <Text
                  style={{
                    fontFamily: Pixelify.regular,
                    fontSize: 16,
                    lineHeight: 24,
                    color: V2.body,
                    textAlign: "center",
                    maxWidth: 304,
                  }}
                >
                  {t("onboarding.screen10.body")}
                </Text>

                <View style={{ marginTop: 10, width: "100%", maxWidth: 308, gap: 16 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
                    <View
                      style={{
                        width: 44,
                        height: 44,
                        borderRadius: 14,
                        backgroundColor: V2.greenMint,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Ionicons name="location-outline" size={22} color={V2.green} />
                    </View>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={{ fontFamily: Pixelify.bold, fontSize: 15, color: V2.ink }}>
                        {t("onboarding.screen10.locationTitle")}
                      </Text>
                      <Text
                        style={{
                          fontFamily: Pixelify.regular,
                          fontSize: 13,
                          lineHeight: 18,
                          color: V2.body,
                        }}
                      >
                        {t("onboarding.screen10.locationBody")}
                      </Text>
                    </View>
                  </View>

                  <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
                    <View
                      style={{
                        width: 44,
                        height: 44,
                        borderRadius: 14,
                        backgroundColor: V2.greenMint,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Ionicons name="walk-outline" size={22} color={V2.green} />
                    </View>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={{ fontFamily: Pixelify.bold, fontSize: 15, color: V2.ink }}>
                        {t("onboarding.screen10.motionTitle")}
                      </Text>
                      <Text
                        style={{
                          fontFamily: Pixelify.regular,
                          fontSize: 13,
                          lineHeight: 18,
                          color: V2.body,
                        }}
                      >
                        {t("onboarding.screen10.motionBody")}
                      </Text>
                    </View>
                  </View>
                </View>
              </View>
            </PagerSlot>
          </Animated.View>
        </View>
      </GestureDetector>

      {/* Bottom Tour Dots & 56px Primary Button (a centred 480 dp column on tablets) */}
      <View
        style={{
          paddingHorizontal: gutter(24, 480),
          paddingBottom: bottomInset + (step === PERMISSIONS_SCREEN_INDEX ? 6 : 22),
          paddingTop: 6,
          gap: 18,
        }}
      >
        {step < TOUR_DOT_COUNT ? (
          <View
            accessibilityLabel={`Step ${step + 1} of ${TOUR_DOT_COUNT}`}
            style={{ flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 6 }}
          >
            {Array.from({ length: TOUR_DOT_COUNT }, (_, idx) => (
              <ProgressDot key={idx} active={idx === step} />
            ))}
          </View>
        ) : null}

        <View style={{ gap: 6 }}>
          <SpringPressable
            onPress={step === PERMISSIONS_SCREEN_INDEX ? handleAllowAccess : handleNext}
            disabled={submitting}
            style={{
              height: 56,
              borderRadius: 18,
              backgroundColor: V2.green,
              alignItems: "center",
              justifyContent: "center",
              shadowColor: V2.green,
              shadowOffset: { width: 0, height: 8 },
              shadowOpacity: 0.28,
              shadowRadius: 16,
              elevation: 6,
              opacity: submitting ? 0.75 : 1,
            }}
          >
            {submitting ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={{ fontFamily: Pixelify.bold, fontSize: 17, color: "#FFFFFF" }}>
                {primaryCtaLabel}
              </Text>
            )}
          </SpringPressable>

          {step === PERMISSIONS_SCREEN_INDEX && mode === "firstLaunch" ? (
            <Pressable
              onPress={handleMaybeLater}
              disabled={submitting}
              style={{ height: 36, alignItems: "center", justifyContent: "center" }}
            >
              <Text style={{ fontFamily: Pixelify.regular, fontSize: 14, color: V2.body }}>
                {t("onboarding.screen10.maybeLater")}
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </Animated.View>
  );
}

export function OnboardingFlow(props: OnboardingFlowProps) {
  return (
    <OnboardingSpriteProvider>
      <OnboardingFlowInner {...props} />
    </OnboardingSpriteProvider>
  );
}
