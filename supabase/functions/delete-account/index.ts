import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient, SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.0?bundle";
import { getCorsHeaders } from "../_shared/cors.ts";
import { checkEdgeRateLimit } from "../_shared/rate-limit.ts";

// PREVIEW, NOT DEPLOYED. Apple App Review Guideline 5.1.1(v): in-app account deletion.
// Called by the app: supabase.functions.invoke("delete-account", { body: { confirm: true } })
// with the user's JWT. Answers { ok: true } or { ok: false, error: "..." }.
//
// Owner decisions applied here (2026-11-28):
//   1. Deletion is blocked while the user has wallet balance or remaining
//      subscription sessions, until consumed or settled via support.
//   2. Financial records (wallet_transactions, withdrawals, teacher payments)
//      are kept for 5 years, anonymized (they reference only the user id).
//   3. A teacher with unpaid earnings or a pending withdrawal cannot delete
//      the account until the money is withdrawn.
//   4. If the user signed in with Apple, the Apple token is revoked (best effort).

function jsonResponse(body: unknown, status: number, corsHeaders: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function block(message: string, corsHeaders: Record<string, string>): Response {
  return jsonResponse({ ok: false, error: message }, 409, corsHeaders);
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Best-effort Apple token revocation (Apple tech note TN3194). Supabase does not
// store the Apple refresh token by default, so this only runs when the project
// stores one (user_metadata.apple_refresh_token) and APPLE_REVOKE_CLIENT_SECRET
// (a JWT signed with the Sign in with Apple .p8 key) is configured as a secret.
// Never throws: a failed revocation must not block the deletion itself.
async function revokeAppleGrant(supabase: SupabaseClient, userId: string): Promise<void> {
  try {
    const { data, error } = await supabase.auth.admin.getUserById(userId);
    if (error || !data.user) return;
    const isApple =
      data.user.app_metadata?.provider === "apple" ||
      (data.user.identities ?? []).some((identity) => identity.provider === "apple");
    if (!isApple) return;
    const clientSecret = Deno.env.get("APPLE_REVOKE_CLIENT_SECRET");
    const refreshToken = data.user.user_metadata?.apple_refresh_token;
    if (!clientSecret || typeof refreshToken !== "string" || !refreshToken) {
      console.warn("delete-account: Apple user but revoke skipped (missing APPLE_REVOKE_CLIENT_SECRET or stored refresh token)");
      return;
    }
    const clientId = Deno.env.get("APPLE_CLIENT_ID") ?? "com.ajyalalmaerifa.app";
    const res = await fetch("https://appleid.apple.com/auth/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        token: refreshToken,
        token_type_hint: "refresh_token",
      }),
    });
    if (!res.ok) console.error("delete-account: Apple revoke returned", res.status);
  } catch (err) {
    console.error("delete-account: Apple revoke failed", err instanceof Error ? err.message : "unknown");
  }
}

serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  const rate = checkEdgeRateLimit(req, "delete-account", 3, 300_000);
  if (!rate.allowed) {
    return new Response(JSON.stringify({ ok: false, error: "طلبات كثيرة، حاول لاحقاً" }), {
      status: 429,
      headers: { ...corsHeaders, "Content-Type": "application/json", "Retry-After": String(rate.retryAfterSeconds) },
    });
  }

  try {
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { auth: { persistSession: false } },
    );

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return jsonResponse({ ok: false, error: "غير مصرح" }, 401, corsHeaders);
    const { data: userData, error: userErr } = await supabase.auth.getUser(authHeader.replace("Bearer ", ""));
    if (userErr || !userData.user) return jsonResponse({ ok: false, error: "غير مصرح" }, 401, corsHeaders);
    const userId = userData.user.id; // identity comes only from the JWT, never from the body

    let payload: { confirm?: boolean } = {};
    try {
      payload = await req.json();
    } catch {
      payload = {};
    }
    if (payload?.confirm !== true) {
      return jsonResponse({ ok: false, error: "تأكيد الحذف مطلوب" }, 400, corsHeaders);
    }

    // ---- Blocker checks (owner decisions) ----

    // Decision 1a: wallet balance must be zero.
    const { data: wallet, error: walletErr } = await supabase
      .from("wallets").select("balance").eq("user_id", userId).maybeSingle();
    if (walletErr) throw walletErr;
    if (wallet && Number(wallet.balance) > 0) {
      return block("لا يمكن حذف الحساب وفي محفظتك رصيد. استهلك الرصيد أو تواصل مع الدعم أولاً.", corsHeaders);
    }

    // Decision 1b: no remaining sessions/hours on an active subscription.
    const nowIso = new Date().toISOString();
    const { data: subs, error: subsErr } = await supabase
      .from("user_subscriptions").select("id")
      .eq("user_id", userId).eq("is_active", true)
      .gt("sessions_remaining", 0).gt("ends_at", nowIso).limit(1);
    if (subsErr) throw subsErr;
    if (subs && subs.length > 0) {
      return block("لا يمكن حذف الحساب وعندك حصص باقية في اشتراكك. استهلكها أو تواصل مع الدعم.", corsHeaders);
    }

    // No upcoming or ongoing bookings (either side).
    const { data: upcoming, error: upcomingErr } = await supabase
      .from("bookings").select("id")
      .or(`student_id.eq.${userId},teacher_id.eq.${userId}`)
      .in("status", ["pending", "confirmed"])
      .gt("scheduled_at", nowIso).limit(1);
    if (upcomingErr) throw upcomingErr;
    if (upcoming && upcoming.length > 0) {
      return block("عندك حجوزات قادمة. ألغها أو أكملها قبل حذف الحساب.", corsHeaders);
    }

    // Decision 3: a teacher with a pending withdrawal cannot delete.
    const { data: pendingWithdrawals, error: pendingErr } = await supabase
      .from("withdrawal_requests").select("id")
      .eq("teacher_id", userId)
      .in("status", ["pending", "approved", "processing"]).limit(1);
    if (pendingErr) throw pendingErr;
    if (pendingWithdrawals && pendingWithdrawals.length > 0) {
      return block("عندك طلب سحب معلق. لازم يكتمل قبل حذف الحساب.", corsHeaders);
    }

    // Decision 3 (continued): a teacher with unpaid available earnings cannot delete.
    // Mirrors validate_withdrawal_minimum(): available = confirmed earnings minus
    // amounts already allocated to open or paid withdrawals.
    const { data: confirmedRows, error: confirmedErr } = await supabase
      .from("teacher_earnings").select("amount")
      .eq("teacher_id", userId).eq("status", "confirmed");
    if (confirmedErr) throw confirmedErr;
    const confirmedTotal = (confirmedRows ?? []).reduce((sum, row) => sum + Number(row.amount), 0);

    const { data: allocationRows, error: allocErr } = await supabase
      .from("teacher_withdrawal_earning_allocations")
      .select("amount, withdrawal_requests!inner(teacher_id, status)")
      .eq("withdrawal_requests.teacher_id", userId)
      .in("withdrawal_requests.status", ["pending", "approved", "processing", "paid"]);
    if (allocErr) throw allocErr;
    const allocatedTotal = (allocationRows ?? []).reduce((sum, row) => sum + Number(row.amount), 0);

    if (confirmedTotal - allocatedTotal > 0.01) {
      return block("عندك أرباح لم تسحبها بعد. اسحبها أولاً قبل حذف الحساب.", corsHeaders);
    }

    const { data: inPersonRows, error: inPersonErr } = await supabase
      .from("in_person_teacher_earnings").select("id")
      .eq("teacher_id", userId).eq("status", "available").limit(1);
    if (inPersonErr) throw inPersonErr;
    if (inPersonRows && inPersonRows.length > 0) {
      return block("عندك أرباح لم تسحبها بعد. اسحبها أولاً قبل حذف الحساب.", corsHeaders);
    }

    // Same rule for unpaid in-person compensations (cancellation settlements
    // also end up as teacher money via in_person_teacher_compensations).
    const { data: compRows, error: compErr } = await supabase
      .from("in_person_teacher_compensations").select("id")
      .eq("teacher_id", userId).eq("status", "available").limit(1);
    if (compErr) throw compErr;
    if (compRows && compRows.length > 0) {
      return block("عندك أرباح لم تسحبها بعد. اسحبها أولاً قبل حذف الحساب.", corsHeaders);
    }

    // ---- Deletion ----

    // Revoke the Sign in with Apple grant (best effort, see above).
    await revokeAppleGrant(supabase, userId);

    // Anonymize the public profile before the auth row (and its cascades) go away.
    await supabase.from("profiles")
      .update({ full_name: "مستخدم محذوف", phone: null, avatar_url: null })
      .eq("user_id", userId);

    // Tombstone chat messages this user sent; the other participant keeps the thread shape.
    await supabase.from("chat_messages")
      .update({ content: "تم حذف هذه الرسالة لأن المرسل حذف حسابه", is_filtered: true })
      .eq("sender_id", userId);

    // Same for support messages this user sent.
    await supabase.from("support_messages")
      .update({ content: "تم حذف هذه الرسالة لأن المرسل حذف حسابه" })
      .eq("sender_id", userId);

    // Remove stored avatar files (bucket folder is the user id).
    const { data: avatarFiles } = await supabase.storage.from("avatars").list(userId);
    if (avatarFiles && avatarFiles.length > 0) {
      await supabase.storage.from("avatars").remove(avatarFiles.map((file) => `${userId}/${file.name}`));
    }

    // Decision 2: financial records (wallet_transactions, withdrawal_requests,
    // teacher_payments, teacher_earnings) stay, keyed only by the user id, for the
    // 5-year retention the owner chose. A separate purge job for rows older than
    // 5 years is a follow-up and is NOT part of this draft.

    // Audit row without personal data.
    await supabase.from("account_deletion_audit")
      .insert({ user_id_hash: await sha256Hex(userId), note: "self-service deletion (apple guideline 5.1.1(v))" });

    const { error: deleteErr } = await supabase.auth.admin.deleteUser(userId);
    if (deleteErr) throw deleteErr;

    return jsonResponse({ ok: true }, 200, corsHeaders);
  } catch (err) {
    console.error("delete-account failed", {
      code: typeof err === "object" && err !== null && "code" in err ? (err as { code?: string }).code : "unknown",
    });
    return jsonResponse({ ok: false, error: "تعذر حذف الحساب، حاول لاحقاً أو تواصل مع الدعم" }, 500, corsHeaders);
  }
});
