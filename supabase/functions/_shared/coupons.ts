import type { AdminClient } from "./moyasar.ts";

export type CouponCheck =
  | { ok: true; coupon: { id: string; code: string }; original: number; discount: number; final: number }
  | { ok: false; error: string };

const round2 = (n: number) => Math.round(n * 100) / 100;

// Validates a coupon on the server and computes the discounted price from the plan price.
// Rules: active, not expired, not exhausted, valid for the plan, one use per student.
// A non-free result is never below 1 SAR (Moyasar minimum); a 100% coupon returns final 0.
export async function checkCoupon(admin: AdminClient, rawCode: unknown, planId: string, userId: string, price: number): Promise<CouponCheck> {
  const code = typeof rawCode === "string" ? rawCode.trim().toUpperCase() : "";
  if (!code || code.length > 40) return { ok: false, error: "كود الخصم غير صالح" };
  const { data: c } = await admin.from("discount_coupons").select("*").ilike("code", code.replace(/[%_]/g, "\\$&")).maybeSingle();
  if (!c || !c.is_active) return { ok: false, error: "كود الخصم غير صالح" };
  if (c.expires_at && new Date(c.expires_at).getTime() < Date.now()) return { ok: false, error: "انتهت صلاحية كود الخصم" };
  if (c.max_redemptions != null && c.redeemed_count >= c.max_redemptions) return { ok: false, error: "تم استخدام كود الخصم بالحد الأقصى" };
  if (Array.isArray(c.plan_ids) && c.plan_ids.length > 0 && !c.plan_ids.includes(planId)) return { ok: false, error: "كود الخصم لا ينطبق على هذه الباقة" };
  const { data: used } = await admin.from("discount_coupon_redemptions").select("id").eq("coupon_id", c.id).eq("user_id", userId).maybeSingle();
  if (used) return { ok: false, error: "سبق أن استخدمت كود الخصم هذا" };

  const value = Number(c.discount_value);
  let final = c.discount_type === "percent" ? round2(price * (1 - value / 100)) : round2(price - value);
  if (final <= 0) final = 0;
  else if (final < 1) final = 1;
  return { ok: true, coupon: { id: c.id, code: c.code }, original: price, discount: round2(price - final), final };
}
