import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { getCorsHeaders } from "../_shared/cors.ts";
import { checkEdgeRateLimit } from "../_shared/rate-limit.ts";
import { checkCoupon } from "../_shared/coupons.ts";
import { PAYMENTS_UNAVAILABLE_MSG, adminClient, authUser, isUuid, json, moyasarKeys } from "../_shared/moyasar.ts";

// Creates a pending order (payment_records row) for a paid package. The amount always comes
// from subscription_plans on the server; the client only sends the plan id.
serve(async (req) => {
  const cors = getCorsHeaders(req);
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  const rate = checkEdgeRateLimit(req, "create-order", 10);
  if (!rate.allowed) return json({ error: "طلبات كثيرة، حاول لاحقاً" }, 429, cors);
  try {
    const keys = moyasarKeys();
    if (!keys.configured) return json({ error: PAYMENTS_UNAVAILABLE_MSG, code: "PAYMENTS_UNAVAILABLE" }, 410, cors);
    const user = await authUser(req);
    if (!user) return json({ error: "غير مصرح" }, 401, cors);

    const { plan_id, coupon_code } = await req.json().catch(() => ({}));
    if (!isUuid(plan_id)) return json({ error: "plan_id مطلوب" }, 400, cors);

    const admin = adminClient();
    const { data: complete } = await admin.rpc("student_profile_complete", { _user_id: user.id });
    if (complete === false) {
      return json({ error: "PROFILE_INCOMPLETE", message: "يجب استكمال بياناتك الشخصية (الاسم ورقم الجوال والمرحلة الدراسية) قبل الاشتراك أو الحجز" }, 403, cors);
    }
    const { data: plan } = await admin.from("subscription_plans")
      .select("id, name_ar, price, sessions_count, is_active").eq("id", plan_id).maybeSingle();
    if (!plan || !plan.is_active) return json({ error: "الباقة غير موجودة" }, 404, cors);
    const price = Number(plan.price);
    if (!(price > 0)) return json({ error: "الباقة المجانية لا تحتاج دفعاً" }, 400, cors);
    let finalPrice = price;
    let coupon: { id: string; code: string } | null = null;
    let discount = 0;
    if (typeof coupon_code === "string" && coupon_code.trim()) {
      const chk = await checkCoupon(admin, coupon_code, plan.id, user.id, price);
      if (!chk.ok) return json({ error: chk.error, code: "COUPON_INVALID" }, 400, cors);
      finalPrice = chk.final; coupon = chk.coupon; discount = chk.discount;
    }
    const mode = keys.publishable.startsWith("pk_test_") ? "test" : "live";
    const baseMeta = { provider: "moyasar", mode, sessions_count: plan.sessions_count,
      ...(coupon ? { coupon_id: coupon.id, coupon_code: coupon.code, original_price: price, discount } : {}) };

    // 100% coupon: no Moyasar charge. Activate the package directly (idempotent on the order id).
    if (finalPrice === 0 && coupon) {
      const { data: rec, error } = await admin.from("payment_records").insert({
        user_id: user.id, plan_id: plan.id, amount: 0, currency: "SAR", status: "pending",
        payment_type: "subscription", metadata: { ...baseMeta, free_coupon: true },
      }).select("id").single();
      if (error || !rec) throw new Error("Failed to create order: " + error?.message);
      // Claim the coupon first (atomic, one use per student, honors max redemptions) so concurrent requests cannot double-activate.
      const { data: claimed } = await admin.rpc("redeem_coupon", { p_coupon_id: coupon.id, p_user_id: user.id, p_order_id: rec.id, p_discount: discount });
      if (claimed !== true) {
        await admin.from("payment_records").update({ status: "failed" }).eq("id", rec.id);
        return json({ error: "تعذر استخدام كود الخصم", code: "COUPON_INVALID" }, 400, cors);
      }
      const { data: act, error: actErr } = await admin.rpc("activate_package", {
        p_user_id: user.id, p_plan_id: plan.id, p_provider: "coupon", p_external_ref: `coupon-${rec.id}`,
      });
      if (actErr || !act?.subscription_id) throw new Error("Package activation failed: " + (actErr?.message ?? "no subscription"));
      await admin.from("payment_records").update({ status: "completed" }).eq("id", rec.id);
      await admin.from("notifications").insert({
        user_id: user.id, title: "تم تفعيل باقتك! 🎉", body: "تم تفعيل باقتك بكود الخصم. يمكنك حجز حصصك الآن.", type: "payment",
      });
      return json({ free: true, order_id: rec.id, original_amount: price * 100, discount: discount * 100, amount: 0, currency: "SAR", plan_name: plan.name_ar }, 200, cors);
    }

    const amountHalalas = Math.round(finalPrice * 100);
    if (amountHalalas < 100) return json({ error: "مبلغ غير صالح" }, 400, cors);

    // Reuse a recent untouched pending order for the same plan and coupon instead of piling up rows.
    const since = new Date(Date.now() - 30 * 60_000).toISOString();
    const { data: existing } = await admin.from("payment_records").select("id, metadata")
      .eq("user_id", user.id).eq("plan_id", plan.id).eq("status", "pending").eq("amount", finalPrice)
      .gte("created_at", since).order("created_at", { ascending: false }).limit(10);
    let orderId = (existing || []).find((r: any) => r.metadata?.provider === "moyasar" && !r.metadata?.moyasar_payment_id
      && (r.metadata?.coupon_id ?? null) === (coupon?.id ?? null))?.id as string | undefined;

    if (!orderId) {
      const { data: rec, error } = await admin.from("payment_records").insert({
        user_id: user.id, plan_id: plan.id, amount: finalPrice, currency: "SAR", status: "pending",
        payment_type: "subscription", metadata: baseMeta,
      }).select("id").single();
      if (error || !rec) throw new Error("Failed to create order: " + error?.message);
      orderId = rec.id;
    }

    return json({
      order_id: orderId, amount: amountHalalas, currency: "SAR",
      description: `${plan.name_ar} - طلب ${orderId}`, publishable_key: keys.publishable,
      plan_name: plan.name_ar, original_amount: price * 100, discount: discount * 100, coupon_code: coupon?.code ?? null,
    }, 200, cors);
  } catch (e) {
    console.error("create-order error:", e);
    return json({ error: "تعذر إنشاء الطلب" }, 500, cors);
  }
});
