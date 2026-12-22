'use client';
import { createContext, useContext, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, setAccessToken } from '@/lib/api';
import type { Session } from '@/types';
import { connectRealtimeSocket, disconnectRealtimeSocket } from '@/lib/socket';
type AuthValue = { session: Session | null; loading: boolean; signIn: (data: {email:string;password:string;organizationSlug:string}) => Promise<void>; signOut: () => Promise<void>; };
const AuthContext = createContext<AuthValue | null>(null);
export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null); const [loading, setLoading] = useState(true); const router = useRouter();
  useEffect(() => { let active = true; api.refresh().then(async s => { setAccessToken(s.accessToken); await api.me(); if (active) setSession(s); }).catch(() => { setAccessToken(null); }).finally(() => { if (active) setLoading(false); });
    const unauth = () => { disconnectRealtimeSocket(); setSession(null); setAccessToken(null); router.replace('/login'); }; window.addEventListener('supportiq:unauthorized', unauth); return () => { active = false; window.removeEventListener('supportiq:unauthorized', unauth); };
  }, [router]);
  useEffect(() => {
    if (session?.accessToken) connectRealtimeSocket(session.accessToken);
    else disconnectRealtimeSocket();
    const tokenChanged = (event: Event) => {
      const token = (event as CustomEvent<string | null>).detail;
      if (token) { connectRealtimeSocket(token); setSession((current) => current ? { ...current, accessToken: token } : current); }
      else disconnectRealtimeSocket();
    };
    window.addEventListener('supportiq:token-changed', tokenChanged);
    return () => window.removeEventListener('supportiq:token-changed', tokenChanged);
  }, [session]);
  useEffect(() => {
    if (!session) return;
    let timer: number | undefined;
    try {
      const payload = JSON.parse(atob(session.accessToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as { exp?: number };
      if (payload.exp) {
        const delay = Math.max(1000, payload.exp * 1000 - Date.now() - 30_000);
        timer = window.setTimeout(() => {
          void api.refresh().then((updated) => { setAccessToken(updated.accessToken); setSession(updated); }).catch(() => {
            disconnectRealtimeSocket(); setAccessToken(null); setSession(null); router.replace('/login');
          });
        }, delay);
      }
    } catch { /* The backend remains authoritative and will reject malformed tokens. */ }
    return () => { if (timer) window.clearTimeout(timer); };
  }, [session, router]);
  const signIn = async (data: {email:string;password:string;organizationSlug:string}) => { const s = await api.login(data); setAccessToken(s.accessToken); setSession(s); };
  const signOut = async () => { try { await api.logout(); } finally { disconnectRealtimeSocket(); setAccessToken(null); setSession(null); router.replace('/login'); } };
  return <AuthContext.Provider value={{session,loading,signIn,signOut}}>{children}</AuthContext.Provider>;
}
export function useAuth() { const value = useContext(AuthContext); if (!value) throw new Error('useAuth must be used inside AuthProvider'); return value; }
