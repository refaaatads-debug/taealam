import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { getCorsHeaders } from "../_shared/cors.ts";
import { adminClient, authUser, isUuid, json } from "../_shared/moyasar.ts";

// Stores the Moyasar payment id on the order before the 3-D Secure redirect, so the payment can
// be verified even if the browser never comes back. It does not credit anything.
serve(async (req) => {
  const cors = getCorsHeaders(req);
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  try {
    const user = await authUser(req);
    if (!user) return json({ error: "غير مصرح" }, 401, cors);
    const { order_id, payment_id } = await req.json().catch(() => ({}));
    if (!isUuid(order_id) || !isUuid(payment_id)) return json({ error: "بيانات غير صالحة" }, 400, cors);
    const admin = adminClient();
    const { data: rec } = await admin.from("payment_records").select("id, user_id, status, metadata").eq("id", order_id).maybeSingle();
    if (!rec || rec.user_id !== user.id || rec.metadata?.provider !== "moyasar") return json({ error: "الطلب غير موجود" }, 404, cors);
    if (rec.status !== "pending") return json({ saved: false, status: rec.status }, 200, cors);
    const { error } = await admin.from("payment_records")
      .update({ metadata: { ...rec.metadata, moyasar_payment_id: payment_id } }).eq("id", rec.id).eq("status", "pending");
    if (error) return json({ error: "تعذر حفظ الدفعة" }, 409, cors);
    return json({ saved: true }, 200, cors);
  } catch (e) {
    console.error("save-payment error:", e);
    return json({ error: "تعذر حفظ الدفعة" }, 500, cors);
  }
});
