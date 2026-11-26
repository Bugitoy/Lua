// Expo loads .env automatically; use EXPO_PUBLIC_GOOGLE_MAPS_API_KEY for Maps SDK on Android.
const fs = require("fs");
const path = require("path");

const appJson = JSON.parse(fs.readFileSync(path.join(__dirname, "app.json"), "utf8"));
const androidPackage = appJson.expo.android.package;

// The invite site (see web/), e.g. "lua-friends.vercel.app". With it set,
// Android opens https://<host>/friend/… links straight in Luarly; the site's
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
// Only attach it when its client matches `android.package` so renaming the package
// doesn't break builds while waiting for the refreshed Firebase config.
const googleServicesCandidate = (process.env.GOOGLE_SERVICES_JSON ?? "./google-services.json").trim();
const googleServicesFullPath = path.resolve(__dirname, googleServicesCandidate);
let googleServicesFile;
if (fs.existsSync(googleServicesFullPath)) {
  try {
    const parsed = JSON.parse(fs.readFileSync(googleServicesFullPath, "utf8"));
    const matchesPackage = Array.isArray(parsed.client)
      ? parsed.client.some(
          (c) => c?.client_info?.android_client_info?.package_name === androidPackage,
        )
      : false;
    if (matchesPackage) {
      googleServicesFile = googleServicesCandidate;
    } else {
      console.warn(
        `[app.config.js] Skipping ${googleServicesCandidate}: no Firebase client matches package "${androidPackage}". Download an updated google-services.json from Firebase Console to re-enable FCM.`,
      );
    }
  } catch {
    console.warn(`[app.config.js] Skipping ${googleServicesCandidate}: could not parse JSON.`);
  }
}

// Expo / EAS project ID used by `Notifications.getExpoPushTokenAsync`.
const easProjectId = (process.env.EXPO_PUBLIC_EAS_PROJECT_ID ?? "").trim();

// Sentry native plugin for uploading source maps & symbols on EAS builds.
// Activates automatically once SENTRY_ORG and SENTRY_PROJECT are configured.
const sentryOrg = (process.env.SENTRY_ORG ?? "").trim();
const sentryProject = (process.env.SENTRY_PROJECT ?? "").trim();
const sentryPlugins =
  sentryOrg && sentryProject
    ? [
        [
          "@sentry/react-native/expo",
          {
            url: "https://sentry.io/",
            organization: sentryOrg,
            project: sentryProject,
          },
        ],
      ]
    : [];

// Optional iOS reversed client ID URL scheme for native Google Sign-In on iOS.
const googleIosUrlScheme = (process.env.EXPO_PUBLIC_GOOGLE_IOS_URL_SCHEME ?? "").trim();
const googleSignInPlugins = googleIosUrlScheme
  ? [["@react-native-google-signin/google-signin", { iosUrlScheme: googleIosUrlScheme }]]
  : [];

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
    plugins: [
      ...appJson.expo.plugins,
      "./plugins/withAndroidReleaseConfig",
      ...sentryPlugins,
      ...googleSignInPlugins,
    ],
  },
};
