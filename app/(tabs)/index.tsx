import { useIsFocused } from "@react-navigation/native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { FriendCompareModal, type FriendCompareTarget } from "@/components/friends/FriendCompareModal";
import { GeoMapView, type MapSelection } from "@/components/map/GeoMapView";
import { MapHealthBarCard, type MapHealthBarData } from "@/components/map/MapHealthBarCard";
import { MapSelectionCard } from "@/components/map/MapSelectionCard";
import { MapTopBar } from "@/components/map/MapTopBar";
import { CoopFriendPickerModal } from "@/components/schedule/CoopFriendPickerModal";
import { useDestinationTracking } from "@/hooks/useDestinationTracking";
import { useDistanceOdometer } from "@/hooks/useDistanceOdometer";
import { useFusedLocation } from "@/hooks/useFusedLocation";
import { useAccount } from "@/lib/account";
import {
  useFriendArrivalPins,
  useMyArrivalPins,
  type FriendArrivalPin,
  type PinReaction,
} from "@/lib/arrivalPins";
import { useMyLook } from "@/lib/avatarLook";
import { useIsPlus } from "@/lib/billing";
import { useNearbyCoopFriends, type CoopInvitePayload } from "@/lib/coop";
import { dayKey } from "@/lib/dayKey";
import {
  buildDevFriendPins,
  isDevFriendPinId,
  toggleDevPinReaction,
  useDevMapUsersEnabled,
} from "@/lib/devMapUsers";
import { getGameStats, useGameStatsSelector } from "@/lib/gameStats";
import { haversineMeters, type LatLngPoint } from "@/lib/geo";
import {
  checkInAtGoals,
  GOAL_ARRIVAL_RADIUS_METERS,
  STUDY_EXIT_RADIUS_METERS,
} from "@/lib/goalCheckIn";
import { getGoalType, goalTypeName, isWorkType, useGoalTypes } from "@/lib/goalTypes";
import {
  noopNearbyPlacesProvider,
  type NearbyPlace,
} from "@/lib/nearbyPlacesProvider";
import { useProfile } from "@/lib/profileStore";
import { useScheduledItems, type ScheduledItem } from "@/lib/scheduleStore";
import {
  setStudyCoopPartner,
  startStudySession,
  stopStudySession,
  useStudySessionSelector,
  type TimerMode,
} from "@/lib/studySession";
import { useScreenLayout } from "@/lib/screenLayout";
import { useWalkingRoute } from "@/lib/walkingRoute";

export default function MapScreen() {
  const insets = useSafeAreaInsets();
  const { isWide } = useScreenLayout();
  const healthRatio = useGameStatsSelector((s) => s.healthRatio);
  const activeStudyGoalId = useStudySessionSelector((s) =>
    s.startedAtMs != null ? s.activeGoalId : null,
  );
  const [nearbyPlaces, setNearbyPlaces] = useState<NearbyPlace[]>([]);
  const scheduledItems = useScheduledItems();
  // Read so an edited type's name updates the timer card.
  useGoalTypes();
  const [studyCalloutGoalId, setStudyCalloutGoalId] = useState<string | null>(
    null,
  );
  /** The pin or sprite whose card is open; defaults to the player's own summary card. */
  const [selection, setSelection] = useState<MapSelection | null>({ kind: "you" });
  const [compareFriend, setCompareFriend] = useState<FriendCompareTarget | null>(null);
  const [inviteGoal, setInviteGoal] = useState<CoopInvitePayload | null>(null);
  const closeSelection = useCallback(() => setSelection(null), []);
  const openYouSelection = useCallback(() => setSelection({ kind: "you" }), []);
  const handleSelect = useCallback((next: MapSelection | null) => {
    setSelection((prev) => {
      if (prev === next) return prev;
      if (!prev || !next) return next;
      if (prev.kind !== next.kind) return next;
      if (prev.kind === "you" || prev.kind === "destination") return prev;
      if ("id" in prev && "id" in next && prev.id === next.id) return prev;
      return next;
    });
  }, []);
  const isFocused = useIsFocused();

  // Two-pass initialization: first render boots the GPS subscription in High mode;
  // once the user drops a destination we switch the same subscription to BestForNavigation.
  const [hasDestination, setHasDestination] = useState(false);
  const { location, gpsLocation } = useFusedLocation({
    highFidelity: hasDestination,
  });
  const { pins: friendPins, react: reactToPin, refresh: refreshFriendPins } = useFriendArrivalPins(isFocused);
  const { pins: myArrivalPins } = useMyArrivalPins(isFocused);
  const devMapUsersEnabled = useDevMapUsersEnabled();
  const account = useAccount();
  const { profile } = useProfile();
  const myLook = useMyLook();
  const isPlus = useIsPlus();
  const [devFriendPins, setDevFriendPins] = useState<FriendArrivalPin[]>([]);
  const devAnchorRef = useRef<LatLngPoint | null>(null);

  const devFallbackAnchor = useMemo<LatLngPoint | null>(() => {
    if (gpsLocation) return { latitude: gpsLocation.latitude, longitude: gpsLocation.longitude };
    if (profile.home) return { latitude: profile.home.latitude, longitude: profile.home.longitude };
    if (scheduledItems[0]) {
      return { latitude: scheduledItems[0].latitude, longitude: scheduledItems[0].longitude };
    }
    return null;
  }, [gpsLocation, profile.home, scheduledItems]);

  useEffect(() => {
    if (!devMapUsersEnabled) {
      devAnchorRef.current = null;
      setDevFriendPins([]);
      return;
    }
    if (devAnchorRef.current || !devFallbackAnchor) return;
    devAnchorRef.current = devFallbackAnchor;
    setDevFriendPins(buildDevFriendPins(devFallbackAnchor));
  }, [devMapUsersEnabled, devFallbackAnchor]);

  const allFriendPins = useMemo(
    () => (devFriendPins.length > 0 ? [...friendPins, ...devFriendPins] : friendPins),
    [friendPins, devFriendPins],
  );

  const {
    destination,
    hasArrived,
    setDestination,
    clearDestination,
  } = useDestinationTracking(gpsLocation);

  // The real walk along streets. While it loads there's no line and no distance,
  // so a straight-line guess doesn't flash up first; only if it fails (or the pin
  // is a few steps away) does the straight line stand in.
  const { progress: destinationRoute, status: routeStatus } = useWalkingRoute(gpsLocation, destination);
  const routeLine =
    routeStatus === "ready"
      ? "route"
      : routeStatus === "failed" || routeStatus === "near"
        ? "straight"
        : "none";

  useEffect(() => {
    setHasDestination(destination != null);
  }, [destination]);

  useDistanceOdometer(gpsLocation);

  const handleSetDestination = useCallback(
    (point: LatLngPoint) => {
      setDestination(point);
      setSelection({ kind: "you" });
    },
    [setDestination],
  );

  // Provider hook for future live POI integration (currently returns []).
  const gpsLat = gpsLocation?.latitude;
  const gpsLng = gpsLocation?.longitude;
  useEffect(() => {
    if (gpsLat == null || gpsLng == null) return;
    let cancelled = false;

    noopNearbyPlacesProvider
      .getNearbyPlaces({
        latitude: gpsLat,
        longitude: gpsLng,
        radiusMeters: 800,
      })
      .then((places) => {
        if (!cancelled) setNearbyPlaces(places);
      })
      .catch(() => {
        if (!cancelled) setNearbyPlaces([]);
      });

    return () => {
      cancelled = true;
    };
  }, [gpsLat, gpsLng]);

  // Auto-check-in when arriving at any scheduled goal, and show the work timer
  // prompt while at a goal (stopping the session if the user leaves it).
  useEffect(() => {
    if (!gpsLocation) return;
    checkInAtGoals(gpsLocation);

    let nearestGoal: (typeof scheduledItems)[number] | null = null;
    let nearestDistance = Infinity;
    for (const item of scheduledItems) {
      const d = haversineMeters(
        { latitude: gpsLocation.latitude, longitude: gpsLocation.longitude },
        { latitude: item.latitude, longitude: item.longitude },
      );
      if (d <= GOAL_ARRIVAL_RADIUS_METERS && d < nearestDistance) {
        nearestGoal = item;
        nearestDistance = d;
      }
    }

    if (nearestGoal) {
      setStudyCalloutGoalId(nearestGoal.id);
      return;
    }

    if (!studyCalloutGoalId) return;
    const calloutGoal = scheduledItems.find((item) => item.id === studyCalloutGoalId);
    if (!calloutGoal) {
      setStudyCalloutGoalId(null);
      return;
    }

    const d = haversineMeters(
      { latitude: gpsLocation.latitude, longitude: gpsLocation.longitude },
      { latitude: calloutGoal.latitude, longitude: calloutGoal.longitude },
    );
    if (d > STUDY_EXIT_RADIUS_METERS) {
      setStudyCalloutGoalId(null);
    }
  }, [gpsLocation, scheduledItems, studyCalloutGoalId]);

  const studyCalloutGoal = useMemo(
    () =>
      studyCalloutGoalId
        ? scheduledItems.find((item) => item.id === studyCalloutGoalId) ?? null
        : null,
    [scheduledItems, studyCalloutGoalId],
  );

  // The timer card's goal type: Work counts as hours worked, another type keeps
  // its time on the goal, and a goal with no type keeps nothing.
  const calloutType = getGoalType(studyCalloutGoal?.themeKey);
  const timerMode: TimerMode = isWorkType(calloutType?.id) ? "work" : calloutType ? "typed" : "untyped";
  const timerTypeLabel = calloutType ? goalTypeName(calloutType) : null;

  const isStudyingAtCalloutGoal =
    !!studyCalloutGoal && activeStudyGoalId === studyCalloutGoal.id;

  const coopPartners = useNearbyCoopFriends(
    studyCalloutGoal ? { latitude: studyCalloutGoal.latitude, longitude: studyCalloutGoal.longitude } : null,
    isFocused && (!!studyCalloutGoal || isStudyingAtCalloutGoal),
  );

  useEffect(() => {
    setStudyCoopPartner(coopPartners[0] ?? null);
  }, [coopPartners]);

  const handleBeginStudy = useCallback(() => {
    if (!studyCalloutGoal) return;
    startStudySession(studyCalloutGoal, getGameStats().hoursStudied, timerMode);
  }, [studyCalloutGoal, timerMode]);

  const handleStopStudy = useCallback(() => {
    stopStudySession();
  }, []);

  const handleReactToPin = useCallback(
    (pinId: string, reaction: PinReaction) => {
      if (isDevFriendPinId(pinId)) {
        setDevFriendPins((prev) =>
          toggleDevPinReaction(prev, pinId, reaction, {
            userId: account.userId ?? "dev-me",
            username: account.username ?? "me",
            displayName: profile.displayName || account.username || "You",
            look: myLook,
            isPlus,
          }),
        );
        return;
      }
      void reactToPin(pinId, reaction);
    },
    [reactToPin, account.userId, account.username, profile.displayName, myLook, isPlus],
  );

  const handleCloseCompare = useCallback(() => setCompareFriend(null), []);
  const handleCloseInvite = useCallback(() => setInviteGoal(null), []);
  const handleFriendRemoved = useCallback(() => {
    setSelection(null);
    void refreshFriendPins();
  }, [refreshFriendPins]);

  const handleInviteGoalFromMap = useCallback((goal: ScheduledItem) => {
    setInviteGoal({
      day: dayKey(),
      title: goal.title,
      placeName: goal.location || goal.title,
      latitude: goal.latitude,
      longitude: goal.longitude,
      scheduledTime: goal.time,
      scheduledMinutes: goal.minutes ?? null,
      themeKey: goal.themeKey,
    });
  }, []);

  const healthBarData = useMemo<MapHealthBarData>(
    () => ({
      healthRatio,
      studyEligible: !!studyCalloutGoal,
      isStudying: isStudyingAtCalloutGoal,
      studyGoalLabel: studyCalloutGoal?.label,
      timerTypeLabel,
      isWorkMode: timerMode === "work",
      coopPartners,
      screenFocused: isFocused,
      onBeginStudy: studyCalloutGoal ? handleBeginStudy : undefined,
      onStopStudy: handleStopStudy,
    }),
    [
      healthRatio,
      studyCalloutGoal,
      isStudyingAtCalloutGoal,
      timerTypeLabel,
      timerMode,
      coopPartners,
      isFocused,
      handleBeginStudy,
      handleStopStudy,
    ],
  );

  return (
    <View className="flex-1 bg-neutral-100">
      <GeoMapView
        currentLocation={location}
        destination={destination}
        routePath={routeLine === "route" ? (destinationRoute?.remainingPath ?? null) : null}
        showStraightLine={routeLine === "straight"}
        nearbyPlaces={nearbyPlaces}
        scheduledItems={scheduledItems}
        friendPins={allFriendPins}
        onSetDestination={handleSetDestination}
        onSelect={handleSelect}
      />

      <View className="absolute inset-0 z-10" pointerEvents="box-none">
        <MapTopBar topInset={insets.top} />
        <View className="flex-1" pointerEvents="box-none">
          {isWide ? null : <MapHealthBarCard {...healthBarData} />}
          <MapSelectionCard
            selection={selection}
            scheduledItems={scheduledItems}
            nearbyPlaces={nearbyPlaces}
            friendPins={allFriendPins}
            myPins={myArrivalPins}
            location={gpsLocation}
            destination={destination}
            hasArrived={hasArrived}
            bottomInset={insets.bottom}
            onClose={closeSelection}
            onOpenYou={openYouSelection}
            healthBar={isWide ? healthBarData : undefined}
            onWalkTo={handleSetDestination}
            onClearDestination={clearDestination}
            onReactToPin={handleReactToPin}
            onCompareFriend={setCompareFriend}
            onInviteGoal={handleInviteGoalFromMap}
          />
        </View>
      </View>

      <FriendCompareModal
        friend={compareFriend}
        onClose={handleCloseCompare}
        onFriendRemoved={handleFriendRemoved}
      />
      <CoopFriendPickerModal
        visible={inviteGoal != null}
        goal={inviteGoal}
        onClose={handleCloseInvite}
      />
    </View>
  );
}
