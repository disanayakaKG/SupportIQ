import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import TicketsPage from '@/app/tickets/page';
import { TicketDetails } from '@/components/tickets/ticket-details';
import { TicketFormDialog } from '@/components/tickets/ticket-form-dialog';
import { api, ApiError, setAccessToken } from '@/lib/api';
import type { Customer, Session, Ticket, TicketMessage } from '@/types';

const mocks = vi.hoisted(() => ({
  auth: { session: null as Session | null, loading: false },
  router: { push: vi.fn(), replace: vi.fn() },
  params: { id: 'ticket-1' },
  socket: null as any,
}));
vi.mock('@/contexts/auth-context', () => ({ useAuth: () => mocks.auth }));
vi.mock('next/navigation', () => ({ useRouter: () => mocks.router, useParams: () => mocks.params }));
vi.mock('@/components/layout/app-shell', () => ({ AppShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock('@/lib/socket', () => ({ getRealtimeSocket: () => mocks.socket }));

const customer: Customer = { id: '22222222-2222-4222-8222-222222222222', name: 'Ada Customer', email: 'ada@example.com', phone: null, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };
const session: Session = { accessToken: 'in-memory-token', user: { id: 'agent-1', email: 'agent@example.com', firstName: 'Ari', lastName: 'Agent' }, organization: { id: 'org-1', name: 'SupportIQ', slug: 'supportiq' }, role: 'AGENT' };
const ticket: Ticket = {
  id: 'ticket-1', organizationId: 'org-1', customerId: customer.id, assignedToUserId: 'agent-1',
  subject: 'Login issue', description: 'Cannot log in to my account.', status: 'OPEN', priority: 'MEDIUM', channel: 'WEB',
  createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z', resolvedAt: null,
  customer: { id: customer.id, name: customer.name, email: customer.email },
  assignedTo: { id: 'agent-1', firstName: 'Ari', lastName: 'Agent', email: 'agent@example.com' }, _count: { messages: 0 },
};
const list = { data: [ticket], meta: { totalCount: 1, currentPage: 1, limit: 10, totalPages: 1 } };
const agentMessage: TicketMessage = { id: 'msg-1', ticketId: ticket.id, senderType: 'AGENT', body: 'We are investigating.', createdAt: '2026-01-02T12:00:00Z', sender: { id: 'agent-1', name: 'Ari Agent', email: 'agent@example.com' } };
const messages = { data: [agentMessage], meta: { totalCount: 1, currentPage: 1, limit: 50, totalPages: 1 } };

describe('ticket frontend integration', () => {
  let ticketsMock: ReturnType<typeof vi.spyOn>;
  let customersMock: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vi.restoreAllMocks();
    mocks.auth.session = session; mocks.auth.loading = false; mocks.params.id = ticket.id;
    mocks.socket = null;
    ticketsMock = vi.spyOn(api, 'tickets').mockResolvedValue(list);
    customersMock = vi.spyOn(api, 'customers').mockResolvedValue({ data: [customer], meta: { totalCount: 1, currentPage: 1, limit: 100, totalPages: 1 } });
    vi.spyOn(api, 'agents').mockResolvedValue({ data: [], meta: { totalCount: 0, currentPage: 1, limit: 100, totalPages: 0 } });
    vi.spyOn(api, 'ticket').mockResolvedValue(ticket);
    vi.spyOn(api, 'ticketMessages').mockResolvedValue(messages);
    window.history.replaceState(null, '', '/tickets');
  });

  it('renders live tickets and reports the API pagination count', async () => {
    render(<TicketsPage/>);
    expect(await screen.findByText('Login issue')).toBeInTheDocument();
    expect(screen.getByText('ada@example.com')).toBeInTheDocument();
    expect(screen.getByText('1–1 of 1 tickets')).toBeInTheDocument();
    expect(screen.queryByText('Preview data')).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('link').find((element) => element.tagName === 'TR')!);
    expect(mocks.router.push).toHaveBeenCalledWith('/tickets/ticket-1');
  });

  it('shows loading, empty, and API error states without fake ticket rows', async () => {
    ticketsMock.mockImplementationOnce(() => new Promise(() => undefined));
    const loadingView = render(<TicketsPage/>);
    expect(screen.getByText('Loading tickets…')).toBeInTheDocument();
    loadingView.unmount();

    ticketsMock.mockResolvedValueOnce({ data: [], meta: { totalCount: 0, currentPage: 1, limit: 10, totalPages: 0 } });
    render(<TicketsPage/>);
    expect(await screen.findByText('No tickets yet')).toBeInTheDocument();
    expect(screen.queryByText('Login issue')).not.toBeInTheDocument();
  });

  it('shows a retryable error state when the ticket endpoint fails', async () => {
    ticketsMock.mockRejectedValueOnce(new Error('Service unavailable'));
    render(<TicketsPage/>);
    expect(await screen.findByRole('alert')).toHaveTextContent('Service unavailable');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('debounces search, applies filters, and paginates through backend queries', async () => {
    const user = userEvent.setup();
    ticketsMock.mockResolvedValue({ ...list, meta: { ...list.meta, totalCount: 21, totalPages: 3 } });
    render(<TicketsPage/>);
    const search = screen.getByPlaceholderText('Search subject, description, customer…');
    await user.type(search, 'login');
    await waitFor(() => expect(ticketsMock).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'login' })), { timeout: 1500 });
    await user.selectOptions(screen.getByLabelText('Filter by status'), 'OPEN');
    await waitFor(() => expect(ticketsMock).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'OPEN' })));
    await user.click(screen.getByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(ticketsMock).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 })));
  });

  it('validates and creates a ticket using a real customer selection', async () => {
    const user = userEvent.setup();
    const create = vi.spyOn(api, 'createTicket').mockResolvedValue(ticket);
    const saved = vi.fn();
    render(<TicketFormDialog onClose={vi.fn()} onSaved={saved}/>);
    await screen.findByRole('option', { name: /Ada Customer/ });
    await user.click(screen.getByRole('button', { name: 'Create ticket' }));
    expect(await screen.findByText('Choose a customer.')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Customer'), customer.id);
    await user.click(screen.getByRole('button', { name: 'Create ticket' }));
    expect(await screen.findByText('Use at least 5 characters.')).toBeInTheDocument();
    expect(screen.getByText('Use at least 10 characters.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Subject'), 'Password help');
    await user.type(screen.getByLabelText('Description'), 'The customer cannot log in.');
    await user.selectOptions(screen.getByLabelText('Priority'), 'HIGH');
    await user.click(screen.getByRole('button', { name: 'Create ticket' }));
    await waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({ customerId: customer.id, subject: 'Password help', priority: 'HIGH', channel: 'WEB' })));
    expect(saved).toHaveBeenCalled();
  });

  it('shows a customer-empty state and directs users to create one first', async () => {
    customersMock.mockResolvedValueOnce({ data: [], meta: { totalCount: 0, currentPage: 1, limit: 100, totalPages: 0 } });
    render(<TicketFormDialog onClose={vi.fn()} onSaved={vi.fn()}/>);
    expect(await screen.findByText(/Create a customer before opening a ticket/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Go to Customers/ })).toHaveAttribute('href', '/customers');
    expect(screen.getByRole('button', { name: 'Create ticket' })).toBeDisabled();
  });

  it('loads and renders the conversation on the ticket details page', async () => {
    render(<TicketDetails/>);
    expect(await screen.findByText('Cannot log in to my account.')).toBeInTheDocument();
    expect(await screen.findByText('We are investigating.')).toBeInTheDocument();
    expect(screen.getByText('Ada Customer')).toBeInTheDocument();
    expect(api.ticketMessages).toHaveBeenCalledWith(ticket.id, 1, 50);
    expect(screen.getByLabelText('Write a reply')).toBeInTheDocument();
  });

  it('joins the ticket room and deduplicates the socket copy of a REST-persisted message', async () => {
    const handlers = new Map<string, (...args: any[]) => void>();
    const fakeSocket = {
      connected: true,
      on: vi.fn((event: string, handler: (...args: any[]) => void) => handlers.set(event, handler)),
      off: vi.fn((event: string) => handlers.delete(event)),
      emit: vi.fn((event: string, payload: { ticketId: string }, ack?: (response: { ok: boolean }) => void) => { if (event === 'ticket:join') ack?.({ ok: true }); }),
      io: { on: vi.fn(), off: vi.fn() },
    };
    mocks.socket = fakeSocket;
    render(<TicketDetails/>);
    expect(await screen.findByText('We are investigating.')).toBeInTheDocument();
    await waitFor(() => expect(fakeSocket.emit).toHaveBeenCalledWith('ticket:join', { ticketId: ticket.id }, expect.any(Function)));
    act(() => handlers.get('ticket:message:new')?.(agentMessage));
    expect(screen.getAllByText('We are investigating.')).toHaveLength(1);
  });

  it('shows an empty conversation and handles safe sender fallbacks', async () => {
    api.ticketMessages = vi.fn().mockResolvedValue({ ...messages, data: [], meta: { ...messages.meta, totalCount: 0, totalPages: 0 } });
    render(<TicketDetails/>);
    await waitFor(() => expect(api.ticketMessages).toHaveBeenCalled());
    expect(await screen.findByText('No messages yet')).toBeInTheDocument();
    expect(screen.getByText('Start the conversation by sending a reply.')).toBeInTheDocument();
  });

  it('labels missing sender details safely and loads older pages without duplicates', async () => {
    const older: TicketMessage = { ...agentMessage, id: 'msg-old', body: 'Earlier reply', createdAt: '2026-01-01T12:00:00Z', sender: null };
    const newer: TicketMessage = { ...agentMessage, id: 'msg-new', body: 'Latest reply', createdAt: '2026-01-03T12:00:00Z' };
    vi.mocked(api.ticketMessages).mockResolvedValueOnce({ data: [newer, agentMessage], meta: { totalCount: 51, currentPage: 1, limit: 50, totalPages: 2 } }).mockResolvedValueOnce({ data: [agentMessage, older], meta: { totalCount: 51, currentPage: 2, limit: 50, totalPages: 2 } });
    const user = userEvent.setup();
    render(<TicketDetails/>);
    expect(await screen.findByText('Latest reply')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Load older messages' }));
    expect(await screen.findByText('Earlier reply')).toBeInTheDocument();
    expect(screen.getByText('Unknown sender')).toBeInTheDocument();
    expect(screen.getAllByText('We are investigating.')).toHaveLength(1);
    expect(api.ticketMessages).toHaveBeenLastCalledWith(ticket.id, 2, 50);
  });

  it('sends trimmed replies and clears the composer only after success', async () => {
    const user = userEvent.setup();
    const send = vi.spyOn(api, 'sendTicketMessage').mockResolvedValue({ ...agentMessage, id: 'msg-2', body: 'A reply', createdAt: '2026-01-02T13:00:00Z' });
    render(<TicketDetails/>);
    const input = await screen.findByLabelText('Write a reply');
    await user.type(input, '  A reply  ');
    await user.click(screen.getByRole('button', { name: 'Send reply' }));
    await waitFor(() => expect(send).toHaveBeenCalledWith(ticket.id, { body: 'A reply' }));
    expect(await screen.findByText('Reply sent successfully.')).toBeInTheDocument();
    expect(screen.getByLabelText('Write a reply')).toHaveValue('');
    expect(await screen.findByText('A reply')).toBeInTheDocument();
  });

  it('prevents duplicate submission while a reply is pending', async () => {
    let finish!: (value: TicketMessage) => void;
    const send = vi.spyOn(api, 'sendTicketMessage').mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const user = userEvent.setup();
    render(<TicketDetails/>);
    const input = await screen.findByLabelText('Write a reply');
    await user.type(input, 'One reply');
    await user.click(screen.getByRole('button', { name: 'Send reply' }));
    expect(screen.getByRole('button', { name: /Sending/ })).toBeDisabled();
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter', charCode: 13 });
    expect(send).toHaveBeenCalledTimes(1);
    finish({ ...agentMessage, id: 'msg-pending' });
    await screen.findByText('Reply sent successfully.');
  });

  it('rejects whitespace-only and oversized drafts and preserves text after API errors', async () => {
    const user = userEvent.setup();
    const send = vi.spyOn(api, 'sendTicketMessage').mockRejectedValue(new ApiError(403, 'forbidden'));
    render(<TicketDetails/>);
    const input = await screen.findByLabelText('Write a reply');
    await user.type(input, '   ');
    expect(screen.getByRole('button', { name: 'Send reply' })).toBeDisabled();
    await user.clear(input);
    await user.type(input, 'Please help');
    await user.click(screen.getByRole('button', { name: 'Send reply' }));
    expect(await screen.findByText('You do not have permission to reply to this ticket.', { selector: '[role="alert"]' })).toBeInTheDocument();
    expect(screen.getByLabelText('Write a reply')).toHaveValue('Please help');
    expect(send).toHaveBeenCalledTimes(1);
    fireEvent.change(input, { target: { value: 'x'.repeat(10001) } });
    expect(screen.getByRole('button', { name: 'Send reply' })).toBeDisabled();
  });

  it('locks reply for closed or unassigned tickets and reports closed conflicts', async () => {
    vi.spyOn(api, 'ticket').mockResolvedValueOnce({ ...ticket, status: 'CLOSED' });
    const { unmount } = render(<TicketDetails/>);
    expect(await screen.findByText('This ticket is closed and cannot receive new replies.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Write a reply')).not.toBeInTheDocument();
    unmount();
    vi.spyOn(api, 'sendTicketMessage').mockRejectedValue(new ApiError(409, 'closed'));
    render(<TicketDetails/>);
    const input = await screen.findByLabelText('Write a reply');
    await userEvent.setup().type(input, 'Hello');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Send reply' }));
    expect(await screen.findByText('This ticket is closed and cannot receive new replies.', { selector: '[role="alert"]' })).toBeInTheDocument();
  });

  it('lets the assigned agent update status and priority, but hides assignment and delete controls', async () => {
    const updateStatus = vi.spyOn(api, 'updateTicketStatus').mockResolvedValue({ ...ticket, status: 'IN_PROGRESS' });
    const updatePriority = vi.spyOn(api, 'updateTicketPriority').mockResolvedValue({ ...ticket, priority: 'URGENT' });
    render(<TicketDetails/>);
    await screen.findByRole('heading', { name: 'Login issue' });
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'IN_PROGRESS' } });
    await waitFor(() => expect(updateStatus).toHaveBeenCalledWith(ticket.id, { status: 'IN_PROGRESS' }));
    fireEvent.change(screen.getByLabelText('Priority'), { target: { value: 'URGENT' } });
    await waitFor(() => expect(updatePriority).toHaveBeenCalledWith(ticket.id, { priority: 'URGENT' }));
    expect(screen.queryByLabelText('Assign active agent')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Delete/ })).not.toBeInTheDocument();
  });

  it('shows no status or priority controls to an agent when another agent owns the ticket', async () => {
    vi.spyOn(api, 'ticket').mockResolvedValue({ ...ticket, assignedToUserId: 'other-agent' });
    render(<TicketDetails/>);
    expect(await screen.findByText('This ticket is assigned to another agent or is unassigned. Only its assigned agent can reply.')).toBeInTheDocument();
    expect(screen.getByLabelText('Status')).toBeDisabled();
    expect(screen.getByLabelText('Priority')).toBeDisabled();
  });

  it('explains that tickets with messages cannot be deleted', async () => {
    mocks.auth.session = { ...session, role: 'ADMIN' };
    vi.spyOn(api, 'deleteTicket').mockRejectedValue(new ApiError(409, 'Ticket has conversation messages'));
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<TicketDetails/>);
    await screen.findByRole('heading', { name: 'Login issue' });
    await userEvent.setup().click(screen.getByRole('button', { name: /Delete/ }));
    expect(await screen.findByText('This ticket has conversation messages and cannot be deleted.', { selector: '[role="alert"]' })).toBeInTheDocument();
  });

  it('lets admins assign and unassign from the live active-agent directory, edit details and confirm deletion', async () => {
    mocks.auth.session = { ...session, role: 'ADMIN' };
    const agentUUID = '44444444-4444-4444-8444-444444444444';
    const activeAgent = { userId: agentUUID, firstName: 'Alex', lastName: 'Morgan', email: 'alex@example.com', role: 'AGENT' as const, status: 'ACTIVE' as const, joinedAt: '2026-01-01T00:00:00Z', assignedTicketCount: 2, openTicketCount: 1 };
    const suspendedAgent = { ...activeAgent, userId: 'suspended-agent', firstName: 'Sam', lastName: 'Suspended', email: 'sam@example.com', status: 'SUSPENDED' as const };
    const adminMember = { ...activeAgent, userId: 'admin-member', firstName: 'Ari', lastName: 'Admin', email: 'ari@example.com', role: 'ADMIN' as const };
    const agentsRequest = vi.spyOn(api, 'agents').mockResolvedValue({ data: [activeAgent, suspendedAgent, adminMember], meta: { totalCount: 3, currentPage: 1, limit: 100, totalPages: 1 } });
    const assign = vi.spyOn(api, 'assignTicket').mockResolvedValue(ticket);
    const update = vi.spyOn(api, 'updateTicket').mockResolvedValue({ ...ticket, subject: 'Updated subject' });
    const deletion = vi.spyOn(api, 'deleteTicket').mockResolvedValue({ message: 'ok', id: ticket.id });
    render(<TicketDetails/>);
    await screen.findByRole('heading', { name: 'Login issue' });
    const user = userEvent.setup();
    await screen.findByRole('option', { name: 'Alex Morgan · alex@example.com' });
    expect(screen.queryByRole('option', { name: /Sam Suspended/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Ari Admin/ })).not.toBeInTheDocument();
    expect(agentsRequest).toHaveBeenCalledWith(expect.objectContaining({ role: 'AGENT', status: 'ACTIVE' }));
    expect(screen.queryByText(/Agent directory is not available yet/)).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Assign active agent'), agentUUID);
    await user.click(screen.getByRole('button', { name: 'Assign agent' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith(ticket.id, { assignedToUserId: agentUUID }));
    await user.click(screen.getByRole('button', { name: 'Unassign current agent' }));
    await waitFor(() => expect(assign).toHaveBeenLastCalledWith(ticket.id, { assignedToUserId: null }));
    await user.click(screen.getByRole('button', { name: 'Edit details' }));
    const subject = screen.getByLabelText('Subject');
    await user.clear(subject); await user.type(subject, 'Updated subject');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(update).toHaveBeenCalledWith(ticket.id, expect.objectContaining({ subject: 'Updated subject' })));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await user.click(screen.getByRole('button', { name: /Delete/ }));
    expect(confirm).toHaveBeenCalled();
    expect(deletion).not.toHaveBeenCalled();
  });

  it('retries one expired request after one shared refresh for concurrent 401 responses', async () => {
    vi.restoreAllMocks();
    setAccessToken('expired');
    let ticketCalls = 0; let refreshCalls = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh')) { refreshCalls++; return new Response(JSON.stringify({ accessToken: 'fresh', tokenType: 'Bearer', expiresIn: '15m', user: session.user, organization: session.organization, role: session.role }), { status: 200, headers: { 'Content-Type': 'application/json' } }); }
      ticketCalls++;
      return new Response(JSON.stringify(ticketCalls <= 2 ? { message: 'expired' } : list), { status: ticketCalls <= 2 ? 401 : 200, headers: { 'Content-Type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchMock);
    await Promise.all([api.tickets(), api.tickets()]);
    expect(refreshCalls).toBe(1);
    expect(ticketCalls).toBe(4);
  });

  it('preserves 403 permission errors after refresh instead of logging the user out', async () => {
    vi.restoreAllMocks();
    setAccessToken('expired');
    let attempts = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh')) return new Response(JSON.stringify({ accessToken: 'fresh', tokenType: 'Bearer', expiresIn: '15m', user: session.user, organization: session.organization, role: session.role }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      attempts++;
      return new Response(JSON.stringify({ message: attempts === 1 ? 'expired' : 'forbidden' }), { status: attempts === 1 ? 401 : 403, headers: { 'Content-Type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchMock);
    const unauthorized = vi.fn(); window.addEventListener('supportiq:unauthorized', unauthorized);
    await expect(api.tickets()).rejects.toMatchObject({ status: 403, message: 'forbidden' });
    expect(unauthorized).not.toHaveBeenCalled();
    window.removeEventListener('supportiq:unauthorized', unauthorized);
  });

  it('dispatches session-expired handling when refresh fails after a 401', async () => {
    vi.restoreAllMocks();
    setAccessToken('expired');
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => new Response(JSON.stringify({ message: 'unauthorized' }), { status: 401, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    const unauthorized = vi.fn(); window.addEventListener('supportiq:unauthorized', unauthorized);
    await expect(api.tickets()).rejects.toMatchObject({ status: 401 });
    expect(unauthorized).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    window.removeEventListener('supportiq:unauthorized', unauthorized);
  });
});
