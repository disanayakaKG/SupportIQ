import {
  ConflictException,
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import {
  OrganizationRole,
  MembershipStatus,
  TicketPriority,
  TicketStatus,
  UserStatus,
} from '../../generated/prisma/enums';
import { PrismaService } from '../../database/prisma.service';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-request.interface';
import { CreateTicketDto } from './dto/create-ticket.dto';
import { QueryTicketsDto, SortOrder, TicketSortField } from './dto/query-tickets.dto';
import { UpdateTicketPriorityDto } from './dto/update-ticket-priority.dto';
import { UpdateTicketStatusDto } from './dto/update-ticket-status.dto';
import { UpdateTicketDto } from './dto/update-ticket.dto';
import { TicketGateway } from './ticket.gateway';
import { SlaService } from '../sla/sla.service';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationType } from '../../generated/prisma/enums';

const TICKET_INCLUDE = {
  customer: { select: { id: true, name: true, email: true } },
  assignedTo: { select: { id: true, firstName: true, lastName: true, email: true } },
  _count: { select: { messages: true } },
} as const;

export type TicketRecord = Prisma.TicketGetPayload<{ include: typeof TICKET_INCLUDE }>;
export type PaginatedTicketsResponse = {
  data: TicketRecord[];
  meta: { totalCount: number; currentPage: number; limit: number; totalPages: number };
};

const STATUS_TRANSITIONS: Record<TicketStatus, readonly TicketStatus[]> = {
  [TicketStatus.OPEN]: [TicketStatus.IN_PROGRESS, TicketStatus.RESOLVED, TicketStatus.CLOSED],
  [TicketStatus.IN_PROGRESS]: [TicketStatus.OPEN, TicketStatus.WAITING_FOR_CUSTOMER, TicketStatus.RESOLVED, TicketStatus.CLOSED],
  [TicketStatus.WAITING_FOR_CUSTOMER]: [TicketStatus.OPEN, TicketStatus.IN_PROGRESS, TicketStatus.RESOLVED, TicketStatus.CLOSED],
  [TicketStatus.RESOLVED]: [TicketStatus.OPEN, TicketStatus.CLOSED],
  [TicketStatus.CLOSED]: [TicketStatus.OPEN],
};

type Actor = Pick<AuthenticatedUser, 'id' | 'role'> & Partial<Pick<AuthenticatedUser, 'email'>>;

@Injectable()
export class TicketsService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly gateway?: TicketGateway,
    @Optional() private readonly sla?: SlaService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  async create(organizationId: string, dto: CreateTicketDto, actor?: AuthenticatedUser): Promise<TicketRecord> {
    const customer = await this.findCustomer(organizationId, dto.customerId);
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const ticket = await tx.ticket.create({
        data: {
          organizationId,
          customerId: customer.id,
          subject: dto.subject.trim(),
          description: dto.description.trim(),
          priority: dto.priority ?? TicketPriority.MEDIUM,
          channel: dto.channel ?? 'WEB',
          status: TicketStatus.OPEN,
          assignedToUserId: null,
        },
        include: TICKET_INCLUDE,
        });
        await this.sla?.createTicketSla(tx, organizationId, ticket);
        return ticket;
      });
      if (actor && this.notifications) {
        const members = await this.prisma.organizationMember.findMany({ where: { organizationId, role: { in: [OrganizationRole.OWNER, OrganizationRole.ADMIN] }, status: MembershipStatus.ACTIVE, userId: { not: actor.id } }, select: { userId: true } });
        await Promise.allSettled(members.map(({ userId }) => this.notifications!.createNotification({ organizationId, recipientUserId: userId, type: NotificationType.TICKET_CREATED, title: 'New ticket created', message: `Ticket ${created.subject} was created.`, ticketId: created.id, deduplicationKey: `ticket:${created.id}:created:${userId}` })));
      }
      return created;
    } catch (error) {
      const code = this.errorCode(error);
      if (code === 'P2003' || code === 'P2023') throw new NotFoundException('Customer not found');
      if (code === 'P2002') throw new ConflictException('Ticket could not be created due to a conflict');
      throw error;
    }
  }

  async findAll(organizationId: string, query: QueryTicketsDto): Promise<PaginatedTicketsResponse> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 10;
    const search = query.search?.trim();
    const sortBy: TicketSortField = query.sortBy ?? 'createdAt';
    const sortOrder: SortOrder = query.sortOrder ?? 'desc';
    const where: Prisma.TicketWhereInput = {
      organizationId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.priority ? { priority: query.priority } : {}),
      ...(query.channel ? { channel: query.channel } : {}),
      ...(query.customerId ? { customerId: query.customerId } : {}),
      ...(query.assignedToUserId ? { assignedToUserId: query.assignedToUserId } : {}),
      ...(search ? {
        OR: [
          { subject: { contains: search, mode: 'insensitive' } },
          { description: { contains: search, mode: 'insensitive' } },
          { customer: { is: { name: { contains: search, mode: 'insensitive' } } } },
          { customer: { is: { email: { contains: search, mode: 'insensitive' } } } },
        ],
      } : {}),
    };
    const orderBy: Prisma.TicketOrderByWithRelationInput = { [sortBy]: sortOrder };
    const [data, totalCount] = await Promise.all([
      this.prisma.ticket.findMany({ where, orderBy, skip: (page - 1) * limit, take: limit, include: TICKET_INCLUDE }),
      this.prisma.ticket.count({ where }),
    ]);
    return { data, meta: { totalCount, currentPage: page, limit, totalPages: totalCount === 0 ? 0 : Math.ceil(totalCount / limit) } };
  }

  async findOne(organizationId: string, id: string): Promise<TicketRecord> {
    let ticket: TicketRecord | null;
    try {
      ticket = await this.prisma.ticket.findFirst({ where: { id, organizationId }, include: TICKET_INCLUDE });
    } catch (error) {
      if (this.errorCode(error) === 'P2023') throw new NotFoundException('Ticket not found');
      throw error;
    }
    if (!ticket) throw new NotFoundException('Ticket not found');
    return ticket;
  }

  async update(organizationId: string, id: string, dto: UpdateTicketDto, actor: Actor): Promise<TicketRecord> {
    const existing = await this.findOne(organizationId, id);
    this.assertCanManageAssignedTicket(existing, actor);
    const data: Prisma.TicketUpdateManyMutationInput = {};
    if (dto.subject !== undefined) data.subject = dto.subject.trim();
    if (dto.description !== undefined) data.description = dto.description.trim();
    if (dto.channel !== undefined) data.channel = dto.channel;
    if (Object.keys(data).length === 0) return existing;
    try {
      const result = await this.prisma.ticket.updateMany({ where: { id, organizationId }, data });
      if (!result.count) throw new NotFoundException('Ticket not found');
    } catch (error) {
      const code = this.errorCode(error);
      if (code === 'P2025' || code === 'P2023') throw new NotFoundException('Ticket not found');
      if (code === 'P2002') throw new ConflictException('Ticket update conflicts with existing data');
      throw error;
    }
    return this.findOne(organizationId, id);
  }

  async remove(organizationId: string, id: string, actor: Actor): Promise<{ message: string; id: string }> {
    this.assertAdmin(actor);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const ticket = await tx.ticket.findFirst({ where: { id, organizationId }, select: { id: true } });
        if (!ticket) throw new NotFoundException('Ticket not found');
        const messageCount = await tx.ticketMessage.count({ where: { ticketId: id } });
        if (messageCount > 0) throw new ConflictException('Ticket cannot be deleted while conversation messages are associated');
        const deleted = await tx.ticket.deleteMany({ where: { id, organizationId } });
        if (!deleted.count) throw new NotFoundException('Ticket not found');
        return { message: 'Ticket deleted successfully', id };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      const code = this.errorCode(error);
      if (code === 'P2003' || code === 'P2034') throw new ConflictException('Ticket cannot be deleted while related records are associated');
      if (code === 'P2025' || code === 'P2023') throw new NotFoundException('Ticket not found');
      throw error;
    }
  }

  async assignTicket(organizationId: string, id: string, assignedToUserId: string | null, actor: Actor): Promise<TicketRecord> {
    this.assertAdmin(actor);
    let existing: TicketRecord;
    let updated: TicketRecord;
    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const current = await tx.ticket.findFirst({ where: { id, organizationId }, include: TICKET_INCLUDE });
        if (!current) throw new NotFoundException('Ticket not found');
        if (assignedToUserId !== null) {
          const agent = await tx.organizationMember.findFirst({
            where: { organizationId, userId: assignedToUserId, role: OrganizationRole.AGENT, status: MembershipStatus.ACTIVE, user: { status: UserStatus.ACTIVE } },
            select: { userId: true },
          });
          if (!agent) throw new NotFoundException('Active agent not found in this organization');
        }
        if (current.assignedToUserId === assignedToUserId) return { current, updated: current };
        const changed = await tx.ticket.updateMany({ where: { id, organizationId }, data: { assignedToUserId } });
        if (!changed.count) throw new NotFoundException('Ticket not found');
        const refreshed = await tx.ticket.findFirst({ where: { id, organizationId }, include: TICKET_INCLUDE });
        if (!refreshed) throw new NotFoundException('Ticket not found');
        return { current, updated: refreshed };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      existing = result.current;
      updated = result.updated;
    } catch (error) {
      if (error instanceof NotFoundException || error instanceof ForbiddenException) throw error;
      const code = this.errorCode(error);
      if (code === 'P2025' || code === 'P2023') throw new NotFoundException('Ticket or agent not found');
      if (code === 'P2003') throw new NotFoundException('Agent not found in this organization');
      if (code === 'P2034') throw new ConflictException('Ticket assignment changed concurrently; reload and try again');
      throw error;
    }
    if (existing.assignedToUserId !== updated.assignedToUserId) {
      try {
        await this.gateway?.emitAssignment({
          ticketId: id,
          previousAssignment: { assignedToUserId: existing.assignedToUserId, assignedTo: existing.assignedTo },
          newAssignment: { assignedToUserId: updated.assignedToUserId, assignedTo: updated.assignedTo },
          updatedAt: updated.updatedAt,
        });
      } catch { /* The persisted ticket remains authoritative if broadcasting is unavailable. */ }
      if (updated.assignedToUserId) await this.notifications?.createNotification({ organizationId, recipientUserId: updated.assignedToUserId, type: existing.assignedToUserId ? NotificationType.TICKET_REASSIGNED : NotificationType.TICKET_ASSIGNED, title: existing.assignedToUserId ? 'Ticket reassigned' : 'Ticket assigned', message: `You were assigned ${updated.subject}.`, ticketId: id, deduplicationKey: `ticket:${id}:assignment:${updated.updatedAt.toISOString()}` }).catch(() => null);
    }
    return updated;
  }

  async updateStatus(organizationId: string, id: string, dto: UpdateTicketStatusDto, actor: Actor): Promise<TicketRecord> {
    const existing = await this.findOne(organizationId, id);
    this.assertCanManageAssignedTicket(existing, actor);
    if (existing.status !== dto.status && !STATUS_TRANSITIONS[existing.status].includes(dto.status)) {
      throw new BadRequestException(`Ticket cannot transition from ${existing.status} to ${dto.status}`);
    }
    const resolvedAt = dto.status === TicketStatus.RESOLVED
      ? existing.status === TicketStatus.RESOLVED ? existing.resolvedAt : new Date()
      : null;
    await this.prisma.$transaction(async (tx) => {
      const changed = await tx.ticket.updateMany({ where: { id, organizationId }, data: { status: dto.status, resolvedAt } });
      if (!changed.count) throw new NotFoundException('Ticket not found');
      if ((dto.status === TicketStatus.RESOLVED || dto.status === TicketStatus.CLOSED) && existing.status !== TicketStatus.RESOLVED && existing.status !== TicketStatus.CLOSED) await this.sla?.recordResolution(tx, organizationId, id);
    });
    const updated = await this.findOne(organizationId, id);
    if (existing.status !== updated.status) {
      try {
        await this.gateway?.emitStatus({ ticketId: id, previousStatus: existing.status, newStatus: updated.status, updatedAt: updated.updatedAt, updatedBy: { id: actor.id, ...(actor.email ? { email: actor.email } : {}) } });
      } catch { /* REST remains authoritative when a live broadcast cannot be delivered. */ }
      if (updated.assignedToUserId && updated.assignedToUserId !== actor.id) await this.notifications?.createNotification({ organizationId, recipientUserId: updated.assignedToUserId, type: NotificationType.TICKET_STATUS_CHANGED, title: 'Ticket status changed', message: `${updated.subject} is now ${updated.status.toLowerCase().replaceAll('_', ' ')}.`, ticketId: id, deduplicationKey: `ticket:${id}:status:${updated.updatedAt.toISOString()}` }).catch(() => null);
    }
    return updated;
  }

  async updatePriority(organizationId: string, id: string, dto: UpdateTicketPriorityDto, actor: Actor): Promise<TicketRecord> {
    const existing = await this.findOne(organizationId, id);
    this.assertCanManageAssignedTicket(existing, actor);
    await this.updateScoped(organizationId, id, { priority: dto.priority });
    const updated = await this.findOne(organizationId, id);
    if (existing.priority !== updated.priority) {
      try {
        await this.gateway?.emitPriority({ ticketId: id, previousPriority: existing.priority, newPriority: updated.priority, updatedAt: updated.updatedAt });
      } catch { /* REST remains authoritative when a live broadcast cannot be delivered. */ }
      if (updated.assignedToUserId && updated.assignedToUserId !== actor.id) await this.notifications?.createNotification({ organizationId, recipientUserId: updated.assignedToUserId, type: NotificationType.TICKET_PRIORITY_CHANGED, title: 'Ticket priority changed', message: `${updated.subject} is now ${updated.priority.toLowerCase()} priority.`, ticketId: id, deduplicationKey: `ticket:${id}:priority:${updated.updatedAt.toISOString()}` }).catch(() => null);
    }
    return updated;
  }

  private async findCustomer(organizationId: string, customerId: string) {
    let customer;
    try {
      customer = await this.prisma.customer.findFirst({ where: { id: customerId, organizationId }, select: { id: true } });
    } catch (error) {
      if (this.errorCode(error) === 'P2023') throw new NotFoundException('Customer not found');
      throw error;
    }
    if (!customer) throw new NotFoundException('Customer not found');
    return customer;
  }

  private async updateScoped(organizationId: string, id: string, data: Prisma.TicketUpdateManyMutationInput): Promise<void> {
    try {
      const result = await this.prisma.ticket.updateMany({ where: { id, organizationId }, data });
      if (!result.count) throw new NotFoundException('Ticket not found');
    } catch (error) {
      const code = this.errorCode(error);
      if (code === 'P2025' || code === 'P2023') throw new NotFoundException('Ticket not found');
      if (code === 'P2003') throw new ConflictException('Ticket update conflicts with related records');
      throw error;
    }
  }

  private assertAdmin(actor: Actor): void {
    if (actor.role !== 'OWNER' && actor.role !== 'ADMIN') throw new ForbiddenException('Only organization owners and admins can perform this action');
  }

  private assertCanManageAssignedTicket(ticket: TicketRecord, actor: Actor): void {
    if (actor.role === 'AGENT' && ticket.assignedToUserId !== actor.id) {
      throw new ForbiddenException('Agents can modify only tickets assigned to them');
    }
    if (actor.role !== 'AGENT' && actor.role !== 'OWNER' && actor.role !== 'ADMIN') {
      throw new ForbiddenException('Insufficient role to modify this ticket');
    }
  }

  private errorCode(error: unknown): string | undefined {
    if (typeof error === 'object' && error !== null && 'code' in error && typeof (error as { code?: unknown }).code === 'string') {
      return (error as { code: string }).code;
    }
    return undefined;
  }
}
