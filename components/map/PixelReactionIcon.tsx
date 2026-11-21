import { Canvas, Image, Skia, type SkImage } from "@shopify/react-native-skia";
import { useMemo } from "react";
import { PixelRatio } from "react-native";

import { NEAREST } from "@/components/achievements/theme";
import type { PinReaction } from "@/lib/arrivalPins";

type IconSpec = {
  rows: string[];
  palette: Record<string, string>;
};

const ICON_SPECS: Record<PinReaction, IconSpec> = {
  heart: {
    palette: {
      O: "#6d3345",
      R: "#e05d72",
      P: "#ffb3c1",
      D: "#c4455b",
    },
    rows: [
      "............",
      "..OOO..OOO..",
      ".ORPROORPRO.",
      "ORPPPRRRRRRO",
      "ORPRRRRRRRDO",
      "ORRRRRRRRRDO",
      ".ORRRRRRRDO.",
      "..ORRRRRDO..",
      "...ORRRDO...",
      "....ORDO....",
      ".....OO.....",
      "............",
    ],
  },
  fire: {
    palette: {
      O: "#7c3a1d",
      F: "#f97316",
      Y: "#fbbf24",
      W: "#fef08a",
    },
    rows: [
      ".....OO.....",
      "....OFFO....",
      "....OFFFO...",
      "...OFFFYO...",
      "..OFFFYYFO..",
      ".OFOFFYWWFO.",
      ".OFFFYYWWFO.",
      ".OFFYYWWYFO.",
      ".OFFYYWWYFO.",
      "..OFFYYFFO..",
      "...OFFFFO...",
      "....OOOO....",
    ],
  },
  clap: {
    palette: {
      O: "#78481c",
      H: "#fff6c7",
      S: "#ffd454",
      D: "#ebaa36",
      C: "#d48a24",
      R: "#f59e0b",
    },
    rows: [
      "....R..R........",
      ".R..R..OO.......",
      "..R...ODDO......",
      ".....ODDDOO.....",
      "....ODDCOHSO....",
      "...ODDDOHSSOO...",
      ".OOODDOHSCSHSO..",
      "ODDODOHSSCSCSOO.",
      "ODDOOOHSSCSCSHSO",
      ".OOHSOHSSCSCSSSO",
      "..OHSSHSSCSCSSO.",
      "...OHSSHSSSSSO..",
      "....OHSSSSSSO...",
      ".....OSSSSSO....",
      "......OSSSSO....",
      ".......OOOO.....",
    ],
  },
};

const cache = new Map<string, SkImage | null>();

function getReactionImage(kind: PinReaction, scale: number): SkImage | null {
  const key = `${kind}@${scale}`;
  const existing = cache.get(key);
  if (existing !== undefined) return existing;

  const { rows, palette } = ICON_SPECS[kind];
  const h = rows.length;
  const w = rows[0]?.length ?? 12;
  const surface = Skia.Surface.Make(w * scale, h * scale);
  if (!surface) {
    cache.set(key, null);
    return null;
  }
  const canvas = surface.getCanvas();
  const paint = Skia.Paint();
  for (let y = 0; y < h; y++) {
    const row = rows[y];
    for (let x = 0; x < row.length; x++) {
      const ch = row[x];
      const color = palette[ch];
      if (!color) continue;
      paint.setColor(Skia.Color(color));
      canvas.drawRect(Skia.XYWHRect(x * scale, y * scale, scale, scale), paint);
    }
  }
  const img = surface.makeImageSnapshot();
  surface.dispose();
  cache.set(key, img);
  return img;
}

/** Crisp pixel-art reaction icon matching Lua's sprite art style. */
export function PixelReactionIcon({
  kind,
  size = 20,
  active = true,
}: {
  kind: PinReaction;
  size?: number;
  active?: boolean;
}) {
  const grid = ICON_SPECS[kind].rows[0]?.length ?? 12;
  const scale = Math.max(2, Math.round((size / grid) * PixelRatio.get()));
  const image = useMemo(() => getReactionImage(kind, scale), [kind, scale]);
  if (!image) return null;
  return (
    <Canvas
      style={{ width: size, height: size, opacity: active ? 1 : 0.78 }}
      pointerEvents="none"
    >
      <Image
        image={image}
        x={0}
        y={0}
        width={size}
        height={size}
        fit="fill"
        sampling={NEAREST}
      />
    </Canvas>
  );
}
