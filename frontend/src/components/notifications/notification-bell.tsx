'use client';
import Link from 'next/link';
import { Bell, CheckCheck } from 'lucide-react';
import { useNotifications } from '@/contexts/notifications-context';
import { NotificationCenterList } from './notification-center-list';

export function NotificationBell() {
  const { unreadCount, items, markAllRead, error, refresh } = useNotifications();
  return <details className="notification-menu">
    <summary className="icon-btn notification-trigger" aria-label={`Notifications, ${unreadCount} unread`}><Bell size={19}/>{unreadCount > 0 && <span className="notification-badge">{unreadCount > 99 ? '99+' : unreadCount}</span>}</summary>
    <section className="notification-popover" aria-label="Recent notifications">
      <header><div><b>Notifications</b><small>{unreadCount} unread</small></div><button className="icon-btn notification-action" aria-label="Mark all notifications read" disabled={!unreadCount} onClick={() => void markAllRead()}><CheckCheck size={16}/></button></header>
      <NotificationCenterList items={items.slice(0, 5)} compact/>
      {error && <div className="notification-inline-error" role="alert">{error}<button className="text-button" onClick={() => void refresh()}>Retry</button></div>}
      <Link href="/notifications" className="notification-view-all">View all notifications</Link>
    </section>
  </details>;
}
