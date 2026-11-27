import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { LinearGradient } from "expo-linear-gradient";
import { router, useLocalSearchParams } from "expo-router";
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
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ACH } from "@/components/achievements/theme";
import { MySpriteAvatar } from "@/components/profile/SpriteAvatar";
import {
  LUARLY_PLUS_FALLBACK_PRICING,
  type LuarlyPlusOfferMode,
  type LuarlyPlusPlanId,
} from "@/constants/billing";
import { Pixelify } from "@/constants/fonts";
import { LUA_GREEN } from "@/constants/mapAssets";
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

type PerkSpec = {
  key: string;
  icon: keyof typeof Ionicons.glyphMap;
  tint: string;
  bg: string;
};

const LUARLY_PLUS_PERKS: readonly PerkSpec[] = [
  { key: "unlimitedGoals", icon: "infinite-outline", tint: "#16a34a", bg: "#f0fdf4" },
  { key: "restMode", icon: "shield-checkmark-outline", tint: "#0d9488", bg: "#f0fdfa" },
  { key: "sharedStreakFreezes", icon: "snow-outline", tint: "#0284c7", bg: "#f0f9ff" },
  { key: "cloudSync", icon: "cloud-done-outline", tint: "#2563eb", bg: "#eff6ff" },
  { key: "templatesAndSteps", icon: "layers-outline", tint: "#7c3aed", bg: "#f5f3ff" },
  { key: "fullHistory", icon: "calendar-outline", tint: "#ea580c", bg: "#fff7ed" },
  { key: "unlimitedSocial", icon: "trophy-outline", tint: "#d97706", bg: "#fffbeb" },
  { key: "flairAndCostumes", icon: "sparkles-outline", tint: "#db2777", bg: "#fdf2f8" },
];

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

export default function LuarlyPlusScreen() {
  const insets = useSafeAreaInsets();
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

  return (
    <View className="flex-1 bg-neutral-100">
      <StatusBar style="dark" />
      <ScrollView
        className="flex-1"
        contentContainerStyle={{
          paddingTop: insets.top + 8,
          paddingHorizontal: 20,
          paddingBottom: Math.max(insets.bottom, 20) + 28,
        }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* Top bar */}
        <View className="mb-3 flex-row items-center">
          <Pressable
            onPress={handleClose}
            disabled={busy}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={t("common.back")}
            className="flex-row items-center gap-1 rounded-full bg-white px-3 py-1.5 active:opacity-70"
            style={{
              shadowColor: "#000",
              shadowOffset: { width: 0, height: 1 },
              shadowOpacity: 0.05,
              shadowRadius: 4,
              elevation: 1,
            }}
          >
            <Ionicons name="close" size={18} color="#525252" />
            <Text className="text-sm text-neutral-600" style={{ fontFamily: Pixelify.medium }}>
              {t("common.back")}
            </Text>
          </Pressable>
        </View>

        {/* Hero Card */}
        <View
          className="mb-4 overflow-hidden rounded-3xl bg-white"
          style={{
            shadowColor: "#000",
            shadowOffset: { width: 0, height: 3 },
            shadowOpacity: 0.08,
            shadowRadius: 12,
            elevation: 3,
          }}
        >
          <LinearGradient
            colors={["#fef3c7", "#ecfdf5", "#ffffff"]}
            locations={[0, 0.5, 1]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={{
              paddingHorizontal: 20,
              paddingTop: 16,
              paddingBottom: billing.isPlus ? 16 : 18,
              alignItems: "center",
            }}
          >
            <LinearGradient
              colors={ACH.shopGold}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={{
                borderRadius: 999,
                paddingHorizontal: 14,
                paddingVertical: 5,
                borderWidth: 1.5,
                borderColor: ACH.outline,
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
              }}
            >
              <Ionicons name="sparkles" size={14} color={ACH.shopText} />
              <Text
                className="text-xs uppercase"
                style={{ fontFamily: Pixelify.bold, color: ACH.shopText, letterSpacing: 1 }}
              >
                {t("luarlyPlus.badge")}
              </Text>
            </LinearGradient>

            <View className="-my-1">
              <MySpriteAvatar size={billing.isPlus ? 96 : 104} backdrop="transparent" />
            </View>

            <Text
              className={
                billing.isPlus
                  ? "text-center text-lg text-neutral-900"
                  : "text-center text-xl text-neutral-900"
              }
              style={{ fontFamily: Pixelify.bold }}
              numberOfLines={1}
              adjustsFontSizeToFit
            >
              {billing.isPlus ? t("luarlyPlus.activeHeroTitle") : t("luarlyPlus.heroTitle")}
            </Text>
            {!billing.isPlus ? (
              <Text
                className="mt-1 text-center text-xs leading-4 text-neutral-600"
                style={{ fontFamily: Pixelify.regular }}
                numberOfLines={2}
              >
                {t("luarlyPlus.heroSubtitle")}
              </Text>
            ) : null}
          </LinearGradient>
        </View>

        {/* Special Offer Banner (Win-Back or Promo 50% Off First Month) */}
        {!billing.isPlus && (activeOfferMode === "winback" || activeOfferMode === "promo") ? (
          <View
            className="mb-4 overflow-hidden rounded-2xl border-2 px-4 py-3.5"
            style={{ borderColor: ACH.gold, backgroundColor: "#fffbeb" }}
          >
            <View className="flex-row items-center justify-between gap-2">
              <View className="flex-1 flex-row items-center gap-2.5">
                <View
                  className="size-9 items-center justify-center rounded-xl"
                  style={{ backgroundColor: "#fde68a" }}
                >
                  <Ionicons name="pricetag" size={18} color={ACH.shopText} />
                </View>
                <View className="flex-1">
                  <Text
                    className="text-sm"
                    style={{ fontFamily: Pixelify.bold, color: ACH.shopText }}
                  >
                    {activeOfferMode === "promo"
                      ? t("luarlyPlus.offerBanner.promoTitle")
                      : t("luarlyPlus.offerBanner.winbackTitle")}
                  </Text>
                  <Text
                    className="mt-0.5 text-xs leading-4"
                    style={{ fontFamily: Pixelify.regular, color: "#78350f" }}
                  >
                    {t("luarlyPlus.offerBanner.halfOffBody", {
                      discountPrice:
                        monthlyInfo.discountedPriceString ??
                        LUARLY_PLUS_FALLBACK_PRICING.halfOffFirstMonthPrice,
                      price: monthlyInfo.priceString,
                    })}
                  </Text>
                </View>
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
                  className="flex-row items-center gap-1 rounded-full bg-white px-2.5 py-1"
                >
                  <Text
                    className="text-[11px]"
                    style={{ fontFamily: Pixelify.bold, color: ACH.shopText }}
                  >
                    {billing.appliedPromoCode}
                  </Text>
                  <Ionicons name="close-circle" size={14} color="#92400e" />
                </Pressable>
              ) : null}
            </View>
          </View>
        ) : null}

        {/* Active Membership Status Card OR Plan Picker */}
        {billing.isPlus ? (
          <View
            className="mb-4 rounded-2xl bg-white p-5"
            style={{
              shadowColor: "#000",
              shadowOffset: { width: 0, height: 2 },
              shadowOpacity: 0.06,
              shadowRadius: 8,
              elevation: 2,
            }}
          >
            <View className="flex-row items-center gap-3">
              <View
                className="size-11 items-center justify-center rounded-2xl"
                style={{ backgroundColor: "#ecfdf5" }}
              >
                <Ionicons name="checkmark-circle" size={26} color={LUA_GREEN} />
              </View>
              <View className="flex-1">
                <Text className="text-base text-neutral-900" style={{ fontFamily: Pixelify.bold }}>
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
                    className="mt-0.5 text-xs text-neutral-500"
                    style={{ fontFamily: Pixelify.regular }}
                  >
                    {billing.willRenew
                      ? t("luarlyPlus.status.renewsOn", { date: formattedExpiry })
                      : t("luarlyPlus.status.expiresOn", { date: formattedExpiry })}
                  </Text>
                ) : billing.devPreviewPlus ? (
                  <Text
                    className="mt-0.5 text-xs text-amber-600"
                    style={{ fontFamily: Pixelify.medium }}
                  >
                    {t("luarlyPlus.status.devPreview")}
                  </Text>
                ) : null}
              </View>
            </View>

            <Pressable
              onPress={() => void openManageSubscription()}
              className="mt-4 items-center rounded-xl py-3 active:opacity-80"
              style={{ backgroundColor: LUA_GREEN }}
            >
              <Text className="text-sm text-white" style={{ fontFamily: Pixelify.bold }}>
                {t("luarlyPlus.manageSubscription")}
              </Text>
            </Pressable>
          </View>
        ) : (
          <>
            {/* Plan Cards */}
            <View className="mb-3 gap-3">
              {/* Annual Plan (Best Value) */}
              <PlanCard
                selected={selectedPlan === "annual"}
                title={t("luarlyPlus.plans.annual")}
                badge={t("luarlyPlus.plans.bestValue", { percent: savingsPercent })}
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
                highlightGold
                disabled={busy}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setSelectedPlan("annual");
                }}
              />

              {/* Monthly Plan (supports 7-day trial OR $2.50 promo/win-back offer) */}
              <PlanCard
                selected={selectedPlan === "monthly"}
                title={t("luarlyPlus.plans.monthly")}
                badge={
                  activeOfferMode === "promo" || activeOfferMode === "winback"
                    ? t("luarlyPlus.plans.halfOffBadge")
                    : undefined
                }
                pricePrimary={
                  activeOfferMode === "promo" || activeOfferMode === "winback"
                    ? (monthlyInfo.discountedPriceString ??
                      LUARLY_PLUS_FALLBACK_PRICING.halfOffFirstMonthPrice)
                    : monthlyInfo.priceString
                }
                strikePrice={
                  activeOfferMode === "promo" || activeOfferMode === "winback"
                    ? monthlyInfo.priceString
                    : undefined
                }
                pricePeriod={t("luarlyPlus.plans.perMonth")}
                subtitle={
                  activeOfferMode === "promo" || activeOfferMode === "winback"
                    ? t("luarlyPlus.plans.thenMonthly", { price: monthlyInfo.priceString })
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

            {/* Primary Checkout CTA */}
            <Pressable
              onPress={() => void handleSubscribe()}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel={ctaLabel}
              className="mb-3 items-center justify-center rounded-2xl py-4 active:opacity-90"
              style={{
                backgroundColor: LUA_GREEN,
                shadowColor: LUA_GREEN,
                shadowOffset: { width: 0, height: 4 },
                shadowOpacity: 0.25,
                shadowRadius: 8,
                elevation: 4,
              }}
            >
              {purchasing ? (
                <ActivityIndicator color="#ffffff" />
              ) : (
                <Text className="text-base text-white" style={{ fontFamily: Pixelify.bold }}>
                  {ctaLabel}
                </Text>
              )}
            </Pressable>

            {/* Signed-out soft hint so users know linking an account enables cloud sync & social flair */}
            {account.status === "signedOut" ? (
              <Pressable
                onPress={() => router.push("/sign-in")}
                className="mb-3 flex-row items-center justify-center gap-1.5 rounded-xl bg-white px-3 py-2 active:opacity-75"
              >
                <Ionicons name="person-circle-outline" size={16} color={LUA_GREEN} />
                <Text
                  className="text-xs text-neutral-600"
                  style={{ fontFamily: Pixelify.medium }}
                >
                  {t("luarlyPlus.signInHint")}
                </Text>
              </Pressable>
            ) : null}

            {/* Promo Code Drawer */}
            <View className="mb-4 rounded-2xl bg-white px-4 py-3">
              <Pressable
                onPress={() => setPromoOpen((v) => !v)}
                disabled={busy}
                accessibilityRole="button"
                accessibilityState={{ expanded: promoOpen }}
                className="flex-row items-center justify-between"
              >
                <View className="flex-row items-center gap-2">
                  <Ionicons name="ticket-outline" size={17} color={LUA_GREEN} />
                  <Text className="text-sm text-neutral-800" style={{ fontFamily: Pixelify.semibold }}>
                    {t("luarlyPlus.promo.toggle")}
                  </Text>
                </View>
                <Ionicons
                  name={promoOpen ? "chevron-up" : "chevron-down"}
                  size={17}
                  color="#737373"
                />
              </Pressable>

              {promoOpen ? (
                <View className="mt-3">
                  <View className="flex-row items-center gap-2">
                    <TextInput
                      value={promoInput}
                      onChangeText={(text) => {
                        setPromoInput(text);
                        if (promoFeedback) setPromoFeedback(null);
                      }}
                      placeholder={t("luarlyPlus.promo.placeholder")}
                      placeholderTextColor="#a3a3a3"
                      autoCapitalize="characters"
                      autoCorrect={false}
                      editable={!promoBusy && !busy}
                      returnKeyType="done"
                      onSubmitEditing={() => void handleApplyPromo()}
                      className="flex-1 rounded-xl border border-neutral-200 bg-neutral-50 px-3.5 py-2.5 text-sm text-neutral-900"
                      style={{ fontFamily: Pixelify.semibold }}
                    />
                    <Pressable
                      onPress={() => void handleApplyPromo()}
                      disabled={promoBusy || busy}
                      className="items-center justify-center rounded-xl px-4 py-2.5 active:opacity-80"
                      style={{ backgroundColor: LUA_GREEN }}
                    >
                      {promoBusy ? (
                        <ActivityIndicator size="small" color="#ffffff" />
                      ) : (
                        <Text className="text-sm text-white" style={{ fontFamily: Pixelify.bold }}>
                          {t("luarlyPlus.promo.apply")}
                        </Text>
                      )}
                    </Pressable>
                  </View>

                  {promoFeedback ? (
                    <Text
                      className="mt-2 text-xs"
                      style={{
                        fontFamily: Pixelify.medium,
                        color: promoFeedback.kind === "ok" ? LUA_GREEN : "#dc2626",
                      }}
                    >
                      {promoFeedback.text}
                    </Text>
                  ) : null}

                  <Pressable
                    onPress={handleOpenStoreRedeem}
                    disabled={busy}
                    className="mt-2.5 flex-row items-center gap-1.5 self-start py-1 active:opacity-70"
                  >
                    <Ionicons name="open-outline" size={14} color="#737373" />
                    <Text
                      className="text-xs text-neutral-500 underline"
                      style={{ fontFamily: Pixelify.medium }}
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

        {/* Included Features List */}
        <View
          className="mb-4 rounded-2xl bg-white p-4"
          style={{
            shadowColor: "#000",
            shadowOffset: { width: 0, height: 2 },
            shadowOpacity: 0.05,
            shadowRadius: 8,
            elevation: 2,
          }}
        >
          <Text
            className="mb-3 text-xs uppercase tracking-widest text-neutral-400"
            style={{ fontFamily: Pixelify.semibold }}
          >
            {t("luarlyPlus.includedHeader")}
          </Text>
          <View className="gap-3">
            {LUARLY_PLUS_PERKS.map((perk) => (
              <View key={perk.key} className="flex-row items-start gap-3">
                <View
                  className="mt-0.5 size-9 items-center justify-center rounded-xl"
                  style={{ backgroundColor: perk.bg }}
                >
                  <Ionicons name={perk.icon} size={18} color={perk.tint} />
                </View>
                <View className="min-w-0 flex-1">
                  <Text
                    className="text-sm text-neutral-900"
                    style={{ fontFamily: Pixelify.semibold }}
                  >
                    {t(`luarlyPlus.perks.${perk.key}.title`)}
                  </Text>
                  <Text
                    className="mt-0.5 text-xs leading-4 text-neutral-500"
                    style={{ fontFamily: Pixelify.regular }}
                  >
                    {t(`luarlyPlus.perks.${perk.key}.body`)}
                  </Text>
                </View>
              </View>
            ))}
          </View>
        </View>

        {/* Store-Required Disclosures, Restore Purchases & Legal Links */}
        <View className="items-center px-2 pt-1">
          <Pressable
            onPress={() => void handleRestore()}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel={t("billing.restore.button")}
            className="mb-3 flex-row items-center gap-1.5 rounded-xl bg-white px-4 py-2.5 active:opacity-75"
          >
            {restoring ? (
              <ActivityIndicator size="small" color={LUA_GREEN} />
            ) : (
              <Ionicons name="refresh-outline" size={15} color="#525252" />
            )}
            <Text className="text-xs text-neutral-700" style={{ fontFamily: Pixelify.semibold }}>
              {restoring ? t("billing.restore.restoring") : t("billing.restore.button")}
            </Text>
          </Pressable>

          <Text
            className="text-center text-[11px] leading-4 text-neutral-500"
            style={{ fontFamily: Pixelify.regular }}
          >
            {disclosureText}
          </Text>

          <View className="mt-3 flex-row items-center justify-center gap-4">
            <Pressable onPress={() => router.push("/terms")} hitSlop={8} accessibilityRole="link">
              <Text
                className="text-xs text-neutral-600 underline"
                style={{ fontFamily: Pixelify.medium }}
              >
                {t("profile.rows.termsConditions")}
              </Text>
            </Pressable>
            <Text className="text-xs text-neutral-300">·</Text>
            <Pressable
              onPress={() => router.push("/privacy-policy")}
              hitSlop={8}
              accessibilityRole="link"
            >
              <Text
                className="text-xs text-neutral-600 underline"
                style={{ fontFamily: Pixelify.medium }}
              >
                {t("profile.rows.privacyPolicy")}
              </Text>
            </Pressable>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

function PlanCard({
  selected,
  title,
  badge,
  pricePrimary,
  strikePrice,
  pricePeriod,
  subtitle,
  highlightGold = false,
  disabled,
  onPress,
}: {
  selected: boolean;
  title: string;
  badge?: string;
  pricePrimary: string;
  strikePrice?: string;
  pricePeriod: string;
  subtitle: string;
  highlightGold?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      className="rounded-2xl bg-white p-4 active:opacity-90"
      style={{
        borderWidth: 2,
        borderColor: selected ? LUA_GREEN : "#e5e5e5",
        backgroundColor: selected ? "#f0fdf4" : "#ffffff",
        shadowColor: "#000",
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: selected ? 0.08 : 0.04,
        shadowRadius: 6,
        elevation: selected ? 3 : 1,
      }}
    >
      <View className="flex-row items-center justify-between gap-2">
        <View className="flex-1 flex-row items-center gap-2.5">
          <View
            className="size-5 items-center justify-center rounded-full"
            style={{
              borderWidth: 2,
              borderColor: selected ? LUA_GREEN : "#d4d4d4",
              backgroundColor: selected ? LUA_GREEN : "transparent",
            }}
          >
            {selected ? <Ionicons name="checkmark" size={12} color="#ffffff" /> : null}
          </View>
          <View className="min-w-0 flex-1">
            <View className="flex-row flex-wrap items-center gap-1.5">
              <Text className="text-base text-neutral-900" style={{ fontFamily: Pixelify.bold }}>
                {title}
              </Text>
              {badge ? (
                <View
                  className="rounded-full px-2 py-0.5"
                  style={{ backgroundColor: highlightGold ? "#fef08a" : "#dcfce7" }}
                >
                  <Text
                    className="text-[10px] uppercase"
                    style={{
                      fontFamily: Pixelify.bold,
                      color: highlightGold ? ACH.shopText : "#15803d",
                      letterSpacing: 0.5,
                    }}
                  >
                    {badge}
                  </Text>
                </View>
              ) : null}
            </View>
            <Text
              className="mt-0.5 text-xs text-neutral-500"
              style={{ fontFamily: Pixelify.regular }}
            >
              {subtitle}
            </Text>
          </View>
        </View>

        <View className="items-end">
          <View className="flex-row items-baseline gap-1">
            {strikePrice ? (
              <Text
                className="text-xs text-neutral-400 line-through"
                style={{ fontFamily: Pixelify.medium }}
              >
                {strikePrice}
              </Text>
            ) : null}
            <Text className="text-lg text-neutral-900" style={{ fontFamily: Pixelify.bold }}>
              {pricePrimary}
            </Text>
          </View>
          <Text className="text-[11px] text-neutral-500" style={{ fontFamily: Pixelify.medium }}>
            {pricePeriod}
          </Text>
        </View>
      </View>
    </Pressable>
  );
}
