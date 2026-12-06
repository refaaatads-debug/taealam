import { useState, useEffect, useCallback, useMemo } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Users, Loader2, Search, Trash2, Flag, EyeOff, CheckCircle2, XCircle, MessageSquare, Heart, RefreshCw, AlertCircle,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

interface CommunityPost {
  id: string;
  author_id: string | null;
  body: string;
  is_anonymous: boolean;
  created_at: string;
  comment_count: number;
  reaction_summary: Record<string, number>;
}

interface CommunityReport {
  id: string;
  reporter_id: string;
  post_id: string | null;
  comment_id: string | null;
  reason: string;
  status: string;
  created_at: string;
}

const initials = (name?: string | null) => (name || "؟").trim().split(" ").slice(0, 2).map((n) => n[0]).join("");

const timeLabel = (iso: string) => {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 60) return mins <= 1 ? "الآن" : `قبل ${mins} دقيقة`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `قبل ${hours} ساعة`;
  return `قبل ${Math.floor(hours / 24)} يوم`;
};

const reportStatusConfig: Record<string, { label: string; color: string }> = {
  open: { label: "مفتوح", color: "bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/30" },
  reviewed: { label: "تمت المراجعة", color: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30" },
  dismissed: { label: "تم التجاهل", color: "bg-muted text-muted-foreground border-border" },
};

const AdminCommunityTab = () => {
  const { user } = useAuth();
  const [tab, setTab] = useState<"posts" | "reports">("posts");
  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [reports, setReports] = useState<CommunityReport[]>([]);
  const [reportBodies, setReportBodies] = useState<Record<string, string | null>>({});
  const [authors, setAuthors] = useState<Map<string, { full_name: string | null; avatar_url: string | null }>>(new Map());
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [postsRes, reportsRes, authorsRes] = await Promise.all([
        (supabase.from("community_posts_public" as any) as any).select("*").order("created_at", { ascending: false }).limit(200),
        (supabase.from("community_reports" as any) as any).select("*").order("created_at", { ascending: false }).limit(200),
        (supabase.from("community_authors" as any) as any).select("user_id,full_name,avatar_url"),
      ]);
      if (postsRes.error) throw postsRes.error;
      if (reportsRes.error) throw reportsRes.error;
      setPosts((postsRes.data ?? []) as CommunityPost[]);
      const nextReports = (reportsRes.data ?? []) as CommunityReport[];
      setReports(nextReports);
      const map = new Map<string, { full_name: string | null; avatar_url: string | null }>();
      ((authorsRes.data ?? []) as any[]).forEach((a) => map.set(a.user_id, { full_name: a.full_name, avatar_url: a.avatar_url }));
      setAuthors(map);

      // Reported content excerpts come through the same public views (admin sees real authors there).
      const bodies: Record<string, string | null> = {};
      for (const report of nextReports) {
        if (report.post_id) {
          const { data } = await (supabase.from("community_posts_public" as any) as any).select("body").eq("id", report.post_id).maybeSingle();
          bodies[report.id] = (data as any)?.body ?? null;
        } else if (report.comment_id) {
          const { data } = await (supabase.from("community_comments_public" as any) as any).select("body").eq("id", report.comment_id).maybeSingle();
          bodies[report.id] = (data as any)?.body ?? null;
        }
      }
      setReportBodies(bodies);
    } catch (error) {
      console.error("community admin load error", error);
      toast.error("تعذر تحميل بيانات المجتمع المهنى");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const authorName = (authorId: string | null) => (authorId ? authors.get(authorId)?.full_name : null) || "معلم";

  const deletePost = async (post: CommunityPost) => {
    if (!user?.id) return;
    setBusyId(post.id);
    const { error } = await (supabase.from("community_posts" as any) as any)
      .update({ deleted_at: new Date().toISOString(), deleted_by: user.id })
      .eq("id", post.id);
    setBusyId(null);
    if (error) { toast.error("تعذر حذف المنشور"); return; }
    toast.success("تم حذف المنشور");
    await load();
  };

  const handleReport = async (report: CommunityReport, action: "delete" | "reviewed" | "dismissed") => {
    if (!user?.id) return;
    setBusyId(report.id);
    try {
      if (action === "delete") {
        if (report.post_id) {
          const { error } = await (supabase.from("community_posts" as any) as any)
            .update({ deleted_at: new Date().toISOString(), deleted_by: user.id }).eq("id", report.post_id);
          if (error) throw error;
        }
        if (report.comment_id) {
          const { error } = await (supabase.from("community_comments" as any) as any)
            .update({ deleted_at: new Date().toISOString(), deleted_by: user.id }).eq("id", report.comment_id);
          if (error) throw error;
        }
      }
      const { error } = await (supabase.from("community_reports" as any) as any)
        .update({ status: action === "delete" ? "reviewed" : action }).eq("id", report.id);
      if (error) throw error;
      toast.success(action === "delete" ? "تم حذف المحتوى وإغلاق البلاغ" : action === "reviewed" ? "تم تعليم البلاغ كمُراجع" : "تم تجاهل البلاغ");
    } catch {
      toast.error("تعذر تنفيذ الإجراء");
    }
    setBusyId(null);
    await load();
  };

  const openReportsCount = useMemo(() => reports.filter((r) => r.status === "open").length, [reports]);
  const filteredPosts = useMemo(() => {
    const q = search.trim();
    if (!q) return posts;
    return posts.filter((p) => p.body.includes(q) || authorName(p.author_id).includes(q));
  }, [posts, search, authors]);

  const totalReactions = (summary: Record<string, number>) => Object.values(summary || {}).reduce((a, b) => a + b, 0);

  return (
    <div className="space-y-4" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold flex items-center gap-2">
            <Users className="h-5 w-5 text-primary" />
            المجتمع المهنى
          </h2>
          <p className="text-sm text-muted-foreground mt-1">متابعة منشورات المعلمين والبلاغات الواردة — تظهر هوية الناشر الحقيقية للإدارة حتى في المنشورات المجهولة</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={cn("h-4 w-4 ml-1", loading && "animate-spin")} />
          تحديث
        </Button>
      </div>

      <Tabs value={tab} onValueChange={(v) => setTab(v as "posts" | "reports")}>
        <TabsList>
          <TabsTrigger value="posts">المنشورات ({posts.length})</TabsTrigger>
          <TabsTrigger value="reports">
            البلاغات
            {openReportsCount > 0 && (
              <Badge variant="destructive" className="mr-2 px-1.5">{openReportsCount}</Badge>
            )}
          </TabsTrigger>
        </TabsList>
      </Tabs>

      {tab === "posts" && (
        <div className="relative">
          <Search className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="ابحث في المنشورات أو باسم الناشر..." className="pr-9" />
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-16 text-muted-foreground gap-2">
          <Loader2 className="h-5 w-5 animate-spin" />
          جارٍ التحميل...
        </div>
      ) : tab === "posts" ? (
        filteredPosts.length === 0 ? (
          <Card><CardContent className="py-12 text-center text-muted-foreground">لا توجد منشورات بعد.</CardContent></Card>
        ) : (
          <div className="space-y-3">
            {filteredPosts.map((post) => (
              <Card key={post.id}>
                <CardContent className="p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <Avatar className="h-10 w-10">
                        <AvatarFallback className={cn("text-sm font-bold", post.is_anonymous ? "bg-slate-700 text-white" : "bg-primary/10 text-primary")}>
                          {post.is_anonymous ? <EyeOff className="h-4 w-4" /> : initials(authorName(post.author_id))}
                        </AvatarFallback>
                      </Avatar>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-sm">{authorName(post.author_id)}</span>
                          {post.is_anonymous && (
                            <Badge variant="outline" className="bg-slate-700/10 text-slate-700 dark:text-slate-300 border-slate-500/30 text-[11px]">نُشر كمجهول</Badge>
                          )}
                        </div>
                        <span className="text-xs text-muted-foreground">{timeLabel(post.created_at)}</span>
                      </div>
                    </div>
                    <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" disabled={busyId === post.id} onClick={() => void deletePost(post)}>
                      {busyId === post.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                    </Button>
                  </div>
                  <p className="text-sm leading-7 mt-3 whitespace-pre-wrap">{post.body}</p>
                  <div className="flex items-center gap-4 mt-3 text-xs text-muted-foreground">
                    <span className="flex items-center gap-1"><Heart className="h-3.5 w-3.5" />{totalReactions(post.reaction_summary)} تفاعل</span>
                    <span className="flex items-center gap-1"><MessageSquare className="h-3.5 w-3.5" />{post.comment_count} تعليق</span>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )
      ) : reports.length === 0 ? (
        <Card><CardContent className="py-12 text-center text-muted-foreground">لا توجد بلاغات حتى الآن.</CardContent></Card>
      ) : (
        <div className="space-y-3">
          {reports.map((report) => {
            const status = reportStatusConfig[report.status] ?? reportStatusConfig.open;
            const target = reportBodies[report.id];
            return (
              <Card key={report.id}>
                <CardContent className="p-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <Flag className="h-4 w-4 text-amber-600" />
                      <span className="font-semibold text-sm">بلاغ من {authorName(report.reporter_id)}</span>
                      <span className="text-xs text-muted-foreground">{timeLabel(report.created_at)}</span>
                    </div>
                    <Badge variant="outline" className={cn("text-[11px]", status.color)}>{status.label}</Badge>
                  </div>
                  <p className="text-sm leading-7 mt-3">{report.reason}</p>
                  {target && (
                    <div className="mt-3 rounded-lg bg-muted p-3 text-xs text-muted-foreground leading-6">
                      <span className="font-semibold">{report.post_id ? "المنشور: " : "التعليق: "}</span>
                      {target.length > 180 ? target.slice(0, 180) + "…" : target}
                    </div>
                  )}
                  {report.status === "open" && (
                    <div className="flex flex-wrap items-center gap-2 mt-4">
                      <Button size="sm" variant="destructive" disabled={busyId === report.id} onClick={() => void handleReport(report, "delete")}>
                        <Trash2 className="h-3.5 w-3.5 ml-1" />حذف المحتوى
                      </Button>
                      <Button size="sm" variant="outline" className="text-emerald-700 border-emerald-500/40" disabled={busyId === report.id} onClick={() => void handleReport(report, "reviewed")}>
                        <CheckCircle2 className="h-3.5 w-3.5 ml-1" />تمت المراجعة
                      </Button>
                      <Button size="sm" variant="outline" disabled={busyId === report.id} onClick={() => void handleReport(report, "dismissed")}>
                        <XCircle className="h-3.5 w-3.5 ml-1" />تجاهل
                      </Button>
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default AdminCommunityTab;
