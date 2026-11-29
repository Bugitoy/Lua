import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, Text, View } from "react-native";

import type { FriendCompareTarget } from "@/components/friends/FriendCompareModal";
import { SmallButton, StatusPill } from "@/components/friends/PersonRow";
import { GlowingInlineText } from "@/components/plus/PlusFlair";
import { SpriteAvatar } from "@/components/profile/SpriteAvatar";
import { Pixelify } from "@/constants/fonts";
import { showAppNotice } from "@/lib/appAlert";
import { cancelCoopInvite, respondCoopInvite, type CoopInvite } from "@/lib/coop";
import { dayKey, startOfDay } from "@/lib/dayKey";
import { formatAppDate, formatAppTime } from "@/lib/i18n/formatLocale";
import { showLuarlyPlusLimitPrompt } from "@/lib/plusUpsell";
import type { SocialPerson } from "@/lib/social";
import { COOP_GOAL_BONUS_XP, WALK_TOGETHER_BONUS_XP } from "@/lib/walkingRules";

const CARD_SHADOW = {
  shadowColor: "#000",
  shadowOffset: { width: 0, height: 2 },
  shadowOpacity: 0.06,
  shadowRadius: 8,
  elevation: 2,
} as const;

function SectionTitle({ children, scheduleStyle = false }: { children: ReactNode; scheduleStyle?: boolean }) {
  if (scheduleStyle) {
    return (
      <Text
        className="mb-3 px-1 text-neutral-500"
        style={{ fontFamily: Pixelify.semibold, fontSize: 11, letterSpacing: 1.4, textTransform: "uppercase" }}
      >
        {children}
      </Text>
    );
  }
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

function formatInviteWhen(invite: CoopInvite, todayLabel: string): string {
  const today = dayKey();
  const dayText =
    invite.day === today
      ? todayLabel
      : formatAppDate(startOfDay(invite.day), { weekday: "short", month: "short", day: "numeric" });
  if (invite.scheduledMinutes != null) {
    const d = new Date();
    d.setHours(Math.floor(invite.scheduledMinutes / 60), invite.scheduledMinutes % 60, 0, 0);
    return `${dayText} ${formatAppTime(d, { hour: "numeric", minute: "2-digit" })}`;
  }
  if (invite.scheduledTime && invite.scheduledTime !== "—") {
    return `${dayText} ${invite.scheduledTime}`;
  }
  return dayText;
}

type CoopInvitesSectionProps = {
  invites: CoopInvite[];
  /** When true (used on the Schedule tab), shows only pending incoming invites. */
  incomingOnly?: boolean;
  onSelectFriend?: (friend: FriendCompareTarget) => void;
  onAccepted?: (invite: CoopInvite) => void;
};

/**
 * Lists co-op goal invites (incoming pending invites with 1-tap Join, outgoing
 * pending invites with Cancel, and accepted co-op goals).
 */
export function CoopInvitesSection({
  invites,
  incomingOnly = false,
  onSelectFriend,
  onAccepted,
}: CoopInvitesSectionProps) {
  const { t } = useTranslation();
  const [busyId, setBusyId] = useState<string | null>(null);

  const visible = incomingOnly
    ? invites.filter((inv) => !inv.isSender && inv.status === "pending")
    : invites;

  if (visible.length === 0) return null;

  const onRespond = async (invite: CoopInvite, accept: boolean) => {
    setBusyId(invite.id);
    const res = await respondCoopInvite(invite, accept);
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
      return;
    }
    if (accept && res.status === "daily_limit") {
      showLuarlyPlusLimitPrompt("dailyGoals");
      return;
    }
    if (accept && res.status === "accepted") {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onAccepted?.(invite);
      showAppNotice(
        {
          icon: "checkmark",
          tone: "primary",
          title: t("coop.invites.joinedTitle"),
          message: "",
        },
        t("common.ok"),
      );
    }
  };

  const onCancel = async (invite: CoopInvite) => {
    setBusyId(invite.id);
    await cancelCoopInvite(invite.id);
    setBusyId(null);
  };

  return (
    <>
      <SectionTitle scheduleStyle={incomingOnly}>
        {t(incomingOnly ? "coop.invites.incomingTitle" : "coop.invites.sectionTitle", {
          count: visible.length,
        })}
      </SectionTitle>
      <View className="mb-4 overflow-hidden rounded-2xl bg-white" style={CARD_SHADOW}>
        {visible.map((inv, idx) => {
          const busy = busyId === inv.id;
          const when = formatInviteWhen(inv, t("common.today"));

          return (
            <View key={inv.id}>
              {idx > 0 ? <View className="mx-4 h-px bg-neutral-100" /> : null}
              <Pressable
                onPress={onSelectFriend ? () => onSelectFriend(toCompareTarget(inv.friend)) : undefined}
                disabled={!onSelectFriend}
                className="px-4 py-3.5 active:bg-neutral-50"
              >
                <View className="flex-row items-center gap-3">
                  <SpriteAvatar look={inv.friend.look} backdrop="transparent" size={40} />
                  <View className="min-w-0 flex-1">
                    <Text
                      numberOfLines={2}
                      className="text-neutral-900"
                      style={{ fontFamily: Pixelify.bold, fontSize: 13, lineHeight: 16 }}
                    >
                      {inv.title}
                    </Text>
                    <Text
                      numberOfLines={1}
                      className="mt-0.5 text-neutral-600"
                      style={{ fontFamily: Pixelify.medium, fontSize: 11 }}
                    >
                      {inv.placeName}
                    </Text>
                    <GlowingInlineText
                      numberOfLines={1}
                      text={
                        inv.isSender
                          ? t("coop.invites.sentMeta", { name: inv.friend.displayName, when })
                          : t("coop.invites.fromMeta", { name: inv.friend.displayName, when })
                      }
                      name={inv.friend.displayName}
                      isPlus={inv.friend.isPlus}
                      style={{ fontFamily: Pixelify.regular, fontSize: 10, color: "#a3a3a3", marginTop: 2 }}
                    />
                  </View>

                  {!inv.isSender && inv.status === "pending" ? (
                    <View className="gap-1.5">
                      <SmallButton
                        label={t("coop.invites.join")}
                        icon="add-circle-outline"
                        disabled={busy}
                        onPress={() => void onRespond(inv, true)}
                      />
                      <SmallButton
                        label={t("friends.decline")}
                        tone="plain"
                        disabled={busy}
                        onPress={() => void onRespond(inv, false)}
                      />
                    </View>
                  ) : inv.isSender && inv.status === "pending" ? (
                    <SmallButton
                      label={t("friends.cancelRequest")}
                      tone="plain"
                      disabled={busy}
                      onPress={() => void onCancel(inv)}
                    />
                  ) : (
                    <StatusPill label={t("coop.invites.joinedBadge")} />
                  )}
                </View>

                {!inv.isSender && inv.status === "pending" ? (
                  <View className="mt-2 flex-row items-center gap-1.5" style={{ marginLeft: 52 }}>
                    <View className="flex-1 flex-row items-center justify-center gap-1 rounded-lg border border-emerald-200/80 bg-emerald-50 px-2 py-1">
                      <Ionicons name="people" size={11} color="#15803d" />
                      <Text
                        numberOfLines={1}
                        style={{ fontFamily: Pixelify.semibold, fontSize: 10, color: "#15803d" }}
                      >
                        {t("coop.banner.coopChip", { xp: COOP_GOAL_BONUS_XP })}
                      </Text>
                    </View>
                    <View className="flex-1 flex-row items-center justify-center gap-1 rounded-lg border border-emerald-200/80 bg-emerald-50 px-2 py-1">
                      <Ionicons name="walk" size={11} color="#15803d" />
                      <Text
                        numberOfLines={1}
                        style={{ fontFamily: Pixelify.semibold, fontSize: 10, color: "#15803d" }}
                      >
                        {t("coop.banner.walkChip", { xp: WALK_TOGETHER_BONUS_XP })}
                      </Text>
                    </View>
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
