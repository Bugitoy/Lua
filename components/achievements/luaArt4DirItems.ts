/**
 * True 4-direction pixel art for Lua's base walk cycle and all 13 wardrobe items.
 *
 * Coordinate system matches `luaArt.ts`:
 *   - Head occupies x: 0..11, y: 0..9 (12×10).
 *   - Body occupies x: 0..11, y: 10..15 (12×6), feet baseline at y = 16.
 *   - On stride frames (1 & 3), the head + headwear + facewear bob down +1 art px.
 *   - `left` is generated automatically by horizontally mirroring `right` around x = 6.
 */
import type { ItemId } from "@/constants/luaSprites";
import { BODY, EYES, HAND_L, HAND_R, HEAD, ITEM_ART, type Part } from "@/components/achievements/luaArt";

export type SpriteDirection = "down" | "right" | "up" | "left";
export type WalkFrame = 0 | 1 | 2 | 3;

/** Head vertical bob in art pixels for each walk frame (0=stand, 1=stride A, 2=stand, 3=stride B). */
export const FRAME_HEAD_DY: readonly [number, number, number, number] = [0, 1, 0, 1];

/** Horizontally mirrors a part around the 12-wide Lua center (x = 6). */
export function flipPart(part: Part): Part {
  const w = Math.max(0, ...part.rows.map((r) => r.length));
  return {
    x: 12 - (part.x + w),
    y: part.y,
    rows: part.rows.map((row) => row.padEnd(w, ".").split("").reverse().join("")),
  };
}

// ------------------------------------------------------------------ base head & eyes

export const HEAD_BACK: Part = {
  x: 0,
  y: 0,
  rows: [
    ".OOOOOOOOOO.",
    "OWWWWWWWWWWO",
    "OWLLLLLLLLWO",
    "OWWWWWWWWWWO",
    "OWLLLLLLLLPO",
    "OWLLLLLLLLPO",
    "OWLLLLLLLLPO",
    "OWLLLLLLLLPO",
    "OPPPPPPPPPPO",
    ".OOOOOOOOOO.",
  ],
};

export const HEAD_RIGHT: Part = {
  x: 0,
  y: 0,
  rows: [
    ".OOOOOOOOOO.",
    "OWWWWWWWWWWO",
    "OWLLLLLLLLWO",
    "OWWWWWWWWWWO",
    "OWLLLLLLLLPO",
    "OWLLLLLLLLPO",
    "OWLLLLLLLLPO",
    "OWLLLLLLLLPO",
    "OPPPPPPPPPPO",
    ".OOOOOOOOOO.",
  ],
};

export const EYES_RIGHT: Part = {
  x: 8,
  y: 4,
  rows: ["O", "O", "O"],
};

// ------------------------------------------------------------------ base body & hands (4 frames)

const BODY_FRONT_STAND: Part = BODY;

/** Frame 1 (left foot planted, right foot lifted 1px). */
const BODY_FRONT_STEP_L: Part = {
  x: 0,
  y: 10,
  rows: [
    "..OLLLLLLO..",
    "...OLLLLO...",
    "...OLPPLO...",
    "...OPPPPO...",
    "..OPOOO.OO..",
    "..OOO.......",
  ],
};

/** Frame 3 (right foot planted, left foot lifted 1px). */
const BODY_FRONT_STEP_R: Part = flipPart(BODY_FRONT_STEP_L);

const HAND_L_UP: Part = { x: 0, y: 10, rows: [".OL", "OLL", ".OO"] };
const HAND_L_DN: Part = { x: 0, y: 12, rows: [".OL", "OLL", ".OO"] };
const HAND_R_UP: Part = { x: 9, y: 10, rows: ["LO.", "WWO", "OO."] };
const HAND_R_DN: Part = { x: 9, y: 12, rows: ["LO.", "WWO", "OO."] };

const BODY_SIDE_STAND: Part = {
  x: 0,
  y: 10,
  rows: [
    "...OLLLLO...",
    "...OLLLLO...",
    "...OLPPLO...",
    "...OPPPPO...",
    "....OPPO....",
    "....OOOO....",
  ],
};

const BODY_SIDE_STRIDE: Part = {
  x: 0,
  y: 10,
  rows: [
    "...OLLLLO...",
    "...OLLLLO...",
    "...OLPPLO...",
    "..OOPPPPOO..",
    "..OPOOOOPO..",
    "..OOO..OOO..",
  ],
};

/** Side-view arms (facing right): near arm sits over torso, far arm peeks behind torso. */
const SIDE_NEAR_ARM_STAND: Part = { x: 4, y: 11, rows: ["OO.", "OWO", "OO."] };
const SIDE_NEAR_ARM_STAND_B: Part = { x: 5, y: 11, rows: ["OO.", "OWO", "OO."] };
const SIDE_NEAR_ARM_BACK: Part = { x: 2, y: 11, rows: ["OO.", "OWO", "OO."] };
const SIDE_NEAR_ARM_FWD: Part = { x: 7, y: 11, rows: [".OO", "OWO", ".OO"] };
const SIDE_FAR_ARM_FWD: Part = { x: 8, y: 11, rows: [".OO", "WWO", ".OO"] };
const SIDE_FAR_ARM_BACK: Part = { x: 1, y: 11, rows: ["OO.", "OLL", "OO."] };

export type BaseFrameParts = {
  head: Part;
  eyes: Part | null;
  body: Part;
  /** Arms drawn behind the body (side-view far arm). */
  farArms: Part[];
  /** Arms drawn in front of the body. */
  nearArms: Part[];
};

/** Base Lua parts for `down`, `right`, or `up` (caller flips `right` for `left`). */
export function baseFrameParts(dir: "down" | "right" | "up", frame: WalkFrame): BaseFrameParts {
  if (dir === "right") {
    if (frame === 0) {
      return {
        head: HEAD_RIGHT,
        eyes: EYES_RIGHT,
        body: BODY_SIDE_STAND,
        farArms: [],
        nearArms: [SIDE_NEAR_ARM_STAND],
      };
    }
    if (frame === 2) {
      return {
        head: HEAD_RIGHT,
        eyes: EYES_RIGHT,
        body: BODY_SIDE_STAND,
        farArms: [],
        nearArms: [SIDE_NEAR_ARM_STAND_B],
      };
    }
    if (frame === 1) {
      return {
        head: HEAD_RIGHT,
        eyes: EYES_RIGHT,
        body: BODY_SIDE_STRIDE,
        farArms: [SIDE_FAR_ARM_FWD],
        nearArms: [SIDE_NEAR_ARM_BACK],
      };
    }
    return {
      head: HEAD_RIGHT,
      eyes: EYES_RIGHT,
      body: BODY_SIDE_STRIDE,
      farArms: [SIDE_FAR_ARM_BACK],
      nearArms: [SIDE_NEAR_ARM_FWD],
    };
  }

  const head = dir === "up" ? HEAD_BACK : HEAD;
  const eyes = dir === "up" ? null : EYES.open;
  if (frame === 0 || frame === 2) {
    return {
      head,
      eyes,
      body: BODY_FRONT_STAND,
      farArms: [],
      nearArms: [HAND_L, HAND_R],
    };
  }
  if (frame === 1) {
    return {
      head,
      eyes,
      body: BODY_FRONT_STEP_L,
      farArms: [],
      nearArms: dir === "up" ? [HAND_L_DN, HAND_R_UP] : [HAND_L_UP, HAND_R_DN],
    };
  }
  return {
    head,
    eyes,
    body: BODY_FRONT_STEP_R,
    farArms: [],
    nearArms: dir === "up" ? [HAND_L_UP, HAND_R_DN] : [HAND_L_DN, HAND_R_UP],
  };
}

// ------------------------------------------------------------------ 13 wardrobe items (4 directions)

/** A part that can vary across walk frames (either a single static Part or [stand, stepL, stand, stepR]). */
export type AnimatedPart = Part | readonly [Part, Part, Part, Part];

export function resolveAnimPart(part: AnimatedPart | undefined, frame: WalkFrame): Part | null {
  if (!part) return null;
  return Array.isArray(part) ? part[frame] : (part as Part);
}

export type DirItemArt = {
  /** Main layer drawn at the item's slot z-order. */
  main?: AnimatedPart;
  /** Optional hood drawn over the head (hoodie). */
  hood?: Part;
  /** Optional sleeves matching the near/far arms (hoodie). */
  nearSleeves?: AnimatedPart[];
  farSleeves?: AnimatedPart[];
  /** When true, a `back` item draws IN FRONT of the body & hands (e.g. cape when walking up). */
  backOverBody?: boolean;
};

// --- Sneakers (4-frame front/back + side) ---
const SNEAKERS_FRONT_STAND: Part = ITEM_ART.sneakers;
const SNEAKERS_FRONT_L: Part = {
  x: 0,
  y: 14,
  rows: ["..OBO..OBO..", ".OBBO..OBBO.", ".ONNO..OOOO.", ".OOOO......."],
};
const SNEAKERS_FRONT_R: Part = flipPart(SNEAKERS_FRONT_L);
const SNEAKERS_UP_STAND: Part = {
  x: 0,
  y: 14,
  rows: ["..OBO..OBO..", ".OBBO..OBBO.", ".OBBO..OBBO.", ".OOOO..OOOO."],
};
const SNEAKERS_UP_L: Part = {
  x: 0,
  y: 14,
  rows: ["..OBO..OBO..", ".OBBO..OBBO.", ".OBBO..OOOO.", ".OOOO......."],
};
const SNEAKERS_UP_R: Part = flipPart(SNEAKERS_UP_L);
const SNEAKERS_SIDE_STAND: Part = {
  x: 0,
  y: 14,
  rows: ["....OBO.....", "...OBBBO....", "...ONNNO....", "...OOOOO...."],
};
const SNEAKERS_SIDE_STRIDE: Part = {
  x: 0,
  y: 14,
  rows: ["..OBO..OBO..", ".OBBO..OBBBO", ".ONNO..ONNNO", ".OOOO..OOOOO"],
};

// --- Boots (4-frame front/back + side) ---
const BOOTS_FRONT_STAND: Part = ITEM_ART.boots;
const BOOTS_FRONT_L: Part = {
  x: 0,
  y: 14,
  rows: ["..OYO..OYO..", ".OYYO..OYYO.", ".OyyO..OOOO.", ".OOOO......."],
};
const BOOTS_FRONT_R: Part = flipPart(BOOTS_FRONT_L);
const BOOTS_SIDE_STAND: Part = {
  x: 0,
  y: 14,
  rows: ["....OYO.....", "...OYYYO....", "...OyyyO....", "...OOOOO...."],
};
const BOOTS_SIDE_STRIDE: Part = {
  x: 0,
  y: 14,
  rows: ["..OYO..OYO..", ".OYYO..OYYYO", ".OyyO..OyyyO", ".OOOO..OOOOO"],
};

// --- Jeans (4-frame front/back + side) ---
const JEANS_FRONT_STAND: Part = ITEM_ART.jeans;
const JEANS_FRONT_L: Part = {
  x: 0,
  y: 12,
  rows: ["...ODDDDO...", "...ODddDO...", "..ODOOO.OO.."],
};
const JEANS_FRONT_R: Part = flipPart(JEANS_FRONT_L);
const JEANS_SIDE_STAND: Part = {
  x: 0,
  y: 12,
  rows: ["...ODDDDO...", "...ODddDO...", "....ODDO...."],
};
const JEANS_SIDE_STRIDE: Part = {
  x: 0,
  y: 12,
  rows: ["...ODDDDO...", "..OODddDOO..", "..ODOOOODO.."],
};

// --- Shorts (4-frame front/back + side) ---
const SHORTS_FRONT_STAND: Part = ITEM_ART.shorts;
const SHORTS_FRONT_L: Part = {
  x: 0,
  y: 12,
  rows: ["...OGGGGO...", "...OGggGO...", "..OGOOO.OO.."],
};
const SHORTS_FRONT_R: Part = flipPart(SHORTS_FRONT_L);
const SHORTS_SIDE_STAND: Part = {
  x: 0,
  y: 12,
  rows: ["...OGGGGO...", "...OGggGO...", "....OGGO...."],
};
const SHORTS_SIDE_STRIDE: Part = {
  x: 0,
  y: 12,
  rows: ["...OGGGGO...", "..OOGggGOO..", "..OGOOOOGO.."],
};

// --- Hoodie (front, back, side with animated sleeves + 3-angle hood) ---
const HOODIE_FRONT_SL_L: readonly [Part, Part, Part, Part] = [
  { x: 0, y: 11, rows: ["..T", "..t"] },
  { x: 0, y: 10, rows: ["..T", "..t"] },
  { x: 0, y: 11, rows: ["..T", "..t"] },
  { x: 0, y: 12, rows: ["..T", "..t"] },
];
const HOODIE_FRONT_SL_R: readonly [Part, Part, Part, Part] = [
  { x: 9, y: 11, rows: ["T..", "t.."] },
  { x: 9, y: 12, rows: ["T..", "t.."] },
  { x: 9, y: 11, rows: ["T..", "t.."] },
  { x: 9, y: 10, rows: ["T..", "t.."] },
];
const HOODIE_UP_SL_L: readonly [Part, Part, Part, Part] = [
  { x: 0, y: 11, rows: ["..T", "..t"] },
  { x: 0, y: 12, rows: ["..T", "..t"] },
  { x: 0, y: 11, rows: ["..T", "..t"] },
  { x: 0, y: 10, rows: ["..T", "..t"] },
];
const HOODIE_UP_SL_R: readonly [Part, Part, Part, Part] = [
  { x: 9, y: 11, rows: ["T..", "t.."] },
  { x: 9, y: 10, rows: ["T..", "t.."] },
  { x: 9, y: 11, rows: ["T..", "t.."] },
  { x: 9, y: 12, rows: ["T..", "t.."] },
];
const HOODIE_SIDE_NEAR_SL: readonly [Part, Part, Part, Part] = [
  { x: 4, y: 11, rows: ["OO.", "OTO", "OO."] },
  { x: 2, y: 11, rows: ["OO.", "OTO", "OO."] },
  { x: 5, y: 11, rows: ["OO.", "OTO", "OO."] },
  { x: 7, y: 11, rows: [".OO", "OTO", ".OO"] },
];
const HOODIE_SIDE_FAR_SL: readonly [Part, Part, Part, Part] = [
  { x: 0, y: 0, rows: [] },
  { x: 8, y: 11, rows: [".OO", "TtO", ".OO"] },
  { x: 0, y: 0, rows: [] },
  { x: 1, y: 11, rows: ["OO.", "OtT", "OO."] },
];

// --- Cape (front, full back over body, fluttering side cape) ---
const CAPE_SIDE_STAND: Part = {
  x: -3,
  y: 10,
  rows: [
    "....OOORRO",
    "...ORRRRRO",
    "..ORRRRRRO",
    ".ORRRRRRRO",
    ".OrRRRRRrO",
    ".OOOOOOOOO",
  ],
};
const CAPE_SIDE_FLUTTER: Part = {
  x: -4,
  y: 10,
  rows: [
    ".....OOORRO",
    "...OORRRRRO",
    "..ORRRRRRRO",
    ".ORRRRRRRRO",
    "OrrRRRRRRrO",
    "OOOOOOOOOOO",
  ],
};

// --- Scarf (front, back, side with fluttering tail) ---
const SCARF_SIDE_STAND: Part = {
  x: -1,
  y: 10,
  rows: [
    "..OOGGgGGgGO",
    ".OGgOOOOOOOO",
    ".OgGO.......",
    ".OOOO.......",
  ],
};
const SCARF_SIDE_FLUTTER: Part = {
  x: -2,
  y: 10,
  rows: [
    "...OOGGgGGgGO",
    ".OOGgOOOOOOOO",
    "OGgGO........",
    "OOOO.........",
  ],
};

export const ITEM_ART_4DIR: Record<ItemId, Record<"down" | "right" | "up", DirItemArt>> = {
  sneakers: {
    down: { main: [SNEAKERS_FRONT_STAND, SNEAKERS_FRONT_L, SNEAKERS_FRONT_STAND, SNEAKERS_FRONT_R] },
    up: { main: [SNEAKERS_UP_STAND, SNEAKERS_UP_L, SNEAKERS_UP_STAND, SNEAKERS_UP_R] },
    right: { main: [SNEAKERS_SIDE_STAND, SNEAKERS_SIDE_STRIDE, SNEAKERS_SIDE_STAND, SNEAKERS_SIDE_STRIDE] },
  },
  boots: {
    down: { main: [BOOTS_FRONT_STAND, BOOTS_FRONT_L, BOOTS_FRONT_STAND, BOOTS_FRONT_R] },
    up: { main: [BOOTS_FRONT_STAND, BOOTS_FRONT_L, BOOTS_FRONT_STAND, BOOTS_FRONT_R] },
    right: { main: [BOOTS_SIDE_STAND, BOOTS_SIDE_STRIDE, BOOTS_SIDE_STAND, BOOTS_SIDE_STRIDE] },
  },
  jeans: {
    down: { main: [JEANS_FRONT_STAND, JEANS_FRONT_L, JEANS_FRONT_STAND, JEANS_FRONT_R] },
    up: { main: [JEANS_FRONT_STAND, JEANS_FRONT_L, JEANS_FRONT_STAND, JEANS_FRONT_R] },
    right: { main: [JEANS_SIDE_STAND, JEANS_SIDE_STRIDE, JEANS_SIDE_STAND, JEANS_SIDE_STRIDE] },
  },
  shorts: {
    down: { main: [SHORTS_FRONT_STAND, SHORTS_FRONT_L, SHORTS_FRONT_STAND, SHORTS_FRONT_R] },
    up: { main: [SHORTS_FRONT_STAND, SHORTS_FRONT_L, SHORTS_FRONT_STAND, SHORTS_FRONT_R] },
    right: { main: [SHORTS_SIDE_STAND, SHORTS_SIDE_STRIDE, SHORTS_SIDE_STAND, SHORTS_SIDE_STRIDE] },
  },
  shades: {
    down: { main: ITEM_ART.shades },
    up: {},
    right: {
      main: {
        x: 1,
        y: 4,
        rows: [
          "......OOOO.",
          "OOOOOOKSKOO",
          "......OOOO.",
        ],
      },
    },
  },
  beanie: {
    down: { main: ITEM_ART.beanie },
    up: {
      main: {
        x: 0,
        y: -4,
        rows: [
          ".....OO.....",
          "....OWWO....",
          "..OOOOOOOO..",
          ".ORRRRRRRRO.",
          "ORRRRRRRRRRO",
          "ORRRRRRRRRRO",
          "OrrrrrrrrrrO",
          "OOOOOOOOOOOO",
        ],
      },
    },
    right: {
      main: {
        x: 0,
        y: -4,
        rows: [
          "....OO......",
          "...OWWO.....",
          "..OOOOOOOO..",
          ".ORRRRRWRRO.",
          "ORRRRRRRRRRO",
          "ORRRRRRRRRRO",
          "OrrrrrrrrrrO",
          "OOOOOOOOOOOO",
        ],
      },
    },
  },
  scarf: {
    down: { main: ITEM_ART.scarf },
    up: {
      main: {
        x: 0,
        y: 10,
        rows: [
          ".OGGgGGgGGO.",
          "..OOOOOOOO..",
        ],
      },
    },
    right: {
      main: [SCARF_SIDE_STAND, SCARF_SIDE_FLUTTER, SCARF_SIDE_STAND, SCARF_SIDE_FLUTTER],
    },
  },
  crown: {
    down: { main: ITEM_ART.crown },
    up: {
      main: {
        x: 0,
        y: -5,
        rows: [
          "..O..OO..O..",
          ".OYOOYYOOYO.",
          ".OYYYYYYYYO.",
          ".OYYYYYYYYO.",
          ".OyyyyyyyyO.",
        ],
      },
    },
    right: {
      main: {
        x: 0,
        y: -5,
        rows: [
          "..O..OO..O..",
          ".OYOOYYOOYO.",
          ".OYYYYYYYYO.",
          ".OYYYYRYRYO.",
          ".OyyyyyyyyO.",
        ],
      },
    },
  },
  cap: {
    down: { main: ITEM_ART.cap },
    up: {
      main: {
        x: 0,
        y: -2,
        rows: [
          "..OOOOOOOO..",
          ".OBBBBBBBBO.",
          "OBBBBBBBBBBO",
          "OBBBWWWWBBBO",
          "ObbbbbbbbbbO",
          "OOOOOOOOOOOO",
        ],
      },
    },
    right: {
      main: {
        x: 0,
        y: -2,
        rows: [
          "..OOOOOOOO.....",
          ".OBBBBBBBBO....",
          "OBBBBBBWBBBO...",
          "OBBBBBBBBBBO...",
          "ObbbbbbbbbbbbbO",
          "OOOOOOOOOOOOOOO",
        ],
      },
    },
  },
  headphones: {
    down: { main: ITEM_ART.headphones },
    up: { main: ITEM_ART.headphones },
    right: {
      main: {
        x: 0,
        y: -3,
        rows: [
          "...OOOOOO...",
          "..OKKKKKKO..",
          "..OKOOOOOK..",
          "...OK.......",
          "...OK.......",
          "..OOOOO.....",
          ".ORRRRRO....",
          ".ORRRRRO....",
          ".OrrrrrO....",
          "..OOOOO.....",
        ],
      },
    },
  },
  hoodie: {
    down: {
      main: ITEM_ART.hoodie,
      hood: ITEM_ART.hoodie.hood,
      nearSleeves: [HOODIE_FRONT_SL_L, HOODIE_FRONT_SL_R],
    },
    up: {
      main: {
        x: 0,
        y: 10,
        rows: ["..OTTTTTTO..", "...OTTTTO...", "...OTttTO..."],
      },
      hood: {
        x: -1,
        y: -1,
        rows: [
          "..OOOOOOOOOO..",
          ".OTTTTTTTTTTO.",
          "OTTTTTTTTTTTTO",
          "OTTTTTTTTTTTTO",
          "OTTTTTTTTTTTTO",
          "OTTTTTTTTTTTTO",
          "OTTTTTTTTTTTTO",
          "OTTTTTTTTTTTTO",
          "OTTTTTTTTTTTTO",
          "OTttttttttttTO",
          ".OttttttttttO.",
          "..OOOOOOOOOO..",
        ],
      },
      nearSleeves: [HOODIE_UP_SL_L, HOODIE_UP_SL_R],
    },
    right: {
      main: {
        x: 0,
        y: 10,
        rows: ["...OTTTTO...", "...OTTWTO...", "...OTttTO..."],
      },
      hood: {
        x: -1,
        y: -1,
        rows: [
          "..OOOOOOOOOO..",
          ".OTTTTTTTTTTO.",
          "OTTTTTTTTOOO..",
          "OTTTTTTO......",
          "OTTTTTTO......",
          "OTTTTTTO......",
          "OTTTTTTO......",
          "OTTTTTTO......",
          "OTTTTTTO......",
          "OTTTTTTTOOOO..",
          ".OttttttttttO.",
          "..OOOOOOOOOO..",
        ],
      },
      nearSleeves: [HOODIE_SIDE_NEAR_SL],
      farSleeves: [HOODIE_SIDE_FAR_SL],
    },
  },
  cape: {
    down: { main: ITEM_ART.cape },
    up: {
      backOverBody: true,
      main: {
        x: -2,
        y: 10,
        rows: [
          "..OOOOOOOOOOOO..",
          ".ORRRRRRRRRRRRO.",
          "ORRRRRRRRRRRRRRO",
          "ORRRRRRRRRRRRRRO",
          "ORRRRRRRRRRRRRRO",
          "OrRRRRRRRRRRRRrO",
          "OOOOOOOOOOOOOOOO",
        ],
      },
    },
    right: {
      main: [CAPE_SIDE_STAND, CAPE_SIDE_FLUTTER, CAPE_SIDE_STAND, CAPE_SIDE_FLUTTER],
    },
  },
  wizard: {
    down: { main: ITEM_ART.wizard },
    up: {
      main: {
        x: -2,
        y: -8,
        rows: [
          "...OO...........",
          "..OYYO..........",
          "...OOVO.........",
          "....OVVO........",
          "....OVVVO.......",
          "....OVYVVO......",
          "...OVYYYVVO.....",
          "...OVVYVVVVO....",
          "..OVVVVVVYVO....",
          "..OYYYYYYYYYYO..",
          ".OOOOOOOOOOOOOO.",
          "OVVVVVVVVVVVVVVO",
          ".OOOOOOOOOOOOOO.",
        ],
      },
    },
    right: {
      main: {
        x: -3,
        y: -8,
        rows: [
          ".OO..............",
          "OYYO.............",
          "..OOVO...........",
          "...OVVO..........",
          "....OVVVO........",
          "....OVYVVO.......",
          "....OVYYYVVO.....",
          "....OVVVYVVVO....",
          "...OVVVVVVYVVO...",
          "...OYYYYYYYYYYO..",
          "..OOOOOOOOOOOOOO.",
          ".OVVVVVVVVVVVVVVO",
          "..OOOOOOOOOOOOOO.",
        ],
      },
    },
  },
};
