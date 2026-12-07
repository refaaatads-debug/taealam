import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { loadMoyasar, MOYASAR_ENABLED } from "@/lib/moyasar";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { ShieldCheck, Lock, CreditCard, ArrowRight, Tag, X } from "lucide-react";
import { Input } from "@/components/ui/input";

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

type Summary = { amount: number; original: number; discount: number; planName: string; couponCode: string | null };

const PaymentCheckout = () => {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const planId = params.get("plan");
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [message, setMessage] = useState("");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [couponInput, setCouponInput] = useState("");
  const [couponError, setCouponError] = useState("");
  const [applying, setApplying] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const started = useRef(false);

  // Creates (or reuses) the server-side order, optionally with a coupon, and (re)draws the card form.
  const startOrder = async (coupon?: string): Promise<boolean> => {
    const { data, error } = await supabase.functions.invoke("create-order", { body: { plan_id: planId, ...(coupon ? { coupon_code: coupon } : {}) } });
    if (error || (!data?.order_id)) {
      const msg = await errorFrom(error, data?.error || "تعذر إنشاء الطلب");
      if (coupon) { setCouponError(msg); return false; }
      setMessage(msg); setStatus("error"); return false;
    }
    if (data.free) { navigate(`/payment/result?order=${data.order_id}`); return true; }
    try { await loadMoyasar(); } catch { setMessage("تعذر تحميل نموذج الدفع"); setStatus("error"); return false; }
    setSummary({
      amount: data.amount / 100, original: (data.original_amount ?? data.amount) / 100, discount: (data.discount ?? 0) / 100,
      // The description sent to Moyasar ends with the order id; never show that to the student.
      planName: data.plan_name || String(data.description || "").split(" - ")[0], couponCode: data.coupon_code ?? null,
    });
    setStatus("ready");
    // Remount the form container so the card form is drawn fresh for the new amount.
    setFormKey((k) => k + 1);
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
    }, 150);
    return true;
  };

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (!MOYASAR_ENABLED || !planId) { setMessage(UNAVAILABLE); setStatus("error"); return; }
    startOrder();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planId]);

  const applyCoupon = async () => {
    const code = couponInput.trim();
    if (!code) return;
    setApplying(true); setCouponError("");
    const ok = await startOrder(code);
    if (ok) setCouponInput("");
    setApplying(false);
  };
  const removeCoupon = async () => { setApplying(true); setCouponError(""); await startOrder(); setApplying(false); };

  const fmt = (n: number) => n.toLocaleString("ar-SA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const vat = summary ? summary.amount - summary.amount / 1.15 : 0;
  const net = summary ? summary.amount - vat : 0;

  return (
    <div className="min-h-screen flex flex-col bg-background" dir="rtl">
      <Navbar />
      <div className="gradient-hero text-primary-foreground">
        <div className="container max-w-4xl mx-auto px-4 py-8 flex items-center gap-3">
          <div className="h-11 w-11 rounded-2xl bg-white/15 flex items-center justify-center"><ShieldCheck className="h-6 w-6" /></div>
          <div>
            <h1 className="text-2xl font-black">إتمام الدفع</h1>
            <p className="text-sm text-white/80">دفع آمن ومشفّر. تُفعَّل باقتك فور نجاح العملية.</p>
          </div>
        </div>
      </div>
      <main className="flex-1 container max-w-4xl mx-auto px-4 py-8">
        {status === "loading" && <p className="text-center text-muted-foreground py-16">جاري تجهيز الطلب...</p>}
        {status === "error" && (
          <Card className="max-w-lg mx-auto"><CardContent className="p-6 space-y-3">
            <p className="text-destructive font-semibold" role="alert">{message}</p>
            <Button variant="outline" onClick={() => navigate("/pricing")}>العودة إلى الباقات</Button>
          </CardContent></Card>
        )}
        <div className={status === "ready" && summary ? "grid gap-6 md:grid-cols-5 items-start" : "hidden"}>
          {summary && (
            <Card className="md:col-span-2 md:order-2 overflow-hidden border-0 shadow-card">
              <div className="gradient-cta h-1.5" />
              <CardContent className="p-6 space-y-4">
                <h2 className="font-bold text-foreground">ملخص الطلب</h2>
                <div className="rounded-xl bg-accent text-accent-foreground px-4 py-3 font-black">{summary.planName}</div>
                <div className="space-y-2">
                  {summary.couponCode ? (
                    <div className="flex items-center justify-between rounded-xl border border-secondary/40 bg-accent px-3 py-2 text-sm">
                      <span className="flex items-center gap-1.5 font-bold text-accent-foreground" dir="ltr"><Tag className="h-4 w-4" />{summary.couponCode}</span>
                      <button type="button" disabled={applying} onClick={removeCoupon} className="text-muted-foreground hover:text-destructive" aria-label="إزالة الكوبون"><X className="h-4 w-4" /></button>
                    </div>
                  ) : (
                    <div className="flex gap-2">
                      <Input value={couponInput} onChange={(e) => setCouponInput(e.target.value.toUpperCase())} onKeyDown={(e) => e.key === "Enter" && applyCoupon()}
                        placeholder="لديك كود خصم؟" className="rounded-xl font-mono" dir="ltr" data-testid="coupon-input" />
                      <Button type="button" variant="outline" className="rounded-xl shrink-0" disabled={applying || !couponInput.trim()} onClick={applyCoupon} data-testid="coupon-apply">تطبيق</Button>
                    </div>
                  )}
                  {couponError && <p className="text-xs text-destructive" role="alert" data-testid="coupon-error">{couponError}</p>}
                </div>
                <dl className="space-y-2 text-sm">
                  {summary.discount > 0 && (
                    <>
                      <div className="flex justify-between"><dt className="text-muted-foreground">سعر الباقة</dt><dd className="line-through text-muted-foreground">{fmt(summary.original)} ر.س</dd></div>
                      <div className="flex justify-between text-secondary font-bold"><dt>الخصم</dt><dd>- {fmt(summary.discount)} ر.س</dd></div>
                    </>
                  )}
                  <div className="flex justify-between"><dt className="text-muted-foreground">المبلغ قبل الضريبة</dt><dd>{fmt(net)} ر.س</dd></div>
                  <div className="flex justify-between"><dt className="text-muted-foreground">ضريبة القيمة المضافة (15%)</dt><dd>{fmt(vat)} ر.س</dd></div>
                  <div className="flex justify-between border-t pt-3 text-base font-black text-primary"><dt>الإجمالي</dt><dd>{fmt(summary.amount)} ر.س</dd></div>
                </dl>
                <p className="text-xs text-muted-foreground flex items-center gap-1.5"><Lock className="h-3.5 w-3.5" />بياناتك البنكية لا تُحفظ لدينا.</p>
              </CardContent>
            </Card>
          )}
          <Card className="md:col-span-3 md:order-1 border-0 shadow-card">
            <CardContent className="p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-bold text-foreground flex items-center gap-2"><CreditCard className="h-5 w-5 text-primary" />بيانات البطاقة</h2>
                <span className="text-xs text-muted-foreground">مدى · فيزا · ماستركارد</span>
              </div>
              <div key={formKey} className="mysr-form checkout-form" />
              <button type="button" onClick={() => navigate("/pricing")} className="text-xs text-muted-foreground hover:text-primary inline-flex items-center gap-1">
                <ArrowRight className="h-3 w-3" />العودة إلى الباقات
              </button>
            </CardContent>
          </Card>
        </div>
        {status !== "ready" && <div className="mysr-form hidden" />}
      </main>
      <Footer />
    </div>
  );
};

export default PaymentCheckout;
