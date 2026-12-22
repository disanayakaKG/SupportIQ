'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, Bot, CheckCircle2, CircleOff, Clock3, LoaderCircle, Mail, RefreshCw, Send, Trash2, UserRound } from 'lucide-react';
import { AppShell } from '@/components/layout/app-shell';
import { TicketFormDialog } from '@/components/tickets/ticket-form-dialog';
import { useAuth } from '@/contexts/auth-context';
import { api, ApiError } from '@/lib/api';
import type { Agent, Ticket, TicketChannel, TicketMessage, TicketPriority, TicketStatus } from '@/types';
import { useTicketSocket } from '@/hooks/use-ticket-socket';
import { TicketSlaDetails } from './ticket-sla-details';

const statuses: TicketStatus[] = ['OPEN', 'IN_PROGRESS', 'WAITING_FOR_CUSTOMER', 'RESOLVED', 'CLOSED'];
const priorities: TicketPriority[] = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'];
const channels: TicketChannel[] = ['WEB', 'EMAIL', 'CHAT', 'API'];
const human = (value: string) => value.toLowerCase().replaceAll('_', ' ').replace(/\b\w/g, (char) => char.toUpperCase());
const formatDate = (value: string) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function TicketDetails() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const router = useRouter();
  const { session, loading: authLoading } = useAuth();
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [acting, setActing] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [agentId, setAgentId] = useState('');
  const [activeAgents, setActiveAgents] = useState<Agent[]>([]);
  const [agentSearch, setAgentSearch] = useState('');
  const [debouncedAgentSearch, setDebouncedAgentSearch] = useState('');
  const [agentsBusy, setAgentsBusy] = useState(false);
  const [agentsError, setAgentsError] = useState('');
  const [agentRefresh, setAgentRefresh] = useState(0);
  const [messages, setMessages] = useState<TicketMessage[]>([]);
  const [messagesMeta, setMessagesMeta] = useState<{ totalCount: number; currentPage: number; limit: number; totalPages: number } | null>(null);
  const [messagesBusy, setMessagesBusy] = useState(false);
  const [messagesError, setMessagesError] = useState('');
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);
  const sendLock = useRef(false);
  const seenMessageIds = useRef(new Set<string>());
  const activeMessageTicket = useRef<string | null>(null);
  const isAdmin = session?.role === 'OWNER' || session?.role === 'ADMIN';
  const canManage = Boolean(ticket && (isAdmin || (session?.role === 'AGENT' && ticket.assignedToUserId === session.user.id)));
  const canDelete = isAdmin;

  const load = useCallback(async () => {
    setBusy(true); setError('');
    try { const loaded = await api.ticket(id); setTicket(loaded); setAgentId(loaded.assignedToUserId ?? ''); }
    catch (reason) {
      setTicket(null);
      setError(reason instanceof ApiError && reason.status === 404 ? 'This ticket could not be found in your workspace.' : reason instanceof Error ? reason.message : 'Could not load this ticket.');
    } finally { setBusy(false); }
  }, [id]);
  useEffect(() => { if (!authLoading && !session) router.replace('/login'); else if (session) void load(); }, [authLoading, session, router, load]);
  useEffect(() => { const timer = window.setTimeout(() => setDebouncedAgentSearch(agentSearch.trim()), 250); return () => window.clearTimeout(timer); }, [agentSearch]);
  useEffect(() => {
    if (!isAdmin) return;
    let live = true;
    setAgentsBusy(true); setAgentsError('');
    api.agents({ page: 1, limit: 100, role: 'AGENT', status: 'ACTIVE', search: debouncedAgentSearch || undefined, sortBy: 'firstName', sortOrder: 'asc' })
      .then((response) => { if (live) setActiveAgents(response.data.filter((agent) => agent.role === 'AGENT' && agent.status === 'ACTIVE')); })
      .catch((reason: unknown) => { if (live) { setActiveAgents([]); setAgentsError(reason instanceof Error ? reason.message : 'Could not load active agents.'); } })
      .finally(() => { if (live) setAgentsBusy(false); });
    return () => { live = false; };
  }, [isAdmin, debouncedAgentSearch, agentRefresh]);

  const loadMessages = useCallback(async (page = 1, append = false) => {
    if (activeMessageTicket.current !== id) {
      activeMessageTicket.current = id;
      seenMessageIds.current.clear();
      setMessages([]); setMessagesMeta(null);
    }
    const idsAtRequestStart = new Set(seenMessageIds.current);
    if (page === 1) setMessagesBusy(true); else setLoadingOlder(true);
    setMessagesError('');
    try {
      const result = await api.ticketMessages(id, page, 50);
      if (activeMessageTicket.current !== id) return;
      result.data.forEach((message) => seenMessageIds.current.add(message.id));
      setMessages((current) => {
        const preserveArrivals = append ? current : current.filter((message) => !idsAtRequestStart.has(message.id));
        const byId = new Map(preserveArrivals.map((message) => [message.id, message]));
        result.data.forEach((message) => byId.set(message.id, message));
        return [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
      });
      setMessagesMeta(result.meta);
    } catch (reason) {
      if (activeMessageTicket.current !== id) return;
      const status = reason instanceof ApiError ? reason.status : 0;
      setMessagesError(status === 403 ? 'You do not have permission to view this conversation.' : status === 404 ? 'Ticket or conversation not found.' : status === 500 ? 'The conversation could not be loaded. Please try again.' : reason instanceof TypeError ? 'Unable to connect to the server. Please try again.' : 'The conversation could not be loaded. Please try again.');
    } finally { setMessagesBusy(false); setLoadingOlder(false); }
  }, [id]);
  useEffect(() => { if (ticket) void loadMessages(); }, [ticket?.id, loadMessages]);

  const onSocketMessage = useCallback((message: TicketMessage) => {
    if (seenMessageIds.current.has(message.id)) return;
    seenMessageIds.current.add(message.id);
    setMessages((current) => [...current, message].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)));
    setMessagesMeta((current) => current ? { ...current, totalCount: current.totalCount + 1 } : current);
  }, []);
  const onSocketStatus = useCallback((event: { ticketId: string; newStatus: TicketStatus; updatedAt: string }) => {
    setTicket((current) => current?.id === event.ticketId ? { ...current, status: event.newStatus, updatedAt: event.updatedAt } : current);
  }, []);
  const onSocketPriority = useCallback((event: { ticketId: string; newPriority: TicketPriority; updatedAt: string }) => {
    setTicket((current) => current?.id === event.ticketId ? { ...current, priority: event.newPriority, updatedAt: event.updatedAt } : current);
  }, []);
  const onSocketAssignment = useCallback((event: { ticketId: string; newAssignment: { assignedToUserId: string | null; assignedTo: unknown }; updatedAt: string }) => {
    setAgentId(event.newAssignment.assignedToUserId ?? '');
    setTicket((current) => current?.id === event.ticketId ? { ...current, assignedToUserId: event.newAssignment.assignedToUserId, assignedTo: event.newAssignment.assignedTo as Ticket['assignedTo'], updatedAt: event.updatedAt } : current);
  }, []);
  const onSocketRejoined = useCallback(() => { void loadMessages(1, true); }, [loadMessages]);
  const realtime = useTicketSocket(ticket ? [ticket.id] : [], { onMessage: onSocketMessage, onStatus: onSocketStatus, onPriority: onSocketPriority, onAssignment: onSocketAssignment, onRejoined: onSocketRejoined });

  const canReply = Boolean(ticket && ticket.status !== 'CLOSED' && (isAdmin || (session?.role === 'AGENT' && ticket.assignedToUserId === session.user.id)));
  const replyError = (reason: unknown) => {
    const status = reason instanceof ApiError ? reason.status : 0;
    return status === 403 ? 'You do not have permission to reply to this ticket.' : status === 404 ? 'Ticket or conversation not found.' : status === 409 ? 'This ticket is closed and cannot receive new replies.' : status === 500 ? 'The reply could not be sent. Please try again.' : reason instanceof TypeError ? 'Unable to connect to the server. Please try again.' : reason instanceof Error ? reason.message : 'The reply could not be sent. Please try again.';
  };
  const sendReply = async () => {
    const body = reply.trim();
    if (!body || body.length > 10000 || sendLock.current || !ticket || !canReply) return;
    sendLock.current = true;
    setSending(true); setError(''); setNotice('');
    try {
      const message = await api.sendTicketMessage(ticket.id, { body });
      if (!seenMessageIds.current.has(message.id)) {
        seenMessageIds.current.add(message.id);
        setMessages((current) => [...current, message].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)));
        setMessagesMeta((current) => current ? { ...current, totalCount: current.totalCount + 1 } : current);
      }
      setReply(''); setNotice('Reply sent successfully.');
    } catch (reason) { setError(replyError(reason)); }
    finally { sendLock.current = false; setSending(false); }
  };

  const runAction = async (action: () => Promise<Ticket>, success: string) => {
    setActing(true); setError(''); setNotice('');
    try { const updated = await action(); setTicket(updated); setAgentId(updated.assignedToUserId ?? ''); setNotice(success); }
    catch (reason) { setError(reason instanceof ApiError && reason.status === 409 ? `${reason.message}. The ticket remains unchanged.` : reason instanceof Error ? reason.message : 'The update could not be completed.'); }
    finally { setActing(false); }
  };
  if (authLoading || !session) return <div className="loading-screen">Loading your workspace…</div>;
  return <AppShell title="Ticket details"><div className="ticket-detail-top"><Link className="back-link" href="/tickets"><ArrowLeft size={15}/> Back to tickets</Link>{ticket && <div className="detail-actions">{canManage && <button className="btn btn-outline" onClick={() => setEditOpen(true)}>Edit details</button>}{canDelete && <button className="btn btn-danger" onClick={async () => { if (!window.confirm('Delete this ticket? This cannot be undone.')) return; setActing(true); try { await api.deleteTicket(ticket.id); router.replace('/tickets'); } catch (reason) { setError(reason instanceof ApiError && reason.status === 409 ? 'This ticket has conversation messages and cannot be deleted.' : reason instanceof Error ? reason.message : 'Ticket could not be deleted.'); } finally { setActing(false); } }} disabled={acting}><Trash2 size={14}/> Delete</button>}</div>}</div>
    {notice && <div className="notice" role="status">{notice}<button onClick={() => setNotice('')}>×</button></div>}{error && <div className="error-box" role="alert">{error}{!ticket && <button className="text-button" onClick={() => void load()}>Retry</button>}</div>}
    {busy ? <div className="ticket-detail-skeleton"><div/><div/><div/></div> : ticket && <><div className="ticket-detail-heading"><div><div className="eyebrow">TICKET #{ticket.id.toUpperCase()}</div><h2>{ticket.subject}</h2><p>Created {formatDate(ticket.createdAt)} <span>·</span> Updated {formatDate(ticket.updatedAt)}</p></div><span className={`status status-${ticket.status.toLowerCase().replaceAll('_', '-')}`}>{human(ticket.status)}</span></div>
      {!canManage && session.role === 'AGENT' && <div className="inline-info">This ticket is assigned to another agent or is unassigned. You can view it, but only its assigned agent can change it.</div>}
      <div className="ticket-detail-grid"><section className="ticket-detail-main"><article className="card detail-card"><div className="card-title-row"><h3>Description</h3><span className="channel-tag">{human(ticket.channel)}</span></div><p className="ticket-description">{ticket.description}</p></article><article className="card ticket-conversation"><header className="conversation-header"><div className="conversation-title-icon"><Mail size={17}/></div><div><h3>Conversation</h3><p>{ticket.subject}</p></div><span className={`realtime-status ${realtime.status}`} role="status">{realtime.status === 'connected' ? <CheckCircle2 size={13}/> : realtime.status === 'connecting' ? <LoaderCircle size={13} className="spin"/> : realtime.status === 'reconnecting' ? <RefreshCw size={13} className="spin"/> : <CircleOff size={13}/>} {realtime.status[0].toUpperCase() + realtime.status.slice(1)}</span><span className="conversation-total">{messagesMeta?.totalCount ?? ticket._count.messages} {(messagesMeta?.totalCount ?? ticket._count.messages) === 1 ? 'message' : 'messages'}</span></header>
        {(realtime.status !== 'connected' || realtime.roomError) && <div className="live-warning">{realtime.roomError || 'Live updates are temporarily unavailable. You can still send replies; conversation data is saved through the API.'}</div>}
        <div className="conversation-scroll" aria-live="polite">
          {messagesBusy ? <div className="message-skeletons" aria-label="Loading messages"><div/><div/><div/></div> : messagesError ? <div className="conversation-state" role="alert"><p>{messagesError}</p><button className="btn btn-outline" onClick={() => void loadMessages()}>Retry</button></div> : messages.length === 0 ? <div className="conversation-state"><div className="empty-icon"><Mail size={20}/></div><h3>No messages yet</h3><p>Start the conversation by sending a reply.</p></div> : <>
            {messagesMeta && messagesMeta.currentPage < messagesMeta.totalPages && <button className="load-older" onClick={() => void loadMessages(messagesMeta.currentPage + 1, true)} disabled={loadingOlder}>{loadingOlder && <LoaderCircle size={14} className="spin"/>} Load older messages</button>}
            {messages.map((message) => {
              const mine = message.senderType === 'AGENT' && message.sender && 'id' in message.sender && message.sender.id === session.user.id;
              const senderName = message.sender && 'name' in message.sender && message.sender.name.trim() ? message.sender.name : message.senderType === 'AI' ? 'SupportIQ AI' : message.senderType === 'SYSTEM' ? 'System' : 'Unknown sender';
              return message.senderType === 'SYSTEM' ? <div className="system-message" key={message.id}>{message.body}<small>{formatDate(message.createdAt)}</small></div> : <div className={`conversation-message ${mine ? 'mine' : ''} ${message.senderType.toLowerCase()}`} key={message.id}><div className="message-sender">{message.senderType === 'AI' && <Bot size={13}/>}<b>{senderName}</b><span>{human(message.senderType)}</span></div><p>{message.body}</p><time dateTime={message.createdAt}>{formatDate(message.createdAt)}</time></div>;
            })}
          </>}
        </div>
        {ticket.status === 'CLOSED' ? <div className="composer-locked">This ticket is closed and cannot receive new replies.</div> : !canReply ? <div className="composer-locked">This ticket is assigned to another agent or is unassigned. Only its assigned agent can reply.</div> : <form className="reply-composer" onSubmit={(event) => { event.preventDefault(); void sendReply(); }}><label className="sr-only" htmlFor="ticket-reply">Write a reply</label><textarea id="ticket-reply" value={reply} maxLength={10000} onChange={(event) => setReply(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void sendReply(); } }} placeholder="Write a reply…" rows={3} disabled={sending}/><div className="composer-footer"><span>{reply.length.toLocaleString()} / 10,000 · Enter to send, Shift + Enter for a new line</span><button className="btn" type="submit" disabled={sending || !reply.trim() || reply.trim().length > 10000}>{sending ? <><LoaderCircle size={14} className="spin"/> Sending…</> : <><Send size={14}/> Send reply</>}</button></div></form>}
        </article></section>
      <aside className="ticket-detail-side"><article className="card detail-card"><h3>Ticket properties</h3><label className="property-label" htmlFor="ticket-status">Status</label><select id="ticket-status" className="field full-field" value={ticket.status} disabled={!canManage || acting} onChange={(event) => void runAction(() => api.updateTicketStatus(ticket.id, { status: event.target.value as TicketStatus }), 'Ticket status updated.')}><option value={ticket.status}>{human(ticket.status)}</option>{statuses.filter((status) => status !== ticket.status).map((status) => <option key={status} value={status}>{human(status)}</option>)}</select><label className="property-label" htmlFor="ticket-priority">Priority</label><select id="ticket-priority" className="field full-field" value={ticket.priority} disabled={!canManage || acting} onChange={(event) => void runAction(() => api.updateTicketPriority(ticket.id, { priority: event.target.value as TicketPriority }), 'Ticket priority updated.')}><option value={ticket.priority}>{human(ticket.priority)}</option>{priorities.filter((priority) => priority !== ticket.priority).map((priority) => <option key={priority} value={priority}>{human(priority)}</option>)}</select><label className="property-label" htmlFor="ticket-channel">Channel</label><div className="readonly-value" id="ticket-channel">{human(ticket.channel)}</div><div className="detail-divider"/><h3><UserRound size={15}/> Customer</h3><div className="person-row"><span className="person-bubble">{ticket.customer.name.slice(0, 1).toUpperCase()}</span><div><b className="table-primary">{ticket.customer.name}</b><small className="table-secondary">{ticket.customer.email}</small></div></div><div className="detail-divider"/><h3>Assigned agent</h3>{ticket.assignedTo ? <div className="person-row"><span className="person-bubble">{ticket.assignedTo.firstName.slice(0, 1)}{ticket.assignedTo.lastName.slice(0, 1)}</span><div><b className="table-primary">{ticket.assignedTo.firstName} {ticket.assignedTo.lastName}</b><small className="table-secondary">{ticket.assignedTo.email}</small></div></div> : <p className="muted">Unassigned</p>}
      {isAdmin && <div className="assignment-box"><label className="property-label" htmlFor="agent-uuid">Assign active agent</label><label className="sr-only" htmlFor="agent-search">Search active agents</label><input id="agent-search" className="field full-field" value={agentSearch} onChange={(event) => setAgentSearch(event.target.value)} placeholder="Search agent name or email"/><select id="agent-uuid" aria-label="Assign active agent" className="field full-field" value={agentId} onChange={(event) => setAgentId(event.target.value)} disabled={agentsBusy}><option value="">{agentsBusy ? 'Loading active agents…' : 'Select an active agent'}</option>{ticket.assignedToUserId && ticket.assignedTo && !activeAgents.some((agent) => agent.userId === ticket.assignedToUserId) && <option value={ticket.assignedToUserId} disabled>{ticket.assignedTo.firstName} {ticket.assignedTo.lastName} · current assignment (not active)</option>}{activeAgents.map((agent) => <option key={agent.userId} value={agent.userId}>{agent.firstName} {agent.lastName} · {agent.email}</option>)}</select>{agentsError && <div className="agent-assignment-error" role="alert">{agentsError}<button className="text-button" onClick={() => setAgentRefresh((current) => current + 1)}>Retry</button></div>}<button className="btn btn-outline full-field" disabled={acting || agentsBusy || !agentId || agentId === ticket.assignedToUserId} onClick={() => void runAction(() => api.assignTicket(ticket.id, { assignedToUserId: agentId }), 'Ticket assigned successfully.')}>Assign agent</button>{ticket.assignedToUserId && <button className="text-button unassign-button" disabled={acting} onClick={() => void runAction(() => api.assignTicket(ticket.id, { assignedToUserId: null }), 'Ticket unassigned.')}>Unassign current agent</button>}</div>}
      <div className="detail-divider"/><div className="detail-line"><span><Clock3 size={13}/> Created</span><b>{formatDate(ticket.createdAt)}</b></div><div className="detail-line"><span><Clock3 size={13}/> Updated</span><b>{formatDate(ticket.updatedAt)}</b></div>{ticket.resolvedAt && <div className="detail-line"><span>Resolved</span><b>{formatDate(ticket.resolvedAt)}</b></div>}<div className="detail-divider"/><TicketSlaDetails ticketId={ticket.id}/></article></aside></div></>}
    {editOpen && ticket && <TicketFormDialog ticket={ticket} onClose={() => setEditOpen(false)} onSaved={() => { setEditOpen(false); setNotice('Ticket details updated.'); void load(); }}/ >}
  </AppShell>;
}
