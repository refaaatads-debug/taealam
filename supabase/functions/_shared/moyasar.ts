import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0?bundle";

// Moyasar card payments (web only). One-time purchases of session packages.
// payment_records is the order table: a pending row is created server-side with the
// server-side plan price, and is only completed after the payment is re-fetched from the
// Moyasar API and matches status, amount, currency and the order id.

export const MOYASAR_API = "https://api.moyasar.com/v1";
export const PAYMENTS_UNAVAILABLE_MSG = "الدفع الإلكتروني غير متاح حالياً، سنعلمك فور تفعيله";

export type AdminClient = ReturnType<typeof createClient>;

export function adminClient(): AdminClient {
  return createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
}

export function moyasarKeys() {
  const secret = Deno.env.get("MOYASAR_SECRET_KEY") || "";
  const publishable = Deno.env.get("MOYASAR_PUBLISHABLE_KEY") || "";
  return { secret, publishable, configured: !!secret && !!publishable };
}

export function json(body: unknown, status: number, cors: Record<string, string>) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}

export async function authUser(req: Request) {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;
  const anon = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!);
  const { data: { user }, error } = await anon.auth.getUser(token);
  return error || !user ? null : user;
}

export async function fetchMoyasarPayment(paymentId: string) {
  const { secret } = moyasarKeys();
  if (!secret) throw new Error("MOYASAR_SECRET_KEY is not configured");
  const res = await fetch(`${MOYASAR_API}/payments/${encodeURIComponent(paymentId)}`, {
    headers: { Authorization: "Basic " + btoa(`${secret}:`) },
  });
  if (!res.ok) throw new Error(`Moyasar payment fetch failed: ${res.status}`);
  return await res.json();
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);

export type FinalizeResult =
  | { ok: true; status: "completed"; already: boolean }
  | { ok: false; status: "pending" | "failed" | "mismatch" | "not_found"; reason: string };

// Verifies the payment against the Moyasar API and credits the package exactly once.
// Safe to call concurrently from verify-payment and the webhook: crediting is idempotent on
// (provider='moyasar', external_ref=<moyasar payment id>) inside activate_package, and the
// unique index on payment_records.metadata->>'moyasar_payment_id' blocks reuse of one
// payment id across two orders.
export async function finalizePayment(admin: AdminClient, orderId: string, paymentId: string): Promise<FinalizeResult> {
  const { data: record } = await admin.from("payment_records")
    .select("id, user_id, plan_id, amount, currency, status, payment_type, metadata")
    .eq("id", orderId).maybeSingle();
  if (!record || record.metadata?.provider !== "moyasar") return { ok: false, status: "not_found", reason: "order not found" };

  if (record.status === "completed") {
    if (record.metadata?.moyasar_payment_id === paymentId) return { ok: true, status: "completed", already: true };
    return { ok: false, status: "mismatch", reason: "order already completed with another payment" };
  }

  const payment = await fetchMoyasarPayment(paymentId);

  if (payment?.metadata?.order_id !== record.id) return { ok: false, status: "mismatch", reason: "order id mismatch" };
  const expectedHalalas = Math.round(Number(record.amount) * 100);
  if (String(payment.currency).toUpperCase() !== "SAR" || Number(payment.amount) !== expectedHalalas || expectedHalalas < 100) {
    await admin.from("payment_records").update({ status: "failed", metadata: { ...record.metadata, mismatch: { amount: payment.amount, currency: payment.currency } } }).eq("id", record.id).eq("status", "pending");
    return { ok: false, status: "mismatch", reason: "amount or currency mismatch" };
  }
  if (payment.status === "failed" || payment.status === "voided") {
    await admin.from("payment_records").update({ status: "failed", metadata: { ...record.metadata, moyasar_payment_id: paymentId, moyasar_status: payment.status } }).eq("id", record.id).eq("status", "pending");
    return { ok: false, status: "failed", reason: payment.source?.message || payment.status };
  }
  if (payment.status !== "paid" && payment.status !== "captured") {
    return { ok: false, status: "pending", reason: payment.status };
  }

  // Claim the payment id for this order (unique index rejects a second order).
  const { error: claimErr } = await admin.from("payment_records")
    .update({ metadata: { ...record.metadata, moyasar_payment_id: paymentId, moyasar_status: payment.status } })
    .eq("id", record.id);
  if (claimErr) return { ok: false, status: "mismatch", reason: "payment id already used" };

  const { data: activation, error: actErr } = await admin.rpc("activate_package", {
    p_user_id: record.user_id, p_plan_id: record.plan_id, p_provider: "moyasar", p_external_ref: paymentId,
  });
  if (actErr || !activation?.subscription_id) throw new Error("Package activation failed: " + (actErr?.message ?? "no subscription"));

  const { error: doneErr } = await admin.from("payment_records").update({ status: "completed" }).eq("id", record.id);
  if (doneErr) throw doneErr;

  if (activation.already_activated !== true) {
    const totalMinutes = Number(activation.plan_minutes) || 0;
    const total = Number(record.amount);
    const net = +(total / 1.15).toFixed(2);
    try {
      const { data: inv } = await admin.from("invoices").insert({
        student_id: record.user_id, plan_id: record.plan_id, subscription_id: activation.subscription_id,
        payment_record_id: record.id, stripe_session_id: paymentId,
        hours_purchased: +(totalMinutes / 60).toFixed(2), total_amount: total, vat_rate: 0.15,
        vat_amount: +(total - net).toFixed(2), net_amount: net, currency: "SAR", zatca_status: "pending",
      }).select("id, invoice_number").single();
      if (inv?.id) {
        const qr = JSON.stringify({ invoice: inv.invoice_number, total, vat: +(total - net).toFixed(2), issued_at: new Date().toISOString() });
        await admin.from("invoices").update({ qr_code: btoa(unescape(encodeURIComponent(qr))) }).eq("id", inv.id);
      }
    } catch (e) {
      await admin.from("system_logs").insert({ level: "error", source: "moyasar", message: "Failed to issue invoice", metadata: { payment_id: paymentId, error: String(e) }, user_id: record.user_id });
    }
    if (record.metadata?.coupon_id) {
      const { error: cErr } = await admin.rpc("redeem_coupon", {
        p_coupon_id: record.metadata.coupon_id, p_user_id: record.user_id, p_order_id: record.id,
        p_discount: Number(record.metadata.discount) || 0,
      });
      if (cErr) await admin.from("system_logs").insert({ level: "error", source: "moyasar", message: "Failed to record coupon redemption", metadata: { order_id: record.id, error: String(cErr.message) }, user_id: record.user_id });
    }
    await admin.from("notifications").insert({
      user_id: record.user_id, title: "تم الاشتراك بنجاح! 🎉",
      body: "تم الدفع بنجاح وتفعيل باقتك. يمكنك حجز حصصك الآن.", type: "payment",
    });
  }
  return { ok: true, status: "completed", already: activation.already_activated === true };
}
