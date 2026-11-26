import * as React from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import type { AppUser } from "@/types/database";

interface AuthContextValue {
  session: Session | null;
  profile: AppUser | null;
  loading: boolean;
  isAdmin: boolean;
  /** Why the last sign-in was refused after authenticating (inactive / unlinked account). */
  accessDenied: string | null;
  clearAccessDenied: () => void;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = React.createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = React.useState<Session | null>(null);
  const [profile, setProfile] = React.useState<AppUser | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [accessDenied, setAccessDenied] = React.useState<string | null>(null);

  const loadProfile = React.useCallback(async (authId: string) => {
    const { data, error } = await supabase
      .from("users")
      .select("*, user_roles(*)")
      .eq("auth_id", authId)
      .maybeSingle();

    // A failed query is not proof the account is unusable; keep the session and
    // let the data screens surface the error instead of signing the user out.
    if (error) {
      setProfile(null);
      return;
    }

    const found = (data as AppUser | null) ?? null;
    // Row Level Security already blocks every data table for an inactive or
    // unlinked account, so such a user would only see empty screens. Say why and
    // end the session instead.
    if (!found || found.account_status !== "ACTIVE") {
      setProfile(null);
      setAccessDenied(
        found
          ? "This account has been deactivated. Contact the Municipal Agriculturalist to regain access."
          : "This login is not linked to an OMA profile. Contact the Municipal Agriculturalist."
      );
      await supabase.auth.signOut();
      return;
    }
    setProfile(found);
  }, []);

  React.useEffect(() => {
    let active = true;

    // Safety net: never leave the app stuck on the loading screen.
    const failSafe = setTimeout(() => {
      if (active) setLoading(false);
    }, 8000);

    // Initial session read (getSession has already released its auth lock by
    // the time this resolves, so loading the profile here is safe).
    supabase.auth
      .getSession()
      .then(async ({ data }) => {
        if (!active) return;
        setSession(data.session);
        if (data.session?.user) {
          await loadProfile(data.session.user.id).catch(() => setProfile(null));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    // IMPORTANT: do NOT await Supabase calls directly inside this callback.
    // It runs while Supabase holds an internal auth lock; awaiting another
    // Supabase request here deadlocks the client. Defer with setTimeout(0).
    const { data: sub } = supabase.auth.onAuthStateChange((_event, newSession) => {
      if (!active) return;
      setSession(newSession);
      setLoading(false);
      if (newSession?.user) {
        const uid = newSession.user.id;
        setTimeout(() => {
          if (active) loadProfile(uid).catch(() => setProfile(null));
        }, 0);
      } else {
        setProfile(null);
      }
    });

    return () => {
      active = false;
      clearTimeout(failSafe);
      sub.subscription.unsubscribe();
    };
  }, [loadProfile]);

  const clearAccessDenied = React.useCallback(() => setAccessDenied(null), []);

  const signIn = React.useCallback(async (email: string, password: string) => {
    setAccessDenied(null);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    return { error: error?.message ?? null };
  }, []);

  const signOut = React.useCallback(async () => {
    await supabase.auth.signOut();
    setProfile(null);
  }, []);

  const refreshProfile = React.useCallback(async () => {
    if (session?.user) await loadProfile(session.user.id);
  }, [session, loadProfile]);

  const value: AuthContextValue = {
    session,
    profile,
    loading,
    isAdmin: profile?.user_roles?.role_name === "Municipal Agriculturalist",
    accessDenied,
    clearAccessDenied,
    signIn,
    signOut,
    refreshProfile,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = React.useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within an AuthProvider");
  return ctx;
}
