import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0?bundle";
import { getCorsHeaders } from "../_shared/cors.ts";
import { checkEdgeRateLimit } from "../_shared/rate-limit.ts";

// Local coupon manager (AjelPay has no coupon API). Coupons/codes live in
// public.coupons + public.coupon_codes; create-checkout and
// create-session-checkout validate and apply them server-side. Response
// shapes mirror the old Stripe version so the admin UI keeps working.

serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const rate = checkEdgeRateLimit(req, "manage-coupons", 10);
  if (!rate.allowed) {
    return new Response(JSON.stringify({ error: "طلبات كثيرة، حاول لاحقاً" }), {
      status: 429,
      headers: { ...corsHeaders, "Content-Type": "application/json", "Retry-After": String(rate.retryAfterSeconds) },
    });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) throw new Error("No authorization header");
    const token = authHeader.replace("Bearer ", "");

    const supabaseClient = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
    );

    const { data: { user: claimsUser }, error: claimsError } = await supabaseClient.auth.getUser(token);
    if (claimsError || !claimsUser?.id) {
      console.error("Auth getClaims failed:", claimsError);
      throw new Error("Authentication failed");
    }
    const userId = claimsUser.id;

    const { data: roleData } = await supabaseClient
      .from("user_roles")
      .select("role")
      .eq("user_id", userId)
      .eq("role", "admin")
      .maybeSingle();

    if (!roleData) throw new Error("Unauthorized: Admin access required");

    const { action, ...params } = await req.json();

    const toPromoShape = (row: any) => ({
      id: row.id,
      code: row.code,
      active: row.active,
      max_redemptions: row.max_redemptions,
      times_redeemed: row.times_redeemed,
      expires_at: row.expires_at ? Math.floor(new Date(row.expires_at).getTime() / 1000) : null,
    });

    switch (action) {
      case "list": {
        const { data: coupons, error } = await supabaseClient
          .from("coupons")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(50);
        if (error) throw error;
        const { data: codes, error: codesError } = await supabaseClient
          .from("coupon_codes")
          .select("*")
          .order("created_at", { ascending: false });
        if (codesError) throw codesError;
        const shaped = (coupons || []).map((c: any) => ({
          id: c.id,
          name: c.name,
          percent_off: c.percent_off ? Number(c.percent_off) : null,
          amount_off: c.amount_off,
          currency: c.currency,
          duration: c.duration,
          duration_in_months: c.duration_in_months,
          valid: c.valid,
          times_redeemed: c.times_redeemed,
          promotion_codes: (codes || []).filter((p: any) => p.coupon_id === c.id).map(toPromoShape),
        }));
        return new Response(JSON.stringify({ coupons: shaped }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      case "create": {
        const { name, percent_off, amount_off, duration, duration_in_months, code, max_redemptions, expires_at } = params;
        if (!name || !code) {
          return new Response(JSON.stringify({ error: "الاسم والكود مطلوبان" }), {
            status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        if (!percent_off && !amount_off) {
          return new Response(JSON.stringify({ error: "قيمة الخصم مطلوبة" }), {
            status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        const { data: coupon, error: couponError } = await supabaseClient
          .from("coupons")
          .insert({
            name,
            percent_off: percent_off ? Number(percent_off) : null,
            amount_off: amount_off ? Math.round(Number(amount_off) * 100) : null, // SAR -> halalas
            currency: "sar",
            duration: duration || "once",
            duration_in_months: duration === "repeating" && duration_in_months ? Number(duration_in_months) : null,
          })
          .select()
          .single();
        if (couponError) throw couponError;

        const { data: promoCode, error: promoError } = await supabaseClient
          .from("coupon_codes")
          .insert({
            coupon_id: coupon.id,
            code: String(code).toUpperCase(),
            max_redemptions: max_redemptions ? Number(max_redemptions) : null,
            expires_at: expires_at ? new Date(expires_at).toISOString() : null,
          })
          .select()
          .single();
        if (promoError) {
          await supabaseClient.from("coupons").delete().eq("id", coupon.id);
          if (promoError.code === "23505") {
            return new Response(JSON.stringify({ error: "هذا الكود مستخدم من قبل" }), {
              status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
            });
          }
          throw promoError;
        }

        return new Response(JSON.stringify({ coupon, promotion_code: toPromoShape(promoCode) }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      case "deactivate":
      case "activate": {
        const { promotion_code_id } = params;
        const { data: updated, error } = await supabaseClient
          .from("coupon_codes")
          .update({ active: action === "activate" })
          .eq("id", promotion_code_id)
          .select()
          .single();
        if (error) throw error;
        return new Response(JSON.stringify({ promotion_code: toPromoShape(updated) }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      case "delete": {
        const { coupon_id } = params;
        const { error } = await supabaseClient.from("coupons").delete().eq("id", coupon_id);
        if (error) throw error;
        return new Response(JSON.stringify({ deleted: true }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      default:
        return new Response(JSON.stringify({ error: "Invalid action" }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
          status: 400,
        });
    }
  } catch (error) {
    console.error("manage-coupons error:", error);
    return new Response(JSON.stringify({ error: "تعذر إدارة الكوبونات" }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 500,
    });
  }
});
