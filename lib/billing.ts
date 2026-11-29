import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSyncExternalStore } from "react";
import { AppState, Linking, Platform } from "react-native";
import Purchases, {
  isPurchasesError,
  LOG_LEVEL,
  PACKAGE_TYPE,
  PRODUCT_CATEGORY,
  PURCHASES_ERROR_CODE,
  type CustomerInfo,
  type PeriodType,
  type PurchasesOffering,
  type PurchasesOfferings,
  type PurchasesPackage,
  type PurchasesStoreProduct,
  type SubscriptionOption,
} from "react-native-purchases";

import {
  ALL_COSTUME_PRODUCT_IDS,
  COSTUME_PRODUCT_IDS,
  costumeIdFromProductId,
  LUARLY_PLUS_ENTITLEMENT_ID,
  LUARLY_PLUS_FALLBACK_PRICING,
  LUARLY_PLUS_SUBSCRIPTION,
  STORE_URLS,
  type LuarlyPlusOfferMode,
  type LuarlyPlusPlanId,
} from "@/constants/billing";
import type { ShopCostumeId } from "@/constants/luaSprites";
import { MONETIZATION_ENABLED } from "@/constants/monetization";
import { getAccount, subscribeAccount } from "@/lib/account";
import { grantPurchasedCostume, syncOwnedCostumesFromBilling } from "@/lib/achievementsStore";
import { supabase } from "@/lib/supabase";

/**
 * Billing & entitlement store backed by RevenueCat (`react-native-purchases`)
 * and mirrored to Supabase (`public.user_entitlements` / `public.profiles.is_plus`).
 *
 * Key design choices:
 * - RevenueCat SDK is the real-time on-device source of truth for Lua+ and paid
 *   Costume Shop purchases; the Supabase webhook keeps server features in sync.
 * - Signed-in users are logged into RevenueCat with their Supabase `auth.uid()`
 *   so server webhooks map cleanly to `public.user_entitlements`.
 * - Paid Costume Shop purchases always restore and stay unlocked on Free accounts.
 * - In release builds, no purchase can ever be granted without a verified store
 *   transaction. When API keys are absent (e.g. local dev before Play Console setup),
 *   the store stays cleanly in `unconfigured` mode without crashing.
 * - With monetization off (`MONETIZATION_ENABLED`), RevenueCat is never configured
 *   and `isPlus` is always false. Costumes already owned still load from the local
 *   cache and the Supabase mirror, so they stay wearable.
 */

const SNAPSHOT_STORAGE_KEY = "luaBillingSnapshot:v1";
const FUNNEL_STORAGE_KEY = "luaBillingFunnel:v1";
const FOREGROUND_REFRESH_COOLDOWN_MS = 60_000;
const WINBACK_FIRST_MONTH_MS = 30 * 24 * 60 * 60 * 1000;
const ALLOW_DEV_BILLING_PREVIEW =
  MONETIZATION_ENABLED && (__DEV__ || process.env.EXPO_PUBLIC_DEV_XP_CONTROLS === "1");

export type BillingStatus = "idle" | "loading" | "ready" | "unconfigured" | "unavailable";

export type BillingErrorCode =
  | "cancelled"
  | "unconfigured"
  | "unavailable"
  | "productUnavailable"
  | "offerUnavailable"
  | "alreadyOwned"
  | "paymentPending"
  | "network"
  | "unknown";

export type BillingActionResult =
  | { ok: true; isPlus: boolean; ownedCostumes: ShopCostumeId[] }
  | { ok: false; error: BillingErrorCode; cancelled?: boolean };

export type RestorePurchasesResult =
  | { ok: true; isPlus: boolean; ownedCostumes: ShopCostumeId[]; foundAny: boolean }
  | { ok: false; error: BillingErrorCode };

export type PromoCodeResult =
  | { ok: true; code: string; offerMode: "promo" | "winback" }
  | { ok: false; error: "empty" | "invalid" | "network" | "notConfigured" };

export type PlanDisplayInfo = {
  planId: LuarlyPlusPlanId;
  /** Localized full recurring price (e.g., "$4.99" or "€4,99"). */
  priceString: string;
  /** Numeric price in store currency when loaded from store. */
  price: number | null;
  /** Formatted monthly equivalent for annual plan (e.g., "$3.33"). */
  monthlyEquivalentString: string | null;
  /** True when the user is currently eligible for a free trial on this plan. */
  hasFreeTrial: boolean;
  /** Free trial duration in days when known (defaults to 7). */
  trialDays: number | null;
  /** Discounted intro/promo/win-back price string for the first period when active. */
  discountedPriceString: string | null;
  /** Whether live store pricing is loaded for this plan. */
  storeLoaded: boolean;
  /** Underlying RevenueCat package if available. */
  rcPackage: PurchasesPackage | null;
  /** Underlying Google Play SubscriptionOption when targeting a specific DDO offer. */
  subscriptionOption: SubscriptionOption | null;
};

export type BillingState = {
  status: BillingStatus;
  configured: boolean;
  loadingCatalog: boolean;
  /** True when the user has an active Luarly+ entitlement (or dev preview override). */
  isPlus: boolean;
  /** Real entitlement value ignoring dev override. */
  liveIsPlus: boolean;
  /** Active subscription plan if known. */
  activePlan: LuarlyPlusPlanId | null;
  activeProductId: string | null;
  periodType: PeriodType | null;
  willRenew: boolean;
  expiresAtIso: string | null;
  managementUrl: string | null;
  /** Whether the user has ever subscribed (used for win-back eligibility). */
  everSubscribed: boolean;
  /** True when the user qualifies for the 50% off ($2.50) win-back offer. */
  winbackEligible: boolean;
  /** Store-verified owned shop costume IDs. */
  ownedCostumes: ShopCostumeId[];
  /** Store-localized product info for each Costume Shop item. */
  costumeProducts: Partial<Record<ShopCostumeId, PurchasesStoreProduct>>;
  /** Cached offerings from RevenueCat. */
  offerings: PurchasesOfferings | null;
  /** Active server-validated promo code in this session, if any. */
  appliedPromoCode: string | null;
  appliedPromoMode: "promo" | "winback" | null;
  /** Dev-only preview override (always null in production builds). */
  devPreviewPlus: boolean | null;
};

type CachedSnapshot = {
  isPlus: boolean;
  activePlan: LuarlyPlusPlanId | null;
  activeProductId: string | null;
  periodType: PeriodType | null;
  willRenew: boolean;
  expiresAtIso: string | null;
  everSubscribed: boolean;
  ownedCostumes: ShopCostumeId[];
};

type FunnelMeta = {
  firstSeenAtMs: number;
  paywallDismissCount: number;
  lastPaywallDismissAtMs: number | null;
  everSubscribed: boolean;
};

const INITIAL_STATE: BillingState = {
  status: "idle",
  configured: false,
  loadingCatalog: false,
  isPlus: false,
  liveIsPlus: false,
  activePlan: null,
  activeProductId: null,
  periodType: null,
  willRenew: false,
  expiresAtIso: null,
  managementUrl: null,
  everSubscribed: false,
  winbackEligible: false,
  ownedCostumes: [],
  costumeProducts: {},
  offerings: null,
  appliedPromoCode: null,
  appliedPromoMode: null,
  devPreviewPlus: null,
};

let state: BillingState = { ...INITIAL_STATE };
let funnelMeta: FunnelMeta = {
  firstSeenAtMs: Date.now(),
  paywallDismissCount: 0,
  lastPaywallDismissAtMs: null,
  everSubscribed: false,
};
let started = false;
let sdkConfigured = false;
let syncedUserId: string | null = null;
let lastForegroundRefreshMs = 0;

type Listener = () => void;
const listeners = new Set<Listener>();

function emit() {
  listeners.forEach((l) => l());
}

function computeWinbackEligible(liveIsPlus: boolean, everSubscribed: boolean): boolean {
  if (liveIsPlus) return false;
  if (everSubscribed || funnelMeta.everSubscribed) return true;
  const ageMs = Date.now() - funnelMeta.firstSeenAtMs;
  return ageMs >= WINBACK_FIRST_MONTH_MS && funnelMeta.paywallDismissCount > 0;
}

function setState(patch: Partial<BillingState>) {
  const nextLiveIsPlus = MONETIZATION_ENABLED && (patch.liveIsPlus ?? state.liveIsPlus);
  const nextDevPreview =
    ALLOW_DEV_BILLING_PREVIEW && "devPreviewPlus" in patch
      ? (patch.devPreviewPlus ?? null)
      : state.devPreviewPlus;
  const nextEver = patch.everSubscribed ?? state.everSubscribed;
  const nextIsPlus =
    ALLOW_DEV_BILLING_PREVIEW && nextDevPreview !== null ? nextDevPreview : nextLiveIsPlus;

  state = {
    ...state,
    ...patch,
    liveIsPlus: nextLiveIsPlus,
    devPreviewPlus: ALLOW_DEV_BILLING_PREVIEW ? nextDevPreview : null,
    isPlus: nextIsPlus,
    everSubscribed: nextEver,
    winbackEligible: computeWinbackEligible(nextLiveIsPlus, nextEver),
  };
  emit();
}

function getApiKey(): string {
  if (Platform.OS === "android") {
    return (process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY ?? "").trim();
  }
  if (Platform.OS === "ios") {
    return (process.env.EXPO_PUBLIC_REVENUECAT_IOS_API_KEY ?? "").trim();
  }
  return "";
}

function inferPlanFromProductId(productId: string | null | undefined): LuarlyPlusPlanId | null {
  if (!productId) return null;
  const lower = productId.toLowerCase();
  if (lower.includes("annual") || lower.includes("year")) return "annual";
  if (lower.includes("month")) return "monthly";
  return null;
}

function extractOwnedCostumesFromCustomerInfo(info: CustomerInfo): ShopCostumeId[] {
  const found = new Set<ShopCostumeId>();
  const candidates = [
    ...info.allPurchasedProductIdentifiers,
    ...info.nonSubscriptionTransactions.map((tx) => tx.productIdentifier),
    ...Object.keys(info.entitlements.active),
  ];
  for (const candidate of candidates) {
    const id = costumeIdFromProductId(candidate);
    if (id) found.add(id);
  }
  return Array.from(found);
}

function persistSnapshot(snapshot: CachedSnapshot) {
  AsyncStorage.setItem(SNAPSHOT_STORAGE_KEY, JSON.stringify(snapshot)).catch(() => {});
}

function persistFunnelMeta() {
  AsyncStorage.setItem(FUNNEL_STORAGE_KEY, JSON.stringify(funnelMeta)).catch(() => {});
}

async function hydrateLocalCaches(): Promise<void> {
  try {
    const [rawSnap, rawFunnel] = await Promise.all([
      AsyncStorage.getItem(SNAPSHOT_STORAGE_KEY),
      AsyncStorage.getItem(FUNNEL_STORAGE_KEY),
    ]);

    if (rawFunnel) {
      const parsed = JSON.parse(rawFunnel) as Partial<FunnelMeta>;
      funnelMeta = {
        firstSeenAtMs:
          typeof parsed.firstSeenAtMs === "number" && parsed.firstSeenAtMs > 0
            ? parsed.firstSeenAtMs
            : Date.now(),
        paywallDismissCount:
          typeof parsed.paywallDismissCount === "number" && parsed.paywallDismissCount >= 0
            ? parsed.paywallDismissCount
            : 0,
        lastPaywallDismissAtMs:
          typeof parsed.lastPaywallDismissAtMs === "number" ? parsed.lastPaywallDismissAtMs : null,
        everSubscribed: parsed.everSubscribed === true,
      };
    } else {
      persistFunnelMeta();
    }

    if (rawSnap) {
      const snap = JSON.parse(rawSnap) as Partial<CachedSnapshot>;
      const expiresAtIso = typeof snap.expiresAtIso === "string" ? snap.expiresAtIso : null;
      const notExpired = !expiresAtIso || Date.parse(expiresAtIso) > Date.now();
      const cachedPlus = snap.isPlus === true && notExpired;
      const cachedCostumes = Array.isArray(snap.ownedCostumes)
        ? (snap.ownedCostumes.filter((id): id is ShopCostumeId =>
            Object.prototype.hasOwnProperty.call(COSTUME_PRODUCT_IDS, id),
          ) as ShopCostumeId[])
        : [];
      if (cachedCostumes.length > 0) {
        syncOwnedCostumesFromBilling(cachedCostumes);
      }
      setState({
        liveIsPlus: cachedPlus,
        activePlan: snap.activePlan ?? null,
        activeProductId: snap.activeProductId ?? null,
        periodType: snap.periodType ?? null,
        willRenew: snap.willRenew === true,
        expiresAtIso,
        everSubscribed: snap.everSubscribed === true || funnelMeta.everSubscribed,
        ownedCostumes: cachedCostumes,
      });
    }
  } catch {
    // Ignore corrupt local cache; RevenueCat will refresh cleanly.
  }
}

function applyCustomerInfo(info: CustomerInfo) {
  const activeEntitlement = info.entitlements.active[LUARLY_PLUS_ENTITLEMENT_ID];
  const anyEntitlement = info.entitlements.all[LUARLY_PLUS_ENTITLEMENT_ID];
  const liveIsPlus = Boolean(activeEntitlement?.isActive);
  const everSubscribed =
    Boolean(anyEntitlement) ||
    state.everSubscribed ||
    funnelMeta.everSubscribed ||
    liveIsPlus;

  if (info.firstSeen) {
    const parsedFirstSeen = Date.parse(info.firstSeen);
    if (Number.isFinite(parsedFirstSeen) && parsedFirstSeen < funnelMeta.firstSeenAtMs) {
      funnelMeta.firstSeenAtMs = parsedFirstSeen;
      persistFunnelMeta();
    }
  }
  if (everSubscribed && !funnelMeta.everSubscribed) {
    funnelMeta.everSubscribed = true;
    persistFunnelMeta();
  }

  const ownedFromStore = extractOwnedCostumesFromCustomerInfo(info);
  const mergedCostumes = Array.from(new Set([...state.ownedCostumes, ...ownedFromStore]));
  if (mergedCostumes.length > 0) {
    syncOwnedCostumesFromBilling(mergedCostumes);
  }

  const activeProductId = activeEntitlement?.productIdentifier ?? null;
  const activePlan =
    inferPlanFromProductId(activeEntitlement?.productPlanIdentifier) ??
    inferPlanFromProductId(activeProductId);

  const snapshot: CachedSnapshot = {
    isPlus: liveIsPlus,
    activePlan,
    activeProductId,
    periodType: activeEntitlement?.periodType ?? null,
    willRenew: activeEntitlement?.willRenew ?? false,
    expiresAtIso: activeEntitlement?.expirationDate ?? null,
    everSubscribed,
    ownedCostumes: mergedCostumes,
  };
  persistSnapshot(snapshot);

  setState({
    status: "ready",
    liveIsPlus,
    activePlan,
    activeProductId,
    periodType: activeEntitlement?.periodType ?? null,
    willRenew: activeEntitlement?.willRenew ?? false,
    expiresAtIso: activeEntitlement?.expirationDate ?? null,
    managementUrl: info.managementURL ?? null,
    everSubscribed,
    ownedCostumes: mergedCostumes,
  });
}

async function syncServerEntitlementsReadOnly(userId: string): Promise<void> {
  if (!supabase) return;
  try {
    const { data, error } = await supabase
      .from("user_entitlements")
      .select(
        "is_plus, plus_product_id, plus_period_type, plus_will_renew, plus_expires_at, ever_subscribed, owned_costumes",
      )
      .eq("user_id", userId)
      .maybeSingle();
    if (error || !data) return;

    const serverCostumes = Array.isArray(data.owned_costumes)
      ? (data.owned_costumes.filter((id: unknown): id is ShopCostumeId =>
          typeof id === "string" && Object.prototype.hasOwnProperty.call(COSTUME_PRODUCT_IDS, id),
        ) as ShopCostumeId[])
      : [];
    if (serverCostumes.length > 0) {
      syncOwnedCostumesFromBilling(serverCostumes);
    }

    const expiresAtIso = typeof data.plus_expires_at === "string" ? data.plus_expires_at : null;
    const serverPlusActive =
      data.is_plus === true && (!expiresAtIso || Date.parse(expiresAtIso) > Date.now());
    const mergedCostumes = Array.from(new Set([...state.ownedCostumes, ...serverCostumes]));
    const everSubscribed =
      data.ever_subscribed === true || state.everSubscribed || funnelMeta.everSubscribed;
    if (everSubscribed && !funnelMeta.everSubscribed) {
      funnelMeta.everSubscribed = true;
      persistFunnelMeta();
    }

    // If RevenueCat is configured, only use server row to augment costumes/everSubscribed
    // or cover promotional server-granted Lua+ if local SDK has not seen it yet.
    setState({
      liveIsPlus: sdkConfigured ? state.liveIsPlus || serverPlusActive : serverPlusActive,
      activePlan: state.activePlan ?? inferPlanFromProductId(data.plus_product_id),
      activeProductId: state.activeProductId ?? data.plus_product_id ?? null,
      willRenew: state.liveIsPlus ? state.willRenew : data.plus_will_renew === true,
      expiresAtIso: state.expiresAtIso ?? expiresAtIso,
      everSubscribed,
      ownedCostumes: mergedCostumes,
    });
  } catch {
    // Non-fatal: RevenueCat remains primary on device.
  }
}

async function syncAccountIdentityWithRevenueCat(): Promise<void> {
  const account = getAccount();
  if (account.status === "loading") return;

  if (account.status === "signedIn" && account.userId) {
    const userId = account.userId;
    if (sdkConfigured && syncedUserId !== userId) {
      syncedUserId = userId;
      try {
        const { customerInfo } = await Purchases.logIn(userId);
        applyCustomerInfo(customerInfo);
      } catch (err) {
        if (__DEV__) console.warn("[billing] Purchases.logIn failed:", err);
      }
    }
    void syncServerEntitlementsReadOnly(userId);
    return;
  }

  if (account.status === "signedOut" && syncedUserId !== null) {
    syncedUserId = null;
    if (sdkConfigured) {
      try {
        const anonymous = await Purchases.isAnonymous();
        if (!anonymous) {
          const customerInfo = await Purchases.logOut();
          applyCustomerInfo(customerInfo);
        }
      } catch (err) {
        if (__DEV__) console.warn("[billing] Purchases.logOut failed:", err);
      }
    }
  }
}

/** Fetches RevenueCat subscription offerings and all 16 Costume Shop store products. */
export async function refreshBillingCatalog(): Promise<void> {
  if (!sdkConfigured) return;
  if (state.loadingCatalog) return;
  setState({ loadingCatalog: true });

  try {
    const [offeringsResult, productsResult] = await Promise.allSettled([
      Purchases.getOfferings(),
      Purchases.getProducts(ALL_COSTUME_PRODUCT_IDS, PRODUCT_CATEGORY.NON_SUBSCRIPTION),
    ]);

    const patch: Partial<BillingState> = { loadingCatalog: false };

    if (offeringsResult.status === "fulfilled") {
      patch.offerings = offeringsResult.value;
    } else if (__DEV__) {
      console.warn("[billing] getOfferings failed:", offeringsResult.reason);
    }

    if (productsResult.status === "fulfilled") {
      const map: Partial<Record<ShopCostumeId, PurchasesStoreProduct>> = { ...state.costumeProducts };
      for (const product of productsResult.value) {
        const costumeId = costumeIdFromProductId(product.identifier);
        if (costumeId) map[costumeId] = product;
      }
      patch.costumeProducts = map;
    } else if (__DEV__) {
      console.warn("[billing] getProducts failed:", productsResult.reason);
    }

    setState(patch);
  } catch {
    setState({ loadingCatalog: false });
  }
}

/** Refreshes CustomerInfo (entitlements + owned costumes) from RevenueCat. */
export async function refreshCustomerInfo(): Promise<void> {
  if (!sdkConfigured) return;
  try {
    const info = await Purchases.getCustomerInfo();
    applyCustomerInfo(info);
  } catch (err) {
    if (__DEV__) console.warn("[billing] getCustomerInfo failed:", err);
  }
}

/**
 * Initializes RevenueCat once per app session, links Supabase `auth.uid()`,
 * listens for real-time CustomerInfo updates, and loads offerings + costume prices.
 * Safe to call multiple times.
 */
export function startBilling(): void {
  if (started) return;
  started = true;

  void hydrateLocalCaches();

  // Keep RevenueCat user ID synced whenever Supabase auth state changes.
  subscribeAccount(() => {
    void syncAccountIdentityWithRevenueCat();
  });

  if (Platform.OS === "web") {
    setState({ status: "unconfigured", configured: false });
    return;
  }

  if (!MONETIZATION_ENABLED) {
    // Free build: no store connection at all. Owned costumes still come from the
    // local cache and the read-only Supabase mirror (see syncAccountIdentityWithRevenueCat).
    setState({ status: "unconfigured", configured: false });
    void syncAccountIdentityWithRevenueCat();
    return;
  }

  const apiKey = getApiKey();
  if (!apiKey) {
    if (__DEV__) {
      console.info(
        "[billing] RevenueCat API key not set; billing running in unconfigured preview mode.",
      );
    }
    setState({ status: "unconfigured", configured: false });
    void syncAccountIdentityWithRevenueCat();
    return;
  }

  setState({ status: "loading", configured: true });

  try {
    void Purchases.setLogLevel(LOG_LEVEL.WARN).catch(() => {});
    const account = getAccount();
    const initialUserId =
      account.status === "signedIn" && account.userId ? account.userId : undefined;
    Purchases.configure({
      apiKey,
      ...(initialUserId ? { appUserID: initialUserId } : {}),
    });
    sdkConfigured = true;
    if (initialUserId) syncedUserId = initialUserId;

    Purchases.addCustomerInfoUpdateListener((info) => {
      applyCustomerInfo(info);
    });

    // Refresh entitlements when returning from Google Play / App Store management or redeem flows.
    AppState.addEventListener("change", (next) => {
      if (next !== "active" || !sdkConfigured) return;
      const now = Date.now();
      if (now - lastForegroundRefreshMs < FOREGROUND_REFRESH_COOLDOWN_MS) return;
      lastForegroundRefreshMs = now;
      void refreshCustomerInfo();
    });

    void (async () => {
      await syncAccountIdentityWithRevenueCat();
      await Promise.all([refreshCustomerInfo(), refreshBillingCatalog()]);
      if (state.status === "loading") {
        setState({ status: "ready" });
      }
    })();
  } catch (err) {
    sdkConfigured = false;
    if (__DEV__) {
      console.warn("[billing] RevenueCat native SDK unavailable in this build:", err);
    }
    setState({ status: "unavailable", configured: false });
  }
}

// ─── Offering & pricing resolution helpers ──────────────────────────────────

function findPackageByPlan(
  offering: PurchasesOffering | null | undefined,
  plan: LuarlyPlusPlanId,
): PurchasesPackage | null {
  if (!offering) return null;
  if (plan === "monthly" && offering.monthly) return offering.monthly;
  if (plan === "annual" && offering.annual) return offering.annual;
  const targetType = plan === "monthly" ? PACKAGE_TYPE.MONTHLY : PACKAGE_TYPE.ANNUAL;
  const byType = offering.availablePackages.find((pkg) => pkg.packageType === targetType);
  if (byType) return byType;
  return (
    offering.availablePackages.find((pkg) =>
      inferPlanFromProductId(pkg.product.identifier) === plan,
    ) ?? null
  );
}

function findGoogleDdoOption(
  pkg: PurchasesPackage | null,
  offerMode: "promo" | "winback",
): SubscriptionOption | null {
  const options = pkg?.product.subscriptionOptions;
  if (!options || options.length === 0) return null;
  const targetOfferId =
    offerMode === "promo"
      ? LUARLY_PLUS_SUBSCRIPTION.offerIds.promo50FirstMonth
      : LUARLY_PLUS_SUBSCRIPTION.offerIds.winback50Month;
  const keywords = offerMode === "promo" ? ["promo", "launch", "campus"] : ["winback", "win-back"];

  // 1. Exact offer ID match (`monthly:promo-50-first-month` or tag match)
  const exact = options.find(
    (opt) =>
      opt.id.toLowerCase().endsWith(`:${targetOfferId}`) ||
      opt.tags.some((tag) => tag.toLowerCase() === targetOfferId),
  );
  if (exact) return exact;

  // 2. Tag / offer ID keyword match with a discounted intro pricing phase
  return (
    options.find(
      (opt) =>
        !opt.isBasePlan &&
        Boolean(opt.introPhase) &&
        (keywords.some((kw) => opt.id.toLowerCase().includes(kw)) ||
          opt.tags.some((tag) => keywords.some((kw) => tag.toLowerCase().includes(kw)))),
    ) ?? null
  );
}

function trialDaysFromPeriod(unit: string | undefined, value: number | undefined): number | null {
  if (!unit || !value || value <= 0) return null;
  const upper = unit.toUpperCase();
  if (upper === "DAY") return value;
  if (upper === "WEEK") return value * 7;
  if (upper === "MONTH") return value * 30;
  return null;
}

/**
 * Resolves live localized pricing, trial eligibility, and promo/win-back
 * Developer-Determined Offer details for Monthly or Annual Luarly+.
 */
export function resolvePlanDisplay(
  billingState: BillingState,
  plan: LuarlyPlusPlanId,
  offerMode: LuarlyPlusOfferMode,
): PlanDisplayInfo {
  const offerings = billingState.offerings;
  const defaultOffering =
    offerings?.all[LUARLY_PLUS_SUBSCRIPTION.offerings.default] ?? offerings?.current ?? null;
  const specialOffering =
    offerMode === "promo"
      ? offerings?.all[LUARLY_PLUS_SUBSCRIPTION.offerings.promo] ?? null
      : offerMode === "winback"
        ? offerings?.all[LUARLY_PLUS_SUBSCRIPTION.offerings.winback] ?? null
        : null;

  const defaultPkg = findPackageByPlan(defaultOffering, plan);
  const specialPkg = plan === "monthly" ? findPackageByPlan(specialOffering, "monthly") : null;
  const activePkg = specialPkg ?? defaultPkg;

  // Check for Google Play DDO option when promo/winback applies to monthly.
  const ddoOption =
    plan === "monthly" && (offerMode === "promo" || offerMode === "winback")
      ? specialPkg?.product.defaultOption ?? findGoogleDdoOption(defaultPkg, offerMode)
      : null;

  if (activePkg) {
    const product = activePkg.product;
    const fullPriceString =
      ddoOption?.fullPricePhase?.price.formatted ??
      product.defaultOption?.fullPricePhase?.price.formatted ??
      product.priceString;
    const priceNum = product.price;

    let hasFreeTrial = false;
    let trialDays: number | null = null;
    let discountedPriceString: string | null = null;

    if (offerMode === "standard") {
      const freePhase = product.defaultOption?.freePhase;
      if (freePhase) {
        hasFreeTrial = true;
        trialDays =
          trialDaysFromPeriod(freePhase.billingPeriod.unit, freePhase.billingPeriod.value) ??
          LUARLY_PLUS_FALLBACK_PRICING.trialDays;
      } else if (product.introPrice && product.introPrice.price === 0) {
        hasFreeTrial = true;
        trialDays =
          trialDaysFromPeriod(product.introPrice.periodUnit, product.introPrice.periodNumberOfUnits) ??
          LUARLY_PLUS_FALLBACK_PRICING.trialDays;
      }
    } else if (plan === "monthly") {
      if (ddoOption?.introPhase) {
        discountedPriceString = ddoOption.introPhase.price.formatted;
      } else if (specialPkg?.product.introPrice && specialPkg.product.introPrice.price > 0) {
        discountedPriceString = specialPkg.product.introPrice.priceString;
      }
    }

    return {
      planId: plan,
      priceString: fullPriceString,
      price: Number.isFinite(priceNum) ? priceNum : null,
      monthlyEquivalentString: plan === "annual" ? product.pricePerMonthString : null,
      hasFreeTrial,
      trialDays,
      discountedPriceString,
      storeLoaded: true,
      rcPackage: specialPkg ?? defaultPkg,
      subscriptionOption: ddoOption,
    };
  }

  // Fallback display before store products load (or in unconfigured dev preview).
  const isDiscountedMonthly = plan === "monthly" && (offerMode === "promo" || offerMode === "winback");
  return {
    planId: plan,
    priceString:
      plan === "annual"
        ? LUARLY_PLUS_FALLBACK_PRICING.annualPrice
        : LUARLY_PLUS_FALLBACK_PRICING.monthlyPrice,
    price: plan === "annual" ? 39.99 : 4.99,
    monthlyEquivalentString:
      plan === "annual" ? LUARLY_PLUS_FALLBACK_PRICING.annualPerMonthPrice : null,
    hasFreeTrial: offerMode === "standard" && !billingState.everSubscribed,
    trialDays: offerMode === "standard" && !billingState.everSubscribed
      ? LUARLY_PLUS_FALLBACK_PRICING.trialDays
      : null,
    discountedPriceString: isDiscountedMonthly
      ? LUARLY_PLUS_FALLBACK_PRICING.halfOffFirstMonthPrice
      : null,
    storeLoaded: false,
    rcPackage: null,
    subscriptionOption: null,
  };
}

function mapPurchaseError(error: unknown): { code: BillingErrorCode; cancelled?: boolean } {
  if (isPurchasesError(error)) {
    if (error.userCancelled || error.code === PURCHASES_ERROR_CODE.PURCHASE_CANCELLED_ERROR) {
      return { code: "cancelled", cancelled: true };
    }
    switch (error.code) {
      case PURCHASES_ERROR_CODE.NETWORK_ERROR:
      case PURCHASES_ERROR_CODE.OFFLINE_CONNECTION_ERROR:
        return { code: "network" };
      case PURCHASES_ERROR_CODE.PRODUCT_ALREADY_PURCHASED_ERROR:
        return { code: "alreadyOwned" };
      case PURCHASES_ERROR_CODE.PAYMENT_PENDING_ERROR:
        return { code: "paymentPending" };
      case PURCHASES_ERROR_CODE.PRODUCT_NOT_AVAILABLE_FOR_PURCHASE_ERROR:
      case PURCHASES_ERROR_CODE.STORE_PROBLEM_ERROR:
        return { code: "productUnavailable" };
      case PURCHASES_ERROR_CODE.PURCHASE_NOT_ALLOWED_ERROR:
        return { code: "unavailable" };
      default:
        return { code: "unknown" };
    }
  }
  return { code: "unknown" };
}

// ─── Purchase, restore, promo & management actions ──────────────────────────

/** Launches Google Play / App Store subscription checkout for Luarly+. */
export async function purchaseLuarlyPlus(
  plan: LuarlyPlusPlanId,
  offerMode: LuarlyPlusOfferMode,
): Promise<BillingActionResult> {
  if (!sdkConfigured) {
    return {
      ok: false,
      error: state.status === "unavailable" ? "unavailable" : "unconfigured",
    };
  }

  if (!state.offerings) {
    await refreshBillingCatalog();
  }

  const resolved = resolvePlanDisplay(state, plan, offerMode);

  try {
    // For promo/win-back offers on monthly, never silently charge full price if the
    // discounted Google Play DDO or dedicated RevenueCat offering isn't configured yet.
    if (plan === "monthly" && (offerMode === "promo" || offerMode === "winback")) {
      const dedicatedOffering =
        offerMode === "promo"
          ? state.offerings?.all[LUARLY_PLUS_SUBSCRIPTION.offerings.promo]
          : state.offerings?.all[LUARLY_PLUS_SUBSCRIPTION.offerings.winback];
      const dedicatedPkg = findPackageByPlan(dedicatedOffering, "monthly");

      if (dedicatedPkg) {
        const result = await Purchases.purchasePackage(dedicatedPkg);
        applyCustomerInfo(result.customerInfo);
        return { ok: true, isPlus: state.isPlus, ownedCostumes: state.ownedCostumes };
      }

      if (Platform.OS === "android" && resolved.subscriptionOption) {
        const result = await Purchases.purchaseSubscriptionOption(resolved.subscriptionOption);
        applyCustomerInfo(result.customerInfo);
        return { ok: true, isPlus: state.isPlus, ownedCostumes: state.ownedCostumes };
      }

      return { ok: false, error: "offerUnavailable" };
    }

    if (!resolved.rcPackage) {
      return { ok: false, error: "productUnavailable" };
    }

    const result = await Purchases.purchasePackage(resolved.rcPackage);
    applyCustomerInfo(result.customerInfo);
    return { ok: true, isPlus: state.isPlus, ownedCostumes: state.ownedCostumes };
  } catch (error) {
    const mapped = mapPurchaseError(error);
    if (mapped.code === "alreadyOwned") {
      await refreshCustomerInfo();
      if (state.liveIsPlus) {
        return { ok: true, isPlus: state.isPlus, ownedCostumes: state.ownedCostumes };
      }
    }
    return { ok: false, error: mapped.code, cancelled: mapped.cancelled };
  }
}

/** Launches Google Play / App Store one-time non-consumable checkout for a Costume Shop skin. */
export async function purchaseCostume(costumeId: ShopCostumeId): Promise<BillingActionResult> {
  if (!sdkConfigured) {
    return {
      ok: false,
      error: state.status === "unavailable" ? "unavailable" : "unconfigured",
    };
  }

  let product = state.costumeProducts[costumeId];
  if (!product) {
    try {
      const productId = COSTUME_PRODUCT_IDS[costumeId];
      const fetched = await Purchases.getProducts([productId], PRODUCT_CATEGORY.NON_SUBSCRIPTION);
      product = fetched.find((p) => costumeIdFromProductId(p.identifier) === costumeId);
      if (product) {
        setState({ costumeProducts: { ...state.costumeProducts, [costumeId]: product } });
      }
    } catch {
      // Handled below as productUnavailable
    }
  }

  if (!product) {
    return { ok: false, error: "productUnavailable" };
  }

  try {
    const result = await Purchases.purchaseStoreProduct(product);
    applyCustomerInfo(result.customerInfo);
    grantPurchasedCostume(costumeId);
    return { ok: true, isPlus: state.isPlus, ownedCostumes: state.ownedCostumes };
  } catch (error) {
    const mapped = mapPurchaseError(error);
    if (mapped.code === "alreadyOwned") {
      // User already owns this non-consumable on Google Play / App Store: restore it cleanly.
      const restored = await restorePurchases();
      if (restored.ok && restored.ownedCostumes.includes(costumeId)) {
        grantPurchasedCostume(costumeId);
        return { ok: true, isPlus: restored.isPlus, ownedCostumes: restored.ownedCostumes };
      }
    }
    return { ok: false, error: mapped.code, cancelled: mapped.cancelled };
  }
}

/**
 * Restores both Lua+ subscriptions and one-time Costume Shop purchases.
 * Paid Costume Shop purchases always restore on Free accounts too.
 */
export async function restorePurchases(): Promise<RestorePurchasesResult> {
  if (!sdkConfigured) {
    return {
      ok: false,
      error: state.status === "unavailable" ? "unavailable" : "unconfigured",
    };
  }

  try {
    const info = await Purchases.restorePurchases();
    applyCustomerInfo(info);
    const owned = extractOwnedCostumesFromCustomerInfo(info);
    const isPlus = Boolean(info.entitlements.active[LUARLY_PLUS_ENTITLEMENT_ID]?.isActive);
    return {
      ok: true,
      isPlus,
      ownedCostumes: owned,
      foundAny: isPlus || owned.length > 0,
    };
  } catch (error) {
    const mapped = mapPurchaseError(error);
    return { ok: false, error: mapped.code };
  }
}

/** Validates a Launch / Campus / Creator promo code via Supabase RPC to unlock the $2.50 offer. */
export async function applyPromoCode(rawCode: string): Promise<PromoCodeResult> {
  const normalized = rawCode.replace(/\s+/g, "").toUpperCase();
  if (!normalized) return { ok: false, error: "empty" };
  if (!supabase) return { ok: false, error: "notConfigured" };

  try {
    const { data, error } = await supabase.rpc("validate_promo_code", { p_code: normalized });
    if (error) {
      return {
        ok: false,
        error: /network|fetch/i.test(error.message ?? "") ? "network" : "invalid",
      };
    }
    const row = Array.isArray(data) ? data[0] : data;
    if (!row || row.valid !== true) {
      return { ok: false, error: "invalid" };
    }
    const offerMode: "promo" | "winback" =
      row.offer_key === LUARLY_PLUS_SUBSCRIPTION.offerings.winback ? "winback" : "promo";
    const code = typeof row.normalized_code === "string" ? row.normalized_code : normalized;
    setState({ appliedPromoCode: code, appliedPromoMode: offerMode });
    return { ok: true, code, offerMode };
  } catch {
    return { ok: false, error: "network" };
  }
}

export function clearAppliedPromoCode(): void {
  if (state.appliedPromoCode || state.appliedPromoMode) {
    setState({ appliedPromoCode: null, appliedPromoMode: null });
  }
}

/** Opens Google Play's promo-code redemption page (Android) or Apple's offer-code sheet (iOS). */
export async function openStorePromoRedemption(code?: string): Promise<boolean> {
  try {
    if (Platform.OS === "ios" && sdkConfigured) {
      await Purchases.presentCodeRedemptionSheet();
      return true;
    }
    const url = STORE_URLS.androidRedeemCode(code);
    await Linking.openURL(url);
    return true;
  } catch {
    return false;
  }
}

/** Opens the platform's official subscription management page (Google Play / App Store). */
export async function openManageSubscription(): Promise<void> {
  const url =
    state.managementUrl ??
    (Platform.OS === "ios"
      ? STORE_URLS.iosManageSubscriptions
      : STORE_URLS.androidManageSubscriptions);
  try {
    await Linking.openURL(url);
  } catch {
    // Ignore if no handler exists on emulator.
  }
}

/** Tracks a non-subscriber dismissing the paywall so 30-day win-back eligibility can activate. */
export function recordPaywallDismissed(): void {
  if (state.liveIsPlus) return;
  funnelMeta = {
    ...funnelMeta,
    paywallDismissCount: funnelMeta.paywallDismissCount + 1,
    lastPaywallDismissAtMs: Date.now(),
  };
  persistFunnelMeta();
  setState({});
}

/** Dev-only toggle for previewing Lua+ UI states locally before Play Console Closed Test is live. */
export function setDevPreviewPlus(enabled: boolean | null): void {
  if (!ALLOW_DEV_BILLING_PREVIEW) return;
  setState({ devPreviewPlus: enabled });
}

// ─── React hooks & selectors ────────────────────────────────────────────────

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getBillingState(): BillingState {
  return state;
}

export function useBilling(): BillingState {
  return useSyncExternalStore(subscribe, getBillingState);
}

export function useIsPlus(): boolean {
  return useSyncExternalStore(subscribe, () => state.isPlus);
}
