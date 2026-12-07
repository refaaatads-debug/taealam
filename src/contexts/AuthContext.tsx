import { isPublicAuthPath } from "@/lib/publicAuthPaths";
import { createContext, useContext, useEffect, useRef, useState, ReactNode } from "react";
import { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { triggerSessionConflict } from "@/components/SessionConflictDialog";

type AppRole = Database["public"]["Enums"]["app_role"];

interface AuthContextType {
  user: User | null;
  session: Session | null;
  loading: boolean;
  profile: { full_name: string; avatar_url: string | null; phone: string | null } | null;
  roles: AppRole[];
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  session: null,
  loading: true,
  profile: null,
  roles: [],
  signOut: async () => {},
  refreshProfile: async () => {},
});

export const useAuth = () => useContext(AuthContext);

// Cache keys + helpers (per-user) to make subsequent loads instant
const CACHE_VERSION = "v1";
const profileCacheKey = (uid: string) => `auth_cache_${CACHE_VERSION}_profile_${uid}`;
const rolesCacheKey = (uid: string) => `auth_cache_${CACHE_VERSION}_roles_${uid}`;
const lastUserKey = `auth_cache_${CACHE_VERSION}_last_user`;

const readCache = <T,>(key: string): T | null => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
};
const writeCache = (key: string, value: unknown) => {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore quota */ }
};

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  // Hydrate from cache for the last known user → instant first paint
  const cachedUserId = typeof window !== "undefined" ? localStorage.getItem(lastUserKey) : null;
  const cachedProfile = cachedUserId ? readCache<AuthContextType["profile"]>(profileCacheKey(cachedUserId)) : null;
  const cachedRoles = cachedUserId ? readCache<AppRole[]>(rolesCacheKey(cachedUserId)) : null;

  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<AuthContextType["profile"]>(cachedProfile);
  const [roles, setRoles] = useState<AppRole[]>(cachedRoles ?? []);
  const initializingUserRef = useRef<string | null>(null);

  const fetchProfile = async (userId: string) => {
    const { data } = await supabase
      .from("profiles")
      .select("full_name, avatar_url, phone")
      .eq("user_id", userId)
      .single();
    if (data) {
      setProfile(data);
      writeCache(profileCacheKey(userId), data);
    }
    return data ?? null;
  };

  const fetchRoles = async (userId: string) => {
    const { data } = await supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", userId);
    const list = (data ?? []).map((r) => r.role);
    if (data) {
      setRoles(list);
      writeCache(rolesCacheKey(userId), list);
    }
    return list;
  };

  const getPrimaryRole = (list: AppRole[]) => {
    if (list.includes("admin" as AppRole)) return "admin";
    if (list.includes("teacher" as AppRole)) return "teacher";
    return "student";
  };

  const redirectAuthenticatedUser = (list: AppRole[]) => {
    const path = window.location.pathname;
    if (path !== "/" && path !== "/login") return;

    const pendingRole = localStorage.getItem("pending_role");
    if (pendingRole === "teacher") return;

    const primaryRole = getPrimaryRole(list);
    const target = primaryRole === "admin" ? "/admin" : primaryRole === "teacher" ? "/teacher" : "/student";

    if (window.location.pathname !== target) {
      window.location.replace(target);
    }
  };

    // Apply pending role after OAuth redirect (e.g. teacher signup via Google)
  const applyPendingRole = async (userId: string): Promise<AppRole[] | null> => {
    const pendingRole = localStorage.getItem("pending_role");
    if (!pendingRole) return null;
    localStorage.removeItem("pending_role");

    if (pendingRole !== "teacher") return null;

    try {
      const { error } = await supabase.rpc("set_new_user_role", { _role: "teacher" });
      if (error) {
        console.log("Role update skipped:", error.message);
        return null;
      }

      return await fetchRoles(userId);
    } catch (e) {
      console.error("Error setting role:", e);
      return null;
    }
  };

  // Single-session enforcement: stable token per browser/device (localStorage)
  const getSessionToken = () => {
    let token = localStorage.getItem("session_token");
    if (!token) {
      // Migrate from sessionStorage if exists
      const old = sessionStorage.getItem("session_token");
      token = old || crypto.randomUUID();
      localStorage.setItem("session_token", token);
    }
    return token;
  };

  const sessionDeviceInfo = () => `${navigator.platform} - ${navigator.userAgent.substring(0, 100)}`;

  // Server-authoritative: freshness and conflicts are decided in the database
  // (claim_active_session / heartbeat_active_session), never by client clocks.
  // One web device + one app device may be signed in together (client_type).
  const claimActiveSession = async (userId: string): Promise<boolean> => {
    const token = getSessionToken();
    const { data, error } = await (supabase as any).rpc("claim_active_session", {
      p_token: token,
      p_device: sessionDeviceInfo(),
      p_type: "web",
      p_force: false,
    });
    if (error) return true; // fail open on network/server errors
    if (data === "conflict") {
      triggerSessionConflict({ userId, myToken: token, mode: "conflict" });
      return false;
    }
    return true;
  };

  // Heartbeat never takes the session. If another device owns it, we are
  // displaced and the user is told instead of silently re-claiming.
  const checkSessionStillActive = async (userId: string) => {
    const token = getSessionToken();
    const { data, error } = await (supabase as any).rpc("heartbeat_active_session", {
      p_token: token,
      p_type: "web",
    });
    if (error) return true;
    if (data === "none") return claimActiveSession(userId);
    if (data === "displaced") {
      triggerSessionConflict({ userId, myToken: token, mode: "displaced" });
      return false;
    }
    return true;
  };

  useEffect(() => {
    // Safety timeout to prevent infinite loading
    const timeout = setTimeout(() => {
      setLoading(false);
    }, 5000);

    let realtimeChannel: ReturnType<typeof supabase.channel> | null = null;
    let heartbeatInterval: ReturnType<typeof setInterval> | null = null;

    const setupSingleSession = (userId: string) => {
      // Subscribe to changes on this user's active session
      realtimeChannel = supabase
        .channel(`active-session-${userId}`)
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "user_active_session", filter: `user_id=eq.${userId}` },
          (payload: any) => {
            const newToken = payload.new?.session_token;
            const myToken = getSessionToken();
            if (payload.new?.client_type && payload.new.client_type !== "web") return;
            // Ignore self-updates and matching tokens
            if (!newToken || newToken === myToken) return;
            // Confirm ownership with the server
            checkSessionStillActive(userId);
          }
        )
        .subscribe();

      // Heartbeat every 30s to refresh last_seen and verify ownership
      heartbeatInterval = setInterval(() => {
        checkSessionStillActive(userId);
      }, 30000);
    };

    const cleanupSingleSession = () => {
      if (realtimeChannel) {
        supabase.removeChannel(realtimeChannel);
        realtimeChannel = null;
      }
      if (heartbeatInterval) {
        clearInterval(heartbeatInterval);
        heartbeatInterval = null;
      }
    };

    const initializeAuthenticatedSession = async (userId: string, opts: { silent?: boolean } = {}) => {
      if (initializingUserRef.current === userId) return;
      initializingUserRef.current = userId;

      // Remember last user for cache hydration on next visit
      try { localStorage.setItem(lastUserKey, userId); } catch { /* ignore */ }

      // Don't flash the loader on token refresh / tab refocus when we already have data
      if (!opts.silent) setLoading(true);

      try {
        const [, , rolesResult] = await Promise.allSettled([
          claimActiveSession(userId),
          fetchProfile(userId),
          fetchRoles(userId),
        ]);

        const resolvedRoles = rolesResult.status === "fulfilled" ? rolesResult.value : [];
        const updatedRoles = await applyPendingRole(userId).catch(() => null);
        redirectAuthenticatedUser(updatedRoles ?? resolvedRoles);
        cleanupSingleSession();
        setupSingleSession(userId);
      } catch (e) {
        console.error("Error loading user data:", e);
      } finally {
        if (initializingUserRef.current === userId) {
          initializingUserRef.current = null;
        }
        setLoading(false);
      }
    };

    let lastInitializedUserId: string | null = null;

    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, session) => {
        setSession(session);
        // Keep the same user object when only the token/event changed (tab refocus fires
        // SIGNED_IN with a fresh object). A new reference re-ran ProtectedRoute's access
        // check, which showed the loader and unmounted the live session page.
        setUser((prev) => (session?.user && prev?.id === session.user.id ? prev : (session?.user ?? null)));
        if (session?.user) {
          // Skip noisy events that fire when switching tabs / refreshing tokens.
          // They cause the whole app to re-render with the loader.
          if (
            (event === "TOKEN_REFRESHED" || event === "INITIAL_SESSION" || event === "SIGNED_IN") &&
            lastInitializedUserId === session.user.id
          ) {
            return;
          }
          const isSameInitializedUser = lastInitializedUserId === session.user.id;
          lastInitializedUserId = session.user.id;
          void initializeAuthenticatedSession(session.user.id, {
            // Keep the authenticated app visible when refreshing data for the
            // same account; only the first session initialization needs a loader.
            silent: isSameInitializedUser,
          });
        } else {
          lastInitializedUserId = null;
          initializingUserRef.current = null;
          cleanupSingleSession();
          setProfile(null);
          setRoles([]);
          setLoading(false);
          // Redirect to /login when session expires (e.g. refresh-token 400).
          // Do this via window.location.replace so:
          //   1. The current (broken) page is evicted from history.
          //   2. The browser fetches fresh HTML + chunk manifests → no 404 on
          //      stale JS chunks that would cause a white screen.
          // Skip redirect if already on a public page.
          const currentPath = window.location.pathname;
          const isPublic = isPublicAuthPath(currentPath);
          if (!isPublic) {
            window.location.replace("/login");
          }
        }
      }
    );

    supabase.auth.getSession().then(async ({ data: { session } }) => {
      if (session?.user) {
        // Verify the session is still valid on the server (catches orphaned JWTs)
        const { error: userError } = await supabase.auth.getUser();
        if (userError) {
          const code = (userError as any)?.code ?? '';
          const status = (userError as any)?.status ?? 0;
          if (code === 'session_not_found' || code === 'user_not_found' || status === 403 || status === 401) {
            // Session exists in browser but not on server — force local sign-out
            await supabase.auth.signOut({ scope: 'local' });
            setSession(null);
            setUser(null);
            setProfile(null);
            setRoles([]);
            setLoading(false);
            return;
          }
        }
      }
      setSession(session);
      setUser(session?.user ?? null);
      if (session?.user) {
        lastInitializedUserId = session.user.id;
        await initializeAuthenticatedSession(session.user.id);
      } else {
        initializingUserRef.current = null;
        cleanupSingleSession();
        setProfile(null);
        setRoles([]);
        setLoading(false);
      }
    }).catch(() => {
      setLoading(false);
    });

    return () => {
      clearTimeout(timeout);
      cleanupSingleSession();
      subscription.unsubscribe();
    };
  }, []);

  const signOut = async () => {
    // Clear caches for the user before sign-out
    try {
      const uid = user?.id ?? localStorage.getItem(lastUserKey);
      if (uid) {
        localStorage.removeItem(profileCacheKey(uid));
        localStorage.removeItem(rolesCacheKey(uid));
      }
      localStorage.removeItem(lastUserKey);
    } catch { /* ignore */ }
    // A session owner signing out of the web app must not revoke the same
    // account's mobile token. Global logout deletes sessions on every device,
    // which makes mobile API and Edge Function calls fail with 401.
    await supabase.auth.signOut({ scope: "local" });
    sessionStorage.removeItem("session_token");
    setProfile(null);
    setRoles([]);
  };

  const refreshProfile = async () => {
    if (user?.id) await fetchProfile(user.id);
  };

  return (
    <AuthContext.Provider value={{ user, session, loading, profile, roles, signOut, refreshProfile }}>
      {children}
    </AuthContext.Provider>
  );
};
