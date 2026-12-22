import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider, useAuth } from './auth-context';
import { api } from '@/lib/api';
import type { Session } from '@/types';

const mocks = vi.hoisted(() => ({ router: { replace: vi.fn() }, connect: vi.fn(), disconnect: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => mocks.router }));
vi.mock('@/lib/socket', () => ({ connectRealtimeSocket: mocks.connect, disconnectRealtimeSocket: mocks.disconnect }));

const session: Session = { accessToken: 'header.e30.signature', user: { id: 'u1', email: 'u@example.test', firstName: 'Ari', lastName: 'Agent' }, organization: { id: 'o1', name: 'Acme', slug: 'acme' }, role: 'OWNER' };
function Probe() {
  const auth = useAuth();
  return <div><span>{auth.loading ? 'loading' : auth.session ? 'authenticated' : 'anonymous'}</span><button onClick={() => void auth.signOut()}>Sign out</button><button onClick={() => void auth.signIn({ email: session.user.email, password: 'pw', organizationSlug: 'acme' })}>Sign in</button></div>;
}

describe('AuthProvider real-time lifecycle', () => {
  beforeEach(() => { vi.restoreAllMocks(); vi.clearAllMocks(); });

  it('connects using only the authenticated access token and disconnects on logout', async () => {
    vi.spyOn(api, 'refresh').mockResolvedValue(session);
    vi.spyOn(api, 'me').mockResolvedValue({ id: 'u1', email: session.user.email, organizationId: 'o1', role: 'OWNER' });
    vi.spyOn(api, 'logout').mockResolvedValue({ message: 'Logged out successfully' });
    render(<AuthProvider><Probe/></AuthProvider>);
    expect(await screen.findByText('authenticated')).toBeInTheDocument();
    await waitFor(() => expect(mocks.connect).toHaveBeenCalledWith(session.accessToken));
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(mocks.disconnect).toHaveBeenCalled());
    expect(mocks.router.replace).toHaveBeenCalledWith('/login');
  });

  it('does not create a socket for an unauthenticated user and connects after sign-in', async () => {
    vi.spyOn(api, 'refresh').mockRejectedValue(new Error('no session'));
    vi.spyOn(api, 'login').mockResolvedValue(session);
    render(<AuthProvider><Probe/></AuthProvider>);
    expect(await screen.findByText('anonymous')).toBeInTheDocument();
    expect(mocks.connect).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(mocks.connect).toHaveBeenCalledWith(session.accessToken));
  });
});
