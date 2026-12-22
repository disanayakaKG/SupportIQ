import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';
import { PrismaModule } from '../src/database/prisma.module';
import { PrismaService } from '../src/database/prisma.service';
import { MembershipStatus, OrganizationRole, TicketChannel, TicketPriority, TicketStatus, UserStatus } from '../src/generated/prisma/enums';
import { AuthModule } from '../src/modules/auth/auth.module';
import { TicketsModule } from '../src/modules/tickets/tickets.module';

const SECRET = 'ticket-api-test-secret';

describe('Tickets API HTTP pipeline', () => {
  let app: INestApplication<App>;
  let jwt: JwtService;
  let prisma: any;
  const organizationId = '11111111-1111-4111-8111-111111111111';
  const customerId = '22222222-2222-4222-8222-222222222222';
  const ticketId = '33333333-3333-4333-8333-333333333333';
  const userId = '44444444-4444-4444-8444-444444444444';
  const sessionId = '55555555-5555-4555-8555-555555555555';
  const ticket = {
    id: ticketId, organizationId, customerId, assignedToUserId: null,
    subject: 'Login issue', description: 'Cannot log in to my account.', status: TicketStatus.OPEN,
    priority: TicketPriority.MEDIUM, channel: TicketChannel.WEB, createdAt: new Date(), updatedAt: new Date(), resolvedAt: null,
    customer: { id: customerId, name: 'Customer One', email: 'customer@example.com' }, assignedTo: null, _count: { messages: 0 },
  };

  beforeEach(async () => {
    prisma = {
      authSession: { findUnique: jest.fn() },
      customer: { findFirst: jest.fn() },
      user: { findFirst: jest.fn() },
      organizationMember: { findFirst: jest.fn() },
      ticket: { create: jest.fn(), findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn(), updateMany: jest.fn(), deleteMany: jest.fn() },
      ticketMessage: { count: jest.fn(), findMany: jest.fn(), create: jest.fn() },
      $transaction: jest.fn((callback: (transaction: any) => unknown) => callback(prisma)),
    };
    const fixture: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ NODE_ENV: 'test', JWT_SECRET: SECRET, JWT_EXPIRES_IN: '15m', JWT_REFRESH_EXPIRES_IN: '7d' })] }),
        PrismaModule, AuthModule, TicketsModule,
      ],
    }).overrideProvider(PrismaService).useValue(prisma).compile();
    app = fixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.use(cookieParser());
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    jwt = fixture.get(JwtService);
  });

  afterEach(async () => { await app?.close(); });

  async function token(role: OrganizationRole) {
    prisma.authSession.findUnique.mockResolvedValue({
      id: sessionId, userId, organizationId, expiresAt: new Date(Date.now() + 60_000), revokedAt: null,
      user: { id: userId, email: 'agent@example.com', status: UserStatus.ACTIVE, memberships: [{ organizationId, role, status: MembershipStatus.ACTIVE }] },
    });
    return jwt.signAsync({ sub: userId, email: 'agent@example.com', organizationId, role, sid: sessionId }, { secret: SECRET, expiresIn: '15m' });
  }

  it('requires authentication on all eight ticket routes', async () => {
    await request(app.getHttpServer()).post('/api/tickets').send({}).expect(401);
    await request(app.getHttpServer()).get('/api/tickets').expect(401);
    await request(app.getHttpServer()).get(`/api/tickets/${ticketId}`).expect(401);
    await request(app.getHttpServer()).patch(`/api/tickets/${ticketId}`).send({}).expect(401);
    await request(app.getHttpServer()).delete(`/api/tickets/${ticketId}`).expect(401);
    await request(app.getHttpServer()).patch(`/api/tickets/${ticketId}/assignment`).send({ assignedToUserId: null }).expect(401);
    await request(app.getHttpServer()).patch(`/api/tickets/${ticketId}/status`).send({ status: 'OPEN' }).expect(401);
    await request(app.getHttpServer()).patch(`/api/tickets/${ticketId}/priority`).send({ priority: 'HIGH' }).expect(401);
    await request(app.getHttpServer()).get(`/api/tickets/${ticketId}/messages`).expect(401);
    await request(app.getHttpServer()).post(`/api/tickets/${ticketId}/messages`).send({ body: 'Reply' }).expect(401);
  });

  it('validates creation payload, rejects client ownership fields, and creates in authenticated organization', async () => {
    const bearer = await token(OrganizationRole.AGENT);
    const payload = { customerId, subject: 'Login issue', description: 'Cannot log in to my account.' };
    await request(app.getHttpServer()).post('/api/tickets').set('Authorization', `Bearer ${bearer}`).send({ ...payload, organizationId }).expect(400);
    await request(app.getHttpServer()).post('/api/tickets').set('Authorization', `Bearer ${bearer}`).send({ ...payload, assignedToUserId: userId }).expect(400);
    await request(app.getHttpServer()).post('/api/tickets').set('Authorization', `Bearer ${bearer}`).send({ ...payload, customerId: 'bad-id' }).expect(400);
    prisma.customer.findFirst.mockResolvedValue({ id: customerId }); prisma.ticket.create.mockResolvedValue(ticket);
    const response = await request(app.getHttpServer()).post('/api/tickets').set('Authorization', `Bearer ${bearer}`).send(payload).expect(201);
    expect(response.body).toMatchObject({ id: ticketId, customer: { id: customerId, name: 'Customer One' } });
    expect(prisma.ticket.create.mock.calls[0][0].data.organizationId).toBe(organizationId);
  });

  it('scopes ticket listings and validates filters and sort allowlist', async () => {
    const bearer = await token(OrganizationRole.AGENT);
    prisma.ticket.findMany.mockResolvedValue([]); prisma.ticket.count.mockResolvedValue(0);
    await request(app.getHttpServer()).get('/api/tickets?limit=101').set('Authorization', `Bearer ${bearer}`).expect(400);
    await request(app.getHttpServer()).get('/api/tickets?sortBy=passwordHash').set('Authorization', `Bearer ${bearer}`).expect(400);
    const response = await request(app.getHttpServer()).get('/api/tickets?status=OPEN&priority=HIGH&channel=WEB&search=login&page=1&limit=10').set('Authorization', `Bearer ${bearer}`).expect(200);
    expect(response.body.meta).toEqual({ totalCount: 0, currentPage: 1, limit: 10, totalPages: 0 });
    expect(prisma.ticket.findMany.mock.calls[0][0].where).toMatchObject({ organizationId, status: TicketStatus.OPEN, priority: TicketPriority.HIGH, channel: TicketChannel.WEB });
  });

  it('restricts assignment to owners/admins and only accepts active organization agents', async () => {
    const agentToken = await token(OrganizationRole.AGENT);
    await request(app.getHttpServer()).patch(`/api/tickets/${ticketId}/assignment`).set('Authorization', `Bearer ${agentToken}`).send({ assignedToUserId: userId }).expect(403);
    const ownerToken = await token(OrganizationRole.OWNER);
    prisma.ticket.findFirst.mockResolvedValue(ticket); prisma.organizationMember.findFirst.mockResolvedValue(null);
    await request(app.getHttpServer()).patch(`/api/tickets/${ticketId}/assignment`).set('Authorization', `Bearer ${ownerToken}`).send({ assignedToUserId: userId }).expect(404);
    expect(prisma.organizationMember.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId, userId, role: OrganizationRole.AGENT, status: MembershipStatus.ACTIVE, user: { status: UserStatus.ACTIVE } } }));
  });

  it('returns 404 for IDs outside the authenticated organization and rejects invalid status values', async () => {
    const bearer = await token(OrganizationRole.ADMIN);
    prisma.ticket.findFirst.mockResolvedValue(null);
    await request(app.getHttpServer()).get(`/api/tickets/${ticketId}`).set('Authorization', `Bearer ${bearer}`).expect(404);
    await request(app.getHttpServer()).patch(`/api/tickets/${ticketId}/status`).set('Authorization', `Bearer ${bearer}`).send({ status: 'ARCHIVED' }).expect(400);
  });

  it('validates message queries, scopes conversation reads, and returns paginated safe sender data', async () => {
    const bearer = await token(OrganizationRole.AGENT);
    const message = {
      id: '66666666-6666-4666-8666-666666666666', ticketId, senderType: 'AGENT', body: 'A reply', createdAt: new Date(),
      senderUser: { id: userId, firstName: 'Ari', lastName: 'Agent', email: 'agent@example.com' }, senderCustomer: null,
    };
    prisma.ticket.findFirst.mockResolvedValue(ticket);
    prisma.ticketMessage.findMany.mockResolvedValue([message]); prisma.ticketMessage.count.mockResolvedValue(1);
    await request(app.getHttpServer()).get(`/api/tickets/${ticketId}/messages?limit=101`).set('Authorization', `Bearer ${bearer}`).expect(400);
    const response = await request(app.getHttpServer()).get(`/api/tickets/${ticketId}/messages?page=1&limit=50`).set('Authorization', `Bearer ${bearer}`).expect(200);
    expect(response.body).toMatchObject({ data: [{ id: message.id, ticketId, senderType: 'AGENT', sender: { id: userId, name: 'Ari Agent', email: 'agent@example.com' } }], meta: { totalCount: 1, currentPage: 1, limit: 50, totalPages: 1 } });
    expect(response.body.data[0]).not.toHaveProperty('senderUser.passwordHash');
    expect(prisma.ticket.findFirst).toHaveBeenCalledWith({ where: { id: ticketId, organizationId }, select: { id: true, assignedToUserId: true, status: true } });
  });

  it('creates only authenticated agent messages and rejects customer/sender impersonation', async () => {
    const ownerToken = await token(OrganizationRole.OWNER);
    const message = {
      id: '66666666-6666-4666-8666-666666666666', ticketId, senderType: 'AGENT', body: 'Hello customer', createdAt: new Date(),
      senderUser: { id: userId, firstName: 'Ari', lastName: 'Agent', email: 'agent@example.com' }, senderCustomer: null,
    };
    const tx = { ticket: { findFirst: jest.fn().mockResolvedValue(ticket) }, ticketMessage: { create: jest.fn().mockResolvedValue(message) } };
    prisma.$transaction.mockImplementation((callback: (transaction: unknown) => unknown) => callback(tx));
    await request(app.getHttpServer()).post(`/api/tickets/${ticketId}/messages`).set('Authorization', `Bearer ${ownerToken}`).send({ body: '   ' }).expect(400);
    await request(app.getHttpServer()).post(`/api/tickets/${ticketId}/messages`).set('Authorization', `Bearer ${ownerToken}`).send({ body: 'Hello customer', senderType: 'CUSTOMER' }).expect(400);
    const response = await request(app.getHttpServer()).post(`/api/tickets/${ticketId}/messages`).set('Authorization', `Bearer ${ownerToken}`).send({ body: '  Hello customer  ' }).expect(201);
    expect(response.body).toMatchObject({ ticketId, senderType: 'AGENT', body: 'Hello customer', sender: { id: userId, name: 'Ari Agent' } });
    expect(tx.ticketMessage.create).toHaveBeenCalledWith(expect.objectContaining({ data: { ticketId, senderType: 'AGENT', senderUserId: userId, senderCustomerId: null, body: 'Hello customer' } }));
  });

  it('denies unassigned agents and prevents replies to closed tickets', async () => {
    const agentToken = await token(OrganizationRole.AGENT);
    const tx = { ticket: { findFirst: jest.fn().mockResolvedValue({ ...ticket, assignedToUserId: null }) }, ticketMessage: { create: jest.fn() } };
    prisma.$transaction.mockImplementation((callback: (transaction: unknown) => unknown) => callback(tx));
    await request(app.getHttpServer()).post(`/api/tickets/${ticketId}/messages`).set('Authorization', `Bearer ${agentToken}`).send({ body: 'Agent reply' }).expect(403);
    const ownerToken = await token(OrganizationRole.OWNER);
    tx.ticket.findFirst.mockResolvedValue({ ...ticket, status: TicketStatus.CLOSED });
    await request(app.getHttpServer()).post(`/api/tickets/${ticketId}/messages`).set('Authorization', `Bearer ${ownerToken}`).send({ body: 'Owner reply' }).expect(409);
    expect(tx.ticketMessage.create).not.toHaveBeenCalled();
  });
});
