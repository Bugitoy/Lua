import { useEffect } from "react";

import { useNudgeOpensSchedule } from "@/lib/goalNotifications";
import { dismissCheckInPrompt, useCheckInPrompts } from "@/lib/goalVisits";
import { useScheduledItems, useScheduleLoaded } from "@/lib/scheduleStore";

/**
 * Keeps goal check-ins in step with the app; it draws nothing. There's no
 * in-app check-in card: someone using Lua can tick goals off on the Schedule
 * without being asked, so check-ins only go out as notifications while Lua is
 * in the background or closed (see `goalNotifications`).
 *
 * - Drops a check-in once every goal it asks about is ticked off (or removed),
 *   which also clears its notification.
 * - Opens the Schedule when the evening reminder notification is tapped.
 *
 * Mount once at the root, after the navigator.
 */
export function GoalCheckInSync() {
  useNudgeOpensSchedule();
  const prompts = useCheckInPrompts();
  const items = useScheduledItems();
  const scheduleLoaded = useScheduleLoaded();

  useEffect(() => {
    if (!scheduleLoaded) return;
    const open = new Set(items.filter((item) => !item.completed).map((item) => item.id));
    for (const prompt of prompts) {
      if (!prompt.goalIds.some((id) => open.has(id))) dismissCheckInPrompt(prompt.id);
    }
  }, [items, prompts, scheduleLoaded]);

  return null;
}
