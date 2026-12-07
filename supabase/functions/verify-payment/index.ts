import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { getCorsHeaders } from "../_shared/cors.ts";
import { adminClient, authUser, finalizePayment, isUuid, json } from "../_shared/moyasar.ts";

// Called from the /payment/result page after Moyasar redirects back (?id=<payment id>).
// The result is decided only by re-fetching the payment from the Moyasar API.
serve(async (req) => {
  const cors = getCorsHeaders(req);
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  try {
    const user = await authUser(req);
    if (!user) return json({ error: "غير مصرح" }, 401, cors);
    const { order_id, payment_id } = await req.json().catch(() => ({}));
    if (!isUuid(order_id)) return json({ error: "بيانات غير صالحة" }, 400, cors);
    const admin = adminClient();
    const { data: rec } = await admin.from("payment_records").select("id, user_id, status, metadata").eq("id", order_id).maybeSingle();
    if (!rec || rec.user_id !== user.id) return json({ error: "الطلب غير موجود" }, 404, cors);
    // Free (100% coupon) orders are completed at creation time and have no payment id.
    if (rec.status === "completed" && rec.metadata?.free_coupon) return json({ ok: true, status: "completed", already: true }, 200, cors);
    const pid = isUuid(payment_id) ? payment_id : rec.metadata?.moyasar_payment_id;
    if (!isUuid(pid)) return json({ status: "pending", reason: "no payment yet" }, 200, cors);
    const result = await finalizePayment(admin, order_id, pid);
    return json(result, 200, cors);
  } catch (e) {
    console.error("verify-payment error:", e);
    return json({ error: "تعذر التحقق من الدفع" }, 500, cors);
  }
});
