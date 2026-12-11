"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient, isSupabaseConfigured } from "./supabase/client";
import { deleteAvatarFile, safeAvatarUrl, uploadAvatar } from "./avatar";

export interface Profile {
  username: string | null;
  bio: string;
  /** Public URL of the profile picture, or null */
  avatarUrl: string | null;
}

export const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;

/** Escape LIKE wildcards so "a_b" doesn't match "axb" in the availability check. */
const escapeLike = (s: string) => s.replace(/[\\%_]/g, "\\$&");

/** Supabase Auth session + the signed-in user's profile row. Inert when Supabase isn't configured. */
export function useAuth() {
  const [userId, setUserId] = useState<string | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(isSupabaseConfigured);

  useEffect(() => {
    const sb = createClient();
    if (!sb) return;
    sb.auth.getSession().then(({ data }) => {
      setUserId(data.session?.user.id ?? null);
      setEmail(data.session?.user.email ?? null);
      setLoading(false);
    });
    const {
      data: { subscription },
    } = sb.auth.onAuthStateChange((_event, session) => {
      setUserId(session?.user.id ?? null);
      setEmail(session?.user.email ?? null);
    });
    return () => subscription.unsubscribe();
  }, []);

  // Load (or create, for accounts that predate the trigger) the profile row.
  useEffect(() => {
    const sb = createClient();
    if (!sb || !userId) {
      setProfile(null);
      return;
    }
    let cancelled = false;
    (async () => {
      const { data } = await sb.from("profiles").select("username, bio").eq("id", userId).maybeSingle();
      if (cancelled) return;
      if (data) {
        setProfile({ username: data.username, bio: data.bio ?? "", avatarUrl: null });
        // Separate, best-effort query: profiles keep working even before avatar_url exists in the database.
        const { data: av } = await sb.from("profiles").select("avatar_url").eq("id", userId).maybeSingle();
        if (!cancelled) setProfile((p) => (p ? { ...p, avatarUrl: safeAvatarUrl(av?.avatar_url as string | null) } : p));
      } else {
        await sb.from("profiles").upsert({ id: userId });
        if (!cancelled) setProfile({ username: null, bio: "", avatarUrl: null });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId]);

  /** Returns an error message, or null on success. */
  const signIn = useCallback(async (emailAddr: string, password: string): Promise<string | null> => {
    const sb = createClient();
    if (!sb) return "Accounts aren't set up.";
    const { error } = await sb.auth.signInWithPassword({ email: emailAddr, password });
    return error ? error.message : null;
  }, []);

  const signUp = useCallback(
    async (
      username: string,
      emailAddr: string,
      password: string,
    ): Promise<{ error: string | null; needsConfirmation: boolean }> => {
      const sb = createClient();
      if (!sb) return { error: "Accounts aren't set up.", needsConfirmation: false };
      if (!USERNAME_RE.test(username)) {
        return {
          error: "Username must be 3–20 characters: letters, numbers or underscores.",
          needsConfirmation: false,
        };
      }
      const { data: taken } = await sb
        .from("profiles")
        .select("id")
        .ilike("username", escapeLike(username))
        .maybeSingle();
      if (taken) return { error: "That username is taken.", needsConfirmation: false };

      const { data, error } = await sb.auth.signUp({
        email: emailAddr,
        password,
        options: { data: { username } },
      });
      if (error) return { error: error.message, needsConfirmation: false };
      return { error: null, needsConfirmation: !data.session };
    },
    [],
  );

  const signOut = useCallback(async () => {
    await createClient()?.auth.signOut();
  }, []);

  const updateBio = useCallback(
    async (bio: string): Promise<string | null> => {
      const sb = createClient();
      if (!sb || !userId) return "Not signed in.";
      const { error } = await sb.from("profiles").upsert({ id: userId, bio });
      if (error) return error.message;
      setProfile((p) => ({ username: p?.username ?? null, bio, avatarUrl: p?.avatarUrl ?? null }));
      return null;
    },
    [userId],
  );

  /** Resizes and uploads a new profile picture. Returns an error message, or null on success. */
  const changeAvatar = useCallback(
    async (file: File): Promise<string | null> => {
      const sb = createClient();
      if (!sb || !userId) return "Not signed in.";
      try {
        const url = await uploadAvatar(userId, file);
        // update + select().single(): if row security silently matched 0 rows this errors instead of
        // reporting a save that never happened.
        const { data, error } = await sb.from("profiles").update({ avatar_url: url }).eq("id", userId).select("avatar_url").single();
        if (error) return `Couldn't save your photo: ${error.message}`;
        if (data?.avatar_url !== url) return "Couldn't save your photo (the profile wasn't updated).";
        setProfile((p) => ({ username: p?.username ?? null, bio: p?.bio ?? "", avatarUrl: url }));
        return null;
      } catch (e) {
        return e instanceof Error ? e.message : "Couldn't upload that photo.";
      }
    },
    [userId],
  );

  /** Removes the profile picture (the initial circle comes back). Returns an error message, or null. */
  const removeAvatar = useCallback(async (): Promise<string | null> => {
    const sb = createClient();
    if (!sb || !userId) return "Not signed in.";
    const { error } = await sb.from("profiles").update({ avatar_url: null }).eq("id", userId).select("id").single();
    if (error) return `Couldn't remove your photo: ${error.message}`;
    setProfile((p) => (p ? { ...p, avatarUrl: null } : p));
    void deleteAvatarFile(userId).catch(() => {});
    return null;
  }, [userId]);

  return {
    configured: isSupabaseConfigured,
    loading,
    userId,
    email,
    profile,
    signIn,
    signUp,
    signOut,
    updateBio,
    changeAvatar,
    removeAvatar,
  };
}

export type Auth = ReturnType<typeof useAuth>;
