import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0?bundle";
import { getAllowedOrigin, getCorsHeaders } from "../_shared/cors.ts";
import { checkEdgeRateLimit } from "../_shared/rate-limit.ts";

// Normalize a stored profile phone to E.164. Only confident Saudi formats are
// prefilled; anything ambiguous returns null and the payer block is omitted.
const normalizeMobile = (raw: string | null | undefined): string | null => {
  if (!raw) return null;
  const d = raw.replace(/[^\d+]/g, "");
  if (/^\+\d{10,15}$/.test(d)) return d;
  if (/^966\d{9}$/.test(d)) return `+${d}`;
  if (/^05\d{8}$/.test(d)) return `+966${d.slice(1)}`;
  if (/^5\d{8}$/.test(d)) return `+966${d}`;
  return null;
};

// AjelPay replaces Stripe as the sole payment provider (backend-only swap,
// function name kept so the frontend calls stay unchanged).

serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const rate = checkEdgeRateLimit(req, "wallet-topup", 5);
  if (!rate.allowed) {
    return new Response(JSON.stringify({ error: "طلبات كثيرة، حاول لاحقاً" }), {
      status: 429,
      headers: { ...corsHeaders, "Content-Type": "application/json", "Retry-After": String(rate.retryAfterSeconds) },
    });
  }

  try {
    const ajelpayKey = Deno.env.get("AJELPAY_API_KEY");
    const ajelpayBase = Deno.env.get("AJELPAY_BASE_URL") || "https://sandbox.api.ajelpay.app";
    if (!ajelpayKey) throw new Error("AjelPay not configured");

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!
    );

    const authHeader = req.headers.get("Authorization") || "";
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "غير مصرح" }), {
        status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    const { data: userData, error: userErr } = await supabase.auth.getUser(token);
    if (userErr || !userData.user) {
      return new Response(JSON.stringify({ error: "غير مصرح" }), {
        status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const user = userData.user;

    const { amount } = await req.json();
    const topupAmount = Number(amount);
    if (!topupAmount || topupAmount < 10 || topupAmount > 5000) {
      return new Response(
        JSON.stringify({ error: "المبلغ يجب أن يكون بين 10 و 5000 ريال" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const adminClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    // Create the pending payment record first; its id is the AjelPay reference
    // the webhook and the verify function use to match the confirmed invoice.
    const { data: record, error: recError } = await adminClient.from("payment_records").insert({
      user_id: user.id,
      amount: topupAmount,
      payment_type: "wallet_topup",
      status: "pending",
      metadata: { provider: "ajelpay" },
    }).select("id").single();
    if (recError || !record) throw new Error("Failed to record payment: " + recError?.message);

    // Prefill payer name + mobile when a usable phone exists.
    const { data: payerProfile } = await adminClient
      .from("profiles")
      .select("full_name, phone")
      .eq("user_id", user.id)
      .maybeSingle();
    const payerMobile = normalizeMobile(payerProfile?.phone);
    const payerName = (payerProfile?.full_name || "").trim();
    const payer = payerMobile
      ? {
          ...(payerName ? { name: payerName } : {}),
          mobile: payerMobile,
          ...(user.email ? { email: user.email } : {}),
        }
      : undefined;

    const origin = getAllowedOrigin(req.headers.get("origin"));
    const linkRes = await fetch(`${ajelpayBase}/v1/payment-links`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${ajelpayKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": record.id,
      },
      body: JSON.stringify({
        amount_minor: Math.round(topupAmount * 100),
        currency: "SAR",
        description: `شحن محفظة المعلم — ${topupAmount} ريال`,
        reference: record.id,
        return_url: `${origin}/teacher/wallet?topup=success`,
        ...(payer ? { payer } : {}),
      }),
    });
    const linkBody = await linkRes.text();
    if (!linkRes.ok) {
      console.error("AjelPay payment-link failed:", linkRes.status, linkBody);
      await adminClient.from("payment_records")
        .update({ status: "failed", metadata: { provider: "ajelpay", error_status: linkRes.status } })
        .eq("id", record.id);
      throw new Error("Payment link creation failed");
    }
    const link = JSON.parse(linkBody);

    await adminClient.from("payment_records")
      .update({ metadata: {
        provider: "ajelpay",
        payment_link_id: link.id,
        invoice_id: link.invoice_id ?? null,
      } })
      .eq("id", record.id);

    return new Response(
      JSON.stringify({ url: link.link_url, session_id: link.id }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err) {
    console.error("Wallet top-up error:", err);
    return new Response(
      JSON.stringify({ error: "تعذر إنشاء عملية شحن المحفظة" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
