'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { CheckCircle2, LoaderCircle } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import type { AcceptInvitationResponse } from '@/types';

const schema = z.object({ password: z.string().max(72, 'Password must be 72 characters or fewer.').refine((value) => value.length === 0 || value.length >= 8, 'Use at least 8 characters, or leave blank if you already have an account.') });
type Values = z.infer<typeof schema>;

export function InvitationAcceptance() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const [token, setToken] = useState('');
  const [result, setResult] = useState<AcceptInvitationResponse | null>(null);
  const [error, setError] = useState('');
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { password: '' } });

  useEffect(() => {
    const invitationToken = searchParams.get('token') ?? '';
    setToken(invitationToken);
    if (typeof window !== 'undefined' && window.location.search) window.history.replaceState(null, '', window.location.pathname);
    if (!invitationToken) setError('This invitation link is missing its token. Ask the organization owner or admin for a new invitation.');
  }, [searchParams]);

  const submit = handleSubmit(async ({ password }) => {
    setError('');
    try {
      const accepted = await api.acceptInvitation({ token, ...(password ? { password } : {}) });
      setResult(accepted);
      setToken('');
    } catch (reason) {
      const status = reason instanceof ApiError ? reason.status : 0;
      setError(status === 401 ? 'This invitation is invalid, expired, or has already been used. Ask for a new invitation.' : status === 409 ? 'This invitation could not be accepted because the membership already exists or the invitation was already used.' : status === 400 ? (reason instanceof ApiError ? reason.message : 'A password of at least 8 characters is required for a new account.') : reason instanceof Error ? reason.message : 'The invitation could not be accepted. Please try again.');
    }
  });

  return <main className="invite-page"><section className="card invite-page-card">
    <Link className="invite-brand" href="/login"><span className="brand-mark">S</span><span>Support<span className="brand-iq">IQ</span></span></Link>
    {result ? <div className="invite-accepted"><span className="invite-accepted-icon"><CheckCircle2 size={28}/></span><div className="eyebrow">INVITATION ACCEPTED</div><h1>Welcome to the team</h1><p>{result.email} joined the organization as <b>{result.role}</b>. You can sign in to access your workspace.</p><button className="btn" onClick={() => router.replace('/login')}>Continue to sign in</button></div> : <>
      <div className="eyebrow">TEAM INVITATION</div><h1>Join your support team</h1><p className="invite-intro">Accept this organization invitation. If you already have a SupportIQ account, leave the password blank. New accounts need a password.</p>
      <form onSubmit={submit} noValidate>
        <label htmlFor="invite-password">Password <span className="muted">(new accounts only)</span></label><input id="invite-password" className="field" type="password" autoComplete="new-password" {...register('password')}/>{errors.password && <small className="field-error">{errors.password.message}</small>}
        <small className="invite-password-help">At least 8 characters for a new account. Existing account passwords are not changed.</small>
        {error && <div className="error-box" role="alert">{error}</div>}
        <button className="btn invite-submit" disabled={isSubmitting || !token}>{isSubmitting && <LoaderCircle size={14} className="spin"/>}{isSubmitting ? 'Accepting invitation…' : 'Accept invitation'}</button>
      </form>
      <p className="invite-security-note">Invitation tokens are used only to verify this link and are not saved in browser storage.</p>
    </>}
  </section></main>;
}
