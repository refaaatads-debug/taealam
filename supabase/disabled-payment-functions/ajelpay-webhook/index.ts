import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0?bundle";

// AjelPay webhook: verifies Ajel-Signature (t=<unix>,v1=HMAC-SHA256(secret, "<unix>." + raw body),
// 300s window), dedupes by event id, and fulfills the paid item:
//   subscription -> idempotent activate_package RPC (same as the Stripe flow)
//   session      -> confirm the booking
//   wallet_topup -> credit_wallet_balance RPC
// All fulfillment steps are idempotent; a completed payment_record short-circuits retries.

const encoder = new TextEncoder();

// Admin Telegram alert for a completed paid subscription. Sent only after a
// successful first activation (already_activated=false), so it fires once.
const escHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
async function sendAdminTelegram(text: string): Promise<string> {
  const token = Deno.env.get("TELEGRAM_BOT_TOKEN");
  const chatId = Deno.env.get("TELEGRAM_CHAT_ID");
  if (!token || !chatId) return "not_configured";
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: "HTML" }),
    });
    console.log("Telegram admin alert status:", res.status);
    return `http_${res.status}`;
  } catch (e) {
    console.error("Telegram admin alert failed:", e);
    return `error:${String(e).slice(0, 120)}`;
  }
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw", encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

serve(async (req) => {
  let adminClient: ReturnType<typeof createClient> | null = null;
  let claimedEventId: string | null = null;

  try {
    const webhookSecret = Deno.env.get("AJELPAY_WEBHOOK_SECRET");
    if (!webhookSecret) {
      console.error("AJELPAY_WEBHOOK_SECRET is not configured");
      return new Response(JSON.stringify({ error: "Webhook not configured" }), { status: 500 });
    }

    const signature = req.headers.get("ajel-signature");
    if (!signature) {
      return new Response(JSON.stringify({ error: "Missing ajel-signature header" }), { status: 400 });
    }

    const body = await req.text();

    const parts = Object.fromEntries(signature.split(",").map((p) => p.split("=", 2)));
    const t = parts["t"];
    const v1 = parts["v1"];
    if (!t || !v1) {
      return new Response(JSON.stringify({ error: "Malformed signature" }), { status: 400 });
    }
    const ts = parseInt(t, 10);
    if (!Number.isFinite(ts) || Math.abs(Math.floor(Date.now() / 1000) - ts) > 300) {
      return new Response(JSON.stringify({ error: "Stale signature" }), { status: 400 });
    }
    const expected = await hmacHex(webhookSecret, `${t}.${body}`);
    if (expected !== v1) {
      console.error("AjelPay signature verification failed");
      return new Response(JSON.stringify({ error: "Invalid signature" }), { status: 400 });
    }

    const event = JSON.parse(body);
    if (!event?.id || !event?.type) {
      return new Response(JSON.stringify({ error: "Malformed event" }), { status: 400 });
    }

    adminClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    // Dedupe by event id (shared webhook-events table)
    const { error: claimError } = await adminClient
      .from("stripe_webhook_events")
      .insert({ event_id: event.id, event_type: `ajelpay:${event.type}`, status: "processing" });

    if (claimError) {
      if (claimError.code === "23505") {
        return new Response(JSON.stringify({ received: true, duplicate: true }), {
          headers: { "Content-Type": "application/json" },
        });
      }
      throw claimError;
    }
    claimedEventId = event.id;

    if (event.type === "payment.succeeded" || event.type === "invoice.paid") {
      const invoiceId = event.data?.payment?.invoice_id ?? event.data?.invoice?.id;
      const paymentId = event.data?.payment?.id ?? null;
      if (!invoiceId) {
        throw new Error("No invoice id in event");
      }

      // Reconcile against the live invoice first: its reference is the
      // payment_records.id saved at checkout (invoice_id is null on a fresh
      // link, so reference is the reliable matcher).
      const ajelpayKey = Deno.env.get("AJELPAY_API_KEY");
      const ajelpayBase = Deno.env.get("AJELPAY_BASE_URL") || "https://sandbox.api.ajelpay.app";
      const invRes = await fetch(`${ajelpayBase}/v1/invoices/${invoiceId}`, {
        headers: { "Authorization": `Bearer ${ajelpayKey}` },
      });
      if (!invRes.ok) throw new Error("Invoice fetch failed: " + invRes.status);
      const invoice = await invRes.json();

      const reference = invoice.reference ?? null;
      // AjelPay may use its own reference (PAY-<payment_link_id>) instead of
      // ours; fall back to the payment_link_id stored in the record metadata.
      let record = null;
      if (reference) {
        const { data } = await adminClient.from("payment_records")
          .select("id, user_id, plan_id, booking_id, payment_type, amount, status, metadata")
          .eq("id", reference).maybeSingle();
        record = data;
      }
      if (!record && reference && reference.startsWith("PAY-")) {
        const linkId = reference.slice(4);
        const { data } = await adminClient.from("payment_records")
          .select("id, user_id, plan_id, booking_id, payment_type, amount, status, metadata")
          .filter("metadata->>payment_link_id", "eq", linkId).maybeSingle();
        record = data;
      }
      if (!record) {
        const { data } = await adminClient.from("payment_records")
          .select("id, user_id, plan_id, booking_id, payment_type, amount, status, metadata")
          .contains("metadata", { invoice_id: invoiceId }).maybeSingle();
        record = data;
      }

      if (!record) {
        console.error("No payment record for invoice:", invoiceId, "reference:", reference);
        throw new Error("Payment record not found");
      }

      if (record.status === "completed") {
        await adminClient.from("stripe_webhook_events")
          .update({ status: "processed", processed_at: new Date().toISOString() })
          .eq("event_id", claimedEventId);
        return new Response(JSON.stringify({ received: true, duplicate: true }), {
          headers: { "Content-Type": "application/json" },
        });
      }

      // Common paid-in-full check; the per-type amount check happens below
      const paidMinor = Number(invoice.paid_minor || 0);
      const outstandingMinor = Number(invoice.outstanding_minor || 0);
      if (
        (invoice.currency || "").toUpperCase() !== "SAR" ||
        paidMinor <= 0 ||
        outstandingMinor > 0
      ) {
        console.error("Invoice not fully paid", { invoiceId, paidMinor, outstandingMinor });
        throw new Error("Invoice not fully paid");
      }

      const paymentType = record.payment_type || "subscription";

      // ================= Wallet top-up =================
      if (paymentType === "wallet_topup") {
        const amount = Number(record.amount || 0);
        if (
          !Number.isFinite(amount) ||
          amount < 10 ||
          amount > 5000 ||
          paidMinor !== Math.round(amount * 100)
        ) {
          console.error("Wallet payment mismatch", { invoiceId, amount, paidMinor });
          throw new Error("Wallet payment mismatch");
        }

        const { error: creditError } = await adminClient.rpc("credit_wallet_balance", {
          _user_id: record.user_id,
          _amount: amount,
          _stripe_session_id: invoiceId,
          _description: `شحن محفظة (${amount} ريال)`,
        });
        if (creditError && creditError.code !== "23505") throw creditError;

        await adminClient.from("payment_records")
          .update({ status: "completed", metadata: { ...(record.metadata || {}), payment_id: paymentId } })
          .eq("id", record.id);

        await adminClient.from("notifications").insert({
          user_id: record.user_id,
          title: "تم شحن محفظتك بنجاح",
          body: `تمت إضافة ${amount} ريال إلى محفظتك.`,
          type: "payment",
        });

        await adminClient.from("system_logs").insert({
          level: "info",
          source: "ajelpay-webhook",
          message: `Wallet topped up for user ${record.user_id}`,
          metadata: { invoice_id: invoiceId, amount, payment_id: paymentId },
          user_id: record.user_id,
        });
      }

      // ================= Session booking =================
      if (paymentType === "session") {
        const bookingId = record.booking_id;
        if (!bookingId) throw new Error("Session payment without booking_id");

        const { data: booking } = await adminClient.from("bookings")
          .select("price, teacher_id, scheduled_at, student_id, status")
          .eq("id", bookingId)
          .single();

        if (!booking) {
          console.error("Booking not found:", bookingId);
          throw new Error("Booking not found");
        }
        if (booking.student_id !== record.user_id) {
          console.error("User does not own booking:", { bookingId, userId: record.user_id });
          throw new Error("Unauthorized booking payment");
        }

        // The stored record amount is the discounted total when a coupon was
        // applied at checkout; verify the paid invoice against that.
        const expectedMinor = Math.round(Number(record.amount || booking.price || 0) * 100);
        if (expectedMinor <= 0 || paidMinor !== expectedMinor) {
          console.error("Amount mismatch:", { expected: expectedMinor, paid: paidMinor });
          await adminClient.from("system_logs").insert({
            level: "error", source: "ajelpay-webhook",
            message: `Amount mismatch: expected ${expectedMinor}, paid ${paidMinor}`,
            metadata: { booking_id: bookingId, user_id: record.user_id },
          });
          throw new Error("Amount mismatch");
        }

        if (booking.status !== "confirmed" && booking.status !== "completed") {
          await adminClient.from("bookings")
            .update({ status: "confirmed", session_status: "confirmed" })
            .eq("id", bookingId);
        }

        await adminClient.from("payment_records")
          .update({ status: "completed", metadata: { ...(record.metadata || {}), payment_id: paymentId } })
          .eq("id", record.id);

        await adminClient.from("notifications").insert({
          user_id: record.user_id,
          title: "تم تأكيد حجزك! ✅",
          body: "تم الدفع بنجاح وتم تأكيد حصتك.",
          type: "booking",
        });

        if (booking.teacher_id) {
          await adminClient.from("notifications").insert({
            user_id: booking.teacher_id,
            title: "حجز جديد مؤكد! 📚",
            body: `لديك حصة جديدة مؤكدة بتاريخ ${new Date(booking.scheduled_at).toLocaleDateString("ar-SA")}`,
            type: "booking",
          });
        }

        await adminClient.from("system_logs").insert({
          level: "info",
          source: "ajelpay-webhook",
          message: `Session booking ${bookingId} confirmed for user ${record.user_id}`,
          metadata: { invoice_id: invoiceId, booking_id: bookingId, payment_id: paymentId },
          user_id: record.user_id,
        });
      }

      // ================= Subscription package =================
      if (paymentType === "subscription") {
        // The stored record amount is the discounted total when a coupon was
        // applied at checkout; verify the paid invoice against that (never a
        // client-supplied amount).
        const { data: plan } = await adminClient
          .from("subscription_plans")
          .select("price, sessions_count")
          .eq("id", record.plan_id)
          .single();

        const expectedMinor = Math.round(Number(record.amount || plan?.price || 0) * 100);
        if (!plan || expectedMinor <= 0 || paidMinor !== expectedMinor) {
          console.error("Invoice mismatch", { invoiceId, expectedMinor, paidMinor, outstandingMinor });
          throw new Error("Invoice mismatch");
        }

        // One atomic, idempotent step in the database
        const { data: activation, error: activationError } = await adminClient.rpc("activate_package", {
          p_user_id: record.user_id,
          p_plan_id: record.plan_id,
          p_provider: "ajelpay",
          p_external_ref: paymentId ?? invoiceId,
        });
        if (activationError || !activation?.subscription_id) {
          throw new Error("Package activation failed: " + (activationError?.message ?? "no subscription returned"));
        }
        const alreadyActivated = activation.already_activated === true;
        const totalMinutes = Number(activation.plan_minutes) || 0;
        const grantedMinutes = totalMinutes + (Number(activation.carried_minutes) || 0);

        const { error: completeError } = await adminClient.from("payment_records")
          .update({ status: "completed", metadata: { ...(record.metadata || {}), payment_id: paymentId } })
          .eq("id", record.id);
        if (completeError) throw completeError;

        // ZATCA invoice (same shape as the Stripe flow produced)
        try {
          const totalAmount = paidMinor / 100;
          const vatRate = 0.15;
          const netAmount = +(totalAmount / (1 + vatRate)).toFixed(2);
          const vatAmount = +(totalAmount - netAmount).toFixed(2);
          const hoursPurchased = +(totalMinutes / 60).toFixed(2);

          const { data: invRow } = await adminClient.from("invoices").insert({
            student_id: record.user_id,
            plan_id: record.plan_id,
            subscription_id: activation.subscription_id,
            payment_record_id: record.id,
            stripe_session_id: invoiceId,
            hours_purchased: hoursPurchased,
            total_amount: totalAmount,
            vat_rate: vatRate,
            vat_amount: vatAmount,
            net_amount: netAmount,
            currency: "SAR",
            zatca_status: "pending",
          }).select("id, invoice_number").single();

          if (invRow?.id) {
            const qrPayload = JSON.stringify({
              invoice: invRow.invoice_number,
              total: totalAmount,
              vat: vatAmount,
              issued_at: new Date().toISOString(),
            });
            await adminClient.from("invoices")
              .update({ qr_code: btoa(unescape(encodeURIComponent(qrPayload))) })
              .eq("id", invRow.id);
          }
        } catch (e) {
          console.error("Failed to issue invoice:", e);
          await adminClient.from("system_logs").insert({
            level: "error", source: "ajelpay-webhook",
            message: "Failed to issue invoice on package purchase",
            metadata: { invoice_id: invoiceId, user_id: record.user_id, error: String(e) },
          });
        }

        if (!alreadyActivated) {
          await adminClient.from("notifications").insert({
            user_id: record.user_id,
            title: "تم تفعيل اشتراكك! 🎉",
            body: `تم تفعيل باقتك بنجاح. رصيدك ${grantedMinutes} دقيقة.`,
            type: "payment",
          });

          // Admin alert: payment completed and package activated (once per payment)
          try {
            const [{ data: studentProfile }, { data: planRow }] = await Promise.all([
              adminClient.from("profiles").select("full_name").eq("user_id", record.user_id).maybeSingle(),
              adminClient.from("subscription_plans").select("name_ar").eq("id", record.plan_id).maybeSingle(),
            ]);
            const riyadhNow = new Date().toLocaleString("en-CA", {
              timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit",
              hour: "2-digit", minute: "2-digit", hour12: false,
            }).replace(",", "");
            const tgResult = await sendAdminTelegram(
              `✅ تم دفع اشتراك\n👤 الطالب: ${escHtml(studentProfile?.full_name || "بدون اسم")}\n📦 الباقة: ${escHtml(planRow?.name_ar || "باقة غير معروفة")}\n💰 المبلغ: ${(paidMinor / 100).toLocaleString("en-US")} SAR\n🕐 الوقت: ${riyadhNow} (توقيت الرياض)`
            );
            await adminClient.from("system_logs").insert({
              level: "info", source: "ajelpay-webhook",
              message: `Admin telegram alert: ${tgResult}`,
              metadata: { invoice_id: invoiceId, user_id: record.user_id },
              user_id: record.user_id,
            });
          } catch (e) {
            console.error("Admin telegram block failed:", e);
          }
        }

        await adminClient.from("system_logs").insert({
          level: "info",
          source: "ajelpay-webhook",
          message: `Subscription activated for user ${record.user_id}`,
          metadata: { invoice_id: invoiceId, plan_id: record.plan_id, payment_id: paymentId },
          user_id: record.user_id,
        });
      }

      // Count the coupon redemption once, after the paid item was fulfilled.
      if (record.metadata?.coupon_code_id) {
        try {
          await adminClient.rpc("increment_coupon_redemption", { p_code_id: record.metadata.coupon_code_id });
        } catch (e) {
          console.error("Coupon redemption increment failed:", e);
        }
      }
    }

    await adminClient
      .from("stripe_webhook_events")
      .update({ status: "processed", processed_at: new Date().toISOString(), error_message: null })
      .eq("event_id", claimedEventId);

    return new Response(JSON.stringify({ received: true }), {
      headers: { "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("Webhook error:", e);
    if (adminClient && claimedEventId) {
      await adminClient
        .from("stripe_webhook_events")
        .update({ status: "failed", error_message: String(e).slice(0, 500) })
        .eq("event_id", claimedEventId);
    }
    return new Response(JSON.stringify({ error: "Webhook error" }), { status: 400 });
  }
});
