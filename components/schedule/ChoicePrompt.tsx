import { Ionicons } from "@expo/vector-icons";
import { Canvas, Path, Skia } from "@shopify/react-native-skia";
import { Pressable, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { Pixelify } from "@/constants/fonts";
import { LUA_GREEN } from "@/constants/mapAssets";

const CHECK_PATH = (() => {
  const p = Skia.Path.Make();
  p.moveTo(5.5, 15);
  p.quadTo(8.5, 18.2, 11.5, 20.5);
  p.quadTo(16.2, 14.5, 22.5, 8.5);
  return p;
})();

const DANGER = "#dc2626";
const PLUS_GOLD = "#d97706";
const PLUS_GOLD_BG = "#fef3c7";
const PLUS_GOLD_BORDER = "#e2b324";

export type ChoiceTone = "primary" | "danger" | "neutral";

export type PromptChoice = {
  label: string;
  /** A short line under the label, e.g. which days it affects. */
  detail?: string;
  tone: ChoiceTone;
  onPress: () => void;
};

type ChoicePromptProps = {
  icon: keyof typeof Ionicons.glyphMap;
  /** Tints the icon: green for changes, red for removing, gold for Luarly+ upsells. */
  tone: "primary" | "danger" | "plus";
  title: string;
  message: string;
  choices: PromptChoice[];
  onCancel: () => void;
  /** The quiet button under the choices; defaults to Cancel, null hides it. */
  cancelLabel?: string | null;
};

const TONES: Record<ChoiceTone, { bg: string; border: string; text: string; detail: string }> = {
  primary: { bg: LUA_GREEN, border: LUA_GREEN, text: "#ffffff", detail: "rgba(255,255,255,0.85)" },
  danger: { bg: DANGER, border: DANGER, text: "#ffffff", detail: "rgba(255,255,255,0.85)" },
  neutral: { bg: "#ffffff", border: "#e5e5e5", text: "#171717", detail: "#737373" },
};

/**
 * The app's own question card (in place of a system alert): an icon, a
 * title and message, a stack of choices and Cancel. Fills its parent, so
 * draw it over a sheet or inside a transparent Modal.
 */
export function ChoicePrompt({ icon, tone, title, message, choices, onCancel, cancelLabel }: ChoicePromptProps) {
  const { t } = useTranslation();
  const accent = tone === "danger" ? DANGER : tone === "plus" ? PLUS_GOLD : LUA_GREEN;
  const badgeBg = tone === "plus" ? PLUS_GOLD_BG : `${accent}29`;
  const badgeBorder = tone === "plus" ? PLUS_GOLD_BORDER : `${accent}b3`;
  const cancelText = cancelLabel === undefined ? t("common.cancel") : cancelLabel;
  const resolvedIcon =
    icon === "checkmark-circle" || icon === "checkmark-circle-outline" ? "checkmark" : icon;

  return (
    <View className="absolute inset-0 items-center justify-center bg-black/45 px-5">
      <Pressable className="absolute inset-0" onPress={onCancel} accessibilityLabel={cancelText ?? t("common.cancel")} />
      <View
        className={`w-full max-w-[400px] rounded-3xl bg-white px-5 pt-6 ${cancelText ? "pb-3" : "pb-5"}`}
        style={{
          shadowColor: "#000",
          shadowOffset: { width: 0, height: 8 },
          shadowOpacity: 0.18,
          shadowRadius: 20,
          elevation: 12,
        }}
        accessibilityViewIsModal
      >
        <View
          className="mb-3 size-14 items-center justify-center self-center rounded-full"
          style={{ backgroundColor: badgeBg, borderWidth: 2, borderColor: badgeBorder }}
        >
          {resolvedIcon === "checkmark" ? (
            <Canvas style={{ width: 28, height: 28 }} pointerEvents="none">
              <Path
                path={CHECK_PATH}
                color={`${accent}b3`}
                style="stroke"
                strokeWidth={4.2}
                strokeCap="round"
                strokeJoin="round"
              />
            </Canvas>
          ) : (
            <Ionicons name={resolvedIcon} size={24} color={accent} />
          )}
        </View>
        <Text
          className={`${message ? "mb-1.5" : "mb-5"} text-center text-neutral-900`}
          style={{ fontFamily: Pixelify.bold, fontSize: 18 }}
          accessibilityRole="header"
        >
          {title}
        </Text>
        {message ? (
          <Text
            className="mb-5 text-center text-neutral-500"
            style={{ fontFamily: Pixelify.regular, fontSize: 13, lineHeight: 18 }}
          >
            {message}
          </Text>
        ) : null}

        <View style={{ gap: 10 }}>
          {choices.map((choice) => {
            const look = TONES[choice.tone];
            return (
              <Pressable
                key={choice.label}
                onPress={choice.onPress}
                accessibilityRole="button"
                accessibilityHint={choice.detail}
                className="items-center rounded-xl border px-4 py-3 active:opacity-85"
                style={{ backgroundColor: look.bg, borderColor: look.border }}
              >
                <Text style={{ fontFamily: Pixelify.bold, fontSize: 14, color: look.text }}>{choice.label}</Text>
                {choice.detail ? (
                  <Text className="mt-0.5" style={{ fontFamily: Pixelify.regular, fontSize: 11, color: look.detail }}>
                    {choice.detail}
                  </Text>
                ) : null}
              </Pressable>
            );
          })}
        </View>

        {cancelText ? (
          <Pressable onPress={onCancel} accessibilityRole="button" className="mt-1 items-center py-3 active:opacity-70">
            <Text className="text-neutral-500" style={{ fontFamily: Pixelify.semibold, fontSize: 14 }}>
              {cancelText}
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}
