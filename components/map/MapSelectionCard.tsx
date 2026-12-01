import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Animated, BackHandler, Pressable, Text, View } from "react-native";

import { formatXp } from "@/components/achievements/theme";
import type { FriendCompareTarget } from "@/components/friends/FriendCompareModal";
import type { MapSelection } from "@/components/map/GeoMapView";
import { PinReactorsModal, type PinReactorsModalTarget } from "@/components/map/PinReactorsModal";
import { PixelReactionIcon } from "@/components/map/PixelReactionIcon";
import { GlowingUsername } from "@/components/plus/PlusFlair";
import { MySpriteAvatar, SpriteAvatar } from "@/components/profile/SpriteAvatar";
import { Pixelify } from "@/constants/fonts";
import { LUA_GREEN } from "@/constants/mapAssets";
import type { LocationCoords } from "@/hooks/useLocation";
import { useIsPlus } from "@/lib/billing";
import {
  findMyPinForGoal,
  HOME_PRIVACY_RADIUS_METERS,
  type FriendArrivalPin,
  type MyArrivalPin,
  type PinReaction,
} from "@/lib/arrivalPins";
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
import { useWalkingRoute } from "@/lib/walkingRoute";

const INK = "#171717";
const MUTED = "#737373";
const TICK_GREEN = "#15803d";
const METERS_PER_MILE = 1609.344;
const CARD_SHADOW = {
  shadowColor: "#000",
  shadowOffset: { width: 0, height: 6 },
  shadowOpacity: 0.16,
  shadowRadius: 16,
  elevation: 10,
} as const;

function isSamePoint(a: LatLngPoint | null | undefined, b: LatLngPoint | null | undefined): boolean {
  return a != null && b != null && haversineMeters(a, b) <= 2;
}

type MapSelectionCardProps = {
  selection: MapSelection;
  scheduledItems: ScheduledItem[];
  nearbyPlaces: NearbyPlace[];
  friendPins?: FriendArrivalPin[];
  myPins?: MyArrivalPin[];
  location: LocationCoords | null;
  destination: LatLngPoint | null;
  hasArrived?: boolean;
  bottomInset: number;
  onClose: () => void;
  /** Sets the walking route to a point. */
  onWalkTo: (point: LatLngPoint) => void;
  onClearDestination: () => void;
  onReactToPin?: (pinId: string, reaction: PinReaction) => void;
  onCompareFriend?: (friend: FriendCompareTarget) => void;
  onInviteGoal?: (goal: ScheduledItem) => void;
  /** Tablets: shown inside the docked map panel, under the health bar, instead of floating. */
  docked?: boolean;
};

/**
 * The card that slides up over the bottom of the map when a pin or the
 * sprite is tapped, in place of the map's own pop-up. Closes with ✕, a tap
 * on empty map, or Android's back button.
 */
export const MapSelectionCard = memo(function MapSelectionCard(props: MapSelectionCardProps) {
  const { selection, scheduledItems, nearbyPlaces, friendPins = [], destination, bottomInset, onClose, docked = false } = props;
  const { t } = useTranslation();
  const slide = useRef(new Animated.Value(0)).current;
  const [reactorsTarget, setReactorsTarget] = useState<PinReactorsModalTarget | null>(null);
  const key =
    selection.kind === "goal" || selection.kind === "place" || selection.kind === "friendPin"
      ? `${selection.kind}:${selection.id}`
      : selection.kind;

  // Slide in afresh for each new selection.
  useEffect(() => {
    slide.setValue(0);
    Animated.spring(slide, { toValue: 1, useNativeDriver: true, speed: 18, bounciness: 5 }).start();
  }, [key, slide]);

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [onClose]);

  const goal = selection.kind === "goal" ? scheduledItems.find((item) => item.id === selection.id) : undefined;
  const place = selection.kind === "place" ? nearbyPlaces.find((p) => p.id === selection.id) : undefined;
  const friendPin = selection.kind === "friendPin" ? friendPins.find((p) => p.id === selection.id) : undefined;
  const gone =
    (selection.kind === "goal" && !goal) ||
    (selection.kind === "place" && !place) ||
    (selection.kind === "friendPin" && !friendPin) ||
    (selection.kind === "destination" && !destination);

  // The pin went away (goal removed, route cleared): nothing left to show.
  useEffect(() => {
    if (gone) onClose();
  }, [gone, onClose]);
  if (gone) return null;

  return (
    <>
      <Animated.View
        pointerEvents="box-none"
        style={[
          { opacity: slide.interpolate({ inputRange: [0, 1], outputRange: [0, 1], extrapolate: "clamp" }) },
          docked
            ? null
            : {
                position: "absolute",
                left: 12,
                right: 12,
                bottom: bottomInset + 12,
                transform: [{ translateY: slide.interpolate({ inputRange: [0, 1], outputRange: [40, 0] }) }],
              },
        ]}
      >
        <View
          className={docked ? "mt-3 border-t border-neutral-100 pt-3" : "rounded-3xl bg-white px-4 pb-4 pt-4"}
          style={docked ? undefined : CARD_SHADOW}
        >
          <Pressable
            onPress={onClose}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={t("map.card.close")}
            className={
              docked
                ? "absolute right-0 top-3 z-10 size-8 items-center justify-center rounded-full bg-neutral-100 active:opacity-70"
                : "absolute right-3 top-3 z-10 size-8 items-center justify-center rounded-full bg-neutral-100 active:opacity-70"
            }
          >
            <Ionicons name="close" size={16} color="#404040" />
          </Pressable>

          {goal ? <GoalBody goal={goal} {...props} onShowReactors={setReactorsTarget} /> : null}
          {selection.kind === "you" ? (
            <YouBody
              location={props.location}
              destination={destination}
              hasArrived={props.hasArrived}
              onClearDestination={props.onClearDestination}
            />
          ) : null}
          {selection.kind === "destination" && destination ? <DestinationBody {...props} destination={destination} /> : null}
          {place ? <PlaceBody place={place} {...props} /> : null}
          {friendPin ? <FriendPinBody pin={friendPin} {...props} onShowReactors={setReactorsTarget} /> : null}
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
}: {
  location: LocationCoords | null;
  destination: LatLngPoint | null;
  hasArrived?: boolean;
  onClearDestination: () => void;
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
                className="items-center justify-center rounded-xl px-3 py-2.5 active:opacity-85"
                style={{ backgroundColor: "#ecfdf5", borderWidth: 1.5, borderColor: "#bbf7d0" }}
              >
                <Ionicons name="heart-outline" size={16} color={TICK_GREEN} />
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
              className="rounded-xl px-4 py-2.5 active:opacity-85"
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
