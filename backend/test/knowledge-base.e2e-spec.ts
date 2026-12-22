import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';
import { PrismaModule } from '../src/database/prisma.module';
import { PrismaService } from '../src/database/prisma.service';
import { ArticleStatus, MembershipStatus, OrganizationRole, UserStatus } from '../src/generated/prisma/enums';
import { AuthModule } from '../src/modules/auth/auth.module';
import { KnowledgeBaseModule } from '../src/modules/knowledge-base/knowledge-base.module';

const SECRET = 'knowledge-base-test-secret';
describe('Knowledge Base API HTTP pipeline', () => {
  let app: INestApplication<App>; let jwt: JwtService; let prisma: any;
  const organizationId = '11111111-1111-4111-8111-111111111111'; const otherOrganizationId = '99999999-9999-4999-8999-999999999999';
  const userId = '22222222-2222-4222-8222-222222222222'; const sessionId = '33333333-3333-4333-8333-333333333333'; const articleId = '44444444-4444-4444-8444-444444444444';

  beforeEach(async () => {
    prisma = {
      authSession: { findUnique: jest.fn() },
      knowledgeArticle: { findMany: jest.fn(), count: jest.fn(), findFirst: jest.fn(), findFirstOrThrow: jest.fn(), create: jest.fn(), updateMany: jest.fn() },
      knowledgeArticleTag: { createMany: jest.fn(), deleteMany: jest.fn() },
      knowledgeCategory: { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn(), updateMany: jest.fn(), deleteMany: jest.fn() },
      knowledgeTag: { findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn(), create: jest.fn(), updateMany: jest.fn(), deleteMany: jest.fn() },
      knowledgeDocument: { findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn(), create: jest.fn(), deleteMany: jest.fn() },
      $transaction: jest.fn((callback: (tx: any) => unknown) => callback(prisma)),
    };
    const fixture: TestingModule = await Test.createTestingModule({ imports: [
      ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ NODE_ENV: 'test', JWT_SECRET: SECRET, JWT_EXPIRES_IN: '15m' })] }),
      PrismaModule, AuthModule, KnowledgeBaseModule,
    ] }).overrideProvider(PrismaService).useValue(prisma).compile();
    app = fixture.createNestApplication(); app.setGlobalPrefix('api'); app.use(cookieParser());
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })); await app.init(); jwt = fixture.get(JwtService);
  });
  afterEach(async () => { await app?.close(); });
  async function token(role: OrganizationRole) {
    prisma.authSession.findUnique.mockResolvedValue({ id: sessionId, userId, organizationId, expiresAt: new Date(Date.now() + 60_000), revokedAt: null, user: { id: userId, email: 'user@example.com', status: UserStatus.ACTIVE, memberships: [{ organizationId, role, status: MembershipStatus.ACTIVE }] } });
    return jwt.signAsync({ sub: userId, email: 'user@example.com', organizationId, role, sid: sessionId }, { secret: SECRET, expiresIn: '15m' });
  }

  it('requires authentication and rejects client-supplied tenant ownership', async () => {
    await request(app.getHttpServer()).get('/api/knowledge-base/articles').expect(401);
    const bearer = await token(OrganizationRole.OWNER);
    await request(app.getHttpServer()).post('/api/knowledge-base/categories').set('Authorization', `Bearer ${bearer}`).send({ organizationId, name: 'Product help' }).expect(400);
  });
  it('restricts article management to owners and admins', async () => {
    const bearer = await token(OrganizationRole.AGENT);
    await request(app.getHttpServer()).post('/api/knowledge-base/articles').set('Authorization', `Bearer ${bearer}`).send({ title: 'A knowledge article', content: 'This is a sufficiently long article body.' }).expect(403);
    await request(app.getHttpServer()).post('/api/knowledge-base/categories').set('Authorization', `Bearer ${bearer}`).send({ name: 'Product help' }).expect(403);
  });
  it('scopes agent article lists to published articles in the authenticated organization', async () => {
    const bearer = await token(OrganizationRole.AGENT); prisma.knowledgeArticle.findMany.mockResolvedValue([]); prisma.knowledgeArticle.count.mockResolvedValue(0);
    await request(app.getHttpServer()).get('/api/knowledge-base/articles?limit=101').set('Authorization', `Bearer ${bearer}`).expect(400);
    await request(app.getHttpServer()).get('/api/knowledge-base/articles?sortBy=passwordHash').set('Authorization', `Bearer ${bearer}`).expect(400);
    const response = await request(app.getHttpServer()).get('/api/knowledge-base/articles?page=1&limit=10&search=reset').set('Authorization', `Bearer ${bearer}`).expect(200);
    expect(response.body.meta).toEqual({ totalCount: 0, currentPage: 1, limit: 10, totalPages: 0 });
    expect(prisma.knowledgeArticle.findMany.mock.calls[0][0].where).toMatchObject({ organizationId, status: { in: [ArticleStatus.PUBLISHED] } });
    expect(prisma.knowledgeArticle.findMany.mock.calls[0][0].where).not.toHaveProperty('createdByUserId');
  });
  it('returns not found for articles outside the active organization', async () => {
    const bearer = await token(OrganizationRole.ADMIN); prisma.knowledgeArticle.findFirst.mockResolvedValue(null);
    await request(app.getHttpServer()).get(`/api/knowledge-base/articles/${articleId}`).set('Authorization', `Bearer ${bearer}`).expect(404);
    expect(prisma.knowledgeArticle.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: articleId, organizationId } }));
    expect(otherOrganizationId).not.toBe(organizationId);
  });
});
