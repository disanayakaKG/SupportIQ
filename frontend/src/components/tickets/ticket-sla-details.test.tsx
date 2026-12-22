import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { TicketSLA } from '@/types';
import { TicketSlaDetails } from './ticket-sla-details';

const mocks = vi.hoisted(() => ({ ticketSla: vi.fn() }));
vi.mock('@/lib/api', () => ({ ApiError: class ApiError extends Error { constructor(public status: number, message: string) { super(message); } }, api: { ticketSla: (...args: unknown[]) => mocks.ticketSla(...args) } }));
const base: TicketSLA = { id: 'sla-1', organizationId: 'org-1', ticketId: 'ticket-1', policyId: 'policy-1', firstResponseMinutes: 60, resolutionMinutes: 1440, warningThresholdPercent: 80, firstResponseDueAt: new Date(Date.now() + 30 * 60_000).toISOString(), resolutionDueAt: new Date(Date.now() + 24 * 60 * 60_000).toISOString(), firstRespondedAt: null, resolvedAt: null, firstResponseBreachedAt: null, resolutionBreachedAt: null, firstResponseWarningSentAt: null, resolutionWarningSentAt: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), policy: null };

describe('ticket SLA details', () => {
  it('shows estimated countdowns and status while the backend has not confirmed a breach', async () => { mocks.ticketSla.mockResolvedValue(base); render(<TicketSlaDetails ticketId="ticket-1"/>); expect(await screen.findByText('Due soon')).toBeInTheDocument(); expect(screen.getAllByText(/Due in/).length).toBe(2); });
  it('uses backend breach timestamps as the breach authority', async () => { mocks.ticketSla.mockResolvedValue({ ...base, firstResponseBreachedAt: '2026-12-18T12:01:00.000Z' }); render(<TicketSlaDetails ticketId="ticket-1"/>); await waitFor(() => expect(screen.getByText('Breached')).toBeInTheDocument()); });
  it('displays the backend missing policy response', async () => { const { ApiError } = await import('@/lib/api'); mocks.ticketSla.mockRejectedValue(new ApiError(404, 'Ticket SLA not found')); render(<TicketSlaDetails ticketId="ticket-1"/>); expect(await screen.findByText('No SLA policy was assigned to this ticket.')).toBeInTheDocument(); });
});
