import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { NotificationType } from '../../generated/prisma/enums';
import { PrismaService } from '../../database/prisma.service';
import { TicketGateway } from '../tickets/ticket.gateway';
import { QueryNotificationsDto } from './dto/query-notifications.dto';

export type NotificationInput = { organizationId: string; recipientUserId: string; type: NotificationType; title: string; message: string; ticketId?: string; metadata?: Prisma.InputJsonValue; deduplicationKey?: string };
export type SafeNotification = { id: string; type: NotificationType; title: string; message: string; ticketId: string | null; isRead: boolean; readAt: Date | null; createdAt: Date; metadata: Prisma.JsonValue | null };
const SAFE = { id: true, type: true, title: true, message: true, ticketId: true, isRead: true, readAt: true, createdAt: true, metadata: true } as const;

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService, private readonly gateway: TicketGateway) {}

  async createNotification(input: NotificationInput): Promise<SafeNotification | null> {
    const result = await this.prisma.$transaction((tx) => this.createInTransaction(tx, input));
    if (result) await this.publish(result);
    return result;
  }

  async createInTransaction(tx: Prisma.TransactionClient, input: NotificationInput): Promise<SafeNotification | null> {
    const membership = await tx.organizationMember.findFirst({ where: { organizationId: input.organizationId, userId: input.recipientUserId, status: 'ACTIVE', user: { status: 'ACTIVE' } }, select: { userId: true } });
    if (!membership) return null;
    if (input.ticketId && !await tx.ticket.findFirst({ where: { id: input.ticketId, organizationId: input.organizationId }, select: { id: true } })) return null;
    if (input.deduplicationKey) {
      const existing = await tx.notification.findFirst({ where: { organizationId: input.organizationId, recipientUserId: input.recipientUserId, deduplicationKey: input.deduplicationKey }, select: SAFE });
      if (existing) return null;
    }
    try {
      return await tx.notification.create({ data: { organizationId: input.organizationId, recipientUserId: input.recipientUserId, ticketId: input.ticketId, type: input.type, title: input.title, message: input.message, metadata: input.metadata, deduplicationKey: input.deduplicationKey }, select: SAFE });
    } catch (error) {
      if (input.deduplicationKey && typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002') return null;
      throw error;
    }
  }

  async publish(notification: SafeNotification): Promise<void> {
    try { await this.gateway.emitNotification(notification); } catch { /* Persisted notification remains available through REST. */ }
  }

  async findAll(userId: string, organizationId: string, query: QueryNotificationsDto) {
    const page = query.page ?? 1, limit = query.limit ?? 20;
    const where = { recipientUserId: userId, organizationId, ...(query.isRead === undefined ? {} : { isRead: query.isRead }), ...(query.type ? { type: query.type } : {}) };
    const [data, totalCount] = await Promise.all([
      this.prisma.notification.findMany({ where, select: SAFE, orderBy: { createdAt: query.sortOrder === 'asc' ? 'asc' : 'desc' }, skip: (page - 1) * limit, take: limit }),
      this.prisma.notification.count({ where }),
    ]);
    return { data, meta: { totalCount, currentPage: page, limit, totalPages: totalCount ? Math.ceil(totalCount / limit) : 0 } };
  }

  unreadCount(userId: string, organizationId: string) { return this.prisma.notification.count({ where: { recipientUserId: userId, organizationId, isRead: false } }).then((unreadCount) => ({ unreadCount })); }

  async markRead(userId: string, organizationId: string, id: string): Promise<SafeNotification> {
    const item = await this.prisma.notification.findFirst({ where: { id, recipientUserId: userId, organizationId }, select: SAFE });
    if (!item) throw new NotFoundException('Notification not found');
    if (item.isRead) return item;
    return this.prisma.notification.update({ where: { id }, data: { isRead: true, readAt: new Date() }, select: SAFE });
  }

  async markAllRead(userId: string, organizationId: string) {
    const result = await this.prisma.notification.updateMany({ where: { recipientUserId: userId, organizationId, isRead: false }, data: { isRead: true, readAt: new Date() } });
    return { updatedCount: result.count };
  }

  async remove(userId: string, organizationId: string, id: string) {
    const result = await this.prisma.notification.deleteMany({ where: { id, recipientUserId: userId, organizationId } });
    if (!result.count) throw new NotFoundException('Notification not found');
    return { id, deleted: true };
  }
}
