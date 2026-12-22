'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Bell, Check, ExternalLink, Trash2 } from 'lucide-react';
import type { Notification } from '@/types';
import { useNotifications } from '@/contexts/notifications-context';

const day = (date: string) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(date));
function groupLabel(date: string) {
  const now = new Date(); const value = new Date(date);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const target = new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  return target === today ? 'Today' : target === today - 86_400_000 ? 'Yesterday' : 'Earlier';
}
export function NotificationCenterList({ items, compact = false }: { items: Notification[]; compact?: boolean }) {
  const router = useRouter(); const { markRead, remove } = useNotifications();
  if (!items.length) return <div className="notification-empty"><span><Bell size={19}/></span><b>You're all caught up</b><p>New activity will appear here.</p></div>;
  const groups = compact ? [['Recent', items] as const] : (['Today', 'Yesterday', 'Earlier'] as const).map((label) => [label, items.filter((item) => groupLabel(item.createdAt) === label)] as const).filter(([, values]) => values.length);
  const open = async (item: Notification) => { if (!item.isRead) await markRead(item.id); if (item.ticketId) router.push(`/tickets/${encodeURIComponent(item.ticketId)}`); };
  return <div className={`notification-list ${compact ? 'notification-list-compact' : ''}`}>
    {groups.map(([label, entries]) => <section key={label}><h3>{label}</h3>{entries.map((item) => <article key={item.id} className={`notification-item ${item.isRead ? '' : 'notification-unread'}`}>
      <button className="notification-open" onClick={() => void open(item)} aria-label={`${item.isRead ? 'Open' : 'Read'} notification: ${item.title}`}><span className="notification-item-icon"><Bell size={15}/></span><span className="notification-item-body"><b>{item.title}</b><span>{item.message}</span><time dateTime={item.createdAt}>{day(item.createdAt)}</time></span>{!item.isRead && <i className="unread-dot" aria-label="Unread"/>}</button>
      <div className="notification-item-actions">{item.ticketId && <Link href={`/tickets/${encodeURIComponent(item.ticketId)}`} aria-label="View ticket"><ExternalLink size={14}/></Link>}{!item.isRead && <button aria-label="Mark as read" onClick={() => void markRead(item.id)}><Check size={14}/></button>}<button aria-label="Delete notification" onClick={() => void remove(item.id)}><Trash2 size={14}/></button></div>
    </article>)}</section>)}
  </div>;
}
