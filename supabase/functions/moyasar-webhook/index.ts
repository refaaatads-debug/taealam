import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { adminClient, finalizePayment, isUuid } from "../_shared/moyasar.ts";

// Public endpoint (no user JWT). Authenticated by the shared secret Moyasar puts in the body
// (secret_token). The event is never trusted: the payment is re-fetched from the API and
// finalized idempotently, the same way verify-payment does it.
function safeEqual(a: string, b: string) {
  const ea = new TextEncoder().encode(a), eb = new TextEncoder().encode(b);
  if (ea.length !== eb.length) return false;
  let d = 0;
  for (let i = 0; i < ea.length; i++) d |= ea[i] ^ eb[i];
  return d === 0;
}

serve(async (req) => {
  if (req.method !== "POST") return new Response("method not allowed", { status: 405 });
  const secret = Deno.env.get("MOYASAR_WEBHOOK_SECRET") || "";
  if (!secret) return new Response(JSON.stringify({ error: "not configured" }), { status: 503 });
  let event: any;
  try { event = await req.json(); } catch { return new Response("bad request", { status: 400 }); }
  if (typeof event?.secret_token !== "string" || !safeEqual(event.secret_token, secret)) {
    return new Response(JSON.stringify({ error: "invalid token" }), { status: 401 });
  }
  const ok = (extra: Record<string, unknown> = {}) =>
    new Response(JSON.stringify({ received: true, ...extra }), { status: 200, headers: { "Content-Type": "application/json" } });

  try {
    const admin = adminClient();
    const eventId = String(event.id || "");
    const paymentId = event?.data?.id;
    if (!eventId || !isUuid(paymentId)) return ok({ ignored: true });

    const { error: claimErr } = await admin.from("stripe_webhook_events")
      .insert({ event_id: `moyasar:${eventId}`, event_type: `moyasar:${event.type}`, status: "processing" });
    if (claimErr) {
      if (claimErr.code === "23505") return ok({ duplicate: true });
      throw claimErr;
    }

    const orderId = event?.data?.metadata?.order_id;
    if (event.type === "payment_paid" || event.type === "payment_captured") {
      if (!isUuid(orderId)) throw new Error("payment without order_id");
      const result = await finalizePayment(admin, orderId, paymentId);
      if (!result.ok && result.status !== "pending") console.error("moyasar webhook finalize:", result);
    } else if (event.type === "payment_failed") {
      if (isUuid(orderId)) {
        await admin.from("payment_records").update({ status: "failed" }).eq("id", orderId).eq("status", "pending");
      }
    } else if (event.type === "payment_refunded") {
      await admin.from("system_logs").insert({ level: "warning", source: "moyasar-webhook", message: "Payment refunded (needs manual review)", metadata: { payment_id: paymentId, order_id: orderId ?? null } });
    }
    await admin.from("stripe_webhook_events").update({ status: "processed", processed_at: new Date().toISOString() }).eq("event_id", `moyasar:${eventId}`);
    return ok();
  } catch (e) {
    console.error("moyasar-webhook error:", e);
    // Release the claim so Moyasar's retry can run again.
    try { await adminClient().from("stripe_webhook_events").delete().eq("event_id", `moyasar:${String(event?.id || "")}`); } catch { /* ignore */ }
    return new Response(JSON.stringify({ error: "processing failed" }), { status: 500 });
  }
});
