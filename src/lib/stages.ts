// Canonical teaching-stage values, shared with the mobile app.
// Values are stored verbatim (Arabic labels) in profiles.teaching_stage.
// "جامعي" is kept because the website has always offered it and live rows use it.
export const STAGE_OPTIONS: { value: string; label: string }[] = [
  { value: "رياض الأطفال", label: "رياض الأطفال" },
  { value: "الابتدائية", label: "الابتدائية" },
  { value: "المتوسطة", label: "المتوسطة" },
  { value: "الثانوية", label: "الثانوية" },
  { value: "جامعي", label: "جامعي" },
  { value: "قدرات", label: "قدرات" },
  { value: "تحصيلي", label: "تحصيلي" },
];

// English keys stored by older web builds; mapped so existing profiles still display.
const LEGACY_STAGE_MAP: Record<string, string> = {
  kindergarten: "رياض الأطفال",
  primary: "الابتدائية",
  middle: "المتوسطة",
  high_school: "الثانوية",
  university: "جامعي",
};

/** Canonical stored value for any legacy or current stage string. "" when empty. */
export function normalizeStageValue(value?: string | null): string {
  const v = (value ?? "").toString().trim();
  if (!v) return "";
  return LEGACY_STAGE_MAP[v] ?? v;
}
