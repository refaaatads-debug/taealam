import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import Stripe from "https://esm.sh/stripe@18.5.0";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0?bundle";
import { issueInvoicePdf } from "../_shared/invoice-pdf.ts";

// Generates and stores the invoice PDF, then saves its URL on the row.
// Failures are logged but never thrown: the payment already succeeded and
// the invoice row exists, so a PDF hiccup must not fail the webhook.
// deno-lint-ignore no-explicit-any
async function attachInvoicePdf(adminClient: any, invoiceId: string): Promise<void> {
  try {
    const pdfUrl = await issueInvoicePdf(adminClient, invoiceId);
    if (!pdfUrl) console.error("Invoice PDF: no public URL for", invoiceId);
  } catch (e) {
    console.error("Invoice PDF generation failed:", e);
    await adminClient.from("system_logs").insert({
      level: "error", source: "stripe-webhook",
      message: "Invoice PDF generation failed",
      metadata: { invoice_id: invoiceId, error: String(e) },
    });
  }
}

serve(async (req) => {
  let adminClient: ReturnType<typeof createClient> | null = null;
  let claimedEventId: string | null = null;

  try {
    const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
    if (!stripeKey) throw new Error("Stripe not configured");

    const stripe = new Stripe(stripeKey, { apiVersion: "2025-08-27.basil" });

    // SECURITY: Always require webhook secret and signature
    const webhookSecret = Deno.env.get("STRIPE_WEBHOOK_SECRET");
    if (!webhookSecret) {
      console.error("STRIPE_WEBHOOK_SECRET is not configured");
      return new Response(JSON.stringify({ error: "Webhook not configured" }), { status: 500 });
    }

    const signature = req.headers.get("stripe-signature");
    if (!signature) {
      return new Response(JSON.stringify({ error: "Missing stripe-signature header" }), { status: 400 });
    }

    const body = await req.text();
    let event: Stripe.Event;
    try {
      event = await stripe.webhooks.constructEventAsync(body, signature, webhookSecret);
    } catch (err) {
      console.error("Webhook signature verification failed:", err);
      return new Response(JSON.stringify({ error: "Invalid signature" }), { status: 400 });
    }

    adminClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    const { error: claimError } = await adminClient
      .from("stripe_webhook_events")
      .insert({ event_id: event.id, event_type: event.type, status: "processing" });

    if (claimError) {
      if (claimError.code === "23505") {
        const { data: existingEvent } = await adminClient
          .from("stripe_webhook_events")
          .select("status, received_at")
          .eq("event_id", event.id)
          .maybeSingle();

        // "failed" events are retried. A "processing" event older than STALE_PROCESSING_MS means the
        // previous run was killed mid-way (crash, timeout, restart); retry it too. Package grants are
        // idempotent in the database (activate_package), so a retry can never grant twice.
        const staleCutoff = new Date(Date.now() - 5 * 60 * 1000).toISOString();
        const isStale = existingEvent?.status === "processing" && !!existingEvent?.received_at && existingEvent.received_at < staleCutoff;
        if (existingEvent?.status === "failed" || isStale) {
          let retryQuery = adminClient
            .from("stripe_webhook_events")
            .update({ status: "processing", error_message: null, received_at: new Date().toISOString() })
            .eq("event_id", event.id)
            .eq("status", existingEvent.status);
          if (isStale) retryQuery = retryQuery.lt("received_at", staleCutoff);
          const { data: retriedEvent, error: retryClaimError } = await retryQuery
            .select("event_id")
            .maybeSingle();
          if (retryClaimError) throw retryClaimError;
          if (!retriedEvent) {
            return new Response(JSON.stringify({ received: true, duplicate: true }), {
              headers: { "Content-Type": "application/json" },
            });
          }
          claimedEventId = event.id;
        } else {
          return new Response(JSON.stringify({ received: true, duplicate: true }), {
            headers: { "Content-Type": "application/json" },
          });
        }
      }
      if (claimError.code !== "23505") throw claimError;
    }
    if (!claimedEventId) claimedEventId = event.id;

    // Stripe may retry the same event. Do not grant a booking or subscription twice.
    if (event.type === "checkout.session.completed") {
      const checkoutSession = event.data.object as Stripe.Checkout.Session;
      const { data: completedPayment } = await adminClient
        .from("payment_records")
        .select("id")
        .eq("stripe_session_id", checkoutSession.id)
        .eq("status", "completed")
        .maybeSingle();

      if (completedPayment) {
        return new Response(JSON.stringify({ received: true, duplicate: true }), {
          headers: { "Content-Type": "application/json" },
        });
      }
    }

    if (event.type === "invoice.payment_succeeded") {
      const invoice = event.data.object as Stripe.Invoice;
      const { data: processedInvoice } = await adminClient
        .from("invoices")
        .select("id")
        .eq("stripe_session_id", invoice.id)
        .maybeSingle();

      if (processedInvoice) {
        return new Response(JSON.stringify({ received: true, duplicate: true }), {
          headers: { "Content-Type": "application/json" },
        });
      }
    }

    if (event.type === "checkout.session.completed") {
      const session = event.data.object as Stripe.Checkout.Session;
      if (session.payment_status !== "paid") {
        return new Response(JSON.stringify({ received: true, ignored: "payment_not_paid" }), {
          headers: { "Content-Type": "application/json" },
        });
      }

      const userId = session.metadata?.user_id;
      const planId = session.metadata?.plan_id;
      const bookingId = session.metadata?.booking_id;
      const sessionsCount = parseInt(session.metadata?.sessions_count ?? "0");
      const paymentType = session.metadata?.payment_type || session.metadata?.type;

      if (
        !userId ||
        (paymentType !== "session" && paymentType !== "subscription" && paymentType !== "wallet_topup") ||
        (paymentType === "session" && !bookingId) ||
        (paymentType === "subscription" && (!planId || !Number.isInteger(sessionsCount) || sessionsCount <= 0))
      ) {
        console.error("Invalid checkout metadata", { sessionId: session.id, paymentType });
        throw new Error("Invalid checkout metadata");
      }

      if (paymentType === "wallet_topup") {
        const amount = Number(session.metadata?.amount || 0);
        const paidAmount = Number(session.amount_total || 0) / 100;
        if (
          session.mode !== "payment" ||
          (session.currency || "").toLowerCase() !== "sar" ||
          !Number.isFinite(amount) ||
          amount < 10 ||
          amount > 5000 ||
          Math.round(amount * 100) !== Math.round(paidAmount * 100)
        ) {
          console.error("Wallet payment mismatch", { sessionId: session.id, amount, paidAmount });
          throw new Error("Wallet payment mismatch");
        }

        const { error: creditError } = await adminClient.rpc("credit_wallet_balance", {
          _user_id: userId,
          _amount: amount,
          _stripe_session_id: session.id,
          _description: `شحن محفظة (${amount} ريال)`,
        });
        if (creditError && creditError.code !== "23505") throw creditError;

        await adminClient.from("notifications").insert({
          user_id: userId,
          title: "تم شحن محفظتك بنجاح",
          body: `تمت إضافة ${amount} ريال إلى محفظتك.`,
          type: "payment",
        });
      }

      // Handle session booking payment
      if (paymentType === "session" && bookingId) {
        if (session.mode !== "payment" || (session.currency || "").toLowerCase() !== "sar") {
          throw new Error("Invalid booking payment session");
        }

        // SECURITY: Verify amount paid matches booking price
        const { data: booking } = await adminClient.from("bookings")
          .select("price, teacher_id, scheduled_at, student_id")
          .eq("id", bookingId)
          .single();

        if (!booking) {
          console.error("Booking not found:", bookingId);
          throw new Error("Booking not found");
        }

        // Verify the user owns this booking
        if (booking.student_id !== userId) {
          console.error("User does not own booking:", { userId, bookingId });
          throw new Error("Unauthorized booking payment");
        }

        // Verify amount paid matches expected price
        const expectedAmount = Math.round((booking.price || 0) * 100);
        const paidAmount = session.amount_total || 0;
        if (expectedAmount <= 0 || paidAmount !== expectedAmount) {
          console.error("Amount mismatch:", { expected: expectedAmount, paid: paidAmount });
          await adminClient.from("system_logs").insert({
            level: "error", source: "stripe-webhook",
            message: `Amount mismatch: expected ${expectedAmount}, paid ${paidAmount}`,
            metadata: { booking_id: bookingId, user_id: userId },
          });
          throw new Error("Amount mismatch");
        }

        await adminClient.from("bookings")
          .update({ status: "confirmed", session_status: "confirmed" })
          .eq("id", bookingId);

        await adminClient.from("payment_records")
          .update({ status: "completed", stripe_payment_intent: session.payment_intent as string })
          .eq("stripe_session_id", session.id);

        await adminClient.from("notifications").insert({
          user_id: userId,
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
      }

      // Handle subscription payment
      if (paymentType === "subscription" && planId) {
        if (session.mode !== "subscription" || (session.currency || "").toLowerCase() !== "sar") {
          throw new Error("Invalid subscription payment session");
        }

        const { data: planForPayment } = await adminClient
          .from("subscription_plans")
          .select("price, sessions_count")
          .eq("id", planId)
          .single();

        const expectedSubtotal = Math.round(Number(planForPayment?.price || 0) * 100);
        if (
          !planForPayment ||
          expectedSubtotal <= 0 ||
          session.amount_subtotal !== expectedSubtotal ||
          sessionsCount !== Number(planForPayment.sessions_count)
        ) {
          console.error("Subscription payment mismatch", {
            sessionId: session.id,
            planId,
            expectedSubtotal,
            amountSubtotal: session.amount_subtotal,
            sessionsCount,
          });
          throw new Error("Subscription payment mismatch");
        }

        // One atomic, idempotent step in the database: carries over the minutes still left on the
        // student's active packages, creates the new package, deactivates the old ones. If it fails
        // we throw, the event is marked failed and retried, and the old packages stay untouched.
        const { data: activation, error: activationError } = await adminClient.rpc("activate_package", {
          p_user_id: userId,
          p_plan_id: planId,
          p_provider: "stripe",
          p_external_ref: session.id,
        });
        if (activationError || !activation?.subscription_id) {
          throw new Error("Package activation failed: " + (activationError?.message ?? "no subscription returned"));
        }
        const alreadyActivated = activation.already_activated === true;
        const totalMinutes = Number(activation.plan_minutes) || 0;
        const grantedMinutes = totalMinutes + (Number(activation.carried_minutes) || 0);
        const insertedSub = { id: activation.subscription_id as string };

        // Marked completed only AFTER the package exists, so a crash before this point is retried
        // instead of being skipped by the duplicate check at the top.
        const { error: completeError } = await adminClient.from("payment_records")
          .update({ status: "completed", stripe_payment_intent: session.payment_intent as string || session.subscription as string })
          .eq("stripe_session_id", session.id);
        if (completeError) throw completeError;

        // Issue ONE invoice per package purchase (ZATCA-compliant)
        try {
          const totalAmount = (session.amount_total || 0) / 100;
          const vatRate = 0.15;
          const netAmount = +(totalAmount / (1 + vatRate)).toFixed(2);
          const vatAmount = +(totalAmount - netAmount).toFixed(2);
          const hoursPurchased = +(totalMinutes / 60).toFixed(2);

          const { data: paymentRec } = await adminClient.from("payment_records")
            .select("id").eq("stripe_session_id", session.id).maybeSingle();

          const { data: invRow } = await adminClient.from("invoices").insert({
            student_id: userId,
            plan_id: planId,
            subscription_id: insertedSub?.id ?? null,
            payment_record_id: paymentRec?.id ?? null,
            stripe_session_id: session.id,
            hours_purchased: hoursPurchased,
            total_amount: totalAmount,
            vat_rate: vatRate,
            vat_amount: vatAmount,
            net_amount: netAmount,
            currency: (session.currency || "sar").toUpperCase(),
            zatca_status: "pending",
          }).select("id, invoice_number").single();

          // Build a simple QR payload (placeholder until ZATCA submission flow runs)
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
            await attachInvoicePdf(adminClient, invRow.id);
          }
        } catch (e) {
          console.error("Failed to issue invoice:", e);
          await adminClient.from("system_logs").insert({
            level: "error", source: "stripe-webhook",
            message: "Failed to issue invoice on package purchase",
            metadata: { session_id: session.id, user_id: userId, error: String(e) },
          });
        }

        if (!alreadyActivated) await adminClient.from("notifications").insert({
          user_id: userId,
          title: "تم تفعيل اشتراكك! 🎉",
          body: `تم تفعيل باقتك بنجاح. رصيدك ${grantedMinutes} دقيقة.`,
          type: "payment",
        });

        await adminClient.from("system_logs").insert({
          level: "info",
          source: "stripe-webhook",
          message: `Subscription activated for user ${userId}`,
          metadata: { session_id: session.id, plan_id: planId, sessions_count: sessionsCount },
          user_id: userId,
        });
      }
    }

    if (event.type === "invoice.payment_succeeded") {
      const invoice = event.data.object as any;
      if (invoice.billing_reason === "subscription_cycle" && invoice.subscription) {
        const subscription = await stripe.subscriptions.retrieve(invoice.subscription as string);
        const userId = subscription.metadata?.user_id;
        const planId = subscription.metadata?.plan_id;
        const sessionsCount = parseInt(subscription.metadata?.sessions_count ?? "0");

        if (userId && planId && sessionsCount > 0) {
          // Same checks as the first checkout: only a paid SAR invoice that matches the plan price in
          // the database grants minutes. A mismatch throws (event marked failed, nothing granted).
          const { data: planForRenewal } = await adminClient
            .from("subscription_plans")
            .select("price")
            .eq("id", planId)
            .single();
          const expectedRenewalSubtotal = Math.round(Number(planForRenewal?.price || 0) * 100);
          if (
            !planForRenewal ||
            expectedRenewalSubtotal <= 0 ||
            (invoice.currency || "").toLowerCase() !== "sar" ||
            !(Number(invoice.amount_paid) > 0) ||
            invoice.subtotal !== expectedRenewalSubtotal
          ) {
            console.error("Subscription renewal mismatch", {
              invoiceId: invoice.id,
              planId,
              expectedRenewalSubtotal,
              invoiceSubtotal: invoice.subtotal,
              amountPaid: invoice.amount_paid,
              currency: invoice.currency,
            });
            throw new Error("Subscription renewal mismatch");
          }

          const { data: activation2, error: activationError2 } = await adminClient.rpc("activate_package", {
            p_user_id: userId,
            p_plan_id: planId,
            p_provider: "stripe",
            p_external_ref: invoice.id,
          });
          if (activationError2 || !activation2?.subscription_id) {
            throw new Error("Renewal activation failed: " + (activationError2?.message ?? "no subscription returned"));
          }
          const alreadyActivated2 = activation2.already_activated === true;
          const totalMinutes2 = Number(activation2.plan_minutes) || 0;
          const grantedMinutes2 = totalMinutes2 + (Number(activation2.carried_minutes) || 0);
          const insertedSub2 = { id: activation2.subscription_id as string };

          // Issue ONE invoice for the renewal cycle
          try {
            const totalAmount2 = (invoice.amount_paid || 0) / 100;
            const vatRate = 0.15;
            const netAmount2 = +(totalAmount2 / (1 + vatRate)).toFixed(2);
            const vatAmount2 = +(totalAmount2 - netAmount2).toFixed(2);
            const hoursPurchased2 = +(totalMinutes2 / 60).toFixed(2);

            const { data: invRow2 } = await adminClient.from("invoices").insert({
              student_id: userId,
              plan_id: planId,
              subscription_id: insertedSub2?.id ?? null,
              stripe_session_id: invoice.id,
              hours_purchased: hoursPurchased2,
              total_amount: totalAmount2,
              vat_rate: vatRate,
              vat_amount: vatAmount2,
              net_amount: netAmount2,
              currency: (invoice.currency || "sar").toUpperCase(),
              zatca_status: "pending",
              metadata: { source: "subscription_renewal", stripe_invoice_id: invoice.id },
            }).select("id, invoice_number").single();

            if (invRow2?.id) {
              const qrPayload = JSON.stringify({
                invoice: invRow2.invoice_number,
                total: totalAmount2,
                vat: vatAmount2,
                issued_at: new Date().toISOString(),
              });
              await adminClient.from("invoices")
                .update({ qr_code: btoa(unescape(encodeURIComponent(qrPayload))) })
                .eq("id", invRow2.id);
              await attachInvoicePdf(adminClient, invRow2.id);
            }
          } catch (e) {
            console.error("Failed to issue renewal invoice:", e);
          }

          if (!alreadyActivated2) await adminClient.from("notifications").insert({
            user_id: userId,
            title: "تم تجديد اشتراكك! 🔄",
            body: `تم تجديد باقتك تلقائياً. رصيدك ${grantedMinutes2} دقيقة.`,
            type: "payment",
          });
        }
      }
    }

    if (event.type === "checkout.session.expired") {
      const session = event.data.object as Stripe.Checkout.Session;
      await adminClient.from("payment_records")
        .update({ status: "expired" })
        .eq("stripe_session_id", session.id);
    }

    if (event.type === "customer.subscription.deleted") {
      const subscription = event.data.object as Stripe.Subscription;
      const userId = subscription.metadata?.user_id;
      if (userId) {
        // Cancelling the auto-renewal ends the billing only. Packages have no expiry, so minutes the
        // student already paid for stay active until they are used up. Nothing is deactivated here.
        await adminClient.from("notifications").insert({
          user_id: userId,
          title: "تم إيقاف التجديد التلقائي 📋",
          body: "تم إيقاف التجديد التلقائي لاشتراكك. دقائقك المتبقية ما زالت متاحة لك حتى تنتهي.",
          type: "subscription_expired",
        });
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
