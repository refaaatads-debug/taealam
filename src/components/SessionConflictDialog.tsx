import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

type ConflictDetail = { userId: string; myToken: string; mode?: "conflict" | "displaced" };

let openConflictDialog: ((detail: ConflictDetail) => void) | null = null;

export const triggerSessionConflict = (detail: ConflictDetail) => {
  if (openConflictDialog) openConflictDialog(detail);
};

const SessionConflictDialog = () => {
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState<ConflictDetail | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    openConflictDialog = (d) => {
      setDetail(d);
      setOpen(true);
    };
    return () => {
      openConflictDialog = null;
    };
  }, []);

  const handleSignOut = async () => {
    setLoading(true);
    // Keep logout local to this browser session so it does not revoke the
    // user's mobile authentication token.
    await supabase.auth.signOut({ scope: "local" });
    localStorage.removeItem("session_token");
    sessionStorage.removeItem("session_token");
    window.location.href = "/login";
  };

  const handleTakeOver = async () => {
    if (!detail) return;
    setLoading(true);
    try {
      const deviceInfo = `${navigator.platform} - ${navigator.userAgent.substring(0, 100)}`;
      localStorage.setItem("session_token", detail.myToken);
      // Explicit user choice: force-claim the web session for this device (server side)
      const { error } = await (supabase as any).rpc("claim_active_session", {
        p_token: detail.myToken,
        p_device: deviceInfo,
        p_type: "web",
        p_force: true,
      });
      if (error) throw error;
      setOpen(false);
      setLoading(false);
    } catch (e) {
      console.error("Take-over failed:", e);
      setLoading(false);
    }
  };

  return (
    <AlertDialog open={open}>
      <AlertDialogContent dir="rtl">
        <AlertDialogHeader>
          <AlertDialogTitle>جلسة نشطة على جهاز آخر</AlertDialogTitle>
          <AlertDialogDescription>
            {detail?.mode === "displaced"
              ? "تم فتح حسابك على جهاز أو متصفح آخر وتم إخراجك من هنا. يمكنك تسجيل الخروج من هذا الجهاز، أو المتابعة هنا وإخراج الجهاز الآخر."
              : "حسابك مفتوح حالياً على متصفح أو جهاز آخر. يمكنك إما تسجيل الخروج من هذا الجهاز، أو متابعة الاستخدام هنا وإخراج الجهاز الآخر. (يمكن استخدام الحساب على الويب والتطبيق معاً.)"}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-2">
          <AlertDialogCancel disabled={loading} onClick={handleSignOut}>
            تسجيل الخروج من هنا
          </AlertDialogCancel>
          <AlertDialogAction disabled={loading} onClick={handleTakeOver}>
            متابعة هنا وإخراج باقي الأجهزة
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

export default SessionConflictDialog;
