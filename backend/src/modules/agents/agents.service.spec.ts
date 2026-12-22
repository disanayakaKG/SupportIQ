import { ConflictException, ForbiddenException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { MembershipStatus, OrganizationRole, TicketStatus } from '../../generated/prisma/enums';
import { AgentsService } from './agents.service';

describe('AgentsService', () => {
  const organizationId = '11111111-1111-4111-8111-111111111111';
  const actor = { id: 'owner-id', role: OrganizationRole.OWNER } as any;
  let prisma: any;
  let registry: any;
  let service: AgentsService;

  beforeEach(() => {
    prisma = {
      organizationMember: { findMany: jest.fn(), count: jest.fn(), findUnique: jest.fn(), findFirst: jest.fn(), update: jest.fn(), delete: jest.fn() },
      organizationInvitation: { findFirst: jest.fn(), findUnique: jest.fn(), create: jest.fn(), updateMany: jest.fn() },
      user: { findUnique: jest.fn(), create: jest.fn() },
      ticket: { groupBy: jest.fn(), findMany: jest.fn(), updateMany: jest.fn() },
      authSession: { findMany: jest.fn(), updateMany: jest.fn() },
      refreshToken: { updateMany: jest.fn() },
      $transaction: jest.fn((callback: (tx: any) => unknown) => callback(prisma)),
    };
    registry = { disconnectSession: jest.fn(), disconnectOrganizationSessions: jest.fn() };
    service = new AgentsService(prisma, { get: (_key: string, fallback?: string) => fallback } as any, registry);
  });

  it('lists only members in the authenticated organization and returns ticket counts', async () => {
    prisma.organizationMember.findMany.mockResolvedValue([{ userId: 'agent-id', role: OrganizationRole.AGENT, status: MembershipStatus.ACTIVE, joinedAt: new Date(), user: { id: 'agent-id', firstName: 'Ari', lastName: 'Agent', email: 'ari@example.com' } }]);
    prisma.organizationMember.count.mockResolvedValue(1);
    prisma.ticket.groupBy.mockResolvedValue([{ assignedToUserId: 'agent-id', status: TicketStatus.OPEN, _count: { _all: 2 } }]);
    const result = await service.findAll(organizationId, { page: 1, limit: 10 } as any);
    expect(prisma.organizationMember.findMany.mock.calls[0][0].where).toMatchObject({ organizationId });
    expect(result.data[0]).toMatchObject({ userId: 'agent-id', assignedTicketCount: 2, openTicketCount: 2 });
    expect(result.meta).toEqual({ totalCount: 1, currentPage: 1, limit: 10, totalPages: 1 });
  });

  it('stores only a SHA-256 invitation token hash and returns the development link once', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.organizationMember.findUnique.mockResolvedValue(null);
    prisma.organizationInvitation.findFirst.mockResolvedValue(null);
    prisma.organizationInvitation.create.mockImplementation(async ({ data }: any) => {
      expect(data.tokenHash).toMatch(/^[a-f0-9]{64}$/);
      expect(data.tokenHash).not.toBe(data.token);
      return { id: 'invitation-id', email: data.email, role: data.role, createdAt: new Date(), expiresAt: data.expiresAt };
    });
    const result = await service.invite(organizationId, actor, { email: ' AGENT@Example.com ', firstName: ' Ari ', lastName: ' Agent ', role: OrganizationRole.AGENT } as any);
    const createData = prisma.organizationInvitation.create.mock.calls[0][0].data;
    expect(createData.email).toBe('agent@example.com');
    expect(createData.tokenHash).toBe(createHash('sha256').update(result.delivery.token).digest('hex'));
    expect(result.delivery.invitationUrl).toContain(encodeURIComponent(result.delivery.token));
  });

  it('prevents administrators from inviting privileged roles', async () => {
    await expect(service.invite(organizationId, { id: 'admin-id', role: OrganizationRole.ADMIN } as any, { email: 'owner@example.com', firstName: 'Owner', lastName: 'One', role: OrganizationRole.ADMIN } as any)).rejects.toThrow(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects demotion of the last active owner', async () => {
    prisma.organizationMember.findUnique.mockResolvedValue({ userId: 'owner-id', role: OrganizationRole.OWNER, status: MembershipStatus.ACTIVE, joinedAt: new Date(), user: { id: 'owner-id', firstName: 'Owner', lastName: 'One', email: 'owner@example.com' } });
    prisma.organizationMember.count.mockResolvedValue(1);
    await expect(service.updateRole(organizationId, actor, 'owner-id', { role: OrganizationRole.ADMIN } as any)).rejects.toThrow(ConflictException);
    expect(prisma.organizationMember.update).not.toHaveBeenCalled();
  });

  it('suspends a membership, unassigns its tickets, and revokes only its organization sessions', async () => {
    const member = { userId: 'agent-id', role: OrganizationRole.AGENT, status: MembershipStatus.ACTIVE, joinedAt: new Date(), user: { id: 'agent-id', firstName: 'Ari', lastName: 'Agent', email: 'ari@example.com' } };
    prisma.organizationMember.findUnique.mockResolvedValue(member);
    prisma.ticket.findMany.mockResolvedValueOnce([{ id: 'ticket-id' }]).mockResolvedValueOnce([{ id: 'ticket-id', updatedAt: new Date() }]);
    prisma.organizationMember.update.mockResolvedValue({ ...member, status: MembershipStatus.SUSPENDED });
    prisma.authSession.findMany.mockResolvedValue([{ id: 'session-id' }]);
    prisma.ticket.groupBy.mockResolvedValue([]);
    const result = await service.updateStatus(organizationId, actor, 'agent-id', { status: MembershipStatus.SUSPENDED } as any);
    expect(result.status).toBe(MembershipStatus.SUSPENDED);
    expect(prisma.organizationMember.update).toHaveBeenCalledWith(expect.objectContaining({ data: { status: MembershipStatus.SUSPENDED } }));
    expect(prisma.authSession.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'agent-id', organizationId, revokedAt: null } }));
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { session: { userId: 'agent-id', organizationId }, revokedAt: null } }));
    expect(registry.disconnectSession).toHaveBeenCalledWith('session-id');
    expect(registry.disconnectOrganizationSessions).toHaveBeenCalledWith('agent-id', organizationId);
    expect(prisma.user.delete).toBeUndefined();
  });
});
