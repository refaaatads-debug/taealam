/**
 * The required teacher fields, shared by the completion gate and the admin
 * approval screens. The gate blocks on these; the admin only gets a warning,
 * so legacy rows can still be approved deliberately.
 */
export function teacherMissingFields(
  tp: any,
  profile: { full_name?: string | null; phone?: string | null; gender?: string | null } | null | undefined,
  subjectCount: number,
  certificateCount: number,
): string[] {
  const missing: string[] = [];
  const name = (profile?.full_name ?? "").toString().trim();
  if (name.length < 2) missing.push("الاسم الكامل");
  if (profile?.gender !== "male" && profile?.gender !== "female") missing.push("معلم/معلمة");
  if (!(profile?.phone ?? "").toString().trim()) missing.push("رقم الجوال");
  if (!tp?.bio?.toString().trim()) missing.push("نبذة عنك وخبراتك");
  if (tp?.years_experience == null || String(tp.years_experience).trim() === "") missing.push("سنوات الخبرة");
  if (!tp?.nationality?.toString().trim()) missing.push("الجنسية");
  if (!tp?.available_from?.toString().trim() || !tp?.available_to?.toString().trim()) missing.push("وقت التوفر (من/إلى)");
  if (!Array.isArray(tp?.available_days) || tp.available_days.length === 0) missing.push("أيام التوفر");
  if (subjectCount === 0) missing.push("التخصص");
  if (!Array.isArray(tp?.teaching_stages) || tp.teaching_stages.length === 0) missing.push("المراحل التي يدرّسها");
  if (!tp?.bank_name?.toString().trim() || !tp?.iban?.toString().trim() || !tp?.account_holder_name?.toString().trim()) missing.push("البيانات البنكية");
  if (certificateCount === 0) missing.push("الشهادات");
  return missing;
}
