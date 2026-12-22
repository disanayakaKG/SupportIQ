import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api, setAccessToken } from './api';

describe('notifications and SLA API contracts', () => {
  beforeEach(() => { setAccessToken('test-access-token'); vi.stubGlobal('fetch', vi.fn().mockImplementation(() => Promise.resolve(new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })))); });
  it('requests notifications with supported server pagination and read filters', async () => {
    await api.notifications({ page: 2, limit: 20, isRead: false, sortOrder: 'desc' });
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/notifications?page=2&limit=20&isRead=false&sortOrder=desc'), expect.objectContaining({ credentials: 'include', headers: expect.any(Headers) }));
  });
  it('uses the backend SLA routes and the existing authenticated request path', async () => {
    await api.slaPolicies(); await api.ticketSla('ticket-1'); await api.slaReport();
    expect(fetch).toHaveBeenNthCalledWith(1, expect.stringContaining('/sla/policies'), expect.objectContaining({ credentials: 'include' }));
    expect(fetch).toHaveBeenNthCalledWith(2, expect.stringContaining('/sla/tickets/ticket-1'), expect.objectContaining({ credentials: 'include' }));
    expect(fetch).toHaveBeenNthCalledWith(3, expect.stringContaining('/sla/report'), expect.objectContaining({ credentials: 'include' }));
  });
});
