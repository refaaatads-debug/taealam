import { useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { Copy, Loader2, Percent, DollarSign, Plus, Tag, ToggleLeft, ToggleRight, Trash2 } from "lucide-react";

interface Coupon {
  id: string; code: string; name: string; discount_type: "percent" | "amount"; discount_value: number;
  max_redemptions: number | null; redeemed_count: number; expires_at: string | null; is_active: boolean; created_at: string;
}

const emptyForm = { name: "", code: "", discount_type: "percent" as "percent" | "amount", discount_value: 10, max_redemptions: 0, expires_at: "" };

// Coupons live in our own tables (coupons / coupon_redemptions); admins manage them through RLS.
const CouponsManagementTab = () => {
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const db = supabase as any;

  const load = async () => {
    const { data, error } = await db.from("discount_coupons").select("*").order("created_at", { ascending: false });
    if (error) toast.error("تعذر تحميل الكوبونات");
    setCoupons((data as Coupon[]) || []);
    setLoading(false);
  };
  useEffect(() => { load(); }, []);

  const create = async () => {
    const code = form.code.trim().toUpperCase();
    if (!code || !form.name.trim()) { toast.error("أدخل اسم الكوبون والكود"); return; }
    if (!(form.discount_value > 0) || (form.discount_type === "percent" && form.discount_value > 100)) { toast.error("قيمة الخصم غير صالحة"); return; }
    setSaving(true);
    const { data: u } = await supabase.auth.getUser();
    const { error } = await db.from("discount_coupons").insert({
      code, name: form.name.trim(), discount_type: form.discount_type, discount_value: form.discount_value,
      max_redemptions: form.max_redemptions > 0 ? form.max_redemptions : null,
      expires_at: form.expires_at ? new Date(`${form.expires_at}T23:59:59`).toISOString() : null, created_by: u?.user?.id ?? null,
    });
    setSaving(false);
    if (error) { toast.error(error.code === "23505" ? "هذا الكود موجود مسبقاً" : "تعذر إنشاء الكوبون"); return; }
    toast.success("تم إنشاء الكوبون");
    setForm(emptyForm); setShowForm(false); load();
  };

  const toggle = async (c: Coupon) => {
    const { error } = await db.from("discount_coupons").update({ is_active: !c.is_active }).eq("id", c.id);
    if (error) toast.error("تعذر التحديث"); else load();
  };
  const remove = async (c: Coupon) => {
    if (!confirm(`حذف الكوبون ${c.code}؟`)) return;
    const { error } = await db.from("discount_coupons").delete().eq("id", c.id);
    if (error) toast.error("تعذر الحذف"); else { toast.success("تم الحذف"); load(); }
  };
  const randomCode = () => {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    setForm((p) => ({ ...p, code: Array.from({ length: 8 }, () => chars[Math.floor(Math.random() * chars.length)]).join("") }));
  };

  if (loading) return <div className="flex items-center justify-center py-12"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-base font-bold text-foreground">إدارة كوبونات الخصم ({coupons.length})</h3>
        <Button size="sm" className="rounded-lg gap-1.5" onClick={() => setShowForm(!showForm)}><Plus className="h-4 w-4" />إنشاء كوبون</Button>
      </div>

      {showForm && (
        <Card className="border-2 border-dashed border-primary/30 shadow-card">
          <CardContent className="p-4 space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <Input placeholder="اسم الكوبون (مثال: خصم العودة للمدارس)" value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} className="rounded-lg text-sm" />
              <div className="flex gap-2">
                <Input placeholder="الكود (مثال: BACK2SCHOOL)" value={form.code} onChange={(e) => setForm((p) => ({ ...p, code: e.target.value.toUpperCase() }))} className="rounded-lg text-sm font-mono" dir="ltr" />
                <Button size="sm" variant="outline" className="rounded-lg shrink-0 text-xs" onClick={randomCode}>توليد</Button>
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">نوع الخصم</label>
                <Select value={form.discount_type} onValueChange={(v) => setForm((p) => ({ ...p, discount_type: v as "percent" | "amount" }))}>
                  <SelectTrigger className="rounded-lg text-sm"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="percent">نسبة مئوية %</SelectItem>
                    <SelectItem value="amount">مبلغ ثابت (ر.س)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">{form.discount_type === "percent" ? "نسبة الخصم % (100 = مجاني)" : "مبلغ الخصم (ر.س)"}</label>
                <Input type="number" min={1} max={form.discount_type === "percent" ? 100 : undefined} value={form.discount_value} onChange={(e) => setForm((p) => ({ ...p, discount_value: Number(e.target.value) }))} className="rounded-lg text-sm" />
              </div>
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">الحد الأقصى للاستخدام (0 = غير محدود)</label>
                <Input type="number" min={0} value={form.max_redemptions} onChange={(e) => setForm((p) => ({ ...p, max_redemptions: Number(e.target.value) }))} className="rounded-lg text-sm" />
              </div>
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">تاريخ الانتهاء (اختياري)</label>
                <Input type="date" value={form.expires_at} onChange={(e) => setForm((p) => ({ ...p, expires_at: e.target.value }))} className="rounded-lg text-sm" />
              </div>
            </div>
            <p className="text-xs text-muted-foreground">كل طالب يستخدم الكوبون مرة واحدة فقط.</p>
            <div className="flex gap-2">
              <Button size="sm" className="rounded-lg gap-1.5" disabled={saving} onClick={create}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Tag className="h-4 w-4" />}إنشاء الكوبون</Button>
              <Button size="sm" variant="ghost" className="rounded-lg" onClick={() => setShowForm(false)}>إلغاء</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {coupons.length === 0 && !showForm && (
        <Card className="border-0 shadow-card"><CardContent className="p-8 text-center">
          <Tag className="h-10 w-10 mx-auto text-muted-foreground mb-3" />
          <p className="text-muted-foreground text-sm">لا توجد كوبونات بعد</p>
        </CardContent></Card>
      )}

      {coupons.map((c) => {
        const expired = !!c.expires_at && new Date(c.expires_at).getTime() < Date.now();
        const exhausted = c.max_redemptions != null && c.redeemed_count >= c.max_redemptions;
        return (
          <Card key={c.id} className="border-0 shadow-card">
            <CardContent className="p-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center">
                  {c.discount_type === "percent" ? <Percent className="h-5 w-5 text-primary" /> : <DollarSign className="h-5 w-5 text-primary" />}
                </div>
                <div>
                  <p className="font-bold text-foreground text-sm">{c.name} <span className="font-mono text-xs bg-muted rounded px-1.5 py-0.5" dir="ltr">{c.code}</span></p>
                  <p className="text-xs text-muted-foreground">
                    {c.discount_type === "percent" ? `خصم ${Number(c.discount_value)}%` : `خصم ${Number(c.discount_value)} ر.س`}
                    {" • "}استُخدم {c.redeemed_count}{c.max_redemptions ? `/${c.max_redemptions}` : ""} مرة
                    {c.expires_at ? ` • ينتهي ${new Date(c.expires_at).toLocaleDateString("ar-SA")}` : ""}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {expired && <Badge variant="destructive" className="text-[10px]">منتهي</Badge>}
                {exhausted && <Badge variant="secondary" className="text-[10px]">مستنفد</Badge>}
                {!c.is_active && <Badge variant="secondary" className="text-[10px]">معطل</Badge>}
                <Button size="sm" variant="ghost" className="h-8 w-8 p-0" onClick={() => { navigator.clipboard.writeText(c.code); toast.success("تم نسخ الكود"); }}><Copy className="h-3.5 w-3.5" /></Button>
                <Button size="sm" variant="ghost" className="h-8 w-8 p-0" onClick={() => toggle(c)}>{c.is_active ? <ToggleRight className="h-4 w-4 text-primary" /> : <ToggleLeft className="h-4 w-4 text-muted-foreground" />}</Button>
                <Button size="sm" variant="ghost" className="h-8 w-8 p-0 text-destructive hover:text-destructive" onClick={() => remove(c)}><Trash2 className="h-3.5 w-3.5" /></Button>
              </div>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
};

export default CouponsManagementTab;
