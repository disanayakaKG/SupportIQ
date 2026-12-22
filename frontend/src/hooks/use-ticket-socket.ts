'use client';
import { useEffect, useState } from 'react';
import type { Socket } from 'socket.io-client';
import type { TicketMessage, TicketPriority, TicketStatus } from '@/types';
import { getRealtimeSocket } from '@/lib/socket';

export type TicketRealtimeEvent =
  | { ticketId: string; previousStatus: TicketStatus; newStatus: TicketStatus; updatedAt: string; updatedBy: { id: string } }
  | { ticketId: string; previousPriority: TicketPriority; newPriority: TicketPriority; updatedAt: string }
  | { ticketId: string; previousAssignment: { assignedToUserId: string | null; assignedTo: unknown }; newAssignment: { assignedToUserId: string | null; assignedTo: unknown }; updatedAt: string };
type StatusEvent = Extract<TicketRealtimeEvent, { newStatus: TicketStatus }>;
type PriorityEvent = Extract<TicketRealtimeEvent, { newPriority: TicketPriority }>;
type AssignmentEvent = Extract<TicketRealtimeEvent, { newAssignment: unknown }>;
type Options = {
  onMessage?: (message: TicketMessage) => void;
  onStatus?: (event: StatusEvent) => void;
  onPriority?: (event: PriorityEvent) => void;
  onAssignment?: (event: AssignmentEvent) => void;
  onRejoined?: () => void;
};
export type RealtimeStatus = 'connecting' | 'connected' | 'disconnected' | 'reconnecting';

export function useTicketSocket(ticketIds: string[], options: Options = {}) {
  const [status, setStatus] = useState<RealtimeStatus>('connecting');
  const [roomError, setRoomError] = useState('');
  const idsKey = ticketIds.slice(0, 10).join('|');

  useEffect(() => {
    const ids = idsKey ? idsKey.split('|') : [];
    let socket: Socket | null = null;
    let active = true;
    let handlers: {
      connect?: () => void; disconnect?: () => void; connectError?: () => void; reconnectAttempt?: () => void;
      message?: (value: TicketMessage) => void; status?: (value: StatusEvent) => void;
      priority?: (value: PriorityEvent) => void; assignment?: (value: AssignmentEvent) => void;
    } = {};
    const removeHandlers = () => {
      if (!socket) return;
      if (handlers.connect) socket.off('connect', handlers.connect);
      if (handlers.disconnect) socket.off('disconnect', handlers.disconnect);
      if (handlers.connectError) socket.off('connect_error', handlers.connectError);
      if (handlers.reconnectAttempt) socket.io.off('reconnect_attempt', handlers.reconnectAttempt);
      if (handlers.message) socket.off('ticket:message:new', handlers.message);
      if (handlers.status) socket.off('ticket:status:updated', handlers.status);
      if (handlers.priority) socket.off('ticket:priority:updated', handlers.priority);
      if (handlers.assignment) socket.off('ticket:assignment:updated', handlers.assignment);
      handlers = {};
    };
    const join = (current: Socket) => ids.forEach((ticketId) => current.emit('ticket:join', { ticketId }, (ack: { ok: boolean; message?: string }) => {
      if (!active) return;
      if (!ack?.ok) setRoomError(ack?.message || 'Live updates are unavailable for this ticket.');
      else { setRoomError(''); options.onRejoined?.(); }
    }));
    const bind = () => {
      const current = getRealtimeSocket();
      if (current === socket) return;
      removeHandlers();
      socket = current;
      if (!socket) { setStatus('disconnected'); return; }
      handlers = {
        connect: () => { setStatus('connected'); join(socket!); },
        disconnect: () => setStatus('disconnected'),
        connectError: () => setStatus('disconnected'),
        reconnectAttempt: () => setStatus('reconnecting'),
        message: (event) => { if (ids.includes(event.ticketId)) options.onMessage?.(event); },
        status: (event) => { if (ids.includes(event.ticketId)) options.onStatus?.(event); },
        priority: (event) => { if (ids.includes(event.ticketId)) options.onPriority?.(event); },
        assignment: (event) => { if (ids.includes(event.ticketId)) options.onAssignment?.(event); },
      };
      socket.on('connect', handlers.connect!);
      socket.on('disconnect', handlers.disconnect!);
      socket.on('connect_error', handlers.connectError!);
      socket.io.on('reconnect_attempt', handlers.reconnectAttempt!);
      socket.on('ticket:message:new', handlers.message!);
      socket.on('ticket:status:updated', handlers.status!);
      socket.on('ticket:priority:updated', handlers.priority!);
      socket.on('ticket:assignment:updated', handlers.assignment!);
      setStatus(socket.connected ? 'connected' : 'connecting');
      if (socket.connected) join(socket);
    };
    window.addEventListener('supportiq:socket-ready', bind);
    bind();
    return () => {
      active = false;
      window.removeEventListener('supportiq:socket-ready', bind);
      if (socket) ids.forEach((ticketId) => socket!.emit('ticket:leave', { ticketId }));
      removeHandlers();
    };
  }, [idsKey, options.onMessage, options.onStatus, options.onPriority, options.onAssignment, options.onRejoined]);

  return { status, roomError };
}
