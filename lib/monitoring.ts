import * as Sentry from "@sentry/react-native";
import type { ComponentType } from "react";

const DSN = (process.env.EXPO_PUBLIC_SENTRY_DSN ?? "").trim();
const FORCE_DEV = process.env.EXPO_PUBLIC_SENTRY_DEBUG === "1";

let initialized = false;

/**
 * Initializes Sentry crash monitoring when `EXPO_PUBLIC_SENTRY_DSN` is configured.
 * Disabled in local dev unless `EXPO_PUBLIC_SENTRY_DEBUG=1` so development noise
 * does not burn quota. Never sends PII by default.
 */
export function initMonitoring(): void {
  if (initialized || !DSN) return;
  initialized = true;

  Sentry.init({
    dsn: DSN,
    enabled: !__DEV__ || FORCE_DEV,
    environment: __DEV__ ? "development" : "production",
    sendDefaultPii: false,
    tracesSampleRate: 0.1,
    enableNativeFramesTracking: true,
  });
}

/** Tags crashes with an anonymous user UUID (never email or username) for impact counting. */
export function setMonitoringUser(userId: string | null): void {
  if (!initialized) return;
  Sentry.setUser(userId ? { id: userId } : null);
}

/** Manually report a caught error with optional non-PII context. */
export function captureException(error: unknown, context?: Record<string, unknown>): void {
  if (!initialized) return;
  if (context) {
    Sentry.captureException(error, { extra: context });
  } else {
    Sentry.captureException(error);
  }
}

/** Wraps the root Expo Router layout component with Sentry's touch/error boundary when active. */
export function wrapRootComponent<P extends Record<string, unknown>>(
  Component: ComponentType<P>,
): ComponentType<P> {
  return initialized ? Sentry.wrap(Component) : Component;
}
