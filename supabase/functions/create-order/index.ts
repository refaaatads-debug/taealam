import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { getCorsHeaders } from "../_shared/cors.ts";
import { checkEdgeRateLimit } from "../_shared/rate-limit.ts";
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

    const { plan_id } = await req.json().catch(() => ({}));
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
    const amountHalalas = Math.round(price * 100);
    if (amountHalalas < 100) return json({ error: "مبلغ غير صالح" }, 400, cors);

    // Reuse a recent untouched pending order for the same plan instead of piling up rows.
    const since = new Date(Date.now() - 30 * 60_000).toISOString();
    const { data: existing } = await admin.from("payment_records").select("id, metadata")
      .eq("user_id", user.id).eq("plan_id", plan.id).eq("status", "pending").eq("amount", price)
      .gte("created_at", since).order("created_at", { ascending: false }).limit(5);
    let orderId = (existing || []).find((r: any) => r.metadata?.provider === "moyasar" && !r.metadata?.moyasar_payment_id)?.id as string | undefined;

    if (!orderId) {
      const { data: rec, error } = await admin.from("payment_records").insert({
        user_id: user.id, plan_id: plan.id, amount: price, currency: "SAR", status: "pending",
        payment_type: "subscription", metadata: { provider: "moyasar", mode: keys.publishable.startsWith("pk_test_") ? "test" : "live", sessions_count: plan.sessions_count },
      }).select("id").single();
      if (error || !rec) throw new Error("Failed to create order: " + error?.message);
      orderId = rec.id;
    }

    return json({
      order_id: orderId, amount: amountHalalas, currency: "SAR",
      description: `${plan.name_ar} - طلب ${orderId}`, publishable_key: keys.publishable,
    }, 200, cors);
  } catch (e) {
    console.error("create-order error:", e);
    return json({ error: "تعذر إنشاء الطلب" }, 500, cors);
  }
});
