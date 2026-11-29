import { Ionicons } from "@expo/vector-icons";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { PixelReactionIcon } from "@/components/map/PixelReactionIcon";
import { GlowingUsername } from "@/components/plus/PlusFlair";
import { SpriteAvatar } from "@/components/profile/SpriteAvatar";
import { Pixelify } from "@/constants/fonts";
import { LUA_GREEN } from "@/constants/mapAssets";
import { useAccount } from "@/lib/account";
import type { PinReaction, PinReactor } from "@/lib/arrivalPins";
import { useIsPlus } from "@/lib/billing";

const REACTION_META: Record<
  PinReaction,
  { bg: string; border: string; text: string }
> = {
  heart: { bg: "#fff1f3", border: "#f5c2cb", text: "#c95b6e" },
  fire: { bg: "#fff7ed", border: "#fdba74", text: "#c2590c" },
  clap: { bg: "#f0fdf4", border: "#86efac", text: "#15803d" },
};

const REACTION_ORDER: PinReaction[] = ["heart", "fire", "clap"];

type FilterTab = "all" | PinReaction;

export type PinReactorsModalTarget = {
  placeName: string;
  reactors: PinReactor[];
};

type PinReactorsModalProps = {
  target: PinReactorsModalTarget | null;
  onClose: () => void;
};

/**
 * Shows every user who reacted to an arrival pin alongside their pixel-art
 * reaction icon, with filter pills across All / Heart / Fire / Clap.
 */
export function PinReactorsModal({ target, onClose }: PinReactorsModalProps) {
  const { t } = useTranslation();
  const { userId: myUserId } = useAccount();
  const isPlus = useIsPlus();
  const [tab, setTab] = useState<FilterTab>("all");

  useEffect(() => {
    if (target) setTab("all");
  }, [target]);

  const counts = useMemo(() => {
    const out: Record<PinReaction, number> = { heart: 0, fire: 0, clap: 0 };
    if (!target) return out;
    for (const r of target.reactors) {
      out[r.reaction] = (out[r.reaction] ?? 0) + 1;
    }
    return out;
  }, [target]);

  const filtered = useMemo(() => {
    if (!target) return [];
    if (tab === "all") return target.reactors;
    return target.reactors.filter((r) => r.reaction === tab);
  }, [target, tab]);

  return (
    <Modal
      visible={target !== null}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View className="flex-1 items-center justify-center bg-black/45 px-6">
        <Pressable
          onPress={onClose}
          style={StyleSheet.absoluteFill}
          accessibilityRole="button"
          accessibilityLabel={t("common.done")}
        />
        <View
          className="w-full max-w-sm overflow-hidden rounded-3xl bg-white p-5"
          style={{
            maxHeight: "72%",
            shadowColor: "#000",
            shadowOffset: { width: 0, height: 10 },
            shadowOpacity: 0.18,
            shadowRadius: 20,
            elevation: 10,
          }}
        >
          {/* Header */}
          <View className="flex-row items-center justify-between gap-3">
            <View className="min-w-0 flex-1">
              <Text
                className="text-neutral-900"
                style={{ fontFamily: Pixelify.bold, fontSize: 17 }}
                numberOfLines={1}
              >
                {t("map.friendPin.reactionsTitle")}
              </Text>
              {target?.placeName ? (
                <Text
                  className="mt-0.5 text-neutral-500"
                  style={{ fontFamily: Pixelify.medium, fontSize: 12 }}
                  numberOfLines={1}
                >
                  {target.placeName}
                </Text>
              ) : null}
            </View>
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

          {/* Filter chips */}
          {target && target.reactors.length > 0 ? (
            <View className="mt-3.5 flex-row flex-wrap items-center gap-1.5">
              <Pressable
                onPress={() => setTab("all")}
                accessibilityRole="button"
                accessibilityState={{ selected: tab === "all" }}
                className="flex-row items-center gap-1 rounded-xl px-3 py-1.5 active:opacity-80"
                style={
                  tab === "all"
                    ? { backgroundColor: "#ecfdf5", borderWidth: 1.5, borderColor: "#86efac" }
                    : { backgroundColor: "#f5f5f5", borderWidth: 1.5, borderColor: "#ececec" }
                }
              >
                <Text
                  style={{
                    fontFamily: Pixelify.bold,
                    fontSize: 12,
                    color: tab === "all" ? LUA_GREEN : "#525252",
                  }}
                >
                  {t("map.friendPin.reactionsAll")} {target.reactors.length}
                </Text>
              </Pressable>

              {REACTION_ORDER.map((kind) => {
                const count = counts[kind];
                if (count === 0) return null;
                const active = tab === kind;
                const meta = REACTION_META[kind];
                return (
                  <Pressable
                    key={kind}
                    onPress={() => setTab(kind)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    className="flex-row items-center gap-1.5 rounded-xl px-2.5 py-1.5 active:opacity-80"
                    style={
                      active
                        ? { backgroundColor: meta.bg, borderWidth: 1.5, borderColor: meta.border }
                        : { backgroundColor: "#f5f5f5", borderWidth: 1.5, borderColor: "#ececec" }
                    }
                  >
                    <PixelReactionIcon kind={kind} size={16} active={active} />
                    <Text
                      style={{
                        fontFamily: Pixelify.bold,
                        fontSize: 12,
                        color: active ? meta.text : "#525252",
                      }}
                    >
                      {count}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          {/* Reactor list */}
          {filtered.length === 0 ? (
            <View className="items-center py-8">
              <Text
                className="text-center text-neutral-400"
                style={{ fontFamily: Pixelify.medium, fontSize: 13 }}
              >
                {t("map.friendPin.reactionsEmpty")}
              </Text>
            </View>
          ) : (
            <ScrollView className="mt-3" nestedScrollEnabled showsVerticalScrollIndicator={false}>
              {filtered.map((reactor, idx) => {
                const meta = REACTION_META[reactor.reaction];
                const isMe = myUserId != null && reactor.userId === myUserId;
                return (
                  <View key={`${reactor.userId}-${reactor.reaction}`}>
                    {idx > 0 ? <View className="h-px bg-neutral-100" /> : null}
                    <View className="flex-row items-center gap-3 py-2.5">
                      <SpriteAvatar look={reactor.look} backdrop="#f5f5f5" size={40} />
                      <View className="min-w-0 flex-1">
                        <View className="flex-row items-center gap-1.5">
                          <GlowingUsername
                            text={reactor.displayName}
                            isPlus={isMe ? isPlus : reactor.isPlus}
                            style={{ fontFamily: Pixelify.bold, fontSize: 14, color: "#171717", flexShrink: 1 }}
                            numberOfLines={1}
                          />
                          {isMe ? (
                            <View className="rounded-md bg-emerald-50 px-1.5 py-0.5">
                              <Text
                                style={{
                                  fontFamily: Pixelify.semibold,
                                  fontSize: 10,
                                  color: LUA_GREEN,
                                }}
                              >
                                {t("common.you")}
                              </Text>
                            </View>
                          ) : null}
                        </View>
                        {reactor.username ? (
                          <Text
                            className="text-neutral-500"
                            style={{ fontFamily: Pixelify.regular, fontSize: 12 }}
                            numberOfLines={1}
                          >
                            @{reactor.username}
                          </Text>
                        ) : null}
                      </View>
                      <View
                        className="items-center justify-center rounded-xl px-2.5 py-1.5"
                        style={{
                          backgroundColor: meta.bg,
                          borderWidth: 1,
                          borderColor: meta.border,
                        }}
                      >
                        <PixelReactionIcon kind={reactor.reaction} size={18} active />
                      </View>
                    </View>
                  </View>
                );
              })}
            </ScrollView>
          )}
        </View>
      </View>
    </Modal>
  );
}
