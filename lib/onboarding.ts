import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSyncExternalStore } from "react";

/**
 * Tracks whether the user has completed the first-launch onboarding & prominent
 * permission disclosure, plus an in-memory replay flag (so Profile can re-open
 * the full animated splash + 3-slide tutorial anytime) and a session-scoped
 * permission deferral flag (so tapping "Not now" on the disclosure slide never
 * triggers surprise OS permission popups immediately afterward).
 */
export const ONBOARDING_COMPLETED_KEY = "onboardingCompletedV1";

export type OnboardingSnapshot = {
  loaded: boolean;
  completed: boolean;
  replaying: boolean;
};

let snapshot: OnboardingSnapshot = {
  loaded: false,
  completed: false,
  replaying: false,
};

let loadPromise: Promise<boolean> | null = null;
let permissionPromptDeferred = false;

const listeners = new Set<() => void>();

function notify(): void {
  listeners.forEach((l) => l());
}

function setSnapshot(next: OnboardingSnapshot): void {
  snapshot = next;
  notify();
}

/** Reads the persisted onboarding completion flag once at startup. */
export function loadOnboardingState(): Promise<boolean> {
  if (snapshot.loaded) return Promise.resolve(snapshot.completed);
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    let completed = false;
    try {
      const stored = await AsyncStorage.getItem(ONBOARDING_COMPLETED_KEY);
      completed = stored === "true";
    } catch {
      completed = false;
    }
    setSnapshot({
      loaded: true,
      completed,
      replaying: snapshot.replaying,
    });
    return completed;
  })();

  return loadPromise;
}

/** Marks onboarding complete and closes any active replay. */
export async function completeOnboarding(): Promise<void> {
  setSnapshot({
    loaded: true,
    completed: true,
    replaying: false,
  });
  try {
    await AsyncStorage.setItem(ONBOARDING_COMPLETED_KEY, "true");
  } catch {
    // Keep the in-memory completion so the user can still enter the app.
  }
}

/** Re-opens the animated splash & onboarding flow from Profile / Settings. */
export function startOnboardingReplay(): void {
  setSnapshot({
    loaded: true,
    completed: snapshot.completed,
    replaying: true,
  });
}

/** Closes replay mode without altering the persisted completion flag. */
export function stopOnboardingReplay(): void {
  if (!snapshot.replaying) return;
  setSnapshot({
    loaded: snapshot.loaded,
    completed: snapshot.completed,
    replaying: false,
  });
}

/**
 * When the user taps "Not now" on the disclosure slide, defer automatic OS
 * permission prompts for the rest of this launch so Google Play's opt-out
 * path is respected cleanly.
 */
export function setPermissionPromptDeferred(deferred: boolean): void {
  permissionPromptDeferred = deferred;
}

export function isPermissionPromptDeferred(): boolean {
  return permissionPromptDeferred;
}

export function isOnboardingCompleted(): boolean {
  return snapshot.completed;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  void loadOnboardingState();
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): OnboardingSnapshot {
  return snapshot;
}

export function useOnboardingState(): OnboardingSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot);
}
