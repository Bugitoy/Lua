import { Ionicons } from "@expo/vector-icons";
import type { SkImage } from "@shopify/react-native-skia";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Dimensions,
  type LayoutChangeEvent,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SpriteStill } from "@/components/achievements/SpriteCell";
import { ACH, CARD_STYLE } from "@/components/achievements/theme";
import { Pixelify } from "@/constants/fonts";
import { COSTUME_CELLS, COSTUMES, type CostumeId } from "@/constants/luaSprites";

const COLUMNS = 3;
const GAP = 10;
const CARD_PADDING = 14;
/** Apple iOS `UISheetPresentationController` curve: swift lift with a long, fluid settle. */
const IOS_SHEET_EASING = Easing.bezier(0.32, 0.72, 0, 1);
const ENTER_BACKDROP_MS = 360;
const ENTER_SHEET_MS = 440;
const EXIT_MS = 300;

type CostumeShopSheetProps = {
  visible: boolean;
  costumeStills: SkImage | null;
  ownedCostumes: CostumeId[];
  using: CostumeId | null;
  onClose: () => void;
  onBuy: (id: CostumeId) => void;
  onUse: (id: CostumeId) => void;
};

/**
 * Lightweight host that mounts the Costume Shop sheet only while open (or
 * gliding closed) so the Customize screen pays zero cost while it's closed.
 */
export const CostumeShopSheet = memo(function CostumeShopSheet(props: CostumeShopSheetProps) {
  const { visible } = props;
  const [mounted, setMounted] = useState(visible);
  const [prevVisible, setPrevVisible] = useState(visible);
  const [sessionId, setSessionId] = useState(0);

  if (visible !== prevVisible) {
    setPrevVisible(visible);
    if (visible) {
      setMounted(true);
      setSessionId((n) => n + 1);
    }
  }

  const handleExited = useCallback(() => {
    setMounted(false);
  }, []);

  if (!mounted) return null;

  return <CostumeShopContent key={sessionId} {...props} onExited={handleExited} />;
});

function CostumeShopContent({
  visible,
  costumeStills,
  ownedCostumes,
  using,
  onClose,
  onBuy,
  onUse,
  onExited,
}: CostumeShopSheetProps & { onExited: () => void }) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReducedMotion();
  const [confirm, setConfirm] = useState<CostumeId | null>(null);
  const owned = useMemo(() => new Set(ownedCostumes), [ownedCostumes]);

  const fallbackTravel = Math.round(Dimensions.get("window").height * 0.8);
  const sheetHeightRef = useRef(0);
  const enteredRef = useRef(false);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const backdropProgress = useSharedValue(0);
  const sheetOffset = useSharedValue(0);
  const sheetOpacity = useSharedValue(0);

  const onSheetLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const h = Math.ceil(e.nativeEvent.layout.height);
      if (h > 0) sheetHeightRef.current = h;
      if (enteredRef.current || !visibleRef.current) return;
      enteredRef.current = true;

      if (reduceMotion) {
        sheetOffset.value = 0;
        sheetOpacity.value = 1;
        backdropProgress.value = withTiming(1, { duration: 120, easing: Easing.out(Easing.quad) });
        return;
      }

      sheetOffset.value = h > 0 ? h : fallbackTravel;
      sheetOpacity.value = 1;
      requestAnimationFrame(() => {
        if (!visibleRef.current) return;
        backdropProgress.value = withTiming(1, {
          duration: ENTER_BACKDROP_MS,
          easing: IOS_SHEET_EASING,
        });
        sheetOffset.value = withTiming(0, {
          duration: ENTER_SHEET_MS,
          easing: IOS_SHEET_EASING,
        });
      });
    },
    [backdropProgress, fallbackTravel, reduceMotion, sheetOffset, sheetOpacity],
  );

  useEffect(() => {
    if (visible) return;

    const exitMs = reduceMotion ? 100 : EXIT_MS;
    const exitTravel = sheetHeightRef.current > 0 ? sheetHeightRef.current : fallbackTravel;
    backdropProgress.value = withTiming(0, {
      duration: Math.max(80, exitMs - 40),
      easing: Easing.out(Easing.quad),
    });
    if (reduceMotion) {
      sheetOpacity.value = withTiming(0, { duration: exitMs, easing: Easing.out(Easing.quad) });
    } else {
      sheetOffset.value = withTiming(exitTravel, {
        duration: exitMs,
        easing: IOS_SHEET_EASING,
      });
    }
    const timer = setTimeout(onExited, exitMs + 24);
    return () => clearTimeout(timer);
  }, [visible, reduceMotion, fallbackTravel, backdropProgress, sheetOffset, sheetOpacity, onExited]);

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: backdropProgress.value,
  }));
  const sheetStyle = useAnimatedStyle(() => ({
    opacity: sheetOpacity.value,
    transform: [{ translateY: sheetOffset.value }],
  }));

  const close = useCallback(() => {
    onClose();
  }, [onClose]);

  return (
    <Modal visible animationType="none" transparent statusBarTranslucent onRequestClose={close}>
      <View className="flex-1 justify-end" pointerEvents={visible ? "auto" : "none"}>
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: "rgba(0, 0, 0, 0.45)" },
            backdropStyle,
          ]}
        >
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={close}
            accessibilityLabel={t("achievements.a11y.closeShop")}
          />
        </Animated.View>
        <Animated.View
          onLayout={onSheetLayout}
          className="max-h-[86%] rounded-t-3xl bg-white px-5 pt-3"
          style={[{ paddingBottom: Math.max(insets.bottom, 16) + 8 }, sheetStyle]}
        >
          <View className="mb-3 items-center">
            <View className="mb-3 h-1 w-10 rounded-full" style={{ backgroundColor: ACH.border }} />
            <View className="w-full flex-row items-center justify-between">
              <Text className="text-xl" style={{ fontFamily: Pixelify.bold, color: ACH.text }}>
                {t("achievements.shop.title")}
              </Text>
              <Pressable onPress={close} hitSlop={8} accessibilityRole="button" accessibilityLabel={t("achievements.a11y.closeShop")}>
                <Ionicons name="close" size={22} color={ACH.textSecondary} />
              </Pressable>
            </View>
          </View>

          {confirm ? (
            <ConfirmStep
              id={confirm}
              costumeStills={costumeStills}
              onCancel={() => setConfirm(null)}
              onBuy={() => {
                const id = confirm;
                setConfirm(null);
                onBuy(id);
              }}
            />
          ) : (
            <ScrollView showsVerticalScrollIndicator={false}>
              <ShopGrid
                costumeStills={costumeStills}
                owned={owned}
                using={using}
                onBuy={(id) => setConfirm(id)}
                onUse={onUse}
              />
            </ScrollView>
          )}
        </Animated.View>
      </View>
    </Modal>
  );
}

function ShopGrid({
  costumeStills,
  owned,
  using,
  onBuy,
  onUse,
}: {
  costumeStills: SkImage | null;
  owned: Set<CostumeId>;
  using: CostumeId | null;
  onBuy: (id: CostumeId) => void;
  onUse: (id: CostumeId) => void;
}) {
  const { t } = useTranslation();
  const { width: windowWidth } = useWindowDimensions();
  const inner = Math.min(windowWidth - 40, 430) - 2 * CARD_PADDING;
  const tileWidth = Math.floor((inner - (COLUMNS - 1) * GAP) / COLUMNS);

  return (
    <View className="mb-2 pb-3.5 pt-4" style={[CARD_STYLE, { paddingHorizontal: CARD_PADDING }]}>
      <View className="mb-3 flex-row items-center justify-between gap-2">
        <Text className="text-base" style={{ fontFamily: Pixelify.bold, color: ACH.text }}>
          {t("achievements.shop.section")}
        </Text>
        <Text
          className="shrink text-right text-xs"
          style={{ fontFamily: Pixelify.medium, color: ACH.textSecondary }}
          numberOfLines={1}
        >
          {t("achievements.shop.hint")}
        </Text>
      </View>
      <View className="flex-row flex-wrap" style={{ gap: GAP }}>
        {COSTUMES.map((costume) => {
          const name = t(`achievements.costumes.${costume.id}`);
          const isOwned = owned.has(costume.id);
          const isUsing = using === costume.id;
          const label = isUsing
            ? t("achievements.shop.using")
            : isOwned
              ? t("achievements.shop.use")
              : costume.price;

          return (
            <View
              key={costume.id}
              className="items-center rounded-xl px-1 pb-2.5 pt-3"
              style={{
                width: tileWidth,
                borderWidth: 1.5,
                borderColor: isUsing ? ACH.green : ACH.border,
                backgroundColor: isUsing ? ACH.greenTile : "#ffffff",
              }}
            >
              <SpriteStill image={costumeStills} cell={COSTUME_CELLS[costume.id]} size={72} />
              <Text
                className="mt-1.5 text-[13px]"
                style={{ fontFamily: Pixelify.semibold, color: ACH.text }}
                numberOfLines={1}
              >
                {name}
              </Text>
              <Pressable
                onPress={() => (isOwned ? onUse(costume.id) : onBuy(costume.id))}
                disabled={isUsing}
                accessibilityRole="button"
                accessibilityLabel={
                  isUsing
                    ? t("achievements.a11y.costumeUsing", { name })
                    : isOwned
                      ? t("achievements.a11y.costumeOwned", { name })
                      : t("achievements.shop.buyTitle", { name })
                }
                className="mt-1.5 min-w-[72px] items-center rounded-lg px-2 py-1"
                style={{
                  backgroundColor: isUsing ? "transparent" : isOwned ? ACH.green : "#eef8f1",
                }}
              >
                <Text
                  className="text-[12px]"
                  style={{
                    fontFamily: Pixelify.bold,
                    color: isUsing ? ACH.green : isOwned ? "#ffffff" : ACH.green,
                  }}
                >
                  {label}
                </Text>
              </Pressable>
            </View>
          );
        })}
      </View>
    </View>
  );
}

function ConfirmStep({
  id,
  costumeStills,
  onCancel,
  onBuy,
}: {
  id: CostumeId;
  costumeStills: SkImage | null;
  onCancel: () => void;
  onBuy: () => void;
}) {
  const { t } = useTranslation();
  const costume = COSTUMES.find((c) => c.id === id)!;
  const name = t(`achievements.costumes.${id}`);

  return (
    <View className="items-center px-2 pb-6 pt-2">
      <View
        className="mb-4 items-center rounded-2xl bg-white p-4"
        style={{ borderWidth: 1.5, borderColor: ACH.border }}
      >
        <SpriteStill image={costumeStills} cell={COSTUME_CELLS[id]} size={140} />
      </View>
      <Text className="mb-6 text-center text-lg" style={{ fontFamily: Pixelify.bold, color: ACH.text }}>
        {t("achievements.shop.buyTitle", { name })}
      </Text>
      <View className="w-full flex-row gap-3">
        <Pressable
          onPress={onCancel}
          className="flex-1 items-center rounded-xl py-3 active:opacity-80"
          style={{ backgroundColor: ACH.card }}
        >
          <Text style={{ fontFamily: Pixelify.bold, color: ACH.text }}>{t("achievements.shop.cancel")}</Text>
        </Pressable>
        <Pressable
          onPress={onBuy}
          className="flex-1 items-center rounded-xl py-3 active:opacity-80"
          style={{ backgroundColor: ACH.green }}
        >
          <Text style={{ fontFamily: Pixelify.bold, color: "#ffffff" }}>
            {t("achievements.shop.buy", { price: costume.price })}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}
