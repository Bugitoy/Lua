import { Ionicons } from "@expo/vector-icons";
import { Pressable, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { METRIC_KEYS, METRICS, type MetricKey } from "@/components/stats/calendarMetrics";
import { DropdownMenu, type DropdownOption } from "@/components/stats/DropdownMenu";
import { Pixelify } from "@/constants/fonts";

type MetricButtonsProps = {
  value: MetricKey;
  onChange: (key: MetricKey) => void;
  /** The time button's label and icon while it shows another goal type's time. */
  workLabel?: string;
  workIcon?: keyof typeof Ionicons.glyphMap;
  /** The goal types the time button can show; tapping it again once it's selected opens them. */
  timeTypes: DropdownOption<string>[];
  timeType: string;
  onTimeTypeChange: (typeId: string) => void;
};

/**
 * Goals / Distance / Work / Steps, sharing one row. Tapping a button picks
 * that metric; tapping the selected Work (time) button again opens a menu of
 * goal types, so it can show Meal time, Social time and so on.
 */
export function MetricButtons({
  value,
  onChange,
  workLabel,
  workIcon,
  timeTypes,
  timeType,
  onTimeTypeChange,
}: MetricButtonsProps) {
  const { t } = useTranslation();
  return (
    <View className="mb-3 flex-row gap-1">
      {METRIC_KEYS.map((key) => {
        const icon = key === "work" && workIcon ? workIcon : METRICS[key].icon;
        const label = key === "work" && workLabel ? workLabel : t(METRICS[key].labelKey);
        const active = key === value;

        // The selected time button opens the type menu instead of re-selecting itself.
        if (key === "work" && active) {
          return (
            <View key={key} className="min-w-0 flex-1">
              <DropdownMenu
                value={timeType}
                options={timeTypes}
                onChange={onTimeTypeChange}
                accessibilityLabel={t("stats.time.choose")}
                renderTrigger={(open) => (
                  <ButtonFace metric={key} icon={icon} label={label} active chevron={open ? "chevron-up" : "chevron-down"} />
                )}
              />
            </View>
          );
        }
        return (
          <Pressable
            key={key}
            onPress={() => onChange(key)}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            className="min-w-0 flex-1"
          >
            <ButtonFace metric={key} icon={icon} label={label} active={active} />
          </Pressable>
        );
      })}
    </View>
  );
}

/** How a metric button looks; outlined in the metric's colour when selected. */
function ButtonFace({
  metric,
  icon,
  label,
  active,
  chevron,
}: {
  metric: MetricKey;
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  active: boolean;
  /** Shown on the selected time button, which opens the type menu. */
  chevron?: "chevron-down" | "chevron-up";
}) {
  const { accent } = METRICS[metric];
  const color = active ? accent : "#9ca3af";
  return (
    <View
      className="flex-row items-center justify-center gap-1 rounded-lg px-1.5 py-1.5"
      style={{
        backgroundColor: active ? "#ffffff" : "transparent",
        borderWidth: 1.5,
        borderColor: active ? accent : "transparent",
      }}
    >
      <Ionicons name={icon} size={12} color={color} />
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.75}
        className="shrink"
        style={{ fontFamily: active ? Pixelify.bold : Pixelify.regular, fontSize: 11, color }}
      >
        {label}
      </Text>
      {chevron ? <Ionicons name={chevron} size={11} color={color} /> : null}
    </View>
  );
}
