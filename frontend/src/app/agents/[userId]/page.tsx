'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, CheckCheck, Clock3, Headphones, LoaderCircle, RefreshCw, Ticket, UserRound, Users } from 'lucide-react';
import { AppShell } from '@/components/layout/app-shell';
import { useAuth } from '@/contexts/auth-context';
import { api, ApiError } from '@/lib/api';
import type { AgentDetails, AgentPerformance, AgentWorkload } from '@/types';

const statusLabels: Array<{ key: Exclude<keyof AgentWorkload, 'userId'>; label: string; color: string }> = [
  { key: 'openTickets', label: 'Open', color: '#4b78ed' },
  { key: 'inProgressTickets', label: 'In progress', color: '#8e7ae8' },
  { key: 'waitingForCustomerTickets', label: 'Waiting for customer', color: '#d99c3e' },
  { key: 'resolvedTickets', label: 'Resolved', color: '#32a57e' },
  { key: 'closedTickets', label: 'Closed', color: '#8290a4' },
];

export default function AgentDetailsPage() {
  const params = useParams<{ userId: string }>();
  const router = useRouter();
  const { session, loading: authLoading } = useAuth();
  const [member, setMember] = useState<AgentDetails | null>(null);
  const [workload, setWorkload] = useState<AgentWorkload | null>(null);
  const [performance, setPerformance] = useState<AgentPerformance | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const privileged = session?.role === 'OWNER' || session?.role === 'ADMIN';
  const load = useCallback(async () => {
    setBusy(true); setError('');
    try {
      const [details, ticketLoad, ticketPerformance] = await Promise.all([
        api.agent(params.userId), api.agentWorkload(params.userId), api.agentPerformance(params.userId),
      ]);
      setMember(details); setWorkload(ticketLoad); setPerformance(ticketPerformance);
    } catch (reason) {
      setMember(null); setWorkload(null); setPerformance(null);
      const status = reason instanceof ApiError ? reason.status : 0;
      setError(status === 403 ? 'You do not have permission to view this member.' : status === 404 ? 'This member could not be found in your organization.' : reason instanceof Error ? reason.message : 'Member details could not be loaded.');
    } finally { setBusy(false); }
  }, [params.userId]);
  useEffect(() => { if (!authLoading && !session) router.replace('/login'); else if (privileged) void load(); }, [authLoading, session, privileged, router, load]);

  if (authLoading || !session) return <div className="loading-screen">Loading your workspace…</div>;
  if (!privileged) return <AppShell title="Team member"><div className="error-box" role="alert">Team access is restricted to organization owners and admins.</div></AppShell>;
  const maxStatus = Math.max(1, ...statusLabels.map(({ key }) => workload?.[key] ?? 0));
  return <AppShell title="Team member">
    <div className="agent-detail-back"><Link href="/agents" className="back-link"><ArrowLeft size={15}/> Back to team</Link><button className="btn btn-outline" onClick={() => void load()} disabled={busy}><RefreshCw size={14} className={busy ? 'spin' : ''}/> Refresh</button></div>
    {error && <div className="error-box" role="alert">{error}<button className="text-button" onClick={() => void load()}>Retry</button></div>}
    {busy ? <div className="agent-detail-loading"><LoaderCircle size={20} className="spin"/> Loading member statistics…</div> : member && workload && performance && <>
      <section className="card agent-profile-card"><span className="agent-profile-avatar">{member.firstName.slice(0, 1)}{member.lastName.slice(0, 1)}</span><div className="agent-profile-main"><div className="eyebrow">TEAM MEMBER</div><h2>{member.firstName} {member.lastName}</h2><p>{member.email}</p></div><div className="agent-profile-badges"><span className={`role-badge role-${member.role.toLowerCase()}`}>{member.role}</span><span className={`membership-badge membership-${member.status.toLowerCase()}`}>{member.status === 'ACTIVE' ? 'Active' : 'Suspended'}</span></div><div className="agent-profile-joined"><span>Joined organization</span><b>{new Date(member.joinedAt).toLocaleDateString(undefined, { dateStyle: 'long' })}</b></div></section>
      <div className="agent-detail-section-title"><div><h2>Ticket workload</h2><p>Current tickets assigned in this organization.</p></div><Link className="small-action" href={`/tickets?assignedToUserId=${encodeURIComponent(member.userId)}`}>View assigned tickets</Link></div>
      <div className="kpi-grid agent-detail-kpis">
        <article className="card kpi-card"><div className="kpi-head">Assigned tickets<span className="kpi-icon"><Ticket size={16}/></span></div><div className="kpi-number">{workload.totalAssignedTickets}</div><div className="kpi-foot">Current assignments</div></article>
        <article className="card kpi-card"><div className="kpi-head">Open tickets<span className="kpi-icon"><Clock3 size={16}/></span></div><div className="kpi-number">{workload.openTickets}</div><div className="kpi-foot">Includes in progress and waiting</div></article>
        <article className="card kpi-card"><div className="kpi-head">In progress<span className="kpi-icon"><Headphones size={16}/></span></div><div className="kpi-number">{workload.inProgressTickets}</div><div className="kpi-foot">Current ticket status</div></article>
        <article className="card kpi-card"><div className="kpi-head">Completed<span className="kpi-icon"><CheckCheck size={16}/></span></div><div className="kpi-number">{workload.resolvedTickets + workload.closedTickets}</div><div className="kpi-foot">Resolved and closed assignments</div></article>
      </div>
      <div className="agent-detail-panels"><section className="card workload-card"><div className="agent-panel-heading"><div><h3>Status breakdown</h3><p>Current assigned ticket counts</p></div><Users size={17}/></div>{statusLabels.map(({ key, label, color }) => { const count = workload[key] as number; return <div className="workload-bar-row" key={key}><span>{label}</span><div className="workload-bar-track"><div style={{ width: `${(count / maxStatus) * 100}%`, background: color }}/></div><b>{count}</b></div>; })}<small className="calculation-note">Open tickets include OPEN, IN_PROGRESS, and WAITING_FOR_CUSTOMER statuses.</small></section>
        <section className="card performance-card"><div className="agent-panel-heading"><div><h3>Performance</h3><p>Based on the last {performance.period.days} days</p></div><CheckCheck size={17}/></div><div className="performance-value">{performance.completionRatePercent}%</div><b className="performance-label">Completion rate</b><p className="performance-count">{performance.completedTickets} completed of {performance.assignedTickets} tickets</p><div className="period-label">{new Date(performance.period.start).toLocaleDateString()} – {new Date(performance.period.end).toLocaleDateString()}</div><details className="calculation-details"><summary>How this is calculated</summary><p>{performance.calculation}</p></details></section></div>
    </>}
  </AppShell>;
}
