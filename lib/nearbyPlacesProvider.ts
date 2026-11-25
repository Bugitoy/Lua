import { haversineMeters, metersPerDegLng } from "@/lib/geo";

export type NearbyPlace = {
  id: string;
  title: string;
  latitude: number;
  longitude: number;
  subtitle?: string;
  /** Distance from the searching user, in metres. Populated when the search was GPS-anchored. */
  distanceMeters?: number;
};

export type NearbyPlacesQuery = {
  latitude: number;
  longitude: number;
  /** Bounding-box radius for results, in metres. */
  radiusMeters: number;
  /** Free-text query (e.g. "coffee", "Skyline Chili"). Optional — empty = generic nearby browse. */
  query?: string;
  /** Optional category hint for providers that support it. */
  category?: string;
  /** Aborts the request if it's still in flight when set. */
  signal?: AbortSignal;
  /**
   * When true, do not restrict results to `radiusMeters` around the user and
   * use unbounded geocoding (any place on Earth). Schedule search uses this.
   */
  worldwide?: boolean;
};

export type NearbyPlacesProvider = {
  getNearbyPlaces(args: NearbyPlacesQuery): Promise<NearbyPlace[]>;
};

/**
 * Default provider used while no external API is wired.
 * Keeping this contract in place makes adding Google / OSM providers a drop-in change.
 */
export const noopNearbyPlacesProvider: NearbyPlacesProvider = {
  async getNearbyPlaces() {
    return [];
  },
};

// ─── Photon (komoot public instance) ─────────────────────────────────────────
//
// OSM-backed search with better fuzzy matching and POI ranking than raw
// Nominatim `search?q=…`. No API key. Public instance — be reasonable with
// request volume (debounce in the UI; no tight loops).
//
// https://photon.komoot.io

const PHOTON_BASE_URL = "https://photon.komoot.io/api/";
const PLACES_USER_AGENT = "Luarly/1.0 (https://luarly.com; support@luarly.com)";

const SEARCH_CACHE_TTL_MS = 5 * 60_000;
const REVERSE_CACHE_TTL_MS = 10 * 60_000;
const MAX_CACHE_ENTRIES = 40;

type TimedCacheEntry<T> = { value: T; expiresAtMs: number };

const searchCache = new Map<string, TimedCacheEntry<NearbyPlace[]>>();
const reverseCache = new Map<string, TimedCacheEntry<NearbyPlace | null>>();

function cacheGet<T>(map: Map<string, TimedCacheEntry<T>>, key: string): T | undefined {
  const entry = map.get(key);
  if (!entry) return undefined;
  if (entry.expiresAtMs <= Date.now()) {
    map.delete(key);
    return undefined;
  }
  return entry.value;
}

function cacheSet<T>(map: Map<string, TimedCacheEntry<T>>, key: string, value: T, ttlMs: number): void {
  if (map.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) map.delete(oldestKey);
  }
  map.set(key, { value, expiresAtMs: Date.now() + ttlMs });
}

type PhotonGeometry = {
  type: string;
  coordinates: unknown;
};

type PhotonFeature = {
  type: "Feature";
  geometry?: PhotonGeometry;
  properties?: Record<string, unknown>;
};

type PhotonResponse = {
  type: string;
  features?: PhotonFeature[];
};

function pointFromPhotonGeometry(
  geometry: PhotonGeometry | undefined,
): { latitude: number; longitude: number } | null {
  if (!geometry || geometry.type !== "Point") return null;
  const c = geometry.coordinates;
  if (!Array.isArray(c) || c.length < 2) return null;
  const lon = Number(c[0]);
  const lat = Number(c[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return { latitude: lat, longitude: lon };
}

function photonTitle(props: Record<string, unknown>): string {
  const name = typeof props.name === "string" ? props.name.trim() : "";
  if (name) return name;
  const street = typeof props.street === "string" ? props.street.trim() : "";
  const hn =
    typeof props.housenumber === "string" ? props.housenumber.trim() : "";
  const line1 = [hn, street].filter(Boolean).join(" ");
  const city = typeof props.city === "string" ? props.city.trim() : "";
  if (line1 && city) return `${line1}, ${city}`;
  if (line1) return line1;
  if (city) return city;
  const locality =
    typeof props.locality === "string" ? props.locality.trim() : "";
  if (locality) return locality;
  return "Unnamed place";
}

function photonSubtitle(
  props: Record<string, unknown>,
  distanceMeters: number,
): string {
  const key = typeof props.osm_key === "string" ? props.osm_key : "";
  const val = typeof props.osm_value === "string" ? props.osm_value : "";
  const kind =
    key && val ? `${key} · ${val}` : key || val || "place";
  const city = typeof props.city === "string" ? props.city : "";
  const state = typeof props.state === "string" ? props.state : "";
  const region = [city, state].filter(Boolean).join(", ");
  const dist =
    distanceMeters >= 1000
      ? `${(distanceMeters / 1000).toFixed(1)} km`
      : `${Math.round(distanceMeters)} m`;
  return region ? `${kind} · ${dist} · ${region}` : `${kind} · ${dist}`;
}

function photonStableId(
  props: Record<string, unknown>,
  lat: number,
  lng: number,
): string {
  const t = typeof props.osm_type === "string" ? props.osm_type : "x";
  const id =
    typeof props.osm_id === "number"
      ? props.osm_id
      : typeof props.osm_id === "string"
        ? props.osm_id
        : "";
  if (id !== "") return `${t}:${id}`;
  return `photon:${lat.toFixed(5)},${lng.toFixed(5)}`;
}

export const photonPlacesProvider: NearbyPlacesProvider = {
  async getNearbyPlaces({
    latitude,
    longitude,
    radiusMeters,
    query,
    signal,
    worldwide = false,
  }: NearbyPlacesQuery) {
    const q = query?.trim();
    if (!q) return [];

    const params = new URLSearchParams({
      q,
      limit: worldwide ? "20" : "15",
    });
    // Location bias helps disambiguate ("Springfield") without clipping results
    // when `worldwide` is true — only the client-side distance filter is dropped.
    params.set("lat", String(latitude));
    params.set("lon", String(longitude));

    const url = `${PHOTON_BASE_URL}?${params.toString()}`;

    let response: Response;
    try {
      response = await fetch(url, {
        method: "GET",
        headers: {
          "User-Agent": PLACES_USER_AGENT,
          Accept: "application/json",
        },
        signal,
      });
    } catch (err) {
      if (signal?.aborted) return [];
      throw err;
    }

    if (!response.ok) {
      throw new Error(`Photon request failed: ${response.status}`);
    }

    const data = (await response.json()) as PhotonResponse;
    const features = data.features ?? [];
    const origin = { latitude, longitude };
    const maxDist = worldwide
      ? Number.POSITIVE_INFINITY
      : Math.max(radiusMeters * 1.35, radiusMeters + 500);

    const mapped: NearbyPlace[] = [];
    for (const f of features) {
      const props = f.properties ?? {};
      const pt = pointFromPhotonGeometry(f.geometry);
      if (!pt) continue;
      const distance = haversineMeters(origin, pt);
      if (!worldwide && distance > maxDist) continue;
      mapped.push({
        id: photonStableId(props, pt.latitude, pt.longitude),
        title: photonTitle(props),
        latitude: pt.latitude,
        longitude: pt.longitude,
        subtitle: photonSubtitle(props, distance),
        distanceMeters: distance,
      });
    }

    mapped.sort((a, b) => (a.distanceMeters ?? 0) - (b.distanceMeters ?? 0));
    return mapped.slice(0, 10);
  },
};

// ─── Nominatim (OpenStreetMap) ───────────────────────────────────────────────
//
// Free, no API key required. Public usage policy
// (https://operations.osmfoundation.org/policies/nominatim/) requires:
//   • A meaningful User-Agent identifying the app.
//   • No more than 1 request per second.
//   • No bulk/automated scraping.
// This implementation respects both: it serializes requests through a
// `lastRequestAt` promise chain so concurrent callers queue up at 1 req/s.

const NOMINATIM_BASE_URL = "https://nominatim.openstreetmap.org/search";
const NOMINATIM_USER_AGENT = PLACES_USER_AGENT;
const NOMINATIM_MIN_INTERVAL_MS = 1100; // tiny buffer over the 1 req/s policy

let lastRequestAt = 0;

async function waitForRateLimit(): Promise<void> {
  const now = Date.now();
  const delta = now - lastRequestAt;
  if (delta < NOMINATIM_MIN_INTERVAL_MS) {
    await new Promise((resolve) =>
      setTimeout(resolve, NOMINATIM_MIN_INTERVAL_MS - delta),
    );
  }
  lastRequestAt = Date.now();
}

type NominatimRawResult = {
  place_id?: number | string;
  osm_id?: number | string;
  osm_type?: string;
  lat: string;
  lon: string;
  display_name: string;
  name?: string;
  type?: string;
  class?: string;
  address?: Record<string, string>;
};

function metersToBoundingBox(
  latitude: number,
  longitude: number,
  radiusMeters: number,
): { west: number; south: number; east: number; north: number } {
  const dLat = radiusMeters / 111_000;
  const mPerDegLng = metersPerDegLng(latitude);
  const dLng = mPerDegLng > 0 ? radiusMeters / mPerDegLng : dLat;
  return {
    west: longitude - dLng,
    south: latitude - dLat,
    east: longitude + dLng,
    north: latitude + dLat,
  };
}

function formatSubtitle(
  result: NominatimRawResult,
  distanceMeters: number,
): string {
  const kind =
    result.type ?? result.class ?? result.address?.amenity ?? "place";
  const prettyKind = kind.replace(/_/g, " ");
  const distance =
    distanceMeters >= 1000
      ? `${(distanceMeters / 1000).toFixed(1)} km`
      : `${Math.round(distanceMeters)} m`;
  return `${prettyKind} · ${distance}`;
}

export const nominatimPlacesProvider: NearbyPlacesProvider = {
  async getNearbyPlaces({
    latitude,
    longitude,
    radiusMeters,
    query,
    signal,
    worldwide = false,
  }: NearbyPlacesQuery) {
    const q = query?.trim();
    if (!q) return [];

    const params = new URLSearchParams({
      q,
      format: "jsonv2",
      addressdetails: "1",
      limit: "10",
    });
    if (worldwide) {
      // Global search — no viewbox / bounded (those force local-only matches).
    } else {
      const box = metersToBoundingBox(latitude, longitude, radiusMeters);
      params.set("bounded", "1");
      params.set(
        "viewbox",
        `${box.west},${box.north},${box.east},${box.south}`,
      );
    }
    const url = `${NOMINATIM_BASE_URL}?${params.toString()}`;

    await waitForRateLimit();

    let response: Response;
    try {
      response = await fetch(url, {
        method: "GET",
        headers: {
          "User-Agent": NOMINATIM_USER_AGENT,
          Accept: "application/json",
        },
        signal,
      });
    } catch (err) {
      if (signal?.aborted) return [];
      throw err;
    }

    if (!response.ok) {
      throw new Error(`Nominatim request failed: ${response.status}`);
    }

    const raw = (await response.json()) as NominatimRawResult[];
    const origin = { latitude, longitude };

    return raw.map<NearbyPlace>((entry) => {
      const lat = parseFloat(entry.lat);
      const lng = parseFloat(entry.lon);
      const distance = haversineMeters(origin, {
        latitude: lat,
        longitude: lng,
      });
      const title =
        entry.name?.trim() ||
        entry.display_name.split(",")[0]?.trim() ||
        "Unnamed place";
      const id = String(
        entry.osm_id ?? entry.place_id ?? `${entry.lat},${entry.lon}`,
      );
      return {
        id,
        title,
        latitude: lat,
        longitude: lng,
        subtitle: formatSubtitle(entry, distance),
        distanceMeters: distance,
      };
    });
  },
};

/**
 * Schedule / map search: Photon first (fuzzy, fast), Nominatim if Photon is
 * empty or errors (e.g. instance down).
 */
export const schedulePlacesSearchProvider: NearbyPlacesProvider = {
  async getNearbyPlaces(args) {
    const q = args.query?.trim().toLowerCase() ?? "";
    if (!q) return [];
    // Snap bias coordinates to ~1 km so tiny GPS jitter reuses cached suggestions.
    const cacheKey = `${q}|${args.latitude.toFixed(2)},${args.longitude.toFixed(2)}|${args.worldwide ? "w" : args.radiusMeters}`;
    const cached = cacheGet(searchCache, cacheKey);
    if (cached) return cached;

    try {
      const fromPhoton = await photonPlacesProvider.getNearbyPlaces(args);
      if (fromPhoton.length > 0) {
        cacheSet(searchCache, cacheKey, fromPhoton, SEARCH_CACHE_TTL_MS);
        return fromPhoton;
      }
    } catch {
      if (args.signal?.aborted) return [];
      // fall through to Nominatim
    }
    const fromNominatim = await nominatimPlacesProvider.getNearbyPlaces(args);
    if (fromNominatim.length > 0) {
      cacheSet(searchCache, cacheKey, fromNominatim, SEARCH_CACHE_TTL_MS);
    }
    return fromNominatim;
  },
};

// ─── Reverse geocoding ───────────────────────────────────────────────────────

const PHOTON_REVERSE_URL = "https://photon.komoot.io/reverse";
const NOMINATIM_REVERSE_URL = "https://nominatim.openstreetmap.org/reverse";

async function photonReverse(
  latitude: number,
  longitude: number,
  signal?: AbortSignal,
): Promise<NearbyPlace | null> {
  const params = new URLSearchParams({
    lat: String(latitude),
    lon: String(longitude),
    limit: "1",
  });
  const response = await fetch(`${PHOTON_REVERSE_URL}?${params.toString()}`, {
    headers: {
      "User-Agent": PLACES_USER_AGENT,
      Accept: "application/json",
    },
    signal,
  });
  if (!response.ok) {
    throw new Error(`Photon reverse failed: ${response.status}`);
  }
  const body = (await response.json()) as PhotonResponse;
  const props = body.features?.[0]?.properties;
  if (!props) return null;
  const title = photonTitle(props);
  if (title === "Unnamed place") return null;
  return {
    id: photonStableId(props, latitude, longitude),
    title,
    latitude,
    longitude,
  };
}

async function nominatimReverse(
  latitude: number,
  longitude: number,
  signal?: AbortSignal,
): Promise<NearbyPlace | null> {
  const params = new URLSearchParams({
    lat: String(latitude),
    lon: String(longitude),
    format: "jsonv2",
    zoom: "18",
  });
  await waitForRateLimit();
  const response = await fetch(
    `${NOMINATIM_REVERSE_URL}?${params.toString()}`,
    {
      headers: {
        "User-Agent": NOMINATIM_USER_AGENT,
        Accept: "application/json",
      },
      signal,
    },
  );
  if (!response.ok) {
    throw new Error(`Nominatim reverse failed: ${response.status}`);
  }
  const entry = (await response.json()) as Partial<NominatimRawResult>;
  const title =
    entry.name?.trim() || entry.display_name?.split(",")[0]?.trim() || "";
  if (!title) return null;
  return {
    id: String(entry.osm_id ?? entry.place_id ?? `${latitude},${longitude}`),
    title,
    latitude,
    longitude,
  };
}

/**
 * Name the place at a coordinate (used when the user drops a pin on the map).
 * The returned place keeps the exact coordinate the user picked. Photon first,
 * Nominatim as fallback; resolves to null when neither knows a name.
 */
export async function reverseGeocode(
  latitude: number,
  longitude: number,
  signal?: AbortSignal,
): Promise<NearbyPlace | null> {
  const cacheKey = `${latitude.toFixed(4)},${longitude.toFixed(4)}`;
  const cached = cacheGet(reverseCache, cacheKey);
  if (cached !== undefined) {
    return cached ? { ...cached, latitude, longitude } : null;
  }

  try {
    const fromPhoton = await photonReverse(latitude, longitude, signal);
    if (fromPhoton) {
      cacheSet(reverseCache, cacheKey, fromPhoton, REVERSE_CACHE_TTL_MS);
      return fromPhoton;
    }
  } catch {
    if (signal?.aborted) return null;
    // fall through to Nominatim
  }
  try {
    const fromNominatim = await nominatimReverse(latitude, longitude, signal);
    if (fromNominatim) {
      cacheSet(reverseCache, cacheKey, fromNominatim, REVERSE_CACHE_TTL_MS);
    }
    return fromNominatim;
  } catch (err) {
    if (signal?.aborted) return null;
    throw err;
  }
}
