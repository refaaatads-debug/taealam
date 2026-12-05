/**
 * Phone-change verification: a profile phone only becomes the account's login
 * phone after the number proves itself by SMS code (Supabase phone_change).
 * Flow: startPhoneChangeVerification() -> user enters the code -> confirmPhoneChange().
 * Only after confirm should the caller write the new phone to profiles.phone.
 */
import { supabase } from "@/integrations/supabase/client";
import { formatSaudiPhoneForAuth, saudiLocalDigits } from "@/lib/phone";

export const DUPLICATE_PHONE_MESSAGE_AR = "رقم الجوال مسجل في حساب آخر";
export const INVALID_CODE_MESSAGE_AR = "الرمز غير صحيح أو منتهي. أعد المحاولة.";

export function isDuplicatePhoneError(message: string): boolean {
  return /23505|duplicate|unique|already|in use|taken/i.test(message);
}

export function phoneChangeErrorMessage(message: string): string {
  if (isDuplicatePhoneError(message)) return DUPLICATE_PHONE_MESSAGE_AR;
  if (/invalid|expired|token|otp/i.test(message)) return INVALID_CODE_MESSAGE_AR;
  return message;
}

/** The verified login phone on the auth account, as local digits ("" when none). */
export async function currentAuthPhoneLocal(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  return saudiLocalDigits(data.session?.user?.phone ?? "");
}

/**
 * Starts the phone-change code if the number actually changed.
 * Returns 'same' when the account already uses this number, 'started' when a
 * code was sent to the new number. Throws on failure (duplicates map to
 * DUPLICATE_PHONE_MESSAGE_AR).
 */
export async function startPhoneChangeVerification(newLocalDigits: string): Promise<"same" | "started"> {
  const current = await currentAuthPhoneLocal();
  if (current === newLocalDigits) return "same";
  const { error } = await supabase.auth.updateUser({ phone: formatSaudiPhoneForAuth(newLocalDigits) });
  if (error) throw new Error(phoneChangeErrorMessage(error.message));
  return "started";
}

/** Confirms the code texted to the new number. Throws on failure. */
export async function confirmPhoneChange(newLocalDigits: string, code: string): Promise<void> {
  const { error } = await supabase.auth.verifyOtp({
    phone: formatSaudiPhoneForAuth(newLocalDigits),
    token: code.trim(),
    type: "phone_change",
  });
  if (error) throw new Error(phoneChangeErrorMessage(error.message));
}
