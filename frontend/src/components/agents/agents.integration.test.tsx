import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AgentsPage from '@/app/agents/page';
import AgentDetailsPage from '@/app/agents/[userId]/page';
import AcceptInvitationPage from '@/app/invite/accept/page';
import { api, ApiError } from '@/lib/api';
import type { Agent, AgentPerformance, AgentWorkload, Session } from '@/types';

const mocks = vi.hoisted(() => ({
  auth: { session: null as Session | null, loading: false },
  router: { push: vi.fn(), replace: vi.fn() },
  params: { userId: 'agent-1' },
  search: 'secret-token-from-url',
}));
vi.mock('@/contexts/auth-context', () => ({ useAuth: () => mocks.auth }));
vi.mock('next/navigation', () => ({
  useRouter: () => mocks.router,
  useParams: () => mocks.params,
  useSearchParams: () => ({ get: (key: string) => key === 'token' ? mocks.search : null }),
}));
vi.mock('@/components/layout/app-shell', () => ({ AppShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

const session: Session = { accessToken: 'memory-token', user: { id: 'owner-1', email: 'owner@example.com', firstName: 'Olivia', lastName: 'Owner' }, organization: { id: 'org-1', name: 'SupportIQ', slug: 'supportiq' }, role: 'OWNER' };
const agent: Agent = { userId: 'agent-1', firstName: 'Alex', lastName: 'Morgan', email: 'alex@example.com', role: 'AGENT', status: 'ACTIVE', joinedAt: '2026-01-01T00:00:00Z', assignedTicketCount: 4, openTicketCount: 2 };
const list = { data: [agent], meta: { totalCount: 1, currentPage: 1, limit: 10, totalPages: 1 } };
const workload: AgentWorkload = { userId: agent.userId, totalAssignedTickets: 4, openTickets: 2, inProgressTickets: 1, waitingForCustomerTickets: 1, resolvedTickets: 1, closedTickets: 1 };
const performance: AgentPerformance = { userId: agent.userId, period: { start: '2026-01-01T00:00:00Z', end: '2026-04-01T00:00:00Z', days: 90 }, assignedTickets: 5, completedTickets: 2, completionRatePercent: 40, currentStatusCounts: { OPEN: 2, RESOLVED: 2, CLOSED: 1 }, calculation: 'Current assigned tickets created in the last 90 days; resolved and closed count as completed.' };

describe('agent management frontend integration', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mocks.auth.session = session; mocks.auth.loading = false; mocks.params.userId = agent.userId; mocks.search = 'secret-token-from-url';
    mocks.router.push.mockReset(); mocks.router.replace.mockReset();
    vi.spyOn(api, 'agents').mockImplementation(async (query = {}) => ({
      ...list,
      data: query.search && !'Alex Morgan alex@example.com'.toLowerCase().includes(query.search.toLowerCase()) ? [] : list.data,
      meta: { ...list.meta, totalCount: query.status === 'SUSPENDED' ? 0 : query.page && query.page > 1 ? 21 : 1, currentPage: query.page ?? 1, limit: query.limit ?? 10, totalPages: query.page && query.page > 1 ? 3 : 1 },
    }));
    vi.spyOn(api, 'agent').mockResolvedValue(agent);
    vi.spyOn(api, 'agentWorkload').mockResolvedValue(workload);
    vi.spyOn(api, 'agentPerformance').mockResolvedValue(performance);
    window.history.replaceState(null, '', '/agents');
  });

  it('renders live members, membership counts, and backend ticket counts', async () => {
    render(<AgentsPage/>);
    expect(await screen.findByText('Alex Morgan')).toBeInTheDocument();
    expect(screen.getByText('alex@example.com')).toBeInTheDocument();
    expect(screen.getByText('Active', { selector: '.membership-badge' })).toBeInTheDocument();
    expect(screen.getByText('4', { selector: 'td' })).toBeInTheDocument();
    expect(screen.getByText('Total team members')).toBeInTheDocument();
    expect(screen.queryByText('Alex Morgan', { selector: 'h3' })).not.toBeInTheDocument();
    expect(api.agents).toHaveBeenCalledWith(expect.objectContaining({ role: 'AGENT', status: 'ACTIVE', limit: 1 }));
  });

  it('debounces search, filters by role and status, sorts, and paginates against the API', async () => {
    const user = userEvent.setup();
    const request = vi.mocked(api.agents);
    request.mockResolvedValue({ ...list, meta: { ...list.meta, totalCount: 21, totalPages: 3 } });
    render(<AgentsPage/>);
    await screen.findByText('Alex Morgan');
    await user.type(screen.getByRole('textbox', { name: 'Search team members' }), 'alex');
    await waitFor(() => expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'alex', page: 1 })), { timeout: 1200 });
    await user.selectOptions(screen.getByLabelText('Filter by role'), 'AGENT');
    await waitFor(() => expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ role: 'AGENT' })));
    await user.selectOptions(screen.getByLabelText('Filter by membership status'), 'ACTIVE');
    await waitFor(() => expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'ACTIVE' })));
    await user.selectOptions(screen.getByLabelText('Sort team members'), 'firstName:asc');
    await waitFor(() => expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ sortBy: 'firstName', sortOrder: 'asc' })));
    await user.click(screen.getByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 })));
  });

  it('shows an empty state and a retry action on an API failure', async () => {
    vi.mocked(api.agents).mockRejectedValueOnce(new Error('Team service unavailable'));
    render(<AgentsPage/>);
    expect(await screen.findByRole('alert')).toHaveTextContent('Team service unavailable');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('limits admin invitations to agents and validates the invite form', async () => {
    mocks.auth.session = { ...session, role: 'ADMIN' };
    const user = userEvent.setup();
    const invite = vi.spyOn(api, 'inviteAgent');
    render(<AgentsPage/>);
    await screen.findByText('Alex Morgan');
    await user.click(screen.getByRole('button', { name: 'Invite member' }));
    const inviteDialog = screen.getByRole('dialog');
    expect(within(inviteDialog).getByRole('option', { name: 'Agent' })).toBeInTheDocument();
    expect(within(inviteDialog).queryByRole('option', { name: 'Admin' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Create invitation' }));
    expect(await screen.findByText('Enter a first name.')).toBeInTheDocument();
    expect(screen.getByText('Enter a valid email address.')).toBeInTheDocument();
    expect(invite).not.toHaveBeenCalled();
  });

  it('creates an invitation, displays a development link, copies it, and can revoke it', async () => {
    const invitation = { invitation: { id: 'inv-1', email: 'new@example.com', role: 'AGENT' as const, createdAt: '2026-02-01T00:00:00Z', expiresAt: '2026-02-08T00:00:00Z' }, delivery: { mode: 'development' as const, invitationUrl: 'http://localhost:3001/invite/accept?token=temporary-token', token: 'temporary-token' } };
    vi.spyOn(api, 'inviteAgent').mockResolvedValue(invitation);
    const revoke = vi.spyOn(api, 'revokeInvitation').mockResolvedValue({ id: 'inv-1', message: 'Invitation revoked successfully' });
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    render(<AgentsPage/>);
    await screen.findByText('Alex Morgan');
    await user.click(screen.getByRole('button', { name: 'Invite member' }));
    await user.type(screen.getByLabelText('First name'), 'New');
    await user.type(screen.getByLabelText('Last name'), 'Agent');
    await user.type(screen.getByLabelText('Email'), 'new@example.com');
    await user.click(screen.getByRole('button', { name: 'Create invitation' }));
    expect(await screen.findByText('Development invitation link created')).toBeInTheDocument();
    expect(screen.getByLabelText('Development invitation link')).toHaveValue(invitation.delivery.invitationUrl);
    await user.click(screen.getByRole('button', { name: 'Copy link' }));
    expect(writeText).toHaveBeenCalledWith(invitation.delivery.invitationUrl);
    await user.click(screen.getByRole('button', { name: 'Revoke invitation' }));
    await waitFor(() => expect(revoke).toHaveBeenCalledWith('inv-1'));
  });

  it('explains production email delivery is not configured without pretending an invite was sent', async () => {
    vi.spyOn(api, 'inviteAgent').mockRejectedValue(new ApiError(503, 'Agent invitation delivery is not configured'));
    const user = userEvent.setup();
    render(<AgentsPage/>);
    await screen.findByText('Alex Morgan');
    await user.click(screen.getByRole('button', { name: 'Invite member' }));
    await user.type(screen.getByLabelText('First name'), 'New');
    await user.type(screen.getByLabelText('Last name'), 'Agent');
    await user.type(screen.getByLabelText('Email'), 'new@example.com');
    await user.click(screen.getByRole('button', { name: 'Create invitation' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Email invitation delivery is not configured yet');
    expect(screen.queryByText('Development invitation link created')).not.toBeInTheDocument();
  });

  it('hides team management from agents and denies direct page access', async () => {
    mocks.auth.session = { ...session, role: 'AGENT' };
    render(<AgentsPage/>);
    expect(await screen.findByText('Team access is restricted')).toBeInTheDocument();
    expect(api.agents).not.toHaveBeenCalled();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Return to overview' }));
    expect(mocks.router.replace).toHaveBeenCalledWith('/dashboard');
  });

  it('lets admins suspend or remove agents but hides role escalation controls', async () => {
    mocks.auth.session = { ...session, role: 'ADMIN' };
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const updateStatus = vi.spyOn(api, 'updateAgentStatus').mockResolvedValue({ ...agent, status: 'SUSPENDED' });
    const removeAgent = vi.spyOn(api, 'removeAgent').mockResolvedValue({ message: 'removed', userId: agent.userId, email: agent.email, unassignedTicketCount: 2 });
    const user = userEvent.setup();
    render(<AgentsPage/>);
    await screen.findByText('Alex Morgan');
    expect(screen.queryByLabelText('Change Alex Morgan role')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Suspend' }));
    await waitFor(() => expect(updateStatus).toHaveBeenCalledWith(agent.userId, { status: 'SUSPENDED' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Member suspended in this organization.');
    await user.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(removeAgent).toHaveBeenCalledWith(agent.userId));
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('account, tickets, and conversation history will remain'));
  });

  it('renders backend workload and performance values on member details', async () => {
    render(<AgentDetailsPage/>);
    expect(await screen.findByRole('heading', { name: 'Alex Morgan' })).toBeInTheDocument();
    expect(screen.getByText('4', { selector: '.kpi-number' })).toBeInTheDocument();
    expect(screen.getByText('40%')).toBeInTheDocument();
    expect(screen.getByText(performance.calculation)).toBeInTheDocument();
    expect(api.agentWorkload).toHaveBeenCalledWith(agent.userId);
    expect(api.agentPerformance).toHaveBeenCalledWith(agent.userId);
  });

  it('accepts an invitation using the URL token without keeping it in the address bar', async () => {
    const accept = vi.spyOn(api, 'acceptInvitation').mockResolvedValue({ message: 'Invitation accepted successfully', email: 'new@example.com', organizationId: 'org-1', role: 'AGENT', joinedAt: '2026-02-02T00:00:00Z', createdAccount: true });
    const user = userEvent.setup();
    render(<AcceptInvitationPage/>);
    const password = await screen.findByLabelText(/Password/);
    await user.type(password, 'NewPassword123');
    await user.click(screen.getByRole('button', { name: 'Accept invitation' }));
    await waitFor(() => expect(accept).toHaveBeenCalledWith({ token: 'secret-token-from-url', password: 'NewPassword123' }));
    expect(await screen.findByText('Welcome to the team')).toBeInTheDocument();
    expect(window.location.search).toBe('');
    expect(mocks.router.replace).not.toHaveBeenCalledWith(expect.stringContaining('secret-token'));
  });

  it('shows invalid/expired invitation errors and accepts existing accounts without a password', async () => {
    vi.spyOn(api, 'acceptInvitation').mockRejectedValue(new ApiError(401, 'invalid'));
    const user = userEvent.setup();
    render(<AcceptInvitationPage/>);
    await user.click(await screen.findByRole('button', { name: 'Accept invitation' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('invalid, expired, or has already been used');
    expect(api.acceptInvitation).toHaveBeenCalledWith({ token: 'secret-token-from-url' });
  });
});
