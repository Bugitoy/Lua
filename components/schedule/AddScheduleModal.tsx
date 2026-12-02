import { Ionicons } from "@expo/vector-icons";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import {
  Dimensions,
  Keyboard,
  type LayoutChangeEvent,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useTranslation } from "react-i18next";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ACH } from "@/components/achievements/theme";
import { GoalTypesManager } from "@/components/schedule/GoalTypesManager";
import { HomeAddressPrompt } from "@/components/schedule/HomeAddressPrompt";
import { MapLocationPicker } from "@/components/schedule/MapLocationPicker";
import { NearbyLocationSearchField } from "@/components/schedule/NearbyLocationSearchField";
import {
  DEFAULT_REPEAT_CHOICE,
  RepeatField,
  ruleFromChoice,
  type RepeatChoice,
} from "@/components/schedule/RepeatField";
import { ChoicePrompt } from "@/components/schedule/ChoicePrompt";
import { CoopFriendPickerModal } from "@/components/schedule/CoopFriendPickerModal";
import { RepeatUntilPicker } from "@/components/schedule/RepeatUntilPicker";
import { ScheduleCalendar } from "@/components/schedule/ScheduleCalendar";
import { TimeWheelPicker } from "@/components/schedule/TimeWheelPicker";
import { AppAlertHost } from "@/components/settings/AppAlertHost";
import { Pixelify } from "@/constants/fonts";
import { LUA_GREEN } from "@/constants/mapAssets";
import { MONETIZATION_ENABLED } from "@/constants/monetization";
import { FREE_MAX_GOALS_PER_DAY } from "@/constants/tierLimits";
import { closeAppAlert, useAppAlert } from "@/lib/appAlert";
import { HOME_PRIVACY_RADIUS_METERS } from "@/lib/arrivalPins";
import { useIsPlus } from "@/lib/billing";
import { startOfDay } from "@/lib/dayKey";
import { useFriends } from "@/lib/friends";
import { haversineMeters } from "@/lib/geo";
import { plansOn, useGoalPlans } from "@/lib/goalPlans";
import { getGoalType, goalTypeName, UNTYPED_ICON, useGoalTypes } from "@/lib/goalTypes";
import { HOME_PLACE_ID, homeAsPlace } from "@/lib/homeAddress";
import { formatAppDate, formatAppTime } from "@/lib/i18n/formatLocale";
import type { NearbyPlace } from "@/lib/nearbyPlacesProvider";
import { openLuarlyPlusScreen, showLuarlyPlusLimitPrompt } from "@/lib/plusUpsell";
import { useProfile, type HomeAddress } from "@/lib/profileStore";
import { presetOf, type RepeatRule } from "@/lib/repeatRule";
import type { GoalDraft, RepeatScope } from "@/lib/scheduleActions";
import { useScheduledItems } from "@/lib/scheduleStore";
import { TOO_CLOSE_GOAL_METERS } from "@/lib/walkingRules";
import { useSheetFrame } from "@/lib/screenLayout";

import { themePreset, type ScheduleIconName, type ScheduleThemeKey } from "./scheduleTypes";

/** Returns a clean copy of `now` with seconds cleared. */
function defaultPickerTime(): Date {
  const d = new Date();
  d.setSeconds(0, 0);
  return d;
}

function timeFromMinutes(minutes: number): Date {
  const d = new Date();
  d.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
  return d;
}

/** "Sat, Nov 14" */
function shortDate(day: string): string {
  return formatAppDate(startOfDay(day), { weekday: "short", month: "short", day: "numeric" });
}

function choiceFromRule(rule: RepeatRule | null): RepeatChoice {
  const preset = presetOf(rule);
  if (preset === "custom" && rule && rule.unit !== "weekdays") {
    return { preset, every: rule.every, unit: rule.unit };
  }
  return { ...DEFAULT_REPEAT_CHOICE, preset };
}

/** Smooth ease-out-quintic curve: visibly glides from the bottom edge without teleporting. */
const SHEET_ENTER_EASING = Easing.bezier(0.22, 1, 0.36, 1);
const SHEET_EXIT_EASING = Easing.bezier(0.32, 0.72, 0, 1);
const ENTER_BACKDROP_MS = 320;
const ENTER_SHEET_MS = 400;
const EXIT_MS = 280;

type FieldKey = "when" | "title" | "note" | "location";

/**
 * Tracks how much of the sheet the on-screen keyboard overlaps without causing
 * extra re-renders on initial mount/layout while the keyboard is hidden.
 */
function useKeyboardOverlap(): {
  keyboardOverlap: number;
  onRootLayout: (e: LayoutChangeEvent) => void;
} {
  const [keyboardOverlap, setKeyboardOverlap] = useState(0);
  const keyboardHeightRef = useRef(0);
  const baseHeightRef = useRef(0);
  const rootHeightRef = useRef(0);

  const recompute = useCallback(() => {
    const next = Math.max(
      0,
      keyboardHeightRef.current - Math.max(0, baseHeightRef.current - rootHeightRef.current),
    );
    setKeyboardOverlap((prev) => (prev === next ? prev : next));
  }, []);

  useEffect(() => {
    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const showSub = Keyboard.addListener(showEvent, (e) => {
      keyboardHeightRef.current = e.endCoordinates.height;
      recompute();
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      keyboardHeightRef.current = 0;
      recompute();
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [recompute]);

  const onRootLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const h = e.nativeEvent.layout.height;
      rootHeightRef.current = h;
      if (keyboardHeightRef.current === 0) baseHeightRef.current = h;
      recompute();
    },
    [recompute],
  );

  return { keyboardOverlap, onRootLayout };
}

type AddScheduleModalProps = {
  visible: boolean;
  onClose: () => void;
  /** `scope` is "this" only when editing one day of a repeating goal and that was chosen. */
  onSave: (draft: GoalDraft, scope: RepeatScope, inviteFriendIds?: string[]) => void;
  /** Current user coordinates — used to rank / disambiguate search results. */
  userLocation: { latitude: number; longitude: number } | null;
  today: string;
  /** The day a new goal starts on: the day chosen on the calendar. */
  defaultDay: string;
  /** The goal being edited, or null for a new goal. */
  editing?: GoalDraft | null;
  /** Keeps the date fixed while editing (a repeating goal). */
  lockDate?: boolean;
  /** Editing one day of a repeating goal: ask "This goal only / This and future goals" on save. */
  askScope?: boolean;
  /** Template blueprint mode: hides Date, Repeat, Co-op invites, and per-day Free caps. */
  templateMode?: boolean;
  /** Optional delete action (used when editing a goal inside a template). */
  onDelete?: () => void;
};

/**
 * Lightweight host that mounts `AddScheduleSheet` only while open (or animating
 * closed) and snapshots the session props synchronously so the sheet renders
 * its final form contents on frame 1 with zero mid-animation layout jumps.
 */
export const AddScheduleModal = memo(function AddScheduleModal({
  visible,
  onClose,
  onSave,
  userLocation,
  today,
  defaultDay,
  editing = null,
  lockDate = false,
  askScope = false,
  templateMode = false,
  onDelete,
}: AddScheduleModalProps) {
  const [mounted, setMounted] = useState(visible);
  const [prevVisible, setPrevVisible] = useState(visible);
  const [session, setSession] = useState(() => ({
    id: 0,
    editing,
    defaultDay,
    lockDate,
    askScope,
    templateMode,
  }));

  if (visible !== prevVisible) {
    setPrevVisible(visible);
    if (visible) {
      setMounted(true);
      setSession((prev) => ({
        id: prev.id + 1,
        editing,
        defaultDay,
        lockDate,
        askScope,
        templateMode,
      }));
    }
  }

  const handleExited = useCallback(() => {
    setMounted(false);
  }, []);

  if (!mounted) return null;

  return (
    <AddScheduleSheet
      key={session.id}
      visible={visible}
      onClose={onClose}
      onExited={handleExited}
      onSave={onSave}
      userLocation={userLocation}
      today={today}
      defaultDay={session.defaultDay}
      editing={session.editing}
      lockDate={session.lockDate}
      askScope={session.askScope}
      templateMode={session.templateMode}
      onDelete={onDelete}
    />
  );
});

function AddScheduleSheet({
  visible,
  onClose,
  onExited,
  onSave,
  userLocation,
  today,
  defaultDay,
  editing = null,
  lockDate = false,
  askScope = false,
  templateMode = false,
  onDelete,
}: AddScheduleModalProps & { onExited: () => void }) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const sheetFrame = useSheetFrame();
  const reduceMotion = useReducedMotion();
  const appAlert = useAppAlert();

  // Initialize form state synchronously from `editing` so frame 1 is already
  // laid out with its final height and content while the sheet glides in.
  const [day, setDay] = useState(() => editing?.day ?? defaultDay);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [time, setTime] = useState<Date | null>(() =>
    editing?.fields.minutes != null ? timeFromMinutes(editing.fields.minutes) : null,
  );
  /** Time text of an edited goal saved before times were stored as minutes. */
  const [fallbackTime] = useState<string | null>(() =>
    editing && editing.fields.minutes == null ? editing.fields.time : null,
  );
  const [showTimePicker, setShowTimePicker] = useState(false);
  const [title, setTitle] = useState(() => editing?.fields.title ?? "");
  const [note, setNote] = useState(() => editing?.fields.note ?? "");
  const [searchQuery, setSearchQuery] = useState(() => editing?.fields.location ?? "");
  const [picked, setPicked] = useState<NearbyPlace | null>(() =>
    editing
      ? {
          id: editing.fields.placeId ?? `${editing.fields.latitude},${editing.fields.longitude}`,
          title: editing.fields.location,
          latitude: editing.fields.latitude,
          longitude: editing.fields.longitude,
        }
      : null,
  );
  /** The goal's type; null is a goal with no type, the default. */
  const [theme, setTheme] = useState<ScheduleThemeKey | null>(() => editing?.fields.themeKey ?? null);
  const goalTypes = useGoalTypes();
  /** "Goal types" (add, edit, delete) is open over the sheet. */
  const [typesOpen, setTypesOpen] = useState(false);
  // A type deleted while chosen leaves the goal with no type.
  useEffect(() => {
    if (theme && !goalTypes.some((type) => type.id === theme)) setTheme(null);
  }, [goalTypes, theme]);
  const [repeat, setRepeat] = useState<RepeatChoice>(() =>
    editing ? choiceFromRule(editing.repeat) : DEFAULT_REPEAT_CHOICE,
  );
  /** Last day of a repeating goal; null repeats forever. */
  const [until, setUntil] = useState<string | null>(() => editing?.until ?? null);
  const [untilPickerOpen, setUntilPickerOpen] = useState(false);
  /** "This goal only / This and future goals" is open, for saving at `place`. */
  const [scopePrompt, setScopePrompt] = useState<{ place: NearbyPlace } | null>(null);
  const [mapPickerOpen, setMapPickerOpen] = useState(false);
  const [pickedFromMap, setPickedFromMap] = useState(false);
  /** "Set your home address" is open; `saveAfter` adds the goal once the home is saved. */
  const [homePrompt, setHomePrompt] = useState<{ saveAfter: boolean } | null>(null);
  const [isPrivate, setIsPrivate] = useState(() => editing?.fields.isPrivate === true);
  const [inviteIds, setInviteIds] = useState<string[]>([]);
  const [invitePickerOpen, setInvitePickerOpen] = useState(false);

  const { profile } = useProfile();
  const { connections } = useFriends();
  const isPlus = useIsPlus();
  const scheduledItems = useScheduledItems();
  const goalPlans = useGoalPlans();
  const homeLabel = t("schedule.search.home");
  const homePlace = profile.home ? homeAsPlace(profile.home, homeLabel) : null;

  const { keyboardOverlap, onRootLayout } = useKeyboardOverlap();
  const scrollRef = useRef<ScrollView>(null);
  const fieldY = useRef<Partial<Record<FieldKey, number>>>({});
  const focusedField = useRef<FieldKey | null>(null);

  // Smooth UI-thread backdrop fade + fluid bottom-sheet glide.
  // Waits for BOTH native Modal `onShow` (Android Dialog surface attached & visible)
  // and `onSheetLayout` (exact measured height), plus a 2-frame settle so frame 1 of
  // the slide starts cleanly at the bottom edge instead of dropping the first ~100ms.
  const fallbackTravel = Math.round(Dimensions.get("window").height * 0.92);
  const sheetHeightRef = useRef(0);
  const modalShownRef = useRef(Platform.OS !== "android");
  const layoutReadyRef = useRef(false);
  const enteredRef = useRef(false);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const backdropProgress = useSharedValue(0);
  const sheetOffset = useSharedValue(reduceMotion ? 0 : fallbackTravel);
  const sheetOpacity = useSharedValue(reduceMotion ? 0 : 1);

  const startEnterAnimation = useCallback(() => {
    if (enteredRef.current || !visibleRef.current) return;
    if (!layoutReadyRef.current || !modalShownRef.current) return;
    enteredRef.current = true;

    if (reduceMotion) {
      sheetOffset.value = 0;
      sheetOpacity.value = withTiming(1, { duration: 140, easing: Easing.out(Easing.quad) });
      backdropProgress.value = withTiming(1, { duration: 140, easing: Easing.out(Easing.quad) });
      return;
    }

    const travel = sheetHeightRef.current > 0 ? sheetHeightRef.current : fallbackTravel;
    sheetOffset.value = travel;
    sheetOpacity.value = 1;
    // Double-rAF lets the native Dialog + GPU texture settle before starting the slide.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (!visibleRef.current) return;
        backdropProgress.value = withTiming(1, {
          duration: ENTER_BACKDROP_MS,
          easing: Easing.out(Easing.cubic),
        });
        sheetOffset.value = withTiming(0, {
          duration: ENTER_SHEET_MS,
          easing: SHEET_ENTER_EASING,
        });
      });
    });
  }, [backdropProgress, fallbackTravel, reduceMotion, sheetOffset, sheetOpacity]);

  const onModalShow = useCallback(() => {
    modalShownRef.current = true;
    startEnterAnimation();
  }, [startEnterAnimation]);

  const onSheetLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const h = Math.ceil(e.nativeEvent.layout.height);
      if (h > 0) sheetHeightRef.current = h;
      layoutReadyRef.current = true;
      startEnterAnimation();
    },
    [startEnterAnimation],
  );

  // Safety fallback in case a platform skips `onShow` after layout completes.
  useEffect(() => {
    if (!visible || enteredRef.current) return;
    const fallbackTimer = setTimeout(() => {
      modalShownRef.current = true;
      layoutReadyRef.current = true;
      startEnterAnimation();
    }, 120);
    return () => clearTimeout(fallbackTimer);
  }, [visible, startEnterAnimation]);

  useEffect(() => {
    if (visible) return;

    Keyboard.dismiss();
    const exitMs = reduceMotion ? 100 : EXIT_MS;
    const exitTravel = sheetHeightRef.current > 0 ? sheetHeightRef.current : fallbackTravel;
    backdropProgress.value = withTiming(0, {
      duration: Math.max(80, exitMs - 40),
      easing: Easing.out(Easing.quad),
    });
    if (reduceMotion) {
      sheetOpacity.value = withTiming(0, { duration: exitMs, easing: Easing.out(Easing.quad) });
    } else {
      sheetOffset.value = withTiming(exitTravel, {
        duration: exitMs,
        easing: SHEET_EXIT_EASING,
      });
    }
    const timer = setTimeout(onExited, exitMs + 24);
    return () => clearTimeout(timer);
  }, [visible, reduceMotion, fallbackTravel, backdropProgress, sheetOffset, sheetOpacity, onExited]);

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: backdropProgress.value,
  }));
  const sheetStyle = useAnimatedStyle(() => ({
    opacity: sheetOpacity.value,
    transform: [{ translateY: sheetOffset.value }],
  }));

  const recordFieldY = useCallback(
    (key: FieldKey) => (e: LayoutChangeEvent) => {
      fieldY.current[key] = e.nativeEvent.layout.y;
    },
    [],
  );

  const scrollToField = useCallback((key: FieldKey) => {
    const y = fieldY.current[key];
    if (y == null) return;
    scrollRef.current?.scrollTo({ y: Math.max(0, y - 8), animated: true });
  }, []);

  const focusField = useCallback(
    (key: FieldKey) => {
      focusedField.current = key;
      setShowDatePicker(false);
      scrollToField(key);
    },
    [scrollToField],
  );

  // Once the keyboard opens and the sheet has re-laid out, bring the focused field back into view.
  useEffect(() => {
    if (keyboardOverlap <= 0 || !focusedField.current) return;
    const key = focusedField.current;
    const handle = setTimeout(() => scrollToField(key), 50);
    return () => clearTimeout(handle);
  }, [keyboardOverlap, scrollToField]);

  const openMapPicker = useCallback(() => {
    Keyboard.dismiss();
    setShowTimePicker(false);
    setShowDatePicker(false);
    setMapPickerOpen(true);
  }, []);

  const handleMapPick = useCallback((place: NearbyPlace) => {
    setPicked(place);
    setPickedFromMap(true);
    setSearchQuery(place.title);
    setMapPickerOpen(false);
  }, []);

  const handleClose = useCallback(() => {
    Keyboard.dismiss();
    onClose();
  }, [onClose]);

  const openDatePicker = useCallback(() => {
    Keyboard.dismiss();
    setShowTimePicker(false);
    focusedField.current = "when";
    if (!showDatePicker) setTimeout(() => scrollToField("when"), 50);
    setShowDatePicker((prev) => !prev);
  }, [scrollToField, showDatePicker]);

  const openTimePicker = useCallback(() => {
    // Seed with a sensible default so the wheel doesn't fall on midnight if the
    // user opens and immediately confirms without scrolling.
    if (time == null) setTime(defaultPickerTime());
    // The wheel isn't a text input, so close any open keyboard that would cover it.
    Keyboard.dismiss();
    setShowDatePicker(false);
    focusedField.current = "when";
    if (!showTimePicker) setTimeout(() => scrollToField("when"), 50);
    setShowTimePicker((prev) => !prev);
  }, [scrollToField, showTimePicker, time]);

  /** The end day that would be saved: dropped when it falls before the goal's first day. */
  const goalDay = day < today ? today : day;
  const savedRule = ruleFromChoice(repeat);
  const savedUntil = savedRule && until && until >= goalDay ? until : null;
  const dayGoalCount =
    goalDay === today ? scheduledItems.length : plansOn(goalDay, goalPlans).length;
  const editingSameDay = editing != null && editing.day === goalDay;
  const dayAtFreeLimit =
    !templateMode && !isPlus && !editingSameDay && dayGoalCount >= FREE_MAX_GOALS_PER_DAY;

  const closeAllForUpgrade = useCallback(() => {
    Keyboard.dismiss();
    setTypesOpen(false);
    onClose();
  }, [onClose]);

  const closeAndUpgrade = useCallback(() => {
    openLuarlyPlusScreen(closeAllForUpgrade);
  }, [closeAllForUpgrade]);

  /** Saves the goal at `place`. */
  const saveAt = useCallback((place: NearbyPlace, scope: RepeatScope = "future") => {
    const trimmedTitle = title.trim();
    if (!trimmedTitle) return;
    if (dayAtFreeLimit) {
      Keyboard.dismiss();
      showLuarlyPlusLimitPrompt("dailyGoals", { beforeNavigate: onClose });
      return;
    }
    const preset = themePreset(theme);
    const trimmedNote = note.trim();
    const isNearHome =
      place.id === HOME_PLACE_ID ||
      (profile.home != null &&
        haversineMeters(
          { latitude: place.latitude, longitude: place.longitude },
          { latitude: profile.home.latitude, longitude: profile.home.longitude },
        ) <= HOME_PRIVACY_RADIUS_METERS);
    const validInviteIds = !templateMode && !isPrivate && !isNearHome ? inviteIds : [];
    const firstInviteeName =
      validInviteIds.length > 0
        ? connections.find((c) => c.relation === "friend" && c.id === validInviteIds[0])?.displayName
        : undefined;
    const existingCoopWith = templateMode ? undefined : editing?.fields.coopWith;
    onSave({
      day: goalDay,
      repeat: templateMode ? null : savedRule,
      until: templateMode ? null : savedUntil,
      fields: {
        themeKey: theme,
        time: time
          ? formatAppTime(time, { hour: "numeric", minute: "2-digit" })
          : (fallbackTime ?? t("common.emDash")),
        minutes: time ? time.getHours() * 60 + time.getMinutes() : null,
        title: trimmedTitle,
        // Always set, so clearing the note while editing removes it.
        note: trimmedNote || undefined,
        location: place.title,
        latitude: place.latitude,
        longitude: place.longitude,
        placeId: place.id,
        icon: getGoalType(theme)?.icon ?? UNTYPED_ICON,
        gradientColors: preset.gradientColors,
        glowColor: preset.glowColor,
        ...(isPrivate ? { isPrivate: true } : {}),
        ...(firstInviteeName || existingCoopWith ? { coopWith: firstInviteeName ?? existingCoopWith } : {}),
      },
    }, scope, validInviteIds);
    onClose();
  }, [connections, dayAtFreeLimit, editing?.fields.coopWith, fallbackTime, goalDay, inviteIds, isPrivate, note, onClose, onSave, profile.home, savedRule, savedUntil, t, templateMode, theme, time, title]);

  /**
   * One day of a repeating goal asks which days change. A new repeat rule or
   * end day can only apply going forward, so then it doesn't ask.
   */
  const repeatChanged =
    editing != null &&
    (JSON.stringify(savedRule) !== JSON.stringify(editing.repeat) || savedUntil !== editing.until);
  const saveOrAsk = useCallback(
    (place: NearbyPlace) => {
      if (askScope && !repeatChanged) {
        Keyboard.dismiss();
        setScopePrompt({ place });
      } else {
        saveAt(place);
      }
    },
    [askScope, repeatChanged, saveAt],
  );

  /** A goal with no place is set at home; with no home yet, ask for one first. */
  const handleSave = useCallback(() => {
    if (!title.trim()) return;
    if (dayAtFreeLimit) {
      Keyboard.dismiss();
      showLuarlyPlusLimitPrompt("dailyGoals", { beforeNavigate: onClose });
      return;
    }
    const place = picked ?? homePlace;
    if (place) {
      saveOrAsk(place);
      return;
    }
    Keyboard.dismiss();
    setHomePrompt({ saveAfter: true });
  }, [dayAtFreeLimit, homePlace, onClose, picked, saveOrAsk, title]);

  /** The Home button: use the saved home, or ask for one. */
  const pickHome = useCallback(() => {
    if (homePlace) {
      setPicked(homePlace);
      setPickedFromMap(false);
      setSearchQuery(homePlace.title);
      return;
    }
    Keyboard.dismiss();
    setHomePrompt({ saveAfter: false });
  }, [homePlace]);

  const handleHomeSaved = useCallback(
    (home: HomeAddress) => {
      const place = homeAsPlace(home, homeLabel);
      const saveAfter = homePrompt?.saveAfter ?? false;
      setHomePrompt(null);
      if (saveAfter) {
        saveAt(place);
      } else {
        setPicked(place);
        setPickedFromMap(false);
        setSearchQuery(place.title);
      }
    },
    [homeLabel, homePrompt, saveAt],
  );

  const canSave = !!title.trim();
  const repeatRule = ruleFromChoice(repeat);
  /** Where the goal will be: the picked place, or home when none is picked. */
  const goalPlace = picked ?? homePlace;
  const pickedIsHome = picked?.id === HOME_PLACE_ID;
  const placeIsNearHome =
    goalPlace == null ||
    goalPlace.id === HOME_PLACE_ID ||
    (profile.home != null &&
      haversineMeters(
        { latitude: goalPlace.latitude, longitude: goalPlace.longitude },
        { latitude: profile.home.latitude, longitude: profile.home.longitude },
      ) <= HOME_PRIVACY_RADIUS_METERS);
  const canInviteFriends = !isPrivate && !placeIsNearHome;
  const selectedFriendNames = connections
    .filter((c) => c.relation === "friend" && inviteIds.includes(c.id))
    .map((c) => c.displayName);
  /** A goal right where the user stands completes without walking, so it won't pay XP. */
  const pickedTooClose =
    !templateMode &&
    day === today &&
    goalPlace != null &&
    userLocation != null &&
    haversineMeters(userLocation, goalPlace) <= TOO_CLOSE_GOAL_METERS;

  const timeText = time
    ? formatAppTime(time, { hour: "numeric", minute: "2-digit" })
    : fallbackTime;

  return (
    <Modal
      visible
      animationType="none"
      transparent
      statusBarTranslucent
      onShow={onModalShow}
      onRequestClose={
        appAlert
          ? closeAppAlert
          : typesOpen
          ? () => setTypesOpen(false)
          : mapPickerOpen
          ? () => setMapPickerOpen(false)
          : homePrompt
            ? () => setHomePrompt(null)
            : untilPickerOpen
              ? () => setUntilPickerOpen(false)
              : scopePrompt
                ? () => setScopePrompt(null)
              : handleClose
      }
    >
      {mapPickerOpen ? (
        <MapLocationPicker
          initial={
            picked
              ? { latitude: picked.latitude, longitude: picked.longitude }
              : userLocation
          }
          userLocation={userLocation}
          onCancel={() => setMapPickerOpen(false)}
          onConfirm={handleMapPick}
        />
      ) : (
        <View
          className="flex-1 justify-end"
          style={sheetFrame.container}
          pointerEvents={visible ? "auto" : "none"}
          onLayout={onRootLayout}
        >
          <Animated.View
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: "rgba(0, 0, 0, 0.45)" },
              backdropStyle,
            ]}
          >
            <Pressable style={StyleSheet.absoluteFill} onPress={handleClose} />
          </Animated.View>
          <Animated.View
            onLayout={onSheetLayout}
            renderToHardwareTextureAndroid
            className="max-h-[92%] rounded-t-3xl bg-white px-5 pt-4"
            style={[
              {
                paddingBottom:
                  keyboardOverlap > 0
                    ? keyboardOverlap + 12
                    : Math.max(insets.bottom, 16) + 12,
              },
              sheetFrame.sheet,
              sheetStyle,
            ]}
          >
            <View className="mb-4 flex-row items-center justify-between">
              <Text
                className="text-xl text-neutral-900"
                style={{ fontFamily: Pixelify.bold }}
              >
                {t(editing ? "schedule.addModal.editTitle" : "schedule.addModal.title")}
              </Text>
              <Pressable onPress={handleClose} hitSlop={12}>
                <Ionicons name="close" size={26} color="#525252" />
              </Pressable>
            </View>

            <ScrollView
              ref={scrollRef}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ paddingBottom: 8 }}
            >
              <FieldLabel>{t("schedule.addModal.type")}</FieldLabel>
              <View className="mb-4 flex-row flex-wrap gap-2">
                {goalTypes.map((type) => {
                  const selected = theme === type.id;
                  return (
                    <TypeChip
                      key={type.id}
                      icon={type.icon}
                      label={goalTypeName(type)}
                      selected={selected}
                      // Tapping the chosen type again leaves the goal with no type.
                      onPress={() => setTheme(selected ? null : type.id)}
                    />
                  );
                })}
                <TypeChip
                  icon="pencil-outline"
                  label={t("schedule.types.editChip")}
                  selected={false}
                  onPress={() => {
                    Keyboard.dismiss();
                    setTypesOpen(true);
                  }}
                />
              </View>

              {/* Date and time side by side (time only in template mode) */}
              <View className="mb-2 flex-row gap-3" onLayout={recordFieldY("when")}>
                {!templateMode ? (
                  <View className="min-w-0 flex-1">
                    <FieldLabel>{t("schedule.addModal.date")}</FieldLabel>
                    <SelectButton
                      text={formatAppDate(startOfDay(day), { weekday: "short", month: "short", day: "numeric" })}
                      open={showDatePicker}
                      disabled={lockDate}
                      onPress={openDatePicker}
                    />
                  </View>
                ) : null}
                <View className="min-w-0 flex-1">
                  <FieldLabel>{t("schedule.addModal.time")}</FieldLabel>
                  <SelectButton
                    text={timeText}
                    placeholder={t("schedule.addModal.timePlaceholder")}
                    open={showTimePicker}
                    onPress={openTimePicker}
                  />
                </View>
              </View>
              {showDatePicker ? (
                <View className="mb-2">
                  <ScheduleCalendar
                    monthOnly
                    selectedDay={day}
                    today={today}
                    minDay={today}
                    onSelectDay={(next) => {
                      setDay(next);
                      setShowDatePicker(false);
                    }}
                  />
                </View>
              ) : null}
              {showTimePicker ? (
                <View className="mb-2">
                  <TimeWheelPicker
                    value={time ?? defaultPickerTime()}
                    onChange={setTime}
                  />
                  <Pressable
                    onPress={() => setShowTimePicker(false)}
                    className="mt-2 items-center rounded-xl py-2.5 active:opacity-90"
                    style={{ backgroundColor: LUA_GREEN }}
                  >
                    <Text
                      className="text-sm text-white"
                      style={{ fontFamily: Pixelify.bold }}
                    >
                      {t("common.done")}
                    </Text>
                  </Pressable>
                </View>
              ) : null}
              <View className="mb-2" />
              {dayAtFreeLimit && !MONETIZATION_ENABLED ? (
                <View
                  className="mb-4 flex-row items-center gap-2.5 rounded-xl border px-3 py-2.5"
                  style={{ backgroundColor: "#f5f5f5", borderColor: "#e5e5e5" }}
                >
                  <Ionicons name="information-circle-outline" size={16} color="#525252" />
                  <Text
                    className="flex-1 text-xs"
                    style={{ fontFamily: Pixelify.medium, color: "#404040", lineHeight: 16 }}
                  >
                    {t("freeLimits.dailyGoalsInline", { max: FREE_MAX_GOALS_PER_DAY })}
                  </Text>
                </View>
              ) : dayAtFreeLimit ? (
                <Pressable
                  onPress={closeAndUpgrade}
                  accessibilityRole="button"
                  className="mb-4 flex-row items-center gap-2.5 rounded-xl border px-3 py-2.5 active:opacity-85"
                  style={{ backgroundColor: "#fffbeb", borderColor: ACH.gold }}
                >
                  <Ionicons name="sparkles" size={16} color="#b45309" />
                  <Text
                    className="flex-1 text-xs"
                    style={{ fontFamily: Pixelify.medium, color: "#78350f", lineHeight: 16 }}
                  >
                    {t("luarlyPlus.limits.dailyGoalsInline", { max: FREE_MAX_GOALS_PER_DAY })}
                  </Text>
                  <Ionicons name="chevron-forward" size={14} color="#b45309" />
                </Pressable>
              ) : null}

              <FieldLabel onLayout={recordFieldY("title")}>{t("schedule.addModal.titleLabel")}</FieldLabel>
              <TextInput
                value={title}
                onChangeText={setTitle}
                onFocus={() => focusField("title")}
                placeholder={t("schedule.addModal.titlePlaceholder")}
                placeholderTextColor="#a3a3a3"
                className="mb-4 rounded-xl border border-neutral-200 bg-neutral-50 px-4 py-3 text-base text-neutral-900"
                style={{ fontFamily: Pixelify.regular }}
                multiline
              />

              <FieldLabel onLayout={recordFieldY("note")}>{t("schedule.addModal.note")}</FieldLabel>
              <TextInput
                value={note}
                onChangeText={setNote}
                onFocus={() => focusField("note")}
                placeholder={t("schedule.addModal.notePlaceholder")}
                placeholderTextColor="#a3a3a3"
                className="mb-4 rounded-xl border border-neutral-200 bg-neutral-50 px-4 py-3 text-base text-neutral-900"
                style={{ fontFamily: Pixelify.regular }}
                multiline
              />

              <FieldLabel onLayout={recordFieldY("location")}>{t("schedule.addModal.location")}</FieldLabel>
              <NearbyLocationSearchField
                value={searchQuery}
                onChangeQuery={setSearchQuery}
                onPick={(place) => {
                  setPicked(place);
                  setPickedFromMap(false);
                  setSearchQuery(place.title);
                }}
                userLocation={userLocation}
                active={visible && homePrompt == null}
                pickedTitle={picked?.title ?? null}
                onClearPick={() => {
                  setPicked(null);
                  setPickedFromMap(false);
                }}
                onFocus={() => focusField("location")}
                offerHome
                compact
                trailing={
                  <>
                    <Pressable
                      onPress={openMapPicker}
                      accessibilityRole="button"
                      accessibilityLabel={t("schedule.addModal.pickOnMap")}
                      accessibilityState={{ selected: pickedFromMap }}
                      className="w-[52px] items-center justify-center rounded-xl border active:opacity-80"
                      style={{
                        borderColor: pickedFromMap ? LUA_GREEN : "#e5e5e5",
                        backgroundColor: pickedFromMap ? "rgba(22,163,74,0.08)" : "#fafafa",
                      }}
                    >
                      <Ionicons
                        name={pickedFromMap ? "map" : "map-outline"}
                        size={20}
                        color={pickedFromMap ? LUA_GREEN : "#525252"}
                      />
                    </Pressable>
                    <Pressable
                      onPress={pickHome}
                      accessibilityRole="button"
                      accessibilityLabel={t("schedule.addModal.useHome")}
                      accessibilityState={{ selected: pickedIsHome }}
                      className="w-[52px] items-center justify-center rounded-xl border active:opacity-80"
                      style={{
                        borderColor: pickedIsHome ? LUA_GREEN : "#e5e5e5",
                        backgroundColor: pickedIsHome ? "rgba(22,163,74,0.08)" : "#fafafa",
                      }}
                    >
                      <Ionicons
                        name={pickedIsHome ? "home" : "home-outline"}
                        size={20}
                        color={pickedIsHome ? LUA_GREEN : "#525252"}
                      />
                    </Pressable>
                  </>
                }
              />
              <View className="mb-3" />
              {pickedTooClose ? (
                <View
                  className="-mt-1 mb-4 flex-row items-start gap-2 rounded-xl px-3 py-2.5"
                  style={{ backgroundColor: "rgba(245,158,11,0.12)" }}
                >
                  <Ionicons name="walk-outline" size={16} color="#b45309" />
                  <Text
                    className="flex-1 text-xs"
                    style={{ fontFamily: Pixelify.medium, color: "#92400e" }}
                  >
                    {t("schedule.addModal.tooCloseWarning")}
                  </Text>
                </View>
              ) : null}

              {!templateMode ? (
                <RepeatField
                  value={repeat}
                  onChange={setRepeat}
                  until={until && until >= day ? until : null}
                  onPressUntil={() => {
                    Keyboard.dismiss();
                    setUntilPickerOpen(true);
                  }}
                />
              ) : null}

              <View className="mt-1.5 flex-row items-center justify-between gap-3 rounded-xl border border-neutral-200 bg-neutral-50 px-3.5 py-2.5">
                <View className="min-w-0 flex-1 flex-row items-center gap-2.5">
                  <Ionicons name="lock-closed-outline" size={16} color="#525252" />
                  <View className="min-w-0 flex-1">
                    <Text className="text-xs text-neutral-900" style={{ fontFamily: Pixelify.semibold }}>
                      {t("schedule.addModal.privateLabel")}
                    </Text>
                    <Text className="text-[11px] text-neutral-500" style={{ fontFamily: Pixelify.regular }}>
                      {t("schedule.addModal.privateHint")}
                    </Text>
                  </View>
                </View>
                <Switch
                  value={isPrivate}
                  onValueChange={(next) => {
                    setIsPrivate(next);
                    if (next) setInviteIds([]);
                  }}
                  trackColor={{ true: LUA_GREEN, false: "#d4d4d4" }}
                  thumbColor="#fff"
                  accessibilityLabel={t("schedule.addModal.privateLabel")}
                />
              </View>

              {!templateMode ? (
                <Pressable
                  onPress={() => {
                    Keyboard.dismiss();
                    setInvitePickerOpen(true);
                  }}
                  disabled={!canInviteFriends}
                  accessibilityRole="button"
                  className="mt-3 flex-row items-center justify-between gap-3 rounded-xl border px-3.5 py-3 active:opacity-80"
                  style={{
                    borderColor: canInviteFriends && selectedFriendNames.length > 0 ? LUA_GREEN : "#e5e5e5",
                    backgroundColor:
                      canInviteFriends && selectedFriendNames.length > 0 ? "rgba(22,163,74,0.06)" : "#fafafa",
                    opacity: canInviteFriends ? 1 : 0.55,
                  }}
                >
                  <View className="min-w-0 flex-1 flex-row items-center gap-2.5">
                    <Ionicons
                      name="people-outline"
                      size={16}
                      color={canInviteFriends ? LUA_GREEN : "#737373"}
                    />
                    <View className="min-w-0 flex-1">
                      <Text className="text-xs text-neutral-900" style={{ fontFamily: Pixelify.semibold }}>
                        {t("coop.invite.addModalLabel")}
                      </Text>
                      {canInviteFriends && selectedFriendNames.length > 0 ? (
                        <Text
                          numberOfLines={1}
                          className="text-[11px] text-neutral-500"
                          style={{ fontFamily: Pixelify.regular }}
                        >
                          {t("coop.invite.selectedFriends", { names: selectedFriendNames.join(", ") })}
                        </Text>
                      ) : null}
                    </View>
                  </View>
                  <Ionicons name="chevron-forward" size={16} color="#a3a3a3" />
                </Pressable>
              ) : null}

              <Pressable
                onPress={handleSave}
                disabled={!canSave}
                className="mt-3 items-center rounded-xl py-3.5 active:opacity-90"
                style={{
                  backgroundColor: LUA_GREEN,
                  opacity: canSave ? 1 : 0.45,
                }}
              >
                <Text
                  className="text-base text-white"
                  style={{ fontFamily: Pixelify.bold }}
                >
                  {t(editing ? "schedule.addModal.saveButton" : "schedule.addModal.addButton")}
                </Text>
              </Pressable>

              {templateMode && editing && onDelete ? (
                <Pressable
                  onPress={() => {
                    onDelete();
                    onClose();
                  }}
                  accessibilityRole="button"
                  className="mt-3 flex-row items-center justify-center gap-1.5 py-2 active:opacity-70"
                >
                  <Ionicons name="trash-outline" size={15} color="#DC2626" />
                  <Text style={{ fontFamily: Pixelify.semibold, fontSize: 13.5, color: "#DC2626" }}>
                    {t("schedule.templates.removeGoal")}
                  </Text>
                </Pressable>
              ) : null}
            </ScrollView>
          </Animated.View>
          {homePrompt ? (
            <HomeAddressPrompt
              userLocation={userLocation}
              bottomInset={keyboardOverlap}
              onCancel={() => setHomePrompt(null)}
              onSaved={handleHomeSaved}
            />
          ) : null}
          {scopePrompt ? (
            <ChoicePrompt
              icon="create-outline"
              tone="primary"
              title={t("schedule.scope.editTitle")}
              message={t("schedule.scope.editMessage", { title: title.trim() })}
              onCancel={() => setScopePrompt(null)}
              choices={[
                {
                  label: t("schedule.remove.thisOnly"),
                  detail: t("schedule.scope.onlyDay", { date: shortDate(goalDay) }),
                  tone: "neutral",
                  onPress: () => saveAt(scopePrompt.place, "this"),
                },
                {
                  label: t("schedule.remove.thisAndFuture"),
                  detail: t("schedule.scope.fromDay", { date: shortDate(goalDay) }),
                  tone: "primary",
                  onPress: () => saveAt(scopePrompt.place, "future"),
                },
              ]}
            />
          ) : null}
          {untilPickerOpen && repeatRule ? (
            <RepeatUntilPicker
              startDay={day}
              rule={repeatRule}
              value={until && until >= day ? until : null}
              onCancel={() => setUntilPickerOpen(false)}
              onConfirm={(next) => {
                setUntil(next);
                setUntilPickerOpen(false);
              }}
            />
          ) : null}
          {typesOpen ? (
            <GoalTypesManager
              bottomInset={keyboardOverlap}
              onClose={() => setTypesOpen(false)}
              onUpgrade={closeAllForUpgrade}
            />
          ) : null}
          <CoopFriendPickerModal
            visible={invitePickerOpen}
            initialSelectedIds={inviteIds}
            onConfirmIds={setInviteIds}
            onClose={() => setInvitePickerOpen(false)}
          />
          {/* Alerts raised while the sheet is open (e.g. by the home prompt) draw here, above it. */}
          <AppAlertHost />
        </View>
      )}
    </Modal>
  );
}

function FieldLabel({
  children,
  onLayout,
}: {
  children: string;
  onLayout?: (e: LayoutChangeEvent) => void;
}) {
  return (
    <Text
      className="mb-1.5 text-xs text-neutral-500"
      style={{ fontFamily: Pixelify.medium }}
      onLayout={onLayout}
    >
      {children}
    </Text>
  );
}

/** A dropdown-style field (Date, Time) that opens a picker below the row. */
function SelectButton({
  text,
  placeholder,
  open,
  disabled = false,
  onPress,
}: {
  text: string | null;
  placeholder?: string;
  open: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ expanded: open, disabled }}
      className="flex-row items-center justify-between rounded-xl border px-3.5 py-3.5 active:opacity-80"
      style={{
        borderColor: open ? LUA_GREEN : "#e5e5e5",
        backgroundColor: open ? "rgba(22,163,74,0.08)" : "#fafafa",
      }}
    >
      <Text
        className="shrink"
        numberOfLines={1}
        style={{
          fontFamily: Pixelify.regular,
          fontSize: 15,
          color: disabled ? "#737373" : text ? "#171717" : "#a3a3a3",
        }}
      >
        {text ?? placeholder}
      </Text>
      {!disabled && (
        <Ionicons
          name={open ? "chevron-up" : "chevron-down"}
          size={16}
          color={open ? LUA_GREEN : "#737373"}
        />
      )}
    </Pressable>
  );
}

/** One goal type to pick in the sheet (or the Edit chip). */
function TypeChip({
  icon,
  label,
  selected,
  onPress,
}: {
  icon: ScheduleIconName;
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      className="flex-row items-center gap-1.5 rounded-lg border px-2.5 py-1.5 active:opacity-80"
      style={{
        borderColor: selected ? LUA_GREEN : "#d4d4d4",
        backgroundColor: selected ? `${LUA_GREEN}1F` : "#fafafa",
      }}
    >
      <Ionicons name={icon} size={13} color={selected ? LUA_GREEN : "#525252"} />
      <Text style={{ fontFamily: Pixelify.semibold, fontSize: 13, color: selected ? LUA_GREEN : "#262626" }}>
        {label}
      </Text>
    </Pressable>
  );
}
