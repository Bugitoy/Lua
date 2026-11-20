import { Ionicons } from "@expo/vector-icons";
import { Fragment } from "react";
import { Pressable, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { Pixelify } from "@/constants/fonts";
import { LUA_GREEN } from "@/constants/mapAssets";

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
export function GoalList({ goals }: { goals: GoalRowData[] }) {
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
}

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
  const { status, onTickOff } = goal;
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

  const canTick = status === "reached" && onTickOff != null;
  const hint = goal.onPress ? t("schedule.card.editHint") : goal.onLongPress ? t("schedule.remove.hint") : undefined;

  return (
    <Pressable
      onPress={goal.onPress}
      onLongPress={goal.onLongPress}
      disabled={!goal.onPress && !goal.onLongPress}
      accessibilityHint={hint}
      className="px-4 py-3.5 active:bg-neutral-50"
    >
      <View className="flex-row items-center gap-3">
        <Pressable
          onPress={canTick ? onTickOff : undefined}
          disabled={!canTick}
          hitSlop={8}
          accessibilityRole={canTick ? "button" : undefined}
          accessibilityLabel={canTick ? t("schedule.card.tickOffLabel", { title: goal.title }) : undefined}
        >
          <StatusCircle status={status} />
        </Pressable>

        <View className="min-w-0 flex-1">
          <Text numberOfLines={2} style={{ fontFamily: Pixelify.bold, fontSize: 14, lineHeight: 18, color: INK }}>
            {goal.title}
          </Text>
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
    </Pressable>
  );
}
