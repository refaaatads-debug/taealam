import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { getCorsHeaders } from "../_shared/cors.ts";

// Payments are switched off (decision 2026-12-07). The previous implementation
// is kept in supabase/disabled-payment-functions/create-session-checkout/index.ts.
serve((req) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  return new Response(
    JSON.stringify({ error: "الدفع الإلكتروني غير متاح حالياً، سنعلمك فور تفعيله", code: "PAYMENTS_UNAVAILABLE" }),
    { status: 410, headers: { ...corsHeaders, "Content-Type": "application/json" } },
  );
});
