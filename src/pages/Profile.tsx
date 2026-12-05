import { useState, useEffect, useRef } from "react";
import Navbar from "@/components/Navbar";
import BottomNav from "@/components/BottomNav";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Users, Camera, Bell, Lock, Globe, Shield, LogOut, ChevronLeft, Save, BookOpen, Clock, Star, Loader2, CheckCircle, X, CreditCard, FileText, Upload, Trash2, Award, GraduationCap } from "lucide-react";
import { motion } from "framer-motion";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { toggleTeacherSubjectSelection } from "@/lib/teacherSubjects";
import { formatSaudiPhoneForProfile, isUniqueViolation, saudiLocalDigits } from "@/lib/phone";
import { confirmPhoneChange, startPhoneChangeVerification } from "@/lib/phoneVerification";
import { toast } from "sonner";
import GoogleMapLocationPicker, { type MapLocation } from "@/components/profile/GoogleMapLocationPicker";

import { prepareAvatar, validateAvatarInput } from "@/lib/avatarImage";

const Profile = () => {
  const { user, profile, roles, signOut, refreshProfile } = useAuth();
  const isTeacher = roles.includes("teacher");
  const isStudent = !isTeacher && (roles.length === 0 || roles.includes("student"));

  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [savedPhone, setSavedPhone] = useState("");
  const [phoneVerify, setPhoneVerify] = useState<string | null>(null);
  const [phoneCode, setPhoneCode] = useState("");
  const [phoneVerifying, setPhoneVerifying] = useState(false);
  const [studentStage, setStudentStage] = useState("");
  const [gender, setGender] = useState("");
  const [notifyBefore, setNotifyBefore] = useState(true);
  const [notifyAfter, setNotifyAfter] = useState(true);
  const [saving, setSaving] = useState(false);

  // Teacher-specific
  const [bio, setBio] = useState("");
  const [yearsExp, setYearsExp] = useState("");
  const [nationality, setNationality] = useState("");
  const [availFrom, setAvailFrom] = useState("");
  const [availTo, setAvailTo] = useState("");
  const [availableDays, setAvailableDays] = useState<string[]>([]);
  const [teacherSubjects, setTeacherSubjects] = useState<string[]>([]);
  const [allSubjects, setAllSubjects] = useState<{ id: string; name: string }[]>([]);
  const [teacherProfileId, setTeacherProfileId] = useState<string | null>(null);
  const [loadingTeacher, setLoadingTeacher] = useState(false);
  const [teachingStages, setTeachingStages] = useState<string[]>([]);
  const [cities, setCities] = useState<{ id: string; name_ar: string }[]>([]);
  const [mapLocation, setMapLocation] = useState<MapLocation | null>(null);
  const [teacherLocation, setTeacherLocation] = useState<MapLocation | null>(null);
  const [teacherRadius, setTeacherRadius] = useState("10");
  const [teacherApproval, setTeacherApproval] = useState("not_requested");
  const [teacherApprovalReason, setTeacherApprovalReason] = useState("");
  const [teachingMode, setTeachingMode] = useState<"online" | "in_person" | "both">("online");
  const [inPersonPilot, setInPersonPilot] = useState(false);
  const [savedAddresses, setSavedAddresses] = useState<{ id: string; name: string; city_id: string }[]>([]);
  const [savingLocation, setSavingLocation] = useState(false);

  // Payment details
  const [bankName, setBankName] = useState("");
  const [iban, setIban] = useState("");
  const [accountHolder, setAccountHolder] = useState("");

  // Certificates
  const [certificates, setCertificates] = useState<any[]>([]);
  const [certName, setCertName] = useState("");
  const [certFile, setCertFile] = useState<File | null>(null);
  const [uploadingCert, setUploadingCert] = useState(false);
  const certFileRef = useRef<HTMLInputElement>(null);

  // Profile photo
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  const handleAvatarPicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !user) return;
    const problem = validateAvatarInput(file);
    if (problem) { toast.error(problem); return; }
    setUploadingAvatar(true);
    try {
      // Crop and shrink on this device first. Nothing is enhanced and nothing is sent to an AI service.
      const blob = await prepareAvatar(file);
      const ext = blob.type === "image/webp" ? "webp" : "jpg";
      const path = `${user.id}/avatar.${ext}`;
      const { error: upErr } = await supabase.storage.from("avatars").upload(path, blob, { upsert: true, contentType: blob.type, cacheControl: "3600" });
      if (upErr) throw upErr;
      const { data: urlData } = supabase.storage.from("avatars").getPublicUrl(path);
      const { error: dbErr } = await supabase.from("profiles").update({ avatar_url: `${urlData.publicUrl}?v=${Date.now()}` }).eq("user_id", user.id);
      if (dbErr) throw dbErr;
      await refreshProfile();
      toast.success("تم تحديث الصورة");
    } catch (err) {
      console.error("Avatar upload failed:", err);
      toast.error("تعذر رفع الصورة، حاول مرة أخرى");
    } finally {
      setUploadingAvatar(false);
    }
  };

  useEffect(() => {
    if (profile) {
      setFullName(profile.full_name || "");
      setPhone(profile.phone || "");
      setSavedPhone(profile.phone || "");
    }
  }, [profile]);

  useEffect(() => {
    if (!user) return;
    supabase.rpc("is_in_person_test_user" as any)
      .then(({ data }) => setInPersonPilot(Boolean(data)));

    void (async () => {
      const { data } = await supabase.from("cities" as any).select("id,name_ar").eq("is_active", true).order("name_ar");
      const rows: unknown = data;
      const validCities = Array.isArray(rows)
        ? rows.filter((row): row is { id: string; name_ar: string } =>
            typeof row?.id === "string" && typeof row?.name_ar === "string"
          )
        : [];
      setCities(validCities);
    })();
    if (isStudent) {
      supabase.from("user_addresses" as any).select("id,street_address,district,city_id").eq("owner_id", user.id).order("created_at", { ascending: false })
        .then(({ data }) => setSavedAddresses(((data || []) as any[]).map((address) => ({
          id: address.id,
          city_id: address.city_id,
          name: [address.district, address.street_address].filter(Boolean).join(" — "),
        }))));
    }

    (supabase as any).from("profiles").select("notify_before_session, notify_after_session, teaching_stage, gender")
      .eq("user_id", user.id).single().then(({ data }) => {
        if (data) {
          setNotifyBefore(data.notify_before_session ?? true);
          setNotifyAfter(data.notify_after_session ?? true);
          setStudentStage((data as any).teaching_stage || "");
          setGender((data as any).gender || "");
        }
      });

    if (isTeacher) {
      setLoadingTeacher(true);
      Promise.all([
        supabase.from("teacher_profiles").select("*").eq("user_id", user.id).single(),
        supabase.from("subjects").select("id, name").order("name"),
        supabase.from("teacher_certificates" as any).select("*").eq("teacher_id", user.id).order("created_at", { ascending: false }),
        supabase.rpc("get_my_teacher_in_person_settings" as any),
      ]).then(([{ data: tp }, { data: subs }, { data: certs }, { data: locationSettings }]) => {
        if (tp) {
          setTeacherProfileId(tp.id);
          setBio(tp.bio || "");
          setYearsExp(String(tp.years_experience || ""));
          setNationality((tp as any).nationality || "");
          setAvailFrom(tp.available_from || "");
          setAvailTo(tp.available_to || "");
          setAvailableDays(((tp as any).available_days || []) as string[]);
          setBankName((tp as any).bank_name || "");
          setIban((tp as any).iban || "");
          setAccountHolder((tp as any).account_holder_name || "");
          setTeachingStages((tp as any).teaching_stages || []);
          const settings = ((locationSettings || []) as any[])[0];
          setTeacherApproval(settings?.approval_status || (tp as any).in_person_approval_status || "not_requested");
          setTeacherApprovalReason(settings?.rejection_reason || "");
          setTeachingMode(settings?.teaching_mode || "online");
          setTeacherRadius(String(settings?.service_radius_km || 10));
          if (settings?.latitude != null && settings?.longitude != null) {
            setTeacherLocation({
              latitude: settings.latitude,
              longitude: settings.longitude,
              formattedAddress: [settings.street_address, settings.city_name].filter(Boolean).join("، "),
              country: "المملكة العربية السعودية",
              countryCode: "SA",
              city: settings.city_name || "",
              street: settings.street_address || "",
            });
          }
          supabase.from("teacher_subjects").select("subject_id").eq("teacher_id", tp.id).then(({ data: ts }) => {
            if (ts) setTeacherSubjects(ts.map(t => t.subject_id));
          });
        }
        if (subs) setAllSubjects(subs);
        setCertificates((certs as any[]) || []);
        setLoadingTeacher(false);
      });
    }
  }, [user, isTeacher]);

  const registerMapCity = async (location: MapLocation) => {
    if (location.countryCode !== "SA" || !location.city.trim()) {
      throw new Error("اختر مدينة سعودية من نتائج خرائط Google.");
    }
    const { data, error } = await supabase.rpc("upsert_saudi_city_from_places" as any, {
      p_name_ar: location.city,
      p_name_en: null,
      p_latitude: location.latitude,
      p_longitude: location.longitude,
      p_country_iso2: location.countryCode,
    });
    if (error) throw error;
    if (!data) throw new Error("لم يتم إرجاع معرّف للمدينة.");
    setCities((current) => current.some((city) => city.id === data)
      ? current
      : [...current, { id: data as string, name_ar: location.city }]);
    return data as string;
  };

  const saveStudentAddress = async () => {
    if (!user || !mapLocation) return toast.error("حدد موقع العنوان على الخريطة أولاً.");
    setSavingLocation(true);
    try {
      const cityId = await registerMapCity(mapLocation);
      const { data, error } = await supabase.from("user_addresses" as any).insert({
        owner_id: user.id,
        city_id: cityId,
        street_address: mapLocation.formattedAddress || mapLocation.street,
        latitude: mapLocation.latitude,
        longitude: mapLocation.longitude,
        is_primary: savedAddresses.length === 0,
      }).select("id,street_address,district,city_id").single();
      if (error || !data) throw error || new Error("تعذر حفظ العنوان.");
      const saved = data as any;
      setSavedAddresses((current) => [{ id: saved.id, city_id: saved.city_id, name: saved.street_address }, ...current]);
      setMapLocation(null);
      toast.success("تم حفظ عنوانك. سيبقى هذا العنوان محفوظاً بعد تسجيل الخروج.");
    } catch (error: any) {
      toast.error(error.message || "تعذر حفظ العنوان.");
    } finally {
      setSavingLocation(false);
    }
  };

  const saveTeacherLocation = async () => {
    if (!teacherLocation) return toast.error("حدد موقع التدريس على الخريطة أولاً.");
    setSavingLocation(true);
    try {
      const cityId = await registerMapCity(teacherLocation);
      const { error } = await supabase.rpc("save_my_teacher_service_location" as any, {
        p_city_id: cityId,
        p_street_address: teacherLocation.formattedAddress || teacherLocation.street,
        p_latitude: teacherLocation.latitude,
        p_longitude: teacherLocation.longitude,
        p_service_radius_km: Number(teacherRadius),
      });
      if (error) throw error;
      setTeacherApproval("pending");
      setTeacherApprovalReason("");
      toast.success("تم إرسال موقع التدريس لمراجعة الإدارة. لن يظهر للطلاب قبل الموافقة.");
    } catch (error: any) {
      toast.error(error.message || "تعذر حفظ الموقع وإرسال طلب الاعتماد.");
    } finally {
      setSavingLocation(false);
    }
  };

  const toggleSubject = (subjectId: string) => {
    setTeacherSubjects((current) => toggleTeacherSubjectSelection(current, subjectId));
  };

  const handleConfirmPhoneCode = async (code: string) => {
    if (!user || !phoneVerify || phoneVerifying) return;
    setPhoneVerifying(true);
    try {
      await confirmPhoneChange(phoneVerify, code);
      const stored = formatSaudiPhoneForProfile(phoneVerify);
      const { error } = await supabase.from("profiles").update({ phone: stored } as any).eq("user_id", user.id);
      if (error) throw error;
      setSavedPhone(stored);
      setPhoneVerify(null);
      setPhoneCode("");
      toast.success("تم تأكيد الرقم. أصبح رقم تسجيل الدخول لحسابك.");
      await refreshProfile();
    } catch (err: any) {
      toast.error(err?.message || "تعذر التحقق من الرمز. حاول مرة أخرى.");
    } finally {
      setPhoneVerifying(false);
    }
  };

  const handleSaveProfile = async () => {
    if (!user) return;
    if (isTeacher && !gender) {
      toast.error("اختر: معلم أم معلمة");
      return;
    }
    // A phone the account does not already use must prove itself by SMS code
    // before it is saved, so the verified number becomes the login phone.
    const pendingLocal = saudiLocalDigits(phone);
    const phoneChanged = !!pendingLocal && pendingLocal !== saudiLocalDigits(savedPhone);
    setSaving(true);
    console.log("[Profile] Saving... user:", user.id, "isTeacher:", isTeacher, "teacherProfileId:", teacherProfileId);
    try {
      const { error: profileErr } = await supabase.from("profiles").update({
        full_name: fullName,
        phone: phoneChanged ? (formatSaudiPhoneForProfile(savedPhone) || null) : (formatSaudiPhoneForProfile(phone) || null),
        notify_before_session: notifyBefore,
        notify_after_session: notifyAfter,
        ...(isStudent ? { teaching_stage: studentStage || null } : {}),
        ...(isTeacher ? { gender: gender || null } : {}),
      } as any).eq("user_id", user.id);
      if (profileErr) {
        console.error("[Profile] profiles update error:", profileErr);
        if (isUniqueViolation(profileErr)) {
          toast.error("رقم الجوال مسجل في حساب آخر. استخدم رقماً مختلفاً أو تواصل مع الدعم.");
          setSaving(false);
          return;
        }
        throw profileErr;
      }
      console.log("[Profile] profiles updated OK");

      if (isTeacher && teacherProfileId) {
        if (inPersonPilot) {
          const { error: modeError } = await supabase.rpc("set_my_teacher_teaching_mode" as any, { p_mode: teachingMode });
          if (modeError) throw modeError;
        }
        const updatePayload = {
          bio,
          years_experience: Number(yearsExp) || 0,
          available_from: availFrom || null,
          available_to: availTo || null,
          available_days: availableDays,
          nationality: nationality || null,
          bank_name: bankName || null,
          iban: iban || null,
          account_holder_name: accountHolder || null,
          teaching_stages: teachingStages,
        };
        const { error: teacherErr, data: teacherData } = await (supabase.from("teacher_profiles").update(updatePayload as any).eq("id", teacherProfileId) as any).select("id");
        if (teacherErr) { console.error("[Profile] teacher_profiles update error:", teacherErr); throw teacherErr; }
        console.log("[Profile] teacher_profiles updated, rows:", teacherData);

        const selectedSubjectIds = [...new Set(teacherSubjects)];
        if (selectedSubjectIds.length > 0) {
          const { error: upsertError } = await supabase.from("teacher_subjects").upsert(
            selectedSubjectIds.map((subjectId) => ({ teacher_id: teacherProfileId, subject_id: subjectId })),
            { onConflict: "teacher_id,subject_id", ignoreDuplicates: true },
          );
          if (upsertError) throw upsertError;
        }

        const { data: savedSubjectRows, error: savedSubjectsError } = await supabase
          .from("teacher_subjects")
          .select("subject_id")
          .eq("teacher_id", teacherProfileId);
        if (savedSubjectsError) throw savedSubjectsError;

        const selectedSubjectSet = new Set(selectedSubjectIds);
        const removedSubjectIds = (savedSubjectRows || [])
          .map((row) => row.subject_id)
          .filter((subjectId) => !selectedSubjectSet.has(subjectId));
        if (removedSubjectIds.length > 0) {
          const { error: deleteSubjectsError } = await supabase
            .from("teacher_subjects")
            .delete()
            .eq("teacher_id", teacherProfileId)
            .in("subject_id", removedSubjectIds);
          if (deleteSubjectsError) throw deleteSubjectsError;
        }
        console.log("[Profile] subjects updated OK", selectedSubjectIds.length);
      } else if (isTeacher && !teacherProfileId) {
        console.error("[Profile] teacherProfileId is NULL - teacher_profiles row not found for user:", user.id);
        toast.warning("لم يتم العثور على ملف المعلم — تواصل مع الدعم");
      }

      if (phoneChanged) {
        const result = await startPhoneChangeVerification(pendingLocal);
        if (result === "started") {
          setPhoneCode("");
          setPhoneVerify(pendingLocal);
          toast.success("تم حفظ التغييرات. أدخل الرمز المرسل إلى رقمك الجديد لتأكيده.");
          await refreshProfile();
          return;
        }
        // The auth account already uses this number; write it through now.
        const { error: phoneErr } = await supabase.from("profiles").update({ phone: formatSaudiPhoneForProfile(pendingLocal) } as any).eq("user_id", user.id);
        if (phoneErr) throw phoneErr;
        setSavedPhone(formatSaudiPhoneForProfile(pendingLocal));
      }
      toast.success("تم حفظ التغييرات بنجاح");
      await refreshProfile();
    } catch (err: any) {
      console.error("[Profile] Save failed:", err);
      toast.error("حدث خطأ: " + (err.message || JSON.stringify(err)));
    } finally {
      setSaving(false);
    }
  };

  const handleUploadCert = async () => {
    if (!user || !certName.trim() || !certFile) {
      toast.error("يرجى إدخال اسم الشهادة واختيار ملف");
      return;
    }
    setUploadingCert(true);
    try {
      const ext = certFile.name.split(".").pop();
      const path = `certificates/${user.id}/${Date.now()}.${ext}`;
      const { error: uploadErr } = await supabase.storage.from("support-files").upload(path, certFile);
      if (uploadErr) throw uploadErr;
      const { data: urlData } = supabase.storage.from("support-files").getPublicUrl(path);

      const { error } = await supabase.from("teacher_certificates" as any).insert({
        teacher_id: user.id,
        name: certName.trim(),
        file_url: urlData.publicUrl,
        file_name: certFile.name,
      } as any);
      if (error) throw error;

      setCertName("");
      setCertFile(null);
      // Refresh
      const { data: certs } = await supabase.from("teacher_certificates" as any).select("*").eq("teacher_id", user.id).order("created_at", { ascending: false });
      setCertificates((certs as any[]) || []);
      toast.success("تم رفع الشهادة بنجاح");
    } catch (err: any) {
      toast.error(err.message || "حدث خطأ");
    } finally {
      setUploadingCert(false);
    }
  };

  const handleDeleteCert = async (certId: string) => {
    await supabase.from("teacher_certificates" as any).delete().eq("id", certId);
    setCertificates(prev => prev.filter(c => c.id !== certId));
    toast.success("تم حذف الشهادة");
  };

  const handleSignOut = async () => {
    await signOut();
    window.location.href = "/";
  };

  return (
    <div className="min-h-screen bg-gradient-to-b from-muted/40 via-background to-background pb-20 md:pb-8">
      <Navbar />
      <div className="container py-6 md:py-10 max-w-2xl px-4">
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-2xl md:text-3xl font-black text-foreground">الملف الشخصي</h1>
            <p className="text-xs md:text-sm text-muted-foreground mt-0.5">أدر بياناتك وإعداداتك من مكان واحد</p>
          </div>
          <Badge variant="outline" className="hidden sm:inline-flex border-secondary/30 text-secondary bg-secondary/5 gap-1.5">
            <Shield className="h-3 w-3" /> حساب موثّق
          </Badge>
        </motion.div>

        {/* Avatar Header */}
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 }}>
          <Card className="border-0 shadow-card-hover mb-6 overflow-hidden">
            <div className="h-32 md:h-36 gradient-hero relative overflow-hidden">
              <div className="absolute -top-10 -right-10 w-40 h-40 rounded-full bg-primary-foreground/10 blur-2xl" />
              <div className="absolute bottom-0 left-0 w-48 h-24 bg-secondary/30 blur-3xl" />
              <div className="absolute inset-0 opacity-10" style={{ backgroundImage: 'radial-gradient(circle at 20% 50%, white 1px, transparent 1px)', backgroundSize: '24px 24px' }} />
            </div>
            <CardContent className="p-5 md:p-6 flex flex-col items-center -mt-14">
              <div className="relative mb-4">
                <div className="w-24 h-24 md:w-28 md:h-28 rounded-3xl bg-card p-1 shadow-card-hover">
                  {profile?.avatar_url ? (
                    <img src={profile.avatar_url} alt="الصورة الشخصية" className="w-full h-full rounded-[1.25rem] object-cover" />
                  ) : (
                    <div className="w-full h-full rounded-[1.25rem] gradient-hero flex items-center justify-center">
                      <Users className="h-12 w-12 text-primary-foreground/90" />
                    </div>
                  )}
                </div>
                <input ref={avatarInputRef} type="file" accept="image/*" className="hidden" onChange={handleAvatarPicked} />
                <button type="button" aria-label="تغيير الصورة" disabled={uploadingAvatar} onClick={() => avatarInputRef.current?.click()} className="absolute -bottom-1 -left-1 w-9 h-9 rounded-2xl gradient-cta flex items-center justify-center text-secondary-foreground shadow-button hover:scale-110 transition-transform disabled:opacity-60">
                  {uploadingAvatar ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
                </button>
              </div>
              <h2 className="font-black text-xl md:text-2xl text-foreground text-center">{profile?.full_name || "مستخدم"}</h2>
              <p className="text-sm text-muted-foreground mt-0.5 break-all text-center">{user?.email}</p>
              <div className="flex flex-wrap justify-center gap-2 mt-3">
                {roles.map(r => (
                  <Badge key={r} className="bg-secondary/10 text-secondary border border-secondary/20 text-xs font-bold">
                    {r === "teacher" ? "👨‍🏫 معلم" : r === "student" ? "🎓 طالب" : r === "parent" ? "👨‍👩‍👧 ولي أمر" : "🛡️ مسؤول"}
                  </Badge>
                ))}
              </div>
            </CardContent>
          </Card>
        </motion.div>

        {/* Personal Info */}
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }}>
          <Card className="border-0 shadow-card mb-6">
            <CardHeader>
              <CardTitle className="text-lg font-bold">البيانات الشخصية</CardTitle>
            </CardHeader>
            <CardContent className="space-y-5">
              <div>
                <Label className="text-xs font-bold text-muted-foreground">الاسم الكامل</Label>
                <Input value={fullName} onChange={e => setFullName(e.target.value)} className="mt-1.5 h-11 text-right rounded-xl bg-muted/30 border-border/50" />
              </div>
              <div>
                <Label className="text-xs font-bold text-muted-foreground">البريد الإلكتروني</Label>
                <Input value={user?.email || ""} disabled className="mt-1.5 h-11 text-right rounded-xl bg-muted/30 border-border/50 opacity-60" />
              </div>
              <div>
                <Label className="text-xs font-bold text-muted-foreground">رقم الجوال</Label>
                <Input value={phone} onChange={e => setPhone(e.target.value)} placeholder="966 5X XXX XXXX" className="mt-1.5 h-11 text-right rounded-xl bg-muted/30 border-border/50" dir="ltr" />
              </div>
              {phoneVerify && (
                <div className="rounded-xl border border-emerald-600/30 bg-emerald-50 p-3 space-y-2">
                  <p className="text-sm font-bold">أدخل رمز التحقق</p>
                  <p className="text-xs text-muted-foreground">أرسلنا رمزًا برسالة نصية إلى الرقم <span dir="ltr">+966 {phoneVerify}</span></p>
                  <div className="flex gap-2">
                    <Input value={phoneCode} onChange={(e) => setPhoneCode(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="••••••" className="h-11 text-center rounded-xl bg-white" dir="ltr" maxLength={6} />
                    <Button type="button" disabled={phoneVerifying || phoneCode.length < 4} onClick={() => void handleConfirmPhoneCode(phoneCode)} className="h-11 rounded-xl">
                      {phoneVerifying ? "جارٍ التحقق..." : "تأكيد الرقم"}
                    </Button>
                  </div>
                  <button type="button" onClick={() => { setPhoneVerify(null); setPhoneCode(""); }} className="text-xs font-bold text-muted-foreground hover:underline">إلغاء تغيير الرقم</button>
                </div>
              )}
              {isTeacher && (
                <div>
                  <Label className="text-xs font-bold text-muted-foreground">معلم / معلمة</Label>
                  <Select value={gender} onValueChange={setGender}>
                    <SelectTrigger className="mt-1.5 h-11 rounded-xl bg-muted/30 border-border/50">
                      <SelectValue placeholder="اختر" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="male">معلم</SelectItem>
                      <SelectItem value="female">معلمة</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
              {isStudent && inPersonPilot && (
                <div>
                  <Label className="text-xs font-bold text-muted-foreground flex items-center gap-1.5">
                    <GraduationCap className="h-3.5 w-3.5" /> المرحلة الدراسية
                  </Label>
                  <Select value={studentStage} onValueChange={setStudentStage}>
                    <SelectTrigger className="mt-1.5 h-11 rounded-xl bg-muted/30 border-border/50">
                      <SelectValue placeholder="اختر مرحلتك الدراسية" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="kindergarten">رياض الأطفال</SelectItem>
                      <SelectItem value="primary">ابتدائي</SelectItem>
                      <SelectItem value="middle">متوسط / إعدادي</SelectItem>
                      <SelectItem value="high_school">ثانوي</SelectItem>
                      <SelectItem value="university">جامعي</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
              {isStudent && (
                <section className="space-y-4 border-t pt-5">
                  <div>
                    <h3 className="font-bold">عنوانك للحصص الحضورية</h3>
                    <p className="mt-1 text-xs text-muted-foreground">احفظ عنوانك هنا، ثم اختر عنوان الزيارة عند طلب الحصة. لا يُشارك العنوان مع المعلم إلا بعد تأكيد الحجز.</p>
                  </div>
                  <GoogleMapLocationPicker
                    value={mapLocation}
                    onChange={setMapLocation}
                    searchPlaceholder="ابحث عن مدينتك أو عنوانك"
                    instruction="اختر مدينتك أو عنوانك من الاقتراحات، ثم احفظ العنوان للظهور في طلب الحصة."
                  />
                  {mapLocation && <p className="text-xs text-muted-foreground">{[mapLocation.country, mapLocation.city, mapLocation.formattedAddress].filter(Boolean).join(" · ")}</p>}
                  <Button type="button" onClick={saveStudentAddress} disabled={savingLocation || !mapLocation}>
                    {savingLocation ? "جارٍ الحفظ…" : "حفظ العنوان"}
                  </Button>
                  {savedAddresses.length > 0 && (
                    <ul className="space-y-2" aria-label="العناوين المحفوظة">
                      {savedAddresses.map((address) => (
                        <li key={address.id} className="rounded-lg border p-3 text-sm">
                          {address.name} <span className="text-muted-foreground">· {cities.find((city) => city.id === address.city_id)?.name_ar || "مدينة محفوظة"}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )}
            </CardContent>
          </Card>
        </motion.div>

        {/* Teacher Section */}
        {isTeacher && (
          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 }}>
            <Card className="border-0 shadow-card mb-6">
              <CardHeader>
                <CardTitle className="text-lg font-bold flex items-center gap-2">
                  <BookOpen className="h-5 w-5 text-primary" />
                  بيانات المعلم
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-5">
                {loadingTeacher ? (
                  <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
                ) : (
                  <>
                    <div>
                      <Label className="text-xs font-bold text-muted-foreground">السيرة الذاتية</Label>
                      <Textarea value={bio} onChange={e => setBio(e.target.value)} placeholder="اكتب نبذة عنك وخبراتك..." className="mt-1.5 text-right rounded-xl bg-muted/30 border-border/50 min-h-[100px]" />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <Label className="text-xs font-bold text-muted-foreground">سنوات الخبرة</Label>
                        <Input type="number" value={yearsExp} onChange={e => setYearsExp(e.target.value)} className="mt-1.5 h-11 rounded-xl bg-muted/30 border-border/50" dir="ltr" />
                      </div>
                      <div>
                        <Label className="text-xs font-bold text-muted-foreground">الجنسية</Label>
                        <select
                          value={nationality}
                          onChange={e => setNationality(e.target.value)}
                          className="mt-1.5 w-full h-11 rounded-xl bg-muted/30 border border-border/50 px-3 text-sm text-right"
                        >
                          <option value="">اختر الجنسية</option>
                          <option value="سعودي">سعودي</option>
                          <option value="مصري">مصري</option>
                          <option value="أردني">أردني</option>
                          <option value="سوري">سوري</option>
                          <option value="عراقي">عراقي</option>
                          <option value="يمني">يمني</option>
                          <option value="فلسطيني">فلسطيني</option>
                          <option value="لبناني">لبناني</option>
                          <option value="تونسي">تونسي</option>
                          <option value="جزائري">جزائري</option>
                          <option value="مغربي">مغربي</option>
                          <option value="سوداني">سوداني</option>
                          <option value="ليبي">ليبي</option>
                          <option value="إماراتي">إماراتي</option>
                          <option value="كويتي">كويتي</option>
                          <option value="بحريني">بحريني</option>
                          <option value="عماني">عماني</option>
                          <option value="قطري">قطري</option>
                          <option value="موريتاني">موريتاني</option>
                          <option value="أخرى">أخرى</option>
                        </select>
                      </div>
                    </div>
                    <div>
                      <Label className="text-xs font-bold text-muted-foreground flex items-center gap-1.5 mb-2">
                        <Clock className="h-3.5 w-3.5" /> ساعات التوفر
                      </Label>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <Label className="text-[10px] text-muted-foreground">من</Label>
                          <Input type="time" value={availFrom} onChange={e => setAvailFrom(e.target.value)} className="mt-1 h-11 rounded-xl bg-muted/30 border-border/50" dir="ltr" />
                        </div>
                        <div>
                          <Label className="text-[10px] text-muted-foreground">إلى</Label>
                          <Input type="time" value={availTo} onChange={e => setAvailTo(e.target.value)} className="mt-1 h-11 rounded-xl bg-muted/30 border-border/50" dir="ltr" />
                        </div>
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {[
                          ["sunday", "الأحد"], ["monday", "الاثنين"], ["tuesday", "الثلاثاء"],
                          ["wednesday", "الأربعاء"], ["thursday", "الخميس"], ["friday", "الجمعة"], ["saturday", "السبت"],
                        ].map(([value, label]) => {
                          const selected = availableDays.includes(value);
                          return (
                            <button
                              key={value}
                              type="button"
                              aria-pressed={selected}
                              onClick={() => setAvailableDays((days) => selected ? days.filter((day) => day !== value) : [...days, value])}
                              className={`rounded-full border px-3 py-1.5 text-xs ${selected ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground"}`}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <div>
                      <Label className="text-xs font-bold text-muted-foreground flex items-center gap-1.5 mb-2">
                        <Star className="h-3.5 w-3.5" /> المواد التي تدرّسها (يمكن اختيار أكثر من مادة)
                      </Label>
                      <div className="flex flex-wrap gap-2">
                        {allSubjects.map(s => {
                          const selected = teacherSubjects.includes(s.id);
                          return (
                            <button
                              key={s.id}
                              type="button"
                              aria-pressed={selected}
                              onClick={() => toggleSubject(s.id)}
                              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                                selected
                                  ? "bg-primary text-primary-foreground shadow-button"
                                  : "bg-muted/50 text-muted-foreground hover:bg-muted"
                              }`}
                            >
                              {selected && <CheckCircle className="h-3 w-3 inline ml-1" />}
                              {s.name}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <div>
                      <Label className="text-xs font-bold text-muted-foreground flex items-center gap-1.5 mb-2">
                        <GraduationCap className="h-3.5 w-3.5" /> المرحلة الدراسية (يمكن اختيار أكثر من مرحلة)
                      </Label>
                      <div className="flex flex-wrap gap-2">
                        {["رياض الأطفال", "الابتدائية", "المتوسطة", "الثانوية", "قدرات", "تحصيلي"].map(stage => {
                          const selected = teachingStages.includes(stage);
                          return (
                            <button
                              key={stage}
                              onClick={() => setTeachingStages(prev => prev.includes(stage) ? prev.filter(s => s !== stage) : [...prev, stage])}
                              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                                selected
                                  ? "bg-secondary text-secondary-foreground shadow-button"
                                  : "bg-muted/50 text-muted-foreground hover:bg-muted"
                              }`}
                            >
                              {selected && <CheckCircle className="h-3 w-3 inline ml-1" />}
                              {stage}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          </motion.div>
        )}

        {isTeacher && inPersonPilot && (
          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.16 }}>
            <Card className="border-0 shadow-card mb-6">
              <CardHeader>
                <CardTitle className="text-lg font-bold">موقع التدريس الحضوري</CardTitle>
                <p className="text-xs text-muted-foreground">يُحفظ موقع الخدمة بشكل خاص. لن يظهر موقعك أو تُفعّل الحصص الحضورية قبل موافقة الإدارة.</p>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="teaching-mode">طريقة التدريس</Label>
                  <Select value={teachingMode} onValueChange={(value) => setTeachingMode(value as typeof teachingMode)}>
                    <SelectTrigger id="teaching-mode"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="online">عن بُعد</SelectItem>
                      <SelectItem value="in_person">حضوري</SelectItem>
                      <SelectItem value="both">عن بُعد وحضوري</SelectItem>
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">لا يظهر خيار الحضوري للطلاب قبل اعتماد الإدارة.</p>
                </div>
                <div className="rounded-md border p-3 text-sm" role="status">
                  حالة اعتماد الحضوري: <strong>{teacherApproval === "approved" ? "معتمد" : teacherApproval === "rejected" ? "مرفوض" : teacherApproval === "pending" ? "قيد المراجعة" : "لم يُطلب بعد"}</strong>
                  {teacherApprovalReason && <p className="mt-1 text-muted-foreground">ملاحظة الإدارة: {teacherApprovalReason}</p>}
                </div>
                <GoogleMapLocationPicker
                  value={teacherLocation}
                  onChange={setTeacherLocation}
                  searchPlaceholder="ابحث عن مدينة التدريس أو عنوان الخدمة"
                  instruction="اختر مدينة التدريس أو عنوان الخدمة من الاقتراحات؛ ستُضاف المدينة تلقائياً عند الحفظ."
                />
                {teacherLocation && <p className="text-xs text-muted-foreground">{[teacherLocation.country, teacherLocation.city, teacherLocation.formattedAddress].filter(Boolean).join(" · ")}</p>}
                <div className="max-w-xs">
                  <Label htmlFor="teacher-radius">نطاق الخدمة (كم)</Label>
                  <Input id="teacher-radius" type="number" min="1" max="100" value={teacherRadius} onChange={(event) => setTeacherRadius(event.target.value)} />
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <Badge variant={teacherApproval === "approved" ? "default" : "outline"}>
                    حالة الاعتماد: {teacherApproval === "approved" ? "معتمد" : teacherApproval === "pending" ? "بانتظار المراجعة" : teacherApproval === "rejected" ? "مرفوض" : "لم يُرسل"}
                  </Badge>
                  <Button type="button" variant="outline" disabled={savingLocation || !teacherLocation} onClick={saveTeacherLocation}>
                    {savingLocation ? "جارٍ الإرسال…" : "حفظ الموقع وإرساله للاعتماد"}
                  </Button>
                </div>
                {cities.length === 0 && <p className="text-xs text-muted-foreground">ستُضاف المدينة تلقائياً عند اختيار موقع داخل السعودية من نتائج خرائط Google.</p>}
              </CardContent>
            </Card>
          </motion.div>
        )}

        {/* Payment Details - Teacher Only */}
        {isTeacher && (
          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.17 }}>
            <Card className="border-0 shadow-card mb-6">
              <CardHeader>
                <CardTitle className="text-lg font-bold flex items-center gap-2">
                  <CreditCard className="h-5 w-5 text-secondary" />
                  بيانات الدفع البنكية
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <Label className="text-xs font-bold text-muted-foreground">اسم البنك</Label>
                  <Input value={bankName} onChange={e => setBankName(e.target.value)} placeholder="مثال: البنك الأهلي" className="mt-1.5 text-right rounded-xl bg-muted/30 border-border/50" />
                </div>
                <div>
                  <Label className="text-xs font-bold text-muted-foreground">رقم الآيبان (IBAN)</Label>
                  <Input value={iban} onChange={e => setIban(e.target.value)} placeholder="SA00 0000 0000 0000 0000 0000" className="mt-1.5 rounded-xl bg-muted/30 border-border/50" dir="ltr" />
                </div>
                <div>
                  <Label className="text-xs font-bold text-muted-foreground">اسم صاحب الحساب</Label>
                  <Input value={accountHolder} onChange={e => setAccountHolder(e.target.value)} placeholder="الاسم كما هو في البنك" className="mt-1.5 text-right rounded-xl bg-muted/30 border-border/50" />
                </div>
                <p className="text-[10px] text-muted-foreground">🔒 بياناتك البنكية محمية ولا تُعرض إلا للإدارة عند معالجة طلبات السحب</p>
              </CardContent>
            </Card>
          </motion.div>
        )}

        {/* Certificates - Teacher Only */}
        {isTeacher && (
          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.19 }}>
            <Card className="border-0 shadow-card mb-6">
              <CardHeader>
                <CardTitle className="text-lg font-bold flex items-center gap-2">
                  <Award className="h-5 w-5 text-primary" />
                  الشهادات والمؤهلات
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {/* Upload new */}
                <div className="space-y-3 p-4 rounded-xl bg-muted/30 border border-border/50">
                  <div>
                    <Label className="text-xs font-bold text-muted-foreground">اسم الشهادة</Label>
                    <Input value={certName} onChange={e => setCertName(e.target.value)} placeholder="مثال: بكالوريوس تربية" className="mt-1.5 text-right rounded-xl bg-background border-border/50" />
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="file"
                      ref={certFileRef}
                      className="hidden"
                      accept=".pdf,.jpg,.jpeg,.png,.doc,.docx"
                      onChange={e => setCertFile(e.target.files?.[0] || null)}
                    />
                    <Button type="button" variant="outline" size="sm" className="rounded-xl gap-1.5 text-xs" onClick={() => certFileRef.current?.click()}>
                      <Upload className="h-3.5 w-3.5" />
                      اختر ملف
                    </Button>
                    {certFile && (
                      <div className="flex items-center gap-2 bg-muted/50 rounded-lg px-3 py-1.5 text-xs">
                        <FileText className="h-3.5 w-3.5 text-primary" />
                        <span className="truncate max-w-[150px]">{certFile.name}</span>
                        <button onClick={() => setCertFile(null)} className="text-muted-foreground hover:text-destructive">
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                  <Button onClick={handleUploadCert} disabled={uploadingCert || !certName.trim() || !certFile} size="sm" className="w-full rounded-xl gradient-cta text-secondary-foreground shadow-button gap-1.5">
                    {uploadingCert ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                    رفع الشهادة
                  </Button>
                </div>

                {/* List */}
                {certificates.length > 0 && (
                  <div className="space-y-2">
                    {certificates.map((c: any) => (
                      <div key={c.id} className="flex items-center justify-between p-3 rounded-xl bg-muted/50">
                        <div className="flex items-center gap-2">
                          <Award className="h-4 w-4 text-primary" />
                          <div>
                            <p className="text-sm font-bold text-foreground">{c.name}</p>
                            <p className="text-[10px] text-muted-foreground">{new Date(c.created_at).toLocaleDateString("ar-SA")}</p>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <a href={c.file_url} target="_blank" rel="noopener noreferrer">
                            <Button size="sm" variant="ghost" className="h-7 w-7 p-0"><FileText className="h-3.5 w-3.5 text-primary" /></Button>
                          </a>
                          <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-destructive hover:text-destructive" onClick={() => handleDeleteCert(c.id)}>
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                {certificates.length === 0 && (
                  <p className="text-xs text-muted-foreground text-center py-2">لم يتم رفع أي شهادات بعد</p>
                )}
              </CardContent>
            </Card>
          </motion.div>
        )}

        {/* Settings */}
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }}>
          <Card className="border-0 shadow-card mb-6">
            <CardHeader>
              <CardTitle className="text-lg font-bold">الإشعارات والإعدادات</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1">
              {[
                { icon: Bell, title: "قبل الحصة", desc: "تذكير قبل الحصة بـ 30 دقيقة", checked: notifyBefore, onChange: setNotifyBefore },
                { icon: Bell, title: "بعد الحصة", desc: "طلب تقييم بعد انتهاء الحصة", checked: notifyAfter, onChange: setNotifyAfter },
              ].map((item, i) => (
                <div key={i} className="flex items-center justify-between p-4 rounded-xl hover:bg-muted/50 transition-colors">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-muted flex items-center justify-center">
                      <item.icon className="h-4 w-4 text-muted-foreground" />
                    </div>
                    <div>
                      <p className="text-sm font-bold text-foreground">{item.title}</p>
                      <p className="text-xs text-muted-foreground">{item.desc}</p>
                    </div>
                  </div>
                  <Switch checked={item.checked} onCheckedChange={item.onChange} />
                </div>
              ))}
            </CardContent>
          </Card>
        </motion.div>

        {/* Save & Actions */}
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.25 }} className="space-y-3 sticky bottom-20 md:static md:bottom-auto z-20">
          <Button onClick={handleSaveProfile} disabled={saving} className="w-full gradient-cta shadow-button text-secondary-foreground rounded-xl font-bold h-14 text-base">
            {saving ? <Loader2 className="h-5 w-5 animate-spin ml-2" /> : <Save className="h-5 w-5 ml-2" />}
            حفظ جميع التغييرات
          </Button>
          <Button onClick={handleSignOut} variant="outline" className="w-full rounded-xl gap-2 h-12 text-muted-foreground">
            <LogOut className="h-4 w-4" /> تسجيل الخروج
          </Button>
        </motion.div>
      </div>
      <BottomNav />
    </div>
  );
};

export default Profile;
