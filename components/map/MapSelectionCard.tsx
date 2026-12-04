import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import { memo, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { BackHandler, Pressable, Text, View, type LayoutChangeEvent } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { formatXp } from "@/components/achievements/theme";
import type { FriendCompareTarget } from "@/components/friends/FriendCompareModal";
import type { MapSelection } from "@/components/map/GeoMapView";
import { HealthBarSection, type MapHealthBarData } from "@/components/map/MapHealthBarCard";
import { PinReactorsModal, type PinReactorsModalTarget } from "@/components/map/PinReactorsModal";
import { PixelReactionIcon } from "@/components/map/PixelReactionIcon";
import { StudyProgressRingSkia } from "@/components/map/StudyProgressRingSkia";
import { GlowingUsername } from "@/components/plus/PlusFlair";
import { MySpriteAvatar, SpriteAvatar } from "@/components/profile/SpriteAvatar";
import { Pixelify } from "@/constants/fonts";
import { LUA_GREEN } from "@/constants/mapAssets";
import type { LocationCoords } from "@/hooks/useLocation";
import {
  findMyPinForGoal,
  HOME_PRIVACY_RADIUS_METERS,
  type FriendArrivalPin,
  type MyArrivalPin,
  type PinReaction,
} from "@/lib/arrivalPins";
import { useIsPlus } from "@/lib/billing";
import { formatHours } from "@/lib/formatters";
import { useGameStatsSelector } from "@/lib/gameStats";
import { haversineMeters, type LatLngPoint } from "@/lib/geo";
import { tickOffGoal } from "@/lib/goalCheckIn";
import { getGoalType, UNTYPED_ICON } from "@/lib/goalTypes";
import { HOME_PLACE_ID } from "@/lib/homeAddress";
import { formatAppTime, getAppLocale } from "@/lib/i18n/formatLocale";
import { distanceFromSpriteMeters, formatWalkingEta, walkingEtaMinutes } from "@/lib/mapMarker";
import type { NearbyPlace } from "@/lib/nearbyPlacesProvider";
import { useProfile } from "@/lib/profileStore";
import type { ScheduledItem } from "@/lib/scheduleStore";
import { useScreenLayout } from "@/lib/screenLayout";
import { useStudySessionSelector } from "@/lib/studySession";
import { useWalkingRoute } from "@/lib/walkingRoute";

const INK = "#171717";
const MUTED = "#737373";
const TICK_GREEN = "#15803d";
const METERS_PER_MILE = 1609.344;
const TABLET_CARD_WIDTH = 396;
const TABLET_CARD_INSET = 16;
const TABLET_BOTTOM_OFFSET = 28;
const TABLET_CARD_RADIUS = 24;
const CARD_SHADOW = {
  shadowColor: "#000",
  shadowOffset: { width: 0, height: 6 },
  shadowOpacity: 0.16,
  shadowRadius: 16,
  elevation: 10,
} as const;

const PHONE_SLIDE_Y = 40;
const PHONE_SPRING = { damping: 18, stiffness: 220, mass: 0.9 } as const;
/** Same feel as the card's spring, but clamped: the button travels much further, so an overshoot would read as a bounce. */
const RECENTER_LIFT_SPRING = { ...PHONE_SPRING, overshootClamping: true } as const;

function selectionKey(selection: MapSelection | null): string | null {
  if (!selection) return null;
  return selection.kind === "goal" || selection.kind === "place" || selection.kind === "friendPin"
    ? `${selection.kind}:${selection.id}`
    : selection.kind;
}

function isSamePoint(a: LatLngPoint | null | undefined, b: LatLngPoint | null | undefined): boolean {
  return a != null && b != null && haversineMeters(a, b) <= 2;
}

type MapSelectionCardProps = {
  selection: MapSelection | null;
  scheduledItems: ScheduledItem[];
  nearbyPlaces: NearbyPlace[];
  friendPins?: FriendArrivalPin[];
  myPins?: MyArrivalPin[];
  location: LocationCoords | null;
  destination: LatLngPoint | null;
  hasArrived?: boolean;
  bottomInset: number;
  onClose: () => void;
  /** Large screens: reopens the unified "You" card from the collapsed Health Bar. */
  onOpenYou?: () => void;
  /** Large screens: health bar + timer data integrated into the unified "You" card. */
  healthBar?: MapHealthBarData;
  /** Sets the walking route to a point. */
  onWalkTo: (point: LatLngPoint) => void;
  onClearDestination: () => void;
  onReactToPin?: (pinId: string, reaction: PinReaction) => void;
  onCompareFriend?: (friend: FriendCompareTarget) => void;
  onInviteGoal?: (goal: ScheduledItem) => void;
  /**
   * Animated by the card: how far the map's recenter button (bottom-right) must
   * rise to clear the card, 0 when the card isn't covering the right edge.
   * A shared value so the button moves on the UI thread without re-rendering the map.
   */
  recenterLift?: SharedValue<number>;
};

/**
 * The card that appears over the map when a pin or the sprite is tapped (and
 * defaults to the player's own summary card).
 * - Phones: slides up along the bottom (separate from the top Health Bar).
 * - Tablets: one unified floating card anchored at the bottom-left that
 *   integrates the Health Bar & timer inside the "You" card and collapses
 *   cleanly in place to the compact Health Bar when closed.
 */
export const MapSelectionCard = memo(function MapSelectionCard(props: MapSelectionCardProps) {
  const {
    selection,
    scheduledItems,
    nearbyPlaces,
    friendPins = [],
    destination,
    bottomInset,
    onClose,
    onOpenYou,
    healthBar,
    recenterLift,
  } = props;
  const { t } = useTranslation();
  const { isWide, windowWidth, windowHeight } = useScreenLayout();
  const isLandscapeTablet = isWide && windowWidth > windowHeight;
  const tabletCardWidth = Math.min(TABLET_CARD_WIDTH, windowWidth - TABLET_CARD_INSET * 2);
  const hasUnifiedTabletCard = isWide && healthBar != null;
  const reducedMotion = useReducedMotion();
  const [renderedSelection, setRenderedSelection] = useState<MapSelection | null>(selection);
  const [reactorsTarget, setReactorsTarget] = useState<PinReactorsModalTarget | null>(null);
  const [cardSize, setCardSize] = useState({ width: 0, height: 0 });
  const studyStartedAtMs = useStudySessionSelector((s) =>
    hasUnifiedTabletCard && healthBar.isStudying ? s.startedAtMs : null,
  );

  const isOpen = selection != null;
  const nextKey = selectionKey(selection);
  const prevKeyRef = useRef<string | null>(null);
  const prevWideRef = useRef(isWide);
  const hasMountedRef = useRef(false);
  const isClosingRef = useRef(false);

  const translateY = useSharedValue(!hasUnifiedTabletCard && selection && !reducedMotion ? PHONE_SLIDE_Y : 0);
  const opacity = useSharedValue(hasUnifiedTabletCard ? 1 : 0);

  const onCardLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setCardSize((prev) =>
      prev.width === width && prev.height === height ? prev : { width, height },
    );
  }, []);

  const clearIfStillClosed = useCallback(() => {
    if (isClosingRef.current) {
      isClosingRef.current = false;
      setRenderedSelection(null);
    }
  }, []);

  useEffect(() => {
    const isInitialMount = !hasMountedRef.current;
    hasMountedRef.current = true;
    const layoutChanged = prevWideRef.current !== isWide;
    prevWideRef.current = isWide;

    if (hasUnifiedTabletCard) {
      cancelAnimation(translateY);
      cancelAnimation(opacity);
      isClosingRef.current = false;
      setRenderedSelection(selection);
      prevKeyRef.current = nextKey;
      translateY.value = 0;
      opacity.value = 1;
      return;
    }

    // Phone behavior: slide up along the bottom when selected, slide down & unmount when closed.
    if (selection) {
      const sameOpenCard = !isInitialMount && !layoutChanged && prevKeyRef.current === nextKey && !isClosingRef.current;
      if (sameOpenCard) return;

      cancelAnimation(translateY);
      cancelAnimation(opacity);

      isClosingRef.current = false;
      setRenderedSelection(selection);
      prevKeyRef.current = nextKey;

      if (reducedMotion) {
        translateY.value = 0;
        opacity.value = withTiming(1, { duration: 150 });
        return;
      }

      translateY.value = PHONE_SLIDE_Y;
      opacity.value = 0;
      translateY.value = withSpring(0, PHONE_SPRING);
      opacity.value = withTiming(1, { duration: 200, easing: Easing.out(Easing.cubic) });
      return;
    }

    if (prevKeyRef.current == null) {
      isClosingRef.current = false;
      setRenderedSelection(null);
      return;
    }

    cancelAnimation(translateY);
    cancelAnimation(opacity);

    prevKeyRef.current = null;
    isClosingRef.current = true;

    if (reducedMotion) {
      opacity.value = withTiming(0, { duration: 140 }, (finished) => {
        if (finished) runOnJS(clearIfStillClosed)();
      });
      return;
    }

    translateY.value = withTiming(
      PHONE_SLIDE_Y,
      { duration: 180, easing: Easing.in(Easing.cubic) },
      (finished) => {
        if (finished) runOnJS(clearIfStillClosed)();
      },
    );
    opacity.value = withTiming(0, { duration: 160, easing: Easing.in(Easing.quad) });
  }, [
    selection,
    nextKey,
    isWide,
    hasUnifiedTabletCard,
    reducedMotion,
    translateY,
    opacity,
    clearIfStillClosed,
  ]);

  useEffect(() => {
    if (!isOpen) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [isOpen, onClose]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateY: translateY.value }],
  }));

  const active = renderedSelection;
  const goal = active?.kind === "goal" ? scheduledItems.find((item) => item.id === active.id) : undefined;
  const place = active?.kind === "place" ? nearbyPlaces.find((p) => p.id === active.id) : undefined;
  const friendPin = active?.kind === "friendPin" ? friendPins.find((p) => p.id === active.id) : undefined;
  const gone =
    active != null &&
    ((active.kind === "goal" && !goal) ||
      (active.kind === "place" && !place) ||
      (active.kind === "friendPin" && !friendPin) ||
      (active.kind === "destination" && !destination));

  // The pin went away (goal removed, route cleared): nothing left to show.
  useEffect(() => {
    if (gone && selection) onClose();
  }, [gone, selection, onClose]);

  const showCollapsedHealthOnly = hasUnifiedTabletCard && (!active || gone);

  // Phones: only while a card is open (drop to 0 as soon as it starts closing).
  // Tablets: the unified card is always there, but in landscape it stops short of the right edge.
  const coversRightEdge = hasUnifiedTabletCard ? !isLandscapeTablet : selection != null && !gone;
  // The button rests 12px above the bottom; to keep that 12px gap above the card it rises by the
  // card's offset from the bottom plus its height.
  const cardOffset = hasUnifiedTabletCard ? TABLET_BOTTOM_OFFSET : 12;
  const liftTarget =
    coversRightEdge && cardSize.height > 0 ? Math.round(cardOffset + cardSize.height) : 0;

  useEffect(() => {
    if (!recenterLift) return;
    if (reducedMotion) {
      recenterLift.value = liftTarget;
      return;
    }
    recenterLift.value =
      liftTarget > 0
        ? withSpring(liftTarget, RECENTER_LIFT_SPRING)
        : withTiming(0, { duration: 200, easing: Easing.out(Easing.cubic) });
  }, [liftTarget, recenterLift, reducedMotion]);

  if (!showCollapsedHealthOnly && (!active || gone)) {
    return reactorsTarget ? (
      <PinReactorsModal target={reactorsTarget} onClose={() => setReactorsTarget(null)} />
    ) : null;
  }

  const showTabletStudyRing =
    hasUnifiedTabletCard && (showCollapsedHealthOnly || active?.kind === "you");

  const positionStyle = hasUnifiedTabletCard
    ? {
        position: "absolute" as const,
        left: TABLET_CARD_INSET,
        ...(isLandscapeTablet ? { width: tabletCardWidth } : { right: TABLET_CARD_INSET }),
        bottom: bottomInset + TABLET_BOTTOM_OFFSET,
      }
    : {
        position: "absolute" as const,
        left: 12,
        right: 12,
        bottom: bottomInset + 12,
      };

  return (
    <>
      <Animated.View
        pointerEvents={hasUnifiedTabletCard || selection ? "auto" : "none"}
        style={[animatedStyle, positionStyle]}
      >
        <View className="relative" style={{ overflow: "visible" }} onLayout={onCardLayout}>
          {showTabletStudyRing && healthBar ? (
            <StudyProgressRingSkia
              width={cardSize.width}
              height={cardSize.height}
              isStudying={healthBar.isStudying}
              studyStartedAtMs={studyStartedAtMs}
              active={healthBar.screenFocused}
              borderRadius={TABLET_CARD_RADIUS}
            />
          ) : null}

          <View className="rounded-3xl bg-white px-4 pb-4 pt-4" style={CARD_SHADOW}>
            {showCollapsedHealthOnly && healthBar ? (
              <HealthBarSection
                {...healthBar}
                headerRight={
                  onOpenYou ? (
                    <Pressable
                      onPress={() => {
                        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                        onOpenYou();
                      }}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel={t("map.markers.you")}
                      className="flex-row items-center gap-1 rounded-full bg-neutral-100 px-2.5 py-1 active:opacity-75"
                    >
                      <Text style={{ fontFamily: Pixelify.bold, fontSize: 11, color: INK }}>
                        {t("map.markers.you")}
                      </Text>
                      <Ionicons name="chevron-up" size={13} color="#525252" />
                    </Pressable>
                  ) : undefined
                }
              />
            ) : (
              <>
                <Pressable
                  onPress={onClose}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel={t("map.card.close")}
                  className="absolute right-3 top-3 z-10 size-8 items-center justify-center rounded-full bg-neutral-100 active:opacity-70"
                >
                  <Ionicons name="close" size={16} color="#404040" />
                </Pressable>

                {goal ? <GoalBody goal={goal} {...props} onShowReactors={setReactorsTarget} /> : null}
                {active?.kind === "you" ? (
                  <YouBody
                    location={props.location}
                    destination={destination}
                    hasArrived={props.hasArrived}
                    onClearDestination={props.onClearDestination}
                    wideCheckHealth={hasUnifiedTabletCard && !isLandscapeTablet}
                    healthSection={
                      hasUnifiedTabletCard && healthBar ? (
                        <View className="mt-3">
                          <HealthBarSection {...healthBar} />
                        </View>
                      ) : null
                    }
                  />
                ) : null}
                {active?.kind === "destination" && destination ? (
                  <DestinationBody {...props} destination={destination} />
                ) : null}
                {place ? <PlaceBody place={place} {...props} /> : null}
                {friendPin ? (
                  <FriendPinBody pin={friendPin} {...props} onShowReactors={setReactorsTarget} />
                ) : null}
              </>
            )}
          </View>
        </View>
      </Animated.View>

      <PinReactorsModal target={reactorsTarget} onClose={() => setReactorsTarget(null)} />
    </>
  );
});

// ─── Pieces ───────────────────────────────────────────────────────────────────

function IconBubble({ children }: { children: ReactNode }) {
  return (
    <View className="size-11 items-center justify-center rounded-2xl" style={{ backgroundColor: `${LUA_GREEN}1a` }}>
      {children}
    </View>
  );
}

function Header({
  icon,
  eyebrow,
  title,
  titlePlus = false,
  subtitle,
}: {
  icon: ReactNode;
  eyebrow?: ReactNode;
  title: string;
  titlePlus?: boolean;
  subtitle?: string;
}) {
  return (
    <View className="flex-row items-center gap-3 pr-9">
      {icon}
      <View className="min-w-0 flex-1">
        {eyebrow}
        <GlowingUsername
          text={title}
          isPlus={titlePlus}
          numberOfLines={2}
          style={{ fontFamily: Pixelify.bold, fontSize: 17, lineHeight: 21, color: INK }}
        />
        {subtitle ? (
          <Text numberOfLines={1} style={{ fontFamily: Pixelify.medium, fontSize: 12, color: MUTED }}>
            {subtitle}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

function CardButton({
  label,
  icon,
  primary,
  onPress,
}: {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  primary?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      className="flex-1 flex-row items-center justify-center gap-1.5 rounded-xl border px-3 py-3 active:opacity-85"
      style={primary ? { backgroundColor: LUA_GREEN, borderColor: LUA_GREEN } : { backgroundColor: "#fff", borderColor: "#e5e5e5" }}
    >
      <Ionicons name={icon} size={16} color={primary ? "#fff" : INK} />
      <Text style={{ fontFamily: Pixelify.bold, fontSize: 14, color: primary ? "#fff" : INK }}>{label}</Text>
    </Pressable>
  );
}

/**
 * "0.15 mi · 4 min walk" to a point along the real walking route, "Finding
 * walking route…" while it loads, or "~0.15 mi · …" from the straight-line
 * estimate if no route could be found.
 */
function useAwayText(location: LocationCoords | null, point: LatLngPoint | null): string | undefined {
  const { t } = useTranslation();
  const { progress, status } = useWalkingRoute(location, point);
  if (!location || !point || status === "idle") return undefined;
  if (status === "loading") return t("map.card.findingRoute");
  const meters = progress ? progress.remainingMeters : distanceFromSpriteMeters(location, point);
  const minutes = progress ? progress.remainingSeconds / 60 : walkingEtaMinutes(location, point);
  const miles = meters / METERS_PER_MILE;
  const distance = miles < 10 ? miles.toFixed(2) : String(Math.round(miles));
  return t("map.card.away", {
    // Only a failed route is a guess; next to the target the straight line is the walk.
    distance: status === "failed" ? `~${distance}` : distance,
    eta: formatWalkingEta(minutes),
  });
}

// ─── Bodies ───────────────────────────────────────────────────────────────────

function GoalBody({
  goal,
  myPins = [],
  location,
  destination,
  onWalkTo,
  onClearDestination,
  onShowReactors,
  onInviteGoal,
}: MapSelectionCardProps & {
  goal: ScheduledItem;
  onShowReactors: (target: PinReactorsModalTarget) => void;
}) {
  const { t } = useTranslation();
  const { profile } = useProfile();
  const isActiveDestination = isSamePoint(destination, goal);
  // A finished goal shows no distance, so it needs no route.
  const away = useAwayText(location, goal.completed ? null : goal);
  // The type's icon as it is now (types can be edited), or a flag for a goal with no type.
  const typeIcon = getGoalType(goal.themeKey)?.icon ?? UNTYPED_ICON;
  const reached = goal.reachedAtMs != null;
  const myPin = reached || goal.completed ? findMyPinForGoal(myPins, goal) : undefined;
  const myPinHasReactions =
    myPin != null &&
    myPin.counts.heart + myPin.counts.fire + myPin.counts.clap > 0;
  const isHomeGoal =
    goal.placeId === HOME_PLACE_ID ||
    (profile.home != null && haversineMeters(goal, profile.home) <= HOME_PRIVACY_RADIUS_METERS);
  const canInvite = !goal.completed && !goal.isPrivate && !isHomeGoal && onInviteGoal != null;
  const status = goal.completed
    ? { label: t("schedule.card.complete"), icon: "checkmark-circle" as const, color: TICK_GREEN, bg: "#dcfce7" }
    : reached
      ? { label: t("map.card.readyToTick"), icon: "flag" as const, color: TICK_GREEN, bg: "#f0fdf4" }
      : { label: t("schedule.card.notReached"), icon: "navigate-outline" as const, color: "#404040", bg: "#f5f5f5" };

  return (
    <>
      <Header
        icon={
          <IconBubble>
            <Ionicons name={typeIcon} size={22} color={LUA_GREEN} />
          </IconBubble>
        }
        eyebrow={
          <View className="flex-row items-center gap-1.5">
            <Text style={{ fontFamily: Pixelify.bold, fontSize: 12, color: LUA_GREEN }}>{goal.time}</Text>
            {goal.seriesId ? <Ionicons name="repeat" size={12} color={LUA_GREEN} /> : null}
          </View>
        }
        title={goal.title}
        subtitle={goal.location}
      />

      <View className="mt-3 flex-row flex-wrap items-center gap-2">
        <View className="flex-row items-center gap-1 rounded-full px-2.5 py-1" style={{ backgroundColor: status.bg }}>
          <Ionicons name={status.icon} size={12} color={status.color} />
          <Text style={{ fontFamily: Pixelify.bold, fontSize: 11, color: status.color }}>{status.label}</Text>
        </View>
        {goal.coopWith ? (
          <View className="flex-row items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1">
            <Ionicons name="people" size={12} color={TICK_GREEN} />
            <Text style={{ fontFamily: Pixelify.bold, fontSize: 11, color: TICK_GREEN }}>
              {t("coop.badgeWith", { name: goal.coopWith })}
            </Text>
          </View>
        ) : null}
        {away && !goal.completed ? (
          <Text style={{ fontFamily: Pixelify.medium, fontSize: 12, color: MUTED }}>{away}</Text>
        ) : null}
      </View>

      {myPin && myPinHasReactions ? (
        <View className="mt-3 flex-row flex-wrap items-center gap-2">
          {PIN_REACTIONS.map(({ key, activeBg, activeBorder, activeText }) => {
            const count = myPin.counts[key];
            if (count <= 0) return null;
            const openList = () => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              onShowReactors({ placeName: myPin.placeName, reactors: myPin.reactors });
            };
            return (
              <Pressable
                key={key}
                onPress={openList}
                onLongPress={openList}
                delayLongPress={320}
                accessibilityRole="button"
                className="flex-row items-center gap-1.5 rounded-xl px-3 py-1.5 active:opacity-80"
                style={{ backgroundColor: activeBg, borderWidth: 1.5, borderColor: activeBorder }}
              >
                <PixelReactionIcon kind={key} size={18} active />
                <Text style={{ fontFamily: Pixelify.bold, fontSize: 12, color: activeText }}>
                  {count}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {goal.note ? (
        <Text numberOfLines={3} className="mt-3" style={{ fontFamily: Pixelify.regular, fontSize: 12, lineHeight: 17, color: "#404040" }}>
          {goal.note}
        </Text>
      ) : null}

      {!goal.completed ? (
        <View className="mt-4 flex-row gap-2">
          {reached ? (
            <CardButton label={t("schedule.card.tickOff")} icon="checkmark-circle-outline" primary onPress={() => tickOffGoal(goal.id)} />
          ) : isActiveDestination ? (
            <CardButton
              label={t("map.liveTracking.clearPin")}
              icon="trash-outline"
              onPress={onClearDestination}
            />
          ) : (
            <CardButton
              label={t("map.card.walkHere")}
              icon="walk-outline"
              primary
              onPress={() => onWalkTo(goal)}
            />
          )}
          {canInvite ? (
            <CardButton
              label={t("coop.invite.buttonShort")}
              icon="people-outline"
              onPress={() => onInviteGoal(goal)}
            />
          ) : null}
        </View>
      ) : isActiveDestination ? (
        <View className="mt-4 flex-row gap-2">
          <CardButton
            label={t("map.liveTracking.clearPin")}
            icon="trash-outline"
            onPress={onClearDestination}
          />
        </View>
      ) : null}
    </>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <View className="flex-1 items-center rounded-2xl bg-neutral-50 px-1.5 py-2">
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.75}
        style={{ fontFamily: Pixelify.bold, fontSize: 14, color: INK }}
      >
        {value}
      </Text>
      <Text
        numberOfLines={1}
        style={{ fontFamily: Pixelify.medium, fontSize: 10, color: MUTED }}
      >
        {label}
      </Text>
    </View>
  );
}

function formatMiles(miles: number): string {
  return miles < 10 ? String(Math.round(miles * 10) / 10) : String(Math.round(miles));
}

const SpriteStatsRow = memo(function SpriteStatsRow({
  steps,
  milesText,
  workText,
  goalsDone,
  goalsTotal,
}: {
  steps: number;
  milesText: string;
  workText: string;
  goalsDone: number;
  goalsTotal: number;
}) {
  const { t } = useTranslation();
  return (
    <View className="mt-3 flex-row gap-1.5">
      <Stat value={formatXp(steps, getAppLocale())} label={t("map.card.steps")} />
      <Stat value={milesText} label={t("map.card.miles")} />
      <Stat value={workText} label={t("map.card.work")} />
      <Stat
        value={t("map.statsCard.goalsRatio", { done: goalsDone, total: goalsTotal })}
        label={t("map.card.goals")}
      />
    </View>
  );
});

function YouBody({
  location,
  destination,
  hasArrived = false,
  onClearDestination,
  healthSection,
  wideCheckHealth = false,
}: {
  location: LocationCoords | null;
  destination: LatLngPoint | null;
  hasArrived?: boolean;
  onClearDestination: () => void;
  healthSection?: ReactNode;
  wideCheckHealth?: boolean;
}) {
  const { t } = useTranslation();
  const { profile } = useProfile();
  const isPlus = useIsPlus();
  const steps = useGameStatsSelector((s) => s.stepsToday);
  const milesText = useGameStatsSelector((s) => formatMiles(s.distanceMiles));
  const workText = useGameStatsSelector((s) => formatHours(s.hoursStudied));
  const goalsDone = useGameStatsSelector((s) => s.goalsDone);
  const goalsTotal = useGameStatsSelector((s) => s.goalsTotal);
  const moving = location != null && !location.isStationary;
  const away = useAwayText(location, destination && !hasArrived ? destination : null);

  const openHealthStatus = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    router.push("/health-status");
  };

  return (
    <>
      <Header
        icon={<MySpriteAvatar size={44} backdrop="transparent" />}
        eyebrow={
          <Text style={{ fontFamily: Pixelify.bold, fontSize: 12, color: LUA_GREEN }}>{t("map.markers.you")}</Text>
        }
        title={profile.displayName}
        titlePlus={isPlus}
        subtitle={t(moving ? "map.card.walking" : "map.card.standingStill")}
      />
      {healthSection}
      <SpriteStatsRow
        steps={steps}
        milesText={milesText}
        workText={workText}
        goalsDone={goalsDone}
        goalsTotal={goalsTotal}
      />

      {/* Footer: long-press hint (or active route ETA) + Check Health */}
      <View className="mt-3.5 flex-row items-center justify-between gap-3">
        {destination ? (
          <>
            <View className="min-w-0 flex-1 flex-row items-center gap-2">
              <Ionicons
                name={hasArrived ? "checkmark-circle" : "walk-outline"}
                size={18}
                color={LUA_GREEN}
              />
              <Text
                numberOfLines={2}
                className="flex-1"
                style={{
                  fontFamily: Pixelify.semibold,
                  fontSize: 12,
                  lineHeight: 16,
                  color: hasArrived ? TICK_GREEN : "#404040",
                }}
              >
                {hasArrived ? t("map.liveTracking.arrived") : (away ?? t("map.card.findingRoute"))}
              </Text>
            </View>
            <View className="flex-row items-center gap-1.5">
              <Pressable
                onPress={onClearDestination}
                accessibilityRole="button"
                className="rounded-xl border border-neutral-200 bg-white px-3 py-2.5 active:opacity-80"
              >
                <Text style={{ fontFamily: Pixelify.bold, fontSize: 12, color: INK }}>
                  {t("map.liveTracking.clearPin")}
                </Text>
              </Pressable>
              <Pressable
                onPress={openHealthStatus}
                accessibilityRole="button"
                accessibilityLabel={t("map.statsCard.checkHealth")}
                className={
                  wideCheckHealth
                    ? "min-w-[168px] flex-row items-center justify-center gap-1.5 rounded-xl px-5 py-2.5 active:opacity-85"
                    : "items-center justify-center rounded-xl px-3 py-2.5 active:opacity-85"
                }
                style={{ backgroundColor: "#ecfdf5", borderWidth: 1.5, borderColor: "#bbf7d0" }}
              >
                <Ionicons name="heart-outline" size={16} color={TICK_GREEN} />
                {wideCheckHealth ? (
                  <Text style={{ fontFamily: Pixelify.bold, fontSize: 13, color: TICK_GREEN }}>
                    {t("map.statsCard.checkHealth")}
                  </Text>
                ) : null}
              </Pressable>
            </View>
          </>
        ) : (
          <>
            <View className="min-w-0 flex-1 flex-row items-center gap-2">
              <Ionicons name="locate-outline" size={18} color={LUA_GREEN} />
              <Text
                numberOfLines={2}
                className="flex-1"
                style={{ fontFamily: Pixelify.regular, fontSize: 12, lineHeight: 16, color: "#525252" }}
              >
                {t("map.liveTracking.longPressHint")}
              </Text>
            </View>
            <Pressable
              onPress={openHealthStatus}
              accessibilityRole="button"
              className={
                wideCheckHealth
                  ? "min-w-[200px] items-center justify-center rounded-xl px-8 py-2.5 active:opacity-85"
                  : "rounded-xl px-4 py-2.5 active:opacity-85"
              }
              style={{ backgroundColor: "#ecfdf5", borderWidth: 1.5, borderColor: "#bbf7d0" }}
            >
              <Text style={{ fontFamily: Pixelify.bold, fontSize: 13, color: TICK_GREEN }}>
                {t("map.statsCard.checkHealth")}
              </Text>
            </Pressable>
          </>
        )}
      </View>
    </>
  );
}

function DestinationBody({
  destination,
  location,
  onClearDestination,
  onClose,
}: MapSelectionCardProps & { destination: LatLngPoint }) {
  const { t } = useTranslation();
  const away = useAwayText(location, destination);
  return (
    <>
      <Header
        icon={
          <IconBubble>
            <Ionicons name="flag-outline" size={22} color={LUA_GREEN} />
          </IconBubble>
        }
        title={t("map.markers.destination")}
        subtitle={away}
      />
      <Text className="mt-3" style={{ fontFamily: Pixelify.regular, fontSize: 12, lineHeight: 17, color: "#404040" }}>
        {t("map.markers.destinationDescription")}
      </Text>
      <View className="mt-4 flex-row gap-2">
        <CardButton
          label={t("map.liveTracking.clearPin")}
          icon="trash-outline"
          onPress={() => {
            onClearDestination();
            onClose();
          }}
        />
      </View>
    </>
  );
}

function PlaceBody({
  place,
  location,
  destination,
  onWalkTo,
  onClearDestination,
}: MapSelectionCardProps & { place: NearbyPlace }) {
  const { t } = useTranslation();
  const away = useAwayText(location, place);
  const isActiveDestination = isSamePoint(destination, place);
  return (
    <>
      <Header
        icon={
          <IconBubble>
            <Ionicons name="location-outline" size={22} color={LUA_GREEN} />
          </IconBubble>
        }
        title={place.title}
        subtitle={place.subtitle ?? away}
      />
      <View className="mt-4 flex-row gap-2">
        {isActiveDestination ? (
          <CardButton
            label={t("map.liveTracking.clearPin")}
            icon="trash-outline"
            onPress={onClearDestination}
          />
        ) : (
          <CardButton
            label={t("map.card.walkHere")}
            icon="walk-outline"
            primary
            onPress={() => onWalkTo(place)}
          />
        )}
      </View>
    </>
  );
}

const PIN_REACTIONS: {
  key: PinReaction;
  activeBg: string;
  activeBorder: string;
  activeText: string;
}[] = [
  { key: "heart", activeBg: "#fff1f3", activeBorder: "#f5c2cb", activeText: "#c95b6e" },
  { key: "fire", activeBg: "#fff7ed", activeBorder: "#fdba74", activeText: "#c2590c" },
  { key: "clap", activeBg: "#f0fdf4", activeBorder: "#86efac", activeText: TICK_GREEN },
];

function FriendPinBody({
  pin,
  location,
  destination,
  onWalkTo,
  onClearDestination,
  onClose,
  onReactToPin,
  onCompareFriend,
  onShowReactors,
}: MapSelectionCardProps & {
  pin: FriendArrivalPin;
  onShowReactors: (target: PinReactorsModalTarget) => void;
}) {
  const { t } = useTranslation();
  const away = useAwayText(location, { latitude: pin.latitude, longitude: pin.longitude });
  const isActiveDestination = isSamePoint(destination, pin);
  const timeText = pin.arrivedAt
    ? formatAppTime(new Date(pin.arrivedAt), { hour: "numeric", minute: "2-digit" })
    : "";

  return (
    <>
      <Header
        icon={<SpriteAvatar look={pin.look} backdrop="transparent" size={44} />}
        eyebrow={
          <Text style={{ fontFamily: Pixelify.bold, fontSize: 12, color: LUA_GREEN }}>
            {t("map.friendPin.arrivedAt", { time: timeText })}
          </Text>
        }
        title={pin.displayName}
        titlePlus={pin.isPlus}
        subtitle={away ? `${pin.placeName} · ${away}` : pin.placeName}
      />

      <SpriteStatsRow
        steps={pin.todaySteps}
        milesText={formatMiles(pin.todayDistanceMiles)}
        workText={formatHours(pin.todayWorkHours)}
        goalsDone={pin.todayGoalsDone}
        goalsTotal={pin.todayGoalsTotal}
      />

      {/* One-tap pixel-art reactions (hold to see everyone who reacted) */}
      <View className="mt-3 flex-row items-center gap-2">
        {PIN_REACTIONS.map(({ key, activeBg, activeBorder, activeText }) => {
          const active = pin.myReaction === key;
          const count = pin.counts[key];
          return (
            <Pressable
              key={key}
              onPress={() => onReactToPin?.(pin.id, key)}
              onLongPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                onShowReactors({ placeName: pin.placeName, reactors: pin.reactors });
              }}
              delayLongPress={320}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              className="flex-row items-center gap-1.5 rounded-xl px-3 py-1.5 active:opacity-80"
              style={
                active
                  ? { backgroundColor: activeBg, borderWidth: 1.5, borderColor: activeBorder }
                  : { backgroundColor: "#f5f5f5", borderWidth: 1.5, borderColor: "#ececec" }
              }
            >
              <PixelReactionIcon kind={key} size={20} active={active} />
              {count > 0 ? (
                <Text
                  style={{
                    fontFamily: Pixelify.bold,
                    fontSize: 12,
                    color: active ? activeText : "#525252",
                  }}
                >
                  {count}
                </Text>
              ) : null}
            </Pressable>
          );
        })}
      </View>

      <View className="mt-4 flex-row gap-2">
        <CardButton
          label={t("map.friendPin.compare")}
          icon="people-outline"
          primary
          onPress={() => {
            onClose();
            onCompareFriend?.({
              id: pin.userId,
              displayName: pin.displayName,
              username: pin.username,
              look: pin.look,
              xp: pin.xp,
              streak: pin.streak,
              healthRatio: pin.healthRatio,
              challengeWins: pin.challengeWins,
              isPlus: pin.isPlus,
              todayGoalsDone: pin.todayGoalsDone,
              todayGoalsTotal: pin.todayGoalsTotal,
              todaySteps: pin.todaySteps,
              todayDistanceMiles: pin.todayDistanceMiles,
              todayWorkHours: pin.todayWorkHours,
            });
          }}
        />
        {isActiveDestination ? (
          <CardButton
            label={t("map.liveTracking.clearPin")}
            icon="trash-outline"
            onPress={onClearDestination}
          />
        ) : (
          <CardButton
            label={t("map.card.walkHere")}
            icon="walk-outline"
            onPress={() => onWalkTo({ latitude: pin.latitude, longitude: pin.longitude })}
          />
        )}
      </View>
    </>
  );
}
