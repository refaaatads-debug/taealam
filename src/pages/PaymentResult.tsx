import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { CheckCircle, XCircle, Loader2 } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { MOYASAR_ENABLED } from "@/lib/moyasar";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";

// Moyasar redirects here after 3-D Secure with ?id=<payment id>&status=...&message=...
// The query string is only a hint. The result comes from verify-payment, which re-fetches
// the payment from the Moyasar API.
const PaymentResult = () => {
  const [params] = useSearchParams();
  const orderId = params.get("order");
  const paymentId = params.get("id");
  const [state, setState] = useState<"checking" | "paid" | "failed" | "pending">("checking");
  const [reason, setReason] = useState("");
  const ran = useRef(false);

  useEffect(() => {
    if (ran.current || !orderId) return;
    ran.current = true;
    (async () => {
      for (let attempt = 0; attempt < 4; attempt++) {
        const { data, error } = await supabase.functions.invoke("verify-payment", {
          body: { order_id: orderId, payment_id: paymentId },
        });
        if (!error && data?.ok) { setState("paid"); return; }
        if (!error && data && data.ok === false && data.status !== "pending") {
          setReason(data.reason || ""); setState("failed"); return;
        }
        await new Promise((r) => setTimeout(r, 2500));
      }
      setState("pending");
    })();
  }, [orderId, paymentId]);

  if (!MOYASAR_ENABLED || !orderId) return <Navigate to="/pricing" replace />;

  return (
    <div className="min-h-screen flex flex-col bg-background" dir="rtl">
      <Navbar />
      <main className="flex-1 container max-w-lg mx-auto px-4 py-10">
        <Card>
          <CardContent className="p-8 text-center space-y-4">
            {state === "checking" && (<><Loader2 className="mx-auto h-10 w-10 animate-spin text-secondary" /><p>جاري التحقق من الدفع...</p></>)}
            {state === "paid" && (
              <>
                <CheckCircle className="mx-auto h-12 w-12 text-green-600" />
                <h1 className="text-xl font-bold" data-testid="payment-paid">تم الدفع وتفعيل باقتك بنجاح</h1>
                <Button asChild><Link to="/student">الذهاب إلى لوحتي</Link></Button>
              </>
            )}
            {state === "failed" && (
              <>
                <XCircle className="mx-auto h-12 w-12 text-destructive" />
                <h1 className="text-xl font-bold" data-testid="payment-failed">لم تكتمل عملية الدفع</h1>
                {reason && <p className="text-sm text-muted-foreground">{reason}</p>}
                <Button asChild variant="outline"><Link to="/pricing">المحاولة مرة أخرى</Link></Button>
              </>
            )}
            {state === "pending" && (
              <>
                <Loader2 className="mx-auto h-10 w-10 text-amber-600" />
                <h1 className="text-lg font-bold">لم نتلقَّ تأكيد الدفع بعد</h1>
                <p className="text-sm text-muted-foreground">إذا تم الخصم من بطاقتك فسيتم تفعيل الباقة تلقائياً خلال دقائق.</p>
                <Button asChild variant="outline"><Link to="/student">لوحتي</Link></Button>
              </>
            )}
          </CardContent>
        </Card>
      </main>
      <Footer />
    </div>
  );
};

export default PaymentResult;
