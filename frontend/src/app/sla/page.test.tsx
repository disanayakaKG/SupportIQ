import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SlaPage from './page';

const mocks = vi.hoisted(() => ({ role: 'OWNER', policies: vi.fn(), report: vi.fn(), create: vi.fn(), update: vi.fn(), deactivate: vi.fn() }));
vi.mock('@/contexts/auth-context', () => ({ useAuth: () => ({ session: { role: mocks.role, user: { id: 'u-1' }, organization: { id: 'org-1', name: 'SupportIQ' } }, loading: false }) }));
vi.mock('@/components/layout/app-shell', () => ({ AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/lib/api', () => ({ ApiError: class ApiError extends Error { constructor(public status: number, message: string) { super(message); } }, api: { slaPolicies: () => mocks.policies(), slaReport: () => mocks.report(), createSlaPolicy: (...args: unknown[]) => mocks.create(...args), updateSlaPolicy: (...args: unknown[]) => mocks.update(...args), deactivateSlaPolicy: (...args: unknown[]) => mocks.deactivate(...args) } }));

const report = { total: 8, responseBreaches: 1, resolutionBreaches: 2, responseMet: 6, resolutionMet: 5, responseCompliancePercent: 75, resolutionCompliancePercent: 63 };
const policy = { id: 'p-1', organizationId: 'org-1', name: 'Medium response', priority: 'MEDIUM' as const, firstResponseMinutes: 60, resolutionMinutes: 1440, warningThresholdPercent: 80, isActive: true, createdAt: '2026-01-01', updatedAt: '2026-01-01' };

describe('SLA management page', () => {
  beforeEach(() => { mocks.role = 'OWNER'; vi.clearAllMocks(); mocks.policies.mockResolvedValue([policy]); mocks.report.mockResolvedValue(report); mocks.create.mockResolvedValue(policy); mocks.update.mockResolvedValue(policy); mocks.deactivate.mockResolvedValue({ ...policy, isActive: false }); });
  it('loads real policy and report values', async () => { render(<SlaPage/>); expect(await screen.findByText('Medium response')).toBeInTheDocument(); expect(screen.getByText('75% compliance')).toBeInTheDocument(); });
  it('shows policy management controls only to owners and admins', async () => { mocks.role = 'AGENT'; render(<SlaPage/>); await screen.findByText('Medium response'); expect(screen.queryByRole('button', { name: 'Create policy' })).not.toBeInTheDocument(); expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument(); });
  it('submits a validated policy through the existing API', async () => {
    render(<SlaPage/>); await screen.findByText('Medium response'); fireEvent.click(screen.getByRole('button', { name: 'Create policy' }));
    fireEvent.change(screen.getByLabelText('Policy name'), { target: { value: 'Urgent response' } }); fireEvent.change(screen.getByLabelText('Priority'), { target: { value: 'URGENT' } });
    fireEvent.change(screen.getByLabelText('First response target (minutes)'), { target: { value: '10' } }); fireEvent.change(screen.getByLabelText('Resolution target (minutes)'), { target: { value: '120' } });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Create policy' }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledWith({ name: 'Urgent response', priority: 'URGENT', firstResponseMinutes: 10, resolutionMinutes: 120, warningThresholdPercent: 80 }));
  });
});
