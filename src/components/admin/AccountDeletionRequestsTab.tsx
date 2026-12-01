import { useState, useEffect, useCallback } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { UserX, Loader2, Clock, CheckCircle, XCircle, RefreshCw, AlertTriangle, Search } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "sonner";
import StatusFilter from "./StatusFilter";

type DeletionStatus = "pending" | "in_progress" | "completed" | "rejected";

interface DeletionRequest {
  id: string;
  user_id: string;
  email: string | null;
  reason: string | null;
  status: DeletionStatus;
  admin_note: string | null;
  created_at: string;
  handled_at: string | null;
  handled_by: string | null;
  full_name?: string | null;
  phone?: string | null;
}

const STATUS_LABELS: Record<DeletionStatus, string> = {
  pending: "قيد الانتظار",
  in_progress: "قيد المعالجة",
  completed: "مكتمل",
  rejected: "مرفوض",
};

const STATUS_BADGE_CLASS: Record<DeletionStatus, string> = {
  pending: "bg-amber-100 text-amber-800 border-amber-200",
  in_progress: "bg-blue-100 text-blue-800 border-blue-200",
  completed: "bg-emerald-100 text-emerald-800 border-emerald-200",
  rejected: "bg-rose-100 text-rose-800 border-rose-200",
};

const AccountDeletionRequestsTab = () => {
  const { user } = useAuth();
  const [requests, setRequests] = useState<DeletionRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    setLoading(true);
    const { data, error } = await (supabase as any)
      .from("account_deletion_requests")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) {
      toast.error("تعذر تحميل طلبات حذف الحساب");
      setLoading(false);
      return;
    }
    const rows = (data ?? []) as DeletionRequest[];
    if (rows.length > 0) {
      const userIds = [...new Set(rows.map((r) => r.user_id))];
      const { data: profiles } = await supabase
        .from("profiles")
        .select("user_id, full_name, phone")
        .in("user_id", userIds);
      const profileMap = new Map((profiles ?? []).map((p: any) => [p.user_id, p]));
      setRequests(rows.map((r) => ({ ...r, full_name: profileMap.get(r.user_id)?.full_name ?? null, phone: profileMap.get(r.user_id)?.phone ?? null })));
    } else {
      setRequests([]);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchData();
    const channel = supabase
      .channel("admin-account-deletion-requests")
      .on("postgres_changes", { event: "*", schema: "public", table: "account_deletion_requests" }, () => fetchData())
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [fetchData]);

  const updateStatus = async (req: DeletionRequest, status: DeletionStatus) => {
    if (!user) return;
    setUpdatingId(req.id);
    const adminNote = (notes[req.id] ?? "").trim();
    const { error } = await (supabase as any)
      .from("account_deletion_requests")
      .update({
        status,
        admin_note: adminNote || req.admin_note || null,
        handled_at: new Date().toISOString(),
        handled_by: user.id,
      })
      .eq("id", req.id);
    setUpdatingId(null);
    if (error) {
      toast.error("تعذر تحديث حالة الطلب");
      return;
    }
    toast.success(`تم تحديث الطلب إلى «${STATUS_LABELS[status]}»`);
    fetchData();
  };

  const filtered = requests.filter((r) => {
    if (statusFilter !== "all" && r.status !== statusFilter) return false;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      const hay = `${r.email ?? ""} ${r.full_name ?? ""} ${r.phone ?? ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const pendingCount = requests.filter((r) => r.status === "pending").length;

  return (
    <div className="space-y-4">
      <Card className="border-amber-200 bg-amber-50/60">
        <CardContent className="flex items-start gap-3 py-4">
          <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
          <p className="text-sm text-amber-900 leading-relaxed">
            هذا القسم لإدارة ومتابعة طلبات حذف الحساب فقط. تحديث الحالة هنا لا يحذف أي بيانات تلقائيًا؛ حذف بيانات المستخدم الفعلي يتم يدويًا بعد التحقق من هوية صاحب الطلب.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center gap-3">
            <CardTitle className="flex items-center gap-2 text-lg">
              <UserX className="h-5 w-5" />
              طلبات حذف الحساب
              {pendingCount > 0 && (
                <Badge variant="destructive" className="rounded-full px-2">{pendingCount} بانتظار المراجعة</Badge>
              )}
            </CardTitle>
            <div className="mr-auto flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="بحث بالبريد أو الاسم أو الهاتف"
                  className="pr-9 w-64"
                />
              </div>
              <StatusFilter
                value={statusFilter}
                onChange={setStatusFilter}
                placeholder="كل الحالات"
                options={[
                  { value: "pending", label: STATUS_LABELS.pending },
                  { value: "in_progress", label: STATUS_LABELS.in_progress },
                  { value: "completed", label: STATUS_LABELS.completed },
                  { value: "rejected", label: STATUS_LABELS.rejected },
                ]}
              />
              <Button variant="outline" size="icon" onClick={fetchData} disabled={loading} title="تحديث">
                <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {loading && requests.length === 0 ? (
            <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
          ) : filtered.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">لا توجد طلبات مطابقة.</p>
          ) : (
            filtered.map((req) => (
              <Card key={req.id} className="border-slate-200">
                <CardContent className="py-4 space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-foreground">{req.full_name || "مستخدم"}</span>
                    <span dir="ltr" className="text-sm text-muted-foreground">{req.email || "—"}</span>
                    {req.phone && <span dir="ltr" className="text-sm text-muted-foreground">{req.phone}</span>}
                    <Badge className={`mr-auto border ${STATUS_BADGE_CLASS[req.status]}`}>{STATUS_LABELS[req.status]}</Badge>
                  </div>
                  {req.reason && (
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      <span className="font-semibold text-foreground">السبب: </span>{req.reason}
                    </p>
                  )}
                  <p className="text-xs text-muted-foreground flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5" />
                    أُرسل {new Date(req.created_at).toLocaleString("ar-SA")}
                    {req.handled_at && <> · آخر معالجة {new Date(req.handled_at).toLocaleString("ar-SA")}</>}
                  </p>
                  {req.admin_note && (
                    <p className="text-sm text-muted-foreground">
                      <span className="font-semibold text-foreground">ملاحظة الإدارة: </span>{req.admin_note}
                    </p>
                  )}
                  <Textarea
                    value={notes[req.id] ?? ""}
                    onChange={(e) => setNotes((prev) => ({ ...prev, [req.id]: e.target.value }))}
                    placeholder="ملاحظة داخلية (اختياري) — تُحفظ مع تحديث الحالة"
                    rows={2}
                    maxLength={500}
                    className="text-sm"
                  />
                  <div className="flex flex-wrap gap-2">
                    {req.status === "pending" && (
                      <Button size="sm" variant="outline" disabled={updatingId === req.id} onClick={() => updateStatus(req, "in_progress")}>
                        {updatingId === req.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Clock className="h-4 w-4 ml-1" />}
                        بدء المعالجة
                      </Button>
                    )}
                    {(req.status === "pending" || req.status === "in_progress") && (
                      <>
                        <Button size="sm" variant="default" disabled={updatingId === req.id} onClick={() => updateStatus(req, "completed")}>
                          {updatingId === req.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle className="h-4 w-4 ml-1" />}
                          تم الحذف (مكتمل)
                        </Button>
                        <Button size="sm" variant="destructive" disabled={updatingId === req.id} onClick={() => updateStatus(req, "rejected")}>
                          {updatingId === req.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <XCircle className="h-4 w-4 ml-1" />}
                          رفض الطلب
                        </Button>
                      </>
                    )}
                    {(req.status === "completed" || req.status === "rejected") && (
                      <Button size="sm" variant="outline" disabled={updatingId === req.id} onClick={() => updateStatus(req, "pending")}>
                        {updatingId === req.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4 ml-1" />}
                        إعادة فتح الطلب
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default AccountDeletionRequestsTab;
