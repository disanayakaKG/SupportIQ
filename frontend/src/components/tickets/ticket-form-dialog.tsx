'use client';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { X } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import type { Customer, Ticket, TicketChannel, TicketPriority } from '@/types';

const schema = z.object({
  customerId: z.string().uuid('Choose a customer.'),
  subject: z.string().trim().min(5, 'Use at least 5 characters.').max(200, 'Subject must be 200 characters or fewer.'),
  description: z.string().trim().min(10, 'Use at least 10 characters.'),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']),
  channel: z.enum(['WEB', 'EMAIL', 'CHAT', 'API']),
});
type FormValues = z.infer<typeof schema>;

export function TicketFormDialog({ onClose, onSaved, ticket }: { onClose: () => void; onSaved: () => void; ticket?: Ticket }) {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customerLoading, setCustomerLoading] = useState(true);
  const [customerError, setCustomerError] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [saving, setSaving] = useState(false);
  const { register, handleSubmit, formState: { errors } } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: ticket ? { customerId: ticket.customerId, subject: ticket.subject, description: ticket.description, priority: ticket.priority, channel: ticket.channel } : { customerId: '', subject: '', description: '', priority: 'MEDIUM', channel: 'WEB' },
  });

  useEffect(() => {
    let live = true;
    api.customers('page=1&limit=100&sortBy=name&sortOrder=asc').then((response) => { if (live) setCustomers(response.data); })
      .catch((error: unknown) => { if (live) setCustomerError(error instanceof ApiError ? error.message : 'Could not load customers.'); })
      .finally(() => { if (live) setCustomerLoading(false); });
    return () => { live = false; };
  }, []);

  const submit = handleSubmit(async (values) => {
    setSaving(true); setSubmitError('');
    try {
      if (ticket) await api.updateTicket(ticket.id, { subject: values.subject, description: values.description, channel: values.channel as TicketChannel });
      else await api.createTicket({ customerId: values.customerId, subject: values.subject, description: values.description, priority: values.priority as TicketPriority, channel: values.channel as TicketChannel });
      onSaved(); onClose();
    } catch (error) { setSubmitError(error instanceof Error ? error.message : 'Could not save the ticket.'); }
    finally { setSaving(false); }
  });

  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><form className="modal-card ticket-form" onSubmit={submit} noValidate><div className="modal-title"><div><h2>{ticket ? 'Edit ticket' : 'Create ticket'}</h2><p>{ticket ? 'Update the ticket details.' : 'Create a support ticket for a customer.'}</p></div><button type="button" className="icon-btn" onClick={onClose} aria-label="Close dialog"><X size={18}/></button></div>
    {!ticket && <><label htmlFor="ticket-customer">Customer</label><select className="field" id="ticket-customer" {...register('customerId')} disabled={customerLoading || customers.length === 0}><option value="">{customerLoading ? 'Loading customers…' : customers.length ? 'Select a customer' : 'No customers available'}</option>{customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name} · {customer.email}</option>)}</select>{errors.customerId && <small className="field-error">{errors.customerId.message}</small>}{customerError && <div className="error-box">{customerError}<button type="button" className="text-button" onClick={() => { setCustomerLoading(true); setCustomerError(''); api.customers('page=1&limit=100&sortBy=name&sortOrder=asc').then((response) => setCustomers(response.data)).catch((error: unknown) => setCustomerError(error instanceof ApiError ? error.message : 'Could not load customers.')).finally(() => setCustomerLoading(false)); }}>Retry</button></div>}{!customerLoading && !customerError && customers.length === 0 && <div className="inline-info">Create a customer before opening a ticket. <a href="/customers">Go to Customers →</a></div>}</>}
    <label htmlFor="ticket-subject">Subject</label><input className="field" id="ticket-subject" maxLength={200} placeholder="Briefly describe the issue" {...register('subject')}/><div className="form-meta"><small className="field-error">{errors.subject?.message}</small><small>Up to 200 characters</small></div>
    <label htmlFor="ticket-description">Description</label><textarea className="field textarea" id="ticket-description" rows={5} placeholder="Include the details the support team needs…" {...register('description')}/><small className="field-error">{errors.description?.message}</small>
    <div className="form-columns"><div><label htmlFor="ticket-priority">Priority</label><select className="field" id="ticket-priority" {...register('priority')}><option value="LOW">Low</option><option value="MEDIUM">Medium</option><option value="HIGH">High</option><option value="URGENT">Urgent</option></select></div><div><label htmlFor="ticket-channel">Channel</label><select className="field" id="ticket-channel" {...register('channel')}><option value="WEB">Web</option><option value="EMAIL">Email</option><option value="CHAT">Chat</option><option value="API">API</option></select></div></div>
    {submitError && <div className="error-box" role="alert">{submitError}</div>}<div className="modal-actions"><button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button><button className="btn" disabled={saving || customerLoading || (!ticket && customers.length === 0)}>{saving ? 'Saving…' : ticket ? 'Save changes' : 'Create ticket'}</button></div>
  </form></div>;
}
