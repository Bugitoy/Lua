import {
  Canvas,
  ClipOp,
  createPicture,
  FilterMode,
  MipmapMode,
  PaintStyle,
  Picture,
  Skia,
  type SkCanvas,
  type SkPaint,
} from "@shopify/react-native-skia";
import { LinearGradient } from "expo-linear-gradient";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { PixelRatio, Text, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  runOnJS,
  useDerivedValue,
  useSharedValue,
  withSpring,
  type SharedValue,
} from "react-native-reanimated";

import {
  BODY,
  COSTUME_ART,
  EYES,
  HAND_L,
  HAND_R,
  HEAD,
  makeLayer,
  type EyeKey,
  type Layer,
} from "@/components/achievements/luaArt";
import { RoundedCheckmark } from "@/components/achievements/RoundedCheckmark";
import { ACH } from "@/components/achievements/theme";
import { Pixelify } from "@/constants/fonts";
import {
  PLUS_COSTUMES,
  type CostumeId,
  type PlusCostumeId,
} from "@/constants/luaSprites";

const BORDER_WIDTH = 2;
const OUTER_RADIUS = 14;
const INNER_RADIUS = OUTER_RADIUS - BORDER_WIDTH;
const MIN_SCALE = 0.55;
const SLIDE_FRACTION = 0.72;
const REDUCED_POSE_T = 0.35;

const LINEAR = FilterMode.Linear;
const NO_MIPMAPS = MipmapMode.None;
const INTERSECT = ClipOp.Intersect;
const FILL = PaintStyle.Fill;

const C_SHADOW = Skia.Color("#3c325a");
const C_EMBER_GOLD = Skia.Color("#fde047");
const C_EMBER_ORANGE = Skia.Color("#f97316");
const C_EMBER_RED = Skia.Color("#ef4444");
const C_AURA_GOLD = Skia.Color("#fbbf24");
const C_DRAGON_MINT = Skia.Color("#5ee089");
const C_DRAGON_SMOKE = Skia.Color("#d9f99d");

const SNAP_SPRING = {
  damping: 20,
  stiffness: 260,
  mass: 0.8,
} as const;

type CostumeSlideModel = {
  id: PlusCostumeId;
  P: number;
  head: Layer | null;
  body: Layer | null;
  handL: Layer | null;
  handR: Layer | null;
  eyes: Record<EyeKey, Layer | null>;
  back: Layer[];
  costumeBody: Layer[];
  costumeHandL: Layer[];
  costumeHandR: Layer[];
  costumeHead: Layer[];
  hideEyes: boolean;
};

function makeCostumeSlideModel(
  id: PlusCostumeId,
  innerSize: number,
  dpr: number,
): CostumeSlideModel {
  const art = COSTUME_ART[id];
  let topOverhang = 0;
  for (const [, , y] of art.layers) {
    if (y < 0) topOverhang = Math.max(topOverhang, -y);
  }
  const rows = 16 + topOverhang;
  const P = Math.max(2, innerSize / (rows + 5.5));
  const s = Math.max(1, Math.round(P * dpr));
  const pal = art.pal;
  const palKey = `costume:${id}`;

  const back: Layer[] = [];
  const costumeBody: Layer[] = [];
  const costumeHandL: Layer[] = [];
  const costumeHandR: Layer[] = [];
  const costumeHead: Layer[] = [];

  for (const [z, x, y, partRows] of art.layers) {
    const layer = makeLayer({ rows: partRows, x, y }, s, pal, palKey);
    if (!layer) continue;
    if (z === "back") back.push(layer);
    else if (z === "body") costumeBody.push(layer);
    else if (z === "head") costumeHead.push(layer);
    else if (x < 6) costumeHandL.push(layer);
    else costumeHandR.push(layer);
  }

  return {
    id,
    P,
    head: makeLayer(HEAD, s, pal, palKey),
    body: makeLayer(BODY, s, pal, palKey),
    handL: makeLayer(HAND_L, s, pal, palKey),
    handR: makeLayer(HAND_R, s, pal, palKey),
    eyes: {
      open: makeLayer(EYES.open, s, pal, palKey),
      closed: makeLayer(EYES.closed, s, pal, palKey),
      happy: makeLayer(EYES.happy, s, pal, palKey),
    },
    back,
    costumeBody,
    costumeHandL,
    costumeHandR,
    costumeHead,
    hideEyes: !!art.hideEyes,
  };
}

/** Wraps `(index - position)` into `(-1, 1]` so 2 costumes loop infinitely in either direction. */
function wrappedOffset(position: number, index: 0 | 1): number {
  "worklet";
  let d = (((index - position) % 2) + 2) % 2;
  if (d > 1) d -= 2;
  return d;
}

function smoothstep01(u: number): number {
  "worklet";
  const x = Math.max(0, Math.min(1, u));
  return x * x * (3 - 2 * x);
}

function drawCostumeSlide(
  c: SkCanvas,
  m: CostumeSlideModel,
  size: number,
  t: number,
  reduced: boolean,
  dpr: number,
  rel: number,
  opacity: number,
  scale: number,
  imgPaint: SkPaint,
  paint: SkPaint,
): void {
  "worklet";
  if (!m.head || !m.body || opacity <= 0.01) return;

  const P = m.P;
  const poseT = reduced ? REDUCED_POSE_T : t;
  const TAU = Math.PI * 2;
  const isPhoenix = m.id === "phoenix";

  // Bespoke non-jumping animation per exclusive Luarly+ costume:
  // - Phoenix: continuous thermal levitation with rhythmic wingbeats & rising pixel embers.
  // - Dragon: deep inhale -> proud wing-spread fire puff -> admiring glance (no hop).
  let dx = 0;
  let y = 0;
  let sy = 1;
  let headRot = 0;
  let headDy = 0;
  let handL = 0;
  let handR = 0;
  let wingScaleX = 1;
  let wingDy = 0;
  let eyeLook = 0;
  let eyeKey: EyeKey = "open";
  let auraAlpha = 0;
  let breathU = -1; // 0..1 while Dragon's little flame puff is traveling

  if (isPhoenix) {
    // Wingbeat leads the gentle vertical hover slightly for natural lift.
    const flapPhase = (poseT * TAU) / 1.5;
    const flap = Math.sin(flapPhase);
    const hover = Math.sin(flapPhase - 0.55);
    const drift = Math.sin((poseT * TAU) / 4.5);

    dx = drift * 0.42 * P;
    y = (-0.65 - hover * 0.45) * P;
    wingScaleX = 1 + flap * 0.14;
    wingDy = -flap * 0.42 * P;
    headRot = drift * 0.055;
    headDy = -hover * 0.12 * P;
    handL = -flap * 0.28 * P;
    handR = -flap * 0.28 * P;
    auraAlpha = 0.11 + (hover * 0.5 + 0.5) * 0.09;

    const blinkPh = poseT % 3.6;
    if (hover > 0.55) eyeKey = "happy";
    else if (blinkPh > 3.42) eyeKey = "closed";
    else eyeKey = "open";
  } else {
    // Dragon: 2.8s cycle — inhale (0..0.28), proud wing-spread puff (0.28..0.64), admire & settle (0.64..1).
    const u = (poseT % 2.8) / 2.8;
    if (u < 0.28) {
      const k = Math.sin((u / 0.28) * Math.PI);
      sy = 1 - 0.055 * k;
      headDy = 0.22 * P * k;
      headRot = -0.065 * k;
      wingScaleX = 1 - 0.1 * k;
      wingDy = 0.18 * P * k;
      handL = 0.18 * P * k;
      handR = 0.18 * P * k;
      eyeKey = k > 0.35 ? "closed" : "open";
    } else if (u < 0.64) {
      const p = (u - 0.28) / 0.36;
      const k = Math.sin(p * Math.PI);
      const flare = smoothstep01(Math.min(1, p * 2.4)) * (1 - smoothstep01((p - 0.6) / 0.4));
      sy = 1 + 0.045 * k;
      headDy = -0.18 * P * k;
      headRot = 0.06 * k;
      wingScaleX = 1 + 0.19 * flare;
      wingDy = -0.35 * P * flare;
      handL = -0.32 * P * k;
      handR = -0.32 * P * k;
      eyeKey = "happy";
      auraAlpha = 0.13 * k;
      breathU = p;
    } else {
      const s = (u - 0.64) / 0.36;
      const glance = Math.sin(s * Math.PI);
      headRot = 0.03 * glance;
      eyeLook = glance > 0.35 ? 0.85 : 0;
      eyeKey = "open";
      // Carry trailing embers softly into the first part of settle
      if (s < 0.28) breathU = 1 + s / 0.28;
    }
  }

  const snp = (v: number) => Math.round(v * dpr) / dpr;
  const translateX = rel * size * SLIDE_FRACTION;
  const cx = size / 2;
  const cy = size * 0.54;

  c.save();
  c.translate(cx + translateX, cy);
  c.scale(scale, scale);
  c.translate(-cx, -cy);

  imgPaint.setAlphaf(opacity);
  paint.setStyle(FILL);

  const put = (layer: Layer | null, ox: number, oy: number, ldx = 0, ldy = 0) => {
    if (!layer) return;
    c.drawImageRectOptions(
      layer.image,
      Skia.XYWHRect(0, 0, layer.image.width(), layer.image.height()),
      Skia.XYWHRect(
        snp(ox + layer.x * P + ldx),
        snp(oy + layer.y * P + ldy),
        layer.w * P,
        layer.h * P,
      ),
      LINEAR,
      NO_MIPMAPS,
      imgPaint,
    );
  };

  const groundY = size * 0.84;
  const ox = size / 2 - 6 * P + dx;
  const oy = groundY - 16 * P + y;

  // Soft warm/emerald aura behind the figure during peak hover or wing flare
  if (auraAlpha > 0.01) {
    paint.setColor(isPhoenix ? C_AURA_GOLD : C_DRAGON_MINT);
    paint.setAlphaf(auraAlpha * opacity);
    const arx = P * (isPhoenix ? 8.2 : 7.8);
    const ary = P * (isPhoenix ? 6.8 : 6.2);
    c.drawOval(
      Skia.XYWHRect(ox + 6 * P - arx, oy + 7.5 * P - ary, arx * 2, ary * 2),
      paint,
    );
  }

  // Ground shadow (shrinks smoothly as Phoenix hovers higher)
  const air = Math.min(1, Math.max(0, -y / (2.2 * P)));
  paint.setColor(C_SHADOW);
  paint.setAlphaf((0.2 - air * 0.09) * opacity);
  const rx = P * (6.2 - air * 1.6);
  const ry = P * (0.92 - air * 0.24);
  c.drawOval(Skia.XYWHRect(size / 2 + dx * 0.6 - rx, groundY + P * 0.2 - ry, 2 * rx, 2 * ry), paint);

  // Figure transform (squash/stretch about the feet)
  c.save();
  c.translate(size / 2 + dx, groundY + y);
  c.scale(1 + (1 - sy) * 0.9, sy);
  c.translate(-(size / 2 + dx), -(groundY + y));

  // Wings drawn with independent horizontal flap/flare around torso center
  c.save();
  const wx = ox + 6 * P;
  const wy = oy + 12 * P + wingDy;
  c.translate(wx, wy);
  c.scale(wingScaleX, 1);
  c.translate(-wx, -wy);
  for (let i = 0; i < m.back.length; i++) put(m.back[i], ox, oy, 0, wingDy);
  c.restore();

  put(m.body, ox, oy);
  for (let i = 0; i < m.costumeBody.length; i++) put(m.costumeBody[i], ox, oy);

  put(m.handL, ox, oy, 0, handL);
  put(m.handR, ox, oy, 0, handR);
  for (let i = 0; i < m.costumeHandL.length; i++) put(m.costumeHandL[i], ox, oy, 0, handL);
  for (let i = 0; i < m.costumeHandR.length; i++) put(m.costumeHandR[i], ox, oy, 0, handR);

  c.save();
  const px = ox + 6 * P;
  const py = oy + 9.5 * P;
  c.translate(px, py + headDy);
  c.rotate((headRot * 180) / Math.PI, 0, 0);
  c.translate(-px, -py);
  put(m.head, ox, oy);
  if (!m.hideEyes) put(m.eyes[eyeKey], ox, oy, eyeKey === "open" ? eyeLook * P : 0, 0);
  for (let i = 0; i < m.costumeHead.length; i++) put(m.costumeHead[i], ox, oy);
  c.restore();
  c.restore();

  if (isPhoenix) {
    // Rising pixel embers drifting up from the wings in gentle thermal curls
    const EMBER_LANES = [-2.4, -1.0, 13.0, 14.3, 0.5, 11.4];
    for (let k = 0; k < EMBER_LANES.length; k++) {
      const life = (poseT * 0.62 + k / EMBER_LANES.length) % 1;
      const fade = Math.sin(life * Math.PI);
      if (fade < 0.05) continue;
      const ex = ox + (EMBER_LANES[k] + Math.sin(life * TAU + k * 1.4) * 0.75) * P;
      const ey = oy + (13.5 - life * 17.5) * P;
      const sz = P * (0.65 + (1 - life) * 0.45);
      paint.setColor(k % 3 === 0 ? C_EMBER_GOLD : k % 3 === 1 ? C_EMBER_ORANGE : C_EMBER_RED);
      paint.setAlphaf(fade * 0.92 * opacity);
      c.drawRect(Skia.XYWHRect(snp(ex - sz / 2), snp(ey - sz / 2), sz, sz), paint);
    }
  } else if (breathU >= 0 && breathU <= 1.95) {
    // Dragon's little curved puff of golden-emerald flame sparks rising off to the right
    const PUFFS = [
      { delay: 0.0, reachX: 4.8, riseY: 2.8, sz: 1.05, col: 0 },
      { delay: 0.14, reachX: 6.2, riseY: 4.1, sz: 0.9, col: 1 },
      { delay: 0.26, reachX: 5.4, riseY: 1.8, sz: 0.85, col: 2 },
      { delay: 0.38, reachX: 6.8, riseY: 3.4, sz: 0.75, col: 0 },
      { delay: 0.5, reachX: 4.2, riseY: 4.6, sz: 0.7, col: 1 },
    ];
    for (let k = 0; k < PUFFS.length; k++) {
      const p = PUFFS[k];
      const u = (breathU - p.delay) / 0.85;
      if (u <= 0 || u >= 1) continue;
      const ease = 1 - (1 - u) * (1 - u);
      const fade = Math.sin(u * Math.PI);
      const bx = ox + (10.2 + p.reachX * ease) * P;
      const by = oy + (6.6 - p.riseY * ease - Math.sin(u * Math.PI) * 0.5) * P;
      const sz = P * p.sz * (0.75 + 0.45 * fade);
      paint.setColor(p.col === 0 ? C_EMBER_GOLD : p.col === 1 ? C_DRAGON_MINT : C_DRAGON_SMOKE);
      paint.setAlphaf(fade * 0.95 * opacity);
      c.drawRect(Skia.XYWHRect(snp(bx - sz / 2), snp(by - sz / 2), sz, sz), paint);
    }
  }

  c.restore();
}

type PlusCostumeBubbleProps = {
  size: number;
  isPlus: boolean;
  equippedCostume: CostumeId | null;
  previewTime: SharedValue<number>;
  reduceMotion: boolean;
  onSelectCostume: (id: PlusCostumeId) => void;
};

/**
 * Gold Luarly+ exclusive costume bubble placed beside `START` on Milestones.
 * Houses 2 subscriber-only costumes inside a single `previewSize × previewSize`
 * bubble with a smooth infinite horizontal swipe carousel (scale + opacity + slide).
 */
function PlusCostumeBubbleImpl({
  size,
  isPlus,
  equippedCostume,
  previewTime,
  reduceMotion,
  onSelectCostume,
}: PlusCostumeBubbleProps) {
  const { t } = useTranslation();
  const innerSize = size - 2 * BORDER_WIDTH;
  const dpr = PixelRatio.get();

  const initialIdx = equippedCostume === PLUS_COSTUMES[1] ? 1 : 0;
  const [activeIdx, setActiveIdx] = useState<0 | 1>(initialIdx);
  const position = useSharedValue<number>(initialIdx);
  const dragStartPos = useSharedValue<number>(initialIdx);

  // If the user equips one of the two Luarly+ costumes externally, align to it.
  useEffect(() => {
    if (equippedCostume === PLUS_COSTUMES[0] || equippedCostume === PLUS_COSTUMES[1]) {
      const want: 0 | 1 = equippedCostume === PLUS_COSTUMES[1] ? 1 : 0;
      const curMod = ((Math.round(position.value) % 2) + 2) % 2;
      if (curMod !== want) {
        const nextPos = Math.round(position.value) + 1;
        position.value = reduceMotion ? nextPos : withSpring(nextPos, SNAP_SPRING);
        setActiveIdx(want);
      }
    }
  }, [equippedCostume, position, reduceMotion]);

  const slides = useMemo(
    () =>
      [
        makeCostumeSlideModel(PLUS_COSTUMES[0], innerSize, dpr),
        makeCostumeSlideModel(PLUS_COSTUMES[1], innerSize, dpr),
      ] as const,
    [innerSize, dpr],
  );

  const notifyIndex = useCallback((nextIdx: 0 | 1) => {
    setActiveIdx(nextIdx);
  }, []);

  const handleTap = useCallback(() => {
    const idx = ((Math.round(position.value) % 2) + 2) % 2;
    const id = PLUS_COSTUMES[idx === 1 ? 1 : 0];
    onSelectCostume(id);
  }, [onSelectCostume, position]);

  const dragWidth = Math.max(48, innerSize * 0.95);

  const gesture = useMemo(() => {
    const pan = Gesture.Pan()
      .activeOffsetX([-8, 8])
      .failOffsetY([-12, 12])
      .onStart(() => {
        "worklet";
        cancelAnimation(position);
        dragStartPos.value = position.value;
      })
      .onUpdate((e) => {
        "worklet";
        position.value = dragStartPos.value - e.translationX / dragWidth;
      })
      .onEnd((e) => {
        "worklet";
        const startRounded = Math.round(dragStartPos.value);
        let target = Math.round(position.value);
        if (target === startRounded && Math.abs(e.velocityX) > 220) {
          target += e.velocityX < 0 ? 1 : -1;
        }
        const nextIdx: 0 | 1 = (((target % 2) + 2) % 2) === 1 ? 1 : 0;
        if (reduceMotion) {
          position.value = target;
        } else {
          position.value = withSpring(target, SNAP_SPRING);
        }
        runOnJS(notifyIndex)(nextIdx);
      });

    const tap = Gesture.Tap()
      .maxDistance(8)
      .onEnd((_e, success) => {
        "worklet";
        if (success) runOnJS(handleTap)();
      });

    return Gesture.Exclusive(pan, tap);
  }, [dragStartPos, dragWidth, handleTap, notifyIndex, position, reduceMotion]);

  const picture = useDerivedValue(() => {
    const pos = position.value;
    const t = previewTime.value;
    const rel0 = wrappedOffset(pos, 0);
    const rel1 = wrappedOffset(pos, 1);
    const abs0 = Math.abs(rel0);
    const abs1 = Math.abs(rel1);
    const op0 = Math.pow(Math.max(0, 1 - abs0), 1.15);
    const op1 = Math.pow(Math.max(0, 1 - abs1), 1.15);
    const sc0 = 1 - (1 - MIN_SCALE) * abs0;
    const sc1 = 1 - (1 - MIN_SCALE) * abs1;

    return createPicture(
      (canvas) => {
        const imgPaint = Skia.Paint();
        const paint = Skia.Paint();
        canvas.save();
        canvas.clipRRect(
          Skia.RRectXY(Skia.XYWHRect(0, 0, innerSize, innerSize), INNER_RADIUS, INNER_RADIUS),
          INTERSECT,
          true,
        );
        // Draw receding costume behind, incoming/active costume in front.
        if (op0 <= op1) {
          drawCostumeSlide(canvas, slides[0], innerSize, t, reduceMotion, dpr, rel0, op0, sc0, imgPaint, paint);
          drawCostumeSlide(canvas, slides[1], innerSize, t, reduceMotion, dpr, rel1, op1, sc1, imgPaint, paint);
        } else {
          drawCostumeSlide(canvas, slides[1], innerSize, t, reduceMotion, dpr, rel1, op1, sc1, imgPaint, paint);
          drawCostumeSlide(canvas, slides[0], innerSize, t, reduceMotion, dpr, rel0, op0, sc0, imgPaint, paint);
        }
        canvas.restore();
      },
      { width: innerSize, height: innerSize },
    );
  });

  const shownId = PLUS_COSTUMES[activeIdx];
  const shownName = t(`achievements.costumes.${shownId}`);
  const wearingShown = isPlus && equippedCostume === shownId;
  const a11yLabel = isPlus
    ? t("achievements.a11y.plusCostumeSubscribed", { name: shownName })
    : t("achievements.a11y.plusCostumeFree", { name: shownName });

  return (
    <View style={{ width: size, alignItems: "center" }}>
      <GestureDetector gesture={gesture}>
        <Animated.View
          accessible
          accessibilityRole="button"
          accessibilityLabel={a11yLabel}
          accessibilityState={{ selected: wearingShown }}
          style={{
            width: size,
            height: size,
            borderRadius: OUTER_RADIUS,
            borderWidth: BORDER_WIDTH,
            borderColor: ACH.gold,
            backgroundColor: "#fffdf4",
            shadowColor: ACH.gold,
            shadowOffset: { width: 0, height: 2 },
            shadowOpacity: 0.24,
            shadowRadius: 6,
            elevation: 3,
          }}
        >
          {/* Subtle gold shimmer wash inside the bubble */}
          <LinearGradient
            colors={["#fffbeb", "#ffffff", "#fef3c7"]}
            locations={[0, 0.55, 1]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={{
              position: "absolute",
              inset: 0,
              borderRadius: INNER_RADIUS,
            }}
          />

          <Canvas style={{ width: innerSize, height: innerSize }} pointerEvents="none">
            <Picture picture={picture} />
          </Canvas>

          {/* Subtle 2-dot carousel indicator */}
          <View
            pointerEvents="none"
            className="absolute left-0 right-0 flex-row items-center justify-center gap-1"
            style={{ bottom: 11 }}
          >
            {PLUS_COSTUMES.map((cid, idx) => {
              const active = activeIdx === idx;
              return (
                <View
                  key={cid}
                  style={{
                    width: active ? 10 : 4.5,
                    height: 4.5,
                    borderRadius: 999,
                    backgroundColor: active ? ACH.gold : "rgba(180, 140, 40, 0.32)",
                  }}
                />
              );
            })}
          </View>

          {/* Yellow checkmark badge at the top corner when wearing the displayed Luarly+ costume */}
          {wearingShown ? (
            <View
              pointerEvents="none"
              className="absolute -right-1.5 -top-1.5 size-[20px] items-center justify-center rounded-full"
              style={{ backgroundColor: ACH.gold, borderWidth: 2, borderColor: "#ffffff" }}
            >
              <RoundedCheckmark size={12} color="#ffffff" />
            </View>
          ) : null}

          {/* Persistent gold Luarly+ bottom pill */}
          <View
            pointerEvents="none"
            className="absolute -bottom-2 self-center overflow-hidden rounded-full"
            style={{ borderWidth: 1, borderColor: "#d99b16" }}
          >
            <LinearGradient
              colors={ACH.shopGold}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={{ paddingHorizontal: 8, paddingVertical: 2 }}
            >
              <Text
                className="text-[9px] uppercase"
                style={{ fontFamily: Pixelify.bold, letterSpacing: 0.5, color: ACH.shopText }}
              >
                {t("achievements.path.plusBadge")}
              </Text>
            </LinearGradient>
          </View>
        </Animated.View>
      </GestureDetector>

      <Text
        numberOfLines={1}
        className="mt-3 text-center text-[11px]"
        style={{
          fontFamily: Pixelify.semibold,
          color: ACH.textSecondary,
        }}
      >
        {shownName}
      </Text>
    </View>
  );
}

export const PlusCostumeBubble = memo(PlusCostumeBubbleImpl);
