import { Ionicons } from "@expo/vector-icons";
import { Pressable, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { ACH } from "@/components/achievements/theme";
import { Pixelify } from "@/constants/fonts";
import { LUA_GREEN } from "@/constants/mapAssets";
import { MONETIZATION_ENABLED } from "@/constants/monetization";
import { openLuarlyPlusScreen } from "@/lib/plusUpsell";

type LockedHistoryPromptProps = {
  title: string;
  message: string;
  /** Compact variant for overlaying inside the Calendar card. */
  compact?: boolean;
};

/**
 * Frosted Luarly+ lock prompt used over locked >30-day calendar periods,
 * Stats day detail cards, and Schedule past-day goal lists. The free build
 * shows the badge as a plain lock and has no upgrade button.
 */
export function LockedHistoryPrompt({ title, message, compact = false }: LockedHistoryPromptProps) {
  const { t } = useTranslation();
  return (
    <View
      className={compact ? "items-center rounded-2xl border bg-white/95 px-4 py-4" : "items-center px-3 py-4"}
      style={
        compact
          ? {
              borderColor: "#f3d98b",
              shadowColor: "#000",
              shadowOffset: { width: 0, height: 4 },
              shadowOpacity: 0.1,
              shadowRadius: 12,
              elevation: 4,
              maxWidth: 280,
            }
          : undefined
      }
    >
      <View
        className="mb-2.5 flex-row items-center gap-1.5 rounded-full border px-3 py-1"
        style={{ backgroundColor: "#fef3c7", borderColor: ACH.gold }}
      >
        <Ionicons name="lock-closed" size={12} color="#b45309" />
        <Text
          className="text-[11px] uppercase"
          style={{ fontFamily: Pixelify.bold, color: ACH.shopText, letterSpacing: 0.8 }}
        >
          {MONETIZATION_ENABLED ? t("luarlyPlus.limits.plusBadge") : t("freeLimits.lockedBadge")}
        </Text>
      </View>

      <Text
        className="text-center text-neutral-900"
        style={{ fontFamily: Pixelify.bold, fontSize: compact ? 14 : 15 }}
      >
        {title}
      </Text>
      <Text
        className="mt-1 text-center text-neutral-500"
        style={{ fontFamily: Pixelify.regular, fontSize: 12, lineHeight: 17 }}
      >
        {message}
      </Text>

      {MONETIZATION_ENABLED ? (
        <Pressable
          onPress={() => openLuarlyPlusScreen()}
          accessibilityRole="button"
          className="mt-3.5 flex-row items-center gap-1.5 rounded-xl px-4 py-2.5 active:opacity-85"
          style={{ backgroundColor: LUA_GREEN }}
        >
          <Ionicons name="sparkles" size={14} color="#ffffff" />
          <Text className="text-white" style={{ fontFamily: Pixelify.bold, fontSize: 13 }}>
            {t("luarlyPlus.limits.upgradeCta")}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}
