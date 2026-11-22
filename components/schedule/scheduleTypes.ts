import type { ComponentProps } from "react";
import Ionicons from "@expo/vector-icons/Ionicons";

export type ScheduleIconName = ComponentProps<typeof Ionicons>["name"];

/** A goal type id (see lib/goalTypes): "academic" (Work), "meal", "social" or a user-made type. */
export type ScheduleThemeKey = string;

export type ScheduleItemData = {
  id: string;
  /** The goal's type, or null for a goal with no type. */
  themeKey: ScheduleThemeKey | null;
  /** Display time, e.g. "3:39 PM", or an em dash when none was chosen. */
  time: string;
  /** Minutes after midnight for `time`; missing on goals saved before it existed. */
  minutes?: number | null;
  title: string;
  /** Optional detail, shown under the card's header. */
  note?: string;
  /** Display label for the place, shown on the gradient header. */
  location: string;
  /** Coordinates used for the map marker and arrival detection. */
  latitude: number;
  longitude: number;
  /** Nominatim osm_id or any provider id, used to de-dupe and recover place data. */
  placeId?: string;
  icon: ScheduleIconName;
  gradientColors: [string, string];
  glowColor: string;
  /** The repeating plan (in `goalPlans`) this goal is one day of. */
  seriesId?: string;
  /** When true, reaching this goal is never shared on friends' maps. */
  isPrivate?: boolean;
  /** Friend's display name when this goal is part of a co-op invite. */
  coopWith?: string;
};

/** Everything a goal holds apart from where it lives: what the New goal sheet fills in. */
export type GoalFields = Omit<ScheduleItemData, "id" | "seriesId">;

/** Colours saved with a goal; the built-in types have their own, anything else gets the neutral ones. */
export const SCHEDULE_THEME_PRESETS: Record<
  "academic" | "meal" | "social",
  Pick<ScheduleItemData, "gradientColors" | "glowColor"> & {
    icon: ScheduleIconName;
  }
> = {
  academic: {
    icon: "briefcase-outline",
    gradientColors: ["#bbf7d0", "#4ade80"],
    glowColor: "#22c55e",
  },
  meal: {
    icon: "restaurant-outline",
    gradientColors: ["#fed7aa", "#fb923c"],
    glowColor: "#ea580c",
  },
  social: {
    icon: "people-outline",
    gradientColors: ["#bfdbfe", "#60a5fa"],
    glowColor: "#2563eb",
  },
};

const NEUTRAL_PRESET = {
  icon: "flag-outline" as ScheduleIconName,
  gradientColors: ["#e5e5e5", "#a3a3a3"] as [string, string],
  glowColor: "#737373",
};

/** The saved colours for a goal of type `key`, or the neutral ones for no type or a user-made type. */
export function themePreset(key: ScheduleThemeKey | null | undefined) {
  return (key && SCHEDULE_THEME_PRESETS[key as keyof typeof SCHEDULE_THEME_PRESETS]) || NEUTRAL_PRESET;
}
