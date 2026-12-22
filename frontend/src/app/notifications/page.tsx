'use client';
import { useEffect, useState } from 'react';
import { CheckCheck, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';
import { AppShell } from '@/components/layout/app-shell';
import { NotificationCenterList } from '@/components/notifications/notification-center-list';
import { useNotifications } from '@/contexts/notifications-context';
import { useAuth } from '@/contexts/auth-context';

export default function NotificationsPage() {
  const { session, loading: authLoading } = useAuth(); const { items, meta, unreadCount, loading, error, load, refresh, markAllRead } = useNotifications();
  const [page, setPage] = useState(1); const [filter, setFilter] = useState('all');
  useEffect(() => { if (session) void load({ page, limit: 20, sortOrder: 'desc', ...(filter === 'unread' ? { isRead: false } : filter === 'read' ? { isRead: true } : {}) }); }, [session?.user.id, page, filter]);
  if (authLoading || !session) return <div className="loading-screen">Loading your workspace…</div>;
  return <AppShell title="Notifications"><div className="page-heading"><div><h2 className="section-title" style={{ fontSize: 19 }}>Notification center</h2><div className="section-sub">Your recent updates and ticket activity.</div></div><div className="toolbar"><button className="btn btn-outline" disabled={loading} onClick={() => void refresh()}><RefreshCw size={14}/> Refresh</button><button className="btn btn-outline" disabled={!unreadCount} onClick={() => void markAllRead()}><CheckCheck size={14}/> Mark all read</button></div></div>
    <div className="notification-filters" role="group" aria-label="Filter notifications">{[['all','All'],['unread','Unread'],['read','Read']].map(([value,label]) => <button key={value} className={`notification-filter ${filter === value ? 'active' : ''}`} onClick={() => { setPage(1); setFilter(value); }}>{label}{value === 'unread' && unreadCount > 0 ? ` (${unreadCount})` : ''}</button>)}</div>
    <section className="card notification-page-card">{loading ? <div className="notification-skeletons">{[1,2,3].map((n) => <div key={n}/>)}</div> : error ? <div className="error-box" role="alert">{error}<button className="text-button" onClick={() => void refresh()}>Retry</button></div> : <NotificationCenterList items={items}/ >}
    <footer className="notification-pagination"><span>{meta ? `${meta.totalCount} notifications` : ''}</span><div><button aria-label="Previous page" disabled={loading || page <= 1} onClick={() => setPage((n) => n - 1)}><ChevronLeft size={16}/></button><span>Page {meta?.currentPage ?? page}{meta?.totalPages ? ` of ${meta.totalPages}` : ''}</span><button aria-label="Next page" disabled={loading || !meta || page >= meta.totalPages} onClick={() => setPage((n) => n + 1)}><ChevronRight size={16}/></button></div></footer></section>
  </AppShell>;
}
