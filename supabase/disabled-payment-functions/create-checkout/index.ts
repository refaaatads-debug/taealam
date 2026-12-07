import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0?bundle";
import { getAllowedOrigin, getCorsHeaders } from "../_shared/cors.ts";
import { checkEdgeRateLimit } from "../_shared/rate-limit.ts";
import { validateCoupon } from "../_shared/coupons.ts";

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
  const rate = checkEdgeRateLimit(req, "create-checkout", 5);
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

    const authHeader = req.headers.get("Authorization") || "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!token) {
      return new Response(JSON.stringify({ error: "غير مصرح" }), {
        status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!
    );
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) {
      return new Response(JSON.stringify({ error: "غير مصرح" }), {
        status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body = await req.json();
    const { plan_id } = body;
    const coupon_code = body.coupon_code || body.promo_code;
    if (!plan_id) {
      return new Response(JSON.stringify({ error: "plan_id مطلوب" }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const adminClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );
    {
      const { data: __pc } = await adminClient.rpc("student_profile_complete", { _user_id: user.id });
      if (__pc === false) {
        return new Response(JSON.stringify({ error: "PROFILE_INCOMPLETE", message: "يجب استكمال بياناتك الشخصية (الاسم ورقم الجوال والمرحلة الدراسية) قبل الاشتراك أو الحجز" }), {
          status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    }
    const { data: plan } = await adminClient.from("subscription_plans").select("*").eq("id", plan_id).single();
    if (!plan) {
      return new Response(JSON.stringify({ error: "الباقة غير موجودة" }), {
        status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Handle FREE plans — activate directly without payment
    if (plan.price <= 0) {
      const { data: profile } = await adminClient
        .from("profiles")
        .select("free_trial_used")
        .eq("user_id", user.id)
        .single();

      if (profile?.free_trial_used === true) {
        return new Response(JSON.stringify({ free: true, eligible: false, error: "لقد استخدمت الباقة المجانية من قبل. يمكنك الاشتراك في باقة مدفوعة." }), {
          status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const endsAt = new Date();
      endsAt.setDate(endsAt.getDate() + 30);

      const sessionDuration = plan.session_duration_minutes || 45;
      const totalMinutes = plan.sessions_count * sessionDuration;
      const { error: freeInsErr } = await adminClient.from("user_subscriptions").insert({
        user_id: user.id,
        plan_id: plan.id,
        sessions_remaining: plan.sessions_count,
        total_hours: totalMinutes / 60,
        remaining_minutes: totalMinutes,
        ends_at: endsAt.toISOString(),
        is_active: true,
      });
      if (freeInsErr) {
        if (String(freeInsErr.message || "").includes("free_package_already_claimed")) {
          await adminClient.from("profiles").update({ free_trial_used: true }).eq("user_id", user.id);
          return new Response(JSON.stringify({ free: true, eligible: false, error: "لقد استخدمت الباقة المجانية من قبل. يمكنك الاشتراك في باقة مدفوعة." }), {
            status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        throw freeInsErr;
      }

      await adminClient.from("profiles").update({ free_trial_used: true }).eq("user_id", user.id);

      await adminClient.from("notifications").insert({
        user_id: user.id,
        title: "تم تفعيل باقتك المجانية! 🎉",
        body: `لديك ${plan.sessions_count} حصة متاحة. استمتع بالتعلم!`,
        type: "payment",
      });

      return new Response(JSON.stringify({ free: true, activated: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Optional coupon: validated server-side against the local coupon tables;
    // the discount is applied before the AjelPay link is created. The final
    // amount is stored on the payment record, and the webhook verifies the
    // paid invoice against that stored amount (never the raw plan price).
    let finalAmount = Number(plan.price);
    let couponMeta: Record<string, unknown> = {};
    if (coupon_code) {
      const coupon = await validateCoupon(adminClient, coupon_code, finalAmount);
      if (!coupon.ok) {
        return new Response(JSON.stringify({ error: coupon.error }), {
          status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      finalAmount = coupon.finalAmount;
      couponMeta = {
        coupon_code: coupon.code,
        coupon_id: coupon.couponId,
        coupon_code_id: coupon.codeId,
        original_amount: Number(plan.price),
        discount_amount: coupon.discountAmount,
      };
    }

    // Create the pending payment record first; its id is the AjelPay reference
    // the webhook uses to match the confirmed invoice back to this user/plan.
    const { data: record, error: recError } = await adminClient.from("payment_records").insert({
      user_id: user.id,
      amount: finalAmount,
      payment_type: "subscription",
      plan_id: plan.id,
      status: "pending",
      metadata: { provider: "ajelpay", sessions_count: plan.sessions_count, ...couponMeta },
    }).select("id").single();
    if (recError || !record) throw new Error("Failed to record payment: " + recError?.message);

    // Prefill payer name + mobile (AjelPay payment-links `payer` field) so the
    // customer lands on the hosted checkout with both filled and goes straight
    // to phone OTP. Fall back to no payer block when no usable phone exists.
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
          // Stored as payer_prefill.email on the link (used by AjelPay for receipts);
          // the hosted checkout form itself shows only name + mobile.
          ...(user.email ? { email: user.email } : {}),
        }
      : undefined;

    const appOrigin = getAllowedOrigin(req.headers.get("origin"));
    const linkRes = await fetch(`${ajelpayBase}/v1/payment-links`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${ajelpayKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": record.id,
      },
      body: JSON.stringify({
        amount_minor: Math.round(finalAmount * 100),
        currency: "SAR",
        description: plan.name_ar || `باقة ${plan.tier}`,
        reference: record.id,
        return_url: `${appOrigin}/payment-success`,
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
        sessions_count: plan.sessions_count,
        ...couponMeta,
        payment_link_id: link.id,
        invoice_id: link.invoice_id ?? null,
      } })
      .eq("id", record.id);

    return new Response(JSON.stringify({ url: link.link_url, session_id: link.id }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("Checkout error:", e);
    return new Response(JSON.stringify({ error: "تعذر إنشاء جلسة الدفع" }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
