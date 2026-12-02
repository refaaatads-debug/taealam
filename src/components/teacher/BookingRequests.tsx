import { useState, useEffect, useCallback, useRef } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { CalendarCheck, CheckCircle, Users, Loader2, ChevronDown, ChevronUp, Calendar as CalendarIcon } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "sonner";
import { useNotificationSound } from "@/hooks/useNotificationSound";
import CountdownTimer from "@/components/CountdownTimer";
import FirstImpressionDialog from "@/components/teacher/FirstImpressionDialog";
import { notificationTemplates } from "@/lib/notificationTemplates";
import { arabicBookingError } from "@/lib/arabicBookingError";

interface BookingRequest {
  id: string;
  student_id: string;
  subject_id: string;
  scheduled_at: string;
  duration_minutes: number;
  status: string;
  expires_at: string;
  group_id?: string | null;
  student_name?: string;
  subject_name?: string;
}

interface RequestGroup {
  key: string;          // group_id or single id
  group_id: string | null;
  student_id: string;
  student_name: string;
  subject_name: string;
  items: BookingRequest[];
  earliest_expires_at: string;
}

interface BookingRequestsProps {
  onAccepted?: () => void;
}

export default function BookingRequests({ onAccepted, embedded = false }: BookingRequestsProps & { embedded?: boolean }) {
  const { user, profile } = useAuth();
  const [requests, setRequests] = useState<BookingRequest[]>([]);
  const [accepting, setAccepting] = useState<string | null>(null);
  const [expiredKeys, setExpiredKeys] = useState<Set<string>>(new Set());
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [impressionFor, setImpressionFor] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const { play: playSound } = useNotificationSound();
  const prevCountRef = useRef(0);

  useEffect(() => {
    if (!user) return;
    fetchRequests();
    checkBusyStatus();

    const channel = supabase
      .channel("teacher-booking-requests")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "booking_requests" }, () => {
        playSound("booking");
        fetchRequests();
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "booking_requests" }, () => {
        fetchRequests();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "bookings", filter: `teacher_id=eq.${user.id}` }, () => {
        checkBusyStatus();
        fetchRequests();
      })
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, [user]);

  const checkBusyStatus = async () => {
    if (!user) return;
    // Only consider sessions that started in the last 4 hours to avoid stale
    // in_progress rows from old sessions that were never properly closed.
    const cutoff = new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString();
    const { data } = await supabase
      .from("bookings")
      .select("id")
      .eq("teacher_id", user.id)
      .eq("session_status", "in_progress")
      .gte("scheduled_at", cutoff)
      .limit(1);
    setIsBusy(!!(data && data.length > 0));
  };

  const fetchRequests = async () => {
    if (!user) return;
    const [
      { data },
      { data: rejectedIds, error: rejectedError },
      { data: activeBookings },
      { data: acceptedOnlineRequests },
      { data: myProfile },
    ] = await Promise.all([
      supabase.from("booking_requests" as any).select("*").eq("status", "open").order("scheduled_at", { ascending: true }),
      supabase.rpc("list_my_booking_request_rejection_ids" as any),
      supabase.from("bookings").select("scheduled_at,duration_minutes,instruction_duration_minutes").eq("teacher_id", user.id).in("status", ["pending", "confirmed"]),
      supabase.from("booking_requests" as any).select("scheduled_at,duration_minutes").eq("accepted_by", user.id).eq("status", "accepted"),
      supabase.from("profiles").select("gender").eq("user_id", user.id).single(),
    ]);
    const myGender = (myProfile as any)?.gender as string | undefined;
    if (rejectedError) {
      toast.error("تعذر تحميل الطلبات التي رفضتها. أعد تحميل الصفحة.");
      setRequests([]);
      return;
    }
    const rejected = new Set((rejectedIds || []) as string[]);

    if (!data || data.length === 0) { setRequests([]); return; }

    const now = Date.now();
    const busySlots = [
      ...((activeBookings || []) as any[]).map((b) => ({
        start: new Date(b.scheduled_at).getTime(),
        duration: Number(b.instruction_duration_minutes || b.duration_minutes || 45),
      })),
      ...((acceptedOnlineRequests || []) as any[]).map((r) => ({
        start: new Date(r.scheduled_at).getTime(),
        duration: Number(r.duration_minutes || 45),
      })),
    ];
    const validData = (data as any[]).filter((r: any) => {
      if (rejected.has(r.id)) return false;
      // Student requested a specific teacher gender (معلم/معلمة): hide from non-matching teachers,
      // including teachers who have not set their gender yet
      if (r.requested_gender && r.requested_gender !== myGender) return false;
      if (r.expires_at && new Date(r.expires_at).getTime() <= now) return false;
      const start = new Date(r.scheduled_at).getTime();
      const end = start + Number(r.duration_minutes || 45) * 60_000;
      return !busySlots.some((slot) => start < slot.start + slot.duration * 60_000 && end > slot.start);
    });

    if (validData.length === 0) { setRequests([]); return; }

    const studentIds = [...new Set(validData.map((r: any) => r.student_id))];
    const subjectIds = [...new Set(validData.map((r: any) => r.subject_id).filter(Boolean))];

    const [{ data: profiles }, { data: subjects }] = await Promise.all([
      supabase.from("public_profiles").select("user_id, full_name").in("user_id", studentIds),
      subjectIds.length > 0 ? supabase.from("subjects").select("id, name").in("id", subjectIds) : { data: [] },
    ]);

    const profileMap = new Map((profiles ?? []).map(p => [p.user_id, p.full_name]));
    const subjectMap = new Map((subjects ?? []).map(s => [s.id, s.name]));

    setRequests(validData.map((r: any) => ({
      ...r,
      student_name: profileMap.get(r.student_id) || "طالب",
      subject_name: subjectMap.get(r.subject_id) || "مادة",
    })));
  };

  // Build groups: rows sharing a non-null group_id are grouped; else singletons
  const buildGroups = (): RequestGroup[] => {
    const groups = new Map<string, RequestGroup>();
    for (const r of requests) {
      const key = r.group_id || r.id;
      const existing = groups.get(key);
      if (existing) {
        existing.items.push(r);
        if (new Date(r.expires_at).getTime() < new Date(existing.earliest_expires_at).getTime()) {
          existing.earliest_expires_at = r.expires_at;
        }
      } else {
        groups.set(key, {
          key,
          group_id: r.group_id || null,
          student_id: r.student_id,
          student_name: r.student_name || "طالب",
          subject_name: r.subject_name || "مادة",
          items: [r],
          earliest_expires_at: r.expires_at,
        });
      }
    }
    // Sort items inside each group by date
    for (const g of groups.values()) {
      g.items.sort((a, b) => +new Date(a.scheduled_at) - +new Date(b.scheduled_at));
    }
    return Array.from(groups.values());
  };

  const handleExpire = useCallback((key: string) => {
    setExpiredKeys(prev => new Set(prev).add(key));
  }, []);

  const handleRejectGroup = async (g: RequestGroup) => {
    try {
      // Direct REST UPDATE is blocked by RLS; use SECURITY DEFINER RPC instead.
      const { data: ok, error } = await supabase.rpc("reject_booking_request" as any, {
        _request_ids: g.items.map((r) => r.id),
        _teacher_id: user?.id ?? "",
      });
      if (error) throw error;
      if (!ok) throw new Error("لم يتم العثور على الطلب أو تم معالجته مسبقاً");
      fetchRequests();
      toast.info("تم رفض الطلب");
    } catch (e: any) {
      toast.error(e?.message || "حدث خطأ أثناء الرفض");
    }
  };

  // Check if booking conflicts with existing teacher schedule
  const hasConflict = async (scheduled_at: string, duration_minutes: number): Promise<boolean> => {
    if (!user) return false;
    const start = new Date(scheduled_at).getTime();
    const end = start + (duration_minutes || 45) * 60_000;
    const { data: existingBookings } = await supabase
      .from("bookings")
      .select("id, scheduled_at, duration_minutes, status")
      .eq("teacher_id", user.id)
      .in("status", ["pending", "confirmed"])
      .gte("scheduled_at", new Date(start - 24 * 60 * 60_000).toISOString())
      .lte("scheduled_at", new Date(end + 24 * 60 * 60_000).toISOString());
    if (!existingBookings) return false;
    return existingBookings.some(b => {
      const bStart = new Date(b.scheduled_at).getTime();
      const bEnd = bStart + (b.duration_minutes || 45) * 60_000;
      return start < bEnd && end > bStart;
    });
  };

  // Show first-impression once per student on the WHOLE platform.
  // Only triggers when the student has never had any prior booking with any teacher.
  // Persisted in DB so refreshes / re-accepts never re-show it.
  const maybeShowFirstImpression = async (studentId: string, studentName: string, justCreatedBookingIds: string[] = []) => {
    if (!user) return;

    // 1) Check if any teacher has already shown the first-impression for this student before
    const { data: existing } = await supabase
      .from("teacher_first_impressions" as any)
      .select("id")
      .eq("student_id", studentId)
      .limit(1)
      .maybeSingle();
    if (existing) return;

    // 2) Check whether the student has any PRIOR booking on the platform (excluding the ones we just created)
    let priorQuery = supabase
      .from("bookings")
      .select("id", { count: "exact", head: true })
      .eq("student_id", studentId);
    if (justCreatedBookingIds.length > 0) {
      priorQuery = priorQuery.not("id", "in", `(${justCreatedBookingIds.join(",")})`);
    }
    const { count: priorBookings } = await priorQuery;
    if ((priorBookings || 0) > 0) return; // not their first time on the platform

    // 3) Atomically claim the first-impression slot
    const { error } = await supabase
      .from("teacher_first_impressions" as any)
      .insert({ teacher_id: user.id, student_id: studentId } as any);
    if (!error) setImpressionFor(studentName);
  };

  // Finds the student's active plan with 15+ minutes. Uses a DB function so it also works for
  // first-time students (RLS hides their plan from a teacher until a booking exists).
  // If the function is not installed yet, fall back to the old direct read.
  const findStudentActiveSub = async (studentId: string): Promise<{ id: string; remaining_minutes: number } | null> => {
    const { data: rpcData, error: rpcError } = await supabase.rpc("get_request_student_active_subscription" as any, { _student_id: studentId });
    if (!rpcError) {
      const row = Array.isArray(rpcData) ? rpcData[0] : rpcData;
      return row ? { id: (row as any).id, remaining_minutes: Number((row as any).remaining_minutes) } : null;
    }
    const { data } = await supabase
      .from("user_subscriptions")
      .select("id, remaining_minutes")
      .eq("user_id", studentId)
      .eq("is_active", true)
      .gte("remaining_minutes", 15)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    return (data as any) ?? null;
  };

  const handleAcceptGroup = async (group: RequestGroup) => {
    if (!user) return;
    if (new Date(group.earliest_expires_at).getTime() <= Date.now()) {
      toast.info("انتهت صلاحية هذا الطلب");
      fetchRequests();
      return;
    }

    // ── Guard: Teacher must not be in an active session right now ──
    await checkBusyStatus();
    if (isBusy) {
      toast.error("أنت حالياً في جلسة نشطة. انتهِ منها قبل قبول طلبات جديدة.");
      return;
    }

    // Conflict check for ALL slots in the group
    for (const r of group.items) {
      if (await hasConflict(r.scheduled_at, r.duration_minutes)) {
        toast.error(`لديك حصة محجوزة بنفس وقت ${new Date(r.scheduled_at).toLocaleString("ar-SA")}. لا يمكن قبول هذا الطلب.`);
        return;
      }
    }

    // Check the student's balance BEFORE claiming the request. Claiming first left the
    // request stuck as "accepted" with no booking when the balance was too low.
    const preSub = await findStudentActiveSub(group.student_id);
    if (!preSub) {
      toast.error(`لا يمكن قبول طلب ${group.student_name}`, {
        description: "الطالب لا يمتلك باقة نشطة أو رصيده أقل من 15 دقيقة. لم يتم قبول الطلب.",
        duration: 6000,
      });
      return;
    }

    setAccepting(group.key);
    try {
      let acceptedRequests: BookingRequest[] = [];

      if (group.group_id) {
        // Atomic group accept
        const { data, error } = await supabase.rpc("accept_booking_group" as any, {
          _group_id: group.group_id,
          _teacher_id: user.id,
        });
        if (error) throw error;
        acceptedRequests = (data as any[]) || [];
        if (acceptedRequests.length === 0) {
          toast.info("تم قبول هذا الطلب من معلم آخر بالفعل");
          fetchRequests();
          setAccepting(null);
          return;
        }
      } else {
        // Single request accept (legacy)
        const r = group.items[0];
        const { data: ok, error } = await supabase.rpc("accept_booking_request" as any, {
          _request_id: r.id,
          _teacher_id: user.id,
        });
        if (error) throw error;
        if (!ok) {
          toast.info("تم قبول هذا الطلب من معلم آخر بالفعل");
          fetchRequests();
          setAccepting(null);
          return;
        }
        acceptedRequests = [r];
      }

      // Active plan (already checked before the claim; read again in case it changed).
      const activeSub = (await findStudentActiveSub(group.student_id)) ?? preSub;

      // Block acceptance if student has no active subscription with enough balance
      if (!activeSub) {
        toast.error(`لا يمكن قبول طلب ${group.student_name}`, {
          description: "الطالب لا يمتلك باقة نشطة أو رصيده أقل من 15 دقيقة. لا يمكن تأكيد الحصة.",
          duration: 6000,
        });
        setAccepting(null);
        return;
      }

      // Bulk insert bookings
      const bookingsPayload = acceptedRequests.map(r => ({
        student_id: r.student_id,
        teacher_id: user.id,
        subject_id: r.subject_id,
        scheduled_at: r.scheduled_at,
        duration_minutes: r.duration_minutes,
        status: "confirmed" as const,
        used_subscription: !!activeSub,
        subscription_id: activeSub?.id || null,
      }));

      const { data: createdBookings, error: bookingError } = await supabase
        .from("bookings")
        .insert(bookingsPayload)
        .select("id");

      if (bookingError) throw bookingError;

      // Notify student once for the whole group
      const count = acceptedRequests.length;
      await supabase.from("notifications").insert({
        user_id: group.student_id,
        ...notificationTemplates.bookingConfirmed({
          teacherName: profile?.full_name || "معلمك",
          subjectName: group.subject_name,
          count,
        }),
      });

      // Welcome chat on first booking only
      if (createdBookings && createdBookings[0]) {
        await supabase.from("chat_messages").insert({
          booking_id: createdBookings[0].id,
          sender_id: user.id,
          content: `مرحباً! أنا ${profile?.full_name || "معلمك"} وقبلت ${count > 1 ? `${count} حصص` : "طلب حصتك"} 🎉`,
        });
      }

      toast.success(count > 1 ? `تم قبول ${count} حصص بنجاح! 🎉` : "تم قبول الطلب بنجاح! 🎉");
      onAccepted?.();

      // First-impression dialog (DB-deduped, only for brand-new platform users)
      const newBookingIds = (createdBookings || []).map((b: any) => b.id);
      await maybeShowFirstImpression(group.student_id, group.student_name, newBookingIds);

      fetchRequests();
    } catch (e: any) {
      const message = String(e?.message || "");
      toast.error(
        message.includes("already has an in-person lesson")
          ? "تعارض موعد: لديك حصة حضورية في هذا الوقت."
          : arabicBookingError(e, "تعذر قبول الطلب بسبب تعارض أو مشكلة في الموعد.")
      );
      fetchRequests();
    } finally {
      setAccepting(null);
    }
  };

  const groups = buildGroups().filter(g => !expiredKeys.has(g.key));
  const Root = embedded ? "section" : Card;
  const Header = embedded ? "div" : CardHeader;
  const Content = embedded ? "div" : CardContent;

  return (
    <Root className={embedded ? "space-y-3" : "border-0 shadow-card"}>
      <Header className="pb-3">
        <CardTitle className="text-lg flex items-center gap-2 font-bold flex-wrap">
          <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center">
            <CalendarCheck className="h-4 w-4 text-primary" />
          </div>
          {embedded ? "طلبات الأونلاين" : "طلبات الحصص المتاحة"}
          {isBusy && (
            <Badge className="bg-amber-500/15 text-amber-600 border-0 text-xs animate-pulse">
              🔴 مشغول الآن
            </Badge>
          )}
          {groups.length > 0 && (
            <Badge className="mr-auto bg-destructive/10 text-destructive border-0 text-xs">
              {groups.length} طلب
            </Badge>
          )}
        </CardTitle>
      </Header>
      <Content className="space-y-3">
        {groups.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-6">لا توجد طلبات حصص جديدة</p>
        ) : (
          groups.map((g) => {
            const isMulti = g.items.length > 1;
            const isExpanded = expandedKey === g.key;
            const firstSlot = g.items[0];
            return (
              <motion.div
                key={g.key}
                initial={{ opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                className="rounded-xl bg-muted/50 hover:bg-muted transition-colors overflow-hidden"
              >
                <div className="flex items-start justify-between p-4 gap-3">
                  <div className="flex items-start gap-3 flex-1 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-card flex items-center justify-center border shrink-0">
                      <Users className="h-5 w-5 text-primary" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="font-bold text-sm text-foreground flex items-center gap-1.5 flex-wrap">
                        {g.student_name}
                        {isMulti && (
                          <button
                            onClick={() => setExpandedKey(isExpanded ? null : g.key)}
                            className="inline-flex items-center"
                          >
                            <Badge className="bg-primary/15 text-primary border-0 text-[10px] h-5 gap-1 cursor-pointer hover:bg-primary/25">
                              📚 {g.items.length} حصص في طلب واحد
                              {isExpanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                            </Badge>
                          </button>
                        )}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {g.subject_name} •{" "}
                        {new Date(firstSlot.scheduled_at).toLocaleDateString("ar-SA")} •{" "}
                        {new Date(firstSlot.scheduled_at).toLocaleTimeString("ar-SA", {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                        {isMulti && ` (+${g.items.length - 1} موعد آخر)`}
                      </p>
                      <p className="text-xs text-muted-foreground">{firstSlot.duration_minutes} دقيقة لكل حصة</p>
                      {g.earliest_expires_at && (
                        <div className="mt-1.5">
                          <CountdownTimer
                            expiresAt={g.earliest_expires_at}
                            onExpire={() => handleExpire(g.key)}
                            showLabel
                          />
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                      size="sm"
                      variant="outline"
                      className="rounded-xl gap-1 border-destructive/30 text-destructive hover:bg-destructive/10 px-3"
                      onClick={() => handleRejectGroup(g)}
                      disabled={accepting === g.key || expiredKeys.has(g.key)}
                      title="رفض الطلب"
                    >
                      رفض
                    </Button>
                    <Button
                      size="sm"
                      className="gradient-cta text-secondary-foreground rounded-xl shadow-button gap-1.5"
                      onClick={() => handleAcceptGroup(g)}
                      disabled={accepting === g.key || expiredKeys.has(g.key) || isBusy}
                      title={isBusy ? "أنت في جلسة نشطة الآن" : undefined}
                    >
                      {accepting === g.key ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <CheckCircle className="h-4 w-4" />
                      )}
                      {isMulti ? `اقبل ${g.items.length} حصص` : "اقبل الطلب"}
                    </Button>
                  </div>
                </div>

                <AnimatePresence>
                  {isMulti && isExpanded && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      className="border-t border-border/40 bg-background/40 overflow-hidden"
                    >
                      <ul className="divide-y divide-border/40">
                        {g.items.map((it, idx) => (
                          <li key={it.id} className="flex items-center gap-2 px-4 py-2 text-xs">
                            <CalendarIcon className="h-3.5 w-3.5 text-primary/70 shrink-0" />
                            <span className="font-bold text-foreground">#{idx + 1}</span>
                            <span className="text-foreground">
                              {new Date(it.scheduled_at).toLocaleDateString("ar-SA", {
                                weekday: "short",
                                day: "numeric",
                                month: "short",
                              })}
                            </span>
                            <span className="text-muted-foreground">
                              {new Date(it.scheduled_at).toLocaleTimeString("ar-SA", {
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </span>
                            <span className="mr-auto text-muted-foreground">{it.duration_minutes} د</span>
                          </li>
                        ))}
                      </ul>
                    </motion.div>
                  )}
                </AnimatePresence>
              </motion.div>
            );
          })
        )}
      </Content>

      <FirstImpressionDialog
        open={!!impressionFor}
        onOpenChange={(v) => !v && setImpressionFor(null)}
        studentName={impressionFor || undefined}
      />
    </Root>
  );
}
