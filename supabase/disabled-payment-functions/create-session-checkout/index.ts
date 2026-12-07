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
  const rate = checkEdgeRateLimit(req, "create-session-checkout", 10);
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
    const { booking_id } = body;
    const coupon_code = body.coupon_code || body.promo_code;
    if (!booking_id) {
      return new Response(JSON.stringify({ error: "بيانات ناقصة" }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // SECURITY: Fetch booking from DB to get the real price — never trust client amount
    const adminClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    const { data: booking, error: bookingError } = await adminClient.from("bookings")
      .select("id, price, student_id, teacher_id, status")
      .eq("id", booking_id)
      .single();

    if (bookingError || !booking) {
      return new Response(JSON.stringify({ error: "الحجز غير موجود" }), {
        status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Verify the user owns this booking
    if (booking.student_id !== user.id) {
      return new Response(JSON.stringify({ error: "غير مصرح بالدفع لهذا الحجز" }), {
        status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    {
      const { data: __pc } = await adminClient.rpc("student_profile_complete", { _user_id: user.id });
      if (__pc === false) {
        return new Response(JSON.stringify({ error: "PROFILE_INCOMPLETE", message: "يجب استكمال بياناتك الشخصية (الاسم ورقم الجوال والمرحلة الدراسية) قبل الاشتراك أو الحجز" }), {
          status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    }
    // Don't allow paying for already confirmed bookings
    if (booking.status === "confirmed" || booking.status === "completed") {
      return new Response(JSON.stringify({ error: "الحجز مؤكد بالفعل" }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const bookingAmount = booking.price || 0;
    if (bookingAmount <= 0) {
      return new Response(JSON.stringify({ error: "سعر الحجز غير صالح" }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Optional coupon: validated server-side; the discount is applied before
    // the AjelPay link is created and the final amount stored on the record.
    let amount = bookingAmount;
    let couponMeta: Record<string, unknown> = {};
    if (coupon_code) {
      const coupon = await validateCoupon(adminClient, coupon_code, amount);
      if (!coupon.ok) {
        return new Response(JSON.stringify({ error: coupon.error }), {
          status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      amount = coupon.finalAmount;
      couponMeta = {
        coupon_code: coupon.code,
        coupon_id: coupon.couponId,
        coupon_code_id: coupon.codeId,
        original_amount: bookingAmount,
        discount_amount: coupon.discountAmount,
      };
    }

    // Get teacher name for description
    const { data: teacherProfile } = await adminClient.from("profiles")
      .select("full_name")
      .eq("user_id", booking.teacher_id)
      .single();

    const description = `حصة مع ${teacherProfile?.full_name || "معلم"}`;

    // Create the pending payment record first; its id is the AjelPay reference
    // the webhook uses to match the confirmed invoice back to this booking.
    const { data: record, error: recError } = await adminClient.from("payment_records").insert({
      user_id: user.id,
      booking_id,
      amount,
      payment_type: "session",
      status: "pending",
      metadata: { provider: "ajelpay", ...couponMeta },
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
        amount_minor: Math.round(amount * 100),
        currency: "SAR",
        description: `حجز حصة خصوصية — ${description}`,
        reference: record.id,
        return_url: `${appOrigin}/payment-success?booking=${booking_id}`,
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
        ...couponMeta,
        payment_link_id: link.id,
        invoice_id: link.invoice_id ?? null,
      } })
      .eq("id", record.id);

    return new Response(JSON.stringify({ url: link.link_url, session_id: link.id }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("Session checkout error:", e);
    return new Response(JSON.stringify({ error: "تعذر إنشاء جلسة الدفع" }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
