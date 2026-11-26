import * as Location from "expo-location";

import { isPermissionPromptDeferred } from "@/lib/onboarding";

let prompt: Promise<boolean> | null = null;

/**
 * On Android, requesting opens the system permission screen even when access
 * is already granted, which briefly sends Lua to the background. Screen-gated
 * GPS and compass watchers restart on return, so check first and only ever
 * prompt once per launch to avoid a request loop.
 *
 * Pass `{ force: true }` when triggered directly from an explicit user action
 * (such as the onboarding disclosure button) so any prior deferral is cleared.
 */
export async function ensureForegroundLocationPermission(options?: {
  force?: boolean;
}): Promise<boolean> {
  const current = await Location.getForegroundPermissionsAsync();
  if (current.granted) return true;
  if (!options?.force && isPermissionPromptDeferred()) return false;
  prompt ??= Location.requestForegroundPermissionsAsync().then(
    (response) => response.granted,
    () => false,
  );
  const granted = await prompt;
  if (!granted && options?.force) {
    // Allow a later explicit retry if the user re-opens disclosure/settings.
    prompt = null;
  }
  return granted;
}
