import { Suspense } from 'react';
import { InvitationAcceptance } from '@/components/agents/invitation-acceptance';

export default function AcceptInvitationPage() {
  return <Suspense fallback={<div className="loading-screen">Loading invitation…</div>}><InvitationAcceptance/></Suspense>;
}
