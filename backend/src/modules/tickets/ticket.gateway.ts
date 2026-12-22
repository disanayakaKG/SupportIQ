import {
  Ack,
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { isUUID } from 'class-validator';
import type { Server, Socket } from 'socket.io';
import { PrismaService } from '../../database/prisma.service';
import { OrganizationRole } from '../../generated/prisma/enums';
import { SessionSocketRegistry } from '../../common/realtime/session-socket-registry.service';
import { JwtStrategy, type JwtPayload } from '../auth/jwt.strategy';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-request.interface';
import type { SafeMessage } from './ticket-messages.service';
import type { SafeNotification } from '../notifications/notifications.service';
import { TICKET_SOCKET_EVENTS, type TicketAssignmentUpdatedEvent, type TicketPriorityUpdatedEvent, type TicketStatusUpdatedEvent } from './ticket-events';

function isAllowedOrigin(origin: string): boolean {
  const configured = process.env.WEBSOCKET_ALLOWED_ORIGINS ?? (process.env.NODE_ENV === 'production' ? '' : 'http://localhost:3001');
  return configured.split(',').map((item) => item.trim()).filter(Boolean).includes(origin);
}
const MAX_TICKET_ROOMS = 10;

type AuthenticatedSocket = Socket & { data: { user: AuthenticatedUser; jwt: JwtPayload } };
type RoomAck = { ok: true; ticketId: string } | { ok: false; code: string; message: string };

@Injectable()
@WebSocketGateway({
  cors: { origin: (origin, callback) => callback(null, !origin || isAllowedOrigin(origin)), credentials: true },
  transports: ['websocket', 'polling'],
  allowEIO3: false,
})
export class TicketGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnModuleInit, OnModuleDestroy {
  @WebSocketServer() private server!: Server;
  private revalidationTimer?: NodeJS.Timeout;

  constructor(
    private readonly jwtService: JwtService,
    private readonly jwtStrategy: JwtStrategy,
    private readonly prisma: PrismaService,
    private readonly registry: SessionSocketRegistry,
  ) {}

  afterInit(server: Server): void {
    server.use((socket, next) => {
      void this.authenticate(socket as AuthenticatedSocket).then(() => next()).catch(() => next(new Error('Authentication failed')));
    });
  }

  private async authenticate(socket: AuthenticatedSocket): Promise<void> {
    const origin = socket.handshake.headers.origin;
    if (origin && !isAllowedOrigin(origin)) throw new Error('Origin not allowed');
    const token: unknown = socket.handshake.auth?.token;
    if (typeof token !== 'string' || !token.trim()) throw new Error('Authentication failed');
    const payload = await this.jwtService.verifyAsync<JwtPayload>(token);
    if (typeof payload.exp !== 'number' || payload.exp <= Math.floor(Date.now() / 1000)) throw new Error('Authentication failed');
    const user = await this.jwtStrategy.validate(payload);
    socket.data.user = user;
    socket.data.jwt = payload;
  }

  handleConnection(client: Socket): void {
    const socket = client as AuthenticatedSocket;
    const identity = socket.data.user;
    const expiry = socket.data.jwt?.exp;
    if (!identity?.sessionId || typeof expiry !== 'number') {
      socket.disconnect(true);
      return;
    }
    this.registry.register(socket, identity.sessionId, identity.id, identity.organizationId);
    const enforceExpiry = () => {
      const remaining = expiry * 1000 - Date.now();
      if (remaining <= 0) { socket.disconnect(true); return; }
      const expiryTimer = setTimeout(enforceExpiry, Math.min(remaining, 2_147_000_000));
      expiryTimer.unref?.();
      socket.data.expiryTimer = expiryTimer;
    };
    enforceExpiry();
  }

  handleDisconnect(client: Socket): void {
    const socket = client as AuthenticatedSocket;
    const expiryTimer = socket.data?.expiryTimer as NodeJS.Timeout | undefined;
    if (expiryTimer) clearTimeout(expiryTimer);
    this.registry.unregister(client);
  }

  onModuleInit(): void {
    this.revalidationTimer = setInterval(() => void this.revalidateConnectedSockets(), 30_000);
    this.revalidationTimer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.revalidationTimer) clearInterval(this.revalidationTimer);
  }

  @SubscribeMessage('ticket:join')
  async joinTicket(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { ticketId?: unknown },
    @Ack() acknowledge: (response: RoomAck) => void,
  ): Promise<void> {
    const socket = client as AuthenticatedSocket;
    try {
      const user = await this.revalidateSocket(socket);
      const ticketId = payload?.ticketId;
      if (typeof ticketId !== 'string' || !isUUID(ticketId, 'all')) throw new RoomAccessError('INVALID_TICKET', 'Ticket id is invalid');
      const ticket = await this.prisma.ticket.findFirst({ where: { id: ticketId, organizationId: user.organizationId }, select: { id: true, assignedToUserId: true } });
      if (!ticket || !this.canAccessTicket(user, ticket.assignedToUserId)) throw new RoomAccessError('FORBIDDEN', 'You cannot join this ticket room');
      const room = this.roomName(user.organizationId, ticket.id);
      const joinedRooms = [...socket.rooms].filter((name) => name.startsWith('organization:') && name.includes(':ticket:'));
      if (!socket.rooms.has(room) && joinedRooms.length >= MAX_TICKET_ROOMS) throw new RoomAccessError('ROOM_LIMIT', 'Ticket room limit reached');
      await socket.join(room);
      acknowledge?.({ ok: true, ticketId });
    } catch (error) {
      const roomError = error instanceof RoomAccessError ? error : null;
      acknowledge?.({ ok: false, code: roomError?.code ?? 'UNAVAILABLE', message: roomError?.message ?? 'Ticket room is unavailable' });
    }
  }

  @SubscribeMessage('ticket:leave')
  async leaveTicket(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { ticketId?: unknown },
    @Ack() acknowledge: (response: RoomAck) => void,
  ): Promise<void> {
    const socket = client as AuthenticatedSocket;
    const ticketId = payload?.ticketId;
    if (typeof ticketId !== 'string' || !isUUID(ticketId, 'all')) {
      acknowledge?.({ ok: false, code: 'INVALID_TICKET', message: 'Ticket id is invalid' });
      return;
    }
    const user = socket.data?.user;
    if (user?.organizationId) await socket.leave(this.roomName(user.organizationId, ticketId));
    acknowledge?.({ ok: true, ticketId });
  }

  async emitMessage(message: SafeMessage): Promise<void> {
    await this.emitAuthorized(message.ticketId, TICKET_SOCKET_EVENTS.messageNew, message);
  }

  async emitNotification(notification: SafeNotification): Promise<void> {
    const record = await this.prisma.notification.findUnique({ where: { id: notification.id }, select: { organizationId: true, recipientUserId: true } });
    if (!record) return;
    const sockets = await this.server.in(this.notificationRoom(record.organizationId, record.recipientUserId)).fetchSockets();
    for (const client of sockets) {
      const socket = client as unknown as AuthenticatedSocket;
      try {
        const user = await this.revalidateSocket(socket);
        if (user.id === record.recipientUserId && user.organizationId === record.organizationId) client.emit('notification:new', notification);
        else client.leave(this.notificationRoom(record.organizationId, record.recipientUserId));
      } catch { client.disconnect(true); }
    }
  }

  @SubscribeMessage('notification:join')
  async joinNotifications(@ConnectedSocket() client: Socket, @Ack() acknowledge: (response: { ok: boolean }) => void): Promise<void> {
    try {
      const socket = client as AuthenticatedSocket;
      const user = await this.revalidateSocket(socket);
      await socket.join(this.notificationRoom(user.organizationId, user.id));
      acknowledge?.({ ok: true });
    } catch {
      acknowledge?.({ ok: false });
    }
  }

  @SubscribeMessage('notification:leave')
  async leaveNotifications(@ConnectedSocket() client: Socket, @Ack() acknowledge: (response: { ok: boolean }) => void): Promise<void> {
    const socket = client as AuthenticatedSocket;
    const user = socket.data?.user;
    if (user) await socket.leave(this.notificationRoom(user.organizationId, user.id));
    acknowledge?.({ ok: true });
  }

  async emitStatus(payload: TicketStatusUpdatedEvent): Promise<void> {
    await this.emitAuthorized(payload.ticketId, TICKET_SOCKET_EVENTS.statusUpdated, payload);
  }

  async emitPriority(payload: TicketPriorityUpdatedEvent): Promise<void> {
    await this.emitAuthorized(payload.ticketId, TICKET_SOCKET_EVENTS.priorityUpdated, payload);
  }

  async emitAssignment(payload: TicketAssignmentUpdatedEvent): Promise<void> {
    const ticket = await this.prisma.ticket.findFirst({ where: { id: payload.ticketId }, select: { organizationId: true, assignedToUserId: true } });
    if (!ticket) return;
    const room = this.roomName(ticket.organizationId, payload.ticketId);
    const recipients = await this.server.in(room).fetchSockets();
    await Promise.all(recipients.map(async (recipient) => {
      const socket = recipient as unknown as AuthenticatedSocket;
      try {
        const user = await this.revalidateSocket(socket);
        const isPrivileged = user.role === OrganizationRole.OWNER || user.role === OrganizationRole.ADMIN;
        const isNewAssignee = user.role === OrganizationRole.AGENT && ticket.assignedToUserId === user.id;
        const wasAssignee = user.role === OrganizationRole.AGENT && payload.previousAssignment.assignedToUserId === user.id;
        if (isPrivileged || isNewAssignee || wasAssignee) recipient.emit(TICKET_SOCKET_EVENTS.assignmentUpdated, payload);
        if (!this.canAccessTicket(user, ticket.assignedToUserId)) recipient.leave(room);
      } catch { recipient.disconnect(true); }
    }));
  }

  private async emitAuthorized(ticketId: string, event: string, payload: unknown): Promise<void> {
    const roomMatches = await this.prisma.ticket.findFirst({ where: { id: ticketId }, select: { organizationId: true, assignedToUserId: true } });
    if (!roomMatches) return;
    const room = this.roomName(roomMatches.organizationId, ticketId);
    const recipients = await this.server.in(room).fetchSockets();
    await Promise.all(recipients.map(async (recipient) => {
      const socket = recipient as unknown as AuthenticatedSocket;
      try {
        const user = await this.revalidateSocket(socket);
        if (!this.canAccessTicket(user, roomMatches.assignedToUserId)) {
          recipient.leave(room);
          return;
        }
        recipient.emit(event, payload);
      } catch {
        recipient.disconnect(true);
      }
    }));
  }

  private async revalidateConnectedSockets(): Promise<void> {
    for (const client of this.registry.sockets()) {
      const socket = client as AuthenticatedSocket;
      try {
        const user = await this.revalidateSocket(socket);
        for (const room of [...socket.rooms].filter((name) => name.startsWith('organization:') && name.includes(':ticket:'))) {
          const ticketId = room.slice(room.lastIndexOf(':ticket:') + 8);
          const ticket = await this.prisma.ticket.findFirst({ where: { id: ticketId, organizationId: user.organizationId }, select: { assignedToUserId: true } });
          if (!ticket || !this.canAccessTicket(user, ticket.assignedToUserId)) await socket.leave(room);
        }
      } catch {
        socket.disconnect(true);
      }
    }
  }

  private async revalidateSocket(socket: AuthenticatedSocket): Promise<AuthenticatedUser> {
    const user = await this.jwtStrategy.validate(socket.data.jwt);
    if (user.id !== socket.data.user.id || user.sessionId !== socket.data.user.sessionId) throw new Error('Authentication failed');
    socket.data.user = user;
    return user;
  }

  private canAccessTicket(user: AuthenticatedUser, assignedToUserId: string | null): boolean {
    if (user.role === OrganizationRole.OWNER || user.role === OrganizationRole.ADMIN) return true;
    return user.role === OrganizationRole.AGENT && assignedToUserId === user.id;
  }

  private roomName(organizationId: string, ticketId: string): string {
    return `organization:${organizationId}:ticket:${ticketId}`;
  }

  private notificationRoom(organizationId: string, userId: string): string {
    return `organization:${organizationId}:user:${userId}:notifications`;
  }
}

class RoomAccessError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}
