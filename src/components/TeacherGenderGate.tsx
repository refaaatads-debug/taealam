import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

// Teachers must declare معلم/معلمة. Until they do, a blocking dialog asks on
// every login; students can filter search results by this choice.
const TeacherGenderGate = () => {
  const { user, roles, loading } = useAuth();
  const [needsGender, setNeedsGender] = useState(false);
  const [saving, setSaving] = useState<"male" | "female" | null>(null);

  const isTeacher = roles.includes("teacher");

  useEffect(() => {
    if (loading || !user || !isTeacher) { setNeedsGender(false); return; }
    let cancelled = false;
    supabase
      .from("profiles")
      .select("gender")
      .eq("user_id", user.id)
      .single()
      .then(({ data }) => {
        if (cancelled) return;
        const g = (data as any)?.gender;
        setNeedsGender(!g);
      });
    return () => { cancelled = true; };
  }, [user, loading, isTeacher]);

  const save = async (gender: "male" | "female") => {
    if (!user || saving) return;
    setSaving(gender);
    const { error } = await supabase
      .from("profiles")
      .update({ gender } as any)
      .eq("user_id", user.id);
    setSaving(null);
    if (error) {
      toast.error("تعذر الحفظ، حاول مرة أخرى.");
      return;
    }
    setNeedsGender(false);
    toast.success("تم الحفظ");
  };

  if (!needsGender) return null;

  return (
    <AlertDialog open>
      <AlertDialogContent dir="rtl" onEscapeKeyDown={(e) => e.preventDefault()} className="text-center">
        <AlertDialogHeader>
          <AlertDialogTitle className="text-center">حدّد: معلم أم معلمة؟</AlertDialogTitle>
          <AlertDialogDescription className="text-center">
            يظهر اختيارك للطلاب عند البحث عن معلم، ولا يمكن تخطي هذه الخطوة.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="grid grid-cols-2 gap-3 mt-2">
          <Button size="lg" className="h-14 text-lg font-bold" onClick={() => save("male")} disabled={saving !== null}>
            {saving === "male" ? <Loader2 className="h-5 w-5 animate-spin" /> : "معلم"}
          </Button>
          <Button size="lg" variant="secondary" className="h-14 text-lg font-bold" onClick={() => save("female")} disabled={saving !== null}>
            {saving === "female" ? <Loader2 className="h-5 w-5 animate-spin" /> : "معلمة"}
          </Button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
};

export default TeacherGenderGate;
