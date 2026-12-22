import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Notification } from '@/types';
import { NotificationsProvider } from '@/contexts/notifications-context';
import { NotificationBell } from './notification-bell';
import { NotificationCenterList } from './notification-center-list';

const mocks = vi.hoisted(() => {
  const listeners = new Map<string, Set<(value: Notification) => void>>();
  const socket = {
    connected: true,
    on: vi.fn((event: string, handler: (value: Notification) => void) => { const set = listeners.get(event) ?? new Set(); set.add(handler); listeners.set(event, set); return socket; }),
    off: vi.fn((event: string, handler: (value: Notification) => void) => { listeners.get(event)?.delete(handler); return socket; }),
    emit: vi.fn((event: string, acknowledgement?: (response: { ok: boolean }) => void) => { if (event === 'notification:join' && typeof acknowledgement === 'function') acknowledgement({ ok: true }); }),
  };
  return { listeners, socket, notifications: vi.fn(), unread: vi.fn(), markRead: vi.fn(), markAllRead: vi.fn(), remove: vi.fn() };
});
vi.mock('@/contexts/auth-context', () => ({ useAuth: () => ({ session: { user: { id: 'user-1' }, organization: { id: 'org-1' } } }) }));
vi.mock('@/lib/socket', () => ({ getRealtimeSocket: () => mocks.socket }));
vi.mock('@/lib/api', () => ({ api: { notifications: (...args: unknown[]) => mocks.notifications(...args), unreadNotificationCount: () => mocks.unread(), markNotificationRead: (...args: unknown[]) => mocks.markRead(...args), markAllNotificationsRead: () => mocks.markAllRead(), deleteNotification: (...args: unknown[]) => mocks.remove(...args) } }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

const note: Notification = { id: 'n-1', type: 'TICKET_ASSIGNED', title: 'Ticket assigned', message: 'You were assigned a ticket.', ticketId: null, isRead: false, readAt: null, createdAt: '2026-12-18T10:00:00.000Z', metadata: null };
function Wrapper({ children }: { children: React.ReactNode }) { return <NotificationsProvider>{children}</NotificationsProvider>; }

describe('notification center integration', () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.listeners.clear(); mocks.notifications.mockResolvedValue({ data: [note], meta: { totalCount: 1, currentPage: 1, limit: 5, totalPages: 1 } }); mocks.unread.mockResolvedValue({ unreadCount: 1 }); mocks.markRead.mockResolvedValue({ ...note, isRead: true, readAt: '2026-12-18T10:01:00.000Z' }); mocks.markAllRead.mockResolvedValue({ updatedCount: 1 }); mocks.remove.mockResolvedValue({ id: note.id, deleted: true }); });
  it('renders unread count and notification content', async () => { render(<Wrapper><NotificationBell/><NotificationCenterList items={[note]}/></Wrapper>); expect(await screen.findByText('Ticket assigned')).toBeInTheDocument(); expect(await screen.findByText('1')).toBeInTheDocument(); });
  it('deduplicates real-time notifications by id and refreshes unread count after connect', async () => {
    render(<Wrapper><NotificationBell/><NotificationCenterList items={[note]}/></Wrapper>);
    await waitFor(() => expect(mocks.listeners.has('notification:new')).toBe(true));
    const duplicate = { ...note, title: 'Duplicate' }; mocks.listeners.get('notification:new')?.forEach((handler) => handler(duplicate));
    expect((await screen.findAllByText('Ticket assigned')).length).toBe(2); expect(screen.queryByText('Duplicate')).not.toBeInTheDocument(); expect(screen.getByText('1')).toBeInTheDocument(); expect(mocks.socket.emit).toHaveBeenCalledWith('notification:join', expect.any(Function));
  });
  it('marks a notification read only after the backend succeeds', async () => {
    render(<Wrapper><NotificationBell/><NotificationCenterList items={[note]}/></Wrapper>);
    await screen.findAllByText('Ticket assigned'); fireEvent.click(screen.getAllByRole('button', { name: 'Mark as read' })[0]);
    await waitFor(() => expect(mocks.markRead).toHaveBeenCalledWith(note.id)); await waitFor(() => expect(document.querySelector('.notification-trigger')?.getAttribute('aria-label')).toBe('Notifications, 0 unread'));
  });
  it('shows an empty state when there are no notifications', () => { render(<Wrapper><NotificationCenterList items={[]}/></Wrapper>); expect(screen.getByText("You're all caught up")).toBeInTheDocument(); });
});
