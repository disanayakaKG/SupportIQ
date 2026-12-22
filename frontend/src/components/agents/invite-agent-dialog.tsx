'use client';

import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Check, Copy, LoaderCircle, X } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import type { InviteAgentResponse, OrganizationRole } from '@/types';

const schema = z.object({
  firstName: z.string().trim().min(1, 'Enter a first name.').max(100, 'First name must be 100 characters or fewer.'),
  lastName: z.string().trim().min(1, 'Enter a last name.').max(100, 'Last name must be 100 characters or fewer.'),
  email: z.string().trim().email('Enter a valid email address.').max(254),
  role: z.enum(['ADMIN', 'AGENT']),
});
type Values = z.infer<typeof schema>;

export function InviteAgentDialog({ actorRole, onClose, onInvited }: { actorRole: OrganizationRole; onClose: () => void; onInvited: () => void }) {
  const [result, setResult] = useState<InviteAgentResponse | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<Values>({
    resolver: zodResolver(schema), defaultValues: { firstName: '', lastName: '', email: '', role: 'AGENT' },
  });
  const submit = handleSubmit(async (values) => {
    setError('');
    try {
      const invitation = await api.inviteAgent(values);
      setResult(invitation);
      onInvited();
    } catch (reason) {
      setError(reason instanceof ApiError && reason.status === 503
        ? 'Email invitation delivery is not configured yet. Please use the available development invitation link.'
        : reason instanceof ApiError && reason.status === 409
          ? reason.message || 'A pending invitation or membership already exists for this email.'
          : reason instanceof ApiError && reason.status === 403
            ? 'You do not have permission to invite someone with this role.'
            : reason instanceof Error ? reason.message : 'The invitation could not be created. Please try again.');
    }
  });
  const copyLink = async () => {
    try { await navigator.clipboard.writeText(result!.delivery.invitationUrl); setCopied(true); }
    catch { setError('Could not copy the invitation link. Copy it manually from the field.'); }
  };
  const revoke = async () => {
    setRevoking(true); setError('');
    try { await api.revokeInvitation(result!.invitation.id); onInvited(); onClose(); }
    catch (reason) { setError(reason instanceof ApiError && reason.status === 409 ? 'This invitation is no longer pending.' : reason instanceof Error ? reason.message : 'The invitation could not be revoked.'); }
    finally { setRevoking(false); }
  };

  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !result) onClose(); }}>
    <section className="modal-card agent-modal" role="dialog" aria-modal="true" aria-labelledby="invite-title">
      <div className="modal-title"><div><h2 id="invite-title">{result ? 'Invitation ready' : 'Invite a team member'}</h2><p>{result ? `Invite ${result.invitation.email} to join your workspace.` : 'Send a secure invitation to your organization.'}</p></div><button type="button" className="icon-btn" onClick={onClose} aria-label="Close dialog"><X size={18}/></button></div>
      {result ? <div className="invite-success">
        <div className="invite-ready"><Check size={17}/> Development invitation link created</div>
        <p>Email delivery is not configured. Share this link securely with the invited person. It expires {new Date(result.invitation.expiresAt).toLocaleString()}.</p>
        <label htmlFor="invite-link">Development invitation link</label>
        <div className="copy-link-row"><input id="invite-link" className="field" readOnly value={result.delivery.invitationUrl} onFocus={(event) => event.currentTarget.select()}/><button className="btn btn-outline" type="button" onClick={() => void copyLink()}><Copy size={14}/>{copied ? 'Copied' : 'Copy link'}</button></div>
        <div className="modal-actions"><button className="btn btn-outline" disabled={revoking} onClick={() => void revoke()}>{revoking ? 'Revoking…' : 'Revoke invitation'}</button><button className="btn" onClick={onClose}>Done</button></div>
      </div> : <form onSubmit={submit} noValidate>
        <div className="form-columns"><div><label htmlFor="invite-first-name">First name</label><input id="invite-first-name" className="field" autoComplete="given-name" {...register('firstName')}/>{errors.firstName && <small className="field-error">{errors.firstName.message}</small>}</div><div><label htmlFor="invite-last-name">Last name</label><input id="invite-last-name" className="field" autoComplete="family-name" {...register('lastName')}/>{errors.lastName && <small className="field-error">{errors.lastName.message}</small>}</div></div>
        <label htmlFor="invite-email">Email</label><input id="invite-email" className="field" type="email" autoComplete="email" {...register('email')}/>{errors.email && <small className="field-error">{errors.email.message}</small>}
        <label htmlFor="invite-role">Organization role</label><select id="invite-role" className="field" {...register('role')}><option value="AGENT">Agent</option>{actorRole === 'OWNER' && <option value="ADMIN">Admin</option>}</select>
        {error && <div className="error-box" role="alert">{error}</div>}
        <div className="modal-actions"><button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button><button className="btn" disabled={isSubmitting}>{isSubmitting && <LoaderCircle size={14} className="spin"/>}{isSubmitting ? 'Creating…' : 'Create invitation'}</button></div>
      </form>}
      {error && result && <div className="error-box" role="alert">{error}</div>}
    </section>
  </div>;
}
