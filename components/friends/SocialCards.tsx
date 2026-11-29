import { Ionicons } from "@expo/vector-icons";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, Text, View } from "react-native";

import type { FriendCompareTarget } from "@/components/friends/FriendCompareModal";
import { SmallButton, StatusPill } from "@/components/friends/PersonRow";
import { GlowingUsername } from "@/components/plus/PlusFlair";
import { SpriteAvatar } from "@/components/profile/SpriteAvatar";
import { Pixelify } from "@/constants/fonts";
import { LUA_GREEN } from "@/constants/mapAssets";
import { MONETIZATION_ENABLED } from "@/constants/monetization";
import { useAccount } from "@/lib/account";
import { showAppNotice } from "@/lib/appAlert";
import { useBilling } from "@/lib/billing";
import { formatHours } from "@/lib/formatters";
import { showLuarlyPlusLimitPrompt } from "@/lib/plusUpsell";
import {
  cancelChallenge,
  claimChallengeReward,
  claimSharedStreakReward,
  nudgeSharedStreak,
  removeSharedStreak,
  respondChallenge,
  respondSharedStreak,
  type ChallengeItem,
  type SharedStreakItem,
  type SocialPerson,
} from "@/lib/social";

const CARD_SHADOW = {
  shadowColor: "#000",
  shadowOffset: { width: 0, height: 2 },
  shadowOpacity: 0.06,
  shadowRadius: 8,
  elevation: 2,
} as const;

const STREAK_ORANGE = "#f97316";

function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <Text
      className="mb-2 ml-1 mt-2 text-xs uppercase tracking-widest text-neutral-400"
      style={{ fontFamily: Pixelify.semibold }}
    >
      {children}
    </Text>
  );
}

function toCompareTarget(person: SocialPerson): FriendCompareTarget {
  return {
    id: person.id,
    displayName: person.displayName,
    username: person.username,
    look: person.look,
    xp: person.xp,
    streak: person.streak,
    healthRatio: person.healthRatio,
    challengeWins: person.challengeWins,
    isPlus: person.isPlus,
  };
}

// ─── Weekly Challenges section ───────────────────────────────────────────────

export function ChallengesSection({
  challenges,
  onSelectFriend,
}: {
  challenges: ChallengeItem[];
  onSelectFriend: (friend: FriendCompareTarget) => void;
}) {
  const { t } = useTranslation();
  const { userId } = useAccount();
  const { isPlus } = useBilling();
  const [busyId, setBusyId] = useState<string | null>(null);

  if (challenges.length === 0) return null;

  const formatMetric = (c: ChallengeItem, val: number) =>
    c.metric === "distance"
      ? t("stats.summary.distanceValue", { distance: val })
      : formatHours(val);

  const onRespond = async (c: ChallengeItem, accept: boolean) => {
    setBusyId(c.id);
    const res = await respondChallenge(c, accept);
    setBusyId(null);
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
    } else if (accept && res.status === "plus_required") {
      showLuarlyPlusLimitPrompt("challenges");
    }
  };

  const onCancel = async (c: ChallengeItem) => {
    setBusyId(c.id);
    await cancelChallenge(c.id);
    setBusyId(null);
  };

  const onClaim = async (c: ChallengeItem) => {
    setBusyId(c.id);
    const res = await claimChallengeReward(c);
    setBusyId(null);
    if (res.ok && res.xp > 0) {
      showAppNotice(
        {
          icon: "trophy",
          tone: "primary",
          title: t(
            res.outcome === "won"
              ? "challenges.wonTitle"
              : res.outcome === "tied"
                ? "challenges.tiedTitle"
                : "challenges.finishedTitle",
          ),
          message: t("challenges.rewardClaimed", { xp: res.xp }),
        },
        t("common.ok"),
      );
    }
  };

  return (
    <>
      <SectionTitle>{t("challenges.sectionTitle", { count: challenges.length })}</SectionTitle>
      <View className="mb-4 overflow-hidden rounded-2xl bg-white" style={CARD_SHADOW}>
        {challenges.map((c, idx) => {
          const metricLabel = t(c.metric === "distance" ? "challenges.metricDistance" : "challenges.metricStudy");
          const busy = busyId === c.id;
          const maxScore = Math.max(c.myValue, c.opponentValue, 0.01);
          const myPct = Math.min(100, Math.round((c.myValue / maxScore) * 100));
          const oppPct = Math.min(100, Math.round((c.opponentValue / maxScore) * 100));
          const iWon = c.status === "completed" && c.winnerId === userId;
          const tied = c.status === "completed" && c.winnerId === null;

          return (
            <View key={c.id}>
              {idx > 0 ? <View className="mx-4 h-px bg-neutral-100" /> : null}
              <Pressable
                onPress={() => onSelectFriend(toCompareTarget(c.opponent))}
                className="px-4 py-3.5 active:bg-neutral-50"
              >
                <View className="flex-row items-center gap-3">
                  <SpriteAvatar look={c.opponent.look} backdrop="transparent" size={40} />
                  <View className="min-w-0 flex-1">
                    <GlowingUsername
                      text={c.opponent.displayName}
                      isPlus={c.opponent.isPlus}
                      style={{ fontFamily: Pixelify.semibold, fontSize: 14, color: "#171717" }}
                      numberOfLines={1}
                    />
                    <View className="mt-0.5 flex-row items-center gap-1.5">
                      <Ionicons
                        name={c.metric === "distance" ? "footsteps" : "briefcase-outline"}
                        size={12}
                        color={c.metric === "distance" ? "#2563eb" : "#7c3aed"}
                      />
                      <Text className="text-xs text-neutral-500" style={{ fontFamily: Pixelify.medium }}>
                        {metricLabel}
                      </Text>
                      {c.status === "active" ? (
                        <Text className="text-xs text-neutral-400" style={{ fontFamily: Pixelify.regular }}>
                          · {t("challenges.daysLeft", { count: c.daysLeft })}
                        </Text>
                      ) : null}
                    </View>
                  </View>

                  {c.status === "pending" && !c.isChallenger ? (
                    <View className="flex-row gap-1.5">
                      <SmallButton label={t("friends.accept")} disabled={busy} onPress={() => void onRespond(c, true)} />
                      <SmallButton
                        label={t("friends.decline")}
                        tone="plain"
                        disabled={busy}
                        onPress={() => void onRespond(c, false)}
                      />
                    </View>
                  ) : c.status === "pending" && c.isChallenger ? (
                    <SmallButton
                      label={t("friends.cancelRequest")}
                      tone="plain"
                      disabled={busy}
                      onPress={() => void onCancel(c)}
                    />
                  ) : c.status === "completed" && !c.claimed ? (
                    <SmallButton
                      label={t("challenges.claimXp", { xp: iWon ? 100 : tied ? 60 : 40 })}
                      icon="trophy"
                      disabled={busy}
                      onPress={() => void onClaim(c)}
                    />
                  ) : c.status === "completed" ? (
                    <StatusPill
                      label={t(
                        iWon
                          ? "challenges.resultWon"
                          : tied
                            ? "challenges.resultTied"
                            : "challenges.resultDone",
                      )}
                    />
                  ) : null}
                </View>

                {c.status === "active" || c.status === "completed" ? (
                  <View className="mt-3 gap-1.5">
                    <ProgressLine
                      label={t("common.you")}
                      isPlus={isPlus}
                      value={formatMetric(c, c.myValue)}
                      percent={myPct}
                      color={LUA_GREEN}
                      highlight={c.myValue >= c.opponentValue && c.myValue > 0}
                    />
                    <ProgressLine
                      label={c.opponent.displayName}
                      isPlus={c.opponent.isPlus}
                      value={formatMetric(c, c.opponentValue)}
                      percent={oppPct}
                      color="#64748b"
                      highlight={c.opponentValue > c.myValue}
                    />
                  </View>
                ) : null}
              </Pressable>
            </View>
          );
        })}
      </View>
    </>
  );
}

function ProgressLine({
  label,
  isPlus = false,
  value,
  percent,
  color,
  highlight,
}: {
  label: string;
  isPlus?: boolean;
  value: string;
  percent: number;
  color: string;
  highlight: boolean;
}) {
  return (
    <View>
      <View className="mb-1 flex-row items-center justify-between">
        <GlowingUsername
          text={label}
          isPlus={isPlus}
          style={{
            fontFamily: highlight || (isPlus && MONETIZATION_ENABLED) ? Pixelify.bold : Pixelify.regular,
            fontSize: 12,
            color: "#525252",
            flexShrink: 1,
          }}
          numberOfLines={1}
        />
        <Text
          className="text-xs"
          style={{ fontFamily: Pixelify.bold, color: highlight ? color : "#525252" }}
        >
          {value}
        </Text>
      </View>
      <View className="h-2 overflow-hidden rounded-full bg-neutral-100">
        <View
          className="h-full rounded-full"
          style={{ width: `${Math.max(percent, 4)}%`, backgroundColor: color, opacity: highlight ? 1 : 0.45 }}
        />
      </View>
    </View>
  );
}

// ─── Shared Streaks section ──────────────────────────────────────────────────

export function SharedStreaksSection({
  streaks,
  nudgedToday,
  onSelectFriend,
}: {
  streaks: SharedStreakItem[];
  nudgedToday: string[];
  onSelectFriend: (friend: FriendCompareTarget) => void;
}) {
  const { t } = useTranslation();
  const billing = useBilling();
  const [busyId, setBusyId] = useState<string | null>(null);

  if (streaks.length === 0) return null;

  const onRespond = async (friendId: string, accept: boolean) => {
    setBusyId(friendId);
    const res = await respondSharedStreak(friendId, accept);
    setBusyId(null);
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
    } else if (accept && res.status === "plus_required") {
      showLuarlyPlusLimitPrompt("sharedStreaks");
    }
  };

  const onCancelStreak = async (friendId: string) => {
    setBusyId(friendId);
    await removeSharedStreak(friendId);
    setBusyId(null);
  };

  const onNudge = async (item: SharedStreakItem) => {
    setBusyId(item.friend.id);
    await nudgeSharedStreak(item.friend.id, item.currentStreak);
    setBusyId(null);
  };

  const onClaimStreak = async (item: SharedStreakItem) => {
    setBusyId(item.friend.id);
    const res = await claimSharedStreakReward(item.friend.id);
    setBusyId(null);
    if (res.ok && res.xp > 0) {
      showAppNotice(
        {
          icon: "flame",
          tone: "primary",
          title: t("sharedStreaks.rewardTitle", { days: res.milestone }),
          message: t("sharedStreaks.rewardClaimed", { name: item.friend.displayName, xp: res.xp }),
        },
        t("common.ok"),
      );
    }
  };

  return (
    <>
      <SectionTitle>{t("sharedStreaks.sectionTitle", { count: streaks.length })}</SectionTitle>
      <View className="mb-4 overflow-hidden rounded-2xl bg-white" style={CARD_SHADOW}>
        {streaks.map((s, idx) => {
          const busy = busyId === s.friend.id;
          const nudged = nudgedToday.includes(s.friend.id);
          const canNudge = s.status === "active" && !s.friendDoneToday;
          const pairHasPlus =
            billing.devPreviewPlus === true
              ? true
              : billing.devPreviewPlus === false
                ? s.friendIsPlus
                : s.pairHasPlus;
          // Freezes are a Luarly+ perk, so the free build never shows them.
          const freezeReady =
            MONETIZATION_ENABLED &&
            pairHasPlus &&
            (s.freezeAvailable || (billing.devPreviewPlus === true && !s.recentDays.includes("frozen")));
          const savedByFriendFreeze =
            MONETIZATION_ENABLED && s.status === "active" && !billing.isPlus && s.freezeSavedByFriend;

          return (
            <View key={s.friend.id}>
              {idx > 0 ? <View className="mx-4 h-px bg-neutral-100" /> : null}
              <Pressable
                onPress={() => onSelectFriend(toCompareTarget(s.friend))}
                className="flex-row items-center gap-3 px-4 py-3 active:bg-neutral-50"
              >
                <SpriteAvatar look={s.friend.look} backdrop="transparent" size={40} />
                <View className="min-w-0 flex-1">
                  <View className="flex-row items-center gap-1.5">
                    <GlowingUsername
                      text={s.friend.displayName}
                      isPlus={s.friendIsPlus || s.friend.isPlus}
                      style={{ fontFamily: Pixelify.semibold, fontSize: 14, color: "#171717", flexShrink: 1 }}
                      numberOfLines={1}
                    />
                    {s.status === "active" ? (
                      <View
                        className="flex-row items-center gap-0.5 rounded-full px-2 py-0.5"
                        style={{ backgroundColor: s.currentStreak > 0 ? "#fff7ed" : "#f5f5f5" }}
                      >
                        <Ionicons
                          name="flame"
                          size={11}
                          color={s.currentStreak > 0 ? STREAK_ORANGE : "#a3a3a3"}
                        />
                        <Text
                          style={{
                            fontFamily: Pixelify.bold,
                            fontSize: 11,
                            color: s.currentStreak > 0 ? STREAK_ORANGE : "#737373",
                          }}
                        >
                          {s.currentStreak}d
                        </Text>
                      </View>
                    ) : null}
                    {s.status === "active" && freezeReady ? (
                      <View
                        className="items-center justify-center rounded-full px-1.5 py-0.5"
                        style={{ backgroundColor: "#e0f2fe" }}
                      >
                        <Ionicons name="snow" size={10} color="#0284c7" />
                      </View>
                    ) : null}
                  </View>

                  {s.status === "active" ? (
                    <>
                      <Text className="mt-0.5 text-xs text-neutral-500" style={{ fontFamily: Pixelify.regular }}>
                        {s.myDoneToday && s.friendDoneToday
                          ? t("sharedStreaks.bothDoneToday")
                          : !s.friendDoneToday
                            ? t("sharedStreaks.waitingOnFriend", { name: s.friend.displayName })
                            : t("sharedStreaks.waitingOnYou")}
                      </Text>
                      {savedByFriendFreeze ? (
                        <View className="mt-0.5 flex-row items-center gap-1">
                          <Ionicons name="snow" size={10} color="#0284c7" />
                          <Text
                            className="shrink text-[11px]"
                            style={{ fontFamily: Pixelify.semibold, color: "#0369a1" }}
                            numberOfLines={1}
                          >
                            {t("sharedStreaks.freezeSavedMessage", { name: s.friend.displayName })}
                          </Text>
                        </View>
                      ) : null}
                    </>
                  ) : (
                    <Text className="mt-0.5 text-xs text-neutral-500" style={{ fontFamily: Pixelify.regular }}>
                      {s.isRequester ? t("sharedStreaks.inviteSent") : t("sharedStreaks.inviteIncoming")}
                    </Text>
                  )}
                </View>

                {s.status === "pending" && !s.isRequester ? (
                  <View className="flex-row gap-1.5">
                    <SmallButton
                      label={t("friends.accept")}
                      disabled={busy}
                      onPress={() => void onRespond(s.friend.id, true)}
                    />
                    <SmallButton
                      label={t("friends.decline")}
                      tone="plain"
                      disabled={busy}
                      onPress={() => void onRespond(s.friend.id, false)}
                    />
                  </View>
                ) : s.status === "pending" ? (
                  <SmallButton
                    label={t("friends.cancelRequest")}
                    tone="plain"
                    disabled={busy}
                    onPress={() => void onCancelStreak(s.friend.id)}
                  />
                ) : s.claimableXp > 0 ? (
                  <SmallButton
                    label={t("sharedStreaks.claimXp", { xp: s.claimableXp })}
                    icon="sparkles"
                    disabled={busy}
                    onPress={() => void onClaimStreak(s)}
                  />
                ) : canNudge ? (
                  <SmallButton
                    label={nudged ? t("sharedStreaks.nudged") : t("sharedStreaks.nudge")}
                    icon={nudged ? "checkmark" : "notifications-outline"}
                    tone={nudged ? "plain" : "primary"}
                    disabled={busy || nudged}
                    onPress={() => void onNudge(s)}
                  />
                ) : (
                  <Ionicons name="checkmark-circle" size={20} color={LUA_GREEN} />
                )}
              </Pressable>
            </View>
          );
        })}
      </View>
    </>
  );
}
