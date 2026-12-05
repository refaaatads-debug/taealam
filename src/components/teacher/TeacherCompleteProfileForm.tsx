import { useEffect, useState } from "react";
import { z } from "zod";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Loader2, UserCheck, Paperclip, FileText, Clock } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { safeErrorMessage } from "@/lib/safeErrorMessage";
import { formatSaudiPhoneForProfile, saudiLocalDigits } from "@/lib/phone";
import { STAGE_OPTIONS } from "@/lib/stages";
import {
  confirmPhoneChange,
  phoneChangeErrorMessage,
  startPhoneChangeVerification,
} from "@/lib/phoneVerification";

const WEEK_DAYS = [
  { key: "sunday", label: "الأحد" },
  { key: "monday", label: "الإثنين" },
  { key: "tuesday", label: "الثلاثاء" },
  { key: "wednesday", label: "الأربعاء" },
  { key: "thursday", label: "الخميس" },
  { key: "friday", label: "الجمعة" },
  { key: "saturday", label: "السبت" },
];

const teacherSchema = z.object({
  full_name: z.string().trim().min(2, { message: "الاسم يجب أن يكون حرفين على الأقل" }).max(100, { message: "الاسم طويل جداً" }),
  gender: z.enum(["male", "female"], { message: "اختر معلم أو معلمة" }),
  bio: z.string().trim().min(1, { message: "اكتب نبذة عن خبرتك التعليمية" }),
  years_experience: z.string().trim().regex(/^\d{1,2}$/, { message: "أدخل سنوات الخبرة رقماً" }),
  nationality: z.string().trim().min(1, { message: "أدخل الجنسية" }),
  available_from: z.string().trim().regex(/^\d{1,2}:\d{2}$/, { message: "أدخل وقت التوفر بصيغة 08:00" }),
  available_to: z.string().trim().regex(/^\d{1,2}:\d{2}$/, { message: "أدخل وقت التوفر بصيغة 20:00" }),
  bank_name: z.string().trim().min(1, { message: "أدخل اسم البنك" }),
  iban: z.string().trim().min(1, { message: "أدخل رقم الآيبان (IBAN)" }),
  account_holder: z.string().trim().min(1, { message: "أدخل اسم صاحب الحساب" }),
});

type TeacherFormValues = z.infer<typeof teacherSchema>;

type Props = {
  userId: string;
  /** Phone saved on the profile at signup (digits-only international). */
  initialPhone: string;
  initialFullName: string;
  onCompleted: () => void;
};

/** True when every teacher field the gate requires is already saved. */
export function isTeacherRecordComplete(tp: any, subjectCount: number, certificateCount: number): boolean {
  return Boolean(
    tp
    && tp.bio?.trim()
    && String(tp.years_experience ?? "").trim() !== ""
    && tp.nationality?.trim()
    && tp.available_from?.trim()
    && tp.available_to?.trim()
    && Array.isArray(tp.available_days) && tp.available_days.length > 0
    && Array.isArray(tp.teaching_stages) && tp.teaching_stages.length > 0
    && tp.bank_name?.trim()
    && tp.iban?.trim()
    && tp.account_holder_name?.trim()
    && subjectCount > 0
    && certificateCount > 0,
  );
}

export default function TeacherCompleteProfileForm({ userId, initialPhone, initialFullName, onCompleted }: Props) {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const [teacherProfileId, setTeacherProfileId] = useState<string | null>(null);
  const [subjects, setSubjects] = useState<{ id: string; name: string }[]>([]);
  const [certificates, setCertificates] = useState<any[]>([]);

  const [fullName, setFullName] = useState(initialFullName);
  const [gender, setGender] = useState<"male" | "female" | "">("");
  const [phone, setPhone] = useState("");
  const [bio, setBio] = useState("");
  const [yearsExp, setYearsExp] = useState("");
  const [nationality, setNationality] = useState("");
  const [availFrom, setAvailFrom] = useState("");
  const [availTo, setAvailTo] = useState("");
  const [availableDays, setAvailableDays] = useState<string[]>([]);
  const [selectedSubjects, setSelectedSubjects] = useState<string[]>([]);
  const [teachingStages, setTeachingStages] = useState<string[]>([]);
  const [bankName, setBankName] = useState("");
  const [iban, setIban] = useState("");
  const [accountHolder, setAccountHolder] = useState("");

  const [certName, setCertName] = useState("");
  const [certFile, setCertFile] = useState<File | null>(null);
  const [uploadingCert, setUploadingCert] = useState(false);

  const [pendingVerify, setPendingVerify] = useState<TeacherFormValues | null>(null);
  const [code, setCode] = useState("");

  // The signup number was verified by OTP, so it is shown locked; a different
  // number must pass the SMS code step before it is saved.
  const phoneLocked = saudiLocalDigits(initialPhone).length > 0;

  const load = () => {
    setLoading(true);
    setLoadError(false);
    Promise.all([
      (supabase as any).from("profiles").select("full_name, gender, phone").eq("user_id", userId).maybeSingle(),
      supabase.from("teacher_profiles").select("*").eq("user_id", userId).maybeSingle(),
      supabase.from("subjects").select("id, name").order("name"),
      supabase.from("teacher_certificates" as any).select("*").eq("teacher_id", userId).order("created_at", { ascending: false }),
    ]).then(async ([{ data: profile }, { data: tp }, { data: subs }, { data: certs }]) => {
      if (profile) {
        setFullName((current) => current || profile.full_name || "");
        setGender((profile as any).gender === "male" || (profile as any).gender === "female" ? (profile as any).gender : "");
        setPhone(saudiLocalDigits(profile.phone || "") || saudiLocalDigits(initialPhone));
      }
      if (tp) {
        setTeacherProfileId(tp.id);
        setBio(tp.bio || "");
        setYearsExp(tp.years_experience == null ? "" : String(tp.years_experience));
        setNationality((tp as any).nationality || "");
        setAvailFrom(tp.available_from || "");
        setAvailTo(tp.available_to || "");
        setAvailableDays(((tp as any).available_days || []) as string[]);
        setBankName((tp as any).bank_name || "");
        setIban((tp as any).iban || "");
        setAccountHolder((tp as any).account_holder_name || "");
        setTeachingStages(((tp as any).teaching_stages || []) as string[]);
        const { data: subjectRows } = await supabase.from("teacher_subjects").select("subject_id").eq("teacher_id", tp.id);
        setSelectedSubjects((subjectRows || []).map((row) => row.subject_id));
      }
      setSubjects((subs as any[]) || []);
      setCertificates((certs as any[]) || []);
      setLoading(false);
    }).catch(() => {
      setLoadError(true);
      setLoading(false);
    });
  };

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [userId]);

  const toggle = (list: string[], value: string, setList: (next: string[]) => void) => {
    setList(list.includes(value) ? list.filter((item) => item !== value) : [...list, value]);
  };

  const handleUploadCert = async () => {
    if (uploadingCert) return;
    if (!certName.trim() || !certFile) {
      setErrors((current) => ({ ...current, certificate: "أدخل اسم الشهادة واختر ملفاً." }));
      return;
    }
    setUploadingCert(true);
    setErrors((current) => ({ ...current, certificate: "" }));
    try {
      const extension = certFile.name.includes(".") ? certFile.name.split(".").pop() : "bin";
      const path = `certificates/${userId}/${Date.now()}.${extension || "bin"}`;
      const { error: uploadError } = await supabase.storage.from("support-files").upload(path, certFile, { contentType: certFile.type || undefined });
      if (uploadError) throw uploadError;
      const { data: urlData } = supabase.storage.from("support-files").getPublicUrl(path);
      const { error } = await supabase.from("teacher_certificates" as any).insert({
        teacher_id: userId,
        name: certName.trim(),
        file_url: urlData.publicUrl,
        file_name: certFile.name,
      } as any);
      if (error) throw error;
      setCertName("");
      setCertFile(null);
      const { data: certs } = await supabase.from("teacher_certificates" as any).select("*").eq("teacher_id", userId).order("created_at", { ascending: false });
      setCertificates((certs as any[]) || []);
      toast.success("تم رفع الشهادة بنجاح");
    } catch (err: any) {
      toast.error(safeErrorMessage(err, "تعذر رفع الشهادة. حاول مرة أخرى."));
    } finally {
      setUploadingCert(false);
    }
  };

  const persist = async (values: TeacherFormValues, phoneLocal: string | null): Promise<boolean> => {
    if (!teacherProfileId) {
      setErrors({ form: "تعذر العثور على ملف المعلم. تواصل مع الدعم." });
      return false;
    }
    const { error: profileError } = await supabase.from("profiles").upsert({
      user_id: userId,
      full_name: values.full_name,
      gender: values.gender,
      ...(phoneLocal ? { phone: formatSaudiPhoneForProfile(phoneLocal) } : {}),
    } as any, { onConflict: "user_id" });
    if (profileError) throw profileError;

    const { error: teacherError } = await supabase.from("teacher_profiles").update({
      bio: values.bio,
      years_experience: Number(values.years_experience) || 0,
      nationality: values.nationality,
      available_from: values.available_from,
      available_to: values.available_to,
      available_days: availableDays,
      teaching_stages: teachingStages,
      bank_name: values.bank_name,
      iban: values.iban,
      account_holder_name: values.account_holder,
    } as any).eq("id", teacherProfileId);
    if (teacherError) throw teacherError;

    await supabase.from("teacher_subjects").delete().eq("teacher_id", teacherProfileId);
    if (selectedSubjects.length > 0) {
      const { error: subjectsError } = await supabase.from("teacher_subjects").upsert(
        selectedSubjects.map((subjectId) => ({ teacher_id: teacherProfileId, subject_id: subjectId })),
        { onConflict: "teacher_id,subject_id", ignoreDuplicates: true },
      );
      if (subjectsError) throw subjectsError;
    }
    return true;
  };

  const validate = (): TeacherFormValues | null => {
    const parsed = teacherSchema.safeParse({
      full_name: fullName,
      gender: gender || undefined,
      bio,
      years_experience: yearsExp,
      nationality,
      available_from: availFrom,
      available_to: availTo,
      bank_name: bankName,
      iban,
      account_holder: accountHolder,
    });
    const fieldErrors: Record<string, string> = {};
    if (!parsed.success) {
      parsed.error.errors.forEach((err) => {
        if (err.path[0] && !fieldErrors[err.path[0] as string]) fieldErrors[err.path[0] as string] = err.message;
      });
    }
    if (!phoneLocked && !/^5\d{8}$/.test(phone.replace(/\D/g, ""))) fieldErrors.phone = "أدخل رقم جوال سعودي صحيح يبدأ بـ 5";
    if (availableDays.length === 0) fieldErrors.available_days = "اختر أيام التوفر الأسبوعية";
    if (selectedSubjects.length === 0) fieldErrors.subjects = "اختر التخصص";
    if (teachingStages.length === 0) fieldErrors.teaching_stages = "اختر المراحل التي تدرّسها";
    if (certificates.length === 0) fieldErrors.certificate = fieldErrors.certificate || "ارفع شهادة واحدة على الأقل";
    setErrors(fieldErrors);
    return Object.keys(fieldErrors).length === 0 && parsed.success ? parsed.data : null;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const values = validate();
    if (!values) return;
    setSaving(true);
    try {
      // A phone the account does not already use must prove itself by SMS code.
      const phoneLocal = phoneLocked ? null : phone.replace(/\D/g, "");
      if (phoneLocal) {
        const result = await startPhoneChangeVerification(phoneLocal);
        if (result === "started") {
          setCode("");
          setPendingVerify(values);
          return;
        }
      }
      await persist(values, phoneLocal);
      toast.success("تم استكمال بياناتك بنجاح! سيُراجع حسابك قبل الاعتماد.");
      onCompleted();
    } catch (err: any) {
      const message = err?.message || "";
      setErrors({ form: phoneChangeErrorMessage(message) || safeErrorMessage(err, "تعذر حفظ البيانات. حاول مرة أخرى.") });
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmCode = async () => {
    if (!pendingVerify || saving) return;
    setSaving(true);
    try {
      await confirmPhoneChange(phone.replace(/\D/g, ""), code);
      setPendingVerify(null);
      await persist(pendingVerify, phone.replace(/\D/g, ""));
      toast.success("تم استكمال بياناتك بنجاح! سيُراجع حسابك قبل الاعتماد.");
      onCompleted();
    } catch (err: any) {
      toast.error(err?.message || "تعذر التحقق من الرمز. حاول مرة أخرى.");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }
  if (loadError) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6" dir="rtl">
        <div role="alert" className="max-w-md space-y-4 text-center">
          <p>تعذر تحميل بيانات المعلم. أعد المحاولة قبل المتابعة.</p>
          <Button onClick={load}>إعادة المحاولة</Button>
        </div>
      </div>
    );
  }

  const fieldError = (key: string) => errors[key] ? <p className="text-xs text-destructive">{errors[key]}</p> : null;

  const chipRow = (options: { key: string; label: string }[], selected: string[], onToggle: (key: string) => void, testPrefix: string) => (
    <div className="flex flex-wrap gap-2">
      {options.map((option) => {
        const active = selected.includes(option.key);
        return (
          <button
            key={option.key}
            type="button"
            data-testid={`${testPrefix}-${option.key}`}
            onClick={() => onToggle(option.key)}
            className={`h-9 px-4 rounded-xl border text-xs font-bold transition-colors ${active ? "bg-primary/10 border-primary text-primary" : "bg-muted border-border text-muted-foreground"}`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-background via-muted/30 to-background p-4" dir="rtl">
      <Card className="w-full max-w-lg border-0 shadow-lg my-8">
        <CardHeader className="text-center pb-4">
          <div className="w-14 h-14 rounded-2xl bg-primary/10 flex items-center justify-center mx-auto mb-3">
            <UserCheck className="h-7 w-7 text-primary" />
          </div>
          <CardTitle className="text-xl font-bold">استكمال البيانات</CardTitle>
          <p className="text-sm text-muted-foreground mt-2">جميع الحقول إلزامية لإكمال حسابك قبل البدء في التدريس</p>
          <p className="text-xs text-muted-foreground mt-1 flex items-center justify-center gap-1">
            <Clock className="h-3 w-3" />
            بعد إكمال البيانات سيُراجع فريق أجيال حسابك قبل الاعتماد
          </p>
        </CardHeader>
        <CardContent>
          {pendingVerify ? (
            <div className="space-y-4">
              <div className="text-center space-y-2">
                <p className="text-sm font-bold">أدخل رمز التحقق</p>
                <p className="text-xs text-muted-foreground">أرسلنا رمزًا برسالة نصية إلى الرقم <span dir="ltr">+966 {phone}</span></p>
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
              <Label htmlFor="tg_full_name" className="text-sm">الاسم الكامل <span className="text-destructive">*</span></Label>
              <Input id="tg_full_name" value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="الاسم الكامل" className="h-11 rounded-lg" />
              {fieldError("full_name")}
            </div>

            <div className="space-y-1.5">
              <Label className="text-sm">أنت معلم أم معلمة؟ (إلزامي)</Label>
              {chipRow([{ key: "female", label: "معلمة" }, { key: "male", label: "معلم" }], gender ? [gender] : [], (key) => setGender(key as "male" | "female"), "tg-gender")}
              {fieldError("gender")}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="tg_phone" className="text-sm">رقم الجوال</Label>
              <div className="flex h-11 rounded-lg border border-border overflow-hidden bg-muted" dir="ltr">
                <div className="px-3 flex items-center border-r border-border bg-card text-sm font-bold">+966</div>
                <Input id="tg_phone" value={phone} readOnly={phoneLocked} onChange={(e) => setPhone(e.target.value.replace(/[^\d]/g, "").slice(0, 9))} placeholder="5X XXX XXXX" className="border-0 h-full rounded-none text-left tracking-wider" dir="ltr" />
              </div>
              {phoneLocked ? <p className="text-[11px] text-muted-foreground">سجّلت بهذا الرقم وتم التحقق منه</p> : null}
              {fieldError("phone")}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="tg_bio" className="text-sm">نبذة عنك وخبراتك <span className="text-destructive">*</span></Label>
              <Textarea id="tg_bio" value={bio} onChange={(e) => setBio(e.target.value)} placeholder="اكتب نبذة عن خبرتك التعليمية" className="rounded-lg min-h-[96px]" />
              {fieldError("bio")}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="tg_years" className="text-sm">سنوات الخبرة <span className="text-destructive">*</span></Label>
                <Input id="tg_years" value={yearsExp} onChange={(e) => setYearsExp(e.target.value.replace(/\D/g, "").slice(0, 2))} inputMode="numeric" className="h-11 rounded-lg" />
                {fieldError("years_experience")}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tg_nationality" className="text-sm">الجنسية <span className="text-destructive">*</span></Label>
                <Input id="tg_nationality" value={nationality} onChange={(e) => setNationality(e.target.value)} className="h-11 rounded-lg" />
                {fieldError("nationality")}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="tg_from" className="text-sm">متاح من <span className="text-destructive">*</span></Label>
                <Input id="tg_from" value={availFrom} onChange={(e) => setAvailFrom(e.target.value)} placeholder="08:00" dir="ltr" className="h-11 rounded-lg text-left" />
                {fieldError("available_from")}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tg_to" className="text-sm">متاح إلى <span className="text-destructive">*</span></Label>
                <Input id="tg_to" value={availTo} onChange={(e) => setAvailTo(e.target.value)} placeholder="20:00" dir="ltr" className="h-11 rounded-lg text-left" />
                {fieldError("available_to")}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-sm">أيام التوفر الأسبوعية <span className="text-destructive">*</span></Label>
              {chipRow(WEEK_DAYS, availableDays, (key) => toggle(availableDays, key, setAvailableDays), "tg-day")}
              {fieldError("available_days")}
            </div>

            <div className="space-y-1.5">
              <Label className="text-sm">التخصص (اختر تخصصاً واحداً) <span className="text-destructive">*</span></Label>
              {chipRow(subjects.map((s) => ({ key: s.id, label: s.name })), selectedSubjects, (key) => setSelectedSubjects((current) => current.includes(key) ? [] : [key]), "tg-subject")}
              {fieldError("subjects")}
            </div>

            <div className="space-y-1.5">
              <Label className="text-sm">المراحل التي تدرّسها <span className="text-destructive">*</span></Label>
              {chipRow(STAGE_OPTIONS.map((s) => ({ key: s.value, label: s.label })), teachingStages, (key) => toggle(teachingStages, key, setTeachingStages), "tg-stage")}
              {fieldError("teaching_stages")}
            </div>

            <div className="pt-2 border-t border-border space-y-4">
              <p className="text-sm font-bold text-primary">البيانات البنكية</p>
              <div className="space-y-1.5">
                <Label htmlFor="tg_bank" className="text-sm">اسم البنك <span className="text-destructive">*</span></Label>
                <Input id="tg_bank" value={bankName} onChange={(e) => setBankName(e.target.value)} className="h-11 rounded-lg" />
                {fieldError("bank_name")}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tg_iban" className="text-sm">رقم الآيبان (IBAN) <span className="text-destructive">*</span></Label>
                <Input id="tg_iban" value={iban} onChange={(e) => setIban(e.target.value)} placeholder="SA00 0000 0000 0000 0000 0000" dir="ltr" className="h-11 rounded-lg text-left" />
                {fieldError("iban")}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tg_holder" className="text-sm">اسم صاحب الحساب <span className="text-destructive">*</span></Label>
                <Input id="tg_holder" value={accountHolder} onChange={(e) => setAccountHolder(e.target.value)} className="h-11 rounded-lg" />
                {fieldError("account_holder")}
              </div>
              <p className="text-[11px] text-muted-foreground">تُستخدم هذه البيانات فقط عند معالجة الإدارة لطلبات السحب.</p>
            </div>

            <div className="pt-2 border-t border-border space-y-3">
              <p className="text-sm font-bold text-primary">المؤهلات والشهادات <span className="text-destructive">*</span></p>
              <div className="space-y-1.5">
                <Label htmlFor="tg_cert_name" className="text-sm">اسم الشهادة</Label>
                <Input id="tg_cert_name" value={certName} onChange={(e) => setCertName(e.target.value)} placeholder="مثال: بكالوريوس تربية" className="h-11 rounded-lg" />
              </div>
              <label className="flex items-center justify-center gap-2 h-11 rounded-lg border border-border text-xs font-bold cursor-pointer hover:bg-muted/50">
                <Paperclip className="h-4 w-4 text-primary" />
                {certFile?.name ?? "اختيار ملف الشهادة"}
                <input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp" className="hidden" onChange={(e) => setCertFile(e.target.files?.[0] ?? null)} />
              </label>
              <Button type="button" onClick={() => void handleUploadCert()} disabled={uploadingCert} className="w-full rounded-lg bg-primary hover:bg-primary/90">
                {uploadingCert ? <Loader2 className="h-4 w-4 animate-spin" /> : "رفع الشهادة"}
              </Button>
              {certificates.map((certificate) => (
                <div key={String(certificate.id)} className="flex items-center gap-2 rounded-xl border border-border px-3 py-2.5">
                  <FileText className="h-4 w-4 text-primary" />
                  <span className="text-xs font-bold">{String(certificate.name ?? "شهادة")}</span>
                </div>
              ))}
              {fieldError("certificate")}
            </div>

            <Button type="submit" disabled={saving} className="w-full h-12 rounded-lg gap-2 text-sm font-bold">
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              حفظ والمتابعة
            </Button>
            {errors.form ? <p className="text-xs text-destructive text-center">{errors.form}</p> : null}
          </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
