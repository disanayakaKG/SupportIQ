import { SlaService } from './sla.service';

describe('SlaService', () => {
  const prisma = { sLAPolicy: { findMany: jest.fn(), findFirst: jest.fn(), create: jest.fn() }, ticketSLA: { findFirst: jest.fn(), updateMany: jest.fn(), count: jest.fn() } } as any;
  const service = new SlaService(prisma);
  beforeEach(() => jest.clearAllMocks());

  it('does not create a ticket SLA when no active priority policy exists', async () => {
    prisma.sLAPolicy.findFirst.mockResolvedValue(null);
    const tx = { sLAPolicy: prisma.sLAPolicy, ticketSLA: { create: jest.fn() } } as any;
    await expect(service.createTicketSla(tx, 'org-1', { id: 'ticket-1', priority: 'HIGH', createdAt: new Date() })).resolves.toBeNull();
    expect(tx.ticketSLA.create).not.toHaveBeenCalled();
  });

  it('stores a first response once and records a late response breach', async () => {
    const due = new Date('2026-01-01T00:00:00Z');
    const at = new Date('2026-01-01T00:01:00Z');
    const tx = { ticketSLA: { findFirst: jest.fn().mockResolvedValue({ id: 'sla-1', firstResponseDueAt: due }), updateMany: jest.fn().mockResolvedValue({ count: 1 }) } } as any;
    await service.recordFirstResponse(tx, 'org-1', 'ticket-1', at);
    expect(tx.ticketSLA.updateMany).toHaveBeenCalledWith({ where: { id: 'sla-1', firstRespondedAt: null }, data: { firstRespondedAt: at, firstResponseBreachedAt: at } });
  });
});
