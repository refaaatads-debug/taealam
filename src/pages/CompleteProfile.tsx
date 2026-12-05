import { useState, useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { z } from "zod";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Loader2, UserCheck, Phone, GraduationCap, User } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { safeErrorMessage } from "@/lib/safeErrorMessage";
import { formatSaudiPhoneForProfile, isUniqueViolation, saudiLocalDigits } from "@/lib/phone";
import { STAGE_OPTIONS, normalizeStageValue } from "@/lib/stages";
import { confirmPhoneChange, startPhoneChangeVerification } from "@/lib/phoneVerification";
import TeacherCompleteProfileForm, { isTeacherRecordComplete } from "@/components/teacher/TeacherCompleteProfileForm";


const profileSchema = z.object({
  full_name: z.string().trim().min(2, { message: "الاسم يجب أن يكون حرفين على الأقل" }).max(100, { message: "الاسم طويل جداً" }),
  phone: z.string().trim().regex(/^\+?[0-9]{8,15}$/, { message: "رقم الهاتف غير صالح (8-15 رقم، يبدأ اختيارياً بـ +)" }),
  teaching_stage: z.string().min(1, { message: "اختر المرحلة الدراسية" }),
});

const CompleteProfile = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const redirect = searchParams.get("redirect") || "/student";
  const { user, profile, loading: authLoading, roles, refreshProfile } = useAuth();

  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [stage, setStage] = useState("");
  const [saving, setSaving] = useState(false);
  // Phone signup already verified this number (saved to the profile at account creation), so don't ask for it again.
  const [phoneLocked, setPhoneLocked] = useState(false);
  // Set after updateUser(): the code step shown until the new number verifies.
  const [pendingVerify, setPendingVerify] = useState<{ full_name: string; phone: string; teaching_stage: string } | null>(null);
  const [code, setCode] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  const isTeacher = roles.includes("teacher") && !roles.includes("admin");
  const [teacherCheckDone, setTeacherCheckDone] = useState(false);

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      navigate("/login");
      return;
    }
    // Teachers complete a different, fuller form. Skip the student prefill and
    // redirect only when every required teacher field is already saved.
    if (isTeacher) {
      Promise.all([
        supabase.from("teacher_profiles").select("*").eq("user_id", user.id).maybeSingle(),
        supabase.from("teacher_certificates" as any).select("id", { count: "exact", head: true }).eq("teacher_id", user.id),
      ]).then(async ([{ data: tp }, { count: certCount }]) => {
        let subjectCount = 0;
        if (tp) {
          const { count } = await supabase.from("teacher_subjects").select("subject_id", { count: "exact", head: true }).eq("teacher_id", tp.id);
          subjectCount = count || 0;
        }
        setTeacherCheckDone(true);
        if (isTeacherRecordComplete(tp, subjectCount, certCount || 0)) {
          navigate("/teacher", { replace: true });
        }
      }).catch(() => setTeacherCheckDone(true));
      return;
    }
    // Pre-fill from existing profile
    if (profile) {
      setFullName(profile.full_name || "");
      setPhone(profile.phone || "");
      if (profile.phone) setPhoneLocked(true);
    }
    // Fetch stage if exists
    supabase.from("profiles").select("teaching_stage, full_name, phone").eq("user_id", user.id).maybeSingle().then(({ data }) => {
      if (data) {
        if (data.full_name) setFullName(data.full_name);
        if (data.phone) { setPhone(data.phone); setPhoneLocked(true); }
        if ((data as any).teaching_stage) setStage(normalizeStageValue((data as any).teaching_stage));
        // If already complete, redirect away
        if (data.full_name && data.phone && (data as any).teaching_stage) {
          navigate(redirect, { replace: true });
        }
      }
    });
  }, [user, profile, authLoading, navigate, redirect]);

  const persistProfile = async (values: { full_name: string; phone: string; teaching_stage: string }): Promise<boolean> => {
    if (!user) return false;
    const { data: updated, error } = await supabase
      .from("profiles")
      .upsert({
        user_id: user.id,
        full_name: values.full_name,
        phone: formatSaudiPhoneForProfile(values.phone),
        teaching_stage: values.teaching_stage,
      } as any, { onConflict: "user_id" })
      .select("full_name, phone, teaching_stage")
      .maybeSingle();

    if (error) {
      if (isUniqueViolation(error)) {
        setErrors({ phone: "رقم الجوال مسجل في حساب آخر" });
        toast.error("رقم الجوال مسجل في حساب آخر. استخدم رقماً مختلفاً أو تواصل مع الدعم.");
        return false;
      }
      toast.error(safeErrorMessage(error, "تعذر حفظ البيانات. حاول مرة أخرى."));
      return false;
    }

    // Verify the data was actually persisted
    if (!updated || !(updated as any).teaching_stage) {
      toast.error("لم يتم حفظ البيانات. أعد المحاولة.");
      return false;
    }

    // Refresh AuthContext profile so dashboards see the new data immediately
    try { await refreshProfile(); } catch {}

    toast.success("تم استكمال بياناتك بنجاح! 🎉");
    setTimeout(() => navigate(redirect, { replace: true }), 400);
    return true;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});
    const parsed = profileSchema.safeParse({ full_name: fullName, phone, teaching_stage: stage });
    if (!parsed.success) {
      const fieldErrors: Record<string, string> = {};
      parsed.error.errors.forEach((err) => {
        if (err.path[0]) fieldErrors[err.path[0] as string] = err.message;
      });
      setErrors(fieldErrors);
      return;
    }

    if (!user) return;
    setSaving(true);
    try {
      // The phone must prove itself by SMS code before it is saved, so the
      // verified number becomes the account's login phone.
      const values = parsed.data as { full_name: string; phone: string; teaching_stage: string };
      const newLocal = saudiLocalDigits(values.phone);
      if (newLocal) {
        const result = await startPhoneChangeVerification(newLocal);
        if (result === "started") {
          setCode("");
          setPendingVerify({ full_name: values.full_name, phone: newLocal, teaching_stage: values.teaching_stage });
          return;
        }
      }
      await persistProfile(values);
    } catch (err: any) {
      setErrors({ phone: err?.message || "تعذر إرسال الرمز. حاول مرة أخرى." });
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmCode = async () => {
    if (!pendingVerify || saving) return;
    setSaving(true);
    try {
      await confirmPhoneChange(pendingVerify.phone, code);
      const ok = await persistProfile(pendingVerify);
      if (ok) setPendingVerify(null);
    } catch (err: any) {
      toast.error(err?.message || "تعذر التحقق من الرمز. حاول مرة أخرى.");
    } finally {
      setSaving(false);
    }
  };

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (isTeacher && user) {
    if (!teacherCheckDone) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-background">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      );
    }
    return (
      <TeacherCompleteProfileForm
        userId={user.id}
        initialPhone={profile?.phone || ""}
        initialFullName={profile?.full_name || ""}
        onCompleted={() => navigate("/teacher", { replace: true })}
      />
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-background via-muted/30 to-background p-4">
      <Card className="w-full max-w-md border-0 shadow-lg">
        <CardHeader className="text-center pb-4">
          <div className="w-14 h-14 rounded-2xl bg-primary/10 flex items-center justify-center mx-auto mb-3">
            <UserCheck className="h-7 w-7 text-primary" />
          </div>
          <CardTitle className="text-xl font-bold">استكمال البيانات</CardTitle>
          <p className="text-sm text-muted-foreground mt-2">
            نحتاج بعض المعلومات لإكمال حسابك قبل البدء في التعلم
          </p>
        </CardHeader>
        <CardContent>
          {pendingVerify ? (
            <div className="space-y-4">
              <div className="text-center space-y-2">
                <p className="text-sm font-bold">أدخل رمز التحقق</p>
                <p className="text-xs text-muted-foreground">أرسلنا رمزًا برسالة نصية إلى الرقم <span dir="ltr">+966 {pendingVerify.phone}</span></p>
              </div>
              <Input
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="••••••"
                className="h-12 rounded-lg text-center text-lg tracking-[0.5em]"
                dir="ltr"
                maxLength={6}
              />
              <Button onClick={() => void handleConfirmCode()} disabled={saving || code.length < 4} className="w-full rounded-lg gap-2">
                {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                تأكيد الرقم والمتابعة
              </Button>
              <button type="button" onClick={() => { setPendingVerify(null); setCode(""); }} className="w-full text-center text-[11px] font-bold text-muted-foreground hover:underline">
                تغيير الرقم
              </button>
            </div>
          ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="full_name" className="flex items-center gap-1.5 text-sm">
                <User className="h-3.5 w-3.5" />
                الاسم الكامل <span className="text-destructive">*</span>
              </Label>
              <Input
                id="full_name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="مثال: أحمد محمد"
                className="rounded-lg"
                maxLength={100}
              />
              {errors.full_name && <p className="text-xs text-destructive">{errors.full_name}</p>}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="phone" className="flex items-center gap-1.5 text-sm">
                <Phone className="h-3.5 w-3.5" />
                رقم الهاتف <span className="text-destructive">*</span>
              </Label>
              <Input
                id="phone"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+966500000000"
                className="rounded-lg"
                dir="ltr"
                maxLength={20}
                readOnly={phoneLocked}
                disabled={phoneLocked}
              />
              {phoneLocked && (
                <p className="text-xs text-muted-foreground">سجّلت بهذا الرقم وتم التحقق منه</p>
              )}
              {errors.phone && <p className="text-xs text-destructive">{errors.phone}</p>}
            </div>

            <div className="space-y-1.5">
              <Label className="flex items-center gap-1.5 text-sm">
                <GraduationCap className="h-3.5 w-3.5" />
                المرحلة الدراسية <span className="text-destructive">*</span>
              </Label>
              <Select value={stage} onValueChange={setStage}>
                <SelectTrigger className="rounded-lg">
                  <SelectValue placeholder="اختر مرحلتك الدراسية" />
                </SelectTrigger>
                <SelectContent>
                  {STAGE_OPTIONS.map((s) => (
                    <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {errors.teaching_stage && <p className="text-xs text-destructive">{errors.teaching_stage}</p>}
            </div>

            <Button type="submit" disabled={saving} className="w-full rounded-lg gap-2 mt-6">
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserCheck className="h-4 w-4" />}
              استكمال البيانات والمتابعة
            </Button>

            <p className="text-[11px] text-muted-foreground text-center mt-2">
              يمكنك تعديل هذه البيانات لاحقاً من صفحة الملف الشخصي
            </p>
          </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default CompleteProfile;
