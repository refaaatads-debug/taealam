import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { loadMoyasar, MOYASAR_ENABLED } from "@/lib/moyasar";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";

const UNAVAILABLE = "الدفع الإلكتروني غير متاح حالياً، سنعلمك فور تفعيله";

const errorFrom = async (error: any, fallback: string) => {
  try {
    const ctx = error?.context;
    if (ctx instanceof Response) {
      const body = await ctx.json();
      return body?.message || body?.error || fallback;
    }
  } catch { /* fallback */ }
  return fallback;
};

const PaymentCheckout = () => {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const planId = params.get("plan");
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [message, setMessage] = useState("");
  const [summary, setSummary] = useState<{ amount: number; description: string } | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    (async () => {
      if (!MOYASAR_ENABLED || !planId) { setMessage(UNAVAILABLE); setStatus("error"); return; }
      const { data, error } = await supabase.functions.invoke("create-order", { body: { plan_id: planId } });
      if (error || !data?.order_id) {
        setMessage(await errorFrom(error, data?.error || "تعذر إنشاء الطلب"));
        setStatus("error");
        return;
      }
      try {
        await loadMoyasar();
      } catch {
        setMessage("تعذر تحميل نموذج الدفع"); setStatus("error"); return;
      }
      setSummary({ amount: data.amount / 100, description: data.description });
      setStatus("ready");
      // Wait one tick so the form container is in the DOM.
      setTimeout(() => {
        window.Moyasar!.init({
          element: ".mysr-form",
          amount: data.amount,
          currency: data.currency,
          description: data.description,
          publishable_api_key: data.publishable_key,
          callback_url: `${window.location.origin}/payment/result?order=${data.order_id}`,
          methods: ["creditcard"],
          supported_networks: ["visa", "mastercard", "mada"],
          language: "ar",
          metadata: { order_id: data.order_id },
          // Save the payment id before the 3-D Secure redirect so it can be verified later.
          on_completed: async (payment: { id: string }) => {
            await supabase.functions.invoke("save-payment", { body: { order_id: data.order_id, payment_id: payment.id } });
          },
        });
      }, 0);
    })();
  }, [planId]);

  return (
    <div className="min-h-screen flex flex-col bg-background" dir="rtl">
      <Navbar />
      <main className="flex-1 container max-w-lg mx-auto px-4 py-10">
        <Card>
          <CardContent className="p-6 space-y-4">
            <h1 className="text-xl font-bold text-foreground">إتمام الدفع</h1>
            {status === "loading" && <p className="text-muted-foreground">جاري تجهيز الطلب...</p>}
            {status === "error" && (
              <div className="space-y-3">
                <p className="text-destructive font-semibold" role="alert">{message}</p>
                <Button variant="outline" onClick={() => navigate("/pricing")}>العودة إلى الباقات</Button>
              </div>
            )}
            {status === "ready" && summary && (
              <p className="text-sm text-muted-foreground">{summary.description} - {summary.amount} ر.س</p>
            )}
            <div className={`mysr-form ${status === "ready" ? "" : "hidden"}`} />
          </CardContent>
        </Card>
      </main>
      <Footer />
    </div>
  );
};

export default PaymentCheckout;
