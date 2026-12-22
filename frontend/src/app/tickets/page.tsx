'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronLeft, ChevronRight, Plus, RefreshCw, Search, SlidersHorizontal } from 'lucide-react';
import { AppShell } from '@/components/layout/app-shell';
import { TicketFormDialog } from '@/components/tickets/ticket-form-dialog';
import { useAuth } from '@/contexts/auth-context';
import { api, ApiError } from '@/lib/api';
import type { Customer, Ticket, TicketChannel, TicketPriority, TicketQuery, TicketStatus } from '@/types';
import { useTicketSocket } from '@/hooks/use-ticket-socket';

const statuses: TicketStatus[] = ['OPEN', 'IN_PROGRESS', 'WAITING_FOR_CUSTOMER', 'RESOLVED', 'CLOSED'];
const priorities: TicketPriority[] = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'];
const channels: TicketChannel[] = ['WEB', 'EMAIL', 'CHAT', 'API'];
const human = (value: string) => value.toLowerCase().replaceAll('_', ' ').replace(/\b\w/g, (char) => char.toUpperCase());

export default function TicketsPage() {
  const { session, loading: authLoading } = useAuth();
  const router = useRouter();
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [meta, setMeta] = useState({ totalCount: 0, currentPage: 1, limit: 10, totalPages: 0 });
  const [query, setQuery] = useState<TicketQuery>({ page: 1, limit: 10, sortBy: 'createdAt', sortOrder: 'desc' });
  const [searchText, setSearchText] = useState('');
  const [busy, setBusy] = useState(true);
  const [customerBusy, setCustomerBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [modal, setModal] = useState(false);
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [agentFilterText, setAgentFilterText] = useState('');
  const [queryInitialized, setQueryInitialized] = useState(false);

  useEffect(() => { if (!authLoading && !session) router.replace('/login'); }, [authLoading, session, router]);
  useEffect(() => { const timer = window.setTimeout(() => setDebouncedSearch(searchText.trim()), 350); return () => window.clearTimeout(timer); }, [searchText]);
  useEffect(() => { setQuery((current) => current.search === (debouncedSearch || undefined) ? current : { ...current, page: 1, search: debouncedSearch || undefined }); }, [debouncedSearch]);
  useEffect(() => { setAgentFilterText(query.assignedToUserId || ''); }, [query.assignedToUserId]);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const next: TicketQuery = { page: Number(q.get('page')) || 1, limit: Number(q.get('limit')) || 10, sortBy: (q.get('sortBy') as TicketQuery['sortBy']) || 'createdAt', sortOrder: q.get('sortOrder') === 'asc' ? 'asc' : 'desc' };
    for (const key of ['status','priority','channel','customerId','assignedToUserId','search'] as const) { const value = q.get(key); if (value) (next as Record<string, unknown>)[key] = value; }
    setQuery(next); setSearchText(next.search || '');
    if (q.get('create') === '1') setModal(true);
    setQueryInitialized(true);
  }, []);

  const load = useCallback(async (params = query) => {
    setBusy(true); setError('');
    try { const result = await api.tickets({ ...params, search: debouncedSearch || undefined }); setTickets(result.data); setMeta(result.meta); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not load tickets. Check your connection and try again.'); setTickets([]); }
    finally { setBusy(false); }
  }, [query, debouncedSearch]);
  const onStatusUpdate = useCallback((event: { ticketId: string; newStatus: TicketStatus; updatedAt: string }) => {
    if (query.status && query.status !== event.newStatus) { setTickets((current) => current.filter((ticket) => ticket.id !== event.ticketId)); void load(); return; }
    setTickets((current) => current.map((ticket) => ticket.id === event.ticketId ? { ...ticket, status: event.newStatus, updatedAt: event.updatedAt } : ticket));
  }, [query.status, load]);
  const onPriorityUpdate = useCallback((event: { ticketId: string; newPriority: TicketPriority; updatedAt: string }) => {
    if (query.priority && query.priority !== event.newPriority) { setTickets((current) => current.filter((ticket) => ticket.id !== event.ticketId)); void load(); return; }
    setTickets((current) => current.map((ticket) => ticket.id === event.ticketId ? { ...ticket, priority: event.newPriority, updatedAt: event.updatedAt } : ticket));
  }, [query.priority, load]);
  const onAssignmentUpdate = useCallback((event: { ticketId: string; newAssignment: { assignedToUserId: string | null; assignedTo: unknown }; updatedAt: string }) => {
    if (query.assignedToUserId && query.assignedToUserId !== event.newAssignment.assignedToUserId) { setTickets((current) => current.filter((ticket) => ticket.id !== event.ticketId)); void load(); return; }
    setTickets((current) => current.map((ticket) => ticket.id === event.ticketId ? { ...ticket, assignedToUserId: event.newAssignment.assignedToUserId, assignedTo: event.newAssignment.assignedTo as Ticket['assignedTo'], updatedAt: event.updatedAt } : ticket));
  }, [query.assignedToUserId, load]);
  useTicketSocket(tickets.map((ticket) => ticket.id), { onStatus: onStatusUpdate, onPriority: onPriorityUpdate, onAssignment: onAssignmentUpdate });
  useEffect(() => { if (session && queryInitialized) void load(query); }, [session, queryInitialized, query, load]);
  useEffect(() => {
    if (session) api.customers('page=1&limit=100&sortBy=name&sortOrder=asc').then((response) => setCustomers(response.data)).catch(() => setCustomers([])).finally(() => setCustomerBusy(false));
  }, [session]);
  useEffect(() => {
    const params = new URLSearchParams();
    const merged = { ...query, search: debouncedSearch || undefined };
    Object.entries(merged).forEach(([key, value]) => { if (value !== undefined && value !== '') params.set(key, String(value)); });
    window.history.replaceState(null, '', `/tickets?${params.toString()}`);
  }, [query, debouncedSearch]);

  const setFilter = (key: keyof TicketQuery, value: string) => setQuery((current) => ({ ...current, page: 1, [key]: value || undefined }));
  const canCreate = Boolean(session);
  const paginationText = useMemo(() => {
    const start = meta.totalCount === 0 ? 0 : (meta.currentPage - 1) * meta.limit + 1;
    return `${start}–${Math.min(meta.currentPage * meta.limit, meta.totalCount)} of ${meta.totalCount} tickets`;
  }, [meta]);

  if (authLoading || !session) return <div className="loading-screen">Loading your workspace…</div>;
  return <AppShell title="Tickets"><div className="page-heading"><div><h2 className="section-title" style={{ fontSize: 19 }}>Ticket management</h2><div className="section-sub">Live tickets for {session.organization.name}.</div></div><div className="ticket-head-actions"><button className="btn btn-outline" onClick={() => void load()} disabled={busy}><RefreshCw size={14} className={busy ? 'spin' : ''} style={{ verticalAlign: 'middle', marginRight: 6 }} />Refresh</button><button className="btn" onClick={() => setModal(true)} disabled={!canCreate}><Plus size={15} style={{ verticalAlign: 'middle', marginRight: 5 }} />Create ticket</button></div></div>
    {notice && <div className="notice" role="status">{notice}<button onClick={() => setNotice('')}>×</button></div>}
    <section className="card ticket-list-card"><div className="ticket-toolbar"><label className="field search-field ticket-search"><Search size={15}/><input placeholder="Search subject, description, customer…" value={searchText} onChange={(event) => setSearchText(event.target.value)}/></label><SlidersHorizontal size={15} className="filter-mark"/><select aria-label="Filter by status" className="field" value={query.status || ''} onChange={(event) => setFilter('status', event.target.value)}><option value="">All statuses</option>{statuses.map((value) => <option key={value} value={value}>{human(value)}</option>)}</select><select aria-label="Filter by priority" className="field" value={query.priority || ''} onChange={(event) => setFilter('priority', event.target.value)}><option value="">All priorities</option>{priorities.map((value) => <option key={value} value={value}>{human(value)}</option>)}</select><select aria-label="Filter by channel" className="field" value={query.channel || ''} onChange={(event) => setFilter('channel', event.target.value)}><option value="">All channels</option>{channels.map((value) => <option key={value} value={value}>{human(value)}</option>)}</select><select aria-label="Filter by customer" className="field customer-filter" value={query.customerId || ''} onChange={(event) => setFilter('customerId', event.target.value)}><option value="">{customerBusy ? 'Loading customers…' : 'All customers'}</option>{customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}</select></div>
      <div className="ticket-toolbar secondary-toolbar"><label className="field id-filter">Assigned agent UUID<input aria-label="Filter by assigned agent UUID" placeholder="Agent UUID (optional)" value={agentFilterText} onChange={(event) => setAgentFilterText(event.target.value)} onBlur={() => setFilter('assignedToUserId', agentFilterText.trim())} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); setFilter('assignedToUserId', agentFilterText.trim()); } }}/></label><label className="field sort-filter">Sort by<select aria-label="Sort tickets" value={query.sortBy || 'createdAt'} onChange={(event) => setFilter('sortBy', event.target.value)}><option value="createdAt">Created date</option><option value="updatedAt">Updated date</option><option value="subject">Subject</option><option value="priority">Priority</option></select></label><select aria-label="Sort order" className="field" value={query.sortOrder || 'desc'} onChange={(event) => setFilter('sortOrder', event.target.value)}><option value="desc">Newest first</option><option value="asc">Oldest first</option></select><select aria-label="Rows per page" className="field" value={query.limit || 10} onChange={(event) => setQuery((current) => ({ ...current, page: 1, limit: Number(event.target.value) }))}><option value={10}>10 per page</option><option value={20}>20 per page</option><option value={50}>50 per page</option><option value={100}>100 per page</option></select></div>
      {error && <div className="error-box ticket-error" role="alert">{error}<button className="text-button" onClick={() => void load()}>Retry</button></div>}
      <div className="table-wrap"><table className="ticket-table"><thead><tr>{['ID / SUBJECT','CUSTOMER','ASSIGNED AGENT','PRIORITY','STATUS','CHANNEL','CREATED','UPDATED'].map((label) => <th key={label}>{label}</th>)}</tr></thead><tbody>
      {busy ? Array.from({ length: 6 }, (_, index) => <tr className="skeleton-row" key={index}><td colSpan={8}><span/></td></tr>) : error ? null : tickets.map((ticket) => <tr className="clickable-row" key={ticket.id} tabIndex={0} role="link" onKeyDown={(event) => { if (event.key === 'Enter') router.push(`/tickets/${ticket.id}`); }} onClick={() => router.push(`/tickets/${ticket.id}`)}><td><span className="ticket-id">#{ticket.id.toUpperCase()}</span><span className="ticket-subject-cell">{ticket.subject}</span></td><td><b className="table-primary">{ticket.customer.name}</b><small className="table-secondary">{ticket.customer.email}</small></td><td>{ticket.assignedTo ? <><b className="table-primary">{ticket.assignedTo.firstName} {ticket.assignedTo.lastName}</b><small className="table-secondary">{ticket.assignedTo.email}</small></> : <span className="muted">Unassigned</span>}</td><td><span className={`priority priority-${ticket.priority.toLowerCase()}`}>{human(ticket.priority)}</span></td><td><span className={`status status-${ticket.status.toLowerCase().replaceAll('_', '-')}`}>{human(ticket.status)}</span></td><td>{human(ticket.channel)}</td><td>{new Date(ticket.createdAt).toLocaleDateString()}</td><td>{new Date(ticket.updatedAt).toLocaleDateString()}</td></tr>)}
      </tbody></table>{!busy && !error && tickets.length === 0 && <div className="empty ticket-empty"><span className="empty-icon">⌕</span><h3>{debouncedSearch || query.status || query.priority || query.channel || query.customerId || query.assignedToUserId ? 'No tickets match these filters' : 'No tickets yet'}</h3><p>{debouncedSearch || query.status || query.priority || query.channel || query.customerId || query.assignedToUserId ? 'Try clearing a filter or changing your search.' : 'Create the first ticket to start tracking a customer request.'}</p>{!debouncedSearch && !query.status && !query.priority && !query.channel && !query.customerId && !query.assignedToUserId && <button className="btn" onClick={() => setModal(true)}>Create ticket</button>}</div>}</div>
      <div className="table-footer ticket-footer"><span>{busy ? 'Loading tickets…' : error ? 'Ticket list could not be loaded' : paginationText}</span><div className="pager"><button aria-label="Previous page" disabled={busy || meta.currentPage <= 1} onClick={() => setQuery((current) => ({ ...current, page: Math.max(1, (current.page || 1) - 1) }))}><ChevronLeft size={14}/></button><span>Page {meta.currentPage}{meta.totalPages ? ` of ${meta.totalPages}` : ''}</span><button aria-label="Next page" disabled={busy || meta.currentPage >= meta.totalPages} onClick={() => setQuery((current) => ({ ...current, page: (current.page || 1) + 1 }))}><ChevronRight size={14}/></button></div></div></section>
      {modal && <TicketFormDialog onClose={() => setModal(false)} onSaved={() => { setNotice('Ticket created successfully.'); setQuery((current) => ({ ...current, page: 1 })); void load({ ...query, page: 1 }); }}/ >}
      {customerBusy && <span className="sr-only">Loading customer filters</span>}
    </AppShell>;
}
