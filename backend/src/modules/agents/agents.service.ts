import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'node:crypto';
import * as bcrypt from 'bcrypt';
import { Prisma } from '../../generated/prisma/client';
import { MembershipStatus, OrganizationRole, TicketStatus, UserStatus } from '../../generated/prisma/enums';
import { PrismaService } from '../../database/prisma.service';
import { SessionSocketRegistry } from '../../common/realtime/session-socket-registry.service';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-request.interface';
import { TicketGateway } from '../tickets/ticket.gateway';
import { AcceptInvitationDto } from './dto/accept-invitation.dto';
import { InviteAgentDto } from './dto/invite-agent.dto';
import { QueryAgentsDto } from './dto/query-agents.dto';
import { UpdateAgentRoleDto } from './dto/update-agent-role.dto';
import { UpdateAgentStatusDto } from './dto/update-agent-status.dto';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationType } from '../../generated/prisma/enums';

const MEMBER_SELECT = {
  userId: true,
  role: true,
  status: true,
  joinedAt: true,
  user: { select: { id: true, firstName: true, lastName: true, email: true } },
} as const;

type MemberRow = Prisma.OrganizationMemberGetPayload<{ select: typeof MEMBER_SELECT }>;
type TicketReassignment = { id: string; updatedAt: Date };

@Injectable()
export class AgentsService {
  private readonly invitationTtlMs: number;
  private readonly frontendInvitationUrl: string;
  private readonly isProduction: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly socketRegistry: SessionSocketRegistry,
    @Optional() private readonly ticketGateway?: TicketGateway,
    @Optional() private readonly notifications?: NotificationsService,
  ) {
    const configuredDays = Number(this.config.get<string>('AGENT_INVITATION_TTL_DAYS', '7'));
    this.invitationTtlMs = Number.isInteger(configuredDays) && configuredDays > 0 && configuredDays <= 30
      ? configuredDays * 24 * 60 * 60 * 1000
      : 7 * 24 * 60 * 60 * 1000;
    this.frontendInvitationUrl = this.config.get<string>('FRONTEND_INVITATION_URL', 'http://localhost:3001/agents/invitations/accept');
    this.isProduction = this.config.get<string>('NODE_ENV') === 'production';
  }

  async findAll(organizationId: string, query: QueryAgentsDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const sortOrder = query.sortOrder ?? 'asc';
    const search = query.search?.trim();
    const where: Prisma.OrganizationMemberWhereInput = {
      organizationId,
      ...(query.role ? { role: query.role } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(search ? {
        user: { is: { OR: [
          { firstName: { contains: search, mode: 'insensitive' } },
          { lastName: { contains: search, mode: 'insensitive' } },
          { email: { contains: search, mode: 'insensitive' } },
        ] } },
      } : {}),
    };
    const orderBy: Prisma.OrganizationMemberOrderByWithRelationInput = this.memberOrderBy(query.sortBy ?? 'joinedAt', sortOrder);
    const [members, totalCount] = await Promise.all([
      this.prisma.organizationMember.findMany({ where, orderBy, skip: (page - 1) * limit, take: limit, select: MEMBER_SELECT }),
      this.prisma.organizationMember.count({ where }),
    ]);
    const counts = await this.ticketCounts(organizationId, members.map((member) => member.userId));
    return {
      data: members.map((member) => this.toMember(member, counts.get(member.userId))),
      meta: { totalCount, currentPage: page, limit, totalPages: totalCount === 0 ? 0 : Math.ceil(totalCount / limit) },
    };
  }

  async findOne(organizationId: string, userId: string) {
    const member = await this.findMember(organizationId, userId);
    const counts = await this.ticketCounts(organizationId, [userId]);
    return this.toMember(member, counts.get(userId));
  }

  async invite(organizationId: string, actor: AuthenticatedUser, dto: InviteAgentDto) {
    this.assertCanInvite(actor, dto.role);
    if (this.isProduction) throw new ServiceUnavailableException('Agent invitation delivery is not configured');
    const email = dto.email.trim().toLowerCase();
    const token = randomBytes(32).toString('hex');
    const now = new Date();
    const expiresAt = new Date(now.getTime() + this.invitationTtlMs);
    try {
      const invitation = await this.prisma.$transaction(async (tx) => {
        const existingUser = await tx.user.findUnique({ where: { email }, select: { id: true, status: true } });
        if (existingUser) {
          const existingMembership = await tx.organizationMember.findUnique({ where: { organizationId_userId: { organizationId, userId: existingUser.id } }, select: { userId: true } });
          if (existingMembership) throw new ConflictException('This user is already a member of the organization');
          if (existingUser.status !== UserStatus.ACTIVE) throw new ConflictException('This account is not active');
        }
        const pending = await tx.organizationInvitation.findFirst({
          where: { organizationId, email, acceptedAt: null, revokedAt: null, expiresAt: { gt: now } },
          select: { id: true },
        });
        if (pending) throw new ConflictException('A pending invitation already exists for this email');
        return tx.organizationInvitation.create({
          data: {
            organizationId, email, firstName: dto.firstName.trim(), lastName: dto.lastName.trim(),
            role: dto.role, tokenHash: this.hashToken(token), invitedByUserId: actor.id, expiresAt,
          },
          select: { id: true, email: true, role: true, createdAt: true, expiresAt: true },
        });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      const separator = this.frontendInvitationUrl.includes('?') ? '&' : '?';
      return {
        invitation,
        delivery: { mode: 'development', invitationUrl: `${this.frontendInvitationUrl}${separator}token=${encodeURIComponent(token)}`, token },
      };
    } catch (error) {
      if (this.errorCode(error) === 'P2002' || this.errorCode(error) === 'P2034') throw new ConflictException('A pending invitation already exists for this email');
      throw error;
    }
  }

  async acceptInvitation(dto: AcceptInvitationDto) {
    const tokenHash = this.hashToken(dto.token);
    const now = new Date();
    try {
      const accepted = await this.prisma.$transaction(async (tx) => {
        const invitation = await tx.organizationInvitation.findUnique({
          where: { tokenHash },
          select: { id: true, organizationId: true, email: true, firstName: true, lastName: true, role: true, expiresAt: true, acceptedAt: true, revokedAt: true },
        });
        if (!invitation || invitation.expiresAt <= now || invitation.acceptedAt || invitation.revokedAt) {
          throw new UnauthorizedException('Invitation is invalid or expired');
        }

        let user = await tx.user.findUnique({ where: { email: invitation.email }, select: { id: true, email: true, status: true } });
        let createdAccount = false;
        if (user) {
          if (user.status !== UserStatus.ACTIVE) throw new UnauthorizedException('Invitation is invalid or expired');
          const existingMembership = await tx.organizationMember.findUnique({ where: { organizationId_userId: { organizationId: invitation.organizationId, userId: user.id } }, select: { userId: true } });
          if (existingMembership) throw new ConflictException('This user is already a member of the organization');
        } else {
          if (!dto.password) throw new BadRequestException('A password is required to create this account');
          const passwordHash = await bcrypt.hash(dto.password, 12);
          user = await tx.user.create({
            data: { email: invitation.email, firstName: invitation.firstName, lastName: invitation.lastName, passwordHash, status: UserStatus.ACTIVE },
            select: { id: true, email: true, status: true },
          });
          createdAccount = true;
        }

        const claimed = await tx.organizationInvitation.updateMany({
          where: { id: invitation.id, acceptedAt: null, revokedAt: null, expiresAt: { gt: now } },
          data: { acceptedAt: now },
        });
        if (claimed.count !== 1) throw new ConflictException('Invitation has already been accepted or revoked');
        const membership = await tx.organizationMember.create({
          data: { organizationId: invitation.organizationId, userId: user.id, role: invitation.role, status: MembershipStatus.ACTIVE },
          select: { organizationId: true, role: true, status: true, joinedAt: true },
        });
        return { response: { message: 'Invitation accepted successfully', email: user.email, organizationId: membership.organizationId, role: membership.role, joinedAt: membership.joinedAt, createdAccount }, userId: user.id, invitationId: invitation.id };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      await this.notifications?.createNotification({ organizationId: accepted.response.organizationId, recipientUserId: accepted.userId, type: NotificationType.AGENT_INVITED, title: 'Organization invitation accepted', message: 'You have joined the organization team.', deduplicationKey: `invitation:${accepted.invitationId}:accepted` }).catch(() => null);
      return accepted.response;
    } catch (error) {
      if (error instanceof UnauthorizedException || error instanceof BadRequestException || error instanceof ConflictException) throw error;
      if (this.errorCode(error) === 'P2002' || this.errorCode(error) === 'P2034') throw new ConflictException('Invitation was already accepted or membership already exists');
      throw error;
    }
  }

  async revokeInvitation(organizationId: string, actor: AuthenticatedUser, invitationId: string) {
    const invitation = await this.prisma.organizationInvitation.findFirst({ where: { id: invitationId, organizationId }, select: { id: true, role: true, acceptedAt: true, revokedAt: true } });
    if (!invitation) throw new NotFoundException('Invitation not found');
    this.assertCanManageRole(actor, invitation.role);
    if (invitation.acceptedAt || invitation.revokedAt) throw new ConflictException('Invitation is no longer pending');
    const result = await this.prisma.organizationInvitation.updateMany({ where: { id: invitation.id, organizationId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } }, data: { revokedAt: new Date() } });
    if (!result.count) throw new ConflictException('Invitation is no longer pending');
    return { message: 'Invitation revoked successfully', id: invitation.id };
  }

  async updateRole(organizationId: string, actor: AuthenticatedUser, userId: string, dto: UpdateAgentRoleDto) {
    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const existing = await tx.organizationMember.findUnique({ where: { organizationId_userId: { organizationId, userId } }, select: MEMBER_SELECT });
        if (!existing) throw new NotFoundException('Organization member not found');
        this.assertCanManageRole(actor, existing.role);
        if (actor.role === OrganizationRole.ADMIN && dto.role !== OrganizationRole.AGENT) throw new ForbiddenException('Admins can only assign the agent role');
        if (dto.role === OrganizationRole.OWNER) throw new ForbiddenException('Owner role cannot be assigned through agent management');
        if (existing.role === OrganizationRole.OWNER) await this.assertNotLastActiveOwner(tx, organizationId);
        const member = await tx.organizationMember.update({ where: { organizationId_userId: { organizationId, userId } }, data: { role: dto.role }, select: MEMBER_SELECT });
        return { member, previousRole: existing.role };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      if (result.previousRole !== result.member.role) this.socketRegistry.disconnectOrganizationSessions(userId, organizationId);
      return this.toMember(result.member, (await this.ticketCounts(organizationId, [userId])).get(userId));
    } catch (error) { this.rethrowMutationError(error); }
  }

  async updateStatus(organizationId: string, actor: AuthenticatedUser, userId: string, dto: UpdateAgentStatusDto) {
    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const member = await tx.organizationMember.findUnique({ where: { organizationId_userId: { organizationId, userId } }, select: MEMBER_SELECT });
        if (!member) throw new NotFoundException('Organization member not found');
        this.assertCanManageRole(actor, member.role);
        if (member.status === dto.status) return { member, ticketUpdates: [] as TicketReassignment[], sessionIds: [] as string[] };
        if (dto.status === MembershipStatus.SUSPENDED && member.role === OrganizationRole.OWNER) await this.assertNotLastActiveOwner(tx, organizationId);
        const ticketUpdates = dto.status === MembershipStatus.SUSPENDED ? await this.unassignTickets(tx, organizationId, userId) : [];
        const updated = await tx.organizationMember.update({ where: { organizationId_userId: { organizationId, userId } }, data: { status: dto.status }, select: MEMBER_SELECT });
        if (dto.status !== MembershipStatus.SUSPENDED) return { member: updated, ticketUpdates, sessionIds: [] };
        const sessions = await tx.authSession.findMany({ where: { userId, organizationId, revokedAt: null }, select: { id: true } });
        const revokedAt = new Date();
        await tx.authSession.updateMany({ where: { userId, organizationId, revokedAt: null }, data: { revokedAt } });
        await tx.refreshToken.updateMany({ where: { session: { userId, organizationId }, revokedAt: null }, data: { revokedAt } });
        return { member: updated, ticketUpdates, sessionIds: sessions.map(({ id }) => id) };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      result.sessionIds.forEach((sessionId) => this.socketRegistry.disconnectSession(sessionId));
      if (dto.status === MembershipStatus.SUSPENDED) this.socketRegistry.disconnectOrganizationSessions(userId, organizationId);
      await this.broadcastUnassignments(organizationId, userId, result.member.user, result.ticketUpdates);
      return this.toMember(result.member, (await this.ticketCounts(organizationId, [userId])).get(userId));
    } catch (error) { this.rethrowMutationError(error); }
  }

  async remove(organizationId: string, actor: AuthenticatedUser, userId: string) {
    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const member = await tx.organizationMember.findUnique({ where: { organizationId_userId: { organizationId, userId } }, select: MEMBER_SELECT });
        if (!member) throw new NotFoundException('Organization member not found');
        this.assertCanManageRole(actor, member.role, 'remove');
        const ticketUpdates = await this.unassignTickets(tx, organizationId, userId);
        const sessions = await tx.authSession.findMany({ where: { userId, organizationId, revokedAt: null }, select: { id: true } });
        const revokedAt = new Date();
        await tx.authSession.updateMany({ where: { userId, organizationId, revokedAt: null }, data: { revokedAt } });
        await tx.refreshToken.updateMany({ where: { session: { userId, organizationId }, revokedAt: null }, data: { revokedAt } });
        await tx.organizationMember.delete({ where: { organizationId_userId: { organizationId, userId } } });
        return { member, ticketUpdates, sessionIds: sessions.map(({ id }) => id) };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      result.sessionIds.forEach((sessionId) => this.socketRegistry.disconnectSession(sessionId));
      this.socketRegistry.disconnectOrganizationSessions(userId, organizationId);
      await this.broadcastUnassignments(organizationId, userId, result.member.user, result.ticketUpdates);
      return { message: 'Organization member removed successfully', userId, email: result.member.user.email, unassignedTicketCount: result.ticketUpdates.length };
    } catch (error) { this.rethrowMutationError(error); }
  }

  async getWorkload(organizationId: string, userId: string) {
    await this.findMember(organizationId, userId);
    const groups = await this.prisma.ticket.groupBy({
      by: ['status'], where: { organizationId, assignedToUserId: userId }, _count: { _all: true },
    });
    const counts = new Map(groups.map((group) => [group.status, group._count._all]));
    return {
      userId,
      totalAssignedTickets: groups.reduce((total, group) => total + group._count._all, 0),
      openTickets: (counts.get(TicketStatus.OPEN) ?? 0) + (counts.get(TicketStatus.IN_PROGRESS) ?? 0) + (counts.get(TicketStatus.WAITING_FOR_CUSTOMER) ?? 0),
      inProgressTickets: counts.get(TicketStatus.IN_PROGRESS) ?? 0,
      waitingForCustomerTickets: counts.get(TicketStatus.WAITING_FOR_CUSTOMER) ?? 0,
      resolvedTickets: counts.get(TicketStatus.RESOLVED) ?? 0,
      closedTickets: counts.get(TicketStatus.CLOSED) ?? 0,
    };
  }

  async getPerformance(organizationId: string, userId: string) {
    await this.findMember(organizationId, userId);
    const periodEnd = new Date();
    const periodStart = new Date(periodEnd.getTime() - 90 * 24 * 60 * 60 * 1000);
    const groups = await this.prisma.ticket.groupBy({
      by: ['status'], where: { organizationId, assignedToUserId: userId, createdAt: { gte: periodStart, lte: periodEnd } }, _count: { _all: true },
    });
    const byStatus = Object.fromEntries(groups.map((group) => [group.status, group._count._all]));
    const assigned = groups.reduce((total, group) => total + group._count._all, 0);
    const completed = (byStatus[TicketStatus.RESOLVED] ?? 0) + (byStatus[TicketStatus.CLOSED] ?? 0);
    return {
      userId,
      period: { start: periodStart, end: periodEnd, days: 90 },
      assignedTickets: assigned,
      completedTickets: completed,
      completionRatePercent: assigned === 0 ? 0 : Math.round((completed / assigned) * 10000) / 100,
      currentStatusCounts: byStatus,
      calculation: 'Based on tickets currently assigned to the member and created in the preceding 90 days. Completed means current status RESOLVED or CLOSED; status counts reflect current status.',
    };
  }

  private async findMember(organizationId: string, userId: string): Promise<MemberRow> {
    const member = await this.prisma.organizationMember.findUnique({ where: { organizationId_userId: { organizationId, userId } }, select: MEMBER_SELECT });
    if (!member) throw new NotFoundException('Organization member not found');
    return member;
  }

  private async ticketCounts(organizationId: string, userIds: string[]) {
    const output = new Map<string, { assigned: number; open: number }>();
    if (!userIds.length) return output;
    const groups = await this.prisma.ticket.groupBy({ by: ['assignedToUserId', 'status'], where: { organizationId, assignedToUserId: { in: userIds } }, _count: { _all: true } });
    for (const group of groups) {
      if (!group.assignedToUserId) continue;
      const count = output.get(group.assignedToUserId) ?? { assigned: 0, open: 0 };
      count.assigned += group._count._all;
      if (group.status !== TicketStatus.RESOLVED && group.status !== TicketStatus.CLOSED) count.open += group._count._all;
      output.set(group.assignedToUserId, count);
    }
    return output;
  }

  private toMember(member: MemberRow, counts = { assigned: 0, open: 0 }) {
    return {
      userId: member.user.id,
      firstName: member.user.firstName,
      lastName: member.user.lastName,
      email: member.user.email,
      role: member.role,
      status: member.status,
      joinedAt: member.joinedAt,
      assignedTicketCount: counts.assigned,
      openTicketCount: counts.open,
    };
  }

  private memberOrderBy(sortBy: QueryAgentsDto['sortBy'], sortOrder: 'asc' | 'desc'): Prisma.OrganizationMemberOrderByWithRelationInput {
    if (sortBy === 'email' || sortBy === 'firstName' || sortBy === 'lastName') return { user: { [sortBy]: sortOrder } };
    return { [sortBy ?? 'joinedAt']: sortOrder };
  }

  private async assertNotLastActiveOwner(tx: Prisma.TransactionClient, organizationId: string): Promise<void> {
    const activeOwners = await tx.organizationMember.count({ where: { organizationId, role: OrganizationRole.OWNER, status: MembershipStatus.ACTIVE } });
    if (activeOwners <= 1) throw new ConflictException('The last active owner cannot be demoted or suspended');
  }

  private assertCanInvite(actor: AuthenticatedUser, role: OrganizationRole): void {
    if (role === OrganizationRole.OWNER) throw new ForbiddenException('Owner invitations are not supported');
    if (actor.role === OrganizationRole.OWNER) return;
    if (actor.role === OrganizationRole.ADMIN && role === OrganizationRole.AGENT) return;
    throw new ForbiddenException('You do not have permission to invite this role');
  }

  private assertCanManageRole(actor: AuthenticatedUser, targetRole: OrganizationRole, action: 'manage' | 'remove' = 'manage'): void {
    if (actor.role === OrganizationRole.OWNER) {
      if (action === 'remove' && targetRole === OrganizationRole.OWNER) throw new ForbiddenException('Owners cannot be removed from the organization');
      return;
    }
    if (actor.role === OrganizationRole.ADMIN && targetRole === OrganizationRole.AGENT) return;
    throw new ForbiddenException('You do not have permission to manage this membership');
  }

  private async unassignTickets(tx: Prisma.TransactionClient, organizationId: string, userId: string): Promise<TicketReassignment[]> {
    const assigned = await tx.ticket.findMany({ where: { organizationId, assignedToUserId: userId }, select: { id: true } });
    if (!assigned.length) return [];
    const ids = assigned.map(({ id }) => id);
    await tx.ticket.updateMany({ where: { organizationId, assignedToUserId: userId }, data: { assignedToUserId: null } });
    return tx.ticket.findMany({ where: { organizationId, id: { in: ids } }, select: { id: true, updatedAt: true } });
  }

  private async broadcastUnassignments(_organizationId: string, userId: string, previousAssignee: MemberRow['user'], updates: TicketReassignment[]): Promise<void> {
    if (!this.ticketGateway || !updates.length) return;
    await Promise.allSettled(updates.map((ticket) => this.ticketGateway!.emitAssignment({
      ticketId: ticket.id,
      previousAssignment: { assignedToUserId: userId, assignedTo: previousAssignee },
      newAssignment: { assignedToUserId: null, assignedTo: null },
      updatedAt: ticket.updatedAt,
    })));
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private errorCode(error: unknown): string | undefined {
    if (typeof error === 'object' && error !== null && 'code' in error && typeof (error as { code?: unknown }).code === 'string') return (error as { code: string }).code;
    return undefined;
  }

  private rethrowMutationError(error: unknown): never {
    if (error instanceof NotFoundException || error instanceof ForbiddenException || error instanceof ConflictException || error instanceof BadRequestException) throw error;
    const code = this.errorCode(error);
    if (code === 'P2025' || code === 'P2023') throw new NotFoundException('Organization member not found');
    if (code === 'P2002' || code === 'P2034') throw new ConflictException('The membership changed concurrently; reload and try again');
    throw error;
  }
}
