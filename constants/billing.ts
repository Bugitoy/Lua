import type { ShopCostumeId } from "@/constants/luaSprites";

/**
 * Canonical Google Play, Apple App Store, and RevenueCat identifiers for Luarly.
 *
 * Keeping all product, base-plan, offer, offering, and entitlement IDs here ensures
 * the mobile app, Supabase entitlements mirror, and Play Console / RevenueCat
 * dashboards stay strictly aligned.
 */

export const ANDROID_PACKAGE_ID = "com.luarly.app";

/** RevenueCat entitlement identifier that unlocks Luarly+ features. */
export const LUARLY_PLUS_ENTITLEMENT_ID = "luarly_plus" as const;

/** Subscription product / base-plan / offer IDs configured in Google Play Console & RevenueCat. */
export const LUARLY_PLUS_SUBSCRIPTION = {
  /** Google Play subscription ID (contains `monthly` and `annual` base plans). */
  androidSubscriptionId: "luarly_plus",
  /** Google Play base plan IDs (RevenueCat sees `luarly_plus:monthly` and `luarly_plus:annual`). */
  androidBasePlans: {
    monthly: "monthly",
    annual: "annual",
  },
  /** Optional App Store Connect subscription product IDs for future iOS builds. */
  iosProductIds: {
    monthly: "luarly_plus_monthly",
    annual: "luarly_plus_annual",
  },
  /** Google Play offer IDs / tags for intro, promo, and win-back offers. */
  offerIds: {
    /** Default 7-day free trial intro offer on monthly & annual base plans. */
    freeTrial7d: "trial-7d",
    /** 50% off first month ($2.50) Developer-Determined Offer for launch/campus/creator promos. */
    promo50FirstMonth: "promo-50-first-month",
    /** 50% off next month ($2.50) Developer-Determined Offer for canceled/dismissed win-back. */
    winback50Month: "winback-50-month",
  },
  /** RevenueCat Offering identifiers (supports either dedicated Offerings or DDO offer tags). */
  offerings: {
    default: "default",
    promo: "promo_50_first_month",
    winback: "winback_50_month",
  },
} as const;

export type LuarlyPlusPlanId = "monthly" | "annual";
export type LuarlyPlusOfferMode = "standard" | "promo" | "winback";

/**
 * Fallback US pricing copy shown ONLY before store metadata finishes loading
 * (or in dev preview when no RevenueCat API key is configured). Live localized
 * `priceString` values from Google Play / App Store always take precedence.
 */
export const LUARLY_PLUS_FALLBACK_PRICING = {
  monthlyPrice: "$4.99",
  annualPrice: "$39.99",
  annualPerMonthPrice: "$3.33",
  annualSavingsPercent: 33,
  halfOffFirstMonthPrice: "$2.50",
  trialDays: 7,
} as const;

export type CostumeProductId = `costume_${ShopCostumeId}`;

export const COSTUME_PRODUCT_IDS: Record<ShopCostumeId, CostumeProductId> = {
  soldier: "costume_soldier",
  samurai: "costume_samurai",
  office: "costume_office",
  ninja: "costume_ninja",
  spy: "costume_spy",
  student: "costume_student",
  astronaut: "costume_astronaut",
  knight: "costume_knight",
  pirate: "costume_pirate",
  chef: "costume_chef",
  firefighter: "costume_firefighter",
  doctor: "costume_doctor",
  cowboy: "costume_cowboy",
  robot: "costume_robot",
  viking: "costume_viking",
  hero: "costume_hero",
};

export const ALL_COSTUME_PRODUCT_IDS: CostumeProductId[] = Object.values(COSTUME_PRODUCT_IDS);

const PRODUCT_TO_COSTUME: Record<string, ShopCostumeId> = Object.fromEntries(
  (Object.entries(COSTUME_PRODUCT_IDS) as [ShopCostumeId, CostumeProductId][]).map(
    ([costumeId, productId]) => [productId, costumeId],
  ),
);

/** Resolves a Google Play / App Store / RevenueCat product ID back to a local ShopCostumeId. */
export function costumeIdFromProductId(productId: string): ShopCostumeId | null {
  if (!productId) return null;
  const direct = PRODUCT_TO_COSTUME[productId];
  if (direct) return direct;
  // Strip any optional store suffix (e.g., ":baseplan" or bundle prefix) defensively.
  const base = productId.split(":")[0];
  return PRODUCT_TO_COSTUME[base] ?? null;
}

/** Platform subscription management & code redemption URLs. */
export const STORE_URLS = {
  androidManageSubscriptions: `https://play.google.com/store/account/subscriptions?package=${ANDROID_PACKAGE_ID}`,
  iosManageSubscriptions: "https://apps.apple.com/account/subscriptions",
  androidRedeemCode: (code?: string) =>
    code && code.trim().length > 0
      ? `https://play.google.com/redeem?code=${encodeURIComponent(code.trim())}`
      : "https://play.google.com/redeem",
} as const;
