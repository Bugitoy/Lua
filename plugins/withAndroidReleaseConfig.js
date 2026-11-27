const fs = require("fs");
const path = require("path");
const {
  withAndroidManifest,
  withDangerousMod,
  withGradleProperties,
} = require("expo/config-plugins");

const RELEASE_GRADLE_PROPERTIES = [
  { key: "android.enableMinifyInReleaseBuilds", value: "true" },
  { key: "android.enableShrinkResourcesInReleaseBuilds", value: "true" },
];

const PROGUARD_MARKER = "# Luarly release keep rules (react-native-maps & Google Play Services Maps)";
const PROGUARD_EXTRA_RULES = `
${PROGUARD_MARKER}
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod
-keep class com.rnmaps.maps.** { *; }
-dontwarn com.rnmaps.maps.**
-keep class com.google.android.gms.maps.** { *; }
-dontwarn com.google.android.gms.maps.**
-keep class com.google.android.gms.common.** { *; }
-dontwarn com.google.android.gms.common.**
-keep class com.google.maps.android.** { *; }
-dontwarn com.google.maps.android.**
`;

const RESOURCE_KEEP_XML = `<?xml version="1.0" encoding="utf-8"?>
<resources xmlns:tools="http://schemas.android.com/tools"
    tools:keep="@drawable/common_google_play_services_*,@drawable/quantum_ic_*,@drawable/maps_*,@layout/common_google_play_services_*,@id/common_google_play_services_*,@raw/*" />
`;

const REMOVED_MAIN_PERMISSIONS = new Set([
  // Kept in src/debug/AndroidManifest.xml for dev builds; never ship in release.
  "android.permission.SYSTEM_ALERT_WINDOW",
]);

const REMOVED_METADATA = new Set([
  "com.transistorsoft.locationmanager.license",
]);

/**
 * Configures production-ready Android release settings during `expo prebuild` / EAS Build:
 * 1. Enables R8 code shrinking and resource shrinking in release builds.
 * 2. Preserves react-native-maps & Play Services Maps classes/resources from R8 stripping.
 * 3. Strips dev-only permissions (SYSTEM_ALERT_WINDOW) and stale metadata from the main manifest.
 */
function withAndroidReleaseConfig(config) {
  config = withGradleProperties(config, (cfg) => {
    for (const { key, value } of RELEASE_GRADLE_PROPERTIES) {
      const existing = cfg.modResults.find(
        (item) => item.type === "property" && item.key === key,
      );
      if (existing) {
        existing.value = value;
      } else {
        cfg.modResults.push({ type: "property", key, value });
      }
    }
    return cfg;
  });

  config = withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;

    if (Array.isArray(manifest["uses-permission"])) {
      manifest["uses-permission"] = manifest["uses-permission"].filter(
        (perm) => !REMOVED_MAIN_PERMISSIONS.has(perm?.$?.["android:name"]),
      );
    }

    const app = manifest.application?.[0];
    if (app && Array.isArray(app["meta-data"])) {
      app["meta-data"] = app["meta-data"].filter(
        (meta) => !REMOVED_METADATA.has(meta?.$?.["android:name"]),
      );
    }

    return cfg;
  });

  config = withDangerousMod(config, [
    "android",
    (cfg) => {
      const appDir = path.join(cfg.modRequest.platformProjectRoot, "app");

      // Preserve react-native-maps and Google Play Services Maps classes under R8.
      const proguardPath = path.join(appDir, "proguard-rules.pro");
      if (fs.existsSync(proguardPath)) {
        const current = fs.readFileSync(proguardPath, "utf8");
        if (!current.includes(PROGUARD_MARKER)) {
          fs.writeFileSync(proguardPath, `${current.trimEnd()}\n${PROGUARD_EXTRA_RULES}`, "utf8");
        }
      }

      // Preserve dynamically referenced Google Play Services resources under shrinkResources.
      const rawDir = path.join(appDir, "src", "main", "res", "raw");
      fs.mkdirSync(rawDir, { recursive: true });
      fs.writeFileSync(path.join(rawDir, "keep.xml"), RESOURCE_KEEP_XML, "utf8");

      return cfg;
    },
  ]);

  return config;
}

module.exports = withAndroidReleaseConfig;
