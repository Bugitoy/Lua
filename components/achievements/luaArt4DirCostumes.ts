/**
 * True 4-direction pixel art for all 16 full costumes.
 *
 * Every costume defines bespoke `up` (back) and `right` (side profile, mirrored
 * automatically for `left`) layers, plus animated walk-cycle body/hand variants
 * so all 16 costumes animate cleanly while walking in every direction.
 */
import type { CostumeId } from "@/constants/luaSprites";
import type { CostumeZ, Part } from "@/components/achievements/luaArt";
import { flipPart, type AnimatedPart } from "@/components/achievements/luaArt4DirItems";

export type DirCostumeLayer = {
  z: CostumeZ | "farHands";
  part: AnimatedPart;
  /** Draws a `back` layer OVER the body (e.g. hero cape, backpack, jetpack when walking up). */
  overBody?: boolean;
};

export type DirCostumeView = {
  /** Override `COSTUME_ART[id].hideEyes` for this direction (e.g. visor covers side eye too). */
  hideEyes?: boolean;
  layers: DirCostumeLayer[];
};

/** Helper to turn a 6-row front/back costume body into a 4-frame walking cycle. */
function walkFrontBody(rows: [string, string, string, string, string, string]): AnimatedPart {
  const stand: Part = { x: 0, y: 10, rows };
  const leg = rows[4][3] ?? "2";
  const stepL: Part = {
    x: 0,
    y: 10,
    rows: [rows[0], rows[1], rows[2], rows[3], `..O${leg}OOO.OO..`, "..OOO......."],
  };
  const stepR: Part = flipPart(stepL);
  return [stand, stepL, stand, stepR];
}

/** Helper to turn a 4-row side torso + leg color into a 4-frame side walking body. */
function walkSideBody(
  torso: [string, string, string, string],
  legColor: string,
): AnimatedPart {
  const stand: Part = {
    x: 0,
    y: 10,
    rows: [torso[0], torso[1], torso[2], torso[3], `....O${legColor}${legColor}O....`, "....OOOO...."],
  };
  const stride: Part = {
    x: 0,
    y: 10,
    rows: [
      torso[0],
      torso[1],
      torso[2],
      `..O${torso[3].slice(3, 9)}O..`,
      `..O${legColor}OOOO${legColor}O..`,
      "..OOO..OOO..",
    ],
  };
  return [stand, stride, stand, stride];
}

/** Animated front/back pair of sleeves matching the 4 walk frames. */
function walkFrontHands(
  leftRows: string[],
  rightRows: string[],
  isUp = false,
): DirCostumeLayer[] {
  const l0: Part = { x: 0, y: 11, rows: leftRows };
  const lUp: Part = { x: 0, y: 10, rows: leftRows };
  const lDn: Part = { x: 0, y: 12, rows: leftRows };
  const r0: Part = { x: 9, y: 11, rows: rightRows };
  const rUp: Part = { x: 9, y: 10, rows: rightRows };
  const rDn: Part = { x: 9, y: 12, rows: rightRows };
  return [
    { z: "hands", part: isUp ? [l0, lDn, l0, lUp] : [l0, lUp, l0, lDn] },
    { z: "hands", part: isUp ? [r0, rUp, r0, rDn] : [r0, rDn, r0, rUp] },
  ];
}

/** Animated side-profile near & far sleeves matching the 4 walk frames. */
function walkSideHands(sleeveColor: string, cuffColor = sleeveColor): DirCostumeLayer[] {
  const near: AnimatedPart = [
    { x: 4, y: 11, rows: ["OO.", `O${sleeveColor}O`, `O${cuffColor}O`] },
    { x: 2, y: 11, rows: ["OO.", `O${sleeveColor}O`, `O${cuffColor}O`] },
    { x: 5, y: 11, rows: ["OO.", `O${sleeveColor}O`, `O${cuffColor}O`] },
    { x: 7, y: 11, rows: [".OO", `O${sleeveColor}O`, `O${cuffColor}O`] },
  ];
  const empty: Part = { x: 0, y: 0, rows: [] };
  const far: AnimatedPart = [
    empty,
    { x: 8, y: 11, rows: [".OO", `${sleeveColor}${cuffColor}O`, ".OO"] },
    empty,
    { x: 1, y: 11, rows: ["OO.", `O${cuffColor}${sleeveColor}`, "OO."] },
  ];
  return [
    { z: "farHands", part: far },
    { z: "hands", part: near },
  ];
}

export const COSTUME_ART_4DIR: Record<CostumeId, Record<"down" | "right" | "up", DirCostumeView>> = {
  // 1. Soldier ----------------------------------------------------------------
  soldier: {
    down: {
      layers: [
        {
          z: "body",
          part: walkFrontBody([
            "..O112211O..",
            "...O1131O...",
            "...O4444O...",
            "...O2112O...",
            "..O2OOOO2O..",
            "..OOO..OOO..",
          ]),
        },
        ...walkFrontHands([".O1", "O11"], ["1O.", "11O"]),
        {
          z: "head",
          part: {
            x: -1,
            y: -2,
            rows: [
              "...OOOOOOOO...",
              "..O11121133O..",
              ".O1311121113O.",
              "O112113111211O",
              "OOOOOOOOOOOOOO",
            ],
          },
        },
      ],
    },
    up: {
      layers: [
        {
          z: "body",
          part: walkFrontBody([
            "..O113112O..",
            "...O1211O...",
            "...O4444O...",
            "...O2121O...",
            "..O2OOOO2O..",
            "..OOO..OOO..",
          ]),
        },
        ...walkFrontHands([".O1", "O11"], ["1O.", "11O"], true),
        {
          z: "head",
          part: {
            x: -1,
            y: -2,
            rows: [
              "...OOOOOOOO...",
              "..O11211311O..",
              ".O1211311211O.",
              "O113112111311O",
              "O111211121111O",
              "OOOOOOOOOOOOOO",
            ],
          },
        },
      ],
    },
    right: {
      layers: [
        ...walkSideHands("1"),
        {
          z: "body",
          part: walkSideBody(["...O1131O...", "...O1211O...", "...O4444O...", "...O2112O..."], "2"),
        },
        {
          z: "head",
          part: {
            x: -1,
            y: -2,
            rows: [
              "..OOOOOOOOO...",
              ".O112113111O..",
              "O12113112111O.",
              "O113112111311O",
              "O1121OOOOOOOOO",
              "OOOOO.........",
            ],
          },
        },
      ],
    },
  },

  // 2. Samurai ----------------------------------------------------------------
  samurai: {
    down: {
      layers: [
        {
          z: "body",
          part: walkFrontBody([
            "..O1Y11Y1O..",
            "...O1YY1O...",
            "...O3333O...",
            "...O2YY2O...",
            "..O3OOOO3O..",
            "..OOO..OOO..",
          ]),
        },
        ...walkFrontHands([".O1", "O11"], ["1O.", "11O"]),
        {
          z: "head",
          part: {
            x: -2,
            y: -5,
            rows: [
              "..YO........OY..",
              "..YYO......OYY..",
              "...YYO.OO.OYY...",
              "....OYYRRYYO....",
              "....OO3YY3OO....",
              "...O33333333O...",
              "..O3333333333O..",
              ".OO3OOOOOOOO3OO.",
              "O11O........O11O",
              "O12O........O21O",
              ".OO..........OO.",
            ],
          },
        },
      ],
    },
    up: {
      layers: [
        {
          z: "body",
          part: walkFrontBody([
            "..O11Y111O..",
            "...O1YY1O...",
            "...O3333O...",
            "...O2YY2O...",
            "..O3OOOO3O..",
            "..OOO..OOO..",
          ]),
        },
        ...walkFrontHands([".O1", "O11"], ["1O.", "11O"], true),
        {
          z: "head",
          part: {
            x: -2,
            y: -5,
            rows: [
              "..YO........OY..",
              "..YYO......OYY..",
              "...YYO....OYY...",
              "....OO3333OO....",
              "...O33333333O...",
              "..O3333333333O..",
              "..O3333333333O..",
              ".O111111111111O.",
              "O12222222222221O",
              "O11111111111111O",
              ".OOOOOOOOOOOOOO.",
            ],
          },
        },
      ],
    },
    right: {
      layers: [
        ...walkSideHands("1"),
        {
          z: "body",
          part: walkSideBody(["...O1YY1O...", "...O1YY1O...", "...O3333O...", "...O2YY2O..."], "3"),
        },
        {
          z: "head",
          part: {
            x: -2,
            y: -5,
            rows: [
              "...........OO...",
              "..........OYYO..",
              ".........OYYO...",
              ".....OOO.OYYO...",
              "...OO333OOYO....",
              "..O33333333RO...",
              ".O33333333333O..",
              "O1113OOOOOOOOOO.",
              "O1221O..........",
              "O111O...........",
              ".OOO............",
            ],
          },
        },
      ],
    },
  },

  // 3. Office -----------------------------------------------------------------
  office: {
    down: {
      layers: [
        {
          z: "body",
          part: walkFrontBody([
            "..O1NRN1O...",
            "...O1RR1O...",
            "...O1RR1O...",
            "...O1111O...",
            "..O2OOOO2O..",
            "..OOO..OOO..",
          ]),
        },
        ...walkFrontHands([".O1", "O1N"], ["1O.", "N1O"]),
        {
          z: "head",
          part: {
            x: 0,
            y: -1,
            rows: ["..OOOOOOOO..", ".O33433333O.", "O333O433333O", "O3O......O3O"],
          },
        },
      ],
    },
    up: {
      layers: [
        {
          z: "body",
          part: walkFrontBody([
            "..O111111O..",
            "...O1111O...",
            "...O1111O...",
            "...O1221O...",
            "..O2OOOO2O..",
            "..OOO..OOO..",
          ]),
        },
        ...walkFrontHands([".O1", "O1N"], ["1O.", "N1O"], true),
        {
          z: "head",
          part: {
            x: 0,
            y: -1,
            rows: [
              "..OOOOOOOO..",
              ".O33433333O.",
              "O3333433333O",
              "O3333333333O",
              "O3333333333O",
              "O3333333333O",
              ".OOOOOOOOOO.",
            ],
          },
        },
      ],
    },
    right: {
      layers: [
        ...walkSideHands("1", "N"),
        {
          z: "body",
          part: walkSideBody(["...O11NRO...", "...O11R1O...", "...O1111O...", "...O1111O..."], "2"),
        },
        {
          z: "head",
          part: {
            x: 0,
            y: -1,
            rows: [
              "..OOOOOOOO..",
              ".O33433333O.",
              "O3333433333O",
              "O333333OO33O",
              "O3333O......",
              "O333O.......",
              ".OOO........",
            ],
          },
        },
      ],
    },
  },

  // 4. Ninja ------------------------------------------------------------------
  ninja: {
    down: {
      layers: [
        { z: "back", part: { x: 9, y: 1, rows: ["...OO", "..ORO", ".ORRO", "ORrO.", "OOO.."] } },
        {
          z: "body",
          part: walkFrontBody([
            "..O111111O..",
            "...O1311O...",
            "...ORRRRO...",
            "...O1111O...",
            "..O2OOOO2O..",
            "..OOO..OOO..",
          ]),
        },
        ...walkFrontHands([".O1", "O11"], ["1O.", "11O"]),
        {
          z: "head",
          part: {
            x: 0,
            y: 0,
            rows: [
              ".OOOOOOOOOO.",
              "O1111111111O",
              "ORRRRRRRRRRO",
              "O1111111111O",
              "",
              "",
              "",
              "O1111111111O",
              "O1111111111O",
              ".OOOOOOOOOO.",
            ],
          },
        },
      ],
    },
    up: {
      layers: [
        {
          z: "body",
          part: walkFrontBody([
            "..O111111O..",
            "...O1131O...",
            "...ORRRRO...",
            "...O1111O...",
            "..O2OOOO2O..",
            "..OOO..OOO..",
          ]),
        },
        ...walkFrontHands([".O1", "O11"], ["1O.", "11O"], true),
        {
          z: "head",
          part: {
            x: 0,
            y: 0,
            rows: [
              ".OOOOOOOOOO.",
              "O1111111111O",
              "ORRRRRRRRRRO",
              "O111ORRO111O",
              "O11OROrRO11O",
              "O11OrO1RO11O",
              "O111OO1OO11O",
              "O1111111111O",
              "O1111111111O",
              ".OOOOOOOOOO.",
            ],
          },
        },
      ],
    },
    right: {
      layers: [
        {
          z: "back",
          part: [
            { x: -4, y: 2, rows: ["..OOO", ".ORRO", "ORrO.", "OOO.."] },
            { x: -5, y: 2, rows: ["...OOO", ".OORRO", "ORrOO.", "OOO..."] },
            { x: -4, y: 2, rows: ["..OOO", ".ORRO", "ORrO.", "OOO.."] },
            { x: -5, y: 2, rows: ["...OOO", ".OORRO", "ORrOO.", "OOO..."] },
          ],
        },
        ...walkSideHands("1"),
        {
          z: "body",
          part: walkSideBody(["...O1111O...", "...O1311O...", "...ORRRRO...", "...O1111O..."], "2"),
        },
        {
          z: "head",
          part: {
            x: 0,
            y: 0,
            rows: [
              ".OOOOOOOOOO.",
              "O1111111111O",
              "ORRRRRRRRRRO",
              "O1111111111O",
              "O11111O.....",
              "O11111O.....",
              "O11111O.....",
              "O1111111111O",
              "O1111111111O",
              ".OOOOOOOOOO.",
            ],
          },
        },
      ],
    },
  },

  // 5. Spy --------------------------------------------------------------------
  spy: {
    down: {
      layers: [
        {
          z: "body",
          part: walkFrontBody([
            "..O1N3N1O...",
            "...O1311O...",
            "...O2222O...",
            "...O1111O...",
            "..O3OOOO3O..",
            "..OOO..OOO..",
          ]),
        },
        ...walkFrontHands([".O1", "O11"], ["1O.", "11O"]),
        {
          z: "head",
          part: {
            x: -2,
            y: -3,
            rows: [
              "....OOOOOOOO....",
              "...O33343333O...",
              "...O33333333O...",
              "..O4444444444O..",
              "OOOOOOOOOOOOOOOO",
            ],
          },
        },
        {
          z: "head",
          part: { x: 0, y: 4, rows: ["OOOOOOOOOOOO", ".O3S3OO3S3O.", "..OOO..OOO.."] },
        },
      ],
    },
    up: {
      layers: [
        {
          z: "body",
          part: walkFrontBody([
            "..O111111O..",
            "...O1111O...",
            "...O2222O...",
            "...O1111O...",
            "..O3OOOO3O..",
            "..OOO..OOO..",
          ]),
        },
        ...walkFrontHands([".O1", "O11"], ["1O.", "11O"], true),
        {
          z: "head",
          part: {
            x: -2,
            y: -3,
            rows: [
              "....OOOOOOOO....",
              "...O33333333O...",
              "...O33333333O...",
              "..O4444444444O..",
              "OOOOOOOOOOOOOOOO",
            ],
          },
        },
      ],
    },
    right: {
      layers: [
        ...walkSideHands("1"),
        {
          z: "body",
          part: walkSideBody(["...O11N3O...", "...O1131O...", "...O2222O...", "...O1111O..."], "3"),
        },
        {
          z: "head",
          part: {
            x: -2,
            y: -3,
            rows: [
              "...OOOOOOOO.....",
              "..O33334333O....",
              "..O33333333O....",
              ".O4444444444O...",
              "OOOOOOOOOOOOOOOO",
            ],
          },
        },
        {
          z: "head",
          part: { x: 1, y: 4, rows: ["......OOOO.", "OOOOOO3S3OO", "......OOOO."] },
        },
      ],
    },
  },

  // 6. Student ----------------------------------------------------------------
  student: {
    down: {
      layers: [
        {
          z: "back",
          part: {
            x: -2,
            y: 10,
            rows: ["O55O........O55O", "O56O........O65O", "O55O........O55O", "OOOO........OOOO"],
          },
        },
        {
          z: "body",
          part: walkFrontBody([
            ".O.NN1NNO...",
            "...O1111O...",
            "...O5115O...",
            "...O2222O...",
            "..O2OOOO2O..",
            "..OOO..OOO..",
          ]),
        },
        ...walkFrontHands([".O1", "O11"], ["1O.", "11O"]),
        {
          z: "head",
          part: {
            x: 0,
            y: -2,
            rows: [
              "...O..O.O...",
              "..O3OO3O3O..",
              ".O33333333O.",
              "O3343333433O",
              "O33O3O33O33O",
            ],
          },
        },
      ],
    },
    up: {
      layers: [
        {
          z: "body",
          part: walkFrontBody([
            "..O111111O..",
            "...O1111O...",
            "...O1111O...",
            "...O2222O...",
            "..O2OOOO2O..",
            "..OOO..OOO..",
          ]),
        },
        ...walkFrontHands([".O1", "O11"], ["1O.", "11O"], true),
        {
          z: "back",
          overBody: true,
          part: {
            x: 1,
            y: 10,
            rows: [
              "..OOOOOO..",
              ".O555555O.",
              ".O566665O.",
              ".O555555O.",
              "..OOOOOO..",
            ],
          },
        },
        {
          z: "head",
          part: {
            x: 0,
            y: -2,
            rows: [
              "...O.O..O...",
              "..O3O3OO3O..",
              ".O33333333O.",
              "O3343333433O",
              "O3333333333O",
              "O3333333333O",
              "O3333333333O",
              ".OOOOOOOOOO.",
            ],
          },
        },
      ],
    },
    right: {
      layers: [
        {
          z: "back",
          part: {
            x: -1,
            y: 10,
            rows: [".OOO.", "O555O", "O565O", "O555O", ".OOO."],
          },
        },
        ...walkSideHands("1"),
        {
          z: "body",
          part: walkSideBody(["...O11NNO...", "...O1511O...", "...O1111O...", "...O2222O..."], "2"),
        },
        {
          z: "head",
          part: {
            x: 0,
            y: -2,
            rows: [
              "...O.O..O...",
              "..O3O3OO3O..",
              ".O33333333O.",
              "O3343333433O",
              "O333333OO3O.",
              "O3333O......",
              "O333O.......",
              ".OOO........",
            ],
          },
        },
      ],
    },
  },

  // 7. Astronaut --------------------------------------------------------------
  astronaut: {
    down: {
      hideEyes: true,
      layers: [
        {
          z: "back",
          part: {
            x: -1,
            y: 10,
            rows: ["OO..........OO", "O2O........O2O", "O2O........O2O", "OOO........OOO"],
          },
        },
        {
          z: "body",
          part: walkFrontBody([
            "..O111111O..",
            "...O3BR1O...",
            "...O1111O...",
            "...O2222O...",
            "..O1OOOO1O..",
            "..OOO..OOO..",
          ]),
        },
        ...walkFrontHands([".O1", "O11", ".OO"], ["1O.", "11O", "OO."]),
        {
          z: "head",
          part: {
            x: -1,
            y: -1,
            rows: [
              "..OOOOOOOOOO..",
              ".O1111111111O.",
              "O112222222211O",
              "O12444444442OO",
              "O1244S444442OO",
              "O124S4444442OO",
              "O124444444421O",
              "O124444444421O",
              "O112222222211O",
              ".O1111111111O.",
              "..O33333333O..",
              "...OOOOOOOO...",
            ],
          },
        },
      ],
    },
    up: {
      hideEyes: true,
      layers: [
        {
          z: "body",
          part: walkFrontBody([
            "..O111111O..",
            "...O1111O...",
            "...O1111O...",
            "...O2222O...",
            "..O1OOOO1O..",
            "..OOO..OOO..",
          ]),
        },
        ...walkFrontHands([".O1", "O11", ".OO"], ["1O.", "11O", "OO."], true),
        {
          z: "back",
          overBody: true,
          part: {
            x: 1,
            y: 10,
            rows: [
              ".OOOOOOOO.",
              "O21111112O",
              "O22233222O",
              "O21111112O",
              ".OOOOOOOO.",
            ],
          },
        },
        {
          z: "head",
          part: {
            x: -1,
            y: -1,
            rows: [
              "..OOOOOOOOOO..",
              ".O1111111111O.",
              "O111111111111O",
              "O111112211111O",
              "O111112211111O",
              "O111111111111O",
              "O111111111111O",
              "O112222222211O",
              "O112222222211O",
              ".O1111111111O.",
              "..O33333333O..",
              "...OOOOOOOO...",
            ],
          },
        },
      ],
    },
    right: {
      hideEyes: true,
      layers: [
        {
          z: "back",
          part: { x: -1, y: 10, rows: [".OOO.", "O212O", "O232O", "O212O", ".OOO."] },
        },
        ...walkSideHands("1", "1"),
        {
          z: "body",
          part: walkSideBody(["...O1111O...", "...O113BO...", "...O1111O...", "...O2222O..."], "1"),
        },
        {
          z: "head",
          part: {
            x: -1,
            y: -1,
            rows: [
              "..OOOOOOOOOO..",
              ".O1111111111O.",
              "O111112222211O",
              "O111124444442O",
              "O1111244S4442O",
              "O111124S44442O",
              "O111124444442O",
              "O111124444442O",
              "O111112222211O",
              ".O1111111111O.",
              "..O33333333O..",
              "...OOOOOOOO...",
            ],
          },
        },
      ],
    },
  },

  // 8. Knight -----------------------------------------------------------------
  knight: {
    down: {
      hideEyes: true,
      layers: [
        {
          z: "body",
          part: walkFrontBody([
            "..O132231O..",
            "...O1RR1O...",
            "...O2RR2O...",
            "...O4444O...",
            "..O2OOOO2O..",
            "..OOO..OOO..",
          ]),
        },
        ...walkFrontHands([".O1", "O12", ".OO"], ["1O.", "21O", "OO."]),
        { z: "head", part: { x: 0, y: -4, rows: ["....OOO.....", "...ORRrO....", "..ORRrO.....", "...OOO......"] } },
        {
          z: "head",
          part: {
            x: 0,
            y: -1,
            rows: [
              ".OOOOOOOOOO.",
              "O3333333332O",
              "O3111111112O",
              "O3111111112O",
              "O3111111112O",
              "OOOOOOOOOOOO",
              "O1KKKKKKKK2O",
              "OOOOOOOOOOOO",
              "O3112112112O",
              "O1222222224O",
              ".OOOOOOOOOO.",
            ],
          },
        },
      ],
    },
    up: {
      hideEyes: true,
      layers: [
        {
          z: "body",
          part: walkFrontBody([
            "..O132231O..",
            "...O1221O...",
            "...O2222O...",
            "...O4444O...",
            "..O2OOOO2O..",
            "..OOO..OOO..",
          ]),
        },
        ...walkFrontHands([".O1", "O12", ".OO"], ["1O.", "21O", "OO."], true),
        {
          z: "head",
          part: {
            x: 0,
            y: -1,
            rows: [
              ".OOOOOOOOOO.",
              "O3333333332O",
              "O3111111112O",
              "O3111111112O",
              "O3111111112O",
              "O3112222112O",
              "O3112222112O",
              "O1222222224O",
              "O1222222224O",
              "O1222222224O",
              ".OOOOOOOOOO.",
            ],
          },
        },
        {
          z: "head",
          part: {
            x: 4,
            y: -4,
            rows: [".OO.", "ORRO", "ORrO", "ORrO", "OrrO", ".OO."],
          },
        },
      ],
    },
    right: {
      hideEyes: true,
      layers: [
        ...walkSideHands("1", "2"),
        {
          z: "body",
          part: walkSideBody(["...O1321O...", "...O12R1O...", "...O22R2O...", "...O4444O..."], "2"),
        },
        {
          z: "head",
          part: {
            x: -2,
            y: -4,
            rows: [
              "....OOOOO...",
              "..OORRRRRO..",
              ".ORRrOOOO...",
              "OrrO........",
              ".OO.........",
            ],
          },
        },
        {
          z: "head",
          part: {
            x: 0,
            y: -1,
            rows: [
              ".OOOOOOOOOO.",
              "O3333333332O",
              "O3111111112O",
              "O3111111112O",
              "O3111111112O",
              "O311OOOOOOOO",
              "O311OKKKKKKO",
              "O311OOOOOOOO",
              "O3111121121O",
              "O1222222224O",
              ".OOOOOOOOOO.",
            ],
          },
        },
      ],
    },
  },

  // 9. Pirate -----------------------------------------------------------------
  pirate: {
    down: {
      layers: [
        {
          z: "body",
          part: walkFrontBody([
            "..ORNRNRO...",
            "...ONRNRO...",
            "...O4Y44O...",
            "...O3333O...",
            "..O1OOOO1O..",
            "..OOO..OOO..",
          ]),
        },
        ...walkFrontHands([".OR", "ONN"], ["RO.", "NNO"]),
        {
          z: "head",
          part: {
            x: -2,
            y: -4,
            rows: [
              "......OOOO......",
              "....OO1111OO....",
              "O..O11122111O..O",
              "OOO1112121111OOO",
              "O1111111111111YO",
              ".OYYYYYYYYYYYYO.",
              "..OOOOOOOOOOOO..",
            ],
          },
        },
        {
          z: "head",
          part: {
            x: 0,
            y: 3,
            rows: ["OOOOOOOOOOOO", "...O1O......", "..O111O.....", "..O111O.....", "...OOO......"],
          },
        },
      ],
    },
    up: {
      layers: [
        {
          z: "body",
          part: walkFrontBody([
            "..ORNRNRO...",
            "...ONRNRO...",
            "...O4444O...",
            "...O3333O...",
            "..O1OOOO1O..",
            "..OOO..OOO..",
          ]),
        },
        ...walkFrontHands([".OR", "ONN"], ["RO.", "NNO"], true),
        {
          z: "head",
          part: {
            x: -2,
            y: -4,
            rows: [
              "......OOOO......",
              "....OO1111OO....",
              "O..O11111111O..O",
              "OOO1111111111OOO",
              "O1111111111111YO",
              ".OYYYYYYYYYYYYO.",
              "..OOOOOOOOOOOO..",
            ],
          },
        },
        { z: "head", part: { x: 0, y: 3, rows: ["OOOOOOOOOOOO"] } },
      ],
    },
    right: {
      layers: [
        ...walkSideHands("R", "N"),
        {
          z: "body",
          part: walkSideBody(["...ORNRNO...", "...ONRNRO...", "...O44Y4O...", "...O3333O..."], "1"),
        },
        {
          z: "head",
          part: {
            x: -2,
            y: -4,
            rows: [
              ".....OOOOO......",
              "...OO11111OO....",
              "..O111111221O...",
              "OO11111111111OO.",
              "O1111111111111YO",
              ".OYYYYYYYYYYYYO.",
              "..OOOOOOOOOOOO..",
            ],
          },
        },
        {
          z: "head",
          part: { x: 0, y: 3, rows: ["OOOOOOOOOOOO", ".......O1O..", "......O111O.", "......O111O.", ".......OOO.."] },
        },
      ],
    },
  },

  // 10. Chef ------------------------------------------------------------------
  chef: {
    down: {
      layers: [
        {
          z: "body",
          part: walkFrontBody([
            "..ORRRRRRO..",
            "...O1RR2O...",
            "...O1312O...",
            "...O1312O...",
            "..O3OOOO3O..",
            "..OOO..OOO..",
          ]),
        },
        ...walkFrontHands([".O1", "O12"], ["1O.", "21O"]),
        {
          z: "head",
          part: {
            x: 0,
            y: -7,
            rows: [
              "..OOO.OOO...",
              ".O111O111O..",
              "O1111111112O",
              "O1111211112O",
              "O1121111112O",
              ".O11111112O.",
              ".O11211121O.",
              ".OOOOOOOOOO.",
              ".O22222222O.",
              ".OOOOOOOOOO.",
            ],
          },
        },
      ],
    },
    up: {
      layers: [
        {
          z: "body",
          part: walkFrontBody([
            "..ORRRRRRO..",
            "...O1112O...",
            "...O1112O...",
            "...O1112O...",
            "..O3OOOO3O..",
            "..OOO..OOO..",
          ]),
        },
        ...walkFrontHands([".O1", "O12"], ["1O.", "21O"], true),
        {
          z: "head",
          part: {
            x: 0,
            y: -7,
            rows: [
              "..OOO.OOO...",
              ".O111O111O..",
              "O1111111112O",
              "O1111121112O",
              "O1112111112O",
              ".O11111112O.",
              ".O11121121O.",
              ".OOOOOOOOOO.",
              ".O22222222O.",
              ".OOOOOOOOOO.",
            ],
          },
        },
      ],
    },
    right: {
      layers: [
        ...walkSideHands("1", "2"),
        {
          z: "body",
          part: walkSideBody(["...ORRRRO...", "...O11RRO...", "...O1131O...", "...O1131O..."], "3"),
        },
        {
          z: "head",
          part: {
            x: 0,
            y: -7,
            rows: [
              "..OOO.OOO...",
              ".O111O111O..",
              "O1111111112O",
              "O1111211112O",
              "O1111112112O",
              ".O11111112O.",
              ".O11211112O.",
              ".OOOOOOOOOO.",
              ".O22222222O.",
              ".OOOOOOOOOO.",
            ],
          },
        },
      ],
    },
  },

  // 11. Firefighter -----------------------------------------------------------
  firefighter: {
    down: {
      layers: [
        {
          z: "body",
          part: walkFrontBody([
            "..O111111O..",
            "...O1O11O...",
            "...O3333O...",
            "...O1111O...",
            "..O2OOOO2O..",
            "..OOO..OOO..",
          ]),
        },
        ...walkFrontHands([".O1", "O13", ".OO"], ["1O.", "31O", "OO."]),
        {
          z: "head",
          part: {
            x: -2,
            y: -3,
            rows: [
              ".....OOOOOO.....",
              "...OORRRRRROO...",
              "..ORRRR44RRRRO..",
              "..ORRRR44RRRRO..",
              "OOOOOOOOOOOOOOOO",
              "OrrrrrrrrrrrrrrO",
              ".OOOOOOOOOOOOOO.",
            ],
          },
        },
      ],
    },
    up: {
      layers: [
        {
          z: "body",
          part: walkFrontBody([
            "..O111111O..",
            "...O1111O...",
            "...O3333O...",
            "...O1111O...",
            "..O2OOOO2O..",
            "..OOO..OOO..",
          ]),
        },
        ...walkFrontHands([".O1", "O13", ".OO"], ["1O.", "31O", "OO."], true),
        {
          z: "head",
          part: {
            x: -2,
            y: -3,
            rows: [
              ".....OOOOOO.....",
              "...OORRRRRROO...",
              "..ORRRRRRRRRRO..",
              "..ORRRRRRRRRRO..",
              "OOOOOOOOOOOOOOOO",
              "OrrrrrrrrrrrrrrO",
              "OrrrrrrrrrrrrrrO",
              ".OOOOOOOOOOOOOO.",
            ],
          },
        },
      ],
    },
    right: {
      layers: [
        ...walkSideHands("1", "3"),
        {
          z: "body",
          part: walkSideBody(["...O1111O...", "...O1111O...", "...O3333O...", "...O1111O..."], "2"),
        },
        {
          z: "head",
          part: {
            x: -3,
            y: -3,
            rows: [
              "......OOOOOO.....",
              "....OORRRRRROO...",
              "...ORRRRRRRR44O..",
              "...ORRRRRRRR44O..",
              "..OOOOOOOOOOOOOOO",
              ".OrrrrrrrrrrrrrrO",
              "OrrrrrOOOOOOOOOO.",
              "OOOOOO...........",
            ],
          },
        },
      ],
    },
  },

  // 12. Doctor ----------------------------------------------------------------
  doctor: {
    down: {
      layers: [
        {
          z: "body",
          part: walkFrontBody([
            "..O1533551O.",
            "...O1351O...",
            "...O1331O...",
            "...O1441O...",
            "..O4OOOO4O..",
            "..OOO..OOO..",
          ]),
        },
        ...walkFrontHands([".O1", "O12"], ["1O.", "21O"]),
        {
          z: "head",
          part: {
            x: 0,
            y: -2,
            rows: ["....OOOO....", "...O3333O...", "..O333333O..", ".O33333333O."],
          },
        },
        {
          z: "head",
          part: {
            x: 0,
            y: 6,
            rows: ["O.OOOOOOOO.O", "OO33333333OO", ".O34444443O.", "..OOOOOOOO.."],
          },
        },
      ],
    },
    up: {
      layers: [
        {
          z: "body",
          part: walkFrontBody([
            "..O111111O..",
            "...O1111O...",
            "...O1121O...",
            "...O1111O...",
            "..O4OOOO4O..",
            "..OOO..OOO..",
          ]),
        },
        ...walkFrontHands([".O1", "O12"], ["1O.", "21O"], true),
        {
          z: "head",
          part: {
            x: 0,
            y: -2,
            rows: ["....OOOO....", "...O3333O...", "..O333333O..", ".O33333333O."],
          },
        },
        { z: "head", part: { x: 0, y: 7, rows: ["O1111111111O"] } },
      ],
    },
    right: {
      layers: [
        ...walkSideHands("1", "2"),
        {
          z: "body",
          part: walkSideBody(["...O1531O...", "...O1131O...", "...O1131O...", "...O1141O..."], "4"),
        },
        {
          z: "head",
          part: {
            x: 0,
            y: -2,
            rows: ["....OOOO....", "...O3333O...", "..O333333O..", ".O33333333O."],
          },
        },
        {
          z: "head",
          part: {
            x: 0,
            y: 6,
            rows: [".....OOOOOOO", "OOOOO333333O", ".....O34443O", "......OOOOOO"],
          },
        },
      ],
    },
  },

  // 13. Cowboy ----------------------------------------------------------------
  cowboy: {
    down: {
      layers: [
        {
          z: "body",
          part: walkFrontBody([
            "..ORRRRRRO..",
            "...O2RR2O...",
            "...O2442O...",
            "...OyYYyO...",
            "..O4OOOO4O..",
            "..OOO..OOO..",
          ]),
        },
        ...walkFrontHands([".O4", "O44"], ["4O.", "44O"]),
        {
          z: "head",
          part: {
            x: -3,
            y: -4,
            rows: [
              "......OO..OO......",
              ".....O11OO11O.....",
              ".....O111111O.....",
              ".....O111111O.....",
              ".....O222222O.....",
              "OO..OO111111OO..OO",
              "O1OO1111111111OO1O",
              ".O11111111111111O.",
              "..OOOOOOOOOOOOOO..",
            ],
          },
        },
      ],
    },
    up: {
      layers: [
        {
          z: "body",
          part: walkFrontBody([
            "..ORRRRRRO..",
            "...O2222O...",
            "...O2222O...",
            "...Oy22yO...",
            "..O4OOOO4O..",
            "..OOO..OOO..",
          ]),
        },
        ...walkFrontHands([".O4", "O44"], ["4O.", "44O"], true),
        {
          z: "head",
          part: {
            x: -3,
            y: -4,
            rows: [
              "......OO..OO......",
              ".....O11OO11O.....",
              ".....O111111O.....",
              ".....O111111O.....",
              ".....O222222O.....",
              "OO..OO111111OO..OO",
              "O1OO1111111111OO1O",
              ".O11111111111111O.",
              "..OOOOOOOOOOOOOO..",
            ],
          },
        },
      ],
    },
    right: {
      layers: [
        ...walkSideHands("4"),
        {
          z: "body",
          part: walkSideBody(["...ORRRRO...", "...O22RRO...", "...O2242O...", "...OyYYyO..."], "4"),
        },
        {
          z: "head",
          part: {
            x: -3,
            y: -4,
            rows: [
              ".....OOOOOOO......",
              "....O1111111O.....",
              "....O1111111O.....",
              "....O1111111O.....",
              "....O2222222O.....",
              "OO.OO1111111OO..OO",
              "O1OO1111111111OO1O",
              ".O11111111111111O.",
              "..OOOOOOOOOOOOOO..",
            ],
          },
        },
      ],
    },
  },

  // 14. Robot -----------------------------------------------------------------
  robot: {
    down: {
      hideEyes: true,
      layers: [
        { z: "body", part: { x: 0, y: 12, rows: ["...O1G1O...", "...OR22BO..."] } },
        { z: "head", part: { x: 0, y: -3, rows: [".....OO.....", ".....RO.....", ".....OO....."] } },
        {
          z: "head",
          part: {
            x: 0,
            y: 4,
            rows: ["..OOO..OOO..", "..OSO..OSO..", "..OOO..OOO..", "............", "...OOOOOO..."],
          },
        },
        {
          z: "head",
          part: { x: -1, y: 3, rows: ["OO..........OO", "1O..........O1", "OO..........OO"] },
        },
      ],
    },
    up: {
      hideEyes: true,
      layers: [
        { z: "body", part: { x: 0, y: 12, rows: ["...O111O...", "...O121O..."] } },
        { z: "head", part: { x: 0, y: -3, rows: [".....OO.....", ".....RO.....", ".....OO....."] } },
        {
          z: "head",
          part: { x: -1, y: 3, rows: ["OO..........OO", "1O..........O1", "OO..........OO"] },
        },
      ],
    },
    right: {
      hideEyes: true,
      layers: [
        { z: "body", part: { x: 0, y: 12, rows: ["....O1GO...", "....OR2O..."] } },
        { z: "head", part: { x: 0, y: -3, rows: [".....OO.....", ".....RO.....", ".....OO....."] } },
        {
          z: "head",
          part: {
            x: 0,
            y: 4,
            rows: ["........OOO.", "........OSO.", "........OOO.", "............", "........OOO."],
          },
        },
        {
          z: "head",
          part: { x: 1, y: 4, rows: ["OO", "1O", "OO"] },
        },
      ],
    },
  },

  // 15. Viking ----------------------------------------------------------------
  viking: {
    down: {
      layers: [
        {
          z: "body",
          part: walkFrontBody([
            "..O666666O..",
            "...O6YY6O...",
            "...O6666O...",
            "...O2222O...",
            "..O6OOOO6O..",
            "..OOO..OOO..",
          ]),
        },
        ...walkFrontHands([".O6", "O66"], ["6O.", "66O"]),
        {
          z: "head",
          part: {
            x: -3,
            y: -4,
            rows: [
              "O................O",
              "O5O............O5O",
              "O55O..OOOOOO..O55O",
              ".O55OO111111OO55O.",
              "..OO1111111111OO..",
              "...OYYYYYYYYYYO...",
              "....OOOOOOOOOO....",
            ],
          },
        },
        {
          z: "head",
          part: {
            x: 0,
            y: 6,
            rows: [
              "O3333333333O",
              "O3O333333O3O",
              "O3343333433O",
              ".O33333333O.",
              "..O333333O..",
              "...OOOOOO...",
            ],
          },
        },
      ],
    },
    up: {
      layers: [
        {
          z: "body",
          part: walkFrontBody([
            "..O666666O..",
            "...O6666O...",
            "...O6666O...",
            "...O2222O...",
            "..O6OOOO6O..",
            "..OOO..OOO..",
          ]),
        },
        ...walkFrontHands([".O6", "O66"], ["6O.", "66O"], true),
        {
          z: "head",
          part: {
            x: -3,
            y: -4,
            rows: [
              "O................O",
              "O5O............O5O",
              "O55O..OOOOOO..O55O",
              ".O55OO111111OO55O.",
              "..OO1111111111OO..",
              "...OYYYYYYYYYYO...",
              "....OOOOOOOOOO....",
            ],
          },
        },
      ],
    },
    right: {
      layers: [
        ...walkSideHands("6"),
        {
          z: "body",
          part: walkSideBody(["...O6666O...", "...O66Y6O...", "...O6666O...", "...O2222O..."], "6"),
        },
        {
          z: "head",
          part: {
            x: -1,
            y: -4,
            rows: [
              ".......OO.....",
              "......O5O.....",
              "..OOOOO55O....",
              ".O1111155O....",
              "O111111111OO..",
              "OYYYYYYYYYYO..",
              ".OOOOOOOOOO...",
            ],
          },
        },
        {
          z: "head",
          part: {
            x: 5,
            y: 6,
            rows: ["..OOOOO", ".O3333O", ".O3433O", ".O3333O", "..O33O.", "...OO.."],
          },
        },
      ],
    },
  },

  // 16. Hero ------------------------------------------------------------------
  hero: {
    down: {
      layers: [
        {
          z: "back",
          part: {
            x: -2,
            y: 10,
            rows: [
              ".OrRRRRRRRRRRrO.",
              ".ORRRRRRRRRRRRO.",
              "ORRRRRRRRRRRRRRO",
              "OrRRRRRRRRRRRRrO",
              "OOOOOOOOOOOOOOOO",
            ],
          },
        },
        {
          z: "body",
          part: walkFrontBody([
            "..O1RYR1O...",
            "...O1YR1O...",
            "...OYYYYO...",
            "...O1111O...",
            "..ORRRRRRO..",
            "..OOO..OOO..",
          ]),
        },
        ...walkFrontHands([".O1", "O11", ".OO"], ["1O.", "11O", "OO."]),
        {
          z: "head",
          part: {
            x: 0,
            y: 3,
            rows: ["OOOOOOOOOOOO", "O11.1111.11O", "O11.1111.11O", ".OOOOOOOOOO."],
          },
        },
      ],
    },
    up: {
      layers: [
        {
          z: "body",
          part: walkFrontBody([
            "..O111111O..",
            "...O1111O...",
            "...OYYYYO...",
            "...O1111O...",
            "..ORRRRRRO..",
            "..OOO..OOO..",
          ]),
        },
        ...walkFrontHands([".O1", "O11", ".OO"], ["1O.", "11O", "OO."], true),
        {
          z: "back",
          overBody: true,
          part: {
            x: -2,
            y: 10,
            rows: [
              "..OOOOOOOOOOOO..",
              ".ORRRRRRRRRRRRO.",
              "ORRRRRRRRRRRRRRO",
              "ORRRRRRRRRRRRRRO",
              "OrRRRRRRRRRRRRrO",
              "OOOOOOOOOOOOOOOO",
            ],
          },
        },
        {
          z: "head",
          part: { x: 0, y: 3, rows: ["OOOOOOOOOOOO", "O1111111111O", "O1111111111O", ".OOOOOOOOOO."] },
        },
      ],
    },
    right: {
      layers: [
        {
          z: "back",
          part: [
            { x: -3, y: 10, rows: ["....OOORRO", "...ORRRRRO", "..ORRRRRRO", ".ORRRRRRRO", ".OOOOOOOOO"] },
            { x: -4, y: 10, rows: [".....OOORRO", "...OORRRRRO", "..ORRRRRRRO", "OrrRRRRRRrO", "OOOOOOOOOOO"] },
            { x: -3, y: 10, rows: ["....OOORRO", "...ORRRRRO", "..ORRRRRRO", ".ORRRRRRRO", ".OOOOOOOOO"] },
            { x: -4, y: 10, rows: [".....OOORRO", "...OORRRRRO", "..ORRRRRRRO", "OrrRRRRRRrO", "OOOOOOOOOOO"] },
          ],
        },
        ...walkSideHands("1", "1"),
        {
          z: "body",
          part: walkSideBody(["...O11RYO...", "...O11YRO...", "...OYYYYO...", "...O1111O..."], "R"),
        },
        {
          z: "head",
          part: {
            x: 0,
            y: 3,
            rows: ["OOOOOOOOOOOO", "O1111111.11O", "O1111111.11O", ".OOOOOOOOOO."],
          },
        },
      ],
    },
  },

  // 17. Phoenix (Luarly+ Exclusive) -------------------------------------------
  phoenix: {
    down: {
      layers: [
        {
          z: "back",
          part: {
            x: -3,
            y: 9,
            rows: [
              ".OO............OO.",
              "O43OO........OO34O",
              "O311O........O113O",
              ".O412O......O214O.",
              "..O12O......O21O..",
              "...OO........OO...",
            ],
          },
        },
        {
          z: "body",
          part: walkFrontBody([
            "..O113311O..",
            "...O1441O...",
            "...O1331O...",
            "...O1111O...",
            "..O2OOOO2O..",
            "..OOO..OOO..",
          ]),
        },
        ...walkFrontHands([".O1", "O13", ".OO"], ["1O.", "31O", "OO."]),
        {
          z: "head",
          part: {
            x: -2,
            y: -4,
            rows: [
              ".OO..........OO.",
              ".O4OO......OO4O.",
              "..O34OOOOOO43O..",
              "..O1311331131O..",
              "OO311114411113OO",
              "O31111133111113O",
              ".O1OOOOOOOOOO1O.",
              ".O1O........O1O.",
              ".O1O........O1O.",
              ".O1O........O1O.",
              ".O1O........O1O.",
              ".O2O........O2O.",
              ".O2O........O2O.",
              ".O2OOOOOOOOOO2O.",
              "..OOOOOOOOOOOO..",
            ],
          },
        },
      ],
    },
    up: {
      layers: [
        {
          z: "body",
          part: walkFrontBody([
            "..O111111O..",
            "...O1331O...",
            "...O1441O...",
            "...O1111O...",
            "..O2OOOO2O..",
            "..OOO..OOO..",
          ]),
        },
        ...walkFrontHands([".O1", "O13", ".OO"], ["1O.", "31O", "OO."], true),
        {
          z: "back",
          overBody: true,
          part: [
            {
              x: -3,
              y: 9,
              rows: [
                ".OO............OO.",
                "O43OO...OO...OO34O",
                "O311O..O34O..O113O",
                ".O412O..O3O.O214O.",
                "..O12O..OO..O21O..",
                "...OO........OO...",
              ],
            },
            {
              x: -3,
              y: 9,
              rows: [
                "OO..............OO",
                "O43OO..OOOO..OO34O",
                "O311O..O43O..O113O",
                ".O412O..OO..O214O.",
                "..O12O......O21O..",
                "...OO........OO...",
              ],
            },
            {
              x: -3,
              y: 9,
              rows: [
                ".OO............OO.",
                "O43OO...OO...OO34O",
                "O311O..O34O..O113O",
                ".O412O..O3O.O214O.",
                "..O12O..OO..O21O..",
                "...OO........OO...",
              ],
            },
            {
              x: -3,
              y: 9,
              rows: [
                "OO..............OO",
                "O43OO..OOOO..OO34O",
                "O311O..O34O..O113O",
                ".O412O..OO..O214O.",
                "..O12O......O21O..",
                "...OO........OO...",
              ],
            },
          ],
        },
        {
          z: "head",
          part: {
            x: -2,
            y: -4,
            rows: [
              ".OO..........OO.",
              ".O4OO......OO4O.",
              "..O34OOOOOO43O..",
              "..O1311331131O..",
              "OO311114411113OO",
              "O31111133111113O",
              ".O111111111111O.",
              ".O111111111111O.",
              ".O111111111111O.",
              ".O111111111111O.",
              ".O111111111111O.",
              ".O211111111112O.",
              ".O221111111122O.",
              ".O222222222222O.",
              "..OOOOOOOOOOOO..",
            ],
          },
        },
      ],
    },
    right: {
      layers: [
        {
          z: "back",
          part: [
            { x: -4, y: 9, rows: [".OO.....", "O43OO...", "O3111O..", ".O4123O.", "..O123O.", "...OOOO."] },
            { x: -5, y: 9, rows: ["OO.......", "O43OO....", "O3111OO..", ".O41234O.", "..O1233O.", "...OOOOO."] },
            { x: -4, y: 9, rows: [".OO.....", "O43OO...", "O3111O..", ".O4123O.", "..O123O.", "...OOOO."] },
            { x: -5, y: 9, rows: ["OO.......", "O43OO....", "O3111OO..", ".O41234O.", "..O1233O.", "...OOOOO."] },
          ],
        },
        ...walkSideHands("1", "3"),
        {
          z: "body",
          part: walkSideBody(["...O1133O...", "...O1144O...", "...O1133O...", "...O1111O..."], "2"),
        },
        {
          z: "head",
          part: {
            x: -2,
            y: -4,
            rows: [
              "..OO............",
              "..O4OO..........",
              "...O34OOOOOO....",
              "..O131133111OO..",
              "OO31111111111OO.",
              "O3111111111111O.",
              ".O1111111OOOO1O.",
              ".O111111O....O..",
              ".O11111O........",
              ".O11111O........",
              ".O11111O........",
              ".O21111O........",
              ".O22111O........",
              ".O22222OOOOOOOO.",
              "..OOOOOOOOOOOO..",
            ],
          },
        },
      ],
    },
  },

  // 18. Dragon (Luarly+ Exclusive) --------------------------------------------
  dragon: {
    down: {
      layers: [
        {
          z: "back",
          part: {
            x: -3,
            y: 9,
            rows: [
              "OO..............OO",
              "O4OO..........OO4O",
              "O451O........O154O",
              ".O511O......O115O.",
              "..O12O......O21O..",
              "...OO........OO...",
            ],
          },
        },
        {
          z: "body",
          part: walkFrontBody([
            "..O116611O..",
            "...O1561O...",
            "...O1651O...",
            "...O1561O...",
            "..O2OOOO2O..",
            "..OOO..OOO..",
          ]),
        },
        ...walkFrontHands([".O1", "O14", ".OO"], ["1O.", "41O", "OO."]),
        {
          z: "head",
          part: {
            x: -2,
            y: -5,
            rows: [
              "..OO........OO..",
              "..O4O......O4O..",
              "...O45O..O54O...",
              "...OO31OO13OO...",
              "..O1113113111O..",
              "OO311111111113OO",
              "O31111111111113O",
              ".O1OOOOOOOOOO1O.",
              ".O1O........O1O.",
              ".O1O........O1O.",
              ".O1O........O1O.",
              ".O1O........O1O.",
              ".O2O........O2O.",
              ".O2O........O2O.",
              ".O2OOOOOOOOOO2O.",
              "..OOOOOOOOOOOO..",
            ],
          },
        },
      ],
    },
    up: {
      layers: [
        {
          z: "body",
          part: walkFrontBody([
            "..O111111O..",
            "...O1441O...",
            "...O1551O...",
            "...O1441O...",
            "..O2OOOO2O..",
            "..OOO..OOO..",
          ]),
        },
        ...walkFrontHands([".O1", "O14", ".OO"], ["1O.", "41O", "OO."], true),
        {
          z: "back",
          overBody: true,
          part: [
            {
              x: -3,
              y: 9,
              rows: [
                "OO..............OO",
                "O4OO..........OO4O",
                "O451OO..OO..OO154O",
                ".O511O.O44O.O115O.",
                "..O12O.O55O.O21O..",
                "...OO...OO...OO...",
              ],
            },
            {
              x: -3,
              y: 9,
              rows: [
                "OO..............OO",
                "O4OO..........OO4O",
                "O451O..OOOO..O154O",
                ".O511O.O44O.O115O.",
                "..O12O..O5O.O21O..",
                "...OO...OO...OO...",
              ],
            },
            {
              x: -3,
              y: 9,
              rows: [
                "OO..............OO",
                "O4OO..........OO4O",
                "O451OO..OO..OO154O",
                ".O511O.O44O.O115O.",
                "..O12O.O55O.O21O..",
                "...OO...OO...OO...",
              ],
            },
            {
              x: -3,
              y: 9,
              rows: [
                "OO..............OO",
                "O4OO..........OO4O",
                "O451O..OOOO..O154O",
                ".O511O.O44O.O115O.",
                "..O12O.O5O..O21O..",
                "...OO...OO...OO...",
              ],
            },
          ],
        },
        {
          z: "head",
          part: {
            x: -2,
            y: -5,
            rows: [
              "..OO........OO..",
              "..O4O......O4O..",
              "...O45O..O54O...",
              "...OO31OO13OO...",
              "..O1114554111O..",
              "OO311114411113OO",
              "O31111155111113O",
              ".O111114411111O.",
              ".O111115511111O.",
              ".O111114411111O.",
              ".O111115511111O.",
              ".O111114411111O.",
              ".O211115511112O.",
              ".O221114411122O.",
              ".O222222222222O.",
              "..OOOOOOOOOOOO..",
            ],
          },
        },
      ],
    },
    right: {
      layers: [
        {
          z: "back",
          part: [
            { x: -4, y: 9, rows: ["OO.......", "O4OO.....", "O451O....", ".O511OO..", "..O1211O.", "...OO41O.", ".....OOO."] },
            { x: -5, y: 9, rows: [".OO.......", ".O4OO.....", ".O451O....", "..O511OO..", "OO.O1211O.", "O4OO.O41O.", ".OOOOOOO.."] },
            { x: -4, y: 9, rows: ["OO.......", "O4OO.....", "O451O....", ".O511OO..", "..O1211O.", "...OO41O.", ".....OOO."] },
            { x: -5, y: 9, rows: [".OO.......", ".O4OO.....", ".O451O....", "..O511OO..", "OO.O1211O.", "O4OO.O41O.", ".OOOOOOO.."] },
          ],
        },
        ...walkSideHands("1", "4"),
        {
          z: "body",
          part: walkSideBody(["...O1166O...", "...O1156O...", "...O1165O...", "...O1156O..."], "2"),
        },
        {
          z: "head",
          part: {
            x: -2,
            y: -5,
            rows: [
              "...OO...........",
              "...O4O..........",
              "....O45O........",
              "....OO31OO......",
              "...O111311OO....",
              ".OO311111111OO..",
              "O3111111111111O.",
              ".O1111111OOOO1O.",
              ".O111111O....O..",
              ".O11111O........",
              ".O11111O........",
              ".O11111O........",
              ".O21111O........",
              ".O22111O........",
              ".O22222OOOOOOOO.",
              "..OOOOOOOOOOOO..",
            ],
          },
        },
      ],
    },
  },
};
