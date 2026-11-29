import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { LinearGradient } from "expo-linear-gradient";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Dimensions,
  Modal,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AnimatedLuaSprite } from "@/components/achievements/AnimatedLuaSprite";
import { formatXp } from "@/components/achievements/theme";
import { Pixelify } from "@/constants/fonts";
import { getAppLocale } from "@/lib/i18n/formatLocale";
import { setCustomStepGoal, useDailyStepGoal } from "@/lib/stepGoal";
import {
  clampStepGoal,
  MAX_DAILY_STEP_GOAL,
  MIN_DAILY_STEP_GOAL,
  STEP_GOAL_INCREMENT,
} from "@/lib/walkingRules";
import { useSheetFrame } from "@/lib/screenLayout";

const QUICK_PICKS = [6000, 8000, 10000, 12000, 15000] as const;
const SLIDER_TICKS = [4000, 8000, 12000, 16000, 20000] as const;

const THUMB_SIZE = 28;
const TRACK_HEIGHT = 12;
const GOAL_SPAN = MAX_DAILY_STEP_GOAL - MIN_DAILY_STEP_GOAL;
const LUA_DISPLAY_HEIGHT = 42;

const GREEN = "#16A34A";
const GREEN_DARK = "#15803D";
const IOS_SHEET_EASING = Easing.bezier(0.32, 0.72, 0, 1);
const ENTER_BACKDROP_MS = 280;
const ENTER_SHEET_MS = 380;
const EXIT_MS = 260;

type IntensitySpec = {
  key: "easyStart" | "steady" | "active" | "challenging" | "beastMode";
  bg: string;
  fg: string;
};

function intensityFor(steps: number): IntensitySpec {
  if (steps < 6000) return { key: "easyStart", bg: "#DCFCE7", fg: "#15803D" };
  if (steps < 9000) return { key: "steady", bg: "#DCFCE7", fg: "#15803D" };
  if (steps < 12000) return { key: "active", bg: "#DBEAFE", fg: "#1D4ED8" };
  if (steps < 16000) return { key: "challenging", bg: "#FFEDD5", fg: "#C2410C" };
  return { key: "beastMode", bg: "#FEE2E2", fg: "#B91C1C" };
}

function pctFor(steps: number): number {
  return Math.max(0, Math.min(1, (steps - MIN_DAILY_STEP_GOAL) / GOAL_SPAN));
}

function snapToStep(rawSteps: number): number {
  const snapped = Math.round(rawSteps / STEP_GOAL_INCREMENT) * STEP_GOAL_INCREMENT;
  return clampStepGoal(snapped);
}

type StepGoalModalProps = {
  visible: boolean;
  onClose: () => void;
};

export const StepGoalModal = memo(function StepGoalModal(props: StepGoalModalProps) {
  const { visible } = props;
  const [mounted, setMounted] = useState(visible);
  const [prevVisible, setPrevVisible] = useState(visible);
  const [sessionId, setSessionId] = useState(0);

  if (visible !== prevVisible) {
    setPrevVisible(visible);
    if (visible) {
      setMounted(true);
      setSessionId((n) => n + 1);
    }
  }

  const handleExited = useCallback(() => {
    setMounted(false);
  }, []);

  if (!mounted) return null;

  return <StepGoalSheetContent key={sessionId} {...props} onExited={handleExited} />;
});

function StepGoalSheetContent({
  visible,
  onClose,
  onExited,
}: StepGoalModalProps & { onExited: () => void }) {
  const insets = useSafeAreaInsets();
  const sheetFrame = useSheetFrame();
  const { t } = useTranslation();
  const locale = getAppLocale();
  const currentGoal = useDailyStepGoal();
  const reducedMotion = useReducedMotion();

  const [draft, setDraft] = useState(currentGoal);
  const [trackWidth, setTrackWidth] = useState(0);

  const draftRef = useRef(draft);
  draftRef.current = draft;
  const trackWidthRef = useRef(0);
  trackWidthRef.current = trackWidth;

  const progress = useSharedValue(pctFor(currentGoal));
  const trackWidthShared = useSharedValue(0);

  const fallbackTravel = Math.round(Dimensions.get("window").height * 0.7);
  const sheetHeightRef = useRef(0);
  const enteredRef = useRef(false);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const backdropProgress = useSharedValue(0);
  const sheetOffset = useSharedValue(0);
  const sheetOpacity = useSharedValue(0);

  const onSheetLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const h = Math.ceil(e.nativeEvent.layout.height);
      if (h > 0) sheetHeightRef.current = h;
      if (enteredRef.current || !visibleRef.current) return;
      enteredRef.current = true;

      if (reducedMotion) {
        sheetOffset.value = 0;
        sheetOpacity.value = 1;
        backdropProgress.value = withTiming(1, { duration: 120, easing: Easing.out(Easing.quad) });
        return;
      }

      sheetOffset.value = h > 0 ? h : fallbackTravel;
      sheetOpacity.value = 1;
      requestAnimationFrame(() => {
        if (!visibleRef.current) return;
        backdropProgress.value = withTiming(1, {
          duration: ENTER_BACKDROP_MS,
          easing: IOS_SHEET_EASING,
        });
        sheetOffset.value = withTiming(0, {
          duration: ENTER_SHEET_MS,
          easing: IOS_SHEET_EASING,
        });
      });
    },
    [backdropProgress, fallbackTravel, reducedMotion, sheetOffset, sheetOpacity],
  );

  useEffect(() => {
    if (visible) return;
    const exitMs = reducedMotion ? 100 : EXIT_MS;
    const exitTravel = sheetHeightRef.current > 0 ? sheetHeightRef.current : fallbackTravel;
    backdropProgress.value = withTiming(0, {
      duration: Math.max(80, exitMs - 40),
      easing: Easing.out(Easing.quad),
    });
    if (reducedMotion) {
      sheetOpacity.value = withTiming(0, { duration: exitMs, easing: Easing.out(Easing.quad) });
    } else {
      sheetOffset.value = withTiming(exitTravel, {
        duration: exitMs,
        easing: IOS_SHEET_EASING,
      });
    }
    const timer = setTimeout(onExited, exitMs + 24);
    return () => clearTimeout(timer);
  }, [visible, reducedMotion, fallbackTravel, backdropProgress, sheetOffset, sheetOpacity, onExited]);

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: backdropProgress.value,
  }));
  const sheetStyle = useAnimatedStyle(() => ({
    opacity: sheetOpacity.value,
    transform: [{ translateY: sheetOffset.value }],
  }));

  const commitGoal = useCallback(
    (nextSteps: number, animate: boolean) => {
      const clamped = snapToStep(nextSteps);
      const changed = clamped !== draftRef.current;
      draftRef.current = clamped;
      setDraft(clamped);

      const nextPct = pctFor(clamped);
      if (animate && !reducedMotion) {
        progress.value = withTiming(nextPct, {
          duration: 130,
          easing: Easing.out(Easing.cubic),
        });
      } else {
        progress.value = nextPct;
      }

      if (changed) {
        void Haptics.selectionAsync();
      }
    },
    [progress, reducedMotion],
  );

  const updateFromTouchX = useCallback(
    (locationX: number) => {
      const width = trackWidthRef.current;
      if (width <= THUMB_SIZE) return;
      const usable = width - THUMB_SIZE;
      const rawPct = Math.max(0, Math.min(1, (locationX - THUMB_SIZE / 2) / usable));
      const rawSteps = MIN_DAILY_STEP_GOAL + rawPct * GOAL_SPAN;
      commitGoal(rawSteps, false);
    },
    [commitGoal],
  );

  const dragStartPctRef = useRef(0);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (e: GestureResponderEvent) => {
          updateFromTouchX(e.nativeEvent.locationX);
          dragStartPctRef.current = pctFor(draftRef.current);
        },
        onPanResponderMove: (_e, gestureState) => {
          const width = trackWidthRef.current;
          if (width <= THUMB_SIZE) return;
          const usable = width - THUMB_SIZE;
          const nextPct = Math.max(0, Math.min(1, dragStartPctRef.current + gestureState.dx / usable));
          const rawSteps = MIN_DAILY_STEP_GOAL + nextPct * GOAL_SPAN;
          commitGoal(rawSteps, false);
        },
      }),
    [commitGoal, updateFromTouchX],
  );

  const onTrackLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const w = e.nativeEvent.layout.width;
      setTrackWidth(w);
      trackWidthRef.current = w;
      trackWidthShared.value = w;
    },
    [trackWidthShared],
  );

  const fillStyle = useAnimatedStyle(() => {
    const usable = Math.max(0, trackWidthShared.value - THUMB_SIZE);
    return {
      width: THUMB_SIZE / 2 + progress.value * usable,
    };
  });

  const thumbStyle = useAnimatedStyle(() => {
    const usable = Math.max(0, trackWidthShared.value - THUMB_SIZE);
    return {
      transform: [{ translateX: progress.value * usable }],
    };
  });

  const luaRiderStyle = useAnimatedStyle(() => {
    const usable = Math.max(0, trackWidthShared.value - THUMB_SIZE);
    return {
      transform: [{ translateX: THUMB_SIZE / 2 + progress.value * usable - 26 }],
    };
  });

  const onSave = () => {
    if (draft !== currentGoal) {
      const res = setCustomStepGoal(draft);
      if (res.ok) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      }
    }
    onClose();
  };

  const canDecrease = draft > MIN_DAILY_STEP_GOAL;
  const canIncrease = draft < MAX_DAILY_STEP_GOAL;
  const intensity = intensityFor(draft);

  const milesStr = (draft / 2000).toLocaleString(locale, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  const totalMins = Math.round(draft / 100);
  const hours = Math.floor(totalMins / 60);
  const remMins = totalMins % 60;
  const durationStr =
    hours > 0
      ? remMins > 0
        ? t("stepGoal.durationHoursMins", { hours, mins: remMins })
        : t("stepGoal.durationHours", { hours })
      : t("stepGoal.durationMins", { mins: totalMins });

  const formattedDraft = formatXp(draft, locale);
  const isUnchanged = draft === currentGoal;

  return (
    <Modal visible animationType="none" transparent statusBarTranslucent onRequestClose={onClose}>
      <View style={[{ flex: 1, justifyContent: "flex-end" }, sheetFrame.container]}>
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: "rgba(17,24,39,0.45)" },
            backdropStyle,
          ]}
        >
          <Pressable style={{ flex: 1 }} onPress={onClose} accessibilityLabel={t("common.cancel")} />
        </Animated.View>

        <Animated.View
          onLayout={onSheetLayout}
          style={[
            {
              backgroundColor: "#FFFFFF",
              borderTopLeftRadius: 28,
              borderTopRightRadius: 28,
              paddingHorizontal: 20,
              paddingTop: 10,
              paddingBottom: Math.max(insets.bottom, 16) + 14,
              shadowColor: "#111827",
              shadowOffset: { width: 0, height: -8 },
              shadowOpacity: 0.16,
              shadowRadius: 24,
              elevation: 18,
            },
            sheetFrame.sheet,
            sheetStyle,
          ]}
        >
          {/* Drag handle */}
          <View
            style={{
              alignSelf: "center",
              width: 44,
              height: 5,
              borderRadius: 3,
              backgroundColor: "#E5E7EB",
              marginBottom: 14,
            }}
          />

          {/* Header */}
          <View style={{ flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between" }}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={{ fontFamily: Pixelify.bold, fontSize: 21, color: "#111827" }}>
                {t("stepGoal.modalTitle")}
              </Text>
              <Text
                style={{
                  fontFamily: Pixelify.regular,
                  fontSize: 13,
                  color: "#6B7280",
                  marginTop: 4,
                }}
              >
                {t("stepGoal.subtitle")}
              </Text>
            </View>

            <Pressable
              onPress={onClose}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t("common.cancel")}
              style={({ pressed }) => ({
                width: 36,
                height: 36,
                borderRadius: 18,
                backgroundColor: "#F3F4F6",
                alignItems: "center",
                justifyContent: "center",
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <Ionicons name="close" size={18} color="#6B7280" />
            </Pressable>
          </View>

          {/* Hero Stepper Card */}
          <LinearGradient
            colors={["#F0FDF4", "#FFFFFF"]}
            start={{ x: 0.5, y: 0 }}
            end={{ x: 0.5, y: 1 }}
            style={{
              marginTop: 18,
              borderRadius: 24,
              borderWidth: 1.5,
              borderColor: "#DCFCE7",
              paddingHorizontal: 16,
              paddingTop: 22,
              paddingBottom: 18,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
              {/* Minus button */}
              <Pressable
                onPress={() => commitGoal(draft - STEP_GOAL_INCREMENT, true)}
                disabled={!canDecrease}
                accessibilityRole="button"
                accessibilityLabel={t("stepGoal.decrease")}
                style={{
                  width: 50,
                  height: 53,
                  opacity: canDecrease ? 1 : 0.4,
                }}
              >
                {({ pressed }) => (
                  <View style={{ width: 50, height: 53 }}>
                    {/* Smooth 3D base lip (no mitered border seam) */}
                    <View
                      style={{
                        position: "absolute",
                        left: 0,
                        right: 0,
                        top: 3,
                        height: 50,
                        borderRadius: 16,
                        backgroundColor: "#E5E7EB",
                      }}
                    />
                    <View
                      style={{
                        width: 50,
                        height: 50,
                        borderRadius: 16,
                        backgroundColor: "#FFFFFF",
                        borderWidth: 2,
                        borderColor: "#E5E7EB",
                        alignItems: "center",
                        justifyContent: "center",
                        transform: [{ translateY: pressed && canDecrease ? 2 : 0 }],
                      }}
                    >
                      <View
                        style={{
                          width: 14,
                          height: 2.8,
                          borderRadius: 1.4,
                          backgroundColor: "#374151",
                        }}
                      />
                    </View>
                  </View>
                )}
              </Pressable>

              {/* Big step number */}
              <View style={{ flex: 1, alignItems: "center", paddingHorizontal: 8 }}>
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  style={{
                    fontFamily: Pixelify.bold,
                    fontSize: 44,
                    lineHeight: 48,
                    letterSpacing: 1,
                    color: "#111827",
                  }}
                >
                  {formattedDraft}
                </Text>
                <Text
                  style={{
                    fontFamily: Pixelify.regular,
                    fontSize: 13,
                    color: "#6B7280",
                    marginTop: 4,
                  }}
                >
                  {t("stepGoal.stepsADay")}
                </Text>
              </View>

              {/* Plus button */}
              <Pressable
                onPress={() => commitGoal(draft + STEP_GOAL_INCREMENT, true)}
                disabled={!canIncrease}
                accessibilityRole="button"
                accessibilityLabel={t("stepGoal.increase")}
                style={{
                  width: 50,
                  height: 53,
                  opacity: canIncrease ? 1 : 0.4,
                }}
              >
                {({ pressed }) => (
                  <View style={{ width: 50, height: 53 }}>
                    {/* Smooth 3D base lip (no mitered border seam) */}
                    <View
                      style={{
                        position: "absolute",
                        left: 0,
                        right: 0,
                        top: 3,
                        height: 50,
                        borderRadius: 16,
                        backgroundColor: GREEN_DARK,
                      }}
                    />
                    <View
                      style={{
                        width: 50,
                        height: 50,
                        borderRadius: 16,
                        backgroundColor: GREEN,
                        alignItems: "center",
                        justifyContent: "center",
                        transform: [{ translateY: pressed && canIncrease ? 2 : 0 }],
                      }}
                    >
                      <View
                        style={{
                          position: "absolute",
                          width: 14,
                          height: 2.8,
                          borderRadius: 1.4,
                          backgroundColor: "#FFFFFF",
                        }}
                      />
                      <View
                        style={{
                          position: "absolute",
                          width: 2.8,
                          height: 14,
                          borderRadius: 1.4,
                          backgroundColor: "#FFFFFF",
                        }}
                      />
                    </View>
                  </View>
                )}
              </Pressable>
            </View>

            {/* Intensity pill + walking estimate */}
            <View
              style={{
                marginTop: 18,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                flexWrap: "wrap",
                gap: 8,
              }}
            >
              <View
                style={{
                  height: 24,
                  paddingHorizontal: 10,
                  borderRadius: 12,
                  backgroundColor: intensity.bg,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text style={{ fontFamily: Pixelify.bold, fontSize: 11.5, color: intensity.fg }}>
                  {t(`stepGoal.levels.${intensity.key}`)}
                </Text>
              </View>
              <Text style={{ fontFamily: Pixelify.regular, fontSize: 12, color: "#6B7280" }}>
                {t("stepGoal.walkingEstimate", { miles: milesStr, duration: durationStr })}
              </Text>
            </View>
          </LinearGradient>

          {/* Interactive Walking-Lua Slider */}
          <View style={{ marginTop: 16, paddingHorizontal: 4 }}>
            {/* Walking Lua positioned over thumb */}
            <View style={{ height: LUA_DISPLAY_HEIGHT + 2, justifyContent: "flex-end" }} pointerEvents="none">
              <Animated.View
                style={[
                  {
                    position: "absolute",
                    left: 0,
                    bottom: 0,
                    width: 52,
                    alignItems: "center",
                  },
                  luaRiderStyle,
                ]}
              >
                <AnimatedLuaSprite direction="right" height={LUA_DISPLAY_HEIGHT - 2} active={visible} />
              </Animated.View>
            </View>

            {/* Slider rail & thumb */}
            <View
              onLayout={onTrackLayout}
              {...panResponder.panHandlers}
              accessible
              accessibilityRole="adjustable"
              accessibilityLabel={t("stepGoal.modalTitle")}
              accessibilityValue={{
                min: MIN_DAILY_STEP_GOAL,
                max: MAX_DAILY_STEP_GOAL,
                now: draft,
              }}
              style={{
                height: 36,
                justifyContent: "center",
              }}
            >
              {/* Rail */}
              <View
                pointerEvents="none"
                style={{
                  height: TRACK_HEIGHT,
                  borderRadius: TRACK_HEIGHT / 2,
                  backgroundColor: "#E5E7EB",
                  overflow: "hidden",
                }}
              >
                <Animated.View
                  style={[
                    {
                      height: TRACK_HEIGHT,
                      borderRadius: TRACK_HEIGHT / 2,
                      backgroundColor: GREEN,
                    },
                    fillStyle,
                  ]}
                />
              </View>

              {/* Thumb (layered base + uniform-border face for crisp 3D lip) */}
              <Animated.View
                pointerEvents="none"
                style={[
                  {
                    position: "absolute",
                    left: 0,
                    top: 4,
                    width: THUMB_SIZE,
                    height: THUMB_SIZE + 3,
                  },
                  thumbStyle,
                ]}
              >
                <View
                  style={{
                    position: "absolute",
                    left: 0,
                    top: 3,
                    width: THUMB_SIZE,
                    height: THUMB_SIZE,
                    borderRadius: 9,
                    backgroundColor: GREEN_DARK,
                    shadowColor: GREEN,
                    shadowOffset: { width: 0, height: 3 },
                    shadowOpacity: 0.28,
                    shadowRadius: 6,
                    elevation: 4,
                  }}
                />
                <View
                  style={{
                    position: "absolute",
                    left: 0,
                    top: 0,
                    width: THUMB_SIZE,
                    height: THUMB_SIZE,
                    borderRadius: 9,
                    backgroundColor: "#FFFFFF",
                    borderWidth: 3,
                    borderColor: GREEN,
                  }}
                />
              </Animated.View>
            </View>

            {/* Tick labels */}
            <View style={{ height: 16, marginTop: 2, position: "relative" }}>
              {trackWidth > THUMB_SIZE &&
                SLIDER_TICKS.map((tickSteps) => {
                  const ratio = pctFor(tickSteps);
                  const centerX = THUMB_SIZE / 2 + ratio * (trackWidth - THUMB_SIZE);
                  return (
                    <Text
                      key={tickSteps}
                      style={{
                        position: "absolute",
                        left: centerX - 18,
                        width: 36,
                        textAlign: "center",
                        fontFamily: Pixelify.regular,
                        fontSize: 10.5,
                        color: "#9CA3AF",
                      }}
                    >
                      {t("stepGoal.shortK", { count: tickSteps / 1000 })}
                    </Text>
                  );
                })}
            </View>
          </View>

          {/* Quick-pick chips */}
          <View style={{ marginTop: 16, flexDirection: "row", gap: 8 }}>
            {QUICK_PICKS.map((preset) => {
              const selected = draft === preset;
              return (
                <Pressable
                  key={preset}
                  onPress={() => commitGoal(preset, true)}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  style={({ pressed }) => ({
                    flex: 1,
                    height: 38,
                    borderRadius: 12,
                    borderWidth: 1.5,
                    borderColor: selected ? GREEN : "#E5E7EB",
                    backgroundColor: selected ? GREEN : "#FFFFFF",
                    alignItems: "center",
                    justifyContent: "center",
                    opacity: pressed ? 0.8 : 1,
                  })}
                >
                  <Text
                    style={{
                      fontFamily: Pixelify.semibold,
                      fontSize: 13,
                      color: selected ? "#FFFFFF" : "#374151",
                    }}
                  >
                    {t("stepGoal.shortK", { count: preset / 1000 })}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* Primary CTA */}
          <Pressable
            onPress={onSave}
            accessibilityRole="button"
            style={({ pressed }) => ({
              marginTop: 20,
              height: 56,
              borderRadius: 18,
              backgroundColor: pressed ? GREEN_DARK : GREEN,
              alignItems: "center",
              justifyContent: "center",
              shadowColor: GREEN,
              shadowOffset: { width: 0, height: 8 },
              shadowOpacity: 0.28,
              shadowRadius: 14,
              elevation: 6,
            })}
          >
            <Text style={{ fontFamily: Pixelify.bold, fontSize: 17, color: "#FFFFFF" }}>
              {isUnchanged
                ? t("stepGoal.done")
                : t("stepGoal.saveSteps", { steps: formattedDraft })}
            </Text>
          </Pressable>
        </Animated.View>
      </View>
    </Modal>
  );
}
