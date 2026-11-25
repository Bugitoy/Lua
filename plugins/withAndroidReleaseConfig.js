const { withAndroidManifest, withGradleProperties } = require("expo/config-plugins");

const RELEASE_GRADLE_PROPERTIES = [
  { key: "android.enableMinifyInReleaseBuilds", value: "true" },
  { key: "android.enableShrinkResourcesInReleaseBuilds", value: "true" },
];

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
 * 2. Strips dev-only permissions (SYSTEM_ALERT_WINDOW) and stale metadata from the main manifest.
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

  return config;
}

module.exports = withAndroidReleaseConfig;
