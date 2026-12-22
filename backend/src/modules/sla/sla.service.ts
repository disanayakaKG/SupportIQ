import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { TicketPriority, TicketStatus, NotificationType, OrganizationRole } from '../../generated/prisma/enums';
import { PrismaService } from '../../database/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateSlaPolicyDto, UpdateSlaPolicyDto } from './dto/sla-policy.dto';

@Injectable()
export class SlaService {
  constructor(private readonly prisma: PrismaService) {}

  listPolicies(organizationId: string) { return this.prisma.sLAPolicy.findMany({ where: { organizationId }, orderBy: { priority: 'asc' } }); }
  async createPolicy(organizationId: string, dto: CreateSlaPolicyDto) {
    try { return await this.prisma.sLAPolicy.create({ data: { organizationId, name: dto.name, priority: dto.priority, firstResponseMinutes: dto.firstResponseMinutes, resolutionMinutes: dto.resolutionMinutes, warningThresholdPercent: dto.warningThresholdPercent ?? 80 } }); }
    catch (error) { if (this.code(error) === 'P2002') throw new ConflictException('An SLA policy already exists for this priority'); throw error; }
  }
  async updatePolicy(organizationId: string, id: string, dto: UpdateSlaPolicyDto) {
    const result = await this.prisma.sLAPolicy.updateMany({ where: { id, organizationId }, data: dto });
    if (!result.count) throw new NotFoundException('SLA policy not found');
    return this.prisma.sLAPolicy.findFirst({ where: { id, organizationId } });
  }
  async deactivatePolicy(organizationId: string, id: string) { return this.updatePolicy(organizationId, id, { isActive: false }); }

  async createTicketSla(tx: Prisma.TransactionClient, organizationId: string, ticket: { id: string; priority: TicketPriority; createdAt: Date }) {
    const policy = await tx.sLAPolicy.findFirst({ where: { organizationId, priority: ticket.priority, isActive: true } });
    if (!policy) return null;
    const due = (minutes: number) => new Date(ticket.createdAt.getTime() + minutes * 60_000);
    return tx.ticketSLA.create({ data: { organizationId, ticketId: ticket.id, policyId: policy.id, firstResponseMinutes: policy.firstResponseMinutes, resolutionMinutes: policy.resolutionMinutes, warningThresholdPercent: policy.warningThresholdPercent, firstResponseDueAt: due(policy.firstResponseMinutes), resolutionDueAt: due(policy.resolutionMinutes) } });
  }

  async recordFirstResponse(tx: Prisma.TransactionClient, organizationId: string, ticketId: string, at = new Date()) {
    const sla = await tx.ticketSLA.findFirst({ where: { organizationId, ticketId, firstRespondedAt: null }, select: { id: true, firstResponseDueAt: true } });
    if (sla) await tx.ticketSLA.updateMany({ where: { id: sla.id, firstRespondedAt: null }, data: { firstRespondedAt: at, ...(at > sla.firstResponseDueAt ? { firstResponseBreachedAt: at } : {}) } });
  }
  async recordResolution(tx: Prisma.TransactionClient, organizationId: string, ticketId: string, at = new Date()) {
    const sla = await tx.ticketSLA.findFirst({ where: { organizationId, ticketId, resolvedAt: null }, select: { id: true, resolutionDueAt: true } });
    if (sla) await tx.ticketSLA.updateMany({ where: { id: sla.id, resolvedAt: null }, data: { resolvedAt: at, ...(at > sla.resolutionDueAt ? { resolutionBreachedAt: at } : {}) } });
  }
  getTicketSla(organizationId: string, ticketId: string) { return this.prisma.ticketSLA.findFirst({ where: { organizationId, ticketId }, include: { policy: true } }).then((value) => { if (!value) throw new NotFoundException('Ticket SLA not found'); return value; }); }

  async report(organizationId: string) {
    const [total, responseBreaches, resolutionBreaches, responseMet, resolutionMet] = await Promise.all([
      this.prisma.ticketSLA.count({ where: { organizationId } }),
      this.prisma.ticketSLA.count({ where: { organizationId, firstResponseBreachedAt: { not: null } } }),
      this.prisma.ticketSLA.count({ where: { organizationId, resolutionBreachedAt: { not: null } } }),
      this.prisma.ticketSLA.count({ where: { organizationId, firstRespondedAt: { not: null }, firstResponseBreachedAt: null } }),
      this.prisma.ticketSLA.count({ where: { organizationId, resolvedAt: { not: null }, resolutionBreachedAt: null } }),
    ]);
    return { total, responseBreaches, resolutionBreaches, responseMet, resolutionMet, responseCompliancePercent: total ? Math.round(responseMet / total * 100) : 100, resolutionCompliancePercent: total ? Math.round(resolutionMet / total * 100) : 100 };
  }

  private code(error: unknown) { return typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : undefined; }
}

@Injectable()
export class SlaScheduler {
  private timer?: NodeJS.Timeout;
  private running = false;
  constructor(private readonly prisma: PrismaService, private readonly notifications: NotificationsService) {}
  onModuleInit() { this.timer = setInterval(() => void this.process().catch(() => undefined), 60_000); this.timer.unref?.(); void this.process().catch(() => undefined); }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }
  async process(now = new Date()) {
    if (this.running) return;
    this.running = true;
    try {
      const rows = await this.prisma.ticketSLA.findMany({ where: { ticket: { status: { notIn: [TicketStatus.RESOLVED, TicketStatus.CLOSED] } } }, take: 500, orderBy: { createdAt: 'asc' }, include: { ticket: { select: { id: true, subject: true, assignedToUserId: true, organizationId: true } } } });
      for (const row of rows) await this.processRow(row, now);
    } finally { this.running = false; }
  }
  private async processRow(row: any, now: Date) {
    for (const dimension of ['firstResponse', 'resolution'] as const) {
      const completed = dimension === 'firstResponse' ? row.firstRespondedAt : row.resolvedAt;
      if (completed) continue;
      const dueAt: Date = dimension === 'firstResponse' ? row.firstResponseDueAt : row.resolutionDueAt;
      const warningAt = new Date(dueAt.getTime() - (dimension === 'firstResponse' ? row.firstResponseMinutes : row.resolutionMinutes) * row.warningThresholdPercent * 600);
      const breach = now >= dueAt;
      if (!breach && now < warningAt) continue;
      const marker = dimension === 'firstResponse' ? breach ? 'firstResponseBreachedAt' : 'firstResponseWarningSentAt' : breach ? 'resolutionBreachedAt' : 'resolutionWarningSentAt';
      const result = await this.prisma.$transaction(async (tx) => {
        const claim = await tx.ticketSLA.updateMany({ where: { id: row.id, [marker]: null, ...(dimension === 'firstResponse' ? { firstRespondedAt: null } : { resolvedAt: null }) }, data: { [marker]: now } });
        if (!claim.count) return [];
        const recipients = row.ticket.assignedToUserId ? [row.ticket.assignedToUserId] : (await tx.organizationMember.findMany({ where: { organizationId: row.organizationId, role: { in: [OrganizationRole.OWNER, OrganizationRole.ADMIN] }, status: 'ACTIVE' }, select: { userId: true } })).map(({ userId }) => userId);
        const created = [];
        for (const recipientUserId of recipients) {
          const item = await this.notifications.createInTransaction(tx, { organizationId: row.organizationId, recipientUserId, ticketId: row.ticketId, type: breach ? NotificationType.SLA_BREACHED : NotificationType.SLA_WARNING, title: `SLA ${breach ? 'breached' : 'warning'}`, message: `${dimension === 'firstResponse' ? 'First response' : 'Resolution'} target for ${row.ticket.subject} ${breach ? 'has been breached' : 'is approaching'}.`, metadata: { ticketId: row.ticketId, dueAt: dueAt.toISOString(), dimension }, deduplicationKey: `sla:${row.id}:${dimension}:${breach ? 'breached' : 'warning'}` });
          if (item) created.push(item);
        }
        return created;
      });
      await Promise.all(result.map((item) => this.notifications.publish(item)));
    }
  }
}
