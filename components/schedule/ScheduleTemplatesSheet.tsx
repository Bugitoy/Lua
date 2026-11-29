import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Dimensions,
  Keyboard,
  type LayoutChangeEvent,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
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
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { RoundedCheckmark } from "@/components/achievements/RoundedCheckmark";
import { AddScheduleModal } from "@/components/schedule/AddScheduleModal";
import type { GoalFields } from "@/components/schedule/scheduleTypes";
import { AppAlertHost } from "@/components/settings/AppAlertHost";
import { Pixelify } from "@/constants/fonts";
import { LUA_GREEN } from "@/constants/mapAssets";
import { closeAppAlert, showAppAlert, useAppAlert } from "@/lib/appAlert";
import { getGoalType, UNTYPED_ICON } from "@/lib/goalTypes";
import type { GoalDraft } from "@/lib/scheduleActions";
import {
  applyTemplateToDay,
  createScheduleTemplate,
  deleteScheduleTemplate,
  goalTypeBadgeStyle,
  MAX_TEMPLATE_NAME,
  renameScheduleTemplate,
  templateTimeRange,
  toBlueprint,
  updateScheduleTemplate,
  useScheduleTemplates,
  type ApplyTemplateResult,
  type ScheduleTemplate,
  type TemplateGoalBlueprint,
} from "@/lib/scheduleTemplates";
import { useSheetFrame } from "@/lib/screenLayout";

const GREEN = LUA_GREEN;
const GREEN_DARK = "#15803D";
const PAGE_GREY = "#F2F2F2";
const IOS_SHEET_EASING = Easing.bezier(0.32, 0.72, 0, 1);
const ENTER_BACKDROP_MS = 260;
const ENTER_SHEET_MS = 360;
const EXIT_MS = 240;
const EDIT_ROW_HEIGHT = 64;

export type TemplateSheetInitialMode =
  | { kind: "list" }
  | { kind: "saveDay"; goals: GoalFields[] };

export type AppliedTemplatePayload = Extract<ApplyTemplateResult, { ok: true }> & {
  templateName: string;
};

type ScheduleTemplatesSheetProps = {
  visible: boolean;
  /** Target day for 1-tap apply, or null when viewing a past day (saving/editing only). */
  applyDay: string | null;
  today: string;
  /** Short human-readable label for the selected day (e.g. "Mon, Nov 30" or "Today"). */
  dayLabel: string;
  /** Saveable goals on the currently viewed day, for "Save this day". */
  dayGoals: GoalFields[];
  initialMode: TemplateSheetInitialMode;
  userLocation: { latitude: number; longitude: number } | null;
  onClose: () => void;
  onApplied?: (payload: AppliedTemplatePayload) => void;
};

type ScreenState =
  | { kind: "list" }
  | {
      kind: "saveDay";
      fromDirectShortcut: boolean;
      name: string;
      goals: TemplateGoalBlueprint[];
      checkedIds: string[];
    }
  | {
      kind: "edit";
      editingId: string | null;
      name: string;
      goals: TemplateGoalBlueprint[];
    };

function sortByTime(list: TemplateGoalBlueprint[]): TemplateGoalBlueprint[] {
  return [...list].sort((a, b) => (a.minutes ?? Infinity) - (b.minutes ?? Infinity));
}

function useKeyboardOverlap(): {
  keyboardOverlap: number;
  onRootLayout: (e: LayoutChangeEvent) => void;
} {
  const [keyboardOverlap, setKeyboardOverlap] = useState(0);
  const kbHeightRef = useRef(0);
  const baseHeightRef = useRef(0);
  const rootHeightRef = useRef(0);

  const recompute = useCallback(() => {
    const next = Math.max(
      0,
      kbHeightRef.current - Math.max(0, baseHeightRef.current - rootHeightRef.current),
    );
    setKeyboardOverlap((prev) => (prev === next ? prev : next));
  }, []);

  useEffect(() => {
    const showEv = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEv = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const s1 = Keyboard.addListener(showEv, (e) => {
      kbHeightRef.current = e.endCoordinates.height;
      recompute();
    });
    const s2 = Keyboard.addListener(hideEv, () => {
      kbHeightRef.current = 0;
      recompute();
    });
    return () => {
      s1.remove();
      s2.remove();
    };
  }, [recompute]);

  const onRootLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const h = e.nativeEvent.layout.height;
      rootHeightRef.current = h;
      if (kbHeightRef.current === 0) baseHeightRef.current = h;
      recompute();
    },
    [recompute],
  );

  return { keyboardOverlap, onRootLayout };
}

/** Subtle 6-dot drag handle icon matching Screen 5. */
function DragGripDots() {
  const dot = {
    width: 3,
    height: 3,
    borderRadius: 1.5,
    backgroundColor: "#D1D5DB",
  } as const;
  return (
    <View style={{ width: 18, alignItems: "center", justifyContent: "center", gap: 3.5 }}>
      {[0, 1, 2].map((r) => (
        <View key={r} style={{ flexDirection: "row", gap: 3.5 }}>
          <View style={dot} />
          <View style={dot} />
        </View>
      ))}
    </View>
  );
}

/** Compact tactile 36×22 pill switch for per-goal privacy in Screen 5. */
function PrivatePillToggle({
  value,
  onToggle,
  accessibilityLabel,
}: {
  value: boolean;
  onToggle: () => void;
  accessibilityLabel: string;
}) {
  return (
    <Pressable
      onPress={() => {
        void Haptics.selectionAsync();
        onToggle();
      }}
      hitSlop={8}
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      accessibilityLabel={accessibilityLabel}
      style={{ alignItems: "center", gap: 3 }}
    >
      <Ionicons
        name={value ? "lock-closed" : "lock-closed-outline"}
        size={11}
        color={value ? GREEN_DARK : "#6B7280"}
      />
      <View
        style={{
          width: 36,
          height: 22,
          borderRadius: 11,
          backgroundColor: value ? GREEN : "#E5E7EB",
          justifyContent: "center",
          paddingHorizontal: 3,
        }}
      >
        <View
          style={{
            width: 16,
            height: 16,
            borderRadius: 8,
            backgroundColor: "#FFFFFF",
            alignSelf: value ? "flex-end" : "flex-start",
            shadowColor: "#000",
            shadowOffset: { width: 0, height: 1 },
            shadowOpacity: 0.2,
            shadowRadius: 2,
            elevation: 2,
          }}
        />
      </View>
    </Pressable>
  );
}

/** Single draggable row inside Screen 5's Edit template goal card. */
function DraggableEditGoalRow({
  goal,
  index,
  total,
  isDragging,
  dragOffsetY,
  onDragStart,
  onDragMove,
  onDragEnd,
  onPressEdit,
  onTogglePrivate,
  privateLabel,
}: {
  goal: TemplateGoalBlueprint;
  index: number;
  total: number;
  isDragging: boolean;
  dragOffsetY: number;
  onDragStart: (idx: number) => void;
  onDragMove: (dy: number) => void;
  onDragEnd: () => void;
  onPressEdit: () => void;
  onTogglePrivate: () => void;
  privateLabel: string;
}) {
  const indexRef = useRef(index);
  indexRef.current = index;
  const callbacksRef = useRef({ onDragStart, onDragMove, onDragEnd });
  callbacksRef.current = { onDragStart, onDragMove, onDragEnd };

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => total > 1,
        onMoveShouldSetPanResponder: (_, g) => total > 1 && Math.abs(g.dy) > 3,
        onPanResponderGrant: () => {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          callbacksRef.current.onDragStart(indexRef.current);
        },
        onPanResponderMove: (_, g) => {
          callbacksRef.current.onDragMove(g.dy);
        },
        onPanResponderRelease: () => {
          callbacksRef.current.onDragEnd();
        },
        onPanResponderTerminate: () => {
          callbacksRef.current.onDragEnd();
        },
      }),
    [total],
  );

  const icon = getGoalType(goal.themeKey)?.icon ?? UNTYPED_ICON;
  const badge = goalTypeBadgeStyle(goal.themeKey);

  return (
    <View
      style={{
        minHeight: EDIT_ROW_HEIGHT,
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        paddingVertical: 11,
        paddingRight: 12,
        paddingLeft: 6,
        borderTopWidth: index > 0 ? 1 : 0,
        borderTopColor: "#F1F1F1",
        backgroundColor: isDragging ? "#F0FDF4" : "#FFFFFF",
        zIndex: isDragging ? 20 : 1,
        elevation: isDragging ? 6 : 0,
        transform: [{ translateY: isDragging ? dragOffsetY : 0 }],
      }}
    >
      <View
        {...panResponder.panHandlers}
        style={{
          paddingVertical: 8,
          paddingHorizontal: 4,
          justifyContent: "center",
          opacity: total > 1 ? 1 : 0.35,
        }}
      >
        <DragGripDots />
      </View>

      <Pressable
        onPress={onPressEdit}
        style={({ pressed }) => ({
          flex: 1,
          minWidth: 0,
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          opacity: pressed ? 0.7 : 1,
        })}
      >
        <View
          style={{
            width: 34,
            height: 34,
            borderRadius: 10,
            backgroundColor: badge.bg,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Ionicons name={icon} size={17} color={badge.fg} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text
            numberOfLines={1}
            style={{ fontFamily: Pixelify.bold, fontSize: 14, color: "#111827" }}
          >
            {goal.title}
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4, marginTop: 3 }}>
            <Text
              numberOfLines={1}
              style={{ fontFamily: Pixelify.regular, fontSize: 11.5, color: "#6B7280" }}
            >
              {goal.time} ·
            </Text>
            <Ionicons name="location-outline" size={11} color="#6B7280" />
            <Text
              numberOfLines={1}
              style={{
                flexShrink: 1,
                fontFamily: Pixelify.regular,
                fontSize: 11.5,
                color: "#6B7280",
              }}
            >
              {goal.location}
            </Text>
          </View>
        </View>
      </Pressable>

      <PrivatePillToggle
        value={goal.isPrivate === true}
        onToggle={onTogglePrivate}
        accessibilityLabel={privateLabel}
      />
    </View>
  );
}

export const ScheduleTemplatesSheet = memo(function ScheduleTemplatesSheet(
  props: ScheduleTemplatesSheetProps,
) {
  const { visible, initialMode } = props;
  const [mounted, setMounted] = useState(visible);
  const [prevVisible, setPrevVisible] = useState(visible);
  const [session, setSession] = useState(() => ({ id: 0, initialMode }));

  if (visible !== prevVisible) {
    setPrevVisible(visible);
    if (visible) {
      setMounted(true);
      setSession((prev) => ({ id: prev.id + 1, initialMode }));
    }
  }

  const handleExited = useCallback(() => {
    setMounted(false);
  }, []);

  if (!mounted) return null;

  return (
    <ScheduleTemplatesContent
      key={session.id}
      {...props}
      initialMode={session.initialMode}
      onExited={handleExited}
    />
  );
});

function ScheduleTemplatesContent({
  visible,
  applyDay,
  today,
  dayLabel,
  dayGoals,
  initialMode,
  userLocation,
  onClose,
  onApplied,
  onExited,
}: ScheduleTemplatesSheetProps & { onExited: () => void }) {
  const insets = useSafeAreaInsets();
  const sheetFrame = useSheetFrame();
  const { t } = useTranslation();
  const reducedMotion = useReducedMotion();
  const appAlert = useAppAlert();
  const templates = useScheduleTemplates();
  const { keyboardOverlap, onRootLayout } = useKeyboardOverlap();

  const [screen, setScreen] = useState<ScreenState>(() => {
    if (initialMode.kind === "saveDay") {
      const blueprints = sortByTime(initialMode.goals.map((g) => toBlueprint(g)));
      return {
        kind: "saveDay",
        fromDirectShortcut: true,
        name: "",
        goals: blueprints,
        checkedIds: blueprints.map((g) => g.id),
      };
    }
    return { kind: "list" };
  });

  /** Which template card's `⋯` popover menu is currently open in List view, anchored at modal-root coords. */
  const [openMenu, setOpenMenu] = useState<{
    tpl: ScheduleTemplate;
    top: number;
    right: number;
  } | null>(null);
  const modalRootRef = useRef<View>(null);
  const menuBtnRefs = useRef<Record<string, View | null>>({});
  /** Inline quick-rename prompt opened from `⋯ → Rename`. */
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);

  /** Suspends the sheet modal cleanly while `AddScheduleModal` (templateMode) is open. */
  const [goalEditor, setGoalEditor] = useState<{
    index: number | null;
    draft: GoalDraft | null;
  } | null>(null);

  // Drag-to-reorder state for Screen 5 (Edit template).
  const [dragState, setDragState] = useState<{ index: number; dy: number } | null>(null);
  const dragOriginIndexRef = useRef<number | null>(null);
  const dragAnchorDyRef = useRef(0);

  // Smooth fade-in backdrop + slide-up sheet animation.
  const fallbackTravel = Math.round(Dimensions.get("window").height * 0.78);
  const sheetHeightRef = useRef(0);
  const enteredRef = useRef(false);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const backdropProgress = useSharedValue(0);
  const sheetOffset = useSharedValue(0);
  const sheetOpacity = useSharedValue(0);

  const onSheetLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const h = Math.ceil(e.nativeEvent.layout.height);
      if (h > 0) sheetHeightRef.current = h;
      if (enteredRef.current || !visibleRef.current) return;
      enteredRef.current = true;

      if (reducedMotion) {
        sheetOffset.value = 0;
        sheetOpacity.value = 1;
        backdropProgress.value = withTiming(1, { duration: 120, easing: Easing.out(Easing.quad) });
        return;
      }

      sheetOffset.value = h > 0 ? h : fallbackTravel;
      sheetOpacity.value = 1;
      requestAnimationFrame(() => {
        if (!visibleRef.current) return;
        backdropProgress.value = withTiming(1, {
          duration: ENTER_BACKDROP_MS,
          easing: IOS_SHEET_EASING,
        });
        sheetOffset.value = withTiming(0, {
          duration: ENTER_SHEET_MS,
          easing: IOS_SHEET_EASING,
        });
      });
    },
    [backdropProgress, fallbackTravel, reducedMotion, sheetOffset, sheetOpacity],
  );

  useEffect(() => {
    if (visible) return;
    Keyboard.dismiss();
    const exitMs = reducedMotion ? 100 : EXIT_MS;
    const exitTravel = sheetHeightRef.current > 0 ? sheetHeightRef.current : fallbackTravel;
    backdropProgress.value = withTiming(0, {
      duration: Math.max(80, exitMs - 40),
      easing: Easing.out(Easing.quad),
    });
    if (reducedMotion) {
      sheetOpacity.value = withTiming(0, { duration: exitMs, easing: Easing.out(Easing.quad) });
    } else {
      sheetOffset.value = withTiming(exitTravel, {
        duration: exitMs,
        easing: IOS_SHEET_EASING,
      });
    }
    const timer = setTimeout(onExited, exitMs + 24);
    return () => clearTimeout(timer);
  }, [visible, reducedMotion, fallbackTravel, backdropProgress, sheetOffset, sheetOpacity, onExited]);

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: backdropProgress.value,
  }));
  const sheetStyle = useAnimatedStyle(() => ({
    opacity: sheetOpacity.value,
    transform: [{ translateY: sheetOffset.value }],
  }));

  const handleClose = useCallback(() => {
    Keyboard.dismiss();
    setOpenMenu(null);
    setRenaming(null);
    onClose();
  }, [onClose]);

  const toggleTemplateMenu = useCallback(
    (tpl: ScheduleTemplate) => {
      void Haptics.selectionAsync();
      if (openMenu?.tpl.id === tpl.id) {
        setOpenMenu(null);
        return;
      }
      const btn = menuBtnRefs.current[tpl.id];
      const root = modalRootRef.current;
      if (!btn || !root) return;
      const MENU_H = 124;
      root.measureInWindow((rx, ry, rw, rh) => {
        btn.measureInWindow((bx, by, bw, bh) => {
          const relY = by - ry;
          const relRight = Math.max(12, rw - (bx - rx + bw));
          const maxBottom = rh - Math.max(insets.bottom, 12) - 12;
          const top =
            relY + bh + 6 + MENU_H <= maxBottom
              ? relY + bh + 6
              : Math.max(insets.top + 12, relY - MENU_H - 6);
          setOpenMenu({ tpl, top, right: relRight });
        });
      });
    },
    [insets.bottom, insets.top, openMenu?.tpl.id],
  );

  // ─── Actions ────────────────────────────────────────────────────────────────

  const handleApply = useCallback(
    (tpl: ScheduleTemplate) => {
      if (!applyDay) return;
      setOpenMenu(null);
      const res = applyTemplateToDay(tpl.id, applyDay, today);
      if (!res.ok) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onClose();
      onApplied?.({ ...res, templateName: tpl.name });
    },
    [applyDay, onApplied, onClose, today],
  );

  const openSaveDayScreen = useCallback(() => {
    setOpenMenu(null);
    void Haptics.selectionAsync();
    const blueprints = sortByTime(dayGoals.map((g) => toBlueprint(g)));
    setScreen({
      kind: "saveDay",
      fromDirectShortcut: false,
      name: "",
      goals: blueprints,
      checkedIds: blueprints.map((g) => g.id),
    });
  }, [dayGoals]);

  const openNewTemplateScreen = useCallback(() => {
    setOpenMenu(null);
    void Haptics.selectionAsync();
    setScreen({ kind: "edit", editingId: null, name: "", goals: [] });
  }, []);

  const openEditTemplateScreen = useCallback((tpl: ScheduleTemplate) => {
    setOpenMenu(null);
    void Haptics.selectionAsync();
    setScreen({
      kind: "edit",
      editingId: tpl.id,
      name: tpl.name,
      goals: tpl.goals.map((g) => toBlueprint(g, g.id)),
    });
  }, []);

  const confirmDeleteTemplate = useCallback(
    (tpl: { id: string; name: string }, returnToListAfter = false) => {
      setOpenMenu(null);
      showAppAlert({
        icon: "trash-outline",
        tone: "danger",
        title: t("schedule.templates.deleteTitle", { name: tpl.name }),
        message: t("schedule.templates.deleteMessage"),
        buttons: [
          {
            label: t("schedule.templates.deleteButton"),
            tone: "danger",
            onPress: () => {
              deleteScheduleTemplate(tpl.id);
              void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              if (returnToListAfter) setScreen({ kind: "list" });
            },
          },
        ],
        cancelLabel: t("common.cancel"),
      });
    },
    [t],
  );

  const handleCommitRename = useCallback(() => {
    if (!renaming) return;
    const trimmed = renaming.name.trim();
    if (!trimmed) return;
    renameScheduleTemplate(renaming.id, trimmed);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setRenaming(null);
  }, [renaming]);

  // ─── Save Day Screen Handlers ───────────────────────────────────────────────

  const toggleSaveDayGoal = useCallback((id: string) => {
    void Haptics.selectionAsync();
    setScreen((prev) => {
      if (prev.kind !== "saveDay") return prev;
      const has = prev.checkedIds.includes(id);
      return {
        ...prev,
        checkedIds: has ? prev.checkedIds.filter((x) => x !== id) : [...prev.checkedIds, id],
      };
    });
  }, []);

  const handleConfirmSaveDay = useCallback(() => {
    if (screen.kind !== "saveDay") return;
    const trimmed = screen.name.trim().slice(0, MAX_TEMPLATE_NAME);
    const chosen = screen.goals.filter((g) => screen.checkedIds.includes(g.id));
    if (!trimmed || chosen.length === 0) return;
    Keyboard.dismiss();
    createScheduleTemplate(trimmed, chosen);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setScreen({ kind: "list" });
  }, [screen]);

  // ─── Edit Screen Handlers (Drag-to-reorder, Privacy toggle, Goal CRUD) ──────

  const handleDragStart = useCallback((idx: number) => {
    dragOriginIndexRef.current = idx;
    dragAnchorDyRef.current = 0;
    setDragState({ index: idx, dy: 0 });
  }, []);

  const handleDragMove = useCallback((rawDy: number) => {
    const currentIdx = dragOriginIndexRef.current;
    if (currentIdx == null) return;
    const relDy = rawDy - dragAnchorDyRef.current;
    const threshold = EDIT_ROW_HEIGHT * 0.55;

    if (relDy > threshold) {
      setScreen((prev) => {
        if (prev.kind !== "edit" || currentIdx >= prev.goals.length - 1) return prev;
        const nextGoals = [...prev.goals];
        const [moved] = nextGoals.splice(currentIdx, 1);
        nextGoals.splice(currentIdx + 1, 0, moved);
        dragOriginIndexRef.current = currentIdx + 1;
        dragAnchorDyRef.current += EDIT_ROW_HEIGHT;
        void Haptics.selectionAsync();
        setDragState({ index: currentIdx + 1, dy: rawDy - dragAnchorDyRef.current });
        return { ...prev, goals: nextGoals };
      });
      return;
    }

    if (relDy < -threshold) {
      setScreen((prev) => {
        if (prev.kind !== "edit" || currentIdx <= 0) return prev;
        const nextGoals = [...prev.goals];
        const [moved] = nextGoals.splice(currentIdx, 1);
        nextGoals.splice(currentIdx - 1, 0, moved);
        dragOriginIndexRef.current = currentIdx - 1;
        dragAnchorDyRef.current -= EDIT_ROW_HEIGHT;
        void Haptics.selectionAsync();
        setDragState({ index: currentIdx - 1, dy: rawDy - dragAnchorDyRef.current });
        return { ...prev, goals: nextGoals };
      });
      return;
    }

    setDragState({ index: currentIdx, dy: relDy });
  }, []);

  const handleDragEnd = useCallback(() => {
    dragOriginIndexRef.current = null;
    dragAnchorDyRef.current = 0;
    setDragState(null);
  }, []);

  const handleToggleGoalPrivate = useCallback((goalId: string) => {
    setScreen((prev) => {
      if (prev.kind !== "edit") return prev;
      return {
        ...prev,
        goals: prev.goals.map((g) =>
          g.id === goalId ? { ...g, isPrivate: !g.isPrivate } : g,
        ),
      };
    });
  }, []);

  const openAddGoal = useCallback(() => {
    Keyboard.dismiss();
    setGoalEditor({ index: null, draft: null });
  }, []);

  const openEditGoal = useCallback(
    (index: number, goal: TemplateGoalBlueprint) => {
      Keyboard.dismiss();
      const { id: _id, ...fields } = goal;
      setGoalEditor({
        index,
        draft: { fields, day: today, repeat: null, until: null },
      });
    },
    [today],
  );

  const handleGoalSaved = useCallback(
    (draft: GoalDraft) => {
      setScreen((prev) => {
        if (prev.kind !== "edit") return prev;
        const idx = goalEditor?.index ?? null;
        if (idx != null && idx >= 0 && idx < prev.goals.length) {
          const existingId = prev.goals[idx].id;
          const next = [...prev.goals];
          next[idx] = toBlueprint(draft.fields, existingId);
          return { ...prev, goals: next };
        }
        return { ...prev, goals: [...prev.goals, toBlueprint(draft.fields)] };
      });
    },
    [goalEditor?.index],
  );

  const handleGoalDeleted = useCallback(() => {
    const idx = goalEditor?.index ?? null;
    if (idx == null) return;
    setScreen((prev) => {
      if (prev.kind !== "edit") return prev;
      return { ...prev, goals: prev.goals.filter((_, i) => i !== idx) };
    });
  }, [goalEditor?.index]);

  const handleSaveEditTemplate = useCallback(() => {
    if (screen.kind !== "edit") return;
    const trimmed = screen.name.trim().slice(0, MAX_TEMPLATE_NAME);
    if (!trimmed || screen.goals.length === 0) return;
    Keyboard.dismiss();
    if (screen.editingId) {
      updateScheduleTemplate(screen.editingId, { name: trimmed, goals: screen.goals });
    } else {
      createScheduleTemplate(trimmed, screen.goals);
    }
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setScreen({ kind: "list" });
  }, [screen]);

  const suggestionChips = useMemo(
    () => [
      t("schedule.templates.suggestions.weekday"),
      t("schedule.templates.suggestions.gymDay"),
      t("schedule.templates.suggestions.studyDay"),
    ],
    [t],
  );

  const isFullScreenEdit = screen.kind === "edit";

  return (
    <>
      <Modal
        visible={goalEditor == null}
        animationType="none"
        transparent
        statusBarTranslucent
        onRequestClose={() => {
          if (appAlert) {
            closeAppAlert();
          } else if (renaming) {
            setRenaming(null);
          } else if (openMenu) {
            setOpenMenu(null);
          } else if (screen.kind === "edit") {
            setScreen({ kind: "list" });
          } else if (screen.kind === "saveDay" && !screen.fromDirectShortcut) {
            setScreen({ kind: "list" });
          } else {
            handleClose();
          }
        }}
      >
        {isFullScreenEdit ? (
          /* ─── Screen 5: Full-Screen Edit / New Template ─── */
          <View
            style={{
              flex: 1,
              backgroundColor: PAGE_GREY,
              paddingTop: insets.top + 10,
            }}
            onLayout={onRootLayout}
          >
            {/* Top bar */}
            <View
              style={{
                height: 44,
                paddingHorizontal: 16,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <Pressable
                onPress={() => {
                  Keyboard.dismiss();
                  setScreen({ kind: "list" });
                }}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={t("common.back")}
                style={({ pressed }) => ({
                  width: 40,
                  height: 40,
                  borderRadius: 20,
                  backgroundColor: "#FFFFFF",
                  alignItems: "center",
                  justifyContent: "center",
                  opacity: pressed ? 0.75 : 1,
                  shadowColor: "#111827",
                  shadowOffset: { width: 0, height: 1 },
                  shadowOpacity: 0.08,
                  shadowRadius: 4,
                  elevation: 2,
                })}
              >
                <Ionicons name="chevron-back" size={20} color="#374151" />
              </Pressable>

              <Text style={{ fontFamily: Pixelify.bold, fontSize: 17, color: "#111827" }}>
                {screen.editingId
                  ? t("schedule.templates.editTitle")
                  : t("schedule.templates.newTitle")}
              </Text>

              <View style={{ width: 40 }} />
            </View>

            <ScrollView
              scrollEnabled={dragState == null}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{
                paddingHorizontal: 20,
                paddingTop: 14,
                paddingBottom: 120,
              }}
            >
              {/* Name field */}
              <Text
                style={{
                  fontFamily: Pixelify.regular,
                  fontSize: 11.5,
                  color: "#6B7280",
                  marginBottom: 6,
                }}
              >
                {t("schedule.templates.shortNameLabel")}
              </Text>
              <View
                style={{
                  height: 50,
                  borderRadius: 14,
                  borderWidth: 1.5,
                  borderColor: "#E5E7EB",
                  backgroundColor: "#FFFFFF",
                  flexDirection: "row",
                  alignItems: "center",
                  paddingHorizontal: 14,
                  gap: 8,
                }}
              >
                <TextInput
                  value={screen.name}
                  onChangeText={(name) =>
                    setScreen((prev) => (prev.kind === "edit" ? { ...prev, name } : prev))
                  }
                  maxLength={MAX_TEMPLATE_NAME}
                  placeholder={t("schedule.templates.namePlaceholder")}
                  placeholderTextColor="#9CA3AF"
                  returnKeyType="done"
                  style={{
                    flex: 1,
                    fontFamily: Pixelify.semibold,
                    fontSize: 16,
                    color: "#111827",
                    paddingVertical: 4,
                  }}
                />
                <Ionicons name="pencil-outline" size={16} color="#9CA3AF" />
              </View>

              {/* GOALS · N header */}
              <View
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  alignItems: "baseline",
                  marginTop: 22,
                  marginBottom: 8,
                }}
              >
                <Text
                  style={{
                    fontFamily: Pixelify.semibold,
                    fontSize: 11.5,
                    letterSpacing: 1.5,
                    color: "#6B7280",
                  }}
                >
                  {t("schedule.templates.goalsHeader", { count: screen.goals.length })}
                </Text>
                <Text
                  style={{
                    fontFamily: Pixelify.regular,
                    fontSize: 11,
                    color: "#9CA3AF",
                  }}
                >
                  {t("schedule.templates.reorderPrivacyHint")}
                </Text>
              </View>

              {screen.goals.length === 0 ? (
                <View
                  style={{
                    backgroundColor: "#FFFFFF",
                    borderRadius: 20,
                    paddingVertical: 26,
                    paddingHorizontal: 18,
                    alignItems: "center",
                    shadowColor: "#111827",
                    shadowOffset: { width: 0, height: 1 },
                    shadowOpacity: 0.06,
                    shadowRadius: 4,
                    elevation: 1,
                  }}
                >
                  <Text
                    style={{
                      fontFamily: Pixelify.regular,
                      fontSize: 13,
                      color: "#6B7280",
                      textAlign: "center",
                    }}
                  >
                    {t("schedule.templates.noGoalsYet")}
                  </Text>
                </View>
              ) : (
                <View
                  style={{
                    backgroundColor: "#FFFFFF",
                    borderRadius: 20,
                    overflow: "hidden",
                    shadowColor: "#111827",
                    shadowOffset: { width: 0, height: 1 },
                    shadowOpacity: 0.06,
                    shadowRadius: 4,
                    elevation: 1,
                  }}
                >
                  {screen.goals.map((goal, idx) => (
                    <DraggableEditGoalRow
                      key={goal.id}
                      goal={goal}
                      index={idx}
                      total={screen.goals.length}
                      isDragging={dragState?.index === idx}
                      dragOffsetY={dragState?.index === idx ? dragState.dy : 0}
                      onDragStart={handleDragStart}
                      onDragMove={handleDragMove}
                      onDragEnd={handleDragEnd}
                      onPressEdit={() => openEditGoal(idx, goal)}
                      onTogglePrivate={() => handleToggleGoalPrivate(goal.id)}
                      privateLabel={t("schedule.addModal.privateLabel")}
                    />
                  ))}
                </View>
              )}

              {/* Dashed + Add a goal */}
              <Pressable
                onPress={openAddGoal}
                accessibilityRole="button"
                style={({ pressed }) => ({
                  marginTop: 12,
                  height: 50,
                  borderRadius: 16,
                  borderWidth: 2,
                  borderStyle: "dashed",
                  borderColor: "#BBF7D0",
                  backgroundColor: pressed ? "#F0FDF4" : "transparent",
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 6,
                })}
              >
                <Ionicons name="add" size={18} color={GREEN_DARK} />
                <Text style={{ fontFamily: Pixelify.bold, fontSize: 14.5, color: GREEN_DARK }}>
                  {t("schedule.templates.addGoal")}
                </Text>
              </Pressable>

              {/* Info note */}
              <View
                style={{
                  marginTop: 16,
                  paddingVertical: 11,
                  paddingHorizontal: 12,
                  borderRadius: 12,
                  backgroundColor: "#FFFFFF",
                }}
              >
                <Text
                  style={{
                    fontFamily: Pixelify.regular,
                    fontSize: 11.5,
                    lineHeight: 16.5,
                    color: "#6B7280",
                  }}
                >
                  {t("schedule.templates.editFutureNote")}
                </Text>
              </View>

              {/* Delete template link */}
              {screen.editingId ? (
                <Pressable
                  onPress={() =>
                    confirmDeleteTemplate(
                      { id: screen.editingId!, name: screen.name || t("schedule.templates.title") },
                      true,
                    )
                  }
                  accessibilityRole="button"
                  style={({ pressed }) => ({
                    marginTop: 16,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 6,
                    paddingVertical: 8,
                    opacity: pressed ? 0.65 : 1,
                  })}
                >
                  <Ionicons name="trash-outline" size={15} color="#DC2626" />
                  <Text style={{ fontFamily: Pixelify.semibold, fontSize: 14, color: "#DC2626" }}>
                    {t("schedule.templates.deleteTemplate")}
                  </Text>
                </Pressable>
              ) : null}
            </ScrollView>

            {/* Bottom sticky Save changes CTA */}
            <View
              style={{
                position: "absolute",
                left: 20,
                right: 20,
                bottom:
                  keyboardOverlap > 0
                    ? keyboardOverlap + 12
                    : Math.max(insets.bottom, 16) + 14,
              }}
            >
              {(() => {
                const canSave = screen.name.trim().length > 0 && screen.goals.length > 0;
                return (
                  <Pressable
                    onPress={handleSaveEditTemplate}
                    disabled={!canSave}
                    accessibilityRole="button"
                    style={({ pressed }) => ({
                      height: 56,
                      borderRadius: 18,
                      backgroundColor: pressed && canSave ? GREEN_DARK : GREEN,
                      opacity: canSave ? 1 : 0.45,
                      alignItems: "center",
                      justifyContent: "center",
                      shadowColor: GREEN,
                      shadowOffset: { width: 0, height: 8 },
                      shadowOpacity: canSave ? 0.28 : 0,
                      shadowRadius: 14,
                      elevation: canSave ? 6 : 0,
                    })}
                  >
                    <Text style={{ fontFamily: Pixelify.bold, fontSize: 17, color: "#FFFFFF" }}>
                      {screen.editingId
                        ? t("schedule.templates.saveChanges")
                        : t("schedule.templates.saveButton")}
                    </Text>
                  </Pressable>
                );
              })()}
            </View>

            <AppAlertHost />
          </View>
        ) : (
          /* ─── Bottom Sheet Container (Screen 2: List & Screen 4: Save Day) ─── */
          <View
            ref={modalRootRef}
            style={[{ flex: 1, justifyContent: "flex-end" }, sheetFrame.container]}
            pointerEvents={visible ? "auto" : "none"}
            onLayout={onRootLayout}
          >
            <Animated.View
              style={[
                StyleSheet.absoluteFill,
                { backgroundColor: "rgba(17,24,39,0.42)" },
                backdropStyle,
              ]}
            >
              <Pressable
                style={StyleSheet.absoluteFill}
                onPress={handleClose}
                accessibilityLabel={t("common.cancel")}
              />
            </Animated.View>

            <Animated.View
              onLayout={onSheetLayout}
              style={[
                {
                  maxHeight: "88%",
                  backgroundColor: "#FFFFFF",
                  borderTopLeftRadius: 28,
                  borderTopRightRadius: 28,
                  paddingHorizontal: 20,
                  paddingTop: 10,
                  paddingBottom:
                    keyboardOverlap > 0
                      ? keyboardOverlap + 12
                      : Math.max(insets.bottom, 16) + 14,
                  shadowColor: "#111827",
                  shadowOffset: { width: 0, height: -10 },
                  shadowOpacity: 0.18,
                  shadowRadius: 24,
                  elevation: 18,
                },
                sheetFrame.sheet,
                sheetStyle,
              ]}
            >
              {/* Drag handle */}
              <View
                style={{
                  alignSelf: "center",
                  width: 44,
                  height: 5,
                  borderRadius: 3,
                  backgroundColor: "#E5E7EB",
                  marginBottom: 14,
                }}
              />

              {screen.kind === "saveDay" ? (
                /* ─── Screen 4: Save Day as Template ─── */
                <>
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "flex-start",
                      justifyContent: "space-between",
                      marginBottom: 14,
                    }}
                  >
                    <View style={{ flex: 1, paddingRight: 12 }}>
                      <Text style={{ fontFamily: Pixelify.bold, fontSize: 21, color: "#111827" }}>
                        {t("schedule.templates.saveDayTitle")}
                      </Text>
                      <Text
                        style={{
                          fontFamily: Pixelify.regular,
                          fontSize: 13,
                          color: "#6B7280",
                          marginTop: 5,
                        }}
                      >
                        {t("schedule.templates.saveDaySubtitle", {
                          day: dayLabel,
                          count: screen.checkedIds.length,
                        })}
                      </Text>
                    </View>

                    <Pressable
                      onPress={handleClose}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel={t("common.cancel")}
                      style={({ pressed }) => ({
                        width: 36,
                        height: 36,
                        borderRadius: 18,
                        backgroundColor: "#F3F4F6",
                        alignItems: "center",
                        justifyContent: "center",
                        opacity: pressed ? 0.7 : 1,
                      })}
                    >
                      <Ionicons name="close" size={18} color="#6B7280" />
                    </Pressable>
                  </View>

                  <ScrollView
                    keyboardShouldPersistTaps="handled"
                    showsVerticalScrollIndicator={false}
                    contentContainerStyle={{ paddingBottom: 10 }}
                  >
                    <Text
                      style={{
                        fontFamily: Pixelify.regular,
                        fontSize: 11.5,
                        color: "#6B7280",
                        marginBottom: 6,
                      }}
                    >
                      {t("schedule.templates.nameLabel")}
                    </Text>

                    <TextInput
                      value={screen.name}
                      onChangeText={(name) =>
                        setScreen((prev) =>
                          prev.kind === "saveDay" ? { ...prev, name } : prev,
                        )
                      }
                      maxLength={MAX_TEMPLATE_NAME}
                      placeholder={t("schedule.templates.namePlaceholder")}
                      placeholderTextColor="#9CA3AF"
                      autoFocus
                      returnKeyType="done"
                      style={{
                        height: 50,
                        borderRadius: 14,
                        borderWidth: 2,
                        borderColor: GREEN,
                        backgroundColor: "#FFFFFF",
                        paddingHorizontal: 14,
                        fontFamily: Pixelify.semibold,
                        fontSize: 16,
                        color: "#111827",
                      }}
                    />

                    {/* Quick name suggestions */}
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 10 }}>
                      {suggestionChips.map((chip) => {
                        const active = screen.name.trim().toLowerCase() === chip.toLowerCase();
                        return (
                          <Pressable
                            key={chip}
                            onPress={() => {
                              void Haptics.selectionAsync();
                              setScreen((prev) =>
                                prev.kind === "saveDay" ? { ...prev, name: chip } : prev,
                              );
                            }}
                            style={({ pressed }) => ({
                              height: 28,
                              paddingHorizontal: 11,
                              borderRadius: 14,
                              borderWidth: 1.5,
                              borderColor: active ? GREEN : "#E5E7EB",
                              backgroundColor: active ? "#F0FDF4" : "#FFFFFF",
                              alignItems: "center",
                              justifyContent: "center",
                              opacity: pressed ? 0.75 : 1,
                            })}
                          >
                            <Text
                              style={{
                                fontFamily: Pixelify.medium,
                                fontSize: 12,
                                color: active ? GREEN_DARK : "#4B5563",
                              }}
                            >
                              {chip}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>

                    {/* GOALS TO SAVE checklist */}
                    <Text
                      style={{
                        fontFamily: Pixelify.semibold,
                        fontSize: 11.5,
                        letterSpacing: 1.2,
                        color: "#6B7280",
                        marginTop: 20,
                        marginBottom: 4,
                      }}
                    >
                      {t("schedule.templates.goalsToSaveHeader")}
                    </Text>

                    <View>
                      {screen.goals.map((goal, idx) => {
                        const checked = screen.checkedIds.includes(goal.id);
                        const icon = getGoalType(goal.themeKey)?.icon ?? UNTYPED_ICON;
                        const badge = goalTypeBadgeStyle(goal.themeKey);
                        return (
                          <Pressable
                            key={goal.id}
                            onPress={() => toggleSaveDayGoal(goal.id)}
                            accessibilityRole="checkbox"
                            accessibilityState={{ checked }}
                            style={({ pressed }) => ({
                              flexDirection: "row",
                              alignItems: "center",
                              gap: 12,
                              paddingVertical: 11,
                              borderBottomWidth: idx < screen.goals.length - 1 ? 1 : 0,
                              borderBottomColor: "#F1F1F1",
                              opacity: pressed ? 0.75 : checked ? 1 : 0.55,
                            })}
                          >
                            <View
                              style={{
                                width: 22,
                                height: 22,
                                borderRadius: 7,
                                borderWidth: 2,
                                borderColor: checked ? GREEN : "#D1D5DB",
                                backgroundColor: checked ? GREEN : "#FFFFFF",
                                alignItems: "center",
                                justifyContent: "center",
                              }}
                            >
                              {checked ? <RoundedCheckmark size={11} color="#FFFFFF" /> : null}
                            </View>

                            <View
                              style={{
                                width: 32,
                                height: 32,
                                borderRadius: 10,
                                backgroundColor: badge.bg,
                                alignItems: "center",
                                justifyContent: "center",
                              }}
                            >
                              <Ionicons name={icon} size={16} color={badge.fg} />
                            </View>

                            <View style={{ flex: 1, minWidth: 0 }}>
                              <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                                <Text
                                  numberOfLines={1}
                                  style={{
                                    flexShrink: 1,
                                    fontFamily: Pixelify.bold,
                                    fontSize: 14,
                                    color: "#111827",
                                  }}
                                >
                                  {goal.title}
                                </Text>
                                {goal.isPrivate ? (
                                  <Ionicons name="lock-closed-outline" size={11} color="#9CA3AF" />
                                ) : null}
                              </View>
                              <Text
                                numberOfLines={1}
                                style={{
                                  fontFamily: Pixelify.regular,
                                  fontSize: 11.5,
                                  color: "#6B7280",
                                  marginTop: 2,
                                }}
                              >
                                {goal.time} · {goal.location}
                              </Text>
                            </View>
                          </Pressable>
                        );
                      })}
                    </View>

                    {/* Copy info note */}
                    <View
                      style={{
                        marginTop: 14,
                        paddingVertical: 11,
                        paddingHorizontal: 12,
                        borderRadius: 12,
                        backgroundColor: "#F9FAFB",
                        flexDirection: "row",
                        gap: 8,
                      }}
                    >
                      <Ionicons
                        name="layers-outline"
                        size={14}
                        color="#9CA3AF"
                        style={{ marginTop: 1 }}
                      />
                      <Text
                        style={{
                          flex: 1,
                          fontFamily: Pixelify.regular,
                          fontSize: 11.5,
                          lineHeight: 16.5,
                          color: "#6B7280",
                        }}
                      >
                        {t("schedule.templates.saveCopyNote")}
                      </Text>
                    </View>
                  </ScrollView>

                  {(() => {
                    const canSave =
                      screen.name.trim().length > 0 && screen.checkedIds.length > 0;
                    return (
                      <Pressable
                        onPress={handleConfirmSaveDay}
                        disabled={!canSave}
                        accessibilityRole="button"
                        style={({ pressed }) => ({
                          marginTop: 14,
                          height: 56,
                          borderRadius: 18,
                          backgroundColor: pressed && canSave ? GREEN_DARK : GREEN,
                          opacity: canSave ? 1 : 0.45,
                          alignItems: "center",
                          justifyContent: "center",
                          shadowColor: GREEN,
                          shadowOffset: { width: 0, height: 8 },
                          shadowOpacity: canSave ? 0.28 : 0,
                          shadowRadius: 14,
                          elevation: canSave ? 6 : 0,
                        })}
                      >
                        <Text style={{ fontFamily: Pixelify.bold, fontSize: 17, color: "#FFFFFF" }}>
                          {t("schedule.templates.saveButton")}
                        </Text>
                      </Pressable>
                    );
                  })()}
                </>
              ) : (
                /* ─── Screen 2: Templates List Sheet ─── */
                <>
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "flex-start",
                      justifyContent: "space-between",
                      marginBottom: 14,
                    }}
                  >
                    <View style={{ flex: 1, paddingRight: 12 }}>
                      <Text style={{ fontFamily: Pixelify.bold, fontSize: 21, color: "#111827" }}>
                        {t("schedule.templates.sheetTitle")}
                      </Text>
                      <Text
                        style={{
                          fontFamily: Pixelify.regular,
                          fontSize: 13,
                          color: "#6B7280",
                          marginTop: 4,
                        }}
                      >
                        {applyDay ? (
                          <>
                            {t("schedule.templates.applySubtitlePrefix")}{" "}
                            <Text style={{ fontFamily: Pixelify.bold, color: "#111827" }}>
                              {dayLabel}
                            </Text>
                          </>
                        ) : (
                          t("schedule.templates.manageSubtitle")
                        )}
                      </Text>
                    </View>

                    <Pressable
                      onPress={handleClose}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel={t("common.cancel")}
                      style={({ pressed }) => ({
                        width: 36,
                        height: 36,
                        borderRadius: 18,
                        backgroundColor: "#F3F4F6",
                        alignItems: "center",
                        justifyContent: "center",
                        opacity: pressed ? 0.7 : 1,
                      })}
                    >
                      <Ionicons name="close" size={18} color="#6B7280" />
                    </Pressable>
                  </View>

                  <ScrollView
                    showsVerticalScrollIndicator={false}
                    contentContainerStyle={{ gap: 12, paddingBottom: 12 }}
                    onScrollBeginDrag={() => setOpenMenu(null)}
                  >
                    {templates.length === 0 ? (
                      <View
                        style={{
                          borderRadius: 20,
                          borderWidth: 1.5,
                          borderStyle: "dashed",
                          borderColor: "#E5E7EB",
                          paddingVertical: 30,
                          paddingHorizontal: 20,
                          alignItems: "center",
                        }}
                      >
                        <Ionicons name="layers-outline" size={30} color="#9CA3AF" />
                        <Text
                          style={{
                            marginTop: 10,
                            fontFamily: Pixelify.bold,
                            fontSize: 15,
                            color: "#374151",
                            textAlign: "center",
                          }}
                        >
                          {t("schedule.templates.emptyTitle")}
                        </Text>
                        <Text
                          style={{
                            marginTop: 4,
                            fontFamily: Pixelify.regular,
                            fontSize: 12.5,
                            color: "#6B7280",
                            textAlign: "center",
                          }}
                        >
                          {t("schedule.templates.emptySubtitle")}
                        </Text>
                      </View>
                    ) : (
                      templates.map((tpl) => {
                        const menuOpen = openMenu?.tpl.id === tpl.id;
                        const timeRange = templateTimeRange(tpl);
                        const countText = t("schedule.templates.goalCount", {
                          count: tpl.goals.length,
                        });
                        const summary = timeRange ? `${countText} · ${timeRange}` : countText;

                        return (
                          <View key={tpl.id} style={{ position: "relative" }}>
                            <Pressable
                              onPress={() => {
                                if (openMenu) {
                                  setOpenMenu(null);
                                  return;
                                }
                                openEditTemplateScreen(tpl);
                              }}
                              accessibilityRole="button"
                              accessibilityLabel={tpl.name}
                              style={({ pressed }) => ({
                                paddingVertical: 14,
                                paddingLeft: 14,
                                paddingRight: 14,
                                borderRadius: 18,
                                borderWidth: 1.5,
                                borderColor: "#E5E7EB",
                                backgroundColor: "#FFFFFF",
                                opacity: pressed ? 0.85 : 1,
                              })}
                            >
                              <View style={{ paddingRight: 36 }}>
                                <Text
                                  numberOfLines={1}
                                  style={{
                                    fontFamily: Pixelify.bold,
                                    fontSize: 15.5,
                                    color: "#111827",
                                  }}
                                >
                                  {tpl.name}
                                </Text>
                                <Text
                                  numberOfLines={1}
                                  style={{
                                    fontFamily: Pixelify.regular,
                                    fontSize: 12,
                                    color: "#6B7280",
                                    marginTop: 4,
                                  }}
                                >
                                  {summary}
                                </Text>
                              </View>

                              {/* Bottom row: overlapping goal-type icon chips + bottom-right Apply button */}
                              <View
                                style={{
                                  marginTop: 10,
                                  flexDirection: "row",
                                  alignItems: "center",
                                  justifyContent: "space-between",
                                  gap: 8,
                                }}
                              >
                                <View style={{ flexDirection: "row", flexShrink: 1 }}>
                                  {tpl.goals.slice(0, 6).map((g, gi) => {
                                    const gIcon = getGoalType(g.themeKey)?.icon ?? UNTYPED_ICON;
                                    const gBadge = goalTypeBadgeStyle(g.themeKey);
                                    return (
                                      <View
                                        key={g.id}
                                        style={{
                                          marginLeft: gi === 0 ? 0 : -6,
                                          borderWidth: 2,
                                          borderColor: "#FFFFFF",
                                          borderRadius: 11,
                                        }}
                                      >
                                        <View
                                          style={{
                                            width: 26,
                                            height: 26,
                                            borderRadius: 8,
                                            backgroundColor: gBadge.bg,
                                            alignItems: "center",
                                            justifyContent: "center",
                                          }}
                                        >
                                          <Ionicons name={gIcon} size={13} color={gBadge.fg} />
                                        </View>
                                      </View>
                                    );
                                  })}
                                </View>

                                {applyDay ? (
                                  <Pressable
                                    onPress={() => handleApply(tpl)}
                                    hitSlop={6}
                                    accessibilityRole="button"
                                    accessibilityLabel={`${t("schedule.templates.applyButton")} ${tpl.name}`}
                                    style={({ pressed }) => ({
                                      height: 30,
                                      paddingHorizontal: 13,
                                      borderRadius: 10,
                                      backgroundColor: pressed ? GREEN_DARK : GREEN,
                                      alignItems: "center",
                                      justifyContent: "center",
                                    })}
                                  >
                                    <Text
                                      style={{
                                        fontFamily: Pixelify.bold,
                                        fontSize: 12.5,
                                        color: "#FFFFFF",
                                      }}
                                    >
                                      {t("schedule.templates.applyButton")}
                                    </Text>
                                  </Pressable>
                                ) : null}
                              </View>
                            </Pressable>

                            {/* Top-right ⋯ overflow button */}
                            <View
                              ref={(node) => {
                                menuBtnRefs.current[tpl.id] = node;
                              }}
                              collapsable={false}
                              style={{
                                position: "absolute",
                                right: 10,
                                top: 12,
                              }}
                            >
                              <Pressable
                                onPress={() => toggleTemplateMenu(tpl)}
                                hitSlop={6}
                                accessibilityRole="button"
                                accessibilityLabel={t("schedule.templates.moreOptions", {
                                  name: tpl.name,
                                })}
                                style={({ pressed }) => ({
                                  width: 32,
                                  height: 32,
                                  borderRadius: 10,
                                  backgroundColor: menuOpen ? "#F3F4F6" : "transparent",
                                  alignItems: "center",
                                  justifyContent: "center",
                                  opacity: pressed ? 0.7 : 1,
                                })}
                              >
                                <Ionicons name="ellipsis-horizontal" size={18} color="#6B7280" />
                              </Pressable>
                            </View>
                          </View>
                        );
                      })
                    )}
                  </ScrollView>

                  {/* Bottom side-by-side New template + Save this day */}
                  <View style={{ marginTop: 10, flexDirection: "row", gap: 10 }}>
                    <Pressable
                      onPress={openNewTemplateScreen}
                      accessibilityRole="button"
                      style={({ pressed }) => ({
                        flex: 1,
                        height: 52,
                        borderRadius: 16,
                        borderWidth: 2,
                        borderColor: "#E5E7EB",
                        backgroundColor: pressed ? "#F9FAFB" : "#FFFFFF",
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: 6,
                      })}
                    >
                      <Ionicons name="add" size={17} color="#111827" />
                      <Text style={{ fontFamily: Pixelify.bold, fontSize: 14, color: "#111827" }}>
                        {t("schedule.templates.newButton")}
                      </Text>
                    </Pressable>

                    {dayGoals.length > 0 ? (
                      <Pressable
                        onPress={openSaveDayScreen}
                        accessibilityRole="button"
                        style={({ pressed }) => ({
                          flex: 1,
                          height: 52,
                          borderRadius: 16,
                          borderWidth: 2,
                          borderColor: "#BBF7D0",
                          backgroundColor: pressed ? "#DCFCE7" : "#F0FDF4",
                          flexDirection: "row",
                          alignItems: "center",
                          justifyContent: "center",
                          gap: 6,
                        })}
                      >
                        <Ionicons name="bookmark-outline" size={16} color={GREEN_DARK} />
                        <Text
                          style={{ fontFamily: Pixelify.bold, fontSize: 14, color: GREEN_DARK }}
                        >
                          {t("schedule.templates.saveThisDay")}
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                </>
              )}
            </Animated.View>

            {/* Floating Rename / Edit goals / Delete popover rendered above ScrollView so it never clips */}
            {openMenu ? (
              <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
                <Pressable
                  style={StyleSheet.absoluteFill}
                  onPress={() => setOpenMenu(null)}
                  accessibilityLabel={t("common.cancel")}
                />
                <View
                  style={{
                    position: "absolute",
                    top: openMenu.top,
                    right: openMenu.right,
                    width: 164,
                    backgroundColor: "#FFFFFF",
                    borderRadius: 14,
                    borderWidth: 1,
                    borderColor: "#EEEEEE",
                    overflow: "hidden",
                    shadowColor: "#111827",
                    shadowOffset: { width: 0, height: 10 },
                    shadowOpacity: 0.2,
                    shadowRadius: 20,
                    elevation: 20,
                  }}
                >
                  <Pressable
                    onPress={() => {
                      const target = openMenu.tpl;
                      setOpenMenu(null);
                      setRenaming({ id: target.id, name: target.name });
                    }}
                    style={({ pressed }) => ({
                      height: 40,
                      paddingHorizontal: 14,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 10,
                      backgroundColor: pressed ? "#F9FAFB" : "#FFFFFF",
                    })}
                  >
                    <Ionicons name="pencil-outline" size={15} color="#111827" />
                    <Text
                      style={{
                        fontFamily: Pixelify.medium,
                        fontSize: 13.5,
                        color: "#111827",
                      }}
                    >
                      {t("schedule.templates.menuRename")}
                    </Text>
                  </Pressable>

                  <Pressable
                    onPress={() => openEditTemplateScreen(openMenu.tpl)}
                    style={({ pressed }) => ({
                      height: 40,
                      paddingHorizontal: 14,
                      borderTopWidth: 1,
                      borderTopColor: "#F1F1F1",
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 10,
                      backgroundColor: pressed ? "#F9FAFB" : "#FFFFFF",
                    })}
                  >
                    <Ionicons name="layers-outline" size={15} color="#111827" />
                    <Text
                      style={{
                        fontFamily: Pixelify.medium,
                        fontSize: 13.5,
                        color: "#111827",
                      }}
                    >
                      {t("schedule.templates.menuEditGoals")}
                    </Text>
                  </Pressable>

                  <Pressable
                    onPress={() => confirmDeleteTemplate(openMenu.tpl, false)}
                    style={({ pressed }) => ({
                      height: 40,
                      paddingHorizontal: 14,
                      borderTopWidth: 1,
                      borderTopColor: "#F1F1F1",
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 10,
                      backgroundColor: pressed ? "#FEF2F2" : "#FFFFFF",
                    })}
                  >
                    <Ionicons name="trash-outline" size={15} color="#DC2626" />
                    <Text
                      style={{
                        fontFamily: Pixelify.medium,
                        fontSize: 13.5,
                        color: "#DC2626",
                      }}
                    >
                      {t("schedule.templates.deleteButton")}
                    </Text>
                  </Pressable>
                </View>
              </View>
            ) : null}

            {/* Quick Rename Modal Overlay (from ⋯ → Rename) */}
            {renaming ? (
              <View
                style={[
                  StyleSheet.absoluteFill,
                  {
                    backgroundColor: "rgba(17,24,39,0.45)",
                    alignItems: "center",
                    justifyContent: "center",
                    paddingHorizontal: 24,
                    paddingBottom: keyboardOverlap,
                  },
                ]}
              >
                <Pressable
                  style={StyleSheet.absoluteFill}
                  onPress={() => setRenaming(null)}
                />
                <View
                  style={{
                    width: "100%",
                    maxWidth: 360,
                    backgroundColor: "#FFFFFF",
                    borderRadius: 24,
                    padding: 20,
                    shadowColor: "#111827",
                    shadowOffset: { width: 0, height: 10 },
                    shadowOpacity: 0.2,
                    shadowRadius: 20,
                    elevation: 16,
                  }}
                >
                  <Text
                    style={{
                      fontFamily: Pixelify.bold,
                      fontSize: 18,
                      color: "#111827",
                      textAlign: "center",
                      marginBottom: 14,
                    }}
                  >
                    {t("schedule.templates.renameTitle")}
                  </Text>
                  <TextInput
                    value={renaming.name}
                    onChangeText={(name) =>
                      setRenaming((prev) => (prev ? { ...prev, name } : prev))
                    }
                    maxLength={MAX_TEMPLATE_NAME}
                    autoFocus
                    selectTextOnFocus
                    returnKeyType="done"
                    onSubmitEditing={handleCommitRename}
                    style={{
                      height: 48,
                      borderRadius: 14,
                      borderWidth: 2,
                      borderColor: GREEN,
                      backgroundColor: "#FFFFFF",
                      paddingHorizontal: 14,
                      fontFamily: Pixelify.semibold,
                      fontSize: 15.5,
                      color: "#111827",
                      marginBottom: 16,
                    }}
                  />
                  <View style={{ flexDirection: "row", gap: 10 }}>
                    <Pressable
                      onPress={() => setRenaming(null)}
                      style={({ pressed }) => ({
                        flex: 1,
                        height: 44,
                        borderRadius: 13,
                        backgroundColor: pressed ? "#E5E7EB" : "#F3F4F6",
                        alignItems: "center",
                        justifyContent: "center",
                      })}
                    >
                      <Text
                        style={{ fontFamily: Pixelify.semibold, fontSize: 14, color: "#374151" }}
                      >
                        {t("common.cancel")}
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={handleCommitRename}
                      disabled={renaming.name.trim().length === 0}
                      style={({ pressed }) => ({
                        flex: 1,
                        height: 44,
                        borderRadius: 13,
                        backgroundColor: pressed ? GREEN_DARK : GREEN,
                        opacity: renaming.name.trim().length > 0 ? 1 : 0.45,
                        alignItems: "center",
                        justifyContent: "center",
                      })}
                    >
                      <Text style={{ fontFamily: Pixelify.bold, fontSize: 14, color: "#FFFFFF" }}>
                        {t("schedule.templates.saveChanges")}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              </View>
            ) : null}

            <AppAlertHost />
          </View>
        )}
      </Modal>

      <AddScheduleModal
        visible={goalEditor != null}
        onClose={() => setGoalEditor(null)}
        onSave={handleGoalSaved}
        onDelete={goalEditor?.index != null ? handleGoalDeleted : undefined}
        userLocation={userLocation}
        today={today}
        defaultDay={today}
        editing={goalEditor?.draft ?? null}
        templateMode
      />
    </>
  );
}
