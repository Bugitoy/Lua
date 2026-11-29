import type { ScheduleIconName } from "@/components/schedule/scheduleTypes";
import { historyUsesType, setHistoryGoalType } from "@/lib/dayHistory";
import { clearPlansGoalType } from "@/lib/goalPlans";
import { dropGoalType, setGoalType, typeSnapshot } from "@/lib/goalTypes";
import { clearScheduleGoalType } from "@/lib/scheduleStore";
import { clearTemplatesGoalType } from "@/lib/scheduleTemplates";

/**
 * Editing and deleting a goal type everywhere it's used.
 *
 * Today's goals and planned goals always follow: an edit changes the name
 * and icon they show (they point to the type by id), and a delete leaves
 * them with no type. Past days follow only when the user chose to; otherwise
 * they keep the type as it was on that day.
 */

export { historyUsesType };

/** Renames a type or changes its icon. Returns false for Work or an unknown type. */
export function editGoalType(
  id: string,
  changes: { name: string; icon: ScheduleIconName },
  { applyToPast }: { applyToPast: boolean },
): boolean {
  // Past goals recorded before types were saved per day would otherwise follow the edit.
  if (!applyToPast) setHistoryGoalType(id, typeSnapshot(id), { onlyMissing: true });
  if (!setGoalType(id, changes)) return false;
  if (applyToPast) setHistoryGoalType(id, typeSnapshot(id));
  return true;
}

/** Deletes a type. Returns false for Work or an unknown type. */
export function deleteGoalType(id: string, { applyToPast }: { applyToPast: boolean }): boolean {
  const before = typeSnapshot(id);
  if (!dropGoalType(id)) return false;
  clearScheduleGoalType(id);
  clearPlansGoalType(id);
  clearTemplatesGoalType(id);
  // Either take the type off past goals, or pin them to it as it was.
  setHistoryGoalType(id, applyToPast ? null : before, { onlyMissing: !applyToPast });
  return true;
}
