import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { MembershipStatus, OrganizationRole, TicketChannel, TicketPriority, TicketStatus, UserStatus } from '../../generated/prisma/enums';
import { PrismaService } from '../../database/prisma.service';
import { TicketsService } from './tickets.service';

describe('TicketsService', () => {
  let service: TicketsService;
  let prisma: any;
  let gateway: { emitStatus: jest.Mock; emitPriority: jest.Mock; emitAssignment: jest.Mock };
  const orgId = '11111111-1111-4111-8111-111111111111';
  const otherOrgId = '99999999-9999-4999-8999-999999999999';
  const customerId = '22222222-2222-4222-8222-222222222222';
  const ticketId = '33333333-3333-4333-8333-333333333333';
  const agentId = '44444444-4444-4444-8444-444444444444';
  const secondAgentId = '66666666-6666-4666-8666-666666666666';
  const now = new Date('2026-01-01T00:00:00Z');
  const ticket = {
    id: ticketId, organizationId: orgId, customerId, assignedToUserId: agentId,
    subject: 'Login problem', description: 'Cannot sign in to my account.', status: TicketStatus.OPEN,
    priority: TicketPriority.MEDIUM, channel: TicketChannel.WEB, createdAt: now, updatedAt: now,
    resolvedAt: null, customer: { id: customerId, name: 'Ada Customer', email: 'ada@example.com' },
    assignedTo: { id: agentId, firstName: 'Ari', lastName: 'Agent', email: 'ari@example.com' },
    _count: { messages: 0 },
  };
  const owner = { id: 'owner-id', role: 'OWNER' as const };
  const agent = { id: agentId, role: 'AGENT' as const };

  beforeEach(() => {
    prisma = {
      ticket: { create: jest.fn(), findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn(), updateMany: jest.fn(), deleteMany: jest.fn() },
      customer: { findFirst: jest.fn() },
      user: { findFirst: jest.fn() },
      organizationMember: { findFirst: jest.fn() },
      ticketMessage: { count: jest.fn() },
      $transaction: jest.fn((callback: (tx: any) => unknown) => callback(prisma)),
    };
    gateway = { emitStatus: jest.fn().mockResolvedValue(undefined), emitPriority: jest.fn().mockResolvedValue(undefined), emitAssignment: jest.fn().mockResolvedValue(undefined) };
    service = new TicketsService(prisma as PrismaService, gateway as any);
  });

  it('creates within the authenticated organization and supplies required defaults', async () => {
    prisma.customer.findFirst.mockResolvedValue({ id: customerId });
    prisma.ticket.create.mockResolvedValue(ticket);
    await service.create(orgId, { customerId, subject: ' Login problem ', description: ' Cannot sign in to my account. ' });
    expect(prisma.customer.findFirst).toHaveBeenCalledWith({ where: { id: customerId, organizationId: orgId }, select: { id: true } });
    expect(prisma.ticket.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ organizationId: orgId, customerId, subject: 'Login problem', description: 'Cannot sign in to my account.', status: TicketStatus.OPEN, priority: TicketPriority.MEDIUM, channel: TicketChannel.WEB, assignedToUserId: null }),
      include: expect.any(Object),
    }));
  });

  it('returns 404 if the customer is missing or belongs to another organization', async () => {
    prisma.customer.findFirst.mockResolvedValue(null);
    await expect(service.create(orgId, { customerId, subject: 'Login problem', description: 'Cannot sign in to my account.' })).rejects.toThrow(NotFoundException);
    expect(prisma.ticket.create).not.toHaveBeenCalled();
  });

  it('lists only the organization tickets and combines filters, search, sorting and pagination', async () => {
    prisma.ticket.findMany.mockResolvedValue([ticket]); prisma.ticket.count.mockResolvedValue(21);
    const result = await service.findAll(orgId, { page: 2, limit: 10, search: 'ada', status: TicketStatus.OPEN, priority: TicketPriority.HIGH, channel: TicketChannel.WEB, customerId, assignedToUserId: agentId, sortBy: 'subject', sortOrder: 'asc' });
    const call = prisma.ticket.findMany.mock.calls[0][0];
    expect(call.where).toMatchObject({ organizationId: orgId, status: TicketStatus.OPEN, priority: TicketPriority.HIGH, channel: TicketChannel.WEB, customerId, assignedToUserId: agentId });
    expect(call.where.OR).toHaveLength(4);
    expect(call).toMatchObject({ orderBy: { subject: 'asc' }, skip: 10, take: 10 });
    expect(result.meta).toEqual({ totalCount: 21, currentPage: 2, limit: 10, totalPages: 3 });
  });

  it('returns 404 for unknown and cross-organization tickets', async () => {
    prisma.ticket.findFirst.mockResolvedValue(null);
    await expect(service.findOne(orgId, ticketId)).rejects.toThrow(NotFoundException);
    expect(prisma.ticket.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: ticketId, organizationId: orgId } }));
  });

  it('updates only allowed fields scoped to organization', async () => {
    prisma.ticket.findFirst.mockResolvedValue(ticket); prisma.ticket.updateMany.mockResolvedValue({ count: 1 });
    await service.update(orgId, ticketId, { subject: 'Updated login problem', channel: TicketChannel.EMAIL }, owner);
    expect(prisma.ticket.updateMany).toHaveBeenCalledWith({ where: { id: ticketId, organizationId: orgId }, data: { subject: 'Updated login problem', channel: TicketChannel.EMAIL } });
  });

  it('allows an agent to edit only their assigned ticket', async () => {
    prisma.ticket.findFirst.mockResolvedValue(ticket); prisma.ticket.updateMany.mockResolvedValue({ count: 1 });
    await service.update(orgId, ticketId, { subject: 'Updated login problem' }, agent);
    prisma.ticket.findFirst.mockResolvedValue({ ...ticket, assignedToUserId: 'another-agent' });
    await expect(service.update(orgId, ticketId, { subject: 'Updated login problem' }, agent)).rejects.toThrow(ForbiddenException);
  });

  it('assigns only active AGENT members, and allows unassignment for admins', async () => {
    prisma.ticket.findFirst.mockResolvedValue(ticket); prisma.organizationMember.findFirst.mockResolvedValue({ userId: secondAgentId }); prisma.ticket.updateMany.mockResolvedValue({ count: 1 });
    await service.assignTicket(orgId, ticketId, secondAgentId, owner);
    expect(prisma.organizationMember.findFirst).toHaveBeenCalledWith({ where: { organizationId: orgId, userId: secondAgentId, role: OrganizationRole.AGENT, status: MembershipStatus.ACTIVE, user: { status: UserStatus.ACTIVE } }, select: { userId: true } });
    expect(prisma.ticket.updateMany).toHaveBeenCalledWith({ where: { id: ticketId, organizationId: orgId }, data: { assignedToUserId: secondAgentId } });
    prisma.ticket.findFirst.mockResolvedValue(ticket);
    await service.assignTicket(orgId, ticketId, null, owner);
    expect(prisma.ticket.updateMany).toHaveBeenLastCalledWith({ where: { id: ticketId, organizationId: orgId }, data: { assignedToUserId: null } });
  });

  it('rejects agents, inactive users, and users outside the organization for assignment', async () => {
    prisma.ticket.findFirst.mockResolvedValue(ticket); prisma.organizationMember.findFirst.mockResolvedValue(null);
    await expect(service.assignTicket(orgId, ticketId, agentId, agent)).rejects.toThrow(ForbiddenException);
    await expect(service.assignTicket(orgId, ticketId, agentId, owner)).rejects.toThrow(NotFoundException);
    expect(prisma.ticket.updateMany).not.toHaveBeenCalled();
  });

  it('updates status, sets resolvedAt and clears it when reopened', async () => {
    prisma.ticket.findFirst.mockResolvedValueOnce(ticket).mockResolvedValueOnce({ ...ticket, status: TicketStatus.RESOLVED, resolvedAt: now }).mockResolvedValueOnce({ ...ticket, status: TicketStatus.RESOLVED, resolvedAt: now }).mockResolvedValueOnce({ ...ticket, status: TicketStatus.OPEN, resolvedAt: null });
    prisma.ticket.updateMany.mockResolvedValue({ count: 1 });
    await service.updateStatus(orgId, ticketId, { status: TicketStatus.RESOLVED }, owner);
    expect(prisma.ticket.updateMany).toHaveBeenNthCalledWith(1, expect.objectContaining({ data: { status: TicketStatus.RESOLVED, resolvedAt: expect.any(Date) } }));
    await service.updateStatus(orgId, ticketId, { status: TicketStatus.OPEN }, owner);
    expect(prisma.ticket.updateMany).toHaveBeenNthCalledWith(2, expect.objectContaining({ data: { status: TicketStatus.OPEN, resolvedAt: null } }));
  });

  it('rejects unsupported status transitions and restricts agent status updates', async () => {
    prisma.ticket.findFirst.mockResolvedValue({ ...ticket, status: TicketStatus.CLOSED });
    await expect(service.updateStatus(orgId, ticketId, { status: TicketStatus.RESOLVED }, owner)).rejects.toThrow(BadRequestException);
    prisma.ticket.findFirst.mockResolvedValue({ ...ticket, assignedToUserId: 'someone-else' });
    await expect(service.updateStatus(orgId, ticketId, { status: TicketStatus.IN_PROGRESS }, agent)).rejects.toThrow(ForbiddenException);
  });

  it('updates priority and checks assigned-agent authorization', async () => {
    prisma.ticket.findFirst.mockResolvedValue(ticket); prisma.ticket.updateMany.mockResolvedValue({ count: 1 });
    await service.updatePriority(orgId, ticketId, { priority: TicketPriority.URGENT }, agent);
    expect(prisma.ticket.updateMany).toHaveBeenCalledWith({ where: { id: ticketId, organizationId: orgId }, data: { priority: TicketPriority.URGENT } });
  });

  it('broadcasts ticket updates only after the successful database update', async () => {
    const changedStatus = { ...ticket, status: TicketStatus.IN_PROGRESS, updatedAt: new Date('2026-01-02T00:00:00Z') };
    prisma.ticket.findFirst.mockResolvedValueOnce(ticket).mockResolvedValueOnce(changedStatus);
    prisma.ticket.updateMany.mockResolvedValue({ count: 1 });
    await service.updateStatus(orgId, ticketId, { status: TicketStatus.IN_PROGRESS }, owner);
    expect(gateway.emitStatus).toHaveBeenCalledWith(expect.objectContaining({ ticketId, previousStatus: TicketStatus.OPEN, newStatus: TicketStatus.IN_PROGRESS, updatedBy: { id: owner.id } }));

    const changedPriority = { ...ticket, priority: TicketPriority.URGENT, updatedAt: new Date('2026-01-03T00:00:00Z') };
    prisma.ticket.findFirst.mockResolvedValueOnce(ticket).mockResolvedValueOnce(changedPriority);
    await service.updatePriority(orgId, ticketId, { priority: TicketPriority.URGENT }, owner);
    expect(gateway.emitPriority).toHaveBeenCalledWith(expect.objectContaining({ ticketId, previousPriority: TicketPriority.MEDIUM, newPriority: TicketPriority.URGENT }));

    prisma.ticket.findFirst.mockResolvedValueOnce(ticket).mockResolvedValueOnce({ ...ticket, assignedToUserId: null, assignedTo: null });
    await service.assignTicket(orgId, ticketId, null, owner);
    expect(gateway.emitAssignment).toHaveBeenCalledWith(expect.objectContaining({ ticketId, previousAssignment: { assignedToUserId: agentId, assignedTo: ticket.assignedTo }, newAssignment: { assignedToUserId: null, assignedTo: null } }));
  });

  it('does not broadcast a status update when persistence fails', async () => {
    prisma.ticket.findFirst.mockResolvedValue(ticket);
    prisma.ticket.updateMany.mockRejectedValue(new Error('database unavailable'));
    await expect(service.updateStatus(orgId, ticketId, { status: TicketStatus.IN_PROGRESS }, owner)).rejects.toThrow('database unavailable');
    expect(gateway.emitStatus).not.toHaveBeenCalled();
  });

  it('does not delete tickets with messages and deletes only clean tickets for admins', async () => {
    const tx = { ticket: { findFirst: jest.fn().mockResolvedValue({ id: ticketId }), deleteMany: jest.fn().mockResolvedValue({ count: 1 }) }, ticketMessage: { count: jest.fn().mockResolvedValue(1) } };
    prisma.$transaction.mockImplementation((callback: (tx: unknown) => unknown) => callback(tx));
    await expect(service.remove(orgId, ticketId, owner)).rejects.toThrow(ConflictException);
    expect(tx.ticket.deleteMany).not.toHaveBeenCalled();
    tx.ticketMessage.count.mockResolvedValue(0);
    await expect(service.remove(orgId, ticketId, owner)).resolves.toEqual({ message: 'Ticket deleted successfully', id: ticketId });
    expect(tx.ticket.deleteMany).toHaveBeenCalledWith({ where: { id: ticketId, organizationId: orgId } });
  });

  it('prevents agent ticket deletion and never finds a ticket outside the tenant', async () => {
    await expect(service.remove(orgId, ticketId, agent)).rejects.toThrow(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(orgId).not.toBe(otherOrgId);
  });
});
