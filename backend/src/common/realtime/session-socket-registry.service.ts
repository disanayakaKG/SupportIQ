import { Injectable } from '@nestjs/common';
import type { Socket } from 'socket.io';

@Injectable()
export class SessionSocketRegistry {
  private readonly bySession = new Map<string, Set<Socket>>();
  private readonly socketOwners = new Map<string, { sessionId: string; userId: string; organizationId?: string }>();
  private readonly bySocketId = new Map<string, Socket>();

  register(socket: Socket, sessionId: string, userId: string, organizationId?: string): void {
    const sockets = this.bySession.get(sessionId) ?? new Set<Socket>();
    sockets.add(socket);
    this.bySession.set(sessionId, sockets);
    this.socketOwners.set(socket.id, { sessionId, userId, organizationId });
    this.bySocketId.set(socket.id, socket);
  }

  unregister(socket: Socket): void {
    const owner = this.socketOwners.get(socket.id);
    if (!owner) return;
    this.socketOwners.delete(socket.id);
    this.bySocketId.delete(socket.id);
    const sockets = this.bySession.get(owner.sessionId);
    sockets?.delete(socket);
    if (sockets?.size === 0) this.bySession.delete(owner.sessionId);
  }

  disconnectSession(sessionId: string): void {
    for (const socket of this.bySession.get(sessionId) ?? []) socket.disconnect(true);
  }

  disconnectUserSessions(userId: string): void {
    for (const [sessionId, sockets] of this.bySession) {
      if ([...sockets].some((socket) => this.socketOwners.get(socket.id)?.userId === userId)) {
        this.disconnectSession(sessionId);
      }
    }
  }

  disconnectOrganizationSessions(userId: string, organizationId: string): void {
    for (const [sessionId, sockets] of this.bySession) {
      if ([...sockets].some((socket) => {
        const owner = this.socketOwners.get(socket.id);
        return owner?.userId === userId && owner.organizationId === organizationId;
      })) this.disconnectSession(sessionId);
    }
  }

  sockets(): Socket[] {
    return [...this.bySocketId.values()];
  }
}
