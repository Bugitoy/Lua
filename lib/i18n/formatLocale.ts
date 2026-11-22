import i18n from "@/lib/i18n";

export function getAppLocale(): string {
  return i18n.language || "en";
}

const MAX_FORMATTER_CACHE = 64;
const formatterCache = new Map<string, Intl.DateTimeFormat>();
const weekdayCache = new Map<string, readonly string[]>();

/** Fixed Monday (2024-01-01) through Sunday (2024-01-07) for locale weekday headers. */
const SAMPLE_WEEK_DATES = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i));

function formatterFor(
  locale: string,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat | null {
  const keys = Object.keys(options).sort() as (keyof Intl.DateTimeFormatOptions)[];
  let optKey = locale;
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    const v = options[k];
    if (v !== undefined) optKey += `|${k}=${String(v)}`;
  }

  const cached = formatterCache.get(optKey);
  if (cached) return cached;

  try {
    const fmt = new Intl.DateTimeFormat(locale, options);
    if (formatterCache.size >= MAX_FORMATTER_CACHE) {
      const oldest = formatterCache.keys().next().value;
      if (oldest !== undefined) formatterCache.delete(oldest);
    }
    formatterCache.set(optKey, fmt);
    return fmt;
  } catch {
    return null;
  }
}

export function formatAppDate(
  date: Date,
  options: Intl.DateTimeFormatOptions,
): string {
  const locale = getAppLocale();
  const fmt = formatterFor(locale, options);
  return fmt ? fmt.format(date) : date.toLocaleDateString(locale, options);
}

export function formatAppTime(
  date: Date,
  options: Intl.DateTimeFormatOptions,
): string {
  const locale = getAppLocale();
  const fmt = formatterFor(locale, options);
  return fmt ? fmt.format(date) : date.toLocaleTimeString(locale, options);
}

/**
 * Cached Monday–Sunday weekday labels for the active locale so calendar grids
 * never allocate `Intl.DateTimeFormat` instances when stepping across months.
 */
export function getWeekdayLabels(style: "short" | "narrow"): readonly string[] {
  const locale = getAppLocale();
  const key = `${locale}|${style}`;
  const cached = weekdayCache.get(key);
  if (cached) return cached;

  const opts: Intl.DateTimeFormatOptions = { weekday: style };
  const labels = SAMPLE_WEEK_DATES.map((d) => formatAppDate(d, opts));
  weekdayCache.set(key, labels);
  return labels;
}
