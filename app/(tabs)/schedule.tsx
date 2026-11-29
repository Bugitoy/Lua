import { Ionicons } from "@expo/vector-icons";
import { useIsFocused } from "@react-navigation/native";
import * as Haptics from "expo-haptics";
import { Link } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Modal, Platform, Pressable, ScrollView, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ACH } from "@/components/achievements/theme";
import { CoopInvitesSection } from "@/components/friends/CoopInvitesSection";
import { PinReactorsModal, type PinReactorsModalTarget } from "@/components/map/PinReactorsModal";
import { MySpriteAvatar } from "@/components/profile/SpriteAvatar";
import { AddScheduleModal } from "@/components/schedule/AddScheduleModal";
import { ChoicePrompt } from "@/components/schedule/ChoicePrompt";
import { CoopFriendPickerModal } from "@/components/schedule/CoopFriendPickerModal";
import { GoalList, type GoalRowData, type GoalStatus } from "@/components/schedule/GoalList";
import { ScheduleCalendar } from "@/components/schedule/ScheduleCalendar";
import {
  ScheduleTemplatesSheet,
  type AppliedTemplatePayload,
  type TemplateSheetInitialMode,
} from "@/components/schedule/ScheduleTemplatesSheet";
import { themePreset, type GoalFields } from "@/components/schedule/scheduleTypes";
import { LockedHistoryPrompt } from "@/components/stats/LockedHistoryCard";
import { Pixelify } from "@/constants/fonts";
import { LUA_GREEN } from "@/constants/mapAssets";
import {
  FREE_HISTORY_WINDOW_DAYS,
  FREE_MAX_GOALS_PER_DAY,
  freeHistoryCutoffDay,
  isDayHistoryLocked,
} from "@/constants/tierLimits";
import { useLocation } from "@/hooks/useLocation";
import { showAppNotice } from "@/lib/appAlert";
import { findMyPinForGoal, HOME_PRIVACY_RADIUS_METERS, useMyArrivalPins } from "@/lib/arrivalPins";
import { useIsPlus } from "@/lib/billing";
import { refreshCoop, sendCoopInvites, useCoop, type CoopInvitePayload } from "@/lib/coop";
import { dayKey, startOfDay } from "@/lib/dayKey";
import { useDayHistory } from "@/lib/dayHistory";
import { haversineMeters } from "@/lib/geo";
import { tickOffGoal } from "@/lib/goalCheckIn";
import { getGoalPlan, planFields, planOccursOn, plansOn, useGoalPlans } from "@/lib/goalPlans";
import { getGoalType, UNTYPED_ICON } from "@/lib/goalTypes";
import { HOME_PLACE_ID } from "@/lib/homeAddress";
import { formatAppDate } from "@/lib/i18n/formatLocale";
import { openLuarlyPlusScreen, showLuarlyPlusLimitPrompt } from "@/lib/plusUpsell";
import { useProfile } from "@/lib/profileStore";
import {
  addGoal,
  editGoal,
  isRepeating,
  removeGoal,
  type GoalDraft,
  type GoalTarget,
  type RepeatScope,
} from "@/lib/scheduleActions";
import { useScheduledItems, type ScheduledItem } from "@/lib/scheduleStore";
import { undoTemplateApply } from "@/lib/scheduleTemplates";

/** Past days are read-only, today is live, later days hold planned goals. */
type DayKind = "past" | "today" | "future";

/** Which of the day's goals the list shows. */
type GoalFilter = "all" | "done" | "missed";

type GoalCard = {
  key: string;
  time: string;
  title: string;
  location: string;
  note?: string;
  repeating: boolean;
  isPrivate?: boolean;
  /** Underlying item/plan id (used to badge newly-applied template goals as NEW). */
  rawId: string;
  status: GoalStatus;
  xpEarned?: number;
  coopWith?: string;
  invitePayload?: CoopInvitePayload | null;
  /** Null for a past day's goal, which can't change. */
  target: GoalTarget | null;
};

/** The page behind the cards: a soft grey, a little darker than neutral-100, so the white cards stand out. */
const PAGE_GREY = "#ececec";

const isDone = (status: GoalStatus) => status === "complete" || status === "done";

function itemFields(item: ScheduledItem): GoalFields {
  const {
    id: _id,
    label: _label,
    reachedAtMs: _reachedAtMs,
    arrivalId: _arrivalId,
    completed: _completed,
    completedAtMs: _completedAtMs,
    xpEarned: _xpEarned,
    // The timer's saved time isn't part of the goal's form; saving an edit must not reset it.
    timeSpentMs: _timeSpentMs,
    seriesId: _seriesId,
    ...fields
  } = item;
  return fields;
}

/** The sheet's starting values for a goal being edited. */
function draftFor(target: GoalTarget, today: string): GoalDraft {
  if (target.kind === "planned") {
    return {
      fields: planFields(target.plan),
      day: target.day,
      repeat: target.plan.repeat,
      until: target.plan.repeat ? target.plan.endDay : null,
    };
  }
  const { item } = target;
  const plan = item.seriesId ? getGoalPlan(item.seriesId) : undefined;
  // A series that already ended (its later repeats were removed) no longer repeats.
  const series = plan && (plan.endDay == null || plan.endDay >= today) ? plan : undefined;
  return {
    fields: itemFields(item),
    day: today,
    repeat: series?.repeat ?? null,
    until: series?.repeat ? series.endDay : null,
  };
}

export default function ScheduleScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const scheduledItems = useScheduledItems();
  const plans = useGoalPlans();
  const history = useDayHistory();
  const isPlus = useIsPlus();
  // A rough position while this tab is showing, to rank the new goal sheet's place search.
  const isFocused = useIsFocused();
  const { location } = useLocation({ enabled: isFocused });
  const { pins: myArrivalPins } = useMyArrivalPins(isFocused);
  const { invites: coopInvites } = useCoop();
  const { profile } = useProfile();
  const [reactorsTarget, setReactorsTarget] = useState<PinReactorsModalTarget | null>(null);
  const [inviteTarget, setInviteTarget] = useState<CoopInvitePayload | null>(null);

  useEffect(() => {
    if (isFocused) void refreshCoop();
  }, [isFocused]);

  /** Stable reference — inline `{ lat, lng }` changes every parent render and was resetting search debounce every second (live clock). */
  const lat = location?.latitude;
  const lng = location?.longitude;
  const userLocationForSearch = useMemo(
    () => (lat != null && lng != null ? { latitude: lat, longitude: lng } : null),
    [lat, lng],
  );

  // Ticks each minute, so "today" moves on at midnight while the screen is open.
  const [now, setNow] = useState(() => new Date());
  const tickRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const scheduleTick = () => {
      const msToNextMinute = 60_000 - (Date.now() % 60_000);
      tickRef.current = setTimeout(() => {
        setNow(new Date());
        scheduleTick();
      }, msToNextMinute);
    };
    scheduleTick();
    return () => {
      if (tickRef.current) clearTimeout(tickRef.current);
    };
  }, []);
  const today = dayKey(now);
  /** The day picked on the calendar; null follows today. */
  const [pickedDay, setPickedDay] = useState<string | null>(null);
  const selectedDay = pickedDay ?? today;
  const kind: DayKind = selectedDay < today ? "past" : selectedDay === today ? "today" : "future";
  const freeCutoffDay = useMemo(() => freeHistoryCutoffDay(today), [today]);
  const selectedDayLocked = kind === "past" && isDayHistoryLocked(selectedDay, today, isPlus);
  const selectDay = useCallback(
    (day: string) => setPickedDay(day === today ? null : day),
    [today],
  );

  const countFor = useCallback(
    (day: string) => {
      if (day < today) return history[day]?.goals.length ?? 0;
      if (day === today) return scheduledItems.length;
      let count = 0;
      for (const plan of plans) if (planOccursOn(plan, day)) count++;
      return count;
    },
    [history, plans, scheduledItems, today],
  );

  const canInviteLocation = useCallback(
    (item: { isPrivate?: boolean; placeId?: string; latitude: number; longitude: number }) => {
      if (item.isPrivate === true) return false;
      if (item.placeId === HOME_PLACE_ID) return false;
      if (
        profile.home &&
        haversineMeters(
          { latitude: item.latitude, longitude: item.longitude },
          { latitude: profile.home.latitude, longitude: profile.home.longitude },
        ) <= HOME_PRIVACY_RADIUS_METERS
      ) {
        return false;
      }
      return true;
    },
    [profile.home],
  );

  const cards = useMemo((): GoalCard[] => {
    if (kind === "past") {
      return (history[selectedDay]?.goals ?? []).map((goal) => ({
        key: goal.id,
        rawId: goal.id,
        time: goal.time,
        title: goal.title,
        location: goal.location,
        note: goal.note,
        repeating: goal.repeating === true,
        isPrivate: goal.isPrivate === true,
        status: goal.completed ? "done" : "missed",
        xpEarned: goal.xpEarned,
        target: null,
      }));
    }
    if (kind === "today") {
      return scheduledItems.map((item) => ({
        key: item.id,
        rawId: item.id,
        time: item.time,
        title: item.title,
        location: item.location,
        note: item.note,
        repeating: !!item.seriesId,
        isPrivate: item.isPrivate === true,
        status: item.completed ? "complete" : item.reachedAtMs != null ? "reached" : "pending",
        xpEarned: item.xpEarned,
        coopWith: item.coopWith,
        invitePayload:
          !item.completed && canInviteLocation(item)
            ? {
                day: today,
                title: item.title,
                placeName: item.location || item.title,
                latitude: item.latitude,
                longitude: item.longitude,
                scheduledTime: item.time,
                scheduledMinutes: item.minutes ?? null,
                themeKey: item.themeKey,
              }
            : null,
        target: { kind: "today", item },
      }));
    }
    return plansOn(selectedDay, plans).map((plan) => ({
      key: `${plan.id}@${selectedDay}`,
      rawId: plan.id,
      time: plan.time,
      title: plan.title,
      location: plan.location,
      note: plan.note,
      repeating: plan.repeat != null,
      isPrivate: plan.isPrivate === true,
      status: "planned",
      coopWith: plan.coopWith,
      invitePayload: canInviteLocation(plan)
        ? {
            day: selectedDay,
            title: plan.title,
            placeName: plan.location || plan.title,
            latitude: plan.latitude,
            longitude: plan.longitude,
            scheduledTime: plan.time,
            scheduledMinutes: plan.minutes ?? null,
            themeKey: plan.themeKey,
          }
        : null,
      target: { kind: "planned", plan, day: selectedDay },
    }));
  }, [canInviteLocation, history, kind, plans, scheduledItems, selectedDay, today]);

  const doneCount = cards.filter((c) => isDone(c.status)).length;
  // Only a day that has ended can have missed goals; today's unfinished ones are still to do.
  const missedCount = cards.filter((c) => c.status === "missed").length;
  const listDetail =
    cards.length === 0
      ? null
      : kind === "future"
        ? t("schedule.list.planned", { count: cards.length })
        : t("schedule.status.done", { done: doneCount, total: cards.length });

  // All / Done / Missed, for days that have results (today and past days).
  const [filter, setFilter] = useState<GoalFilter>("all");
  useEffect(() => setFilter("all"), [selectedDay]);
  const showFilters = kind !== "future" && cards.length > 0;
  const shownCards = !showFilters
    ? cards
    : filter === "done"
      ? cards.filter((c) => isDone(c.status))
      : filter === "missed"
        ? cards.filter((c) => c.status === "missed")
        : cards;

  // ─── New goal / edit sheet ──────────────────────────────────────────────────

  const [sheetOpen, setSheetOpen] = useState(false);
  /** Kept after closing so the sheet doesn't change while it slides away. */
  const [sheetTarget, setSheetTarget] = useState<GoalTarget | null>(null);
  const [sheetDraft, setSheetDraft] = useState<GoalDraft | null>(null);

  // ─── 1-Tap Schedule Templates sheet ─────────────────────────────────────────

  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [templatesInitialMode, setTemplatesInitialMode] = useState<TemplateSheetInitialMode>({
    kind: "list",
  });
  /** Most recent template apply on `selectedDay`, powering NEW row badges + Undo toast. */
  const [appliedToast, setAppliedToast] = useState<AppliedTemplatePayload | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setAppliedToast((prev) => (prev && prev.day !== selectedDay ? null : prev));
  }, [selectedDay]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const selectedDayShortLabel = useMemo(() => {
    return formatAppDate(startOfDay(selectedDay), {
      weekday: "short",
      month: "short",
      day: "numeric",
    });
  }, [selectedDay]);

  /** Goals on the currently viewed day that carry coordinates and can be saved into a template. */
  const saveableDayGoals = useMemo((): GoalFields[] => {
    if (selectedDayLocked) return [];
    if (kind === "today") {
      return scheduledItems.map(itemFields);
    }
    if (kind === "future") {
      return plansOn(selectedDay, plans).map(planFields);
    }
    const pastGoals = history[selectedDay]?.goals ?? [];
    const out: GoalFields[] = [];
    for (const g of pastGoals) {
      if (typeof g.latitude !== "number" || typeof g.longitude !== "number") continue;
      const preset = themePreset(g.themeKey);
      out.push({
        themeKey: g.themeKey,
        time: g.time,
        ...(g.minutes !== undefined ? { minutes: g.minutes } : {}),
        title: g.title,
        ...(g.note ? { note: g.note } : {}),
        location: g.location,
        latitude: g.latitude,
        longitude: g.longitude,
        ...(g.placeId ? { placeId: g.placeId } : {}),
        icon: getGoalType(g.themeKey)?.icon ?? UNTYPED_ICON,
        gradientColors: preset.gradientColors,
        glowColor: preset.glowColor,
        ...(g.isPrivate ? { isPrivate: true } : {}),
      });
    }
    return out;
  }, [history, kind, plans, scheduledItems, selectedDay, selectedDayLocked]);

  const openTemplatesList = useCallback(() => {
    if (!isPlus) {
      showLuarlyPlusLimitPrompt("scheduleTemplates");
      return;
    }
    setTemplatesInitialMode({ kind: "list" });
    setTemplatesOpen(true);
  }, [isPlus]);

  const openSaveDayAsTemplate = useCallback(() => {
    if (!isPlus) {
      showLuarlyPlusLimitPrompt("scheduleTemplates");
      return;
    }
    if (saveableDayGoals.length === 0) return;
    setTemplatesInitialMode({
      kind: "saveDay",
      goals: saveableDayGoals,
    });
    setTemplatesOpen(true);
  }, [isPlus, saveableDayGoals]);

  const closeTemplates = useCallback(() => setTemplatesOpen(false), []);

  const handleTemplateApplied = useCallback((payload: AppliedTemplatePayload) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setAppliedToast(payload);
    toastTimerRef.current = setTimeout(() => {
      setAppliedToast(null);
    }, 7000);
  }, []);

  const handleUndoTemplateApply = useCallback(() => {
    if (!appliedToast) return;
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    undoTemplateApply(appliedToast.day, today, appliedToast.addedIds);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setAppliedToast(null);
  }, [appliedToast, today]);

  const openNewGoal = useCallback(() => {
    const targetDay = kind === "past" ? today : selectedDay;
    if (!isPlus && countFor(targetDay) >= FREE_MAX_GOALS_PER_DAY) {
      showLuarlyPlusLimitPrompt("dailyGoals");
      return;
    }
    setSheetTarget(null);
    setSheetDraft(null);
    setSheetOpen(true);
  }, [countFor, isPlus, kind, selectedDay, today]);

  const closeSheet = useCallback(() => setSheetOpen(false), []);
  const closeRemoving = useCallback(() => setRemoving(null), []);
  const closeReactors = useCallback(() => setReactorsTarget(null), []);
  const closeInvite = useCallback(() => setInviteTarget(null), []);

  const openEdit = useCallback(
    (target: GoalTarget) => {
      setSheetTarget(target);
      setSheetDraft(draftFor(target, today));
      setSheetOpen(true);
    },
    [today],
  );

  const handleSave = useCallback(
    (draft: GoalDraft, scope: RepeatScope, inviteFriendIds?: string[]) => {
      const saved = sheetTarget
        ? editGoal(sheetTarget, draft, today, scope, { isPlus })
        : addGoal(draft, today, { isPlus });
      if (!saved) {
        showLuarlyPlusLimitPrompt("dailyGoals");
        return;
      }
      // Show the day the goal landed on.
      selectDay(draft.day);
      if (inviteFriendIds && inviteFriendIds.length > 0 && !draft.fields.isPrivate) {
        void sendCoopInvites(inviteFriendIds, {
          day: draft.day,
          title: draft.fields.title,
          placeName: draft.fields.location || draft.fields.title,
          latitude: draft.fields.latitude,
          longitude: draft.fields.longitude,
          scheduledTime: draft.fields.time,
          scheduledMinutes: draft.fields.minutes ?? null,
          themeKey: draft.fields.themeKey,
        }).then((res) => {
          if (res.ok && res.created > 0) {
            showAppNotice(
              {
                icon: "people",
                tone: "primary",
                title: t("coop.invite.sentTitle"),
                message: t("coop.invite.sentMessage", {
                  count: res.created,
                  place: draft.fields.location || draft.fields.title,
                }),
              },
              t("common.ok"),
            );
          }
        });
      }
    },
    [isPlus, selectDay, sheetTarget, t, today],
  );

  /** The goal being removed, while "Remove goal?" is open. */
  const [removing, setRemoving] = useState<{ target: GoalTarget; title: string } | null>(null);
  const confirmRemove = useCallback((target: GoalTarget, title: string) => {
    setRemoving({ target, title });
  }, []);
  const finishRemove = useCallback(
    (scope: RepeatScope) => {
      if (removing) removeGoal(removing.target, scope, today);
      setRemoving(null);
    },
    [removing, today],
  );
  const removingDay = removing
    ? formatAppDate(startOfDay(removing.target.kind === "planned" ? removing.target.day : today), {
        weekday: "short",
        month: "short",
        day: "numeric",
      })
    : "";

  const newGoalIdSet = useMemo(
    () =>
      appliedToast && appliedToast.day === selectedDay
        ? new Set(appliedToast.addedIds)
        : null,
    [appliedToast, selectedDay],
  );

  const goalRows = useMemo(
    () =>
      shownCards.map((card): GoalRowData => {
        const { target } = card;
        const arrivalPin =
          target?.kind === "today" &&
          (card.status === "reached" || card.status === "complete")
            ? findMyPinForGoal(myArrivalPins, target.item)
            : undefined;
        return {
          key: card.key,
          time: card.time,
          title: card.title,
          location: card.location,
          note: card.note,
          repeating: card.repeating,
          isPrivate: card.isPrivate,
          isNew: newGoalIdSet?.has(card.rawId) === true,
          status: card.status,
          xpEarned: card.xpEarned,
          coopWith: card.coopWith,
          onInvite: card.invitePayload
            ? () => setInviteTarget(card.invitePayload!)
            : undefined,
          arrivalPin,
          onShowReactors: setReactorsTarget,
          onPress: target && card.status !== "complete" ? () => openEdit(target) : undefined,
          onLongPress: target ? () => confirmRemove(target, card.title) : undefined,
          onTickOff:
            target?.kind === "today" && card.status === "reached"
              ? () => tickOffGoal(target.item.id)
              : undefined,
        };
      }),
    [confirmRemove, myArrivalPins, openEdit, shownCards],
  );

  const tabBarClearance = Platform.OS === "ios" ? 88 : 72;
  const fabBottom = insets.bottom + tabBarClearance - 74;

  return (
    <View className="flex-1" style={{ backgroundColor: PAGE_GREY }}>
      <ScrollView
        className="flex-1"
        contentContainerStyle={{
          paddingTop: insets.top + 12,
          paddingHorizontal: 24,
          paddingBottom: insets.bottom + 160,
        }}
        showsVerticalScrollIndicator={false}
      >
        <View className="mb-4 flex-row items-start justify-between gap-3">
          <View className="min-w-0 flex-1">
            <Text
              className="text-neutral-900"
              style={{ fontFamily: Pixelify.bold, fontSize: 30, lineHeight: 34 }}
            >
              {t("schedule.title")}
            </Text>
            <View className="mt-1 flex-row flex-wrap items-center gap-2">
              <Text
                className="text-neutral-500"
                style={{ fontFamily: Pixelify.medium, fontSize: 13 }}
              >
                {formatAppDate(startOfDay(selectedDay), {
                  weekday: "long",
                  month: "long",
                  day: "numeric",
                })}
              </Text>
              {kind !== "today" && (
                <Pressable
                  onPress={() => setPickedDay(null)}
                  accessibilityRole="button"
                  accessibilityLabel={t("schedule.backToToday")}
                  hitSlop={8}
                  className="flex-row items-center rounded-full border px-2.5 py-0.5 active:opacity-70"
                  style={{ borderColor: LUA_GREEN, backgroundColor: "rgba(22,163,74,0.08)" }}
                >
                  <Text style={{ fontFamily: Pixelify.semibold, fontSize: 12, color: LUA_GREEN }}>
                    {t("schedule.backToToday")}
                  </Text>
                </Pressable>
              )}
            </View>
          </View>
          <Link href="/(tabs)/profile" asChild>
            <Pressable accessibilityLabel={t("a11y.openProfile")}>
              <MySpriteAvatar size={44} backdrop="transparent" />
            </Pressable>
          </Link>
        </View>

        <ScheduleCalendar
          selectedDay={selectedDay}
          today={today}
          onSelectDay={selectDay}
          countFor={countFor}
          lockedBeforeDay={!isPlus ? freeCutoffDay : undefined}
        />

        {coopInvites.some((inv) => !inv.isSender && inv.status === "pending") ? (
          <View className="mt-4">
            <CoopInvitesSection
              invites={coopInvites}
              incomingOnly
              onAccepted={(inv) => selectDay(inv.day >= today ? inv.day : today)}
            />
          </View>
        ) : null}

        {/* GOALS · 2/6 DONE */}
        <View className="mb-3 mt-6 flex-row items-center justify-between gap-2 px-1">
          <Text
            className="text-neutral-500"
            style={{ fontFamily: Pixelify.semibold, fontSize: 11, letterSpacing: 1.4, textTransform: "uppercase" }}
          >
            {!selectedDayLocked && listDetail
              ? `${t("schedule.list.title")} · ${listDetail}`
              : t("schedule.list.title")}
          </Text>
          {!isPlus && kind !== "past" && cards.length >= FREE_MAX_GOALS_PER_DAY ? (
            <Pressable
              onPress={() => openLuarlyPlusScreen()}
              accessibilityRole="button"
              hitSlop={6}
              className="flex-row items-center gap-1 rounded-full border px-2.5 py-0.5 active:opacity-75"
              style={{ backgroundColor: "#fef3c7", borderColor: ACH.gold }}
            >
              <Ionicons name="sparkles" size={11} color="#b45309" />
              <Text style={{ fontFamily: Pixelify.bold, fontSize: 11, color: ACH.shopText }}>
                {t("luarlyPlus.limits.dailyGoalsChip", {
                  count: cards.length,
                  max: FREE_MAX_GOALS_PER_DAY,
                })}
              </Text>
            </Pressable>
          ) : saveableDayGoals.length > 0 ? (
            <Pressable
              onPress={openSaveDayAsTemplate}
              accessibilityRole="button"
              accessibilityLabel={t("schedule.templates.saveDayAction")}
              hitSlop={8}
              className="flex-row items-center gap-1 active:opacity-70"
            >
              <Ionicons
                name={isPlus ? "bookmark-outline" : "sparkles"}
                size={13}
                color={isPlus ? "#15803D" : "#b45309"}
              />
              <Text
                style={{
                  fontFamily: Pixelify.semibold,
                  fontSize: 12,
                  color: isPlus ? "#15803D" : "#b45309",
                }}
              >
                {t("schedule.templates.saveDayAction")}
              </Text>
            </Pressable>
          ) : null}
        </View>

        {!selectedDayLocked && showFilters ? (
          <View className="mb-3 flex-row items-center gap-2">
            <FilterChip label={t("schedule.filter.all", { count: cards.length })} active={filter === "all"} onPress={() => setFilter("all")} />
            <FilterChip label={t("schedule.filter.done", { count: doneCount })} active={filter === "done"} onPress={() => setFilter("done")} />
            <FilterChip label={t("schedule.filter.missed", { count: missedCount })} active={filter === "missed"} onPress={() => setFilter("missed")} />
          </View>
        ) : null}

        {selectedDayLocked ? (
          <View className="rounded-3xl border border-amber-200 bg-white px-5 py-6">
            <LockedHistoryPrompt
              title={t("luarlyPlus.limits.historyTitle")}
              message={t("luarlyPlus.limits.historyScheduleMessage", {
                days: FREE_HISTORY_WINDOW_DAYS,
              })}
            />
          </View>
        ) : cards.length === 0 ? (
          <View className="items-center rounded-3xl border border-dashed border-neutral-300 bg-white px-6 py-10">
            <Ionicons name={kind === "today" ? "flag-outline" : "calendar-outline"} size={32} color="#a3a3a3" />
            <Text
              className="mt-3 text-center text-neutral-700"
              style={{ fontFamily: Pixelify.semibold, fontSize: 14 }}
            >
              {t(`schedule.empty.${kind}Title`)}
            </Text>
            {kind !== "future" ? (
              <Text
                className="mt-1 text-center text-neutral-500"
                style={{ fontFamily: Pixelify.regular, fontSize: 12 }}
              >
                {t(`schedule.empty.${kind}Description`)}
              </Text>
            ) : null}
          </View>
        ) : shownCards.length === 0 ? (
          <View className="items-center rounded-3xl bg-white px-6 py-8">
            <Text className="text-center text-neutral-500" style={{ fontFamily: Pixelify.medium, fontSize: 12 }}>
              {t(filter === "done" ? "schedule.filter.noneDone" : "schedule.filter.noneMissed")}
            </Text>
          </View>
        ) : (
          <GoalList goals={goalRows} />
        )}
      </ScrollView>

      {appliedToast && appliedToast.day === selectedDay ? (
        <View
          className="absolute left-4 right-4 z-20 flex-row items-center gap-3.5 rounded-2xl px-4 py-3"
          style={{
            bottom: fabBottom,
            backgroundColor: "#F0FDF4",
            borderWidth: 2,
            borderColor: "#BBF7D0",
            shadowColor: "#166534",
            shadowOffset: { width: 0, height: 8 },
            shadowOpacity: 0.16,
            shadowRadius: 18,
            elevation: 10,
          }}
        >
          <Pressable
            onPress={() => setAppliedToast(null)}
            style={{ flex: 1, minWidth: 0 }}
          >
            <Text style={{ fontFamily: Pixelify.bold, fontSize: 14, color: "#14532D" }}>
              {appliedToast.added === 0
                ? t("schedule.templates.toastNothingNew")
                : t("schedule.templates.toastAdded", { count: appliedToast.added })}
            </Text>
            <Text
              numberOfLines={1}
              style={{ fontFamily: Pixelify.regular, fontSize: 12, color: "#4B7A5A", marginTop: 2 }}
            >
              {appliedToast.skipped === 0
                ? t("schedule.templates.toastFromOnly", { name: appliedToast.templateName })
                : appliedToast.skipped === 1
                  ? t("schedule.templates.toastFromSkippedOne", {
                      name: appliedToast.templateName,
                      goal: appliedToast.skippedTitles[0],
                    })
                  : t("schedule.templates.toastFromSkippedMany", {
                      name: appliedToast.templateName,
                      count: appliedToast.skipped,
                    })}
            </Text>
          </Pressable>

          {appliedToast.added > 0 ? (
            <Pressable
              onPress={handleUndoTemplateApply}
              hitSlop={8}
              accessibilityRole="button"
              style={({ pressed }) => ({
                paddingLeft: 14,
                paddingVertical: 4,
                borderLeftWidth: 1.5,
                borderLeftColor: "#BBF7D0",
                opacity: pressed ? 0.65 : 1,
              })}
            >
              <Text style={{ fontFamily: Pixelify.bold, fontSize: 14, color: "#15803D" }}>
                {t("schedule.templates.undo")}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : kind !== "past" ? (
        <View
          className="absolute right-5 z-10 flex-row items-center gap-2.5"
          style={{ bottom: fabBottom }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("schedule.templates.sheetTitle")}
            onPress={openTemplatesList}
            className="flex-row items-center gap-1.5 rounded-full bg-white active:opacity-85"
            style={{
              height: 48,
              paddingLeft: 13,
              paddingRight: 16,
              borderWidth: 2,
              borderColor: isPlus ? "#BBF7D0" : ACH.gold,
              shadowColor: "#111827",
              shadowOffset: { width: 0, height: 6 },
              shadowOpacity: 0.12,
              shadowRadius: 14,
              elevation: 7,
            }}
          >
            <Ionicons
              name={isPlus ? "layers-outline" : "sparkles"}
              size={18}
              color={isPlus ? "#15803D" : "#b45309"}
            />
            <Text
              style={{
                fontFamily: Pixelify.bold,
                fontSize: 14,
                color: isPlus ? "#15803D" : "#78350F",
              }}
            >
              {t("schedule.templates.sheetTitle")}
            </Text>
          </Pressable>

          <Pressable
            accessibilityLabel={t("a11y.addScheduleItem")}
            onPress={openNewGoal}
            className="items-center justify-center rounded-full shadow-lg active:opacity-90"
            style={{
              width: 56,
              height: 56,
              backgroundColor: LUA_GREEN,
              shadowColor: LUA_GREEN,
              shadowOffset: { width: 0, height: 8 },
              shadowOpacity: 0.32,
              shadowRadius: 14,
              elevation: 10,
            }}
          >
            <Ionicons name="add" size={30} color="#fff" />
          </Pressable>
        </View>
      ) : null}

      <ScheduleTemplatesSheet
        visible={templatesOpen}
        applyDay={kind === "past" ? null : selectedDay}
        today={today}
        dayLabel={selectedDayShortLabel}
        dayGoals={saveableDayGoals}
        initialMode={templatesInitialMode}
        userLocation={userLocationForSearch}
        onClose={closeTemplates}
        onApplied={handleTemplateApplied}
      />

      <AddScheduleModal
        visible={sheetOpen}
        onClose={closeSheet}
        onSave={handleSave}
        userLocation={userLocationForSearch}
        today={today}
        defaultDay={kind === "past" ? today : selectedDay}
        editing={sheetDraft}
        lockDate={sheetTarget != null && isRepeating(sheetTarget)}
        askScope={sheetTarget != null && isRepeating(sheetTarget)}
      />

      <Modal
        visible={removing != null}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={closeRemoving}
      >
        {removing ? (
          <ChoicePrompt
            icon="trash-outline"
            tone="danger"
            title={t("schedule.remove.title")}
            message={
              isRepeating(removing.target)
                ? t("schedule.remove.repeatMessage", { title: removing.title })
                : t("schedule.remove.message", { title: removing.title })
            }
            onCancel={closeRemoving}
            choices={
              isRepeating(removing.target)
                ? [
                    {
                      label: t("schedule.remove.thisOnly"),
                      detail: t("schedule.scope.onlyDay", { date: removingDay }),
                      tone: "neutral",
                      onPress: () => finishRemove("this"),
                    },
                    {
                      label: t("schedule.remove.thisAndFuture"),
                      detail: t("schedule.scope.fromDay", { date: removingDay }),
                      tone: "danger",
                      onPress: () => finishRemove("future"),
                    },
                  ]
                : [{ label: t("schedule.remove.confirm"), tone: "danger", onPress: () => finishRemove("this") }]
            }
          />
        ) : null}
      </Modal>

      <PinReactorsModal target={reactorsTarget} onClose={closeReactors} />
      <CoopFriendPickerModal
        visible={inviteTarget != null}
        goal={inviteTarget}
        onClose={closeInvite}
      />
    </View>
  );
}

/** One of the All / Done / Missed filters over the goal list. */
function FilterChip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      hitSlop={4}
      className="rounded-full border px-4 py-2 active:opacity-70"
      style={
        active
          ? { borderColor: LUA_GREEN, backgroundColor: "rgba(22,163,74,0.08)" }
          : { borderColor: "transparent" }
      }
    >
      <Text style={{ fontFamily: Pixelify.semibold, fontSize: 13, color: active ? LUA_GREEN : "#525252" }}>
        {label}
      </Text>
    </Pressable>
  );
}
