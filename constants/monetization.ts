/**
 * Whether this build sells anything (Luarly+ and the Costume Shop).
 *
 * Only `EXPO_PUBLIC_MONETIZATION_ENABLED="1"` turns billing on. Anything else,
 * including leaving it unset, builds the 100%-free app: RevenueCat never starts,
 * every purchase screen and upgrade button is hidden, everyone gets the Free tier,
 * and limit prompts become plain notices. Costumes someone already owns stay
 * wearable. Defaulting to off means a build can't start selling by accident.
 *
 * It's inlined at build time, so changing it needs a new build.
 */
export const MONETIZATION_ENABLED = process.env.EXPO_PUBLIC_MONETIZATION_ENABLED === "1";
