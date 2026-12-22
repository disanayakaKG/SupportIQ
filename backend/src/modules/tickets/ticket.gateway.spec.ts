import { TicketGateway } from './ticket.gateway';
import { SessionSocketRegistry } from '../../common/realtime/session-socket-registry.service';
import { OrganizationRole } from '../../generated/prisma/enums';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-request.interface';

const owner: AuthenticatedUser = { id: 'user-owner', email: 'owner@example.test', organizationId: 'org-1', role: OrganizationRole.OWNER, sessionId: 'session-1' };
const agent: AuthenticatedUser = { ...owner, id: 'agent-1', role: OrganizationRole.AGENT, sessionId: 'session-agent' };
const ticketId = '11111111-1111-4111-8111-111111111111';

function makeSocket(user: AuthenticatedUser | null = owner) {
  const socket: any = {
    id: `socket-${user?.id ?? 'none'}`,
    handshake: { auth: { token: 'jwt-token' }, headers: { origin: 'http://localhost:3001' } },
    data: user ? { user, jwt: { sub: user.id, organizationId: user.organizationId, sid: user.sessionId, exp: Math.floor(Date.now() / 1000) + 60 } } : {},
    rooms: new Set<string>([`socket-${user?.id ?? 'none'}`]),
    join: jest.fn(async (room: string) => { socket.rooms.add(room); }),
    leave: jest.fn((room: string) => { socket.rooms.delete(room); }),
    emit: jest.fn(),
    disconnect: jest.fn(),
  };
  return socket;
}

describe('TicketGateway security and event delivery', () => {
  const jwtService = { verifyAsync: jest.fn() };
  const strategy = { validate: jest.fn() };
  const prisma = { ticket: { findFirst: jest.fn() } };
  let registry: SessionSocketRegistry;
  let gateway: TicketGateway;
  let middleware: (socket: any, next: (error?: Error) => void) => void;

  beforeEach(() => {
    jest.clearAllMocks();
    registry = new SessionSocketRegistry();
    gateway = new TicketGateway(jwtService as any, strategy as any, prisma as any, registry);
    gateway.afterInit({ use: (handler: typeof middleware) => { middleware = handler; } } as any);
    jwtService.verifyAsync.mockResolvedValue({ sub: owner.id, organizationId: owner.organizationId, sid: owner.sessionId, exp: Math.floor(Date.now() / 1000) + 60 });
    strategy.validate.mockResolvedValue(owner);
    prisma.ticket.findFirst.mockResolvedValue({ id: ticketId, organizationId: owner.organizationId, assignedToUserId: agent.id });
  });

  it('authenticates handshake bearer payload and registers the database-verified session', async () => {
    const socket = makeSocket();
    await new Promise<void>((resolve, reject) => middleware(socket, (error) => error ? reject(error) : resolve()));
    expect(jwtService.verifyAsync).toHaveBeenCalledWith('jwt-token');
    expect(strategy.validate).toHaveBeenCalled();
    expect(socket.data.user).toEqual(owner);
    gateway.handleConnection(socket);
    expect(registry.sockets()).toContain(socket);
    gateway.handleDisconnect(socket);
    expect(registry.sockets()).not.toContain(socket);
  });

  it('rejects missing, invalid, and expired handshake tokens with generic errors', async () => {
    const missing = makeSocket(); missing.handshake.auth = {};
    await new Promise<void>((resolve) => middleware(missing, (error) => { expect(error?.message).toBe('Authentication failed'); resolve(); }));
    jwtService.verifyAsync.mockRejectedValueOnce(new Error('signature detail'));
    const invalid = makeSocket();
    await new Promise<void>((resolve) => middleware(invalid, (error) => { expect(error?.message).toBe('Authentication failed'); resolve(); }));
    jwtService.verifyAsync.mockResolvedValueOnce({ sub: owner.id, organizationId: owner.organizationId, sid: owner.sessionId, exp: 1 });
    const expired = makeSocket();
    await new Promise<void>((resolve) => middleware(expired, (error) => { expect(error?.message).toBe('Authentication failed'); resolve(); }));
    expect(strategy.validate).not.toHaveBeenCalled();
  });

  it('allows owner/admin rooms and only an assigned agent room', async () => {
    const socket = makeSocket();
    const ack = jest.fn();
    await gateway.joinTicket(socket, { ticketId }, ack);
    expect(socket.join).toHaveBeenCalledWith(`organization:${owner.organizationId}:ticket:${ticketId}`);
    expect(ack).toHaveBeenCalledWith({ ok: true, ticketId });

    strategy.validate.mockResolvedValue(agent);
    const assigned = makeSocket(agent);
    await gateway.joinTicket(assigned, { ticketId }, ack);
    expect(ack).toHaveBeenLastCalledWith({ ok: true, ticketId });

    prisma.ticket.findFirst.mockResolvedValueOnce({ id: ticketId, organizationId: owner.organizationId, assignedToUserId: 'another-agent' });
    await gateway.joinTicket(assigned, { ticketId }, ack);
    expect(ack).toHaveBeenLastCalledWith({ ok: false, code: 'FORBIDDEN', message: 'You cannot join this ticket room' });
  });

  it('rejects invalid and cross-organization ticket rooms', async () => {
    const socket = makeSocket();
    const ack = jest.fn();
    await gateway.joinTicket(socket, { ticketId: 'not-a-uuid' }, ack);
    expect(ack).toHaveBeenLastCalledWith({ ok: false, code: 'INVALID_TICKET', message: 'Ticket id is invalid' });
    prisma.ticket.findFirst.mockResolvedValueOnce(null);
    await gateway.joinTicket(socket, { ticketId }, ack);
    expect(ack).toHaveBeenLastCalledWith({ ok: false, code: 'FORBIDDEN', message: 'You cannot join this ticket room' });
  });

  it('prunes former assignees and emits persisted event payloads only to currently authorized room sockets', async () => {
    const socket = makeSocket(agent);
    const room = `organization:${owner.organizationId}:ticket:${ticketId}`;
    socket.rooms.add(room);
    const io = { in: jest.fn().mockReturnValue({ fetchSockets: jest.fn().mockResolvedValue([socket]) }) };
    (gateway as any).server = io;
    strategy.validate.mockResolvedValue(agent);
    prisma.ticket.findFirst.mockResolvedValue({ organizationId: owner.organizationId, assignedToUserId: 'new-agent' });
    await gateway.emitMessage({ id: 'msg-1', ticketId, senderType: 'AGENT' as any, body: 'Persisted', createdAt: new Date(), sender: { id: agent.id, name: 'A Agent', email: agent.email } });
    expect(socket.leave).toHaveBeenCalledWith(room);
    expect(socket.emit).not.toHaveBeenCalled();

    prisma.ticket.findFirst.mockResolvedValue({ organizationId: owner.organizationId, assignedToUserId: agent.id });
    await gateway.emitMessage({ id: 'msg-2', ticketId, senderType: 'AGENT' as any, body: 'Persisted', createdAt: new Date(), sender: null });
    expect(socket.emit).toHaveBeenCalledWith('ticket:message:new', expect.objectContaining({ id: 'msg-2', ticketId, body: 'Persisted' }));
  });

  it('emits status and priority updates to authorized subscribers and notifies the former assignee before pruning', async () => {
    const socket = makeSocket(agent);
    const room = `organization:${owner.organizationId}:ticket:${ticketId}`;
    socket.rooms.add(room);
    (gateway as any).server = { in: jest.fn().mockReturnValue({ fetchSockets: jest.fn().mockResolvedValue([socket]) }) };
    strategy.validate.mockResolvedValue(agent);
    prisma.ticket.findFirst.mockResolvedValue({ organizationId: owner.organizationId, assignedToUserId: agent.id });
    await gateway.emitStatus({ ticketId, previousStatus: 'OPEN', newStatus: 'CLOSED', updatedAt: new Date(), updatedBy: { id: owner.id } });
    await gateway.emitPriority({ ticketId, previousPriority: 'LOW', newPriority: 'HIGH', updatedAt: new Date() });
    expect(socket.emit).toHaveBeenCalledWith('ticket:status:updated', expect.objectContaining({ ticketId, previousStatus: 'OPEN', newStatus: 'CLOSED' }));
    expect(socket.emit).toHaveBeenCalledWith('ticket:priority:updated', expect.objectContaining({ ticketId, previousPriority: 'LOW', newPriority: 'HIGH' }));

    prisma.ticket.findFirst.mockResolvedValue({ organizationId: owner.organizationId, assignedToUserId: 'new-agent' });
    await gateway.emitAssignment({ ticketId, previousAssignment: { assignedToUserId: agent.id, assignedTo: { id: agent.id, name: 'A Agent', email: agent.email } }, newAssignment: { assignedToUserId: 'new-agent', assignedTo: { id: 'new-agent', name: 'New Agent', email: 'new@example.test' } }, updatedAt: new Date() });
    expect(socket.emit).toHaveBeenCalledWith('ticket:assignment:updated', expect.objectContaining({ ticketId }));
    expect(socket.leave).toHaveBeenCalledWith(room);
  });
});
