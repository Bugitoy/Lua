import { Link, router } from "expo-router";
import { memo } from "react";
import { Pressable, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { LuarlyPlusHeaderBadge } from "@/components/plus/PlusFlair";
import { MySpriteAvatar } from "@/components/profile/SpriteAvatar";
import { Pixelify } from "@/constants/fonts";
import { useIsPlus } from "@/lib/billing";

type MapTopBarProps = {
  topInset: number;
};

export const MapTopBar = memo(function MapTopBar({ topInset }: MapTopBarProps) {
  const { t } = useTranslation();
  const isPlus = useIsPlus();
  return (
    <View className="bg-white" style={{ paddingTop: topInset }} pointerEvents="auto">
      <View className="flex-row items-center justify-between px-6 pb-1 pt-2">
        {isPlus ? (
          <View className="pl-5" style={{ transform: [{ translateY: -4 }] }}>
            <LuarlyPlusHeaderBadge
              onPress={() => router.push("/luarly-plus")}
              accessibilityLabel={t("luarlyPlus.badge")}
            />
          </View>
        ) : (
          <Text
            className="pl-5"
            style={{
              fontFamily: Pixelify.bold,
              fontSize: 20,
              lineHeight: 24,
              color: "#14532d",
              transform: [{ translateY: -4 }],
            }}
            accessibilityRole="header"
          >
            {t("common.appName")}
          </Text>
        )}
        <View className="flex-row items-center gap-3 pr-5">
          <Link href="/(tabs)/profile" asChild>
            {/* Lua stands below the middle of the avatar square, so lift it level with the logo. */}
            <Pressable accessibilityLabel={t("a11y.profile")} style={{ transform: [{ translateY: -8 }] }}>
              <MySpriteAvatar size={40} backdrop="transparent" />
            </Pressable>
          </Link>
        </View>
      </View>
    </View>
  );
});
