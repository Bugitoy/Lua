import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, Modal, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SpriteAvatar } from "@/components/profile/SpriteAvatar";
import { Pixelify } from "@/constants/fonts";
import { LUA_GREEN } from "@/constants/mapAssets";
import { useAccount } from "@/lib/account";
import { showAppNotice } from "@/lib/appAlert";
import { sendCoopInvites, type CoopInvitePayload } from "@/lib/coop";
import { useFriends, type Connection } from "@/lib/friends";
import { COOP_GOAL_BONUS_XP, WALK_TOGETHER_BONUS_XP } from "@/lib/walkingRules";

type CoopFriendPickerModalProps = {
  visible: boolean;
  onClose: () => void;
  /**
   * When `goal` is provided, tapping Confirm sends the co-op invites right away.
   * When omitted (inside AddScheduleModal), tapping Confirm calls `onConfirmIds`
   * so invites are sent when the goal is saved.
   */
  goal?: CoopInvitePayload | null;
  initialSelectedIds?: string[];
  onConfirmIds?: (ids: string[]) => void;
  onSent?: (sentNames: string[]) => void;
};

/**
 * Bottom sheet for picking one or more accepted friends to invite to a co-op
 * goal. Reused by AddScheduleModal, Schedule goal cards, and Map goal cards.
 */
export function CoopFriendPickerModal({
  visible,
  onClose,
  goal = null,
  initialSelectedIds = [],
  onConfirmIds,
  onSent,
}: CoopFriendPickerModalProps) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const account = useAccount();
  const { status, connections } = useFriends();
  const signedIn = account.status === "signedIn";

  const friends = useMemo(
    () => connections.filter((c): c is Connection => c.relation === "friend"),
    [connections],
  );

  const [selected, setSelected] = useState<Set<string>>(() => new Set(initialSelectedIds));
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (visible) {
      setSelected(new Set(initialSelectedIds));
      setSending(false);
    }
  }, [visible, initialSelectedIds]);

  const toggle = (id: string) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleConfirm = async () => {
    const ids = Array.from(selected);
    if (!goal) {
      onConfirmIds?.(ids);
      onClose();
      return;
    }
    if (ids.length === 0 || sending) return;
    setSending(true);
    const res = await sendCoopInvites(ids, goal);
    setSending(false);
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
    const chosenNames = friends.filter((f) => selected.has(f.id)).map((f) => f.displayName);
    onClose();
    if (res.created > 0) {
      onSent?.(chosenNames);
      showAppNotice(
        {
          icon: "people",
          tone: "primary",
          title: t("coop.invite.sentTitle"),
          message: t("coop.invite.sentMessage", {
            count: res.created,
            place: goal.placeName,
          }),
        },
        t("common.ok"),
      );
    } else if (res.limitReached) {
      showAppNotice(
        {
          icon: "alert-circle-outline",
          tone: "danger",
          title: t("coop.invite.limitTitle"),
          message: t("coop.invite.limitMessage"),
        },
        t("common.ok"),
      );
    } else if (res.alreadyInvited > 0) {
      showAppNotice(
        {
          icon: "checkmark-circle-outline",
          tone: "primary",
          title: t("coop.invite.alreadyTitle"),
          message: t("coop.invite.alreadyMessage"),
        },
        t("common.ok"),
      );
    }
  };

  const count = selected.size;
  const isImmediate = goal != null;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View className="flex-1 justify-end bg-black/45">
        <Pressable className="flex-1" onPress={onClose} />
        <View
          className="max-h-[82%] rounded-t-3xl bg-white px-5 pt-4"
          style={{ paddingBottom: Math.max(insets.bottom, 16) + 12 }}
        >
          <View className="mb-3 flex-row items-center justify-between gap-2">
            <View className="min-w-0 flex-1">
              <Text className="text-xl text-neutral-900" style={{ fontFamily: Pixelify.bold }}>
                {t("coop.picker.title")}
              </Text>
              <Text className="mt-0.5 text-xs text-neutral-500" style={{ fontFamily: Pixelify.regular }}>
                {t("coop.picker.subtitle", {
                  coopXp: COOP_GOAL_BONUS_XP,
                  walkXp: WALK_TOGETHER_BONUS_XP,
                })}
              </Text>
            </View>
            <Pressable onPress={onClose} hitSlop={10}>
              <Ionicons name="close" size={24} color="#525252" />
            </Pressable>
          </View>

          {goal ? (
            <View className="mb-3 flex-row items-center gap-2 rounded-xl border border-emerald-100 bg-emerald-50/70 px-3 py-2">
              <Ionicons name="location-outline" size={16} color={LUA_GREEN} />
              <View className="min-w-0 flex-1">
                <Text numberOfLines={1} className="text-xs text-neutral-900" style={{ fontFamily: Pixelify.bold }}>
                  {goal.title}
                </Text>
                <Text numberOfLines={1} className="text-[11px] text-neutral-600" style={{ fontFamily: Pixelify.regular }}>
                  {goal.placeName}
                </Text>
              </View>
            </View>
          ) : null}

          {!signedIn ? (
            <View className="items-center py-8">
              <Ionicons name="people-outline" size={34} color={LUA_GREEN} />
              <Text className="mt-2 text-center text-sm text-neutral-600" style={{ fontFamily: Pixelify.regular }}>
                {t("coop.picker.signInPrompt")}
              </Text>
              <Pressable
                onPress={() => {
                  onClose();
                  router.push("/sign-in");
                }}
                className="mt-4 rounded-xl px-5 py-2.5 active:opacity-80"
                style={{ backgroundColor: LUA_GREEN }}
              >
                <Text className="text-sm text-white" style={{ fontFamily: Pixelify.bold }}>
                  {t("profile.rows.signIn")}
                </Text>
              </Pressable>
            </View>
          ) : status === "loading" && friends.length === 0 ? (
            <ActivityIndicator className="my-8" color={LUA_GREEN} />
          ) : friends.length === 0 ? (
            <View className="items-center py-8">
              <Ionicons name="person-add-outline" size={34} color="#a3a3a3" />
              <Text className="mt-2 text-center text-sm text-neutral-600" style={{ fontFamily: Pixelify.regular }}>
                {t("coop.picker.noFriends")}
              </Text>
              <Pressable
                onPress={() => {
                  onClose();
                  router.push("/friends");
                }}
                className="mt-4 rounded-xl px-5 py-2.5 active:opacity-80"
                style={{ backgroundColor: LUA_GREEN }}
              >
                <Text className="text-sm text-white" style={{ fontFamily: Pixelify.bold }}>
                  {t("stats.leaderboard.addFriends")}
                </Text>
              </Pressable>
            </View>
          ) : (
            <>
              <ScrollView
                showsVerticalScrollIndicator={false}
                className="max-h-72 rounded-2xl border border-neutral-100 bg-neutral-50/70"
              >
                {friends.map((friend, i) => {
                  const picked = selected.has(friend.id);
                  return (
                    <View key={friend.id}>
                      {i > 0 ? <View className="mx-3 h-px bg-neutral-200/70" /> : null}
                      <Pressable
                        onPress={() => toggle(friend.id)}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: picked }}
                        className="flex-row items-center gap-3 px-3.5 py-2.5 active:bg-neutral-100"
                      >
                        <SpriteAvatar look={friend.look} backdrop="transparent" size={38} />
                        <View className="min-w-0 flex-1">
                          <Text
                            numberOfLines={1}
                            className="text-sm text-neutral-900"
                            style={{ fontFamily: Pixelify.semibold }}
                          >
                            {friend.displayName}
                          </Text>
                          {friend.username ? (
                            <Text
                              numberOfLines={1}
                              className="text-xs text-neutral-500"
                              style={{ fontFamily: Pixelify.regular }}
                            >
                              @{friend.username}
                            </Text>
                          ) : null}
                        </View>
                        <Ionicons
                          name={picked ? "checkmark-circle" : "ellipse-outline"}
                          size={24}
                          color={picked ? LUA_GREEN : "#d4d4d4"}
                        />
                      </Pressable>
                    </View>
                  );
                })}
              </ScrollView>

              <Pressable
                onPress={() => void handleConfirm()}
                disabled={(isImmediate && count === 0) || sending}
                className="mt-4 items-center rounded-xl py-3.5 active:opacity-90"
                style={{
                  backgroundColor: LUA_GREEN,
                  opacity: (isImmediate && count === 0) || sending ? 0.45 : 1,
                }}
              >
                {sending ? (
                  <ActivityIndicator color="#ffffff" />
                ) : (
                  <Text className="text-base text-white" style={{ fontFamily: Pixelify.bold }}>
                    {isImmediate
                      ? t("coop.picker.sendButton", { count })
                      : count > 0
                        ? t("coop.picker.doneWithCount", { count })
                        : t("common.done")}
                  </Text>
                )}
              </Pressable>
            </>
          )}
        </View>
      </View>
    </Modal>
  );
}
