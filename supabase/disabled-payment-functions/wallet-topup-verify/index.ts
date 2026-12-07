import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0?bundle";
import { getCorsHeaders } from "../_shared/cors.ts";
import { checkEdgeRateLimit } from "../_shared/rate-limit.ts";

// AjelPay replaces Stripe as the sole payment provider (backend-only swap,
// function name kept so the frontend calls stay unchanged).
//
// The frontend lands back on /teacher/wallet?topup=success without any
// provider id in the URL, so this function resolves the user's own latest
// pending wallet_topup payment record. An optional `sessionId` (the AjelPay
// payment-link id returned by wallet-topup) is still accepted for backward
// compatibility. The AjelPay webhook also credits the wallet; both paths are
// idempotent via the payment record status and the credit RPC's unique key.

serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const rate = checkEdgeRateLimit(req, "wallet-topup-verify", 10);
  if (!rate.allowed) {
    return new Response(JSON.stringify({ error: "طلبات كثيرة، حاول لاحقاً" }), {
      status: 429,
      headers: { ...corsHeaders, "Content-Type": "application/json", "Retry-After": String(rate.retryAfterSeconds) },
    });
  }

  try {
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { auth: { persistSession: false } }
    );

    const authHeader = req.headers.get("Authorization") || "";
    if (!authHeader) throw new Error("Missing auth");
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    const { data: userData } = await supabase.auth.getUser(token);
    if (!userData.user) throw new Error("Unauthorized");
    const user = userData.user;

    let sessionId: string | null = null;
    try {
      const body = await req.json();
      sessionId = body?.sessionId ?? null;
    } catch { /* empty body is fine */ }

    // Resolve the payment record: by payment-link id when given, otherwise the
    // user's most recent pending/completed wallet top-up.
    let record: any = null;
    if (sessionId) {
      const { data } = await supabase.from("payment_records")
        .select("id, user_id, amount, status, metadata")
        .eq("payment_type", "wallet_topup")
        .filter("metadata->>payment_link_id", "eq", sessionId)
        .maybeSingle();
      record = data;
    }
    if (!record) {
      const { data } = await supabase.from("payment_records")
        .select("id, user_id, amount, status, metadata")
        .eq("payment_type", "wallet_topup")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      record = data;
    }

    if (!record || record.user_id !== user.id) {
      return new Response(
        JSON.stringify({ success: false, status: "not_found" }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const getBalance = async () => {
      const { data: w } = await supabase
        .from("wallets")
        .select("balance")
        .eq("user_id", user.id)
        .maybeSingle();
      return w?.balance;
    };

    // Idempotency: already credited by the webhook or a previous verify call
    if (record.status === "completed") {
      return new Response(
        JSON.stringify({ success: true, alreadyCredited: true, balance: await getBalance() }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Confirm the invoice is really paid with AjelPay before crediting
    const ajelpayKey = Deno.env.get("AJELPAY_API_KEY");
    const ajelpayBase = Deno.env.get("AJELPAY_BASE_URL") || "https://sandbox.api.ajelpay.app";
    if (!ajelpayKey) throw new Error("AjelPay not configured");

    const invoiceId = record.metadata?.invoice_id;
    if (!invoiceId) {
      return new Response(
        JSON.stringify({ success: false, status: "pending" }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    const invRes = await fetch(`${ajelpayBase}/v1/invoices/${invoiceId}`, {
      headers: { "Authorization": `Bearer ${ajelpayKey}` },
    });
    if (!invRes.ok) throw new Error("Invoice fetch failed: " + invRes.status);
    const invoice = await invRes.json();

    const amount = Number(record.amount || 0);
    const paidMinor = Number(invoice.paid_minor || 0);
    const outstandingMinor = Number(invoice.outstanding_minor || 0);
    if (
      (invoice.currency || "").toUpperCase() !== "SAR" ||
      paidMinor <= 0 ||
      outstandingMinor > 0
    ) {
      return new Response(
        JSON.stringify({ success: false, status: "pending" }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (
      !Number.isFinite(amount) ||
      amount < 10 ||
      amount > 5000 ||
      paidMinor !== Math.round(amount * 100)
    ) {
      console.error("Wallet top-up amount mismatch:", {
        recordId: record.id, recordAmount: amount, paidMinor,
      });
      return new Response(
        JSON.stringify({ success: false, error: "قيمة عملية الشحن غير صالحة" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const { data: newBalance, error: creditError } = await supabase.rpc("credit_wallet_balance", {
      _user_id: user.id,
      _amount: amount,
      _stripe_session_id: invoiceId,
      _description: `شحن محفظة (${amount} ريال)`,
    });

    if (creditError) {
      if (creditError.code === "23505") {
        return new Response(
          JSON.stringify({ success: true, alreadyCredited: true, balance: await getBalance() }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      throw creditError;
    }

    await supabase.from("payment_records")
      .update({ status: "completed", metadata: { ...(record.metadata || {}), credited_via: "verify" } })
      .eq("id", record.id)
      .eq("status", "pending");

    return new Response(
      JSON.stringify({ success: true, balance: newBalance, credited: amount }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err) {
    console.error("Wallet top-up verification error:", err);
    return new Response(
      JSON.stringify({ success: false, error: "تعذر التحقق من عملية الشحن" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
