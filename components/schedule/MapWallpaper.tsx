import { Image, StyleSheet, useWindowDimensions, View } from "react-native";

const MAP_ART = require("@/assets/images/map.png");

/** The page grey the map fades into; the same neutral-100 the screens use. */
const FADE_COLOR = "#f5f5f5";
/** How much of the page grey covers the map: enough to keep text readable and soften the art's upscaling. */
const FADE_OPACITY = 0.82;

/**
 * A faded street map behind a whole screen, as a wallpaper. It's a still
 * picture, not a live map, so it costs nothing while the screen scrolls.
 * Render it first inside the screen's root view; it doesn't take touches.
 */
export function MapWallpaper() {
  // Sized to the window explicitly: stretching to the parent left the picture
  // at its own proportions on Android, ending partway down the screen.
  const { width, height } = useWindowDimensions();
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Image
        source={MAP_ART}
        resizeMode="cover"
        fadeDuration={0}
        style={{ position: "absolute", top: 0, left: 0, width, height }}
      />
      <View style={[StyleSheet.absoluteFill, { backgroundColor: FADE_COLOR, opacity: FADE_OPACITY }]} />
    </View>
  );
}
