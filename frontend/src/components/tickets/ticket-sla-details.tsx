'use client';
import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock3, ShieldCheck } from 'lucide-react';
import { ApiError, api } from '@/lib/api';
import type { TicketSLA } from '@/types';

export function TicketSlaDetails({ ticketId }: { ticketId: string }) {
  const [sla, setSla] = useState<TicketSLA | null>(null); const [missing, setMissing] = useState(false); const [error, setError] = useState(''); const [now, setNow] = useState(Date.now());
  useEffect(() => { let active = true; api.ticketSla(ticketId).then((value) => { if (active) { setSla(value); setMissing(false); setError(''); } }).catch((reason) => { if (!active) return; if (reason instanceof ApiError && reason.status === 404) setMissing(true); else setError(reason instanceof Error ? reason.message : 'SLA information could not be loaded.'); }).catch(() => undefined); return () => { active = false; }; }, [ticketId]);
  useEffect(() => { const update = () => setNow(Date.now()); const timer = window.setInterval(update, 60_000); document.addEventListener('visibilitychange', update); return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', update); }; }, []);
  return <article className="card detail-card ticket-sla-card"><h3><ShieldCheck size={15}/> Service level agreement</h3>{missing ? <p className="sla-not-available">No SLA policy was assigned to this ticket.</p> : error ? <div className="error-box" role="alert">{error}<button className="text-button" onClick={() => { setError(''); api.ticketSla(ticketId).then(setSla).catch((reason) => setError(reason instanceof Error ? reason.message : 'SLA information could not be loaded.')); }}>Retry</button></div> : !sla ? <div className="sla-loading">Loading SLA details…</div> : <><p className="sla-policy-name">{sla.policy?.name ?? 'Assigned policy snapshot'}<span className="priority priority-medium">{sla.firstResponseMinutes} min response</span></p><SlaTarget label="First response" dueAt={sla.firstResponseDueAt} completedAt={sla.firstRespondedAt} breachedAt={sla.firstResponseBreachedAt} warningAt={sla.firstResponseWarningSentAt} now={now}/><SlaTarget label="Resolution" dueAt={sla.resolutionDueAt} completedAt={sla.resolvedAt} breachedAt={sla.resolutionBreachedAt} warningAt={sla.resolutionWarningSentAt} now={now}/><p className="sla-status-note">Deadline countdowns are estimates. Breaches are shown only after backend confirmation.</p></>}</article>;
}
function SlaTarget({ label, dueAt, completedAt, breachedAt, warningAt, now }: { label: string; dueAt: string; completedAt: string | null; breachedAt: string | null; warningAt: string | null; now: number }) {
  const due = new Date(dueAt).getTime(); const remaining = due - now;
  const state = breachedAt ? 'Breached' : completedAt ? 'Met' : warningAt || remaining < 60 * 60_000 ? 'Due soon' : 'On track';
  const className = state === 'Breached' ? 'sla-state-breach' : state === 'Met' ? 'sla-state-good' : state === 'Due soon' ? 'sla-state-warning' : 'sla-state-track';
  const display = completedAt ? `Completed ${formatDate(completedAt)}` : breachedAt ? `Breached ${formatDate(breachedAt)}` : remaining >= 0 ? `Due in ${formatDuration(remaining)}` : `Deadline passed ${formatDuration(-remaining)} ago · awaiting backend confirmation`;
  return <div className="ticket-sla-target"><div><b>{label}</b><small>{display}</small></div><span className={`sla-state ${className}`}>{state === 'Breached' && <AlertTriangle size={12}/ >}{state === 'Met' && <CheckCircle2 size={12}/ >}{state !== 'Breached' && state !== 'Met' && <Clock3 size={12}/ >}{state}</span></div>;
}
function formatDate(value: string) { return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)); }
function formatDuration(ms: number) { const minutes = Math.max(1, Math.ceil(ms / 60_000)); const days = Math.floor(minutes / 1440); const hours = Math.floor(minutes % 1440 / 60); const rest = minutes % 60; return [days && `${days}d`, hours && `${hours}h`, rest && `${rest}m`].filter(Boolean).join(' '); }
