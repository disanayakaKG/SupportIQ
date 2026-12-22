import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { MessageSenderType, TicketStatus } from '../../generated/prisma/enums';
import { PrismaService } from '../../database/prisma.service';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-request.interface';
import { CreateMessageDto } from './dto/create-message.dto';
import { QueryMessagesDto } from './dto/query-messages.dto';
import { TicketGateway } from './ticket.gateway';
import { SlaService } from '../sla/sla.service';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationType } from '../../generated/prisma/enums';

const MESSAGE_INCLUDE = {
  senderUser: { select: { id: true, firstName: true, lastName: true, email: true } },
  senderCustomer: { select: { id: true, name: true, email: true } },
} as const;

type MessageWithSender = Prisma.TicketMessageGetPayload<{ include: typeof MESSAGE_INCLUDE }>;
export type SafeMessage = {
  id: string;
  ticketId: string;
  senderType: MessageSenderType;
  body: string;
  createdAt: Date;
  sender: { id: string; name: string; email: string } | { type: 'AI' | 'SYSTEM' } | null;
};
export type PaginatedMessagesResponse = {
  data: SafeMessage[];
  meta: { totalCount: number; currentPage: number; limit: number; totalPages: number };
};

@Injectable()
export class TicketMessagesService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly gateway?: TicketGateway,
    @Optional() private readonly sla?: SlaService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  async findMessages(
    ticketId: string,
    organizationId: string,
    query: QueryMessagesDto,
    actor: AuthenticatedUser,
  ): Promise<PaginatedMessagesResponse> {
    const ticket = await this.findTicket(ticketId, organizationId);
    this.assertCanView(ticket, actor);

    const page = query.page ?? 1;
    const limit = query.limit ?? 50;
    const sortOrder = query.sortOrder ?? 'asc';
    const where: Prisma.TicketMessageWhereInput = { ticketId };
    const [messages, totalCount] = await Promise.all([
      this.prisma.ticketMessage.findMany({
        where,
        orderBy: [{ createdAt: sortOrder }, { id: sortOrder }],
        skip: (page - 1) * limit,
        take: limit,
        include: MESSAGE_INCLUDE,
      }),
      this.prisma.ticketMessage.count({ where }),
    ]);

    return {
      data: messages.map((message) => this.toSafeMessage(message)),
      meta: {
        totalCount,
        currentPage: page,
        limit,
        totalPages: totalCount === 0 ? 0 : Math.ceil(totalCount / limit),
      },
    };
  }

  async createAgentMessage(
    ticketId: string,
    organizationId: string,
    dto: CreateMessageDto,
    actor: AuthenticatedUser,
  ): Promise<SafeMessage> {
    try {
      const message = await this.prisma.$transaction(async (tx) => {
        const ticket = await tx.ticket.findFirst({
          where: { id: ticketId, organizationId },
          select: { id: true, assignedToUserId: true, status: true, subject: true },
        });
        if (!ticket) throw new NotFoundException('Ticket not found');
        this.assertCanReply(ticket, actor);
        if (ticket.status === TicketStatus.CLOSED) {
          throw new ConflictException('Cannot send a reply to a closed ticket');
        }
        const message = await tx.ticketMessage.create({
          data: {
            ticketId: ticket.id,
            senderType: MessageSenderType.AGENT,
            senderUserId: actor.id,
            senderCustomerId: null,
            body: dto.body.trim(),
          },
          include: MESSAGE_INCLUDE,
        });
        await this.sla?.recordFirstResponse(tx, organizationId, ticketId, message.createdAt);
        return { message, ticket };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

      const safeMessage = this.toSafeMessage(message.message);
      try { await this.gateway?.emitMessage(safeMessage); } catch { /* Persistence is authoritative; a failed broadcast is recovered over REST. */ }
      if (message.ticket.assignedToUserId && message.ticket.assignedToUserId !== actor.id) await this.notifications?.createNotification({ organizationId, recipientUserId: message.ticket.assignedToUserId, type: NotificationType.NEW_TICKET_MESSAGE, title: 'New ticket reply', message: `A reply was added to ${message.ticket.subject}.`, ticketId, deduplicationKey: `ticket:${ticketId}:message:${message.message.id}` }).catch(() => null);
      return safeMessage;
    } catch (error) {
      if (error instanceof NotFoundException || error instanceof ForbiddenException || error instanceof ConflictException) throw error;
      const code = this.errorCode(error);
      if (code === 'P2025' || code === 'P2023' || code === 'P2003') {
        throw new NotFoundException('Ticket not found');
      }
      if (code === 'P2002' || code === 'P2034') {
        throw new ConflictException('The reply could not be saved because the ticket changed. Please try again.');
      }
      throw error;
    }
  }

  private async findTicket(ticketId: string, organizationId: string) {
    try {
      const ticket = await this.prisma.ticket.findFirst({
        where: { id: ticketId, organizationId },
        select: { id: true, assignedToUserId: true, status: true },
      });
      if (!ticket) throw new NotFoundException('Ticket not found');
      return ticket;
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      if (this.errorCode(error) === 'P2023') throw new NotFoundException('Ticket not found');
      throw error;
    }
  }

  private assertCanView(
    _ticket: { id: string; assignedToUserId: string | null; status: TicketStatus },
    actor: AuthenticatedUser,
  ): void {
    // The existing ticket detail policy grants every active organization member
    // access to tickets in their tenant. JwtStrategy revalidates membership/role.
    if (actor.role !== 'OWNER' && actor.role !== 'ADMIN' && actor.role !== 'AGENT') {
      throw new ForbiddenException('Insufficient role to view this conversation');
    }
  }

  private assertCanReply(
    ticket: { id: string; assignedToUserId: string | null; status: TicketStatus },
    actor: AuthenticatedUser,
  ): void {
    if (actor.role === 'AGENT' && ticket.assignedToUserId !== actor.id) {
      throw new ForbiddenException('Agents can reply only to tickets assigned to them');
    }
    if (actor.role !== 'OWNER' && actor.role !== 'ADMIN' && actor.role !== 'AGENT') {
      throw new ForbiddenException('Insufficient role to reply to this ticket');
    }
  }

  private toSafeMessage(message: MessageWithSender): SafeMessage {
    let sender: SafeMessage['sender'] = null;
    if (message.senderType === MessageSenderType.AGENT && message.senderUser) {
      sender = {
        id: message.senderUser.id,
        name: `${message.senderUser.firstName} ${message.senderUser.lastName}`.trim(),
        email: message.senderUser.email,
      };
    } else if (message.senderType === MessageSenderType.CUSTOMER && message.senderCustomer) {
      sender = {
        id: message.senderCustomer.id,
        name: message.senderCustomer.name,
        email: message.senderCustomer.email,
      };
    } else if (message.senderType === MessageSenderType.AI || message.senderType === MessageSenderType.SYSTEM) {
      sender = { type: message.senderType };
    }
    return {
      id: message.id,
      ticketId: message.ticketId,
      senderType: message.senderType,
      body: message.body,
      createdAt: message.createdAt,
      sender,
    };
  }

  private errorCode(error: unknown): string | undefined {
    if (typeof error === 'object' && error !== null && 'code' in error && typeof (error as { code?: unknown }).code === 'string') {
      return (error as { code: string }).code;
    }
    return undefined;
  }
}
