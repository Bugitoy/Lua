const fs = require("fs");
const path = require("path");
const {
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
  withGradleProperties,
  withMainApplication,
} = require("expo/config-plugins");

const CRONET_DEPENDENCY = 'implementation("com.google.android.gms:play-services-cronet:18.1.1")';
const CRONET_MARKER = "CronetProviderInstaller.installProvider";
const CRONET_IMPORTS = [
  "import android.util.Log",
  "import com.google.android.gms.net.CronetProviderInstaller",
  "import org.chromium.net.CronetEngine",
  "import java.net.URL",
];
const CRONET_INIT_SNIPPET = `    // Route HTTPS Java HttpURLConnection calls (used by Google Maps SDK's fallback networking)
    // through Play Services' native Cronet stack so Happy Eyeballs falls back to IPv4
    // on campus/eduroam Wi-Fi networks with broken IPv6 routes. Leave cleartext HTTP on the
    // default handler so local Metro dev-server requests (http://localhost:8081) are not
    // subject to Cronet's per-host socket pool.
    CronetProviderInstaller.installProvider(this).addOnSuccessListener {
      try {
        val engine = CronetEngine.Builder(this)
          .enableHttp2(true)
          .enableQuic(true)
          .build()
        val cronetFactory = engine.createURLStreamHandlerFactory()
        URL.setURLStreamHandlerFactory { protocol ->
          if ("https".equals(protocol, ignoreCase = true)) {
            cronetFactory.createURLStreamHandler(protocol)
          } else {
            null
          }
        }
      } catch (e: Throwable) {
        Log.w("LuarlyCronet", "Skipped Cronet URLStreamHandlerFactory: \${e.message}")
      }
    }`;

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
-keep class org.chromium.net.** { *; }
-dontwarn org.chromium.net.**
-keep class com.google.android.gms.net.** { *; }
-dontwarn com.google.android.gms.net.**
`;

const RESOURCE_KEEP_XML = `<?xml version="1.0" encoding="utf-8"?>
<resources xmlns:tools="http://schemas.android.com/tools"
    tools:keep="@drawable/common_google_play_services_*,@drawable/quantum_ic_*,@drawable/maps_*,@drawable/assets_*,@layout/common_google_play_services_*,@id/common_google_play_services_*,@raw/*" />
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
 * 2. Preserves react-native-maps, Play Services Maps, and Cronet classes/resources from R8 stripping.
 * 3. Adds Play Services Cronet & routes HttpURLConnection through it for Happy Eyeballs IPv4 fallback
 *    on dual-stack networks with blackholed IPv6 (e.g. university eduroam Wi-Fi).
 * 4. Strips dev-only permissions (SYSTEM_ALERT_WINDOW) and stale metadata from the main manifest.
 */
function withAndroidReleaseConfig(config) {
  config = withAppBuildGradle(config, (cfg) => {
    if (!cfg.modResults.contents.includes("play-services-cronet")) {
      cfg.modResults.contents = cfg.modResults.contents.replace(
        'implementation("com.facebook.react:react-android")',
        `implementation("com.facebook.react:react-android")\n    ${CRONET_DEPENDENCY}`,
      );
    }
    return cfg;
  });

  config = withMainApplication(config, (cfg) => {
    let contents = cfg.modResults.contents;
    for (const imp of CRONET_IMPORTS) {
      if (!contents.includes(imp)) {
        contents = contents.replace(
          "import expo.modules.ReactNativeHostWrapper",
          `import expo.modules.ReactNativeHostWrapper\n${imp}`,
        );
      }
    }
    if (!contents.includes(CRONET_MARKER)) {
      contents = contents.replace(
        /(\s*override fun onCreate\(\) \{\r?\n\s*super\.onCreate\(\))/,
        `$1\n${CRONET_INIT_SNIPPET}`,
      );
    }
    cfg.modResults.contents = contents;
    return cfg;
  });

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

      // Preserve react-native-maps, Play Services Maps, and Cronet classes under R8.
      const proguardPath = path.join(appDir, "proguard-rules.pro");
      if (fs.existsSync(proguardPath)) {
        const current = fs.readFileSync(proguardPath, "utf8");
        const markerIdx = current.indexOf(PROGUARD_MARKER);
        const base = (markerIdx >= 0 ? current.slice(0, markerIdx) : current).trimEnd();
        fs.writeFileSync(proguardPath, `${base}\n${PROGUARD_EXTRA_RULES}`, "utf8");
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
