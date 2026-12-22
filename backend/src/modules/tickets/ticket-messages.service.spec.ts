import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { MessageSenderType, TicketStatus } from '../../generated/prisma/enums';
import { PrismaService } from '../../database/prisma.service';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-request.interface';
import { TicketMessagesService } from './ticket-messages.service';

describe('TicketMessagesService', () => {
  let service: TicketMessagesService;
  let prisma: any;
  let gateway: { emitMessage: jest.Mock };
  const orgId = '11111111-1111-4111-8111-111111111111';
  const otherOrg = '99999999-9999-4999-8999-999999999999';
  const ticketId = '22222222-2222-4222-8222-222222222222';
  const agentId = '33333333-3333-4333-8333-333333333333';
  const now = new Date('2026-05-01T10:00:00.000Z');
  const actor = { id: agentId, email: 'agent@example.com', organizationId: orgId, role: 'AGENT', sessionId: 'session-1' } as AuthenticatedUser;
  const ticket = { id: ticketId, assignedToUserId: agentId, status: TicketStatus.IN_PROGRESS };
  const agentMessage = {
    id: '44444444-4444-4444-8444-444444444444', ticketId, senderType: MessageSenderType.AGENT,
    senderUserId: agentId, senderCustomerId: null, body: 'Hello customer', createdAt: now,
    senderUser: { id: agentId, firstName: 'Ari', lastName: 'Agent', email: 'agent@example.com' }, senderCustomer: null,
  };

  beforeEach(() => {
    prisma = {
      ticket: { findFirst: jest.fn() },
      ticketMessage: { findMany: jest.fn(), count: jest.fn(), create: jest.fn() },
      $transaction: jest.fn(),
    };
    gateway = { emitMessage: jest.fn().mockResolvedValue(undefined) };
    service = new TicketMessagesService(prisma as PrismaService, gateway as any);
  });

  it('lists messages chronologically with sender-safe details and pagination', async () => {
    prisma.ticket.findFirst.mockResolvedValue(ticket);
    prisma.ticketMessage.findMany.mockResolvedValue([agentMessage]);
    prisma.ticketMessage.count.mockResolvedValue(51);
    const result = await service.findMessages(ticketId, orgId, { page: 2, limit: 50 }, actor);
    expect(prisma.ticket.findFirst).toHaveBeenCalledWith({ where: { id: ticketId, organizationId: orgId }, select: { id: true, assignedToUserId: true, status: true } });
    expect(prisma.ticketMessage.findMany).toHaveBeenCalledWith({
      where: { ticketId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], skip: 50, take: 50,
      include: { senderUser: { select: { id: true, firstName: true, lastName: true, email: true } }, senderCustomer: { select: { id: true, name: true, email: true } } },
    });
    expect(result).toEqual({ data: [{ id: agentMessage.id, ticketId, senderType: 'AGENT', body: 'Hello customer', createdAt: now, sender: { id: agentId, name: 'Ari Agent', email: 'agent@example.com' } }], meta: { totalCount: 51, currentPage: 2, limit: 50, totalPages: 2 } });
    expect(JSON.stringify(result)).not.toContain('passwordHash');
    expect(JSON.stringify(result)).not.toContain('tokenHash');
  });

  it('does not reveal cross-organization tickets or messages', async () => {
    prisma.ticket.findFirst.mockResolvedValue(null);
    await expect(service.findMessages(ticketId, orgId, {}, actor)).rejects.toThrow(NotFoundException);
    expect(prisma.ticketMessage.findMany).not.toHaveBeenCalled();
    expect(prisma.ticket.findFirst).not.toHaveBeenCalledWith(expect.objectContaining({ where: { id: ticketId, organizationId: otherOrg } }));
  });

  it('allows an assigned agent to reply and derives all sender fields from authentication', async () => {
    const tx = { ticket: { findFirst: jest.fn().mockResolvedValue(ticket) }, ticketMessage: { create: jest.fn().mockResolvedValue(agentMessage) } };
    let committed = false;
    prisma.$transaction.mockImplementation(async (callback: (transaction: unknown) => Promise<unknown>) => { const result = await callback(tx); committed = true; return result; });
    gateway.emitMessage.mockImplementation(async () => { expect(committed).toBe(true); });
    const result = await service.createAgentMessage(ticketId, orgId, { body: '  Hello customer  ' }, actor);
    expect(tx.ticket.findFirst).toHaveBeenCalledWith({ where: { id: ticketId, organizationId: orgId }, select: { id: true, assignedToUserId: true, status: true, subject: true } });
    expect(tx.ticketMessage.create).toHaveBeenCalledWith({
      data: { ticketId, senderType: MessageSenderType.AGENT, senderUserId: agentId, senderCustomerId: null, body: 'Hello customer' },
      include: { senderUser: { select: { id: true, firstName: true, lastName: true, email: true } }, senderCustomer: { select: { id: true, name: true, email: true } } },
    });
    expect(result.sender).toEqual({ id: agentId, name: 'Ari Agent', email: 'agent@example.com' });
    expect(gateway.emitMessage).toHaveBeenCalledWith(expect.objectContaining({ id: agentMessage.id, ticketId, body: 'Hello customer', sender: { id: agentId, name: 'Ari Agent', email: 'agent@example.com' } }));
  });

  it('rejects agent replies on unassigned or other-agent tickets', async () => {
    const tx = { ticket: { findFirst: jest.fn().mockResolvedValue({ ...ticket, assignedToUserId: null }) }, ticketMessage: { create: jest.fn() } };
    prisma.$transaction.mockImplementation((callback: (transaction: unknown) => unknown) => callback(tx));
    await expect(service.createAgentMessage(ticketId, orgId, { body: 'Hello customer' }, actor)).rejects.toThrow(ForbiddenException);
    tx.ticket.findFirst.mockResolvedValue({ ...ticket, assignedToUserId: 'another-agent' });
    await expect(service.createAgentMessage(ticketId, orgId, { body: 'Hello customer' }, actor)).rejects.toThrow(ForbiddenException);
    expect(tx.ticketMessage.create).not.toHaveBeenCalled();
  });

  it('allows owners and admins to reply to any tenant ticket', async () => {
    const tx = { ticket: { findFirst: jest.fn().mockResolvedValue({ ...ticket, assignedToUserId: null }) }, ticketMessage: { create: jest.fn().mockResolvedValue(agentMessage) } };
    prisma.$transaction.mockImplementation((callback: (transaction: unknown) => unknown) => callback(tx));
    const owner = { ...actor, role: 'OWNER' } as AuthenticatedUser;
    await expect(service.createAgentMessage(ticketId, orgId, { body: 'Owner reply' }, owner)).resolves.toMatchObject({ senderType: 'AGENT' });
    const admin = { ...actor, role: 'ADMIN' } as AuthenticatedUser;
    await expect(service.createAgentMessage(ticketId, orgId, { body: 'Admin reply' }, admin)).resolves.toMatchObject({ senderType: 'AGENT' });
  });

  it('rejects replies to closed tickets and tickets outside the tenant', async () => {
    const tx = { ticket: { findFirst: jest.fn().mockResolvedValue({ ...ticket, status: TicketStatus.CLOSED }) }, ticketMessage: { create: jest.fn() } };
    prisma.$transaction.mockImplementation((callback: (transaction: unknown) => unknown) => callback(tx));
    await expect(service.createAgentMessage(ticketId, orgId, { body: 'Hello customer' }, actor)).rejects.toThrow(ConflictException);
    tx.ticket.findFirst.mockResolvedValue(null);
    await expect(service.createAgentMessage(ticketId, orgId, { body: 'Hello customer' }, actor)).rejects.toThrow(NotFoundException);
    expect(tx.ticketMessage.create).not.toHaveBeenCalled();
  });

  it('maps existing customer and system messages to safe sender values', async () => {
    prisma.ticket.findFirst.mockResolvedValue(ticket);
    prisma.ticketMessage.findMany.mockResolvedValue([
      { ...agentMessage, senderType: MessageSenderType.CUSTOMER, senderUser: null, senderCustomer: { id: 'customer-1', name: 'Ada Customer', email: 'ada@example.com' } },
      { ...agentMessage, id: 'system-id', senderType: MessageSenderType.SYSTEM, senderUser: null, senderCustomer: null },
    ]);
    prisma.ticketMessage.count.mockResolvedValue(2);
    const result = await service.findMessages(ticketId, orgId, {}, actor);
    expect(result.data[0].sender).toEqual({ id: 'customer-1', name: 'Ada Customer', email: 'ada@example.com' });
    expect(result.data[1].sender).toEqual({ type: 'SYSTEM' });
  });
});
