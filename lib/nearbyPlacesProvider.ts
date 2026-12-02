import * as Location from "expo-location";
import { Platform } from "react-native";

import { haversineMeters, metersPerDegLng } from "@/lib/geo";

export type NearbyPlace = {
  id: string;
  title: string;
  latitude: number;
  longitude: number;
  subtitle?: string;
  /** Clean, distance-free formatted address suitable for saving (e.g. "57 East 11th Avenue, Columbus, Ohio"). */
  address?: string;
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

const LOCAL_HOUSE_MATCH_RADIUS_METERS = 50_000;
const NOMINATIM_SOFT_BIAS_RADIUS_METERS = 35_000;

function formatDistance(distanceMeters: number): string {
  return distanceMeters >= 1000
    ? `${(distanceMeters / 1000).toFixed(1)} km`
    : `${Math.round(distanceMeters)} m`;
}

const ROAD_VALUES = new Set([
  "motorway",
  "trunk",
  "primary",
  "secondary",
  "tertiary",
  "unclassified",
  "residential",
  "living_street",
  "service",
  "pedestrian",
  "footway",
  "path",
  "track",
  "road",
  "street",
]);

const GENERIC_OSM_VALUES = new Set([
  "yes",
  "house",
  "detached",
  "semidetached_house",
  "terrace",
  "apartments",
  "residential",
  "building",
  "address",
  "place",
  "locality",
]);

function humanizeTag(raw: string): string {
  const cleaned = raw.replace(/_/g, " ").trim();
  if (!cleaned) return "";
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

/**
 * Formats an OSM key/value pair into a clean label for subtitles, returning ""
 * for generic address/building tags so houses show just "City, State · 18 m".
 */
function prettyOsmCategory(key: string, val: string): string {
  const k = key.toLowerCase();
  const v = val.toLowerCase();
  if (k === "highway") {
    return ROAD_VALUES.has(v) || !v ? "Street" : humanizeTag(v);
  }
  if (k === "building" || k === "place" || k === "boundary") {
    return "";
  }
  if (v && !GENERIC_OSM_VALUES.has(v)) {
    return humanizeTag(v);
  }
  if (k && !GENERIC_OSM_VALUES.has(k)) {
    return humanizeTag(k);
  }
  return "";
}

function joinCleanAddress(title: string, region: string): string {
  if (!region) return title;
  const lowerTitle = title.toLowerCase();
  const lowerRegion = region.toLowerCase();
  if (lowerTitle.includes(lowerRegion)) return title;
  const cityPart = region.split(",")[0]?.trim().toLowerCase();
  if (cityPart && lowerTitle.endsWith(cityPart)) return title;
  return `${title}, ${region}`;
}

function formatPlaceSubtitle(
  category: string,
  region: string,
  distanceMeters: number,
): string {
  const dist = formatDistance(distanceMeters);
  return [category, region, dist].filter(Boolean).join(" · ");
}

/**
 * True when a query looks like a street address with a house number
 * (e.g. "57 E 11th Ave", "221B Baker St London", "Unter den Linden 77").
 */
function looksLikeStreetAddress(query: string): boolean {
  const q = query.trim();
  if (q.length < 6) return false;
  // Leading house number ("57 E 11th Ave", "55-61 East 11th", "221B Baker St")
  // Single optional trailing letter avoids matching ordinals ("1st", "2nd", "4th").
  if (/^\d{1,6}[a-z]?(?:-\d{1,6}[a-z]?)?\s+[a-zA-Z\u00C0-\u024F]/i.test(q)) {
    return true;
  }
  // Trailing house number after a multi-word street ("Unter den Linden 77")
  if (
    /^[a-zA-Z\u00C0-\u024F]{2,}(?:\s+[a-zA-Z\u00C0-\u024F.]{2,})+\s+\d{1,5}[a-z]?(?:\s*,|\s+[a-zA-Z\u00C0-\u024F]|$)/i.test(
      q,
    )
  ) {
    return true;
  }
  return false;
}

function queryMentionsRegion(
  query: string,
  city?: string | null,
  state?: string | null,
): boolean {
  const q = query.toLowerCase();
  const c = city?.trim().toLowerCase();
  if (c && c.length >= 3 && q.includes(c)) return true;
  const s = state?.trim().toLowerCase();
  if (s && s.length >= 2) {
    if (s.length >= 4 && q.includes(s)) return true;
    const escaped = s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`\\b${escaped}\\b`, "i").test(q)) return true;
  }
  return false;
}

function isTargetedHouseMatch(
  query: string,
  distanceMeters: number,
  city?: string | null,
  state?: string | null,
): boolean {
  return (
    distanceMeters <= LOCAL_HOUSE_MATCH_RADIUS_METERS ||
    queryMentionsRegion(query, city, state)
  );
}

function photonRegion(props: Record<string, unknown>): string {
  const city = typeof props.city === "string" ? props.city.trim() : "";
  const state = typeof props.state === "string" ? props.state.trim() : "";
  return [city, state].filter(Boolean).join(", ");
}

function photonTitle(props: Record<string, unknown>): string {
  const name = typeof props.name === "string" ? props.name.trim() : "";
  if (name) return name;
  const street = typeof props.street === "string" ? props.street.trim() : "";
  const hn =
    typeof props.housenumber === "string" ? props.housenumber.trim() : "";
  const line1 = [hn, street].filter(Boolean).join(" ");
  if (line1) return line1;
  const city = typeof props.city === "string" ? props.city.trim() : "";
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
  const hasHouseNumber =
    typeof props.housenumber === "string" && props.housenumber.trim().length > 0;
  const category = hasHouseNumber ? "" : prettyOsmCategory(key, val);
  return formatPlaceSubtitle(category, photonRegion(props), distanceMeters);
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

type ProviderSearchResult = {
  places: NearbyPlace[];
  hasTargetedHouseMatch: boolean;
};

async function queryPhoton({
  latitude,
  longitude,
  radiusMeters,
  query,
  signal,
  worldwide = false,
}: NearbyPlacesQuery): Promise<ProviderSearchResult> {
  const q = query?.trim();
  if (!q) return { places: [], hasTargetedHouseMatch: false };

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
    if (signal?.aborted) return { places: [], hasTargetedHouseMatch: false };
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
  const seenIds = new Set<string>();
  let hasTargetedHouseMatch = false;

  for (const f of features) {
    const props = f.properties ?? {};
    const pt = pointFromPhotonGeometry(f.geometry);
    if (!pt) continue;
    const distance = haversineMeters(origin, pt);
    if (!worldwide && distance > maxDist) continue;
    const id = photonStableId(props, pt.latitude, pt.longitude);
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    const title = photonTitle(props);
    const region = photonRegion(props);
    const hn =
      typeof props.housenumber === "string" ? props.housenumber.trim() : "";
    const city = typeof props.city === "string" ? props.city.trim() : "";
    const state = typeof props.state === "string" ? props.state.trim() : "";
    if (hn && isTargetedHouseMatch(q, distance, city, state)) {
      hasTargetedHouseMatch = true;
    }
    mapped.push({
      id,
      title,
      latitude: pt.latitude,
      longitude: pt.longitude,
      subtitle: photonSubtitle(props, distance),
      address: joinCleanAddress(title, region),
      distanceMeters: distance,
    });
  }

  mapped.sort((a, b) => (a.distanceMeters ?? 0) - (b.distanceMeters ?? 0));
  return { places: mapped.slice(0, 10), hasTargetedHouseMatch };
}

export const photonPlacesProvider: NearbyPlacesProvider = {
  async getNearbyPlaces(args: NearbyPlacesQuery) {
    return (await queryPhoton(args)).places;
  },
};

// ─── Native device geocoder (Android Google / iOS Apple Maps) ────────────────
//
// Free, on-device geocoding via `expo-location`. Used as a street-address
// fallback when Photon misses house numbers (e.g. OSM address ranges like
// "55-61" or unmapped US TIGER house numbers).

function formatNativeAddress(
  addr: Location.LocationGeocodedAddress,
): { title: string; region: string; hasHouseNumber: boolean } | null {
  const rawNum = addr.streetNumber?.trim() ?? "";
  const street = addr.street?.trim() ?? "";
  const name = addr.name?.trim() ?? "";
  const nameIsJustNumber = /^\d{1,6}[a-z]?(?:-\d{1,6}[a-z]?)?$/i.test(name);
  const nameStartsWithNumber =
    /^\d{1,6}[a-z]?(?:-\d{1,6}[a-z]?)?\s+\S/i.test(name);

  const hasHouseNumber =
    Boolean(rawNum) || (nameIsJustNumber && Boolean(street)) || nameStartsWithNumber;

  const title =
    rawNum && street
      ? `${rawNum} ${street}`
      : nameIsJustNumber && street
        ? `${name} ${street}`
        : name || street;

  if (!title) return null;
  const city = addr.city?.trim() || addr.subregion?.trim() || "";
  const state = addr.region?.trim() || "";
  const region = [city, state].filter(Boolean).join(", ");
  return { title, region, hasHouseNumber };
}

async function nativeGeocodeAddress({
  latitude,
  longitude,
  radiusMeters,
  query,
  signal,
  worldwide = false,
}: NearbyPlacesQuery): Promise<ProviderSearchResult> {
  if (Platform.OS !== "ios" && Platform.OS !== "android") {
    return { places: [], hasTargetedHouseMatch: false };
  }
  const q = query?.trim();
  if (!q || signal?.aborted) {
    return { places: [], hasTargetedHouseMatch: false };
  }

  let coords: Location.LocationGeocodedLocation[];
  try {
    coords = await Location.geocodeAsync(q);
  } catch {
    return { places: [], hasTargetedHouseMatch: false };
  }
  if (signal?.aborted || coords.length === 0) {
    return { places: [], hasTargetedHouseMatch: false };
  }

  const origin = { latitude, longitude };
  const maxDist = worldwide
    ? Number.POSITIVE_INFINITY
    : Math.max(radiusMeters * 1.35, radiusMeters + 500);

  const candidates = coords
    .filter(
      (c) =>
        Number.isFinite(c.latitude) &&
        Number.isFinite(c.longitude),
    )
    .map((c) => ({
      latitude: c.latitude,
      longitude: c.longitude,
      distance: haversineMeters(origin, c),
    }))
    .filter((c) => worldwide || c.distance <= maxDist)
    .sort((a, b) => a.distance - b.distance)
    .slice(0, 2);

  const places: NearbyPlace[] = [];
  let hasTargetedHouseMatch = false;

  for (const pt of candidates) {
    if (signal?.aborted) break;
    let formatted: ReturnType<typeof formatNativeAddress> = null;
    try {
      const reversed = await Location.reverseGeocodeAsync({
        latitude: pt.latitude,
        longitude: pt.longitude,
      });
      if (signal?.aborted) break;
      if (reversed[0]) {
        formatted = formatNativeAddress(reversed[0]);
      }
    } catch {
      // Ignore reverse error; fall through below.
    }

    if (!formatted || !formatted.hasHouseNumber) continue;

    const [city, state] = formatted.region.split(",").map((s) => s.trim());
    const targeted = isTargetedHouseMatch(q, pt.distance, city, state);
    if (!targeted) continue;

    hasTargetedHouseMatch = true;
    places.push({
      id: `native:${pt.latitude.toFixed(5)},${pt.longitude.toFixed(5)}`,
      title: formatted.title,
      latitude: pt.latitude,
      longitude: pt.longitude,
      subtitle: formatPlaceSubtitle("", formatted.region, pt.distance),
      address: joinCleanAddress(formatted.title, formatted.region),
      distanceMeters: pt.distance,
    });
  }

  return { places, hasTargetedHouseMatch };
}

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
  category?: string;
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

function nominatimRegion(address?: Record<string, string>): string {
  if (!address) return "";
  const city =
    address.city ||
    address.town ||
    address.village ||
    address.hamlet ||
    address.municipality ||
    "";
  const state = address.state || "";
  return [city.trim(), state.trim()].filter(Boolean).join(", ");
}

function nominatimTitle(entry: Partial<NominatimRawResult>): string {
  const name = entry.name?.trim();
  if (name) return name;
  const addr = entry.address;
  const line1 = [addr?.house_number, addr?.road]
    .filter(Boolean)
    .join(" ")
    .trim();
  if (line1) return line1;
  return entry.display_name?.split(",")[0]?.trim() || "Unnamed place";
}

function nominatimSubtitle(
  result: NominatimRawResult,
  distanceMeters: number,
): string {
  const hasHouseNumber = Boolean(result.address?.house_number?.trim());
  const key = result.category ?? result.class ?? "";
  const val = result.type ?? result.address?.amenity ?? "";
  const category = hasHouseNumber ? "" : prettyOsmCategory(key, val);
  return formatPlaceSubtitle(
    category,
    nominatimRegion(result.address),
    distanceMeters,
  );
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
      // Soft bias toward the user's metro area without `bounded=1`, so local
      // street addresses rank first even if the city is omitted, while explicit
      // queries for other cities still return worldwide results.
      const box = metersToBoundingBox(
        latitude,
        longitude,
        NOMINATIM_SOFT_BIAS_RADIUS_METERS,
      );
      params.set(
        "viewbox",
        `${box.west},${box.north},${box.east},${box.south}`,
      );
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
    if (signal?.aborted) return [];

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
      const title = nominatimTitle(entry);
      const region = nominatimRegion(entry.address);
      const id = String(
        entry.osm_id ?? entry.place_id ?? `${entry.lat},${entry.lon}`,
      );
      return {
        id,
        title,
        latitude: lat,
        longitude: lng,
        subtitle: nominatimSubtitle(entry, distance),
        address: joinCleanAddress(title, region),
        distanceMeters: distance,
      };
    });
  },
};

function mergePlaces(
  priority: NearbyPlace[],
  secondary: NearbyPlace[],
  limit = 10,
): NearbyPlace[] {
  const merged: NearbyPlace[] = [];
  const seenIds = new Set<string>();

  const pushIfUnique = (place: NearbyPlace) => {
    if (merged.length >= limit) return;
    if (seenIds.has(place.id)) return;
    const normTitle = place.title.trim().toLowerCase();
    const nearDup = merged.some(
      (existing) =>
        existing.title.trim().toLowerCase() === normTitle &&
        haversineMeters(existing, place) <= 50,
    );
    if (nearDup) return;
    seenIds.add(place.id);
    merged.push(place);
  };

  for (const p of priority) pushIfUnique(p);
  for (const p of secondary) pushIfUnique(p);
  return merged;
}

/**
 * Schedule / map / home address search:
 * - Photon first for fast, fuzzy POI and place search.
 * - When the query looks like a street address with a house number and Photon
 *   didn't return a local/targeted house match (e.g. OSM house-number ranges
 *   like "55-61" or unmapped US TIGER addresses), falls back to the native
 *   device geocoder and Nominatim (soft-biased to the user's area) and puts
 *   the exact address match at the top.
 */
export const schedulePlacesSearchProvider: NearbyPlacesProvider = {
  async getNearbyPlaces(args) {
    const rawQuery = args.query?.trim() ?? "";
    const q = rawQuery.toLowerCase();
    if (!q) return [];
    // Snap bias coordinates to ~1 km so tiny GPS jitter reuses cached suggestions.
    const cacheKey = `${q}|${args.latitude.toFixed(2)},${args.longitude.toFixed(2)}|${args.worldwide ? "w" : args.radiusMeters}`;
    const cached = cacheGet(searchCache, cacheKey);
    if (cached) return cached;

    let photon: ProviderSearchResult = {
      places: [],
      hasTargetedHouseMatch: false,
    };
    try {
      photon = await queryPhoton(args);
    } catch {
      if (args.signal?.aborted) return [];
      // fall through to address / Nominatim fallbacks
    }

    if (args.signal?.aborted) return [];

    if (looksLikeStreetAddress(rawQuery) && !photon.hasTargetedHouseMatch) {
      const native = await nativeGeocodeAddress(args);
      if (args.signal?.aborted) return [];

      let nominatimMatches: NearbyPlace[] = [];
      if (!native.hasTargetedHouseMatch) {
        try {
          nominatimMatches = await nominatimPlacesProvider.getNearbyPlaces(args);
        } catch {
          if (args.signal?.aborted) return [];
          // Keep whatever Photon / native already returned.
        }
      }

      const priority = [...native.places, ...nominatimMatches];
      if (priority.length > 0 || photon.places.length > 0) {
        const combined = mergePlaces(priority, photon.places);
        if (combined.length > 0) {
          cacheSet(searchCache, cacheKey, combined, SEARCH_CACHE_TTL_MS);
        }
        return combined;
      }
    }

    if (photon.places.length > 0) {
      cacheSet(searchCache, cacheKey, photon.places, SEARCH_CACHE_TTL_MS);
      return photon.places;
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
  const region = photonRegion(props);
  return {
    id: photonStableId(props, latitude, longitude),
    title,
    address: joinCleanAddress(title, region),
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
    addressdetails: "1",
    zoom: "18",
  });
  await waitForRateLimit();
  if (signal?.aborted) return null;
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
  const title = nominatimTitle(entry);
  if (!title || title === "Unnamed place") return null;
  const region = nominatimRegion(entry.address);
  return {
    id: String(entry.osm_id ?? entry.place_id ?? `${latitude},${longitude}`),
    title,
    address: joinCleanAddress(title, region),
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
