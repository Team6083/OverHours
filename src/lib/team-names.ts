import { SUPPORTED_LOCALES } from "@/i18n/locales";

/** A team's names per locale; locales without one are left out. */
export type LocalizedNames = Partial<Record<string, string>>;

/** Keeps only supported locales with a non-empty name, so stored JSON of any shape reads safely. */
export function parseLocalizedNames(value: unknown): LocalizedNames {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).flatMap(([locale, name]) =>
    SUPPORTED_LOCALES.includes(locale) && typeof name === "string" && name.trim() ? [[locale, name.trim()]] : []));
}

/** The team's name in `locale`, or its main name when it has none for that locale. */
export function teamDisplayName(team: { name: string; localizedNames?: LocalizedNames }, locale: string): string {
  return team.localizedNames?.[locale] || team.name;
}
