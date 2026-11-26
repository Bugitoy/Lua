// RevenueCat webhook receiver for Luarly.
//
// Configure in RevenueCat Dashboard → Project → Integrations → Webhooks:
//   URL: https://<project-ref>.supabase.co/functions/v1/revenuecat-webhook
//   Authorization header: Bearer <your-secret>
// And set the matching secret in Supabase:
//   npx supabase secrets set REVENUECAT_WEBHOOK_AUTH_HEADER="Bearer <your-secret>"
//
// Responsibilities:
// - Verifies the shared Authorization header using constant-time comparison.
// - Resolves the Supabase auth user UUID from app_user_id / original_app_user_id / aliases.
// - Updates `public.user_entitlements` for Lua+ subscription lifecycle events and
//   one-time Costume Shop purchases (`costume_*`).
// - A DB trigger automatically keeps `public.profiles.is_plus` in sync.

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

const LUARLY_PLUS_ENTITLEMENT_ID = "luarly_plus";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const COSTUME_IDS = new Set([
  "soldier",
  "samurai",
  "office",
  "ninja",
  "spy",
  "student",
  "astronaut",
  "knight",
  "pirate",
  "chef",
  "firefighter",
  "doctor",
  "cowboy",
  "robot",
  "viking",
  "hero",
]);

const ACTIVE_SUB_EVENTS = new Set([
  "INITIAL_PURCHASE",
  "RENEWAL",
  "PRODUCT_CHANGE",
  "UNCANCELLATION",
  "SUBSCRIPTION_EXTENDED",
  "TEMPORARY_ENTITLEMENT_GRANT",
]);

const RETAIN_UNTIL_EXPIRY_EVENTS = new Set([
  "CANCELLATION",
  "BILLING_ISSUE",
  "SUBSCRIPTION_PAUSED",
]);

type RevenueCatEvent = {
  id?: string;
  type?: string;
  app_user_id?: string | null;
  original_app_user_id?: string | null;
  aliases?: string[] | null;
  transferred_from?: string[] | null;
  transferred_to?: string[] | null;
  entitlement_id?: string | null;
  entitlement_ids?: string[] | null;
  product_id?: string | null;
  store?: string | null;
  period_type?: string | null;
  event_timestamp_ms?: number | null;
  expiration_at_ms?: number | null;
  cancel_reason?: string | null;
};

type WebhookPayload = {
  api_version?: string;
  event?: RevenueCatEvent;
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  const maxLen = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

function verifyAuthHeader(req: Request): boolean {
  const expected = (Deno.env.get("REVENUECAT_WEBHOOK_AUTH_HEADER") ?? "").trim();
  if (!expected) return false;
  const received = (req.headers.get("Authorization") ?? "").trim();
  if (!received) return false;
  if (timingSafeEqual(received, expected)) return true;
  // Also accept bare secret if env var stored without "Bearer " prefix (or vice versa).
  const expectedBearer = expected.startsWith("Bearer ") ? expected : `Bearer ${expected}`;
  return timingSafeEqual(received, expectedBearer);
}

function toIsoOrNull(ms: number | null | undefined): string | null {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return null;
  return new Date(ms).toISOString();
}

function costumeIdFromProduct(productId: string | null | undefined): string | null {
  if (!productId) return null;
  const base = productId.split(":")[0].trim().toLowerCase();
  if (!base.startsWith("costume_")) return null;
  const id = base.slice("costume_".length);
  return COSTUME_IDS.has(id) ? id : null;
}

function isLuarlyPlusEvent(event: RevenueCatEvent): boolean {
  if (event.entitlement_id === LUARLY_PLUS_ENTITLEMENT_ID) return true;
  if (Array.isArray(event.entitlement_ids) && event.entitlement_ids.includes(LUARLY_PLUS_ENTITLEMENT_ID)) {
    return true;
  }
  const prod = (event.product_id ?? "").toLowerCase();
  return prod === "luarly_plus" || prod.startsWith("luarly_plus:") || prod.startsWith("luarly_plus_");
}

function extractCandidateUserIds(candidates: (string | null | undefined)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of candidates) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (UUID_RE.test(trimmed) && !seen.has(trimmed.toLowerCase())) {
      seen.add(trimmed.toLowerCase());
      out.push(trimmed);
    }
  }
  return out;
}

async function resolveExistingProfileId(
  admin: SupabaseClient,
  candidates: string[],
): Promise<string | null> {
  if (candidates.length === 0) return null;
  const { data, error } = await admin
    .from("profiles")
    .select("id")
    .in("id", candidates)
    .limit(1);
  if (error || !data || data.length === 0) return null;
  return data[0].id as string;
}

async function handleTransferEvent(admin: SupabaseClient, event: RevenueCatEvent): Promise<Response> {
  const fromIds = extractCandidateUserIds(event.transferred_from ?? []);
  const toIds = extractCandidateUserIds(event.transferred_to ?? []);
  const fromUser = await resolveExistingProfileId(admin, fromIds);
  const toUser = await resolveExistingProfileId(admin, toIds);

  if (!fromUser && !toUser) {
    return json({ ok: true, ignored: "transfer_no_known_users" });
  }

  let sourceRow: Record<string, unknown> | null = null;
  if (fromUser) {
    const { data } = await admin
      .from("user_entitlements")
      .select("*")
      .eq("user_id", fromUser)
      .maybeSingle();
    sourceRow = data;
    if (data) {
      await admin
        .from("user_entitlements")
        .update({
          is_plus: false,
          plus_will_renew: false,
          last_event_id: event.id ?? null,
          last_event_at: toIsoOrNull(event.event_timestamp_ms) ?? new Date().toISOString(),
        })
        .eq("user_id", fromUser);
    }
  }

  if (toUser && sourceRow) {
    const { data: targetRow } = await admin
      .from("user_entitlements")
      .select("owned_costumes")
      .eq("user_id", toUser)
      .maybeSingle();
    const mergedCostumes = Array.from(
      new Set([
        ...((targetRow?.owned_costumes as string[] | undefined) ?? []),
        ...((sourceRow.owned_costumes as string[] | undefined) ?? []),
      ]),
    );
    await admin.from("user_entitlements").upsert({
      user_id: toUser,
      is_plus: Boolean(sourceRow.is_plus),
      plus_product_id: (sourceRow.plus_product_id as string | null) ?? null,
      plus_store: (sourceRow.plus_store as string | null) ?? null,
      plus_period_type: (sourceRow.plus_period_type as string | null) ?? null,
      plus_will_renew: Boolean(sourceRow.plus_will_renew),
      plus_expires_at: (sourceRow.plus_expires_at as string | null) ?? null,
      plus_canceled_at: (sourceRow.plus_canceled_at as string | null) ?? null,
      ever_subscribed: Boolean(sourceRow.ever_subscribed) || Boolean(sourceRow.is_plus),
      owned_costumes: mergedCostumes,
      rc_app_user_id: toUser,
      last_event_id: event.id ?? null,
      last_event_at: toIsoOrNull(event.event_timestamp_ms) ?? new Date().toISOString(),
    });
  }

  return json({ ok: true, handled: "TRANSFER", fromUser, toUser });
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  if (!verifyAuthHeader(req)) {
    return json({ error: "unauthorized" }, 401);
  }

  let payload: WebhookPayload;
  try {
    payload = (await req.json()) as WebhookPayload;
  } catch {
    return json({ error: "bad_json" }, 400);
  }

  const event = payload.event;
  if (!event || typeof event.type !== "string") {
    return json({ error: "missing_event" }, 400);
  }

  if (event.type === "TEST") {
    return json({ ok: true, test: true });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) {
    return json({ error: "server_not_configured" }, 500);
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  if (event.type === "TRANSFER") {
    return handleTransferEvent(admin, event);
  }

  const candidates = extractCandidateUserIds([
    event.app_user_id,
    event.original_app_user_id,
    ...(Array.isArray(event.aliases) ? event.aliases : []),
  ]);
  const userId = await resolveExistingProfileId(admin, candidates);
  if (!userId) {
    // Return 200 so RevenueCat does not retry anonymous ($RCAnonymousID) events forever.
    return json({ ok: true, ignored: "no_matching_supabase_user" });
  }

  const { data: existing } = await admin
    .from("user_entitlements")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();

  // Deduplicate repeated deliveries of the same event ID.
  if (event.id && existing?.last_event_id === event.id) {
    return json({ ok: true, duplicate: true });
  }

  const eventAtIso = toIsoOrNull(event.event_timestamp_ms) ?? new Date().toISOString();
  const expiresAtIso = toIsoOrNull(event.expiration_at_ms);
  const nowMs = Date.now();
  const notYetExpired =
    typeof event.expiration_at_ms !== "number" || event.expiration_at_ms > nowMs;

  const currentCostumes: string[] = Array.isArray(existing?.owned_costumes)
    ? [...(existing.owned_costumes as string[])]
    : [];
  const purchasedCostume = costumeIdFromProduct(event.product_id);

  // Start from existing row so non-subscription purchases never clobber Lua+ status and vice versa.
  const next = {
    user_id: userId,
    is_plus: Boolean(existing?.is_plus),
    plus_product_id: (existing?.plus_product_id as string | null) ?? null,
    plus_store: (existing?.plus_store as string | null) ?? null,
    plus_period_type: (existing?.plus_period_type as string | null) ?? null,
    plus_will_renew: Boolean(existing?.plus_will_renew),
    plus_expires_at: (existing?.plus_expires_at as string | null) ?? null,
    plus_canceled_at: (existing?.plus_canceled_at as string | null) ?? null,
    ever_subscribed: Boolean(existing?.ever_subscribed),
    owned_costumes: currentCostumes,
    rc_app_user_id: event.app_user_id ?? userId,
    last_event_id: event.id ?? null,
    last_event_at: eventAtIso,
  };

  if (purchasedCostume && (event.type === "NON_RENEWING_PURCHASE" || event.type === "INITIAL_PURCHASE")) {
    if (!next.owned_costumes.includes(purchasedCostume)) {
      next.owned_costumes.push(purchasedCostume);
    }
  } else if (purchasedCostume && event.type === "CANCELLATION" && event.cancel_reason === "CUSTOMER_SUPPORT") {
    // Refunded one-time costume purchase.
    next.owned_costumes = next.owned_costumes.filter((id) => id !== purchasedCostume);
  }

  if (isLuarlyPlusEvent(event)) {
    if (ACTIVE_SUB_EVENTS.has(event.type)) {
      next.is_plus = notYetExpired;
      next.plus_product_id = event.product_id ?? next.plus_product_id;
      next.plus_store = event.store ?? next.plus_store;
      next.plus_period_type = event.period_type ?? next.plus_period_type;
      next.plus_will_renew = true;
      next.plus_expires_at = expiresAtIso ?? next.plus_expires_at;
      next.plus_canceled_at = null;
      next.ever_subscribed = true;
    } else if (RETAIN_UNTIL_EXPIRY_EVENTS.has(event.type)) {
      // Customer canceled or hit billing retry; access remains active until expiration_at_ms
      // unless refunded immediately (CUSTOMER_SUPPORT).
      const immediateRefund =
        event.type === "CANCELLATION" && event.cancel_reason === "CUSTOMER_SUPPORT";
      next.is_plus = immediateRefund ? false : notYetExpired;
      next.plus_product_id = event.product_id ?? next.plus_product_id;
      next.plus_store = event.store ?? next.plus_store;
      next.plus_will_renew = false;
      next.plus_expires_at = expiresAtIso ?? next.plus_expires_at;
      if (event.type === "CANCELLATION") {
        next.plus_canceled_at = eventAtIso;
      }
      next.ever_subscribed = true;
    } else if (event.type === "EXPIRATION") {
      next.is_plus = false;
      next.plus_will_renew = false;
      next.plus_expires_at = expiresAtIso ?? next.plus_expires_at;
      next.ever_subscribed = true;
    }
  }

  const { error: upsertError } = await admin.from("user_entitlements").upsert(next);
  if (upsertError) {
    console.error("revenuecat-webhook upsert failed:", upsertError.message);
    return json({ error: "db_error" }, 500);
  }

  return json({ ok: true, userId, type: event.type, isPlus: next.is_plus });
});
