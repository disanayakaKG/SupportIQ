import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useTicketSocket } from './use-ticket-socket';
import type { TicketMessage } from '@/types';

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => void>(),
  managerHandlers: new Map<string, (...args: any[]) => void>(),
  socket: {
    connected: true,
    on: vi.fn((event: string, handler: (...args: any[]) => void) => { mocks.handlers.set(event, handler); }),
    off: vi.fn((event: string) => { mocks.handlers.delete(event); }),
    emit: vi.fn((event: string, payload: { ticketId?: string }, ack?: (response: { ok: boolean }) => void) => { if (event === 'ticket:join') ack?.({ ok: true }); }),
    io: {
      on: vi.fn((event: string, handler: (...args: any[]) => void) => { mocks.managerHandlers.set(event, handler); }),
      off: vi.fn((event: string) => { mocks.managerHandlers.delete(event); }),
    },
  },
}));
vi.mock('@/lib/socket', () => ({ getRealtimeSocket: () => mocks.socket }));

describe('useTicketSocket', () => {
  beforeEach(() => { mocks.handlers.clear(); mocks.managerHandlers.clear(); vi.clearAllMocks(); mocks.socket.connected = true; });

  it('joins the ticket, delivers message events and reports connection changes', async () => {
    const onMessage = vi.fn(); const onRejoined = vi.fn();
    const { result } = renderHook(() => useTicketSocket(['ticket-1'], { onMessage, onRejoined }));
    await waitFor(() => expect(mocks.socket.emit).toHaveBeenCalledWith('ticket:join', { ticketId: 'ticket-1' }, expect.any(Function)));
    expect(result.current.status).toBe('connected');
    const message: TicketMessage = { id: 'message-1', ticketId: 'ticket-1', senderType: 'AGENT', body: 'Saved over REST', createdAt: new Date().toISOString(), sender: null };
    act(() => mocks.handlers.get('ticket:message:new')?.(message));
    expect(onMessage).toHaveBeenCalledWith(message);
    act(() => mocks.managerHandlers.get('reconnect_attempt')?.(1));
    expect(result.current.status).toBe('reconnecting');
    act(() => mocks.handlers.get('connect')?.());
    expect(onRejoined).toHaveBeenCalled();
    expect(mocks.socket.emit).toHaveBeenCalledTimes(2);
  });

  it('leaves the room and removes event listeners on unmount', () => {
    const { unmount } = renderHook(() => useTicketSocket(['ticket-1']));
    unmount();
    expect(mocks.socket.emit).toHaveBeenCalledWith('ticket:leave', { ticketId: 'ticket-1' });
    expect(mocks.handlers.has('ticket:message:new')).toBe(false);
  });
});
