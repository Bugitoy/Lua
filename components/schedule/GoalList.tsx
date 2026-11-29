import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { Fragment, memo, useRef } from "react";
import { Pressable, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { RoundedCheckmark } from "@/components/achievements/RoundedCheckmark";
import type { PinReactorsModalTarget } from "@/components/map/PinReactorsModal";
import { PixelReactionIcon } from "@/components/map/PixelReactionIcon";
import { Pixelify } from "@/constants/fonts";
import { LUA_GREEN } from "@/constants/mapAssets";
import type { MyArrivalPin, PinReaction } from "@/lib/arrivalPins";

const REACTION_CHIPS: {
  key: PinReaction;
  bg: string;
  border: string;
  text: string;
}[] = [
  { key: "heart", bg: "#fff1f3", border: "#f5c2cb", text: "#c95b6e" },
  { key: "fire", bg: "#fff7ed", border: "#fdba74", text: "#c2590c" },
  { key: "clap", bg: "#f0fdf4", border: "#86efac", text: "#15803d" },
];

/**
 * - `pending`: today, not reached yet.
 * - `reached`: today, the user has been there and can tick it off.
 * - `complete`: today, ticked off.
 * - `done` / `missed`: a past day's result.
 * - `planned`: a later day; it counts once that day starts.
 */
export type GoalStatus = "pending" | "reached" | "complete" | "done" | "missed" | "planned";

export type GoalRowData = {
  key: string;
  time: string;
  title: string;
  location: string;
  note?: string;
  repeating: boolean;
  status: GoalStatus;
  /** XP the goal paid when ticked off; shown under its status. */
  xpEarned?: number;
  /** Opens the goal for editing. */
  onPress?: () => void;
  /** Long-press action, e.g. asking to remove the goal. */
  onLongPress?: () => void;
  /** Ticks off a `reached` goal, from its circle or its "Tick off" label. */
  onTickOff?: () => void;
  /** Friend arrival reactions received on this goal today. */
  arrivalPin?: MyArrivalPin;
  /** Opens the reactors sheet when a reaction badge is tapped or held. */
  onShowReactors?: (target: PinReactorsModalTarget) => void;
  /** Friend's display name when this goal is part of a co-op invite. */
  coopWith?: string;
  /** Opens the friend picker to invite friends to this goal (omitted for private/home/done goals). */
  onInvite?: () => void;
  /** True while multi-select delete mode is active on the Schedule list. */
  selectionMode?: boolean;
  /** True when this goal is currently selected in multi-select mode. */
  selected?: boolean;
  /** True when this goal is private (not shared on friends' maps). */
  isPrivate?: boolean;
  /** True right after this goal was added by applying a schedule template. */
  isNew?: boolean;
};

const INK = "#171717";
const MUTED = "#737373";
const TICK_GREEN = "#15803d";
const MISSED_RED = "#dc2626";

const CARD_SHADOW = {
  shadowColor: "#000",
  shadowOffset: { width: 0, height: 2 },
  shadowOpacity: 0.06,
  shadowRadius: 10,
  elevation: 2,
} as const;

/** The day's goals as rows in one card, with a hairline between them. */
export const GoalList = memo(function GoalList({ goals }: { goals: GoalRowData[] }) {
  return (
    <View className="overflow-hidden rounded-3xl bg-white" style={CARD_SHADOW}>
      {goals.map((goal, i) => (
        <Fragment key={goal.key}>
          {i > 0 ? <View className="mx-4 bg-neutral-100" style={{ height: 1 }} /> : null}
          <GoalRow goal={goal} />
        </Fragment>
      ))}
    </View>
  );
});

function StatusCircle({ status }: { status: GoalStatus }) {
  switch (status) {
    case "complete":
    case "done":
      return <Ionicons name="checkmark-circle" size={26} color={LUA_GREEN} />;
    case "reached":
      return <Ionicons name="checkmark-circle-outline" size={26} color={LUA_GREEN} />;
    case "missed":
      return <Ionicons name="close-circle-outline" size={26} color={MISSED_RED} />;
    default:
      return <Ionicons name="ellipse-outline" size={26} color="#d4d4d4" />;
  }
}

function GoalRow({ goal }: { goal: GoalRowData }) {
  const { t } = useTranslation();
  const {
    status,
    onTickOff,
    selectionMode = false,
    selected = false,
    isPrivate = false,
    isNew = false,
  } = goal;
  const finished = status === "complete" || status === "done";

  const label =
    status === "complete"
      ? { text: t("schedule.card.complete"), color: TICK_GREEN }
      : status === "done"
        ? { text: t("schedule.card.done"), color: TICK_GREEN }
        : status === "reached"
          ? { text: t("schedule.card.tickOff"), color: TICK_GREEN }
          : status === "missed"
            ? { text: t("schedule.card.missed"), color: MISSED_RED }
            : status === "planned"
              ? { text: t("schedule.card.planned"), color: MUTED }
              : { text: t("schedule.card.notReached"), color: MUTED };

  const suppressNextPressRef = useRef(false);

  const canTick = !selectionMode && status === "reached" && onTickOff != null;
  const hint = selectionMode
    ? undefined
    : goal.onPress
      ? t("schedule.card.editHint")
      : goal.onLongPress
        ? t("schedule.remove.hint")
        : undefined;

  const handleLongPress = () => {
    if (selectionMode || !goal.onLongPress) return;
    // Prevent the finger-lift `onPress` after entering selection mode from immediately deselecting this row.
    suppressNextPressRef.current = true;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    goal.onLongPress();
  };

  const handlePress = () => {
    if (suppressNextPressRef.current) {
      suppressNextPressRef.current = false;
      return;
    }
    goal.onPress?.();
  };

  const canLongPress = selectionMode || goal.onLongPress != null;

  return (
    <Pressable
      onPress={goal.onPress ? handlePress : undefined}
      onLongPress={canLongPress ? handleLongPress : undefined}
      onPressOut={() => {
        // Clear the suppression guard shortly after release in case Pressability suppresses onPress itself.
        if (suppressNextPressRef.current) {
          setTimeout(() => {
            suppressNextPressRef.current = false;
          }, 50);
        }
      }}
      disabled={!goal.onPress && !goal.onLongPress}
      accessibilityRole={selectionMode ? "checkbox" : undefined}
      accessibilityState={selectionMode ? { checked: selected } : undefined}
      accessibilityHint={hint}
      className="px-4 py-3.5 active:bg-neutral-50"
      style={
        selected
          ? { backgroundColor: "#FEF2F2" }
          : isNew
            ? { backgroundColor: "#F7FEF9" }
            : undefined
      }
    >
      <View className="flex-row items-center gap-3">
        {selectionMode ? (
          <View
            style={{
              width: 26,
              height: 26,
              borderRadius: 13,
              borderWidth: 2,
              borderColor: selected ? MISSED_RED : "#D4D4D4",
              backgroundColor: selected ? MISSED_RED : "#FFFFFF",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {selected ? <RoundedCheckmark size={12} color="#FFFFFF" /> : null}
          </View>
        ) : (
          <Pressable
            onPress={canTick ? onTickOff : undefined}
            disabled={!canTick}
            hitSlop={8}
            accessibilityRole={canTick ? "button" : undefined}
            accessibilityLabel={canTick ? t("schedule.card.tickOffLabel", { title: goal.title }) : undefined}
          >
            <StatusCircle status={status} />
          </Pressable>
        )}

        <View className="min-w-0 flex-1">
          <View className="flex-row flex-wrap items-center gap-1.5">
            <Text
              numberOfLines={2}
              className="shrink"
              style={{ fontFamily: Pixelify.bold, fontSize: 14, lineHeight: 18, color: INK }}
            >
              {goal.title}
            </Text>
            {isPrivate ? (
              <Ionicons name="lock-closed-outline" size={11} color="#9CA3AF" />
            ) : null}
            {isNew ? (
              <View
                style={{
                  height: 17,
                  paddingHorizontal: 6,
                  borderRadius: 6,
                  backgroundColor: "#DCFCE7",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text
                  style={{
                    fontFamily: Pixelify.bold,
                    fontSize: 9.5,
                    color: TICK_GREEN,
                  }}
                >
                  {t("schedule.templates.newBadge")}
                </Text>
              </View>
            ) : null}
          </View>
          <View className="mt-0.5 flex-row items-center gap-1">
            <Text
              numberOfLines={1}
              className="shrink"
              style={{ fontFamily: Pixelify.medium, fontSize: 11, color: MUTED }}
            >
              {`${goal.time} · ${goal.location}`}
            </Text>
            {goal.repeating ? (
              <View accessible accessibilityLabel={t("schedule.card.repeats")}>
                <Ionicons name="repeat" size={11} color={MUTED} />
              </View>
            ) : null}
          </View>
        </View>

        <View className="items-end">
          {canTick ? (
            <Pressable
              onPress={onTickOff}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel={t("schedule.card.tickOffLabel", { title: goal.title })}
              className="active:opacity-60"
            >
              <Text style={{ fontFamily: Pixelify.bold, fontSize: 11, color: label.color }}>{label.text}</Text>
            </Pressable>
          ) : (
            <Text style={{ fontFamily: Pixelify.bold, fontSize: 11, color: label.color }}>{label.text}</Text>
          )}
          {finished && goal.xpEarned ? (
            <Text className="mt-0.5" style={{ fontFamily: Pixelify.medium, fontSize: 10, color: TICK_GREEN }}>
              {t("schedule.card.xp", { xp: goal.xpEarned })}
            </Text>
          ) : null}
        </View>
      </View>

      {goal.note ? (
        <View className="mt-2 flex-row items-start gap-1.5" style={{ marginLeft: 38 }}>
          <Ionicons name="document-text-outline" size={12} color="#a3a3a3" style={{ marginTop: 1 }} />
          <Text
            numberOfLines={3}
            className="flex-1"
            style={{ fontFamily: Pixelify.regular, fontSize: 11, lineHeight: 15, color: "#525252" }}
          >
            {goal.note}
          </Text>
        </View>
      ) : null}

      {goal.coopWith || (!selectionMode && goal.onInvite) ? (
        <View className="mt-2 flex-row flex-wrap items-center gap-1.5" style={{ marginLeft: 38 }}>
          {goal.coopWith ? (
            <View className="flex-row items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5">
              <Ionicons name="people" size={11} color={TICK_GREEN} />
              <Text style={{ fontFamily: Pixelify.semibold, fontSize: 10, color: TICK_GREEN }}>
                {t("coop.badgeWith", { name: goal.coopWith })}
              </Text>
            </View>
          ) : null}
          {!selectionMode && goal.onInvite ? (
            <Pressable
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                goal.onInvite?.();
              }}
              hitSlop={6}
              accessibilityRole="button"
              className="flex-row items-center gap-1 rounded-full border border-emerald-200 bg-white px-2.5 py-0.5 active:opacity-75"
            >
              <Ionicons name="person-add-outline" size={11} color={LUA_GREEN} />
              <Text style={{ fontFamily: Pixelify.semibold, fontSize: 10, color: LUA_GREEN }}>
                {t("coop.invite.buttonShort")}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {goal.arrivalPin &&
      goal.arrivalPin.counts.heart + goal.arrivalPin.counts.fire + goal.arrivalPin.counts.clap > 0 ? (
        <View className="mt-2 flex-row flex-wrap items-center gap-1.5" style={{ marginLeft: 38 }}>
          {REACTION_CHIPS.map(({ key, bg, border, text }) => {
            const count = goal.arrivalPin!.counts[key];
            if (count <= 0) return null;
            const openList = () => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              goal.onShowReactors?.({
                placeName: goal.arrivalPin!.placeName,
                reactors: goal.arrivalPin!.reactors,
              });
            };
            return (
              <Pressable
                key={key}
                onPress={openList}
                onLongPress={openList}
                delayLongPress={320}
                accessibilityRole="button"
                className="flex-row items-center gap-1 rounded-xl px-2.5 py-1 active:opacity-80"
                style={{ backgroundColor: bg, borderWidth: 1, borderColor: border }}
              >
                <PixelReactionIcon kind={key} size={15} active />
                <Text style={{ fontFamily: Pixelify.bold, fontSize: 11, color: text }}>
                  {count}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </Pressable>
  );
}
