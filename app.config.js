// Expo loads .env automatically; use EXPO_PUBLIC_GOOGLE_MAPS_API_KEY for Maps SDK on Android.
const fs = require("fs");
const path = require("path");

const appJson = JSON.parse(fs.readFileSync(path.join(__dirname, "app.json"), "utf8"));

// The invite site (see web/), e.g. "lua-friends.vercel.app". With it set,
// Android opens https://<host>/friend/… links straight in Lua; the site's
// .well-known/assetlinks.json is what lets Android verify that.
const inviteHost = (process.env.EXPO_PUBLIC_INVITE_HOST ?? "").trim();
const inviteIntentFilters = inviteHost
  ? [
      {
        action: "VIEW",
        autoVerify: true,
        data: [{ scheme: "https", host: inviteHost, pathPrefix: "/friend" }],
        category: ["BROWSABLE", "DEFAULT"],
      },
    ]
  : [];

// Firebase Android push config: drop google-services.json in the repo root (or
// point GOOGLE_SERVICES_JSON at it) before running `expo prebuild` / `expo run:android`.
const googleServicesCandidate = (process.env.GOOGLE_SERVICES_JSON ?? "./google-services.json").trim();
const googleServicesFile = fs.existsSync(path.resolve(__dirname, googleServicesCandidate))
  ? googleServicesCandidate
  : undefined;

// Expo / EAS project ID used by `Notifications.getExpoPushTokenAsync`.
const easProjectId = (process.env.EXPO_PUBLIC_EAS_PROJECT_ID ?? "").trim();

/** @type {import('expo/config').ExpoConfig} */
module.exports = {
  expo: {
    ...appJson.expo,
    extra: {
      ...(appJson.expo.extra ?? {}),
      ...(easProjectId ? { eas: { projectId: easProjectId } } : {}),
    },
    android: {
      ...appJson.expo.android,
      ...(googleServicesFile ? { googleServicesFile } : {}),
      intentFilters: [...(appJson.expo.android.intentFilters ?? []), ...inviteIntentFilters],
      config: {
        googleMaps: {
          apiKey: process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY ?? "",
        },
      },
    },
    plugins: [...appJson.expo.plugins],
  },
};
