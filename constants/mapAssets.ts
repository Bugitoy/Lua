import { Image as RNImage } from "react-native";

export const CAMPUS_MAP = require("../assets/images/campus-map.jpg");
export const LUA_LOGO = require("../assets/images/lua-logo.png");

const MAP_SRC = RNImage.resolveAssetSource(CAMPUS_MAP);
export const MAP_SRC_W = MAP_SRC?.width ?? 1;
export const MAP_SRC_H = MAP_SRC?.height ?? 1;

/** 2048×2048 each — `MapCharacter` uses a 4×4 walk sheet + matching shadow. */
export const SPRITE_CHARACTER = require("../assets/images/sprite-character.png");
export const SPRITE_SHADOW = require("../assets/images/sprite-shadow.png");

/**
 * `SPRITE_CHARACTER` cut into one 38dp image per cell, as `[row][frame]`
 * (rows: down, right, up, left). The live map shows these through the marker's
 * `image` prop: a custom-view marker gets re-copied 25 times a second on
 * Android, and each copy can blank the sprite for a moment.
 */
export const SPRITE_FRAMES = [
  [
    require("../assets/images/sprite-frames/walk-0-0.png"),
    require("../assets/images/sprite-frames/walk-0-1.png"),
    require("../assets/images/sprite-frames/walk-0-2.png"),
    require("../assets/images/sprite-frames/walk-0-3.png"),
  ],
  [
    require("../assets/images/sprite-frames/walk-1-0.png"),
    require("../assets/images/sprite-frames/walk-1-1.png"),
    require("../assets/images/sprite-frames/walk-1-2.png"),
    require("../assets/images/sprite-frames/walk-1-3.png"),
  ],
  [
    require("../assets/images/sprite-frames/walk-2-0.png"),
    require("../assets/images/sprite-frames/walk-2-1.png"),
    require("../assets/images/sprite-frames/walk-2-2.png"),
    require("../assets/images/sprite-frames/walk-2-3.png"),
  ],
  [
    require("../assets/images/sprite-frames/walk-3-0.png"),
    require("../assets/images/sprite-frames/walk-3-1.png"),
    require("../assets/images/sprite-frames/walk-3-2.png"),
    require("../assets/images/sprite-frames/walk-3-3.png"),
  ],
] as const;

export const LUA_GREEN = "#16a34a";

/**
 * Lat/lng span (~830 m top to bottom) the live map and the location picker
 * open at, so both show the same neighbourhood-level view.
 */
export const MAP_REGION_DELTA = 0.0075;

/**
 * Real-world GPS bounding box of the campus map image.
 * topLeft  = NW corner (top-left pixel of the bitmap)
 * botRight = SE corner (bottom-right pixel of the bitmap)
 *
 * Calibration tip: cross-reference a known stop against its normalized (x, y)
 * in mapStops.ts. e.g. Fifth Third Arena ≈ (x:0.68, y:0.45) → ~39.1306°N, 84.5163°W
 */
export const CAMPUS_GPS_BOUNDS = {
  topLeft:  { lat: 39.1372, lng: -84.5248 },
  botRight: { lat: 39.1255, lng: -84.5065 },
} as const;

/** Virtual map size vs the visible area — larger = more room to pan */
export const MAP_SCALE = 3.5;

/** `effectiveScale = MAP_SCALE * zoom` — lower zoom = smaller map = see more (zoom out). */
export const MAP_ZOOM_MIN = 0.68;
export const MAP_ZOOM_MAX = 1.50;
export const MAP_ZOOM_STEP = 0.12;

/** Starting stats — goalsDone/goalsTotal are driven by schedule items at runtime */
export const MAP_DEMO = {
  healthRatio: 0.5,
  goalsDone: 0,
  goalsTotal: 0,
  goalDayPercent: 0,
  distanceMiles: 0,
  hoursStudied: 0,
  goalStreak: 0,
  stepsToday: 0,
} as const;
