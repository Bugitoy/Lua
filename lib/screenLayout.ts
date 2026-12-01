import { useWindowDimensions, type ViewStyle } from "react-native";

/**
 * Screen-size classes for phones vs tablets, using the Material breakpoints:
 * - compact:  under 600 dp (every phone): the layouts Luarly was designed for.
 * - medium:   600 to 839 dp (tablets in portrait, small foldables).
 * - expanded: 840 dp and up (tablets in landscape).
 *
 * Phones never change: everything here only kicks in from `medium` up.
 */
export type ScreenClass = "compact" | "medium" | "expanded";

export const MEDIUM_MIN_WIDTH = 600;
export const EXPANDED_MIN_WIDTH = 840;

/** Widest a single column of text, cards and settings should get. */
export const CONTENT_MAX_WIDTH = 720;
/** Widest a two-pane layout gets on landscape tablets. */
export const WIDE_MAX_WIDTH = 1120;
/** Widest a sheet or pop-up gets once it's shown as a centred dialog. */
export const DIALOG_MAX_WIDTH = 560;
/** Space kept between a tablet dialog and the screen edges. */
export const DIALOG_SCREEN_MARGIN = 24;
/**
 * Cards floating over a full-screen map on tablets (the Map tab, the place picker):
 * stacked as a left-hand panel this wide, this far from the left edge.
 */
export const MAP_PANEL_WIDTH = 440;
export const MAP_PANEL_LEFT = 12;

/**
 * Width of a sheet on screen: the full window on phones, the centred dialog on tablets.
 * For content that must size itself before the first layout (so it doesn't re-render
 * while the sheet animates in).
 */
export function sheetWidthFor(windowWidth: number): number {
  return screenClassFor(windowWidth) === "compact"
    ? windowWidth
    : Math.min(windowWidth - 2 * DIALOG_SCREEN_MARGIN, DIALOG_MAX_WIDTH);
}

export function screenClassFor(width: number): ScreenClass {
  if (width >= EXPANDED_MIN_WIDTH) return "expanded";
  if (width >= MEDIUM_MIN_WIDTH) return "medium";
  return "compact";
}

export type ScreenLayout = {
  screenClass: ScreenClass;
  /** True on tablets (medium or expanded). */
  isWide: boolean;
  /** True from 840 dp up, where side-by-side panes fit. */
  isExpanded: boolean;
  windowWidth: number;
  windowHeight: number;
  /** Width available to the screen's content. */
  contentAreaWidth: number;
  /**
   * Side padding that keeps content at `base` on phones and, on wider screens,
   * centres it in a column no wider than `maxWidth`.
   */
  gutter: (base?: number, maxWidth?: number) => number;
};

/** Size info for laying a screen out on phones and tablets. */
export function useScreenLayout(): ScreenLayout {
  const { width, height } = useWindowDimensions();
  const screenClass = screenClassFor(width);
  const isWide = screenClass !== "compact";
  const contentAreaWidth = width;

  return {
    screenClass,
    isWide,
    isExpanded: screenClass === "expanded",
    windowWidth: width,
    windowHeight: height,
    contentAreaWidth,
    gutter: (base = 20, maxWidth = CONTENT_MAX_WIDTH) =>
      Math.max(base, Math.round((contentAreaWidth - maxWidth) / 2)),
  };
}

/** Extra styles that turn a bottom sheet into a centred dialog on tablets. */
export type SheetFrame = {
  /** For the full-screen view holding the backdrop and the sheet. */
  container: ViewStyle | undefined;
  /** For the sheet itself. */
  sheet: ViewStyle | undefined;
};

const PHONE_SHEET_FRAME: SheetFrame = { container: undefined, sheet: undefined };
const WIDE_SHEET_FRAME: SheetFrame = {
  container: {
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: DIALOG_SCREEN_MARGIN,
    paddingVertical: 32,
  },
  sheet: {
    width: "100%",
    maxWidth: DIALOG_MAX_WIDTH,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
  },
};

/**
 * Phones keep their bottom sheets; on tablets the same sheet floats as a centred,
 * rounded dialog no wider than `DIALOG_MAX_WIDTH`.
 */
export function useSheetFrame(): SheetFrame {
  const { isWide } = useScreenLayout();
  return isWide ? WIDE_SHEET_FRAME : PHONE_SHEET_FRAME;
}
