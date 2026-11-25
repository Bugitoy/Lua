// Walking route between two points, from the Google Routes API.
//
// POST { origin: { latitude, longitude }, destination: { latitude, longitude } }
// → 200 { distanceMeters, durationSeconds, path: [{ latitude, longitude }, …] }
// → 400 bad input or a trip too short/too long to walk
// → 404 no walking route
// → 429 rate limited (includes Retry-After header)
// → 502 Google failed
//
// Security & billing protection:
// - The Google key lives in the GOOGLE_ROUTES_API_KEY secret and never reaches the app.
// - Signed-in callers (verified Supabase JWT) get dedicated per-user hourly & daily
//   quotas (so users sharing campus Wi-Fi NAT don't collide).
// - Guest/anonymous callers get stricter hashed-IP quotas plus a global anonymous
//   hourly circuit breaker so leaked anon-key traffic cannot spike Google billing.
// - Enforced persistently via `public.consume_walking_route_quota` (with an
//   in-memory fallback if the migration has not been pushed yet).

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

const ROUTES_URL = "https://routes.googleapis.com/directions/v2:computeRoutes";
/** Shorter than this needs no routing call; the app draws a straight line. */
const MIN_TRIP_METERS = 20;
/** Longer than this as the crow flies isn't a walk; refusing it caps misuse. */
const MAX_TRIP_METERS = 50_000;
const MAX_BODY_BYTES = 4096;

// Rate-limit tiers (persistent across edge isolates when DB RPC is available)
const USER_HOURLY_LIMIT = 30;
const USER_DAILY_LIMIT = 120;
const ANON_IP_HOURLY_LIMIT = 12;
const ANON_GLOBAL_HOURLY_LIMIT = 500;
const BURST_WINDOW_MS = 30_000;
const BURST_LIMIT = 6;

const HOUR_SECONDS = 60 * 60;
const DAY_SECONDS = 24 * 60 * 60;

type Point = { latitude: number; longitude: number };
type RateCheck = { allowed: boolean; retryAfterSeconds: number };

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json", ...(extraHeaders ?? {}) },
  });
}

function asPoint(raw: unknown): Point | null {
  if (!raw || typeof raw !== "object") return null;
  const { latitude, longitude } = raw as Record<string, unknown>;
  if (typeof latitude !== "number" || typeof longitude !== "number") return null;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return { latitude, longitude };
}

function haversineMeters(a: Point, b: Point): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Google's encoded polyline format → points. */
function decodePolyline(encoded: string): Point[] {
  const points: Point[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  while (index < encoded.length) {
    for (const axis of [0, 1]) {
      let result = 0;
      let shift = 0;
      let byte: number;
      do {
        byte = encoded.charCodeAt(index++) - 63;
        result |= (byte & 0x1f) << shift;
        shift += 5;
      } while (byte >= 0x20 && index < encoded.length);
      const delta = result & 1 ? ~(result >> 1) : result >> 1;
      if (axis === 0) lat += delta;
      else lng += delta;
    }
    points.push({ latitude: lat / 1e5, longitude: lng / 1e5 });
  }
  return points;
}

const toLatLng = (p: Point) => ({
  location: { latLng: { latitude: p.latitude, longitude: p.longitude } },
});

// ─── Rate limiting ───────────────────────────────────────────────────────────

const memoryBuckets = new Map<string, { resetAtMs: number; count: number }>();
let warnedMissingRpc = false;

function checkMemoryBucket(bucketKey: string, windowMs: number, maxRequests: number): RateCheck {
  const now = Date.now();
  // Prevent unbounded growth in long-lived isolates.
  if (memoryBuckets.size > 2000) {
    for (const [k, entry] of memoryBuckets) {
      if (entry.resetAtMs <= now) memoryBuckets.delete(k);
    }
  }
  const existing = memoryBuckets.get(bucketKey);
  if (!existing || existing.resetAtMs <= now) {
    memoryBuckets.set(bucketKey, { resetAtMs: now + windowMs, count: 1 });
    return { allowed: true, retryAfterSeconds: 0 };
  }
  existing.count += 1;
  if (existing.count <= maxRequests) {
    return { allowed: true, retryAfterSeconds: 0 };
  }
  return {
    allowed: false,
    retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAtMs - now) / 1000)),
  };
}

async function checkPersistentBucket(
  admin: SupabaseClient | null,
  bucketKey: string,
  windowSeconds: number,
  maxRequests: number,
): Promise<RateCheck> {
  if (!admin) {
    return checkMemoryBucket(`mem:${bucketKey}`, windowSeconds * 1000, maxRequests);
  }
  try {
    const { data, error } = await admin.rpc("consume_walking_route_quota", {
      p_bucket: bucketKey,
      p_window_seconds: windowSeconds,
      p_max_requests: maxRequests,
    });
    if (error || !Array.isArray(data) || data.length === 0) {
      if (!warnedMissingRpc) {
        warnedMissingRpc = true;
        console.warn("walking-route: falling back to in-memory rate limit", error?.message ?? "");
      }
      return checkMemoryBucket(`mem:${bucketKey}`, windowSeconds * 1000, maxRequests);
    }
    const row = data[0] as { allowed?: boolean; retry_after_seconds?: number };
    return {
      allowed: row.allowed === true,
      retryAfterSeconds:
        typeof row.retry_after_seconds === "number" && row.retry_after_seconds > 0
          ? row.retry_after_seconds
          : 60,
    };
  } catch {
    return checkMemoryBucket(`mem:${bucketKey}`, windowSeconds * 1000, maxRequests);
  }
}

function extractClientIp(req: Request): string {
  const cf = req.headers.get("cf-connecting-ip")?.trim();
  if (cf) return cf;
  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "unknown";
}

async function hashKey(raw: string): Promise<string> {
  const bytes = new TextEncoder().encode(raw);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .slice(0, 12)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Resolves the authenticated Supabase user ID when a real user JWT was sent. */
async function resolveUserId(req: Request, admin: SupabaseClient | null): Promise<string | null> {
  if (!admin) return null;
  const authHeader = req.headers.get("Authorization") ?? "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")?.trim();
  if (anonKey && token === anonKey) return null;
  // Also skip legacy anon JWTs (role = "anon") without an extra network roundtrip.
  try {
    const parts = token.split(".");
    if (parts.length === 3) {
      const payload = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/"))) as {
        role?: string;
        sub?: string;
      };
      if (payload.role === "anon" || !payload.sub) return null;
    }
  } catch {
    return null;
  }
  try {
    const { data, error } = await admin.auth.getUser(token);
    return !error && data.user ? data.user.id : null;
  } catch {
    return null;
  }
}

// ─── Handler ─────────────────────────────────────────────────────────────────

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const contentLength = Number.parseInt(req.headers.get("content-length") ?? "0", 10);
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return json({ error: "payload_too_large" }, 413);
  }

  let rawText: string;
  try {
    rawText = await req.text();
  } catch {
    return json({ error: "bad_json" }, 400);
  }
  if (rawText.length > MAX_BODY_BYTES) return json({ error: "payload_too_large" }, 413);

  let body: Record<string, unknown>;
  try {
    body = JSON.parse(rawText);
  } catch {
    return json({ error: "bad_json" }, 400);
  }

  const origin = asPoint(body.origin);
  const destination = asPoint(body.destination);
  if (!origin || !destination) return json({ error: "bad_points" }, 400);
  const straightLineMeters = haversineMeters(origin, destination);
  if (straightLineMeters < MIN_TRIP_METERS) return json({ error: "too_close" }, 400);
  if (straightLineMeters > MAX_TRIP_METERS) return json({ error: "too_far" }, 400);

  const key = Deno.env.get("GOOGLE_ROUTES_API_KEY");
  if (!key) return json({ error: "not_configured" }, 500);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const admin =
    supabaseUrl && serviceKey
      ? createClient(supabaseUrl, serviceKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        })
      : null;

  const userId = await resolveUserId(req, admin);

  if (userId) {
    const burst = checkMemoryBucket(`burst:u:${userId}`, BURST_WINDOW_MS, BURST_LIMIT);
    if (!burst.allowed) {
      return json({ error: "rate_limited" }, 429, { "Retry-After": String(burst.retryAfterSeconds) });
    }
    const hourly = await checkPersistentBucket(admin, `u:${userId}:h`, HOUR_SECONDS, USER_HOURLY_LIMIT);
    if (!hourly.allowed) {
      return json({ error: "rate_limited" }, 429, { "Retry-After": String(hourly.retryAfterSeconds) });
    }
    const daily = await checkPersistentBucket(admin, `u:${userId}:d`, DAY_SECONDS, USER_DAILY_LIMIT);
    if (!daily.allowed) {
      return json({ error: "rate_limited" }, 429, { "Retry-After": String(daily.retryAfterSeconds) });
    }
  } else {
    const ipHash = await hashKey(extractClientIp(req));
    const burst = checkMemoryBucket(`burst:ip:${ipHash}`, BURST_WINDOW_MS, BURST_LIMIT);
    if (!burst.allowed) {
      return json({ error: "rate_limited" }, 429, { "Retry-After": String(burst.retryAfterSeconds) });
    }
    const globalAnon = await checkPersistentBucket(
      admin,
      "anon:global:h",
      HOUR_SECONDS,
      ANON_GLOBAL_HOURLY_LIMIT,
    );
    if (!globalAnon.allowed) {
      return json({ error: "rate_limited" }, 429, {
        "Retry-After": String(globalAnon.retryAfterSeconds),
      });
    }
    const ipHourly = await checkPersistentBucket(
      admin,
      `ip:${ipHash}:h`,
      HOUR_SECONDS,
      ANON_IP_HOURLY_LIMIT,
    );
    if (!ipHourly.allowed) {
      return json({ error: "rate_limited" }, 429, { "Retry-After": String(ipHourly.retryAfterSeconds) });
    }
  }

  let res: Response;
  try {
    res = await fetch(ROUTES_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask": "routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline",
      },
      body: JSON.stringify({
        origin: toLatLng(origin),
        destination: toLatLng(destination),
        travelMode: "WALK",
      }),
    });
  } catch {
    return json({ error: "google_unreachable" }, 502);
  }
  if (!res.ok) {
    // Log Google's reason for the function logs; the app only needs to know it failed.
    console.error("routes api", res.status, await res.text().catch(() => ""));
    return json({ error: "google_error", status: res.status }, 502);
  }

  const data = (await res.json()) as {
    routes?: { distanceMeters?: number; duration?: string; polyline?: { encodedPolyline?: string } }[];
  };
  const route = data.routes?.[0];
  const encoded = route?.polyline?.encodedPolyline;
  if (!route || !encoded) return json({ error: "no_route" }, 404);

  return json({
    distanceMeters: route.distanceMeters ?? 0,
    // Google sends durations like "754s".
    durationSeconds: Number.parseInt(route.duration ?? "0", 10) || 0,
    path: decodePolyline(encoded),
  });
});
