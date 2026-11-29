import { Ionicons } from "@expo/vector-icons";
import { Canvas, Circle, RadialGradient, vec } from "@shopify/react-native-skia";
import * as Haptics from "expo-haptics";
import { LinearGradient } from "expo-linear-gradient";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ActivityIndicator,
  BackHandler,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AnimatedLuaSprite } from "@/components/achievements/AnimatedLuaSprite";
import { RoundedCheckmark } from "@/components/achievements/RoundedCheckmark";
import { ACH } from "@/components/achievements/theme";
import { SpriteAvatar } from "@/components/profile/SpriteAvatar";
import {
  LUARLY_PLUS_FALLBACK_PRICING,
  type LuarlyPlusOfferMode,
  type LuarlyPlusPlanId,
} from "@/constants/billing";
import { Pixelify } from "@/constants/fonts";
import { PLUS_COSTUMES } from "@/constants/luaSprites";
import { MONETIZATION_ENABLED } from "@/constants/monetization";
import { useAccount } from "@/lib/account";
import { showAppNotice } from "@/lib/appAlert";
import {
  applyPromoCode,
  clearAppliedPromoCode,
  openManageSubscription,
  openStorePromoRedemption,
  purchaseLuarlyPlus,
  recordPaywallDismissed,
  refreshBillingCatalog,
  resolvePlanDisplay,
  restorePurchases,
  useBilling,
  type BillingErrorCode,
} from "@/lib/billing";
import { formatAppDate } from "@/lib/i18n/formatLocale";
import { useScreenLayout } from "@/lib/screenLayout";

const GREEN = "#16A34A";
const GREEN_DARK = "#15803D";
const INK = "#111827";
const MUTED = "#6B7280";
const FAINT = "#9CA3AF";
const LINE = "#E5E7EB";

type PerkSpec = {
  key: string;
  icon: keyof typeof Ionicons.glyphMap;
  tint: string;
  bg: string;
};

const LUARLY_PLUS_PERKS: readonly PerkSpec[] = [
  { key: "unlimitedGoals", icon: "infinite-outline", tint: "#16A34A", bg: "#DCFCE7" },
  { key: "restMode", icon: "shield-checkmark-outline", tint: "#0D9488", bg: "#CCFBF1" },
  { key: "sharedStreakFreezes", icon: "snow-outline", tint: "#0284C7", bg: "#E0F2FE" },
  { key: "cloudSync", icon: "cloud-done-outline", tint: "#2563EB", bg: "#DBEAFE" },
  { key: "templatesAndSteps", icon: "layers-outline", tint: "#7C3AED", bg: "#EDE9FE" },
  { key: "fullHistory", icon: "calendar-outline", tint: "#EA580C", bg: "#FFEDD5" },
  { key: "unlimitedSocial", icon: "trophy-outline", tint: "#D97706", bg: "#FEF3C7" },
  { key: "flairAndCostumes", icon: "sparkles-outline", tint: "#DB2777", bg: "#FCE7F3" },
];

/** Twinkle sparkles around the hero Lua, as offsets from the hero's horizontal centre. */
const TWINKLES = [
  { dx: -103, top: 44, size: 14, delay: 0 },
  { dx: 93, top: 60, size: 12, delay: 700 },
  { dx: 87, top: 136, size: 16, delay: 1200 },
  { dx: -91, top: 130, size: 10, delay: 400 },
] as const;

/** Renders "Luarly+" inside a translated title with the "+" in brand green. */
function BrandText({ text }: { text: string }) {
  const brand = "Luarly+";
  const idx = text.indexOf(brand);
  if (idx < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, idx)}
      Luarly
      <Text style={{ color: GREEN }}>+</Text>
      {text.slice(idx + brand.length)}
    </>
  );
}

/** Pure-View 4-point sparkle (two crossed rhombi), twinkling in and out. */
function Twinkle({ size, delay, animate }: { size: number; delay: number; animate: boolean }) {
  const p = useSharedValue(animate ? 0 : 1);

  useEffect(() => {
    if (!animate) {
      p.value = 1;
      return;
    }
    p.value = withDelay(
      delay,
      withRepeat(
        withSequence(
          withTiming(1, { duration: 1000, easing: Easing.inOut(Easing.quad) }),
          withTiming(0, { duration: 1000, easing: Easing.inOut(Easing.quad) }),
        ),
        -1,
      ),
    );
  }, [animate, delay, p]);

  const style = useAnimatedStyle(() => ({
    opacity: p.value,
    transform: [{ scale: 0.6 + 0.4 * p.value }],
  }));

  const arm = size * 0.42;
  return (
    <Animated.View
      pointerEvents="none"
      style={[{ width: size, height: size, alignItems: "center", justifyContent: "center" }, style]}
    >
      <View
        style={{
          position: "absolute",
          width: arm,
          height: arm,
          backgroundColor: "#86EFAC",
          borderRadius: 1,
          transform: [{ scaleY: 2.4 }, { rotate: "45deg" }],
        }}
      />
      <View
        style={{
          position: "absolute",
          width: arm,
          height: arm,
          backgroundColor: "#86EFAC",
          borderRadius: 1,
          transform: [{ scaleX: 2.4 }, { rotate: "45deg" }],
        }}
      />
    </Animated.View>
  );
}

/** Floating dressed Lua over a breathing radial glow with twinkles. */
function PaywallHero() {
  const reducedMotion = useReducedMotion();
  const animate = !reducedMotion;
  const float = useSharedValue(0);
  const glow = useSharedValue(0);

  useEffect(() => {
    if (!animate) {
      float.value = 0;
      glow.value = 0;
      return;
    }
    float.value = withRepeat(
      withTiming(1, { duration: 1200, easing: Easing.inOut(Easing.sin) }),
      -1,
      true,
    );
    glow.value = withRepeat(
      withTiming(1, { duration: 1500, easing: Easing.inOut(Easing.sin) }),
      -1,
      true,
    );
  }, [animate, float, glow]);

  const floatStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -10 * float.value }],
  }));
  const glowStyle = useAnimatedStyle(() => ({
    opacity: 0.9 + 0.1 * glow.value,
    transform: [{ scale: 1 + 0.06 * glow.value }],
  }));

  return (
    <View style={{ height: 184, alignItems: "center" }}>
      <Animated.View
        pointerEvents="none"
        style={[{ position: "absolute", top: 0, width: 180, height: 180 }, glowStyle]}
      >
        <Canvas style={{ width: 180, height: 180 }}>
          <Circle cx={90} cy={90} r={90}>
            <RadialGradient
              c={vec(90, 90)}
              r={90}
              colors={["#DCFCE7", "rgba(220,252,231,0.6)", "rgba(240,253,244,0)"]}
              positions={[0, 0.45, 0.7]}
            />
          </Circle>
        </Canvas>
      </Animated.View>

      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          top: 162,
          width: 70,
          height: 8,
          borderRadius: 35,
          backgroundColor: "rgba(22,101,52,0.12)",
        }}
      />

      <Animated.View
        style={[
          { position: "absolute", top: 18, height: 140, justifyContent: "flex-end" },
          floatStyle,
        ]}
        accessible
        accessibilityRole="image"
        accessibilityLabel="Lua"
      >
        <AnimatedLuaSprite direction="down" height={124} frameMs={225} />
      </Animated.View>

      <View pointerEvents="none" style={{ position: "absolute", top: 0, left: "50%", width: 0 }}>
        {TWINKLES.map((tw) => (
          <View key={`${tw.dx}`} style={{ position: "absolute", top: tw.top, left: tw.dx - tw.size / 2 }}>
            <Twinkle size={tw.size} delay={tw.delay} animate={animate} />
          </View>
        ))}
      </View>
    </View>
  );
}

/** Gold "LUARLY+" pill with a solid 3D lip (layered, no mitered border seams). */
function PlusPill({ label }: { label: string }) {
  return (
    <View style={{ alignSelf: "center", paddingBottom: 2 }}>
      <View
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: 2,
          bottom: 0,
          borderRadius: 15,
          backgroundColor: "#92400E",
        }}
      />
      <LinearGradient
        colors={["#FDE68A", "#FBBF24"]}
        start={{ x: 0, y: 0.5 }}
        end={{ x: 1, y: 0.5 }}
        style={{
          height: 30,
          paddingHorizontal: 14,
          borderRadius: 15,
          borderWidth: 2,
          borderColor: "#92400E",
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
        }}
      >
        <Ionicons name="sparkles" size={13} color="#78350F" />
        <Text
          style={{ fontFamily: Pixelify.bold, fontSize: 12, letterSpacing: 1.5, color: "#78350F" }}
        >
          {label.toLocaleUpperCase()}
        </Text>
      </LinearGradient>
    </View>
  );
}

function billingErrorMessageKey(error: BillingErrorCode): string {
  switch (error) {
    case "network":
      return "billing.errors.network";
    case "paymentPending":
      return "billing.errors.paymentPending";
    case "offerUnavailable":
      return "billing.errors.offerUnavailable";
    case "productUnavailable":
      return "billing.errors.productUnavailable";
    case "unconfigured":
    case "unavailable":
      return "billing.errors.storeUnavailable";
    default:
      return "billing.errors.unknown";
  }
}

/** The free build has no Luarly+ screen; a stray link or deep link lands on the Map. */
export default function LuarlyPlusRoute() {
  if (!MONETIZATION_ENABLED) return <Redirect href="/" />;
  return <LuarlyPlusScreen />;
}

function LuarlyPlusScreen() {
  const insets = useSafeAreaInsets();
  const { gutter } = useScreenLayout();
  const { t } = useTranslation();
  const params = useLocalSearchParams<{ offer?: string }>();
  const billing = useBilling();
  const account = useAccount();

  const routeOfferParam =
    params.offer === "winback" || params.offer === "promo" ? params.offer : null;

  const activeOfferMode: LuarlyPlusOfferMode = useMemo(() => {
    if (billing.appliedPromoMode) return billing.appliedPromoMode;
    if (routeOfferParam) return routeOfferParam;
    if (billing.winbackEligible) return "winback";
    return "standard";
  }, [billing.appliedPromoMode, billing.winbackEligible, routeOfferParam]);

  const [selectedPlan, setSelectedPlan] = useState<LuarlyPlusPlanId>(() =>
    activeOfferMode === "promo" || activeOfferMode === "winback" ? "monthly" : "annual",
  );
  const [promoOpen, setPromoOpen] = useState(routeOfferParam === "promo");
  const [promoInput, setPromoInput] = useState("");
  const [promoBusy, setPromoBusy] = useState(false);
  const [promoFeedback, setPromoFeedback] = useState<{ kind: "error" | "ok"; text: string } | null>(
    null,
  );
  const [purchasing, setPurchasing] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const subscribedThisVisitRef = useRef(false);
  const dismissedRecordedRef = useRef(false);

  const busy = purchasing || restoring;

  // When a promo/win-back 50%-off monthly offer becomes active, focus Monthly automatically.
  useEffect(() => {
    if (activeOfferMode === "promo" || activeOfferMode === "winback") {
      setSelectedPlan("monthly");
    }
  }, [activeOfferMode]);

  useEffect(() => {
    if (billing.configured && !billing.offerings && !billing.loadingCatalog) {
      void refreshBillingCatalog();
    }
  }, [billing.configured, billing.offerings, billing.loadingCatalog]);

  const recordDismissIfNeeded = useCallback(() => {
    if (dismissedRecordedRef.current || subscribedThisVisitRef.current || billing.isPlus) return;
    dismissedRecordedRef.current = true;
    recordPaywallDismissed();
  }, [billing.isPlus]);

  const handleClose = useCallback(() => {
    if (busy) return;
    recordDismissIfNeeded();
    router.back();
  }, [busy, recordDismissIfNeeded]);

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (busy) return true;
      recordDismissIfNeeded();
      return false;
    });
    return () => sub.remove();
  }, [busy, recordDismissIfNeeded]);

  const monthlyInfo = useMemo(
    () => resolvePlanDisplay(billing, "monthly", activeOfferMode),
    [billing, activeOfferMode],
  );
  const annualInfo = useMemo(
    () => resolvePlanDisplay(billing, "annual", "standard"),
    [billing],
  );

  const selectedInfo = selectedPlan === "annual" ? annualInfo : monthlyInfo;
  const effectiveOfferForSelected: LuarlyPlusOfferMode =
    selectedPlan === "monthly" ? activeOfferMode : "standard";

  const savingsPercent = useMemo(() => {
    if (monthlyInfo.price && annualInfo.price && monthlyInfo.price > 0) {
      const pct = Math.round((1 - annualInfo.price / (monthlyInfo.price * 12)) * 100);
      if (pct > 0 && pct < 90) return pct;
    }
    return LUARLY_PLUS_FALLBACK_PRICING.annualSavingsPercent;
  }, [monthlyInfo.price, annualInfo.price]);

  const handleSubscribe = useCallback(async () => {
    if (busy) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setPurchasing(true);
    try {
      const result = await purchaseLuarlyPlus(selectedPlan, effectiveOfferForSelected);
      if (result.ok) {
        subscribedThisVisitRef.current = true;
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        showAppNotice(
          {
            icon: "sparkles",
            tone: "primary",
            title: t("luarlyPlus.welcomeTitle"),
            message: t("luarlyPlus.welcomeMessage"),
          },
          t("common.ok"),
        );
        return;
      }
      if (result.cancelled) return;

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
  }, [busy, effectiveOfferForSelected, selectedPlan, t]);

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

  const handleApplyPromo = useCallback(async () => {
    if (promoBusy) return;
    setPromoFeedback(null);
    setPromoBusy(true);
    try {
      const res = await applyPromoCode(promoInput);
      if (res.ok) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        setPromoInput("");
        setPromoFeedback({
          kind: "ok",
          text: t("luarlyPlus.promo.appliedInline", {
            code: res.code,
            price:
              monthlyInfo.discountedPriceString ??
              LUARLY_PLUS_FALLBACK_PRICING.halfOffFirstMonthPrice,
          }),
        });
      } else {
        const key =
          res.error === "empty"
            ? "luarlyPlus.promo.errorEmpty"
            : res.error === "network"
              ? "billing.errors.network"
              : "luarlyPlus.promo.errorInvalid";
        setPromoFeedback({ kind: "error", text: t(key) });
      }
    } finally {
      setPromoBusy(false);
    }
  }, [monthlyInfo.discountedPriceString, promoBusy, promoInput, t]);

  const handleOpenStoreRedeem = useCallback(() => {
    void openStorePromoRedemption(promoInput);
  }, [promoInput]);

  const ctaLabel = useMemo(() => {
    if (effectiveOfferForSelected === "promo" || effectiveOfferForSelected === "winback") {
      const discountPrice =
        selectedInfo.discountedPriceString ?? LUARLY_PLUS_FALLBACK_PRICING.halfOffFirstMonthPrice;
      return t("luarlyPlus.cta.halfOff", { price: discountPrice });
    }
    if (selectedInfo.hasFreeTrial) {
      return t("luarlyPlus.cta.startTrial", {
        days: selectedInfo.trialDays ?? LUARLY_PLUS_FALLBACK_PRICING.trialDays,
      });
    }
    return selectedPlan === "annual"
      ? t("luarlyPlus.cta.subscribeAnnual", { price: selectedInfo.priceString })
      : t("luarlyPlus.cta.subscribeMonthly", { price: selectedInfo.priceString });
  }, [effectiveOfferForSelected, selectedInfo, selectedPlan, t]);

  const disclosureText = useMemo(() => {
    const storeName =
      Platform.OS === "ios" ? t("luarlyPlus.store.apple") : t("luarlyPlus.store.google");
    if (effectiveOfferForSelected === "promo" || effectiveOfferForSelected === "winback") {
      const discountPrice =
        selectedInfo.discountedPriceString ?? LUARLY_PLUS_FALLBACK_PRICING.halfOffFirstMonthPrice;
      return t("luarlyPlus.disclosure.discountedMonthly", {
        discountPrice,
        price: selectedInfo.priceString,
        store: storeName,
      });
    }
    if (selectedInfo.hasFreeTrial) {
      const days = selectedInfo.trialDays ?? LUARLY_PLUS_FALLBACK_PRICING.trialDays;
      return selectedPlan === "annual"
        ? t("luarlyPlus.disclosure.trialAnnual", {
            days,
            price: selectedInfo.priceString,
            store: storeName,
          })
        : t("luarlyPlus.disclosure.trialMonthly", {
            days,
            price: selectedInfo.priceString,
            store: storeName,
          });
    }
    return selectedPlan === "annual"
      ? t("luarlyPlus.disclosure.recurringAnnual", {
          price: selectedInfo.priceString,
          store: storeName,
        })
      : t("luarlyPlus.disclosure.recurringMonthly", {
          price: selectedInfo.priceString,
          store: storeName,
        });
  }, [effectiveOfferForSelected, selectedInfo, selectedPlan, t]);

  const formattedExpiry = useMemo(() => {
    if (!billing.expiresAtIso) return null;
    const date = new Date(billing.expiresAtIso);
    if (Number.isNaN(date.getTime())) return null;
    return formatAppDate(date, { month: "short", day: "numeric", year: "numeric" });
  }, [billing.expiresAtIso]);

  const isOffer = activeOfferMode === "promo" || activeOfferMode === "winback";
  const halfOffPrice =
    monthlyInfo.discountedPriceString ?? LUARLY_PLUS_FALLBACK_PRICING.halfOffFirstMonthPrice;

  return (
    <View style={{ flex: 1, backgroundColor: "#F7F7F5" }}>
      <StatusBar style="dark" />
      <LinearGradient
        pointerEvents="none"
        colors={["#F0FDF4", "#FFFFFF", "#F7F7F5"]}
        locations={[0, 0.47, 1]}
        style={{ position: "absolute", top: 0, left: 0, right: 0, height: 900 }}
      />
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{
          paddingTop: insets.top + 12,
          paddingHorizontal: gutter(20, 640),
          paddingBottom: Math.max(insets.bottom, 20) + 20,
        }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* Top bar: Back pill + Restore */}
        <View
          style={{
            height: 40,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <Pressable
            onPress={handleClose}
            disabled={busy}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={t("common.back")}
            style={({ pressed }) => ({
              height: 40,
              paddingLeft: 10,
              paddingRight: 14,
              borderRadius: 20,
              backgroundColor: "#FFFFFF",
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              opacity: pressed ? 0.7 : 1,
              shadowColor: INK,
              shadowOffset: { width: 0, height: 1 },
              shadowOpacity: 0.08,
              shadowRadius: 4,
              elevation: 2,
            })}
          >
            <Ionicons name="close" size={17} color="#374151" />
            <Text style={{ fontFamily: Pixelify.medium, fontSize: 14, color: "#374151" }}>
              {t("common.back")}
            </Text>
          </Pressable>

          <Pressable
            onPress={() => void handleRestore()}
            disabled={busy}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={t("billing.restore.button")}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              gap: 5,
              opacity: pressed ? 0.6 : 1,
            })}
          >
            {restoring ? (
              <ActivityIndicator size="small" color={MUTED} />
            ) : (
              <Ionicons name="refresh" size={15} color={MUTED} />
            )}
            <Text style={{ fontFamily: Pixelify.medium, fontSize: 13.5, color: MUTED }}>
              {restoring ? t("billing.restore.restoring") : t("luarlyPlus.restoreShort")}
            </Text>
          </Pressable>
        </View>

        {/* Badge + hero */}
        <View style={{ marginTop: 8 }}>
          <PlusPill label={t("luarlyPlus.badge")} />
        </View>
        <PaywallHero />

        <Text
          style={{
            marginTop: 2,
            textAlign: "center",
            fontFamily: Pixelify.bold,
            fontSize: 28,
            color: INK,
          }}
          numberOfLines={2}
          adjustsFontSizeToFit
        >
          <BrandText
            text={billing.isPlus ? t("luarlyPlus.activeHeroTitle") : t("luarlyPlus.unlockTitle")}
          />
        </Text>
        <Text
          style={{
            marginTop: 6,
            marginHorizontal: 20,
            textAlign: "center",
            fontFamily: Pixelify.regular,
            fontSize: 15,
            lineHeight: 20,
            color: MUTED,
          }}
        >
          {billing.isPlus ? t("luarlyPlus.activeHeroSubtitle") : t("luarlyPlus.unlockSubtitle")}
        </Text>

        {/* Special offer pill (promo / win-back) */}
        {!billing.isPlus && isOffer ? (
          <View
            style={{
              marginTop: 14,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              flexWrap: "wrap",
              gap: 8,
            }}
          >
            <View
              style={{
                minHeight: 28,
                paddingHorizontal: 12,
                paddingVertical: 4,
                borderRadius: 14,
                backgroundColor: "#FEF3C7",
                borderWidth: 1.5,
                borderColor: "#FCD34D",
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
              }}
            >
              <Ionicons name="pricetag-outline" size={13} color="#92400E" />
              <Text
                style={{
                  fontFamily: Pixelify.bold,
                  fontSize: 11.5,
                  letterSpacing: 0.5,
                  color: "#92400E",
                }}
              >
                {(activeOfferMode === "promo"
                  ? t("luarlyPlus.offerBanner.promoTitle")
                  : t("luarlyPlus.offerBanner.winbackTitle")
                ).toLocaleUpperCase()}
              </Text>
            </View>
            {billing.appliedPromoCode ? (
              <Pressable
                onPress={() => {
                  clearAppliedPromoCode();
                  setPromoFeedback(null);
                }}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={t("luarlyPlus.promo.remove")}
                style={{
                  height: 28,
                  paddingHorizontal: 10,
                  borderRadius: 14,
                  backgroundColor: "#FFFFFF",
                  borderWidth: 1.5,
                  borderColor: "#FCD34D",
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                }}
              >
                <Text style={{ fontFamily: Pixelify.bold, fontSize: 11, color: "#92400E" }}>
                  {billing.appliedPromoCode}
                </Text>
                <Ionicons name="close-circle" size={14} color="#92400E" />
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {billing.isPlus ? (
          /* Active membership status */
          <View
            style={{
              marginTop: 22,
              borderRadius: 22,
              backgroundColor: "#FFFFFF",
              borderWidth: 1,
              borderColor: "#EEEEEE",
              padding: 16,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
              <View
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 14,
                  backgroundColor: "#DCFCE7",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Ionicons name="checkmark-circle" size={26} color={GREEN} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontFamily: Pixelify.bold, fontSize: 16, color: INK }}>
                  {billing.periodType === "TRIAL"
                    ? t("luarlyPlus.status.trialActive")
                    : billing.activePlan === "annual"
                      ? t("luarlyPlus.status.annualActive")
                      : billing.activePlan === "monthly"
                        ? t("luarlyPlus.status.monthlyActive")
                        : t("luarlyPlus.status.active")}
                </Text>
                {formattedExpiry ? (
                  <Text
                    style={{ fontFamily: Pixelify.regular, fontSize: 12, color: MUTED, marginTop: 3 }}
                  >
                    {billing.willRenew
                      ? t("luarlyPlus.status.renewsOn", { date: formattedExpiry })
                      : t("luarlyPlus.status.expiresOn", { date: formattedExpiry })}
                  </Text>
                ) : billing.devPreviewPlus ? (
                  <Text
                    style={{
                      fontFamily: Pixelify.medium,
                      fontSize: 12,
                      color: "#D97706",
                      marginTop: 3,
                    }}
                  >
                    {t("luarlyPlus.status.devPreview")}
                  </Text>
                ) : null}
              </View>
            </View>

            <Pressable
              onPress={() => void openManageSubscription()}
              accessibilityRole="button"
              style={({ pressed }) => ({
                marginTop: 16,
                height: 50,
                borderRadius: 16,
                backgroundColor: pressed ? GREEN_DARK : GREEN,
                alignItems: "center",
                justifyContent: "center",
              })}
            >
              <Text style={{ fontFamily: Pixelify.bold, fontSize: 15, color: "#FFFFFF" }}>
                {t("luarlyPlus.manageSubscription")}
              </Text>
            </Pressable>
          </View>
        ) : (
          <>
            {/* Plan cards */}
            <View style={{ marginTop: isOffer ? 22 : 26, gap: 16 }}>
              <PlanCard
                selected={selectedPlan === "annual"}
                title={t("luarlyPlus.plans.annual")}
                badge={t("luarlyPlus.plans.bestValue", { percent: savingsPercent })}
                badgeTone="gold"
                pricePrimary={annualInfo.priceString}
                pricePeriod={t("luarlyPlus.plans.perYear")}
                subtitle={
                  annualInfo.hasFreeTrial
                    ? t("luarlyPlus.plans.trialSubtitle", {
                        days: annualInfo.trialDays ?? LUARLY_PLUS_FALLBACK_PRICING.trialDays,
                        monthlyEq:
                          annualInfo.monthlyEquivalentString ??
                          LUARLY_PLUS_FALLBACK_PRICING.annualPerMonthPrice,
                      })
                    : t("luarlyPlus.plans.annualEquivalent", {
                        monthlyEq:
                          annualInfo.monthlyEquivalentString ??
                          LUARLY_PLUS_FALLBACK_PRICING.annualPerMonthPrice,
                      })
                }
                disabled={busy}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setSelectedPlan("annual");
                }}
              />

              <PlanCard
                selected={selectedPlan === "monthly"}
                title={t("luarlyPlus.plans.monthly")}
                badge={isOffer ? t("luarlyPlus.plans.halfOffShort") : undefined}
                badgeTone="green"
                pricePrimary={isOffer ? halfOffPrice : monthlyInfo.priceString}
                strikePrice={isOffer ? monthlyInfo.priceString : undefined}
                pricePeriod={
                  isOffer ? t("luarlyPlus.plans.firstMonth") : t("luarlyPlus.plans.perMonth")
                }
                subtitle={
                  isOffer
                    ? t("luarlyPlus.plans.thenMonthly", {
                        discountPrice: halfOffPrice,
                        price: monthlyInfo.priceString,
                      })
                    : monthlyInfo.hasFreeTrial
                      ? t("luarlyPlus.plans.trialMonthlySubtitle", {
                          days: monthlyInfo.trialDays ?? LUARLY_PLUS_FALLBACK_PRICING.trialDays,
                        })
                      : t("luarlyPlus.plans.cancelAnytime")
                }
                disabled={busy}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setSelectedPlan("monthly");
                }}
              />
            </View>

            {/* Primary CTA */}
            <Pressable
              onPress={() => void handleSubscribe()}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel={ctaLabel}
              style={({ pressed }) => ({
                marginTop: 22,
                height: 56,
                borderRadius: 18,
                backgroundColor: pressed ? GREEN_DARK : GREEN,
                alignItems: "center",
                justifyContent: "center",
                shadowColor: GREEN,
                shadowOffset: { width: 0, height: 8 },
                shadowOpacity: 0.28,
                shadowRadius: 14,
                elevation: 6,
              })}
            >
              {purchasing ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={{ fontFamily: Pixelify.bold, fontSize: 17, color: "#FFFFFF" }}>
                  {ctaLabel}
                </Text>
              )}
            </Pressable>

            {/* Store-required disclosure, right under the CTA */}
            <Text
              style={{
                marginTop: 10,
                marginHorizontal: 8,
                textAlign: "center",
                fontFamily: Pixelify.regular,
                fontSize: 11,
                lineHeight: 16.5,
                color: MUTED,
              }}
            >
              {disclosureText}
            </Text>

            {account.status === "signedOut" ? (
              <Pressable
                onPress={() => router.push("/sign-in")}
                style={({ pressed }) => ({
                  marginTop: 12,
                  alignSelf: "center",
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  borderRadius: 12,
                  backgroundColor: "#FFFFFF",
                  opacity: pressed ? 0.75 : 1,
                })}
              >
                <Ionicons name="person-circle-outline" size={16} color={GREEN} />
                <Text style={{ fontFamily: Pixelify.medium, fontSize: 12, color: "#4B5563" }}>
                  {t("luarlyPlus.signInHint")}
                </Text>
              </Pressable>
            ) : null}

            {/* Promo code drawer */}
            <View
              style={{
                marginTop: 22,
                borderRadius: 16,
                backgroundColor: "#FFFFFF",
                borderWidth: 1,
                borderColor: "#EEEEEE",
                paddingHorizontal: 16,
              }}
            >
              <Pressable
                onPress={() => setPromoOpen((v) => !v)}
                disabled={busy}
                accessibilityRole="button"
                accessibilityState={{ expanded: promoOpen }}
                style={{ height: 52, flexDirection: "row", alignItems: "center", gap: 10 }}
              >
                <Ionicons name="ticket-outline" size={18} color={GREEN} />
                <Text style={{ flex: 1, fontFamily: Pixelify.semibold, fontSize: 14, color: INK }}>
                  {t("luarlyPlus.promo.toggle")}
                </Text>
                <Ionicons name={promoOpen ? "chevron-up" : "chevron-down"} size={16} color={MUTED} />
              </Pressable>

              {promoOpen ? (
                <View style={{ paddingBottom: 14 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <TextInput
                      value={promoInput}
                      onChangeText={(text) => {
                        setPromoInput(text);
                        if (promoFeedback) setPromoFeedback(null);
                      }}
                      placeholder={t("luarlyPlus.promo.placeholder")}
                      placeholderTextColor={FAINT}
                      autoCapitalize="characters"
                      autoCorrect={false}
                      editable={!promoBusy && !busy}
                      returnKeyType="done"
                      onSubmitEditing={() => void handleApplyPromo()}
                      style={{
                        flex: 1,
                        height: 44,
                        borderRadius: 12,
                        borderWidth: 1.5,
                        borderColor: LINE,
                        backgroundColor: "#F9FAFB",
                        paddingHorizontal: 14,
                        fontSize: 14,
                        color: INK,
                        fontFamily: Pixelify.semibold,
                      }}
                    />
                    <Pressable
                      onPress={() => void handleApplyPromo()}
                      disabled={promoBusy || busy}
                      style={({ pressed }) => ({
                        height: 44,
                        paddingHorizontal: 16,
                        borderRadius: 12,
                        backgroundColor: pressed ? GREEN_DARK : GREEN,
                        alignItems: "center",
                        justifyContent: "center",
                      })}
                    >
                      {promoBusy ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Text style={{ fontFamily: Pixelify.bold, fontSize: 14, color: "#FFFFFF" }}>
                          {t("luarlyPlus.promo.apply")}
                        </Text>
                      )}
                    </Pressable>
                  </View>

                  {promoFeedback ? (
                    <Text
                      style={{
                        marginTop: 8,
                        fontFamily: Pixelify.medium,
                        fontSize: 12,
                        color: promoFeedback.kind === "ok" ? GREEN : "#DC2626",
                      }}
                    >
                      {promoFeedback.text}
                    </Text>
                  ) : null}

                  <Pressable
                    onPress={handleOpenStoreRedeem}
                    disabled={busy}
                    style={({ pressed }) => ({
                      marginTop: 10,
                      alignSelf: "flex-start",
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 6,
                      opacity: pressed ? 0.7 : 1,
                    })}
                  >
                    <Ionicons name="open-outline" size={14} color={MUTED} />
                    <Text
                      style={{
                        fontFamily: Pixelify.medium,
                        fontSize: 12,
                        color: MUTED,
                        textDecorationLine: "underline",
                      }}
                    >
                      {Platform.OS === "ios"
                        ? t("luarlyPlus.promo.redeemApple")
                        : t("luarlyPlus.promo.redeemPlay")}
                    </Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          </>
        )}

        {/* Exclusive costumes */}
        <View
          style={{
            marginTop: 24,
            borderRadius: 22,
            backgroundColor: "#FFFFFF",
            borderWidth: 1.5,
            borderColor: "#FDE68A",
            padding: 16,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
            <Ionicons name="sparkles" size={14} color="#B45309" />
            <Text
              style={{
                fontFamily: Pixelify.bold,
                fontSize: 11.5,
                letterSpacing: 1.5,
                color: "#B45309",
              }}
            >
              {t("luarlyPlus.costumePreview.title").toLocaleUpperCase()}
            </Text>
          </View>
          <Text style={{ marginTop: 6, fontFamily: Pixelify.regular, fontSize: 13, color: MUTED }}>
            {t("luarlyPlus.costumePreview.subtitle")}
          </Text>
          <View style={{ marginTop: 14, flexDirection: "row", gap: 12 }}>
            {PLUS_COSTUMES.map((cid) => (
              <View
                key={cid}
                style={{
                  flex: 1,
                  alignItems: "center",
                  borderRadius: 18,
                  backgroundColor: "#FFFBEB",
                  borderWidth: 1.5,
                  borderColor: "#FDE68A",
                  paddingTop: 14,
                  paddingBottom: 12,
                }}
              >
                <SpriteAvatar
                  look={{ skin: "classic", costume: cid, equipped: {} }}
                  size={92}
                  backdrop="#FEF3C7"
                  ringWidth={3}
                  ringColor={ACH.gold}
                />
                <Text style={{ marginTop: 8, fontFamily: Pixelify.bold, fontSize: 14, color: INK }}>
                  {t(`achievements.costumes.${cid}`)}
                </Text>
              </View>
            ))}
          </View>
        </View>

        {/* Everything in Luarly+ */}
        <View
          style={{
            marginTop: 18,
            borderRadius: 22,
            backgroundColor: "#FFFFFF",
            borderWidth: 1,
            borderColor: "#EEEEEE",
            paddingTop: 16,
            paddingHorizontal: 16,
            paddingBottom: 8,
          }}
        >
          <Text
            style={{
              marginBottom: 4,
              fontFamily: Pixelify.bold,
              fontSize: 11.5,
              letterSpacing: 1.5,
              color: MUTED,
            }}
          >
            {t("luarlyPlus.includedHeader").toLocaleUpperCase()}
          </Text>
          {LUARLY_PLUS_PERKS.map((perk) => (
            <View
              key={perk.key}
              style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 9 }}
            >
              <View
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: 12,
                  backgroundColor: perk.bg,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Ionicons name={perk.icon} size={18} color={perk.tint} />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ fontFamily: Pixelify.bold, fontSize: 14, color: INK }}>
                  {t(`luarlyPlus.perks.${perk.key}.title`)}
                </Text>
                <Text
                  style={{
                    marginTop: 3,
                    fontFamily: Pixelify.regular,
                    fontSize: 11.5,
                    lineHeight: 15,
                    color: MUTED,
                  }}
                >
                  {t(`luarlyPlus.perks.${perk.key}.body`)}
                </Text>
              </View>
            </View>
          ))}
        </View>

        {/* Legal links */}
        <View
          style={{
            marginTop: 22,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
          }}
        >
          <Pressable onPress={() => router.push("/terms")} hitSlop={8} accessibilityRole="link">
            <Text
              style={{
                fontFamily: Pixelify.regular,
                fontSize: 12,
                color: MUTED,
                textDecorationLine: "underline",
              }}
            >
              {t("profile.rows.termsConditions")}
            </Text>
          </Pressable>
          <Text style={{ fontSize: 12, color: FAINT }}>·</Text>
          <Pressable
            onPress={() => router.push("/privacy-policy")}
            hitSlop={8}
            accessibilityRole="link"
          >
            <Text
              style={{
                fontFamily: Pixelify.regular,
                fontSize: 12,
                color: MUTED,
                textDecorationLine: "underline",
              }}
            >
              {t("profile.rows.privacyPolicy")}
            </Text>
          </Pressable>
        </View>
      </ScrollView>
    </View>
  );
}

function PlanCard({
  selected,
  title,
  badge,
  badgeTone,
  pricePrimary,
  strikePrice,
  pricePeriod,
  subtitle,
  disabled,
  onPress,
}: {
  selected: boolean;
  title: string;
  badge?: string;
  badgeTone: "gold" | "green";
  pricePrimary: string;
  strikePrice?: string;
  pricePeriod: string;
  subtitle: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      style={{
        minHeight: 70,
        borderRadius: 18,
        borderWidth: 2,
        borderColor: selected ? GREEN : LINE,
        backgroundColor: selected ? "#F0FDF4" : "#FFFFFF",
        paddingHorizontal: 16,
        paddingVertical: 12,
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
      }}
    >
      <View
        style={{
          width: 22,
          height: 22,
          borderRadius: 11,
          borderWidth: 2,
          borderColor: selected ? GREEN : "#D1D5DB",
          backgroundColor: selected ? GREEN : "transparent",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {selected ? <RoundedCheckmark size={11} color="#FFFFFF" /> : null}
      </View>

      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ fontFamily: Pixelify.bold, fontSize: 16, color: INK }}>{title}</Text>
        <Text style={{ marginTop: 3, fontFamily: Pixelify.regular, fontSize: 12, color: MUTED }}>
          {subtitle}
        </Text>
      </View>

      <View style={{ alignItems: "flex-end" }}>
        <View style={{ flexDirection: "row", alignItems: "baseline" }}>
          {strikePrice ? (
            <Text
              style={{
                marginRight: 5,
                fontFamily: Pixelify.regular,
                fontSize: 12,
                color: FAINT,
                textDecorationLine: "line-through",
              }}
            >
              {strikePrice}
            </Text>
          ) : null}
          <Text style={{ fontFamily: Pixelify.bold, fontSize: 16, color: INK }}>{pricePrimary}</Text>
        </View>
        <Text style={{ marginTop: 3, fontFamily: Pixelify.regular, fontSize: 11, color: MUTED }}>
          {pricePeriod}
        </Text>
      </View>

      {badge ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            right: 16,
            top: -11,
            height: 20,
            paddingHorizontal: 9,
            borderRadius: 10,
            backgroundColor: badgeTone === "gold" ? "#FDE68A" : GREEN,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text
            style={{
              fontFamily: Pixelify.bold,
              fontSize: 10.5,
              letterSpacing: 0.5,
              color: badgeTone === "gold" ? "#78350F" : "#FFFFFF",
            }}
          >
            {badge.toLocaleUpperCase()}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}
