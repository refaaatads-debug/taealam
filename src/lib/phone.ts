// Shared Saudi phone normalization.
// Phone auth (Login OTP) uses the "+966XXXXXXXXX" form.
// profiles.phone is stored as digits only, with the country code: "966XXXXXXXXX".

/** Local digits without the country code or leading zeros. "" when nothing usable. */
export function saudiLocalDigits(input: string): string {
  const digits = input.replace(/\D/g, "").replace(/^0+/, "");
  return digits.startsWith("966") ? digits.slice(3) : digits;
}

/** "+966XXXXXXXXX" for Supabase phone auth. "" when input has no digits. */
export function formatSaudiPhoneForAuth(input: string): string {
  const local = saudiLocalDigits(input);
  return local ? `+966${local}` : "";
}

/** "966XXXXXXXXX" for profiles.phone. "" when input has no digits. */
export function formatSaudiPhoneForProfile(input: string): string {
  const local = saudiLocalDigits(input);
  return local ? `966${local}` : "";
}

/** Postgres unique-violation code, raised when a phone already belongs to another profile. */
export function isUniqueViolation(error: unknown): boolean {
  return !!error && typeof error === "object" && (error as { code?: string }).code === "23505";
}
