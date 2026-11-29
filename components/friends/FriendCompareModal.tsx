import { Ionicons } from "@expo/vector-icons";
import { Canvas, createPicture, Picture } from "@shopify/react-native-skia";
import { LinearGradient } from "expo-linear-gradient";
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from "react";
import { useTranslation } from "react-i18next";
import {
  ActivityIndicator,
  Modal,
  PixelRatio,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import Animated, {
  Easing,
  runOnUI,
  useAnimatedStyle,
  useDerivedValue,
  useFrameCallback,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  drawStage,
  makeStageModel,
  makeStageSim,
  stageBurst,
  stageHop,
  stepStage,
  type StageSim,
} from "@/components/achievements/stageArt";
import { formatXp } from "@/components/achievements/theme";
import { openPersonMenu } from "@/components/friends/personMenu";
import { GlowingUsername } from "@/components/plus/PlusFlair";
import { AppAlertHost } from "@/components/settings/AppAlertHost";
import { Pixelify } from "@/constants/fonts";
import { LUA_GREEN } from "@/constants/mapAssets";
import { MONETIZATION_ENABLED } from "@/constants/monetization";
import {
  FREE_MAX_ACTIVE_CHALLENGES,
  FREE_MAX_ACTIVE_SHARED_STREAKS,
} from "@/constants/tierLimits";
import { showAppNotice } from "@/lib/appAlert";
import { useMyLook, type AvatarLook } from "@/lib/avatarLook";
import { useBilling } from "@/lib/billing";
import {
  fetchFriendCard,
  getCachedFriendCard,
  levelForXp,
  NEEDS_CHEER_THRESHOLD,
  sendCheer,
  type FriendCardData,
} from "@/lib/cheers";
import { formatHours } from "@/lib/formatters";
import { useGameStats } from "@/lib/gameStats";
import { getAppLocale } from "@/lib/i18n/formatLocale";
import { showLuarlyPlusLimitPrompt } from "@/lib/plusUpsell";
import {
  cancelChallenge,
  claimSharedStreakReward,
  countActiveOrOutgoingChallenges,
  countActiveOrOutgoingSharedStreaks,
  createChallenge,
  nudgeSharedStreak,
  removeSharedStreak,
  requestSharedStreak,
  respondChallenge,
  respondSharedStreak,
  useSocial,
  type ChallengeMetric,
} from "@/lib/social";
import { useTodayRecord } from "@/lib/todayRecord";
import { useStatsXp } from "@/lib/xp";
import { useSheetFrame } from "@/lib/screenLayout";

const MAX_FRAME_STEP_S = 0.05;
/** Soft muted coral-rose that fits Lua's pastel palette without feeling harsh. */
const CHEER_ROSE = "#c95b6e";
const CHEER_ROSE_BG = "#fff1f3";
const CHEER_ROSE_BORDER = "#f5c2cb";
const MILES_PER_METER = 0.000621371;
const round1 = (n: number) => Math.round(n * 10) / 10;

export type FriendCompareTarget = {
  id: string;
  displayName: string;
  username: string;
  look: AvatarLook;
  xp?: number;
  streak?: number;
  healthRatio?: number;
  challengeWins?: number;
  isPlus?: boolean;
  /** Optional today figures already known by the caller (e.g. today's leaderboard). */
  todayGoalsDone?: number;
  todayGoalsTotal?: number;
  todaySteps?: number;
  todayDistanceMiles?: number;
  todayWorkHours?: number;
};

type MiniLuaHandle = {
  hop: (withConfetti?: boolean) => void;
};

type MiniLuaProps = {
  ref: Ref<MiniLuaHandle>;
  width: number;
  height: number;
  look: AvatarLook;
  active: boolean;
  reduceMotion: boolean;
  onPress: () => void;
  accessibilityLabel: string;
};

/** Compact live animated Lua rendered with `stageArt.ts` for the side-by-side card. */
function MiniLuaStage({
  ref,
  width,
  height,
  look,
  active,
  reduceMotion,
  onPress,
  accessibilityLabel,
}: MiniLuaProps) {
  const dpr = PixelRatio.get();
  const pixelScale = Math.max(5, Math.floor(height / 25));
  const model = useMemo(
    () => makeStageModel(width, height, look.skin, look.costume, dpr, pixelScale),
    [width, height, look.skin, look.costume, dpr, pixelScale],
  );

  const [initialSim] = useState(() => makeStageSim(look.equipped, look.costume !== null, reduceMotion));
  const sim = useSharedValue<StageSim>(initialSim);

  useEffect(() => {
    runOnUI((nextEquipped: AvatarLook["equipped"], reduced: boolean) => {
      "worklet";
      sim.modify((s) => {
        "worklet";
        s.equipped = { ...nextEquipped };
        s.reduced = reduced;
        return s;
      });
    })(look.equipped, reduceMotion);
  }, [look.equipped, reduceMotion, sim]);

  const frameCallback = useFrameCallback((info) => {
    "worklet";
    const dt = Math.min(MAX_FRAME_STEP_S, (info.timeSincePreviousFrame ?? 0) / 1000);
    sim.modify((s) => {
      "worklet";
      stepStage(s, model, dt);
      return s;
    });
  }, false);

  useEffect(() => {
    frameCallback.setActive(active);
  }, [active, frameCallback]);

  const picture = useDerivedValue(() =>
    createPicture((canvas) => drawStage(canvas, model, sim.value), { width, height }),
  );

  const doHop = useCallback(
    (withConfetti = false) => {
      const hopH = 2.8 * model.P;
      runOnUI((burst: boolean) => {
        "worklet";
        sim.modify((s) => {
          "worklet";
          stageHop(s, hopH, burst ? 1.5 : 0.9);
          if (burst) stageBurst(s, null, 24);
          return s;
        });
      })(withConfetti);
    },
    [model.P, sim],
  );

  useImperativeHandle(ref, () => ({ hop: doHop }), [doHop]);

  return (
    <Pressable
      onPress={() => {
        doHop(false);
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={{ width, height }}
    >
      <Canvas style={{ width, height }} pointerEvents="none">
        <Picture picture={picture} />
      </Canvas>
    </Pressable>
  );
}

type FriendCompareModalProps = {
  friend: FriendCompareTarget | null;
  onClose: () => void;
  /** Optional custom overflow menu handler; defaults to Remove / Report / Block. */
  onOpenMenu?: () => void;
  /** Called after the user removes or blocks this friend from the overflow menu. */
  onFriendRemoved?: () => void;
};

/**
 * Side-by-side comparison card (#6): animates both Luas together, shows their
 * outfit & level, reveals side-by-side stats on tap, and lets you Cheer (or
 * Challenge in Stage 2).
 */
export function FriendCompareModal({ friend, onClose, onOpenMenu, onFriendRemoved }: FriendCompareModalProps) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const sheetFrame = useSheetFrame();
  const { width: windowWidth } = useWindowDimensions();
  const reduceMotion = useReducedMotion();
  const locale = getAppLocale();

  const myLook = useMyLook();
  const myXp = useStatsXp();
  const { stats: myStats } = useGameStats();
  const myToday = useTodayRecord();
  const { challenges, streaks, nudgedToday } = useSocial();
  const billing = useBilling();
  const isPlus = billing.isPlus;

  const [card, setCard] = useState<FriendCardData | null>(null);
  const [loading, setLoading] = useState(false);
  const [cheering, setCheering] = useState(false);
  const [challengePickerOpen, setChallengePickerOpen] = useState(false);
  const [challengeBusy, setChallengeBusy] = useState(false);
  const [streakBusy, setStreakBusy] = useState(false);
  const [focusSide, setFocusSide] = useState<"me" | "friend" | null>(null);

  const myStageRef = useRef<MiniLuaHandle>(null);
  const friendStageRef = useRef<MiniLuaHandle>(null);
  const heartPop = useSharedValue(0);

  const visible = friend !== null;
  const friendId = friend?.id ?? null;

  useEffect(() => {
    if (!friendId) {
      setCard(null);
      setFocusSide(null);
      return;
    }
    let active = true;
    // Show cached data instantly while refreshing in the background.
    const cached = getCachedFriendCard(friendId);
    setCard(cached);
    setFocusSide(null);
    setChallengePickerOpen(false);
    setLoading(!cached);
    void fetchFriendCard(friendId).then((res) => {
      if (!active) return;
      setLoading(false);
      if (res.ok && res.card) setCard(res.card);
    });
    return () => {
      active = false;
    };
  }, [friendId]);

  const heartStyle = useAnimatedStyle(() => ({
    opacity: heartPop.value,
    transform: [{ translateY: (1 - heartPop.value) * 14 }, { scale: 0.8 + heartPop.value * 0.25 }],
  }));

  const onTapSprite = useCallback((side: "me" | "friend") => {
    setFocusSide(side);
  }, []);

  const onPressCheer = useCallback(async () => {
    if (!friendId || cheering || card?.cheeredToday) return;
    setCheering(true);
    const res = await sendCheer(friendId);
    setCheering(false);
    if (!res.ok) {
      showAppNotice(
        {
          icon: "alert-circle-outline",
          tone: "danger",
          title: t("account.errors.genericTitle"),
          message: t(res.error === "network" ? "account.errors.network" : "account.errors.unknown"),
        },
        t("common.ok"),
      );
      return;
    }
    if (res.status === "sent") {
      friendStageRef.current?.hop(true);
      heartPop.value = withSequence(
        withTiming(1, { duration: 220, easing: Easing.out(Easing.back(1.6)) }),
        withTiming(1, { duration: 900 }),
        withTiming(0, { duration: 260 }),
      );
      setCard((prev) =>
        prev
          ? {
              ...prev,
              cheeredToday: true,
              cheersReceivedToday: prev.cheersReceivedToday + 1,
            }
          : prev,
      );
    } else if (res.status === "already_cheered") {
      setCard((prev) => (prev ? { ...prev, cheeredToday: true } : prev));
    }
  }, [friendId, cheering, card?.cheeredToday, heartPop, t]);

  const activeChallenge = useMemo(
    () =>
      friendId
        ? challenges.find((c) => c.opponent.id === friendId && (c.status === "active" || c.status === "pending")) ??
          null
        : null,
    [challenges, friendId],
  );

  const sharedStreak = useMemo(
    () => (friendId ? streaks.find((s) => s.friend.id === friendId) ?? null : null),
    [streaks, friendId],
  );

  const onStartChallenge = useCallback(
    async (metric: ChallengeMetric) => {
      if (!friendId || challengeBusy) return;
      setChallengeBusy(true);
      const res = await createChallenge(friendId, metric);
      setChallengeBusy(false);
      setChallengePickerOpen(false);
      if (!res.ok) {
        showAppNotice(
          {
            icon: "alert-circle-outline",
            tone: "danger",
            title: t("account.errors.genericTitle"),
            message: t(res.error === "network" ? "account.errors.network" : "account.errors.unknown"),
          },
          t("common.ok"),
        );
        return;
      }
      if (res.status === "plus_required") {
        showLuarlyPlusLimitPrompt("challenges", { beforeNavigate: onClose });
        return;
      }
      if (res.status === "created") {
        showAppNotice(
          {
            icon: "trophy-outline",
            tone: "primary",
            title: t("challenges.sentTitle"),
            message: t("challenges.sentMessage", {
              name: card?.displayName ?? friend?.displayName ?? "",
              metric: t(metric === "distance" ? "challenges.metricDistance" : "challenges.metricStudy"),
            }),
          },
          t("common.ok"),
        );
      }
    },
    [friendId, challengeBusy, card?.displayName, friend?.displayName, onClose, t],
  );

  const onPressChallenge = useCallback(() => {
    if (!activeChallenge) {
      if (!isPlus && countActiveOrOutgoingChallenges(challenges) >= FREE_MAX_ACTIVE_CHALLENGES) {
        showLuarlyPlusLimitPrompt("challenges", { beforeNavigate: onClose });
        return;
      }
      setChallengePickerOpen((open) => !open);
      return;
    }
    if (activeChallenge.status === "pending") {
      setChallengeBusy(true);
      if (activeChallenge.isChallenger) {
        void cancelChallenge(activeChallenge.id).finally(() => setChallengeBusy(false));
      } else {
        void respondChallenge(activeChallenge, true)
          .then((res) => {
            if (!res.ok) {
              showAppNotice(
                {
                  icon: "alert-circle-outline",
                  tone: "danger",
                  title: t("account.errors.genericTitle"),
                  message: t(res.error === "network" ? "account.errors.network" : "account.errors.unknown"),
                },
                t("common.ok"),
              );
            } else if (res.status === "plus_required") {
              showLuarlyPlusLimitPrompt("challenges", { beforeNavigate: onClose });
            }
          })
          .finally(() => setChallengeBusy(false));
      }
    }
  }, [activeChallenge, challenges, isPlus, onClose, t]);

  const onRequestStreak = useCallback(async () => {
    if (!friendId || streakBusy) return;
    if (!isPlus && countActiveOrOutgoingSharedStreaks(streaks) >= FREE_MAX_ACTIVE_SHARED_STREAKS) {
      showLuarlyPlusLimitPrompt("sharedStreaks", { beforeNavigate: onClose });
      return;
    }
    setStreakBusy(true);
    const res = await requestSharedStreak(friendId);
    setStreakBusy(false);
    if (!res.ok) {
      showAppNotice(
        {
          icon: "alert-circle-outline",
          tone: "danger",
          title: t("account.errors.genericTitle"),
          message: t(res.error === "network" ? "account.errors.network" : "account.errors.unknown"),
        },
        t("common.ok"),
      );
      return;
    }
    if (res.status === "plus_required") {
      showLuarlyPlusLimitPrompt("sharedStreaks", { beforeNavigate: onClose });
    }
  }, [friendId, isPlus, onClose, streakBusy, streaks, t]);

  const onCancelStreakRequest = useCallback(async () => {
    if (!friendId || streakBusy) return;
    setStreakBusy(true);
    await removeSharedStreak(friendId);
    setStreakBusy(false);
  }, [friendId, streakBusy]);

  const onRespondStreak = useCallback(
    async (accept: boolean) => {
      if (!friendId || streakBusy) return;
      setStreakBusy(true);
      const res = await respondSharedStreak(friendId, accept);
      setStreakBusy(false);
      if (!res.ok) {
        showAppNotice(
          {
            icon: "alert-circle-outline",
            tone: "danger",
            title: t("account.errors.genericTitle"),
            message: t(res.error === "network" ? "account.errors.network" : "account.errors.unknown"),
          },
          t("common.ok"),
        );
        return;
      }
      if (accept && res.status === "plus_required") {
        showLuarlyPlusLimitPrompt("sharedStreaks", { beforeNavigate: onClose });
      }
    },
    [friendId, onClose, streakBusy, t],
  );

  const onNudgeStreak = useCallback(async () => {
    if (!friendId || !sharedStreak || streakBusy) return;
    setStreakBusy(true);
    await nudgeSharedStreak(friendId, sharedStreak.currentStreak);
    setStreakBusy(false);
  }, [friendId, sharedStreak, streakBusy]);

  const onClaimStreakReward = useCallback(async () => {
    if (!friendId || !sharedStreak || streakBusy || sharedStreak.claimableXp <= 0) return;
    setStreakBusy(true);
    const res = await claimSharedStreakReward(friendId);
    setStreakBusy(false);
    if (res.ok && res.xp > 0) {
      friendStageRef.current?.hop(true);
      myStageRef.current?.hop(true);
      showAppNotice(
        {
          icon: "flame",
          tone: "primary",
          title: t("sharedStreaks.rewardTitle", { days: res.milestone }),
          message: t("sharedStreaks.rewardClaimed", {
            name: card?.displayName ?? friend?.displayName ?? "",
            xp: res.xp,
          }),
        },
        t("common.ok"),
      );
    }
  }, [friendId, sharedStreak, streakBusy, card?.displayName, friend?.displayName, t]);

  if (!friend) return null;

  const displayName = card?.displayName ?? friend.displayName;
  const username = card?.username ?? friend.username;
  const friendLook = card?.look ?? friend.look;
  const friendXp = card?.xp ?? friend.xp ?? 0;
  const friendStreak = card?.streak ?? friend.streak ?? 0;
  const friendHealth = card?.healthRatio ?? friend.healthRatio ?? 1;
  const friendWins = card?.challengeWins ?? friend.challengeWins ?? 0;
  const needsCheer = friendHealth < NEEDS_CHEER_THRESHOLD;

  const myLevel = levelForXp(myXp);
  const friendLevel = levelForXp(friendXp);
  const myHealthPct = Math.round(Math.min(1, Math.max(0, myStats.healthRatio)) * 100);
  const friendHealthPct = Math.round(Math.min(1, Math.max(0, friendHealth)) * 100);

  const myGoalsDone = myToday.goals.filter((g) => g.completed).length;
  const myGoalsTotal = myToday.goals.length;
  const mySteps = myToday.steps;
  const myDistance = round1(myToday.meters * MILES_PER_METER);
  const myWork = round1(myToday.workHours);

  const friendGoalsDone = card?.todayGoalsDone ?? friend.todayGoalsDone;
  const friendGoalsTotal = card?.todayGoalsTotal ?? friend.todayGoalsTotal;
  const friendSteps = card?.todaySteps ?? friend.todaySteps;
  const friendDistance = card?.todayDistanceMiles ?? friend.todayDistanceMiles;
  const friendWork = card?.todayWorkHours ?? friend.todayWorkHours;
  const hasTodayStats =
    friendGoalsDone !== undefined &&
    friendGoalsTotal !== undefined &&
    friendDistance !== undefined &&
    friendWork !== undefined;
  const hasStepsToday = friendSteps !== undefined;

  const lookLabel = (look: AvatarLook) =>
    look.costume ? t(`achievements.costumes.${look.costume}`) : t(`achievements.skins.${look.skin}`);

  const stageHalfWidth = Math.min(168, Math.floor((Math.min(windowWidth - 40, 420) - 36) / 2));
  const stageHeight = Math.round(stageHalfWidth * 0.9);
  const cheeredToday = card?.cheeredToday === true;

  const compareRows: {
    label: string;
    mine: string;
    theirs: string;
    myScore: number;
    theirScore: number;
    friendAlert?: boolean;
  }[] = [
    {
      label: t("friendCard.stats.level"),
      mine: t("friendCard.levelShort", { level: myLevel }),
      theirs: t("friendCard.levelShort", { level: friendLevel }),
      myScore: myLevel,
      theirScore: friendLevel,
    },
    {
      label: t("friendCard.stats.xp"),
      mine: formatXp(myXp, locale),
      theirs: formatXp(friendXp, locale),
      myScore: myXp,
      theirScore: friendXp,
    },
    {
      label: t("friendCard.stats.streak"),
      mine: `${myStats.goalStreak}d`,
      theirs: `${friendStreak}d`,
      myScore: myStats.goalStreak,
      theirScore: friendStreak,
    },
    {
      label: t("friendCard.stats.health"),
      mine: `${myHealthPct}%`,
      theirs: `${friendHealthPct}%`,
      myScore: myHealthPct,
      theirScore: friendHealthPct,
      friendAlert: needsCheer,
    },
    {
      label: t("friendCard.stats.goalsToday"),
      mine: t("stats.summary.goalsValue", { done: myGoalsDone, total: myGoalsTotal }),
      theirs: hasTodayStats
        ? t("stats.summary.goalsValue", { done: friendGoalsDone, total: friendGoalsTotal })
        : "—",
      myScore: hasTodayStats && myGoalsTotal > 0 ? myGoalsDone / myGoalsTotal + myGoalsDone / 1000 : 0,
      theirScore:
        hasTodayStats && friendGoalsTotal > 0 ? friendGoalsDone / friendGoalsTotal + friendGoalsDone / 1000 : 0,
    },
    {
      label: t("friendCard.stats.stepsToday"),
      mine: formatXp(mySteps, locale),
      theirs: hasStepsToday ? formatXp(friendSteps, locale) : "—",
      myScore: hasStepsToday ? mySteps : 0,
      theirScore: hasStepsToday ? friendSteps : 0,
    },
    {
      label: t("friendCard.stats.distanceToday"),
      mine: t("stats.summary.distanceValue", { distance: myDistance }),
      theirs: hasTodayStats ? t("stats.summary.distanceValue", { distance: friendDistance }) : "—",
      myScore: hasTodayStats ? myDistance : 0,
      theirScore: hasTodayStats ? friendDistance : 0,
    },
    {
      label: t("friendCard.stats.studyToday"),
      mine: formatHours(myWork),
      theirs: hasTodayStats ? formatHours(friendWork) : "—",
      myScore: hasTodayStats ? myWork : 0,
      theirScore: hasTodayStats ? friendWork : 0,
    },
  ];

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View className="flex-1 justify-end bg-black/45" style={sheetFrame.container}>
        <Pressable
          className="flex-1"
          style={sheetFrame.container ? StyleSheet.absoluteFill : undefined}
          onPress={onClose}
          accessibilityLabel={t("common.done")}
        />
        <View
          className="max-h-[93%] rounded-t-3xl bg-white px-5 pt-3"
          style={[{ paddingBottom: Math.max(insets.bottom, 16) + 10 }, sheetFrame.sheet]}
        >
          {/* Sheet handle & header */}
          <View className="mb-3 items-center">
            <View className="mb-3 h-1 w-10 rounded-full bg-neutral-200" />
            <View className="w-full flex-row items-center justify-between gap-2">
              <View className="min-w-0 flex-1">
                <View className="flex-row items-center gap-2">
                  <GlowingUsername
                    text={displayName}
                    isPlus={card?.isPlus ?? friend?.isPlus ?? false}
                    style={{ fontFamily: Pixelify.bold, fontSize: 20, color: "#171717", flexShrink: 1 }}
                    sparkleSize={14}
                    numberOfLines={1}
                  />
                  {friendWins > 0 ? (
                    <View className="flex-row items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5">
                      <Ionicons name="trophy" size={12} color="#d97706" />
                      <Text style={{ fontFamily: Pixelify.bold, fontSize: 11, color: "#b45309" }}>
                        {friendWins}
                      </Text>
                    </View>
                  ) : null}
                </View>
                {username ? (
                  <Text className="text-xs text-neutral-500" style={{ fontFamily: Pixelify.regular }}>
                    @{username}
                  </Text>
                ) : null}
              </View>
              <View className="flex-row items-center gap-2">
                {friend ? (
                  <Pressable
                    onPress={() => {
                      if (onOpenMenu) {
                        onOpenMenu();
                        return;
                      }
                      openPersonMenu(t, friend, {
                        isFriend: true,
                        onDone: () => {
                          onFriendRemoved?.();
                          onClose();
                        },
                      });
                    }}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={t("friends.reportOrBlock")}
                    className="size-8 items-center justify-center rounded-full bg-neutral-100 active:opacity-70"
                  >
                    <Ionicons name="ellipsis-horizontal" size={18} color="#525252" />
                  </Pressable>
                ) : null}
                <Pressable
                  onPress={onClose}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={t("common.done")}
                  className="size-8 items-center justify-center rounded-full bg-neutral-100 active:opacity-70"
                >
                  <Ionicons name="close" size={18} color="#525252" />
                </Pressable>
              </View>
            </View>
          </View>

          <ScrollView showsVerticalScrollIndicator={false}>
            {/* Animated side-by-side Lua stage */}
            <LinearGradient
              colors={["#d1fae5", "#f8fafc"]}
              start={{ x: 0, y: 0 }}
              end={{ x: 0, y: 0.85 }}
              className="overflow-hidden rounded-2xl border border-neutral-100 px-2 pb-3.5 pt-2"
            >
              <View className="flex-row items-end justify-around">
                {/* Your Lua */}
                <View className="items-center" style={{ width: stageHalfWidth }}>
                  <MiniLuaStage
                    ref={myStageRef}
                    width={stageHalfWidth}
                    height={stageHeight}
                    look={myLook}
                    active={visible}
                    reduceMotion={reduceMotion}
                    onPress={() => onTapSprite("me")}
                    accessibilityLabel={t("common.you")}
                  />
                  <View className="mt-1">
                    <GlowingUsername
                      text={t("common.you")}
                      isPlus={billing.isPlus}
                      centered
                      style={{ fontFamily: Pixelify.bold, fontSize: 14, color: "#171717", textAlign: "center" }}
                      numberOfLines={1}
                    />
                  </View>
                  <Text
                    className="text-center text-xs text-neutral-600"
                    style={{ fontFamily: Pixelify.medium }}
                    numberOfLines={1}
                  >
                    {t("friendCard.levelAndLook", { level: myLevel, look: lookLabel(myLook) })}
                  </Text>
                </View>

                {/* Friend's Lua */}
                <View className="items-center" style={{ width: stageHalfWidth }}>
                  <View>
                    <MiniLuaStage
                      ref={friendStageRef}
                      width={stageHalfWidth}
                      height={stageHeight}
                      look={friendLook}
                      active={visible}
                      reduceMotion={reduceMotion}
                      onPress={() => onTapSprite("friend")}
                      accessibilityLabel={displayName}
                    />
                    <Animated.View
                      pointerEvents="none"
                      style={[
                        {
                          position: "absolute",
                          top: 8,
                          alignSelf: "center",
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 4,
                          backgroundColor: CHEER_ROSE,
                          borderRadius: 999,
                          paddingHorizontal: 10,
                          paddingVertical: 4,
                        },
                        heartStyle,
                      ]}
                    >
                      <Ionicons name="heart" size={12} color="#ffffff" />
                      <Text style={{ fontFamily: Pixelify.bold, fontSize: 11, color: "#ffffff" }}>
                        {t("cheers.sentBadge")}
                      </Text>
                    </Animated.View>
                  </View>
                  <View className="mt-1">
                    <GlowingUsername
                      text={displayName}
                      isPlus={card?.isPlus ?? friend?.isPlus ?? false}
                      centered
                      style={{ fontFamily: Pixelify.bold, fontSize: 14, color: "#171717", textAlign: "center" }}
                      numberOfLines={1}
                    />
                  </View>
                  <Text
                    className="text-center text-xs text-neutral-600"
                    style={{ fontFamily: Pixelify.medium }}
                    numberOfLines={1}
                  >
                    {t("friendCard.levelAndLook", { level: friendLevel, look: lookLabel(friendLook) })}
                  </Text>
                  {needsCheer ? (
                    <View className="mt-1 flex-row items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5">
                      <Ionicons name="heart" size={10} color={CHEER_ROSE} />
                      <Text style={{ fontFamily: Pixelify.semibold, fontSize: 10, color: CHEER_ROSE }}>
                        {t("friendCard.needsCheer")}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </View>
            </LinearGradient>

            {/* Side-by-side stats table */}
            <View className="mt-3 overflow-hidden rounded-2xl border border-neutral-200 bg-neutral-50">
              <View className="flex-row items-center bg-neutral-100 px-3.5 py-2">
                <GlowingUsername
                  text={t("common.you")}
                  isPlus={billing.isPlus}
                  style={{
                    flex: 1,
                    fontSize: 12,
                    fontFamily: Pixelify.bold,
                    color: focusSide === "me" ? LUA_GREEN : "#404040",
                  }}
                  numberOfLines={1}
                />
                <Text className="w-24 text-center text-[11px] uppercase text-neutral-400" style={{ fontFamily: Pixelify.semibold }}>
                  {t("friendCard.stats.header")}
                </Text>
                <GlowingUsername
                  text={displayName}
                  isPlus={card?.isPlus ?? friend?.isPlus ?? false}
                  style={{
                    flex: 1,
                    textAlign: "right",
                    fontSize: 12,
                    fontFamily: Pixelify.bold,
                    color: focusSide === "friend" ? LUA_GREEN : "#404040",
                  }}
                  numberOfLines={1}
                />
              </View>

              {compareRows.map((row, idx) => {
                const myLead = row.myScore > row.theirScore;
                const theirLead = row.theirScore > row.myScore;
                return (
                  <View key={row.label}>
                    {idx > 0 ? <View className="mx-3.5 h-px bg-neutral-200/70" /> : null}
                    <View className="flex-row items-center px-3.5 py-1.5">
                      <Text
                        className="flex-1 text-sm"
                        style={{
                          fontFamily: myLead ? Pixelify.bold : Pixelify.medium,
                          color: myLead ? LUA_GREEN : "#171717",
                        }}
                      >
                        {row.mine}
                      </Text>
                      <Text
                        className="w-28 text-center text-xs text-neutral-500"
                        style={{ fontFamily: Pixelify.regular }}
                        numberOfLines={1}
                      >
                        {row.label}
                      </Text>
                      <Text
                        className="flex-1 text-right text-sm"
                        style={{
                          fontFamily: theirLead || row.friendAlert ? Pixelify.bold : Pixelify.medium,
                          color: row.friendAlert ? CHEER_ROSE : theirLead ? LUA_GREEN : "#171717",
                        }}
                      >
                        {row.theirs}
                      </Text>
                    </View>
                  </View>
                );
              })}
            </View>

            {/* Shared streak card */}
            {(() => {
              const isActive = sharedStreak?.status === "active";
              const streakDays = isActive ? sharedStreak.currentStreak : 0;
              const bothDoneToday = isActive && sharedStreak.myDoneToday && sharedStreak.friendDoneToday;
              const pastDays = isActive ? sharedStreak.recentDays.slice(-6) : [];
              const todaySlot = pastDays.length; // Starts at 0 (first square) on Day 1
              const nudged = nudgedToday.includes(friend.id);
              const pairHasPlus = sharedStreak
                ? billing.devPreviewPlus === true
                  ? true
                  : billing.devPreviewPlus === false
                    ? sharedStreak.friendIsPlus
                    : sharedStreak.pairHasPlus
                : isPlus;
              const freezeReady = sharedStreak
                ? pairHasPlus &&
                  (sharedStreak.freezeAvailable ||
                    (billing.devPreviewPlus === true && !sharedStreak.recentDays.includes("frozen")))
                : isPlus;
              const savedByFriendFreeze =
                isActive && !isPlus && sharedStreak.freezeSavedByFriend;

              return (
                <View
                  className="mt-2.5 flex-row items-center gap-2.5 rounded-2xl px-2.5 py-2"
                  style={{
                    backgroundColor: "#f2fdf6",
                    borderWidth: 1.5,
                    borderColor: "#dcfce7",
                  }}
                >
                  {/* White rounded-square icon tile */}
                  <View
                    className="size-9 items-center justify-center rounded-xl bg-white"
                    style={{
                      shadowColor: "#16a34a",
                      shadowOffset: { width: 0, height: 1 },
                      shadowOpacity: 0.08,
                      shadowRadius: 4,
                      elevation: 1,
                    }}
                  >
                    <Ionicons name="flame" size={17} color={LUA_GREEN} />
                  </View>

                  {/* Title · X days + 7-day sequence starting at square 1 */}
                  <View className="min-w-0 flex-1">
                    <View className="flex-row items-baseline gap-1">
                      <Text
                        className="text-xs text-neutral-900"
                        style={{ fontFamily: Pixelify.bold }}
                        numberOfLines={1}
                      >
                        {t("sharedStreaks.title")}
                      </Text>
                      <Text className="text-[11px] text-neutral-500" style={{ fontFamily: Pixelify.medium }}>
                        · {streakDays} {streakDays === 1 ? "day" : "days"}
                      </Text>
                    </View>

                    <View className="mt-1 flex-row items-center gap-1">
                      {Array.from({ length: 7 }, (_, i) => {
                        const past = i < pastDays.length ? pastDays[i] : null;
                        const isToday = i === todaySlot;
                        if (past === "done" || (isToday && bothDoneToday)) {
                          return (
                            <View
                              key={i}
                              className="size-[15px] items-center justify-center rounded-[4px]"
                              style={{ backgroundColor: "#dcfce7" }}
                            >
                              <Ionicons name="checkmark" size={10} color="#15803d" />
                            </View>
                          );
                        }
                        if (past === "missed") {
                          return (
                            <View
                              key={i}
                              className="size-[15px] items-center justify-center rounded-[4px]"
                              style={{ backgroundColor: "#fee2e2" }}
                            >
                              <Ionicons name="close" size={10} color="#dc2626" />
                            </View>
                          );
                        }
                        if (past === "frozen") {
                          return (
                            <View
                              key={i}
                              className="size-[15px] items-center justify-center rounded-[4px]"
                              style={{ backgroundColor: "#e0f2fe" }}
                            >
                              <Ionicons name="snow" size={10} color="#0284c7" />
                            </View>
                          );
                        }
                        const projectedDay = bothDoneToday
                          ? streakDays + (i - todaySlot)
                          : streakDays + 1 + (i - todaySlot);
                        const isRewardSlot =
                          projectedDay === 3 || (projectedDay >= 7 && projectedDay % 7 === 0);
                        return (
                          <View
                            key={i}
                            className="size-[15px] rounded-[4px]"
                            style={{
                              backgroundColor: "#ffffff",
                              borderWidth: 1.5,
                              borderColor: isRewardSlot ? "#e6c86e" : isToday ? "#7cc996" : "#e2e5ea",
                            }}
                          />
                        );
                      })}
                    </View>

                    {/* Pair freeze protection status (a Luarly+ perk, so none in the free build) */}
                    {!MONETIZATION_ENABLED ? null : savedByFriendFreeze ? (
                      <View className="mt-1 flex-row items-center gap-1">
                        <Ionicons name="snow" size={10} color="#0284c7" />
                        <Text
                          className="shrink text-[10px]"
                          style={{ fontFamily: Pixelify.semibold, color: "#0369a1" }}
                          numberOfLines={1}
                        >
                          {t("sharedStreaks.freezeSavedMessage", { name: displayName })}
                        </Text>
                      </View>
                    ) : pairHasPlus ? (
                      <View className="mt-1 flex-row items-center gap-1">
                        <Ionicons
                          name="snow-outline"
                          size={10}
                          color={freezeReady ? "#0284c7" : "#94a3b8"}
                        />
                        <Text
                          className="text-[10px]"
                          style={{
                            fontFamily: Pixelify.medium,
                            color: freezeReady ? "#0369a1" : "#64748b",
                          }}
                          numberOfLines={1}
                        >
                          {freezeReady
                            ? t("sharedStreaks.freezeReady")
                            : t("sharedStreaks.freezeUsed")}
                        </Text>
                      </View>
                    ) : (
                      <Pressable
                        onPress={() => showLuarlyPlusLimitPrompt("sharedStreakFreeze", { beforeNavigate: onClose })}
                        hitSlop={6}
                        accessibilityRole="button"
                        className="mt-1 flex-row items-center gap-1 self-start active:opacity-70"
                      >
                        <Ionicons name="snow-outline" size={10} color="#b45309" />
                        <Text
                          className="text-[10px]"
                          style={{ fontFamily: Pixelify.semibold, color: "#b45309" }}
                          numberOfLines={1}
                        >
                          {t("sharedStreaks.freezeLockedChip")}
                        </Text>
                      </Pressable>
                    )}
                  </View>

                  {/* Right action pill */}
                  {!sharedStreak ? (
                    <Pressable
                      onPress={() => void onRequestStreak()}
                      disabled={streakBusy}
                      accessibilityRole="button"
                      className="items-center justify-center rounded-2xl px-5 py-3 active:opacity-80"
                      style={{
                        backgroundColor: "#d9fbe5",
                        borderWidth: 1.5,
                        borderColor: "#86efac",
                      }}
                    >
                      <Text style={{ fontFamily: Pixelify.bold, fontSize: 14, color: "#15803d" }}>
                        {t("sharedStreaks.start")}
                      </Text>
                    </Pressable>
                  ) : sharedStreak.status === "pending" && !sharedStreak.isRequester ? (
                    <View className="flex-row gap-1.5">
                      <Pressable
                        onPress={() => void onRespondStreak(true)}
                        disabled={streakBusy}
                        accessibilityRole="button"
                        className="rounded-xl px-3 py-2 active:opacity-80"
                        style={{ backgroundColor: LUA_GREEN }}
                      >
                        <Text style={{ fontFamily: Pixelify.bold, fontSize: 12, color: "#ffffff" }}>
                          {t("friends.accept")}
                        </Text>
                      </Pressable>
                      <Pressable
                        onPress={() => void onRespondStreak(false)}
                        disabled={streakBusy}
                        accessibilityRole="button"
                        className="rounded-xl bg-white px-2.5 py-2 active:opacity-80"
                        style={{ borderWidth: 1, borderColor: "#e5e7eb" }}
                      >
                        <Ionicons name="close" size={14} color="#525252" />
                      </Pressable>
                    </View>
                  ) : sharedStreak.status === "pending" ? (
                    <Pressable
                      onPress={() => void onCancelStreakRequest()}
                      disabled={streakBusy}
                      accessibilityRole="button"
                      accessibilityLabel={t("friends.cancelRequest")}
                      className="flex-row items-center gap-1 rounded-2xl bg-white px-3.5 py-2.5 active:opacity-75"
                      style={{ borderWidth: 1.5, borderColor: "#d1d5db" }}
                    >
                      <Text className="text-xs text-neutral-600" style={{ fontFamily: Pixelify.bold }}>
                        {t("friends.requestedLabel")}
                      </Text>
                      <Ionicons name="close" size={13} color="#525252" />
                    </Pressable>
                  ) : sharedStreak.claimableXp > 0 ? (
                    <Pressable
                      onPress={() => void onClaimStreakReward()}
                      disabled={streakBusy}
                      accessibilityRole="button"
                      className="flex-row items-center gap-1 rounded-2xl px-3.5 py-2.5 active:opacity-80"
                      style={{ backgroundColor: LUA_GREEN }}
                    >
                      <Ionicons name="sparkles" size={13} color="#ffffff" />
                      <Text style={{ fontFamily: Pixelify.bold, fontSize: 12, color: "#ffffff" }}>
                        {t("sharedStreaks.claimXp", { xp: sharedStreak.claimableXp })}
                      </Text>
                    </Pressable>
                  ) : !sharedStreak.friendDoneToday ? (
                    <Pressable
                      onPress={() => void onNudgeStreak()}
                      disabled={streakBusy || nudged}
                      accessibilityRole="button"
                      className="flex-row items-center gap-1 rounded-2xl px-4 py-2.5 active:opacity-80"
                      style={
                        nudged
                          ? { backgroundColor: "#ffffff", borderWidth: 1.5, borderColor: "#d1d5db" }
                          : { backgroundColor: "#d9fbe5", borderWidth: 1.5, borderColor: "#86efac" }
                      }
                    >
                      <Ionicons
                        name={nudged ? "checkmark" : "notifications-outline"}
                        size={14}
                        color={nudged ? "#525252" : "#15803d"}
                      />
                      <Text
                        style={{
                          fontFamily: Pixelify.bold,
                          fontSize: 13,
                          color: nudged ? "#525252" : "#15803d",
                        }}
                      >
                        {nudged ? t("sharedStreaks.nudged") : t("sharedStreaks.nudge")}
                      </Text>
                    </Pressable>
                  ) : (
                    <View
                      className="size-10 items-center justify-center rounded-2xl"
                      style={{ backgroundColor: "#d9fbe5", borderWidth: 1.5, borderColor: "#86efac" }}
                    >
                      <Ionicons name="checkmark" size={18} color="#15803d" />
                    </View>
                  )}
                </View>
              );
            })()}

          </ScrollView>

          {/* Pinned action buttons so they are never cut off */}
          <View className="mt-3 flex-row gap-2.5">
            <Pressable
              onPress={() => void onPressCheer()}
              disabled={cheering || cheeredToday || loading}
              accessibilityRole="button"
              className="flex-1 flex-row items-center justify-center gap-2 rounded-xl border py-3.5 active:opacity-80"
              style={{
                backgroundColor: cheeredToday ? "#f5f5f5" : CHEER_ROSE_BG,
                borderColor: cheeredToday ? "#e5e5e5" : CHEER_ROSE_BORDER,
                opacity: cheering ? 0.7 : 1,
              }}
            >
              {cheering ? (
                <ActivityIndicator color={CHEER_ROSE} size="small" />
              ) : (
                <Ionicons
                  name={cheeredToday ? "checkmark-circle" : "heart"}
                  size={18}
                  color={cheeredToday ? LUA_GREEN : CHEER_ROSE}
                />
              )}
              <Text
                style={{
                  fontFamily: Pixelify.bold,
                  fontSize: 14,
                  color: cheeredToday ? "#525252" : CHEER_ROSE,
                }}
              >
                {cheeredToday
                  ? t("friendCard.cheeredToday")
                  : needsCheer
                    ? t("friendCard.cheerToHeal")
                    : t("friendCard.cheer")}
              </Text>
            </Pressable>

            <Pressable
              onPress={onPressChallenge}
              disabled={challengeBusy || (activeChallenge !== null && activeChallenge.status === "active")}
              accessibilityRole="button"
              className="flex-1 flex-row items-center justify-center gap-2 rounded-xl border py-3.5 active:opacity-80"
              style={{
                borderColor:
                  activeChallenge && (activeChallenge.status === "active" || activeChallenge.isChallenger)
                    ? "#e5e5e5"
                    : LUA_GREEN,
                backgroundColor:
                  activeChallenge && (activeChallenge.status === "active" || activeChallenge.isChallenger)
                    ? "#f5f5f5"
                    : "rgba(22,163,74,0.08)",
              }}
            >
              {challengeBusy ? (
                <ActivityIndicator color={LUA_GREEN} size="small" />
              ) : (
                <Ionicons
                  name={activeChallenge?.status === "pending" && activeChallenge.isChallenger ? "close-circle-outline" : "trophy-outline"}
                  size={18}
                  color={
                    activeChallenge && (activeChallenge.status === "active" || activeChallenge.isChallenger)
                      ? "#737373"
                      : LUA_GREEN
                  }
                />
              )}
              <Text
                style={{
                  fontFamily: Pixelify.bold,
                  fontSize: 14,
                  color:
                    activeChallenge && (activeChallenge.status === "active" || activeChallenge.isChallenger)
                      ? "#525252"
                      : LUA_GREEN,
                }}
              >
                {!activeChallenge
                  ? t("friendCard.challenge")
                  : activeChallenge.status === "active"
                    ? t("challenges.duelActive")
                    : activeChallenge.isChallenger
                      ? t("challenges.inviteSentShort")
                      : t("challenges.acceptDuel")}
              </Text>
            </Pressable>
          </View>
        </View>

        {/* Centered popup overlay on top of the modal for picking a 7-day duel */}
        {challengePickerOpen && !activeChallenge ? (
          <Pressable
            onPress={() => setChallengePickerOpen(false)}
            className="absolute inset-0 items-center justify-center bg-black/45 px-7"
          >
            <Pressable
              onPress={() => {}}
              className="w-full max-w-[340px] rounded-3xl bg-white p-5"
              style={{
                shadowColor: "#000",
                shadowOffset: { width: 0, height: 8 },
                shadowOpacity: 0.18,
                shadowRadius: 18,
                elevation: 10,
              }}
            >
              <View className="mb-3 items-center">
                <View
                  className="mb-2.5 size-12 items-center justify-center rounded-2xl"
                  style={{ backgroundColor: "rgba(22,163,74,0.10)" }}
                >
                  <Ionicons name="trophy-outline" size={24} color={LUA_GREEN} />
                </View>
                <Text className="text-center text-lg text-neutral-900" style={{ fontFamily: Pixelify.bold }}>
                  {t("friendCard.challenge")} · {displayName}
                </Text>
                <Text className="mt-0.5 text-center text-xs text-neutral-500" style={{ fontFamily: Pixelify.regular }}>
                  {t("challenges.pickPrompt")}
                </Text>
              </View>

              <View className="gap-2.5">
                <Pressable
                  onPress={() => void onStartChallenge("distance")}
                  disabled={challengeBusy}
                  accessibilityRole="button"
                  className="flex-row items-center justify-center gap-2 rounded-2xl py-3.5 active:opacity-80"
                  style={{ backgroundColor: "#eff6ff", borderWidth: 1.5, borderColor: "#bfdbfe" }}
                >
                  <Ionicons name="footsteps" size={18} color="#2563eb" />
                  <Text style={{ fontFamily: Pixelify.bold, fontSize: 14, color: "#2563eb" }}>
                    {t("challenges.metricDistance")}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => void onStartChallenge("study")}
                  disabled={challengeBusy}
                  accessibilityRole="button"
                  className="flex-row items-center justify-center gap-2 rounded-2xl py-3.5 active:opacity-80"
                  style={{ backgroundColor: "#f5f3ff", borderWidth: 1.5, borderColor: "#ddd6fe" }}
                >
                  <Ionicons name="briefcase-outline" size={18} color="#7c3aed" />
                  <Text style={{ fontFamily: Pixelify.bold, fontSize: 14, color: "#7c3aed" }}>
                    {t("challenges.metricStudy")}
                  </Text>
                </Pressable>
              </View>

              <Pressable
                onPress={() => setChallengePickerOpen(false)}
                accessibilityRole="button"
                className="mt-3 items-center rounded-xl py-2.5 active:opacity-70"
              >
                <Text className="text-sm text-neutral-500" style={{ fontFamily: Pixelify.semibold }}>
                  {t("friends.cancelRequest")}
                </Text>
              </Pressable>
            </Pressable>
          </Pressable>
        ) : null}
        {/* Alerts/menus raised while this modal is open (e.g. ⋯ menu) draw above it. */}
        <AppAlertHost />
      </View>
    </Modal>
  );
}
