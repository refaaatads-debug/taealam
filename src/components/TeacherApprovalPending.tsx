import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Clock, MessageCircle } from "lucide-react";

const TeacherApprovalPending = () => (
  <div className="min-h-screen flex items-center justify-center bg-muted/30 p-4" dir="rtl">
    <div className="max-w-md w-full bg-card rounded-2xl shadow-card p-8 text-center space-y-5">
      <div className="w-16 h-16 rounded-2xl bg-primary/10 flex items-center justify-center mx-auto">
        <Clock className="h-8 w-8 text-primary" />
      </div>
      <div className="space-y-2">
        <h1 className="text-xl font-black text-foreground">حسابك قيد المراجعة</h1>
        <p className="text-muted-foreground text-sm leading-relaxed">
          استلمنا بياناتك كاملة. يراجع فريق أجيال حسابك الآن، وسيصلك إشعار فور اعتماد حسابك كمعلم. لا يمكن استخدام الحساب قبل الاعتماد.
        </p>
      </div>
      <Button asChild variant="outline" className="w-full rounded-xl gap-2">
        <Link to="/support">
          <MessageCircle className="h-4 w-4" />
          تواصل مع خدمة العملاء
        </Link>
      </Button>
    </div>
  </div>
);

export default TeacherApprovalPending;
