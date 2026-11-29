import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, ScrollView, Text, useWindowDimensions, View } from "react-native";
import Animated, {
  Easing,
  interpolateColor,
  runOnJS,
  useAnimatedStyle,
  useDerivedValue,
  useFrameCallback,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { FluidXpBar } from "@/components/achievements/FluidXpBar";
import { formatXp, thousandsSeparator } from "@/components/achievements/theme";
import { nextStopXp, unlockedCountForXp } from "@/components/achievements/unlockRoute";
import { Pixelify } from "@/constants/fonts";
import { LUA_GREEN } from "@/constants/mapAssets";
import { REWARDS, rewardI18nKey } from "@/constants/luaSprites";
import { useAchievements } from "@/lib/achievementsStore";
import { getDayStartHours } from "@/lib/dailyProgress";
import { formatHours } from "@/lib/formatters";
import { useGameStats } from "@/lib/gameStats";
import { formatAppDate, getAppLocale } from "@/lib/i18n/formatLocale";
import { useRestMode } from "@/lib/restMode";
import { useDailyStepGoal } from "@/lib/stepGoal";
import { CHEER_FALLBACK_XP } from "@/lib/cheers";
import {
  COOP_GOAL_BONUS_XP,
  GOAL_ARRIVAL_XP,
  STEPS_PER_XP,
  WALK_TOGETHER_BONUS_XP,
} from "@/lib/walkingRules";
import {
  getXpBreakdownSnapshot,
  markXpBreakdownSeen,
  useLedgerXp,
  useXpDailyBreakdown,
  useXpEarnedToday,
  useXpLoaded,
  type XpDailyBreakdown,
  type XpSource,
} from "@/lib/xpLedger";
import { useScreenLayout } from "@/lib/screenLayout";

const HEALTH_CARD_SHADOW = {
  shadowColor: "#111827",
  shadowOffset: { width: 0, height: 4 },
  shadowOpacity: 0.06,
  shadowRadius: 12,
  elevation: 3,
} as const;

type BreakdownRowKey = XpSource | "other";

type BreakdownMeta = {
  icon: keyof typeof Ionicons.glyphMap;
  ink: string;
  tint: string;
};

const SOURCE_META: Record<BreakdownRowKey, BreakdownMeta> = {
  steps: { icon: "walk", ink: "#16A34A", tint: "#F0FDF4" },
  stepGoal: { icon: "star", ink: "#059669", tint: "#ECFDF5" },
  goals: { icon: "flag", ink: "#15803D", tint: "#F0FDF4" },
  workTimer: { icon: "briefcase", ink: "#7C3AED", tint: "#F5F3FF" },
  coopGoal: { icon: "people", ink: "#2563EB", tint: "#EFF6FF" },
  walkTogether: { icon: "footsteps", ink: "#0284C7", tint: "#F0F9FF" },
  cheers: { icon: "heart", ink: "#DB2777", tint: "#FDF2F8" },
  challenges: { icon: "ribbon", ink: "#EA580C", tint: "#FFF7ED" },
  sharedStreaks: { icon: "flame", ink: "#F97316", tint: "#FFF7ED" },
  other: { icon: "sparkles", ink: "#525252", tint: "#F5F5F5" },
};

const SOURCE_ORDER: readonly XpSource[] = [
  "steps",
  "stepGoal",
  "goals",
  "workTimer",
  "coopGoal",
  "walkTogether",
  "cheers",
  "challenges",
  "sharedStreaks",
];

type BreakdownRowData = {
  key: BreakdownRowKey;
  label: string;
  detail: string;
  before: number;
  add: number;
  meta: BreakdownMeta;
  /** Timeline start offset in ms for this row. */
  startMs: number;
};

function clamp01(x: number): number {
  "worklet";
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function cubicInOut(x: number): number {
  "worklet";
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function backOut(x: number): number {
  "worklet";
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

/** One breakdown row animated smoothly on the UI thread in lockstep with the master timeline. */
const AnimatedBreakdownRow = memo(function AnimatedBreakdownRow({
  row,
  isLast,
  timelineMs,
  done,
  reduceMotion,
  locale,
  newBadgeTemplate,
}: {
  row: BreakdownRowData;
  isLast: boolean;
  timelineMs: SharedValue<number>;
  done: SharedValue<number>;
  reduceMotion: boolean;
  locale: string;
  newBadgeTemplate: string;
}) {
  const [shownVal, setShownVal] = useState(
    reduceMotion ? row.before + row.add : row.before,
  );
  const lastReportedRef = useRef(shownVal);

  const rowStyle = useAnimatedStyle(() => {
    if (reduceMotion || done.value === 1) {
      return {
        opacity: 1,
        backgroundColor: "transparent",
        transform: [{ translateX: 0 }, { scale: 1 }],
      };
    }
    const t = timelineMs.value;
    const fly = clamp01((t - row.startMs) / 380);
    const pour = row.add > 0 ? clamp01((t - row.startMs - 300) / 620) : 1;
    const pourPulse = row.add > 0 && pour > 0 && pour < 1 ? Math.sin(pour * Math.PI) : 0;
    return {
      opacity: Math.min(1, fly * 1.8),
      backgroundColor: interpolateColor(pourPulse, [0, 1], ["rgba(240, 253, 244, 0)", "#F0FDF4"]),
      transform: [
        { translateX: (1 - backOut(fly)) * 90 },
        { scale: 1 + 0.025 * pourPulse },
      ],
    };
  });

  const newBadgeStyle = useAnimatedStyle(() => {
    if (reduceMotion || done.value === 1) return { opacity: 1 };
    return { opacity: clamp01((timelineMs.value - row.startMs - 300) / 200) };
  });

  const dividerStyle = useAnimatedStyle(() => {
    if (isLast) return { opacity: 0 };
    if (reduceMotion || done.value === 1) return { opacity: 1 };
    const fly = clamp01((timelineMs.value - row.startMs) / 380);
    return { opacity: fly >= 1 ? 1 : 0 };
  });

  // Update the row's displayed `+XP` number smoothly as it pours (only on integer changes).
  const syncNumber = useCallback((nextVal: number) => {
    if (nextVal !== lastReportedRef.current) {
      lastReportedRef.current = nextVal;
      setShownVal(nextVal);
    }
  }, []);

  useDerivedValue(() => {
    const target =
      reduceMotion || done.value === 1 || row.add <= 0
        ? row.before + row.add
        : Math.round(row.before + row.add * cubicInOut(clamp01((timelineMs.value - row.startMs - 300) / 620)));
    runOnJS(syncNumber)(target);
    return target;
  });

  return (
    <View>
      <Animated.View
        style={[
          {
            flexDirection: "row",
            alignItems: "center",
            gap: 12,
            marginHorizontal: -8,
            paddingHorizontal: 8,
            paddingVertical: 12,
            borderRadius: 12,
          },
          rowStyle,
        ]}
      >
        <View
          style={{
            width: 36,
            height: 36,
            borderRadius: 11,
            backgroundColor: row.meta.tint,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Ionicons name={row.meta.icon} size={18} color={row.meta.ink} />
        </View>

        <View className="min-w-0 flex-1">
          <View className="flex-row items-center gap-1.5">
            <Text
              numberOfLines={1}
              className="shrink text-neutral-900"
              style={{ fontFamily: Pixelify.bold, fontSize: 14 }}
            >
              {row.label}
            </Text>
            {row.add > 0 ? (
              <Animated.View
                style={[
                  {
                    paddingHorizontal: 6,
                    paddingVertical: 1,
                    borderRadius: 6,
                    backgroundColor: "#DCFCE7",
                  },
                  newBadgeStyle,
                ]}
              >
                <Text style={{ fontFamily: Pixelify.bold, fontSize: 10, color: "#15803D" }}>
                  {newBadgeTemplate.replace("{{xp}}", formatXp(row.add, locale))}
                </Text>
              </Animated.View>
            ) : null}
          </View>
          {row.detail ? (
            <Text
              numberOfLines={1}
              className="mt-0.5"
              style={{ fontFamily: Pixelify.regular, fontSize: 11, color: "#6B7280" }}
            >
              {row.detail}
            </Text>
          ) : null}
        </View>

        <Text style={{ fontFamily: Pixelify.bold, fontSize: 15, color: "#15803D" }}>
          {`+${formatXp(shownVal, locale)}`}
        </Text>
      </Animated.View>
      {!isLast ? (
        <Animated.View
          style={[{ height: 1, backgroundColor: "#F3F4F6" }, dividerStyle]}
        />
      ) : null}
    </View>
  );
});

export default function XpBreakdownScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { gutter } = useScreenLayout();
  const { width: windowWidth } = useWindowDimensions();
  const reduceMotion = useReducedMotion();
  const locale = getAppLocale();

  const ledgerXp = useLedgerXp();
  const xpLoaded = useXpLoaded();
  const realEarnedToday = useXpEarnedToday();
  const realDailyBreakdown = useXpDailyBreakdown();
  const { devXpBonus } = useAchievements();
  const { stats } = useGameStats();
  const restMode = useRestMode();
  const dailyStepGoal = useDailyStepGoal();

  // Snapshot the session once on open so `before` vs `add` stays consistent during playback.
  const [session, setSession] = useState<{
    dayStartXp: number;
    lastSeenXp: number;
    endXp: number;
    beforeBreakdown: XpDailyBreakdown;
    totalBreakdown: XpDailyBreakdown;
    earnedToday: number;
    replayFromDayStart: boolean;
  } | null>(null);

  const initializedRef = useRef(false);
  useEffect(() => {
    if (!xpLoaded || initializedRef.current) return;
    initializedRef.current = true;
    const snap = getXpBreakdownSnapshot();
    const endXp = Math.max(0, snap.totalXp + devXpBonus);
    const lastSeenXp = Math.min(endXp, Math.max(snap.dayStartXp, snap.lastBreakdownXp));
    setSession({
      dayStartXp: Math.min(endXp, snap.dayStartXp),
      lastSeenXp,
      endXp,
      beforeBreakdown: snap.lastBreakdownBySource,
      totalBreakdown: snap.dailyBreakdown,
      earnedToday: snap.earnedToday,
      replayFromDayStart: false,
    });
    markXpBreakdownSeen(endXp);
  }, [xpLoaded, devXpBonus]);

  const effectiveDayStart = session?.dayStartXp ?? Math.max(0, ledgerXp + devXpBonus - realEarnedToday);
  const effectiveStartXp = session
    ? session.replayFromDayStart
      ? session.dayStartXp
      : session.lastSeenXp
    : Math.max(0, ledgerXp + devXpBonus);
  const effectiveEndXp = session?.endXp ?? Math.max(0, ledgerXp + devXpBonus);
  const earnedToday = session?.earnedToday ?? realEarnedToday;
  const displaySteps = stats.stepsToday;
  const displayGoalsDone = stats.goalsDone;
  const workHoursToday = Math.max(0, stats.hoursStudied - getDayStartHours());

  // Build only `> 0 XP` rows with their exact timeline offsets (1000ms for pouring rows, 360ms for prior rows).
  const { rows, timelineEndMs } = useMemo(() => {
    const totalMap = session?.totalBreakdown ?? realDailyBreakdown;
    const beforeMap = session?.beforeBreakdown;
    const replayAll = session?.replayFromDayStart === true;

    const built: Omit<BreakdownRowData, "startMs">[] = [];
    let accounted = 0;

    for (const key of SOURCE_ORDER) {
      const total = totalMap[key] ?? 0;
      if (total <= 0) continue;
      accounted += total;

      const rawBefore = replayAll ? 0 : Math.min(total, beforeMap?.[key] ?? 0);
      const add = Math.max(0, total - rawBefore);

      let detail = "";
      if (key === "steps") {
        detail =
          displaySteps > 0
            ? t("xpBreakdown.details.steps", {
                per: formatXp(STEPS_PER_XP, locale),
                steps: formatXp(displaySteps, locale),
              })
            : t("xpBreakdown.details.stepsFallback", {
                per: formatXp(STEPS_PER_XP, locale),
              });
      } else if (key === "stepGoal") {
        detail = t("xpBreakdown.details.stepGoal", {
          steps: formatXp(dailyStepGoal, locale),
        });
      } else if (key === "goals") {
        detail =
          displayGoalsDone > 0
            ? t("xpBreakdown.details.goals", {
                count: displayGoalsDone,
                xp: formatXp(GOAL_ARRIVAL_XP, locale),
              })
            : t("xpBreakdown.details.goalsFallback", {
                xp: formatXp(GOAL_ARRIVAL_XP, locale),
              });
      } else if (key === "workTimer") {
        detail =
          workHoursToday > 0
            ? t("xpBreakdown.details.workTimer", { duration: formatHours(workHoursToday) })
            : t("xpBreakdown.details.workTimerFallback");
      } else if (key === "coopGoal") {
        detail = t("xpBreakdown.details.coopGoal", {
          xp: formatXp(COOP_GOAL_BONUS_XP, locale),
        });
      } else if (key === "walkTogether") {
        detail = t("xpBreakdown.details.walkTogether", {
          xp: formatXp(WALK_TOGETHER_BONUS_XP, locale),
        });
      } else if (key === "cheers") {
        detail = t("xpBreakdown.details.cheers", {
          xp: formatXp(CHEER_FALLBACK_XP, locale),
        });
      } else if (key === "challenges") {
        detail = t("xpBreakdown.details.challenges");
      } else if (key === "sharedStreaks") {
        detail = t("xpBreakdown.details.sharedStreaks");
      }

      built.push({
        key,
        label: t(`xpBreakdown.sources.${key}`),
        detail,
        before: rawBefore,
        add,
        meta: SOURCE_META[key],
      });
    }

    const remainder = Math.max(0, earnedToday - accounted);
    if (remainder > 0) {
      built.push({
        key: "other",
        label: t("xpBreakdown.sources.other"),
        detail: t("xpBreakdown.details.other"),
        before: replayAll ? 0 : Math.max(0, effectiveStartXp - effectiveDayStart - built.reduce((s, r) => s + r.before, 0)),
        add: 0,
        meta: SOURCE_META.other,
      });
      const last = built[built.length - 1];
      last.before = Math.min(remainder, last.before);
      last.add = remainder - last.before;
    }

    let at = 220;
    const timed: BreakdownRowData[] = built.map((item) => {
      const row: BreakdownRowData = { ...item, startMs: at };
      at += item.add > 0 ? 1000 : 360;
      return row;
    });

    return { rows: timed, timelineEndMs: at + 500 };
  }, [
    displayGoalsDone,
    displaySteps,
    dailyStepGoal,
    earnedToday,
    effectiveDayStart,
    effectiveStartXp,
    locale,
    realDailyBreakdown,
    session,
    t,
    workHoursToday,
  ]);

  // Pre-packed worklet-safe schedule arrays for the 60/120fps master timeline.
  const rowStarts = useMemo(() => rows.map((r) => r.startMs), [rows]);
  const rowAdds = useMemo(() => rows.map((r) => r.add), [rows]);
  const totalAdd = useMemo(() => rowAdds.reduce((s, n) => s + n, 0), [rowAdds]);

  const timelineMs = useSharedValue(0);
  const done = useSharedValue(reduceMotion ? 1 : 0);
  const currentXp = useSharedValue(reduceMotion ? effectiveEndXp : effectiveStartXp);
  const bubbleOpacity = useSharedValue(0);
  const bubbleOffsetY = useSharedValue(0);
  const totalPopScale = useSharedValue(1);

  const [headerTotalXp, setHeaderTotalXp] = useState(
    reduceMotion ? effectiveEndXp : effectiveStartXp,
  );
  const [bubbleText, setBubbleText] = useState("");
  const lastHeaderRef = useRef(headerTotalXp);
  const lastBubbleRef = useRef("");
  const lastHapticRowRef = useRef(-1);

  const syncHeaderXp = useCallback((val: number) => {
    if (val !== lastHeaderRef.current) {
      lastHeaderRef.current = val;
      setHeaderTotalXp(val);
    }
  }, []);

  const syncBubble = useCallback((txt: string) => {
    if (txt !== lastBubbleRef.current) {
      lastBubbleRef.current = txt;
      setBubbleText(txt);
    }
  }, []);

  const fireRowHaptic = useCallback((rowIdx: number) => {
    if (rowIdx !== lastHapticRowRef.current) {
      lastHapticRowRef.current = rowIdx;
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
  }, []);

  const frameCallback = useFrameCallback((info) => {
    "worklet";
    const dtMs = Math.min(50, info.timeSincePreviousFrame ?? 16);
    const t = timelineMs.value + dtMs;
    timelineMs.value = t;

    if (t >= timelineEndMs) {
      done.value = 1;
      currentXp.value = effectiveEndXp;
      bubbleOpacity.value = 0;
      totalPopScale.value = 1;
      runOnJS(syncHeaderXp)(effectiveEndXp);
      runOnJS(syncBubble)("");
      return;
    }

    let cur = effectiveStartXp;
    let bestBubbleOp = 0;
    let bestBubbleY = 0;
    let bestBubbleAdd = 0;
    let latestLandedIdx = -1;

    const xpDelta = Math.max(0, effectiveEndXp - effectiveStartXp);
    const scaleFactor = totalAdd > 0 ? xpDelta / totalAdd : 0;

    for (let i = 0; i < rowStarts.length; i++) {
      const st = rowStarts[i];
      const add = rowAdds[i];
      if (t >= st) latestLandedIdx = i;
      if (add > 0) {
        const pour = clamp01((t - st - 300) / 620);
        const pe = cubicInOut(pour);
        cur += add * scaleFactor * pe;
        const after = clamp01((t - st - 920) / 380);
        const op = pour > 0 ? (pour < 1 ? 1 : 1 - after) : 0;
        if (op > bestBubbleOp) {
          bestBubbleOp = op;
          bestBubbleAdd = add;
          bestBubbleY = pour < 1 ? (1 - pe) * 6 : -after * 8;
        }
      }
    }

    currentXp.value = cur;
    bubbleOpacity.value = bestBubbleOp;
    bubbleOffsetY.value = bestBubbleY;

    const endPop = clamp01((t - (timelineEndMs - 500)) / 400);
    totalPopScale.value = 1 + 0.12 * Math.sin(endPop * Math.PI);

    runOnJS(syncHeaderXp)(Math.round(cur));
    if (bestBubbleOp > 0.02 && bestBubbleAdd > 0) {
      runOnJS(syncBubble)(`+${bestBubbleAdd}`);
    } else {
      runOnJS(syncBubble)("");
    }
    if (latestLandedIdx >= 0) {
      runOnJS(fireRowHaptic)(latestLandedIdx);
    }
  }, false);

  const [playNonce, setPlayNonce] = useState(0);

  useEffect(() => {
    if (!session) return;

    const hasPour = rows.some((r) => r.add > 0) && effectiveEndXp > effectiveStartXp;
    if (reduceMotion || rows.length === 0 || !hasPour) {
      frameCallback.setActive(false);
      done.value = 1;
      timelineMs.value = timelineEndMs;
      currentXp.value = effectiveEndXp;
      bubbleOpacity.value = 0;
      totalPopScale.value = 1;
      lastHeaderRef.current = effectiveEndXp;
      setHeaderTotalXp(effectiveEndXp);
      lastBubbleRef.current = "";
      setBubbleText("");
      return;
    }

    lastHapticRowRef.current = -1;
    lastHeaderRef.current = effectiveStartXp;
    setHeaderTotalXp(effectiveStartXp);
    lastBubbleRef.current = "";
    setBubbleText("");

    done.value = 0;
    timelineMs.value = 0;
    currentXp.value = effectiveStartXp;
    bubbleOpacity.value = 0;
    bubbleOffsetY.value = 0;
    totalPopScale.value = 1;
    frameCallback.setActive(true);

    const stopTimer = setTimeout(() => {
      frameCallback.setActive(false);
    }, timelineEndMs + 120);

    return () => {
      clearTimeout(stopTimer);
      frameCallback.setActive(false);
    };
  }, [
    playNonce,
    session,
    rows,
    timelineEndMs,
    effectiveStartXp,
    effectiveEndXp,
    reduceMotion,
    frameCallback,
    done,
    timelineMs,
    currentXp,
    bubbleOpacity,
    bubbleOffsetY,
    totalPopScale,
  ]);

  const [unlockedFlashName, setUnlockedFlashName] = useState<string | null>(null);
  const unlockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unlockPillScale = useSharedValue(1);

  const handleMilestoneUnlock = useCallback(
    (count: number) => {
      const reward = REWARDS[count - 1];
      if (!reward) return;
      if (unlockTimerRef.current) clearTimeout(unlockTimerRef.current);
      setUnlockedFlashName(t(rewardI18nKey(reward)));
      unlockPillScale.value = 0.85;
      unlockPillScale.value = withSequence(
        withTiming(1.08, { duration: 180, easing: Easing.out(Easing.back(2)) }),
        withTiming(1, { duration: 180, easing: Easing.out(Easing.quad) }),
      );
      unlockTimerRef.current = setTimeout(() => {
        setUnlockedFlashName(null);
      }, 2400);
    },
    [t, unlockPillScale],
  );

  useEffect(() => {
    return () => {
      if (unlockTimerRef.current) clearTimeout(unlockTimerRef.current);
    };
  }, []);

  const handleReplay = useCallback(() => {
    if (!session) return;
    if (unlockTimerRef.current) clearTimeout(unlockTimerRef.current);
    setUnlockedFlashName(null);
    // Replay plays the exact same `before` + `add` sequence if there were new gains,
    // or replays the full day from `dayStartXp` when everything was already seen!
    const hasFreshDelta = session.endXp > session.lastSeenXp;
    if (!hasFreshDelta && !session.replayFromDayStart) {
      setSession((prev) => (prev ? { ...prev, replayFromDayStart: true } : prev));
    }
    setPlayNonce((n) => n + 1);
  }, [session]);

  const totalScaleStyle = useAnimatedStyle(() => ({
    transform: [{ scale: totalPopScale.value }],
  }));

  const unlockPillStyle = useAnimatedStyle(() => ({
    transform: [{ scale: unlockPillScale.value }],
  }));

  const earnedShown = Math.max(0, headerTotalXp - effectiveDayStart);
  const gainedSinceLast = Math.max(0, effectiveEndXp - effectiveStartXp);
  const nextStop = nextStopXp(headerTotalXp);
  const unlockedCount = unlockedCountForXp(headerTotalXp);
  const nextReward = REWARDS[unlockedCount];
  const remainingToNext = nextReward ? Math.max(0, nextReward.xp - headerTotalXp) : 0;

  const [amountPrefix = "", amountSuffix = ""] = t("achievements.xpAmount", {
    xp: "\u0001",
  }).split("\u0001");

  const todayDateLabel = useMemo(
    () => formatAppDate(new Date(), { weekday: "long", month: "long", day: "numeric" }),
    // Recompute if language changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [locale],
  );

  // Horizontal padding: 20 screen margin each side + 14 card padding + 4 border each side.
  const barWidth = Math.max(160, Math.min(windowWidth - 40, 440) - 36);
  const newBadgeTemplate = t("xpBreakdown.newBadge", { xp: "{{xp}}" });

  return (
    <View className="flex-1 bg-white">
      <StatusBar style="dark" />
      <ScrollView
        className="flex-1"
        contentContainerStyle={{
          paddingTop: insets.top + 8,
          paddingHorizontal: gutter(20),
          paddingBottom: insets.bottom + 28,
          alignItems: "center",
        }}
        showsVerticalScrollIndicator={false}
      >
        <View style={{ width: "100%", maxWidth: 440, gap: 16 }}>
          {/* Back button */}
          <Pressable
            onPress={() => router.back()}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={t("common.back")}
            className="h-10 flex-row items-center gap-1.5 self-start active:opacity-70"
          >
            <Ionicons name="chevron-back" size={20} color="#374151" />
            <Text style={{ fontFamily: Pixelify.medium, fontSize: 15, color: "#374151" }}>
              {t("common.back")}
            </Text>
          </Pressable>

          {/* Title + live green +XP pill */}
          <View>
            <View className="flex-row items-center justify-between gap-3">
              <Text style={{ fontFamily: Pixelify.bold, fontSize: 24, color: "#111827" }}>
                {t("xpBreakdown.title")}
              </Text>
              <View
                className="rounded-full px-3 py-1.5"
                style={{ backgroundColor: LUA_GREEN }}
              >
                <Text style={{ fontFamily: Pixelify.bold, fontSize: 16, color: "#FFFFFF" }}>
                  {`+${formatXp(earnedShown, locale)} XP`}
                </Text>
              </View>
            </View>
            <Text
              className="mt-1.5"
              style={{ fontFamily: Pixelify.bold, fontSize: 10, letterSpacing: 2, color: "#6B7280" }}
            >
              {todayDateLabel}
            </Text>
            {restMode.active ? (
              <View
                className="mt-2.5 flex-row items-center gap-2 rounded-xl px-3 py-2"
                style={{ backgroundColor: "#f0fdfa", borderWidth: 1, borderColor: "#99f6e4" }}
              >
                <Ionicons name="shield-checkmark" size={15} color="#0d9488" />
                <Text style={{ fontFamily: Pixelify.semibold, fontSize: 12, color: "#0f766e" }}>
                  {t("restMode.xpPausedBanner")}
                </Text>
              </View>
            ) : null}
          </View>

          {/* Health-bar-style XP Card (4px #DCFCE7 border + soft shadow) */}
          <View
            style={[
              {
                borderRadius: 22,
                backgroundColor: "#FFFFFF",
                borderWidth: 4,
                borderColor: "#DCFCE7",
                paddingHorizontal: 14,
                paddingTop: 14,
                paddingBottom: 12,
                gap: 10,
              },
              HEALTH_CARD_SHADOW,
            ]}
          >
            <View className="flex-row items-baseline justify-between gap-2">
              <Text
                style={{
                  fontFamily: Pixelify.bold,
                  fontSize: 11,
                  letterSpacing: 0.6,
                  color: "#6B7280",
                  textTransform: "uppercase",
                }}
              >
                {t("xpBreakdown.earnedTodayLabel")}
              </Text>
              <Text style={{ fontFamily: Pixelify.bold, fontSize: 11, color: "#6B7280" }}>
                <Text style={{ color: "#15803D" }}>{formatXp(headerTotalXp, locale)}</Text>
                {` / ${formatXp(nextStop, locale)} XP`}
              </Text>
            </View>

            <FluidXpBar
              width={barWidth}
              startXp={effectiveStartXp}
              currentXp={currentXp}
              bubbleText={bubbleText}
              bubbleOpacity={bubbleOpacity}
              bubbleOffsetY={bubbleOffsetY}
              separator={thousandsSeparator(locale)}
              amountPrefix={amountPrefix}
              amountSuffix={amountSuffix}
              onMilestoneUnlock={handleMilestoneUnlock}
              accessibilityLabel={t("achievements.xpBarLabel", {
                xp: formatXp(effectiveEndXp, locale),
                next: formatXp(nextStopXp(effectiveEndXp), locale),
              })}
            />

            <View className="flex-row items-center justify-between gap-2">
              <Text
                numberOfLines={1}
                className="shrink"
                style={{ fontFamily: Pixelify.regular, fontSize: 11, color: "#6B7280" }}
              >
                {gainedSinceLast > 0
                  ? t("xpBreakdown.sinceLastChecked", {
                      xp: formatXp(gainedSinceLast, locale),
                    })
                  : earnedToday > 0
                    ? t("xpBreakdown.upToDate")
                    : ""}
              </Text>
              {unlockedFlashName ? (
                <Animated.View
                  style={[
                    {
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 4,
                      backgroundColor: "#DCFCE7",
                      borderRadius: 999,
                      paddingHorizontal: 8,
                      paddingVertical: 2,
                    },
                    unlockPillStyle,
                  ]}
                >
                  <Ionicons name="sparkles" size={11} color="#15803D" />
                  <Text
                    numberOfLines={1}
                    style={{ fontFamily: Pixelify.bold, fontSize: 11, color: "#15803D" }}
                  >
                    {t("xpBreakdown.unlockedMilestone", { item: unlockedFlashName })}
                  </Text>
                </Animated.View>
              ) : (
                <Text
                  numberOfLines={1}
                  className="shrink text-right"
                  style={{ fontFamily: Pixelify.regular, fontSize: 11, color: "#6B7280" }}
                >
                  {nextReward
                    ? t("xpBreakdown.toNextReward", {
                        xp: formatXp(remainingToNext, locale),
                        item: t(rewardI18nKey(nextReward)),
                      })
                    : t("achievements.allUnlocked")}
                </Text>
              )}
            </View>
          </View>

          {/* Breakdown header */}
          <Text
            style={{
              fontFamily: Pixelify.semibold,
              fontSize: 12,
              letterSpacing: 2,
              color: "#6B7280",
              textTransform: "uppercase",
            }}
          >
            {t("xpBreakdown.breakdownHeading")}
          </Text>

          {/* Breakdown list (only > 0 XP categories) */}
          {rows.length === 0 ? (
            <View
              className="items-center rounded-[18px] border border-dashed border-neutral-200 bg-white px-6 py-9"
            >
              <View
                className="mb-3 size-11 items-center justify-center rounded-xl"
                style={{ backgroundColor: "#F0FDF4" }}
              >
                <Ionicons name="walk" size={22} color={LUA_GREEN} />
              </View>
              <Text
                className="text-center text-neutral-900"
                style={{ fontFamily: Pixelify.bold, fontSize: 15 }}
              >
                {t("xpBreakdown.emptyTitle")}
              </Text>
              <Text
                className="mt-1 text-center"
                style={{ fontFamily: Pixelify.regular, fontSize: 11, lineHeight: 16, color: "#6B7280" }}
              >
                {t("xpBreakdown.emptyBody")}
              </Text>
            </View>
          ) : (
            <View
              style={{
                borderWidth: 1,
                borderColor: "#F0F1F3",
                borderRadius: 18,
                paddingHorizontal: 14,
                paddingVertical: 2,
                backgroundColor: "#FFFFFF",
              }}
            >
              {rows.map((row, idx) => (
                <AnimatedBreakdownRow
                  key={`${playNonce}-${row.key}`}
                  row={row}
                  isLast={idx === rows.length - 1}
                  timelineMs={timelineMs}
                  done={done}
                  reduceMotion={reduceMotion}
                  locale={locale}
                  newBadgeTemplate={newBadgeTemplate}
                />
              ))}
            </View>
          )}

          {/* Total today footer with pop on finish */}
          {rows.length > 0 ? (
            <View className="flex-row items-center justify-between px-1">
              <Text style={{ fontFamily: Pixelify.bold, fontSize: 14, color: "#111827" }}>
                {t("xpBreakdown.totalToday")}
              </Text>
              <Animated.Text
                style={[
                  { fontFamily: Pixelify.bold, fontSize: 14, color: "#15803D" },
                  totalScaleStyle,
                ]}
              >
                {`+${formatXp(earnedShown, locale)} XP`}
              </Animated.Text>
            </View>
          ) : null}

          {/* Clean outlined Replay animation button */}
          {rows.length > 0 ? (
            <Pressable
              onPress={handleReplay}
              accessibilityRole="button"
              accessibilityLabel={t("xpBreakdown.replayAnimation")}
              className="h-11 items-center justify-center rounded-[14px] bg-white active:opacity-75"
              style={{ borderWidth: 1.5, borderColor: "#E5E7EB" }}
            >
              <Text style={{ fontFamily: Pixelify.bold, fontSize: 14, color: "#374151" }}>
                {t("xpBreakdown.replayAnimation")}
              </Text>
            </Pressable>
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}
