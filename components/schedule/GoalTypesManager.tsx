import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";

import { ACH } from "@/components/achievements/theme";
import type { ScheduleIconName } from "@/components/schedule/scheduleTypes";
import { Pixelify } from "@/constants/fonts";
import { LUA_GREEN } from "@/constants/mapAssets";
import { MONETIZATION_ENABLED } from "@/constants/monetization";
import { FREE_MAX_CUSTOM_GOAL_TYPES } from "@/constants/tierLimits";
import { showAppAlert } from "@/lib/appAlert";
import { useIsPlus } from "@/lib/billing";
import { deleteGoalType, editGoalType, historyUsesType } from "@/lib/goalTypeActions";
import {
  addGoalType,
  countCustomGoalTypes,
  goalTypeName,
  MAX_TYPE_NAME,
  TYPE_ICON_CHOICES,
  useGoalTypes,
  type GoalType,
} from "@/lib/goalTypes";
import { showLuarlyPlusLimitPrompt } from "@/lib/plusUpsell";

const CARD_SHADOW = {
  shadowColor: "#000",
  shadowOffset: { width: 0, height: 8 },
  shadowOpacity: 0.18,
  shadowRadius: 20,
  elevation: 12,
} as const;

type GoalTypesManagerProps = {
  /** Keyboard height to keep clear of, so the card isn't hidden while typing. */
  bottomInset?: number;
  onClose: () => void;
  /** Closes parent modal and navigates to `/luarly-plus` when hitting the Free custom-type cap. */
  onUpgrade?: () => void;
};

/**
 * "Goal types": the list of types, with adding, renaming, a new icon and
 * deleting. Work is locked. Editing or deleting a type that past days used
 * asks whether those days change too. Drawn over the New goal sheet.
 */
export function GoalTypesManager({ bottomInset = 0, onClose, onUpgrade }: GoalTypesManagerProps) {
  const { t } = useTranslation();
  const types = useGoalTypes();
  const isPlus = useIsPlus();
  const customCount = countCustomGoalTypes(types);
  const atFreeLimit = !isPlus && customCount >= FREE_MAX_CUSTOM_GOAL_TYPES;
  /** At the limit with Luarly+ on sale: the add button turns gold and points to it. */
  const showUpsell = atFreeLimit && MONETIZATION_ENABLED;
  /** The type being edited, "new" for one being added, or null for the list. */
  const [editing, setEditing] = useState<GoalType | "new" | null>(null);

  const handlePressAdd = () => {
    if (atFreeLimit) {
      showLuarlyPlusLimitPrompt("customGoalTypes", {
        beforeNavigate: onUpgrade ?? onClose,
      });
      return;
    }
    setEditing("new");
  };

  return (
    <View className="absolute inset-0 items-center justify-center bg-black/45 px-5" style={{ paddingBottom: bottomInset }}>
      <Pressable
        className="absolute inset-0"
        onPress={editing ? () => setEditing(null) : onClose}
        accessibilityLabel={t("common.cancel")}
      />
      <View className="w-full max-w-[400px] rounded-3xl bg-white px-5 pb-5 pt-6" style={CARD_SHADOW}>
        {editing ? (
          <TypeEditor
            key={editing === "new" ? "new" : editing.id}
            type={editing === "new" ? null : editing}
            onDone={() => setEditing(null)}
            onLimitReached={() =>
              showLuarlyPlusLimitPrompt("customGoalTypes", {
                beforeNavigate: onUpgrade ?? onClose,
              })
            }
          />
        ) : (
          <>
            <Text
              className={`${!isPlus ? "mb-1" : "mb-4"} text-center text-neutral-900`}
              style={{ fontFamily: Pixelify.bold, fontSize: 18 }}
              accessibilityRole="header"
            >
              {t("schedule.types.title")}
            </Text>
            {!isPlus ? (
              <Text
                className="mb-3.5 text-center"
                style={{
                  fontFamily: Pixelify.medium,
                  fontSize: 12,
                  color: atFreeLimit ? "#b45309" : "#737373",
                }}
              >
                {t("luarlyPlus.limits.customTypesCounter", {
                  count: customCount,
                  max: FREE_MAX_CUSTOM_GOAL_TYPES,
                })}
              </Text>
            ) : null}
            <ScrollView style={{ maxHeight: 320 }} contentContainerStyle={{ gap: 8 }} bounces={false}>
              {types.map((type) => (
                <Pressable
                  key={type.id}
                  onPress={type.locked ? undefined : () => setEditing(type)}
                  disabled={type.locked}
                  accessibilityRole="button"
                  accessibilityHint={type.locked ? t("schedule.types.workNote") : t("schedule.types.editTitle")}
                  className="flex-row items-center gap-3 rounded-xl border border-neutral-200 px-3 py-2.5 active:opacity-70"
                >
                  <View className="size-9 items-center justify-center rounded-xl" style={{ backgroundColor: `${LUA_GREEN}1a` }}>
                    <Ionicons name={type.icon} size={18} color={LUA_GREEN} />
                  </View>
                  <View className="min-w-0 flex-1">
                    <Text numberOfLines={1} style={{ fontFamily: Pixelify.semibold, fontSize: 14, color: "#171717" }}>
                      {goalTypeName(type)}
                    </Text>
                    {type.locked ? (
                      <Text style={{ fontFamily: Pixelify.regular, fontSize: 11, color: "#737373" }}>
                        {t("schedule.types.workNote")}
                      </Text>
                    ) : null}
                  </View>
                  <Ionicons
                    name={type.locked ? "lock-closed-outline" : "pencil-outline"}
                    size={15}
                    color={type.locked ? "#a3a3a3" : "#525252"}
                  />
                </Pressable>
              ))}
            </ScrollView>

            <Pressable
              onPress={handlePressAdd}
              accessibilityRole="button"
              className="mt-3 flex-row items-center justify-center gap-1.5 rounded-xl border border-dashed py-3 active:opacity-70"
              style={{
                borderColor: showUpsell ? ACH.gold : atFreeLimit ? "#d4d4d4" : LUA_GREEN,
                backgroundColor: showUpsell ? "#fffbeb" : "transparent",
              }}
            >
              <Ionicons
                name={showUpsell ? "sparkles" : "add"}
                size={15}
                color={showUpsell ? "#b45309" : atFreeLimit ? "#a3a3a3" : LUA_GREEN}
              />
              <Text
                style={{
                  fontFamily: Pixelify.semibold,
                  fontSize: 13,
                  color: showUpsell ? ACH.shopText : atFreeLimit ? "#a3a3a3" : LUA_GREEN,
                }}
              >
                {t("schedule.types.add")}
              </Text>
              {showUpsell ? (
                <View
                  className="ml-1 rounded-full px-2 py-0.5"
                  style={{ backgroundColor: "#fde68a" }}
                >
                  <Text style={{ fontFamily: Pixelify.bold, fontSize: 10, color: ACH.shopText }}>
                    {t("luarlyPlus.limits.plusBadge")}
                  </Text>
                </View>
              ) : null}
            </Pressable>

            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              className="mt-3 items-center rounded-xl py-3.5 active:opacity-90"
              style={{ backgroundColor: LUA_GREEN }}
            >
              <Text className="text-white" style={{ fontFamily: Pixelify.bold, fontSize: 14 }}>
                {t("common.done")}
              </Text>
            </Pressable>
          </>
        )}
      </View>
    </View>
  );
}

/** Name and icon for a new type (`type` null) or an existing one, with Delete for an existing one. */
function TypeEditor({
  type,
  onDone,
  onLimitReached,
}: {
  type: GoalType | null;
  onDone: () => void;
  onLimitReached: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(type ? goalTypeName(type) : "");
  const [icon, setIcon] = useState<ScheduleIconName>(type?.icon ?? TYPE_ICON_CHOICES[3]);
  const canSave = name.trim().length > 0;

  const save = () => {
    if (!canSave) return;
    if (!type) {
      const created = addGoalType(name, icon);
      if (!created) {
        onLimitReached();
        return;
      }
      onDone();
      return;
    }
    const changed = name.trim() !== goalTypeName(type) || icon !== type.icon;
    if (!changed) {
      onDone();
      return;
    }
    const apply = (applyToPast: boolean) => {
      editGoalType(type.id, { name, icon }, { applyToPast });
      onDone();
    };
    if (!historyUsesType(type.id)) {
      apply(false);
      return;
    }
    showAppAlert({
      icon: "time-outline",
      tone: "primary",
      title: t("schedule.types.pastEditTitle"),
      message: t("schedule.types.pastEditMessage", { name: goalTypeName(type) }),
      buttons: [
        { label: t("schedule.types.updatePast"), tone: "primary", onPress: () => apply(true) },
        { label: t("schedule.types.keepPast"), tone: "neutral", onPress: () => apply(false) },
      ],
    });
  };

  const remove = () => {
    if (!type) return;
    const del = (applyToPast: boolean) => {
      deleteGoalType(type.id, { applyToPast });
      onDone();
    };
    const title = t("schedule.types.deleteTitle", { name: goalTypeName(type) });
    if (!historyUsesType(type.id)) {
      showAppAlert({
        icon: "trash-outline",
        tone: "danger",
        title,
        message: t("schedule.types.deleteMessage"),
        buttons: [{ label: t("schedule.types.delete"), tone: "danger", onPress: () => del(false) }],
      });
      return;
    }
    showAppAlert({
      icon: "trash-outline",
      tone: "danger",
      title,
      message: t("schedule.types.deletePastMessage"),
      buttons: [
        { label: t("schedule.types.removePast"), tone: "danger", onPress: () => del(true) },
        { label: t("schedule.types.keepPastDelete"), tone: "neutral", onPress: () => del(false) },
      ],
    });
  };

  return (
    <>
      <Text
        className="mb-4 text-center text-neutral-900"
        style={{ fontFamily: Pixelify.bold, fontSize: 18 }}
        accessibilityRole="header"
      >
        {t(type ? "schedule.types.editTitle" : "schedule.types.newTitle")}
      </Text>

      <Text className="mb-1.5 text-neutral-500" style={{ fontFamily: Pixelify.semibold, fontSize: 12 }}>
        {t("schedule.types.name")}
      </Text>
      <TextInput
        value={name}
        onChangeText={setName}
        maxLength={MAX_TYPE_NAME}
        placeholder={t("schedule.types.namePlaceholder")}
        placeholderTextColor="#a3a3a3"
        autoFocus={!type}
        returnKeyType="done"
        onSubmitEditing={save}
        className="mb-4 rounded-xl border border-neutral-200 px-3 py-2.5 text-neutral-900"
        style={{ fontFamily: Pixelify.medium, fontSize: 15 }}
      />

      <Text className="mb-1.5 text-neutral-500" style={{ fontFamily: Pixelify.semibold, fontSize: 12 }}>
        {t("schedule.types.icon")}
      </Text>
      <View className="mb-5 flex-row flex-wrap" style={{ gap: 8 }}>
        {TYPE_ICON_CHOICES.map((choice) => {
          const selected = choice === icon;
          return (
            <Pressable
              key={choice}
              onPress={() => setIcon(choice)}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              className="size-10 items-center justify-center rounded-xl border active:opacity-70"
              style={{
                borderColor: selected ? LUA_GREEN : "#e5e5e5",
                backgroundColor: selected ? `${LUA_GREEN}1a` : "#fafafa",
              }}
            >
              <Ionicons name={choice} size={18} color={selected ? LUA_GREEN : "#404040"} />
            </Pressable>
          );
        })}
      </View>

      <View className="flex-row gap-3">
        <Pressable
          onPress={onDone}
          accessibilityRole="button"
          className="flex-1 items-center rounded-xl bg-neutral-100 py-3.5 active:opacity-80"
        >
          <Text className="text-neutral-700" style={{ fontFamily: Pixelify.semibold, fontSize: 14 }}>
            {t("common.cancel")}
          </Text>
        </Pressable>
        <Pressable
          onPress={save}
          disabled={!canSave}
          accessibilityRole="button"
          accessibilityState={{ disabled: !canSave }}
          className="flex-1 items-center rounded-xl py-3.5 active:opacity-90"
          style={{ backgroundColor: LUA_GREEN, opacity: canSave ? 1 : 0.45 }}
        >
          <Text className="text-white" style={{ fontFamily: Pixelify.bold, fontSize: 14 }}>
            {t("schedule.types.save")}
          </Text>
        </Pressable>
      </View>

      {type ? (
        <Pressable onPress={remove} accessibilityRole="button" className="mt-3 items-center py-2 active:opacity-70">
          <Text style={{ fontFamily: Pixelify.semibold, fontSize: 13, color: "#dc2626" }}>{t("schedule.types.delete")}</Text>
        </Pressable>
      ) : null}
    </>
  );
}
