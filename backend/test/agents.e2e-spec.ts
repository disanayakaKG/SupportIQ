import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';
import { PrismaModule } from '../src/database/prisma.module';
import { PrismaService } from '../src/database/prisma.service';
import { MembershipStatus, OrganizationRole, UserStatus } from '../src/generated/prisma/enums';
import { AuthModule } from '../src/modules/auth/auth.module';
import { AgentsModule } from '../src/modules/agents/agents.module';
import { TicketGateway } from '../src/modules/tickets/ticket.gateway';

const SECRET = 'agent-api-test-secret';

describe('Agents API HTTP pipeline', () => {
  let app: INestApplication<App>;
  let jwt: JwtService;
  let prisma: any;
  const organizationId = '11111111-1111-4111-8111-111111111111';
  const userId = '22222222-2222-4222-8222-222222222222';
  const sessionId = '33333333-3333-4333-8333-333333333333';

  beforeEach(async () => {
    prisma = {
      authSession: { findUnique: jest.fn() },
      organizationMember: { findMany: jest.fn(), count: jest.fn(), findUnique: jest.fn() },
      organizationInvitation: { findUnique: jest.fn() },
      ticket: { groupBy: jest.fn() },
      user: {},
      $transaction: jest.fn((callback: (tx: any) => unknown) => callback(prisma)),
    };
    const fixture: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ NODE_ENV: 'test', JWT_SECRET: SECRET, JWT_EXPIRES_IN: '15m', JWT_REFRESH_EXPIRES_IN: '7d' })] }),
        PrismaModule, AuthModule, AgentsModule,
      ],
    }).overrideProvider(PrismaService).useValue(prisma)
      .overrideProvider(TicketGateway).useValue({ emitAssignment: jest.fn().mockResolvedValue(undefined) })
      .compile();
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
      user: { id: userId, email: 'member@example.com', status: UserStatus.ACTIVE, memberships: [{ organizationId, role, status: MembershipStatus.ACTIVE }] },
    });
    return jwt.signAsync({ sub: userId, email: 'member@example.com', organizationId, role, sid: sessionId }, { secret: SECRET, expiresIn: '15m' });
  }

  it('requires authentication for management and allows only OWNER or ADMIN to list members', async () => {
    await request(app.getHttpServer()).get('/api/agents').expect(401);
    const agentToken = await token(OrganizationRole.AGENT);
    await request(app.getHttpServer()).get('/api/agents').set('Authorization', `Bearer ${agentToken}`).expect(403);
    const ownerToken = await token(OrganizationRole.OWNER);
    prisma.organizationMember.findMany.mockResolvedValue([]);
    prisma.organizationMember.count.mockResolvedValue(0);
    const response = await request(app.getHttpServer()).get('/api/agents?page=1&limit=10').set('Authorization', `Bearer ${ownerToken}`).expect(200);
    expect(response.body).toEqual({ data: [], meta: { totalCount: 0, currentPage: 1, limit: 10, totalPages: 0 } });
    expect(prisma.organizationMember.findMany.mock.calls[0][0].where).toMatchObject({ organizationId });
  });

  it('validates query filters and rejects client supplied tenant IDs', async () => {
    const adminToken = await token(OrganizationRole.ADMIN);
    await request(app.getHttpServer()).get('/api/agents?limit=101').set('Authorization', `Bearer ${adminToken}`).expect(400);
    await request(app.getHttpServer()).get('/api/agents?sortBy=passwordHash').set('Authorization', `Bearer ${adminToken}`).expect(400);
    await request(app.getHttpServer()).get(`/api/agents?organizationId=${organizationId}`).set('Authorization', `Bearer ${adminToken}`).expect(400);
  });

  it('keeps invitation acceptance public but rejects unknown tokens', async () => {
    prisma.organizationInvitation.findUnique.mockResolvedValue(null);
    await request(app.getHttpServer()).post('/api/agents/invitations/accept').send({ token: 'a'.repeat(64) }).expect(401);
    await request(app.getHttpServer()).post('/api/agents/invitations/accept').send({ token: 'bad' }).expect(400);
  });
});
