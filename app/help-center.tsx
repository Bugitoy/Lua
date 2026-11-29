import { useTranslation } from "react-i18next";

import { HelpCenterScreen } from "@/components/help/HelpCenterScreen";
import { MONETIZATION_ENABLED } from "@/constants/monetization";

type HelpFaq = { q: string; a: string };
type HelpSection = { title: string; faqs: HelpFaq[] };
/**
 * Free-build copy (`helpCenter.free`): a welcome line and rewrites of the
 * answers that mention Luarly+, keyed `<sectionKey>.<faq index>`.
 */
type FreeHelp = { welcome?: string; faqs?: Record<string, Partial<HelpFaq>> };

/** Help sections that only a build selling Luarly+ shows. */
const PAID_ONLY_SECTION_KEYS = new Set(["plus"]);

export default function HelpCenterRoute() {
  const { t } = useTranslation();
  const rawSections = t("helpCenter.sections", {
    returnObjects: true,
  }) as HelpSection[];
  const rawSectionKeys = t("helpCenter.sectionKeys", {
    returnObjects: true,
  }) as string[];
  let sections = Array.isArray(rawSections) ? rawSections : [];
  let sectionKeys = Array.isArray(rawSectionKeys) ? rawSectionKeys : [];
  let welcome = t("helpCenter.welcome");

  if (!MONETIZATION_ENABLED) {
    const rawFree = t("helpCenter.free", { returnObjects: true }) as FreeHelp | string;
    const free: FreeHelp = typeof rawFree === "object" && rawFree !== null ? rawFree : {};
    const kept = sections
      .map((section, index) => ({ section, key: sectionKeys[index] ?? "" }))
      .filter(({ key }) => !PAID_ONLY_SECTION_KEYS.has(key))
      .map(({ section, key }) => ({
        key,
        section: {
          ...section,
          faqs: section.faqs.map((faq, index) => ({ ...faq, ...free.faqs?.[`${key}.${index}`] })),
        },
      }));
    sections = kept.map((entry) => entry.section);
    sectionKeys = kept.map((entry) => entry.key);
    if (free.welcome) welcome = free.welcome;
  }

  return (
    <HelpCenterScreen
      title={t("helpCenter.title")}
      welcome={welcome}
      sections={sections}
      sectionKeys={sectionKeys}
      supportTitle={t("helpCenter.support.title")}
      supportBody={t("helpCenter.support.body")}
      contactLabel={t("helpCenter.support.contactLabel")}
      email={t("helpCenter.support.email")}
    />
  );
}
