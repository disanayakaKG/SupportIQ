'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import type { Ticket } from '@/types';

const human = (value: string) => value.toLowerCase().replaceAll('_', ' ').replace(/\b\w/g, (char) => char.toUpperCase());
export function RecentTickets() {
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    api.tickets({ page: 1, limit: 5, sortBy: 'createdAt', sortOrder: 'desc' })
      .then((response) => { if (active) setTickets(response.data); })
      .catch((reason: unknown) => { if (active) setError(reason instanceof ApiError ? reason.message : 'Recent tickets could not be loaded.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  return <section className="card table-card"><div className="table-header"><div><h2>Recent tickets</h2><p>Latest tickets from your workspace · live data</p></div><Link className="btn btn-outline" href="/tickets">View all tickets →</Link></div>
    {error && <div className="error-box" role="alert">{error}</div>}
    <div className="table-wrap"><table><thead><tr>{['TICKET','SUBJECT','CUSTOMER','PRIORITY','STATUS','ASSIGNED AGENT','CREATED'].map((heading) => <th key={heading}>{heading}</th>)}</tr></thead><tbody>
    {loading ? Array.from({ length: 3 }, (_, index) => <tr className="skeleton-row" key={index}><td colSpan={7}><span/></td></tr>) : !error && tickets.map((ticket) => <tr key={ticket.id}><td><Link className="ticket-id" href={`/tickets/${ticket.id}`}>#{ticket.id.toUpperCase()}</Link></td><td><Link className="subject ticket-link" href={`/tickets/${ticket.id}`}>{ticket.subject}</Link></td><td>{ticket.customer.name}</td><td><span className={`priority priority-${ticket.priority.toLowerCase()}`}>{human(ticket.priority)}</span></td><td><span className={`status status-${ticket.status.toLowerCase().replaceAll('_', '-')}`}>{human(ticket.status)}</span></td><td>{ticket.assignedTo ? `${ticket.assignedTo.firstName} ${ticket.assignedTo.lastName}` : 'Unassigned'}</td><td>{new Date(ticket.createdAt).toLocaleDateString()}</td></tr>)}
    </tbody></table>{!loading && !error && tickets.length === 0 && <div className="empty small-empty"><h3>No tickets yet</h3><p>Create a ticket to see recent activity here.</p></div>}</div>
    <div className="table-footer"><span>{loading ? 'Loading recent tickets…' : error ? 'Live ticket data unavailable' : `${tickets.length} most recent ticket${tickets.length === 1 ? '' : 's'}`}</span><span>Live ticket records</span></div>
  </section>;
}
