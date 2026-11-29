import { Ionicons } from "@expo/vector-icons";
import type { SkImage } from "@shopify/react-native-skia";
import * as Haptics from "expo-haptics";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ActivityIndicator,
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
import { AppAlertHost } from "@/components/settings/AppAlertHost";
import { Pixelify } from "@/constants/fonts";
import { COSTUME_CELLS, COSTUMES, type CostumeId, type ShopCostumeId } from "@/constants/luaSprites";
import { showAppNotice } from "@/lib/appAlert";
import {
  purchaseCostume,
  refreshBillingCatalog,
  restorePurchases,
  useBilling,
  type BillingErrorCode,
} from "@/lib/billing";
import { screenClassFor, sheetWidthFor, useSheetFrame } from "@/lib/screenLayout";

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
  ownedCostumes: ShopCostumeId[];
  using: CostumeId | null;
  onClose: () => void;
  /** Called after a verified store purchase succeeds and unlocks the costume. */
  onPurchased: (id: ShopCostumeId) => void;
  onUse: (id: ShopCostumeId) => void;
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

function billingErrorMessageKey(error: BillingErrorCode): string {
  switch (error) {
    case "network":
      return "billing.errors.network";
    case "paymentPending":
      return "billing.errors.paymentPending";
    case "productUnavailable":
    case "offerUnavailable":
      return "billing.errors.productUnavailable";
    case "unconfigured":
    case "unavailable":
      return "billing.errors.storeUnavailable";
    default:
      return "billing.errors.unknown";
  }
}

function CostumeShopContent({
  visible,
  costumeStills,
  ownedCostumes,
  using,
  onClose,
  onPurchased,
  onUse,
  onExited,
}: CostumeShopSheetProps & { onExited: () => void }) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const sheetFrame = useSheetFrame();
  const reduceMotion = useReducedMotion();
  const billing = useBilling();
  const [confirm, setConfirm] = useState<ShopCostumeId | null>(null);
  const [purchasing, setPurchasing] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const busy = purchasing || restoring;

  const owned = useMemo(
    () => new Set<ShopCostumeId>([...ownedCostumes, ...billing.ownedCostumes]),
    [ownedCostumes, billing.ownedCostumes],
  );

  // Refresh store prices if the sheet opens before catalog products have loaded. Only once per
  // opening: if the store has no active costume products, every refresh stores a new empty
  // map, and re-checking on each change would fetch again in a loop for as long as the shop
  // is open.
  const catalogRequested = useRef(false);
  useEffect(() => {
    if (!visible || catalogRequested.current) return;
    if (billing.configured && Object.keys(billing.costumeProducts).length === 0) {
      catalogRequested.current = true;
      void refreshBillingCatalog();
    }
  }, [visible, billing.configured, billing.costumeProducts]);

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
    if (busy) return;
    onClose();
  }, [busy, onClose]);

  const priceFor = useCallback(
    (id: ShopCostumeId): string => {
      const storePrice = billing.costumeProducts[id]?.priceString;
      if (storePrice) return storePrice;
      if (billing.configured && billing.loadingCatalog) return "…";
      return COSTUMES.find((c) => c.id === id)?.fallbackPrice ?? "";
    },
    [billing.costumeProducts, billing.configured, billing.loadingCatalog],
  );

  const handleConfirmPurchase = useCallback(async () => {
    if (!confirm || busy) return;
    const id = confirm;
    setPurchasing(true);
    try {
      const result = await purchaseCostume(id);
      if (result.ok) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        setConfirm(null);
        onPurchased(id);
        return;
      }
      if (result.cancelled) {
        return;
      }
      showAppNotice(
        {
          icon: result.error === "paymentPending" ? "time-outline" : "alert-circle-outline",
          tone: result.error === "paymentPending" ? "primary" : "danger",
          title: t(
            result.error === "paymentPending"
              ? "billing.errors.pendingTitle"
              : "billing.errors.purchaseTitle",
          ),
          message: t(billingErrorMessageKey(result.error)),
        },
        t("common.ok"),
      );
    } finally {
      setPurchasing(false);
    }
  }, [busy, confirm, onPurchased, t]);

  const handleRestore = useCallback(async () => {
    if (busy) return;
    setRestoring(true);
    try {
      const result = await restorePurchases();
      if (!result.ok) {
        showAppNotice(
          {
            icon: "alert-circle-outline",
            tone: "danger",
            title: t("billing.restore.errorTitle"),
            message: t(billingErrorMessageKey(result.error)),
          },
          t("common.ok"),
        );
        return;
      }
      if (result.foundAny) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        const costumeCount = result.ownedCostumes.length;
        const message =
          costumeCount > 0 && result.isPlus
            ? t("billing.restore.restoredBoth", { count: costumeCount })
            : costumeCount > 0
              ? t("billing.restore.restoredCostumes", { count: costumeCount })
              : t("billing.restore.restoredPlus");
        showAppNotice(
          {
            icon: "checkmark-circle-outline",
            tone: "primary",
            title: t("billing.restore.successTitle"),
            message,
          },
          t("common.ok"),
        );
      } else {
        showAppNotice(
          {
            icon: "information-circle-outline",
            tone: "primary",
            title: t("billing.restore.noneTitle"),
            message: t("billing.restore.noneMessage"),
          },
          t("common.ok"),
        );
      }
    } finally {
      setRestoring(false);
    }
  }, [busy, t]);

  return (
    <Modal visible animationType="none" transparent statusBarTranslucent onRequestClose={close}>
      <View className="flex-1 justify-end" style={sheetFrame.container} pointerEvents={visible ? "auto" : "none"}>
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
          style={[{ paddingBottom: Math.max(insets.bottom, 16) + 8 }, sheetFrame.sheet, sheetStyle]}
        >
          <View className="mb-3 items-center">
            <View className="mb-3 h-1 w-10 rounded-full" style={{ backgroundColor: ACH.border }} />
            <View className="w-full flex-row items-center justify-between">
              <Text className="text-xl" style={{ fontFamily: Pixelify.bold, color: ACH.text }}>
                {t("achievements.shop.title")}
              </Text>
              <Pressable
                onPress={close}
                disabled={busy}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={t("achievements.a11y.closeShop")}
              >
                <Ionicons name="close" size={22} color={ACH.textSecondary} />
              </Pressable>
            </View>
          </View>

          {confirm ? (
            <ConfirmStep
              id={confirm}
              price={priceFor(confirm)}
              costumeStills={costumeStills}
              purchasing={purchasing}
              onCancel={() => {
                if (!purchasing) setConfirm(null);
              }}
              onBuy={() => {
                void handleConfirmPurchase();
              }}
            />
          ) : (
            <ScrollView showsVerticalScrollIndicator={false}>
              <ShopGrid
                costumeStills={costumeStills}
                owned={owned}
                using={using}
                priceFor={priceFor}
                disabled={busy}
                onBuy={(id) => setConfirm(id)}
                onUse={onUse}
              />

              <View className="mt-2 items-center pb-2 pt-1">
                <Pressable
                  onPress={() => {
                    void handleRestore();
                  }}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityLabel={t("billing.restore.button")}
                  className="flex-row items-center gap-1.5 rounded-xl px-4 py-2 active:opacity-70"
                  style={{ backgroundColor: ACH.card }}
                >
                  {restoring ? (
                    <ActivityIndicator size="small" color={ACH.green} />
                  ) : (
                    <Ionicons name="refresh-outline" size={15} color={ACH.textSecondary} />
                  )}
                  <Text
                    className="text-xs"
                    style={{ fontFamily: Pixelify.semibold, color: ACH.textSecondary }}
                  >
                    {restoring ? t("billing.restore.restoring") : t("billing.restore.button")}
                  </Text>
                </Pressable>
                <Text
                  className="mt-1.5 text-center text-[11px]"
                  style={{ fontFamily: Pixelify.regular, color: ACH.textSecondary }}
                >
                  {t("achievements.shop.restoreNote")}
                </Text>
              </View>
            </ScrollView>
          )}
        </Animated.View>
        <AppAlertHost />
      </View>
    </Modal>
  );
}

function ShopGrid({
  costumeStills,
  owned,
  using,
  priceFor,
  disabled,
  onBuy,
  onUse,
}: {
  costumeStills: SkImage | null;
  owned: Set<ShopCostumeId>;
  using: CostumeId | null;
  priceFor: (id: ShopCostumeId) => string;
  disabled: boolean;
  onBuy: (id: ShopCostumeId) => void;
  onUse: (id: ShopCostumeId) => void;
}) {
  const { t } = useTranslation();
  const { width: windowWidth } = useWindowDimensions();
  // Worked out from the sheet's known width rather than measured, so the tiles are the right
  // size on the first frame and nothing re-renders while the sheet slides in.
  const sheetInner = sheetWidthFor(windowWidth) - 40; // the sheet's px-5
  // Phones keep their 430 dp cap; the tablet dialog is already capped by its own width.
  const cardWidth = screenClassFor(windowWidth) === "compact" ? Math.min(sheetInner, 430) : sheetInner;
  const inner = cardWidth - 2 * CARD_PADDING;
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
              : priceFor(costume.id);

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
                disabled={isUsing || disabled}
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
  price,
  costumeStills,
  purchasing,
  onCancel,
  onBuy,
}: {
  id: ShopCostumeId;
  price: string;
  costumeStills: SkImage | null;
  purchasing: boolean;
  onCancel: () => void;
  onBuy: () => void;
}) {
  const { t } = useTranslation();
  const name = t(`achievements.costumes.${id}`);

  return (
    <View className="items-center px-2 pb-6 pt-2">
      <View
        className="mb-4 items-center rounded-2xl bg-white p-4"
        style={{ borderWidth: 1.5, borderColor: ACH.border }}
      >
        <SpriteStill image={costumeStills} cell={COSTUME_CELLS[id]} size={140} />
      </View>
      <Text className="mb-1.5 text-center text-lg" style={{ fontFamily: Pixelify.bold, color: ACH.text }}>
        {t("achievements.shop.buyTitle", { name })}
      </Text>
      <Text
        className="mb-6 text-center text-xs"
        style={{ fontFamily: Pixelify.regular, color: ACH.textSecondary }}
      >
        {t("achievements.shop.oneTimePurchaseNote")}
      </Text>
      <View className="w-full flex-row gap-3">
        <Pressable
          onPress={onCancel}
          disabled={purchasing}
          className="flex-1 items-center justify-center rounded-xl py-3 active:opacity-80"
          style={{ backgroundColor: ACH.card, opacity: purchasing ? 0.5 : 1 }}
        >
          <Text style={{ fontFamily: Pixelify.bold, color: ACH.text }}>
            {t("achievements.shop.cancel")}
          </Text>
        </Pressable>
        <Pressable
          onPress={onBuy}
          disabled={purchasing}
          className="flex-1 flex-row items-center justify-center gap-2 rounded-xl py-3 active:opacity-80"
          style={{ backgroundColor: ACH.green, opacity: purchasing ? 0.85 : 1 }}
        >
          {purchasing ? (
            <ActivityIndicator size="small" color="#ffffff" />
          ) : (
            <Text style={{ fontFamily: Pixelify.bold, color: "#ffffff" }}>
              {t("achievements.shop.buy", { price })}
            </Text>
          )}
        </Pressable>
      </View>
    </View>
  );
}
