import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0?bundle";
import { getAllowedOrigin, getCorsHeaders } from "../_shared/cors.ts";
import { checkEdgeRateLimit } from "../_shared/rate-limit.ts";

const PAYMENTS_UNAVAILABLE_MSG = "الدفع الإلكتروني غير متاح حالياً، سنعلمك فور تفعيله";

// Payments are switched off (decision 2026-12-07). Only the free plan is
// served here; any paid plan returns PAYMENTS_UNAVAILABLE. The previous
// AjelPay implementation is kept in supabase/disabled-payment-functions/.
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

    // Paid plans: payment gateway is disabled.
    return new Response(JSON.stringify({ error: PAYMENTS_UNAVAILABLE_MSG, code: "PAYMENTS_UNAVAILABLE" }), {
      status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("Checkout error:", e);
    return new Response(JSON.stringify({ error: "تعذر إتمام العملية. حاول مرة أخرى." }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
