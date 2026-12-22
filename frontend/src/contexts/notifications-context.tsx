'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Notification, NotificationQuery, NotificationsListResponse } from '@/types';
import { useAuth } from '@/contexts/auth-context';
import { api } from '@/lib/api';
import { getRealtimeSocket } from '@/lib/socket';

type NotificationsValue = {
  items: Notification[]; unreadCount: number; meta: NotificationsListResponse['meta'] | null; loading: boolean; error: string;
  load: (query?: NotificationQuery) => Promise<void>; refresh: () => Promise<void>;
  markRead: (id: string) => Promise<void>; markAllRead: () => Promise<void>; remove: (id: string) => Promise<void>;
};
const Context = createContext<NotificationsValue | null>(null);

export function NotificationsProvider({ children }: { children: React.ReactNode }) {
  const { session } = useAuth();
  const knownIds = useMemo(() => new Set<string>(), []);
  const [items, setItems] = useState<Notification[]>([]); const [unreadCount, setUnreadCount] = useState(0);
  const [meta, setMeta] = useState<NotificationsListResponse['meta'] | null>(null); const [loading, setLoading] = useState(false); const [error, setError] = useState('');
  const [query, setQuery] = useState<NotificationQuery>({ page: 1, limit: 20, sortOrder: 'desc' });
  const requestVersion = useRef(0);

  const load = useCallback(async (nextQuery: NotificationQuery = query) => {
    if (!session) return;
    const version = ++requestVersion.current;
    setLoading(true); setError('');
    try {
      const [list, count] = await Promise.all([api.notifications(nextQuery), api.unreadNotificationCount()]);
      if (version !== requestVersion.current) return;
      list.data.forEach((item) => knownIds.add(item.id)); setItems(list.data); setMeta(list.meta); setUnreadCount(count.unreadCount); setQuery(nextQuery);
    } catch (reason) { if (version === requestVersion.current) setError(reason instanceof Error ? reason.message : 'Notifications could not be loaded.'); }
    finally { if (version === requestVersion.current) setLoading(false); }
  }, [query, session, knownIds]);
  const refresh = useCallback(() => load(query), [load, query]);

  useEffect(() => {
    if (!session) { setItems([]); setMeta(null); setUnreadCount(0); return; }
    void load({ page: 1, limit: 5, sortOrder: 'desc' });
  }, [session?.user.id, session?.organization.id]);

  useEffect(() => {
    if (!session) return;
    let socket: ReturnType<typeof getRealtimeSocket> = null; let alive = true; let fallback: number | undefined;
    const receive = (notification: Notification) => {
      if (!alive) return;
      if (knownIds.has(notification.id)) return;
      knownIds.add(notification.id);
      setItems((current) => [notification, ...current.filter((item) => item.id !== notification.id)].slice(0, 100));
      if (!notification.isRead) setUnreadCount((current) => current + 1);
    };
    const join = () => { socket?.emit('notification:join', (ack: { ok: boolean }) => { if (alive && !ack?.ok) setError('Live notifications could not be joined.'); }); void refresh(); };
    const bind = () => {
      const latest = getRealtimeSocket(); if (latest === socket) return;
      socket?.off('notification:new', receive); socket?.off('connect', join);
      socket = latest;
      if (!socket) return;
      socket.on('notification:new', receive); socket.on('connect', join);
      if (socket.connected) join();
    };
    const socketReady = () => bind();
    window.addEventListener('supportiq:socket-ready', socketReady); bind();
    fallback = window.setInterval(() => { if (!getRealtimeSocket()?.connected) void refresh(); }, 60_000);
    return () => { alive = false; window.removeEventListener('supportiq:socket-ready', socketReady); socket?.off('notification:new', receive); socket?.off('connect', join); socket?.emit('notification:leave'); if (fallback) window.clearInterval(fallback); };
  }, [session?.user.id, session?.organization.id, refresh, knownIds]);

  const markRead = useCallback(async (id: string) => {
    try { const saved = await api.markNotificationRead(id); setItems((current) => current.map((item) => item.id === id ? saved : item)); setUnreadCount((current) => Math.max(0, current - (items.find((item) => item.id === id && !item.isRead) ? 1 : 0))); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Notification could not be marked as read.'); }
  }, [items]);
  const markAllRead = useCallback(async () => {
    try { await api.markAllNotificationsRead(); setItems((current) => current.map((item) => ({ ...item, isRead: true, readAt: new Date().toISOString() }))); setUnreadCount(0); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Notifications could not be marked as read.'); }
  }, []);
  const remove = useCallback(async (id: string) => {
    try { await api.deleteNotification(id); const item = items.find((entry) => entry.id === id); setItems((current) => current.filter((entry) => entry.id !== id)); if (item && !item.isRead) setUnreadCount((current) => Math.max(0, current - 1)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Notification could not be deleted.'); }
  }, [items, knownIds]);
  const value = useMemo(() => ({ items, unreadCount, meta, loading, error, load, refresh, markRead, markAllRead, remove }), [items, unreadCount, meta, loading, error, load, refresh, markRead, markAllRead, remove]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export function useNotifications() { const value = useContext(Context); if (!value) throw new Error('useNotifications must be used inside NotificationsProvider'); return value; }
