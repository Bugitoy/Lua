import { Ionicons } from "@expo/vector-icons";
import { useIsFocused } from "@react-navigation/native";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Reanimated, { useAnimatedStyle, type SharedValue } from "react-native-reanimated";
import MapView, {
  AnimatedRegion,
  Circle,
  Marker,
  MarkerAnimated,
  Polyline,
  type LongPressEvent,
  type MapPressEvent,
  type Region,
} from "react-native-maps";

import { useFriendPinBitmap } from "@/components/map/friendPinMarker";
import { useMapPinBitmaps } from "@/components/map/mapPinMarker";
import { useUserWalkSpriteFrames } from "@/components/map/userSpriteMarker";
import {
  LUA_GREEN,
  MAP_REGION_DELTA,
  SPRITE_FRAMES,
} from "@/constants/mapAssets";
import { useIsOnScreen } from "@/hooks/useIsOnScreen";
import type { LocationCoords } from "@/hooks/useLocation";
import type { FriendArrivalPin } from "@/lib/arrivalPins";
import { useMyLook } from "@/lib/avatarLook";
import type { LatLngPoint } from "@/lib/geo";
import { spriteMapCoordinate } from "@/lib/mapMarker";
import type { NearbyPlace } from "@/lib/nearbyPlacesProvider";
import type { ScheduledItem } from "@/lib/scheduleStore";

const SPRITE_COLS = 4;

/**
 * Sprite movement is driven by `Animated.timing(coords)` between GPS fixes.
 * The tween targets a *projected* position one `MARKER_PROJECT_SECONDS` ahead
 * of the latest fix using filtered velocity (see below). Because we're always
 * sliding toward where we think we'll be next, the marker is continuously in
 * motion at the predicted pace and the next real fix smoothly corrects the
 * prediction mid-flight. The cap is sized to cover a full inter-fix gap.
 */
const MARKER_ANIM_MIN_DURATION_MS = 400;
const MARKER_ANIM_MAX_DURATION_MS = 1200;
const MARKER_ANIM_FIRST_FIX_DURATION_MS = 500;
/** Hide GPS accuracy ring when zoomed out past this — fixed-meter circle shrinks on-screen and looks odd vs the sprite. */
const ACCURACY_CIRCLE_HIDE_WHEN_LAT_DELTA_GT = 0.002;
const GOAL_GLOW_RADIUS_METERS = 30;
const GOAL_PENDING_FILL = "rgba(250, 204, 21, 0.07)";
const GOAL_PENDING_STROKE = "rgba(250, 204, 21, 0.24)";
const GOAL_PENDING_PIN = "#facc15";
const GOAL_COMPLETED_FILL = "rgba(22, 163, 74, 0.07)";
const GOAL_COMPLETED_STROKE = "rgba(22, 163, 74, 0.26)";

/** What the user tapped on the map; the screen shows a card for it. */
export type MapSelection =
  | { kind: "goal"; id: string }
  | { kind: "you" }
  | { kind: "destination" }
  | { kind: "place"; id: string }
  | { kind: "friendPin"; id: string };

type GeoMapViewProps = {
  currentLocation: LocationCoords | null;
  destination: LatLngPoint | null;
  /** The walking route to `destination`, from the user on. */
  routePath?: LatLngPoint[] | null;
  /**
   * Without `routePath`, whether to draw a straight line to `destination`
   * instead (no route available). False draws no line, e.g. while the
   * route is still loading.
   */
  showStraightLine?: boolean;
  nearbyPlaces: NearbyPlace[];
  scheduledItems?: ScheduledItem[];
  friendPins?: FriendArrivalPin[];
  onSetDestination?: (point: LatLngPoint) => void;
  /**
   * Tapping a pin or the sprite selects it; tapping empty map clears it
   * (null). The map draws no pop-up of its own.
   */
  onSelect?: (selection: MapSelection | null) => void;
  /** When false the map ignores taps, hides the recenter button, and disables long-press destination drops. */
  interactive?: boolean;
  /** Resting distance from the map's bottom edge to the recenter button (bottom-right corner). */
  recenterButtonBottom?: number;
  /** Animated amount the recenter button rises from its resting spot, e.g. to clear a bottom card. */
  recenterButtonLift?: SharedValue<number>;
};

function regionFor(latitude: number, longitude: number): Region {
  return {
    latitude,
    longitude,
    latitudeDelta: MAP_REGION_DELTA,
    longitudeDelta: MAP_REGION_DELTA,
  };
}

function headingToSpriteRow(heading: number | null): number | null {
  if (heading == null || heading < 0) return null;
  if (heading >= 315 || heading < 45) return 2; // up
  if (heading >= 45 && heading < 135) return 1; // right
  if (heading >= 135 && heading < 225) return 0; // down
  return 3; // left
}

type UserSpriteMarkerProps = {
  coordinate: AnimatedRegion;
  heading: number | null;
  isStationary: boolean;
  /** False while the map can't be seen; the walk cycle stops. */
  animating: boolean;
  onPress?: () => void;
};

/**
 * Owns the walk-cycle timer so each frame re-renders only this marker rather
 * than every goal pin and circle on the map.
 */
const FriendArrivalMarker = memo(function FriendArrivalMarker({
  pin,
  onPress,
}: {
  pin: FriendArrivalPin;
  onPress?: () => void;
}) {
  const bitmap = useFriendPinBitmap(pin.look);

  return (
    <Marker
      coordinate={{ latitude: pin.latitude, longitude: pin.longitude }}
      anchor={{ x: 0.5, y: bitmap ? bitmap.anchorY : 0.55 }}
      image={bitmap ? { uri: bitmap.uri } : SPRITE_FRAMES[0][0]}
      tracksViewChanges={false}
      zIndex={250}
      onPress={onPress}
    />
  );
});

/** Maps 4-beat walk step (0=stand, 1=stepL, 2=stand, 3=stepR) to the 3 pre-mounted pose layers. */
const STEP_TO_POSE = [0, 1, 0, 2] as const;

const UserSpriteMarker = memo(function UserSpriteMarker({
  coordinate,
  heading,
  isStationary,
  animating,
  onPress,
}: UserSpriteMarkerProps) {
  const myLook = useMyLook();
  const customSprites = useUserWalkSpriteFrames(myLook);
  const [walkStep, setWalkStep] = useState(0);
  const [spriteRow, setSpriteRow] = useState(0);

  // Sprite row: only adopt a new row when heading is actually known, otherwise hold last.
  useEffect(() => {
    const nextRow = headingToSpriteRow(heading);
    if (nextRow != null) {
      setSpriteRow(nextRow);
    }
  }, [heading]);

  // Walk cycle only runs while moving; standing still holds pose 0 with zero marker updates.
  useEffect(() => {
    if (!animating || isStationary) {
      setWalkStep(0);
      return;
    }
    const id = setInterval(() => {
      setWalkStep((prev) => (prev + 1) % SPRITE_COLS);
    }, 170);
    return () => clearInterval(id);
  }, [isStationary, animating]);

  const activePose = isStationary ? 0 : STEP_TO_POSE[walkStep];

  if (!customSprites) {
    return (
      <MarkerAnimated
        coordinate={coordinate as unknown as Region}
        anchor={{ x: 0.5, y: 0.55 }}
        image={SPRITE_FRAMES[spriteRow][walkStep]}
        tracksViewChanges={false}
        zIndex={999}
        onPress={onPress}
      />
    );
  }

  // Mount the 3 pre-decoded poses for the current direction and flip GPU opacity
  // (marker.setAlpha) instead of swapping `image` URIs every 170 ms — Android's
  // MapMarker otherwise destroys its shared icon and re-decodes base64 via Fresco
  // on every step, causing a visible flash.
  const rowPoses = customSprites.poses[spriteRow];
  return (
    <>
      {rowPoses.map((poseImage, poseIdx) => {
        const active = poseIdx === activePose;
        return (
          <MarkerAnimated
            key={`user-pose-${poseIdx}`}
            coordinate={coordinate as unknown as Region}
            anchor={{ x: 0.5, y: customSprites.anchorY }}
            image={poseImage}
            opacity={active ? 1 : 0}
            style={{ opacity: active ? 1 : 0 }}
            tracksViewChanges={false}
            zIndex={active ? 999 : 998}
            onPress={onPress}
          />
        );
      })}
    </>
  );
});

function GeoMapViewImpl({
  currentLocation,
  destination,
  routePath = null,
  showStraightLine = true,
  nearbyPlaces,
  scheduledItems = [],
  friendPins = [],
  onSetDestination,
  onSelect,
  interactive = true,
  recenterButtonBottom = RECENTER_BUTTON_DEFAULT_BOTTOM,
  recenterButtonLift,
}: GeoMapViewProps) {
  const { t } = useTranslation();
  const mapPins = useMapPinBitmaps();
  const mapRef = useRef<MapView | null>(null);
  const hasCenteredOnUserRef = useRef(false);
  /** Wall-clock ms of the previous GPS fix, used to size the next marker tween. */
  const lastFixMsRef = useRef<number | null>(null);

  const animatedCoordinateRef = useRef<AnimatedRegion | null>(null);
  if (animatedCoordinateRef.current == null && currentLocation) {
    animatedCoordinateRef.current = new AnimatedRegion({
      latitude: currentLocation.latitude,
      longitude: currentLocation.longitude,
      latitudeDelta: 0,
      longitudeDelta: 0,
    });
  }

  /** Only the threshold crossing matters, so panning doesn't re-render the map. */
  const [zoomedInForAccuracy, setZoomedInForAccuracy] = useState(
    MAP_REGION_DELTA <= ACCURACY_CIRCLE_HIDE_WHEN_LAT_DELTA_GT,
  );

  const isStationary = currentLocation?.isStationary ?? true;
  const onScreen = useIsOnScreen();
  // Tabs stay mounted after a visit, so a map on a hidden tab would keep animating.
  const isFocused = useIsFocused();

  const initialRegion = useMemo(
    () =>
      currentLocation
        ? regionFor(currentLocation.latitude, currentLocation.longitude)
        : undefined,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // Smoothly animate the user marker between fixes at native level, projecting
  // forward with the latest filtered velocity so we don't freeze between fixes.
  useEffect(() => {
    if (!currentLocation) return;
    if (!animatedCoordinateRef.current) {
      animatedCoordinateRef.current = new AnimatedRegion({
        latitude: currentLocation.latitude,
        longitude: currentLocation.longitude,
        latitudeDelta: 0,
        longitudeDelta: 0,
      });
      lastFixMsRef.current = Date.now();
      return;
    }

    // Dead-reckon: aim the tween at where we'll likely be MARKER_PROJECT_SECONDS
    // from now. If the prediction is right, the next fix barely nudges the tween;
    // if it's wrong, the next fix replaces the in-flight tween from the current
    // animated value and corrects smoothly.
    const projected = spriteMapCoordinate(currentLocation);
    const targetLat = projected.latitude;
    const targetLng = projected.longitude;

    // Match the tween to the real inter-fix cadence so the slide finishes
    // around the time the next fix lands. Continuous motion, no freeze.
    const now = Date.now();
    const sincePrev =
      lastFixMsRef.current == null ? null : now - lastFixMsRef.current;
    lastFixMsRef.current = now;
    const duration =
      sincePrev == null
        ? MARKER_ANIM_FIRST_FIX_DURATION_MS
        : Math.min(
            MARKER_ANIM_MAX_DURATION_MS,
            Math.max(MARKER_ANIM_MIN_DURATION_MS, sincePrev),
          );

    animatedCoordinateRef.current
      .timing({
        latitude: targetLat,
        longitude: targetLng,
        latitudeDelta: 0,
        longitudeDelta: 0,
        duration,
        useNativeDriver: false,
        // `toValue` is required by the Animated typings, but AnimatedRegion#timing
        // ignores it and reads each axis (`latitude`, `longitude`, …) directly.
        toValue: 0,
      })
      .start();
    // Runs only when the fix's numbers change, not on every new location object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    currentLocation?.latitude,
    currentLocation?.longitude,
    currentLocation?.vxMps,
    currentLocation?.vyMps,
  ]);

  // Auto-recenter map once on the very first fix; afterwards we leave control to the user
  // and the explicit recenter button below.
  useEffect(() => {
    if (!currentLocation || !mapRef.current) return;
    if (hasCenteredOnUserRef.current) return;
    hasCenteredOnUserRef.current = true;
    mapRef.current.animateToRegion(
      regionFor(currentLocation.latitude, currentLocation.longitude),
      750,
    );
  }, [currentLocation]);

  const pathCoordinates = useMemo(() => {
    if (!currentLocation || !destination) return [];
    const start = spriteMapCoordinate(currentLocation);
    // The route starts at the GPS fix; begin it at the sprite so the line meets it.
    if (routePath && routePath.length >= 2) return [start, ...routePath.slice(1)];
    return showStraightLine ? [start, destination] : [];
    // Compass turns replace `currentLocation` without moving the line's start.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    currentLocation?.latitude,
    currentLocation?.longitude,
    currentLocation?.vxMps,
    currentLocation?.vyMps,
    destination,
    routePath,
    showStraightLine,
  ]);

  const handleLongPress = (event: LongPressEvent) => {
    if (!interactive || !onSetDestination) return;
    const { latitude, longitude } = event.nativeEvent.coordinate;
    onSetDestination({ latitude, longitude });
  };

  /** Tapping a marker selects it; null while the map is a static preview. */
  const select = interactive && onSelect ? onSelect : null;

  const handleSelectYou = useCallback(() => {
    select?.({ kind: "you" });
  }, [select]);

  const handleMapPress = (event: MapPressEvent) => {
    // iOS also reports marker taps here; those are handled by the marker.
    if (event.nativeEvent.action === "marker-press") return;
    select?.(null);
  };

  const recenterOnUser = () => {
    if (!currentLocation || !mapRef.current) return;
    mapRef.current.animateToRegion(
      regionFor(currentLocation.latitude, currentLocation.longitude),
      450,
    );
  };

  const accuracyRadius =
    currentLocation?.accuracy != null && currentLocation.accuracy > 0
      ? Math.min(currentLocation.accuracy, 60)
      : null;

  const showAccuracyCircle = accuracyRadius != null && zoomedInForAccuracy;

  return (
    <View style={styles.container}>
      <MapView
        ref={mapRef}
        style={StyleSheet.absoluteFill}
        initialRegion={initialRegion}
        showsUserLocation={false}
        showsMyLocationButton={false}
        scrollEnabled={interactive}
        zoomEnabled={interactive}
        rotateEnabled={interactive}
        pitchEnabled={interactive}
        onLongPress={interactive ? handleLongPress : undefined}
        onPress={select ? handleMapPress : undefined}
        // Android would otherwise pan to a tapped pin; the card shows its details instead.
        moveOnMarkerPress={false}
        onRegionChangeComplete={(region) => {
          setZoomedInForAccuracy(
            region.latitudeDelta <= ACCURACY_CIRCLE_HIDE_WHEN_LAT_DELTA_GT,
          );
        }}
      >
        {currentLocation && showAccuracyCircle ? (
          <Circle
            center={{
              latitude: currentLocation.latitude,
              longitude: currentLocation.longitude,
            }}
            radius={accuracyRadius!}
            strokeColor="rgba(22, 163, 74, 0.26)"
            fillColor="rgba(22, 163, 74, 0.07)"
            strokeWidth={1}
          />
        ) : null}

        {scheduledItems.map((item) => {
          const isReachedOrDone = item.completed || item.reachedAtMs != null;
          return (
            <Circle
              key={`glow-${item.id}`}
              center={{ latitude: item.latitude, longitude: item.longitude }}
              radius={GOAL_GLOW_RADIUS_METERS}
              fillColor={
                isReachedOrDone ? GOAL_COMPLETED_FILL : GOAL_PENDING_FILL
              }
              strokeColor={
                isReachedOrDone ? GOAL_COMPLETED_STROKE : GOAL_PENDING_STROKE
              }
              strokeWidth={1.5}
            />
          );
        })}

        {scheduledItems.map((item) => {
          const isReachedOrDone = item.completed || item.reachedAtMs != null;
          const pin = isReachedOrDone ? mapPins.goalCompleted : mapPins.goalPending;
          return (
            <Marker
              key={`pin-${item.id}-${isReachedOrDone ? "green" : "amber"}`}
              coordinate={{
                latitude: item.latitude,
                longitude: item.longitude,
              }}
              onPress={select ? () => select({ kind: "goal", id: item.id }) : undefined}
              image={pin?.image}
              anchor={pin ? { x: 0.5, y: pin.anchorY } : undefined}
              pinColor={pin ? undefined : isReachedOrDone ? LUA_GREEN : GOAL_PENDING_PIN}
              tracksViewChanges={false}
              zIndex={100}
            />
          );
        })}

        {currentLocation && animatedCoordinateRef.current ? (
          <UserSpriteMarker
            coordinate={animatedCoordinateRef.current}
            heading={currentLocation.heading}
            isStationary={isStationary}
            animating={onScreen && isFocused}
            onPress={select ? handleSelectYou : undefined}
          />
        ) : null}

        {destination ? (
          <Marker
            coordinate={destination}
            onPress={select ? () => select({ kind: "destination" }) : undefined}
            image={mapPins.destination?.image}
            anchor={mapPins.destination ? { x: 0.5, y: mapPins.destination.anchorY } : undefined}
            pinColor={mapPins.destination ? undefined : LUA_GREEN}
            tracksViewChanges={false}
            zIndex={150}
          />
        ) : null}

        {pathCoordinates.length >= 2 ? (
          <Polyline
            coordinates={pathCoordinates}
            strokeColor={LUA_GREEN}
            strokeWidth={4}
            lineDashPattern={[6, 8]}
          />
        ) : null}

        {nearbyPlaces.map((place) => (
          <Marker
            key={place.id}
            coordinate={{
              latitude: place.latitude,
              longitude: place.longitude,
            }}
            onPress={select ? () => select({ kind: "place", id: place.id }) : undefined}
            image={mapPins.place?.image}
            anchor={mapPins.place ? { x: 0.5, y: mapPins.place.anchorY } : undefined}
            pinColor={mapPins.place ? undefined : "#f59e0b"}
            tracksViewChanges={false}
          />
        ))}

        {friendPins.map((pin) => (
          <FriendArrivalMarker
            key={`friend-pin-${pin.id}`}
            pin={pin}
            onPress={select ? () => select({ kind: "friendPin", id: pin.id }) : undefined}
          />
        ))}
      </MapView>

      {interactive ? (
        <RecenterButton
          bottom={recenterButtonBottom}
          lift={recenterButtonLift}
          label={t("a11y.recenterOnMe")}
          onPress={recenterOnUser}
        />
      ) : null}

      {interactive && !currentLocation ? (
        <View style={styles.centeringHint}>
          <Text style={styles.centeringHintText}>
            {t("map.acquiringLocation")}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const RECENTER_BUTTON_DEFAULT_BOTTOM = 12;

/**
 * Bottom-right recenter button. `lift` is animated by whoever owns it (the selection card), and
 * drives a transform on the UI thread, so the button moves without re-rendering the map.
 */
function RecenterButton({
  bottom,
  lift,
  label,
  onPress,
}: {
  bottom: number;
  lift?: SharedValue<number>;
  label: string;
  onPress: () => void;
}) {
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: lift ? -lift.value : 0 }],
  }));

  return (
    <Reanimated.View
      style={[styles.recenterSlot, { bottom }, animatedStyle]}
      pointerEvents="box-none"
    >
      <Pressable
        accessibilityLabel={label}
        onPress={onPress}
        style={styles.recenterButton}
        hitSlop={8}
      >
        <Ionicons name="locate" size={18} color="#111827" />
      </Pressable>
    </Reanimated.View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  centeringHint: {
    position: "absolute",
    left: 12,
    right: 12,
    top: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: "rgba(0,0,0,0.65)",
  },
  centeringHintText: {
    color: "#ffffff",
    fontSize: 12,
  },
  recenterSlot: {
    position: "absolute",
    right: 12,
  },
  recenterButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#ffffff",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15,
    shadowRadius: 4,
    elevation: 4,
  },
});

export const GeoMapView = memo(GeoMapViewImpl);
