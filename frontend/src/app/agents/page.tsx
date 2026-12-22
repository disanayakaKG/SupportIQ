'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronLeft, ChevronRight, Headphones, Plus, RefreshCw, Search, ShieldAlert, Users, UserRoundCheck, UserRoundX } from 'lucide-react';
import { AppShell } from '@/components/layout/app-shell';
import { InviteAgentDialog } from '@/components/agents/invite-agent-dialog';
import { useAuth } from '@/contexts/auth-context';
import { api, ApiError } from '@/lib/api';
import type { Agent, AgentListResponse, AgentQuery, MembershipStatus, OrganizationRole } from '@/types';

const label = (value: string) => value.toLowerCase().replaceAll('_', ' ').replace(/\b\w/g, (char) => char.toUpperCase());
const roleCanManage = (actor: OrganizationRole, target: OrganizationRole) => target !== 'OWNER' && (actor === 'OWNER' || (actor === 'ADMIN' && target === 'AGENT'));

export default function AgentsPage() {
  const { session, loading: authLoading } = useAuth();
  const router = useRouter();
  const [result, setResult] = useState<AgentListResponse | null>(null);
  const [stats, setStats] = useState<{ totalMembers: number | null; activeAgents: number | null; suspendedMembers: number | null }>({ totalMembers: null, activeAgents: null, suspendedMembers: null });
  const [query, setQuery] = useState<AgentQuery>({ page: 1, limit: 10, sortBy: 'joinedAt', sortOrder: 'desc' });
  const [searchInput, setSearchInput] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [inviteOpen, setInviteOpen] = useState(false);
  const [actingId, setActingId] = useState('');
  const [statsReady, setStatsReady] = useState(false);
  const privileged = session?.role === 'OWNER' || session?.role === 'ADMIN';
  const members = result?.data ?? [];

  const load = useCallback(async (params = query) => {
    setBusy(true); setError('');
    try {
      const data = await api.agents(params);
      setResult(data);
    } catch (reason) {
      setError(reason instanceof ApiError && reason.status === 403 ? 'You do not have permission to view organization members.' : reason instanceof Error ? reason.message : 'The team could not be loaded. Please try again.');
    } finally { setBusy(false); }
  }, [query]);

  const loadStats = useCallback(async () => {
    setStatsReady(false);
    try {
      const [total, active, suspended] = await Promise.all([
        api.agents({ page: 1, limit: 1 }),
        api.agents({ page: 1, limit: 1, role: 'AGENT', status: 'ACTIVE' }),
        api.agents({ page: 1, limit: 1, status: 'SUSPENDED' }),
      ]);
      setStats({ totalMembers: total.meta.totalCount, activeAgents: active.meta.totalCount, suspendedMembers: suspended.meta.totalCount });
    } catch { setStats({ totalMembers: null, activeAgents: null, suspendedMembers: null }); }
    finally { setStatsReady(true); }
  }, []);

  useEffect(() => { if (!authLoading && !session) router.replace('/login'); }, [authLoading, session, router]);
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery((current) => ({ ...current, page: 1, search: searchInput.trim() || undefined })), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);
  useEffect(() => { if (session && privileged) void load(query); }, [session, privileged, query, load]);
  useEffect(() => { if (session && privileged) void loadStats(); }, [session, privileged, loadStats]);

  const reload = () => { void load(); void loadStats(); };
  const setFilter = (key: 'role' | 'status' | 'sortBy' | 'sortOrder', value: string) => setQuery((current) => ({ ...current, page: 1, [key]: value || undefined }));
  const perform = async (member: Agent, action: () => Promise<unknown>, success: string) => {
    setActingId(member.userId); setError(''); setNotice('');
    try { await action(); setNotice(success); await Promise.all([load(), loadStats()]); }
    catch (reason) {
      const status = reason instanceof ApiError ? reason.status : 0;
      setError(status === 403 ? 'You do not have permission to make this change.' : status === 404 ? 'This member is no longer in your organization.' : status === 409 ? `${reason instanceof Error ? reason.message : 'The membership changed.'} Refresh the team and try again.` : reason instanceof Error ? reason.message : 'The change could not be completed.');
    } finally { setActingId(''); }
  };
  const changeRole = (member: Agent, role: 'ADMIN' | 'AGENT') => {
    if (role === member.role || !window.confirm(`Change ${member.firstName} ${member.lastName} to ${label(role)}? Their access to this organization will change.`)) return;
    void perform(member, () => api.updateAgentRole(member.userId, { role }), 'Member role updated.');
  };
  const changeStatus = (member: Agent) => {
    const next: MembershipStatus = member.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
    const message = next === 'SUSPENDED'
      ? `Suspend ${member.firstName} ${member.lastName} in this organization? Their organization access and active sessions will be revoked.`
      : `Reactivate ${member.firstName} ${member.lastName} in this organization?`;
    if (!window.confirm(message)) return;
    void perform(member, () => api.updateAgentStatus(member.userId, { status: next }), next === 'SUSPENDED' ? 'Member suspended in this organization.' : 'Member reactivated.');
  };
  const removeMember = (member: Agent) => {
    if (!window.confirm(`Remove ${member.firstName} ${member.lastName} from this organization? Their account, tickets, and conversation history will remain; current ticket assignments may be removed.`)) return;
    void perform(member, () => api.removeAgent(member.userId), 'Member removed from this organization.');
  };

  if (authLoading || !session) return <div className="loading-screen">Loading your workspace…</div>;
  if (!privileged) return <AppShell title="Team"><section className="card agent-denied"><ShieldAlert size={28}/><h2>Team access is restricted</h2><p>Only organization owners and admins can view team management.</p><button className="btn btn-outline" onClick={() => router.replace('/dashboard')}>Return to overview</button></section></AppShell>;

  const total = result?.meta.totalCount;
  const start = total ? (result!.meta.currentPage - 1) * result!.meta.limit + 1 : 0;
  const end = total ? Math.min(result!.meta.currentPage * result!.meta.limit, total) : 0;
  return <AppShell title="Team management">
    <div className="page-heading agent-page-heading"><div><div className="eyebrow">ORGANIZATION TEAM</div><h2 className="section-title" style={{ fontSize: 19 }}>Your support team</h2><div className="section-sub">Manage organization access, roles, and agent workload.</div></div><div className="agent-head-actions"><button className="btn btn-outline" onClick={reload} disabled={busy}><RefreshCw size={14} className={busy ? 'spin' : ''}/> Refresh</button>{session.role !== 'AGENT' && <button className="btn" onClick={() => setInviteOpen(true)}><Plus size={15}/> Invite member</button>}</div></div>
    {notice && <div className="notice" role="status">{notice}<button onClick={() => setNotice('')} aria-label="Dismiss notification">×</button></div>}
    <div className="kpi-grid agent-kpis">
      <article className="card kpi-card"><div className="kpi-head">Total team members<span className="kpi-icon"><Users size={16}/></span></div><div className="kpi-number">{statsReady ? stats.totalMembers ?? '—' : '—'}</div><div className="kpi-foot">Organization members</div></article>
      <article className="card kpi-card"><div className="kpi-head">Active agents<span className="kpi-icon"><UserRoundCheck size={16}/></span></div><div className="kpi-number">{statsReady ? stats.activeAgents ?? '—' : '—'}</div><div className="kpi-foot">Active AGENT memberships</div></article>
      <article className="card kpi-card"><div className="kpi-head">Suspended members<span className="kpi-icon"><UserRoundX size={16}/></span></div><div className="kpi-number">{statsReady ? stats.suspendedMembers ?? '—' : '—'}</div><div className="kpi-foot">In this organization</div></article>
      <article className="card kpi-card"><div className="kpi-head">Agents with assigned tickets<span className="kpi-icon"><Headphones size={16}/></span></div><div className="kpi-number">—</div><div className="kpi-foot">Unavailable in team-wide API data</div></article>
    </div>
    {error && <div className="error-box agent-error" role="alert">{error}<button className="text-button" onClick={reload}>Retry</button></div>}
    <section className="card agent-directory">
      <div className="agent-directory-head"><div><h2>Team directory</h2><p>Members and their current organization access.</p></div></div>
      <div className="agent-toolbar"><label className="field agent-search"><Search size={15}/><input aria-label="Search team members" placeholder="Search name or email" value={searchInput} onChange={(event) => setSearchInput(event.target.value)}/></label><select className="field" aria-label="Filter by role" value={query.role ?? ''} onChange={(event) => setFilter('role', event.target.value)}><option value="">All roles</option><option value="OWNER">Owner</option><option value="ADMIN">Admin</option><option value="AGENT">Agent</option></select><select className="field" aria-label="Filter by membership status" value={query.status ?? ''} onChange={(event) => setFilter('status', event.target.value)}><option value="">All membership statuses</option><option value="ACTIVE">Active</option><option value="SUSPENDED">Suspended</option></select><select className="field" aria-label="Sort team members" value={`${query.sortBy ?? 'joinedAt'}:${query.sortOrder ?? 'desc'}`} onChange={(event) => { const [sortBy, sortOrder] = event.target.value.split(':'); setQuery((current) => ({ ...current, page: 1, sortBy: sortBy as AgentQuery['sortBy'], sortOrder: sortOrder as AgentQuery['sortOrder'] })); }}><option value="joinedAt:desc">Recently joined</option><option value="joinedAt:asc">Oldest joined</option><option value="firstName:asc">Name A–Z</option><option value="email:asc">Email A–Z</option><option value="role:asc">Role</option></select><select className="field" aria-label="Members per page" value={query.limit ?? 10} onChange={(event) => setQuery((current) => ({ ...current, page: 1, limit: Number(event.target.value) }))}><option value={10}>10 per page</option><option value={20}>20 per page</option><option value={50}>50 per page</option><option value={100}>100 per page</option></select></div>
      <div className="table-wrap agent-table-wrap"><table className="agent-table"><thead><tr><th>TEAM MEMBER</th><th>ROLE</th><th>MEMBERSHIP</th><th>JOINED</th><th>ASSIGNED</th><th>OPEN</th><th>ACTIONS</th></tr></thead><tbody>
        {busy ? Array.from({ length: 5 }, (_, index) => <tr className="skeleton-row" key={index}><td colSpan={7}><span/></td></tr>) : !error && members.map((member) => {
          const canManage = roleCanManage(session.role as OrganizationRole, member.role);
          const isOwner = session.role === 'OWNER';
          return <tr key={member.userId}>
            <td><Link className="agent-identity" href={`/agents/${encodeURIComponent(member.userId)}`}><span className="agent-initials">{member.firstName.slice(0, 1)}{member.lastName.slice(0, 1)}</span><span><b>{member.firstName} {member.lastName}</b><small>{member.email}</small></span></Link></td>
            <td>{isOwner && canManage ? <select aria-label={`Change ${member.firstName} ${member.lastName} role`} className="agent-role-select" value={member.role} disabled={actingId === member.userId} onChange={(event) => changeRole(member, event.target.value as 'ADMIN' | 'AGENT')}><option value="AGENT">Agent</option><option value="ADMIN">Admin</option></select> : <span className={`role-badge role-${member.role.toLowerCase()}`}>{label(member.role)}</span>}</td>
            <td><span className={`membership-badge membership-${member.status.toLowerCase()}`}>{member.status === 'ACTIVE' ? 'Active' : 'Suspended'}</span></td>
            <td>{new Date(member.joinedAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}</td><td>{member.assignedTicketCount}</td><td>{member.openTicketCount}</td>
            <td><div className="action-buttons"><Link className="small-action" href={`/agents/${encodeURIComponent(member.userId)}`}>Details</Link>{canManage && <><button className="small-action" disabled={actingId === member.userId} onClick={() => changeStatus(member)}>{actingId === member.userId ? 'Saving…' : member.status === 'ACTIVE' ? 'Suspend' : 'Reactivate'}</button><button className="small-action danger" disabled={actingId === member.userId} onClick={() => removeMember(member)}>Remove</button></>}</div></td>
          </tr>;
        })}
      </tbody></table>
      {!busy && !error && members.length === 0 && <div className="empty agent-empty"><span className="empty-icon"><Users size={19}/></span><h3>{query.search || query.role || query.status ? 'No members match these filters' : 'No team members found'}</h3><p>{query.search || query.role || query.status ? 'Clear a filter or try a different search.' : 'Invite a teammate to start building your support team.'}</p>{!query.search && !query.role && !query.status && <button className="btn" onClick={() => setInviteOpen(true)}><Plus size={15}/> Invite member</button>}</div>}
      </div>
      <div className="table-footer agent-footer"><span>{busy ? 'Loading team…' : error ? 'Team directory could not be loaded' : `${start}–${end} of ${total ?? 0} members`}</span><div className="pager"><button aria-label="Previous page" disabled={busy || (result?.meta.currentPage ?? 1) <= 1} onClick={() => setQuery((current) => ({ ...current, page: Math.max(1, (current.page ?? 1) - 1) }))}><ChevronLeft size={14}/></button><span>Page {result?.meta.currentPage ?? 1}{result?.meta.totalPages ? ` of ${result.meta.totalPages}` : ''}</span><button aria-label="Next page" disabled={busy || (result?.meta.currentPage ?? 1) >= (result?.meta.totalPages ?? 0)} onClick={() => setQuery((current) => ({ ...current, page: (current.page ?? 1) + 1 }))}><ChevronRight size={14}/></button></div></div>
    </section>
    {inviteOpen && <InviteAgentDialog actorRole={session.role as OrganizationRole} onClose={() => setInviteOpen(false)} onInvited={reload}/>}
  </AppShell>;
}
