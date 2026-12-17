import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';

import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';
import { OrganizationRole, UserStatus } from '../src/generated/prisma/enums';
import {
  hashRefreshToken,
  REFRESH_COOKIE_NAME,
} from '../src/modules/auth/utils/token.utils';

function extractRefreshCookieValue(
  setCookieHeader: string[] | string | undefined,
): string | undefined {
  if (!setCookieHeader) {
    return undefined;
  }
  const cookies = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : [setCookieHeader];
  const refreshCookie = cookies.find((c) =>
    c.startsWith(`${REFRESH_COOKIE_NAME}=`),
  );
  if (!refreshCookie) {
    return undefined;
  }
  const firstSegment = refreshCookie.split(';')[0];
  return firstSegment.slice(`${REFRESH_COOKIE_NAME}=`.length);
}

describe('Auth Session & Refresh Rotation (e2e against PostgreSQL)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  const createdOrgIds: string[] = [];
  const createdUserIds: string[] = [];
  const runSuffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.use(cookieParser());
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );

    await app.init();
    prisma = moduleFixture.get<PrismaService>(PrismaService);
  });

  afterAll(async () => {
    if (prisma) {
      if (createdOrgIds.length > 0) {
        await prisma.organization.deleteMany({
          where: { id: { in: createdOrgIds } },
        });
      }
      if (createdUserIds.length > 0) {
        await prisma.user.deleteMany({
          where: { id: { in: createdUserIds } },
        });
      }
    }
    if (app) {
      await app.close();
    }
  });

  it('supports registration, login, session listing, rotation, reuse detection, logout, and logout-all with tenant isolation', async () => {
    const ownerEmail = `owner-${runSuffix}@e2e.supportiq.test`;
    const orgSlug = `e2e-org-${runSuffix}`;
    const password = 'E2eStrongPassword123!';

    // 1. Register creates org, owner, AuthSession, and SHA-256 hashed RefreshToken
    const registerRes = await request(app.getHttpServer())
      .post('/api/auth/register')
      .set('User-Agent', 'E2E-Browser-1')
      .send({
        organizationName: `E2E Org ${runSuffix}`,
        organizationSlug: orgSlug,
        firstName: 'Ada',
        lastName: 'Lovelace',
        email: ownerEmail,
        password,
      })
      .expect(201);

    const regBody = registerRes.body as {
      accessToken: string;
      user: { id: string };
      organization: { id: string };
    };
    createdUserIds.push(regBody.user.id);
    createdOrgIds.push(regBody.organization.id);

    expect(regBody).not.toHaveProperty('refreshToken');
    const cookie1 = extractRefreshCookieValue(registerRes.headers['set-cookie']);
    expect(cookie1).toBeDefined();
    expect((cookie1 ?? '').length).toBeGreaterThanOrEqual(64);

    const session1InDb = await prisma.authSession.findFirst({
      where: { userId: regBody.user.id },
      include: { refreshTokens: true },
    });
    expect(session1InDb).not.toBeNull();
    expect(session1InDb?.refreshTokens).toHaveLength(1);
    expect(session1InDb?.refreshTokens[0].tokenHash).toBe(
      hashRefreshToken(cookie1!),
    );
    expect(session1InDb?.refreshTokens[0].tokenHash).not.toBe(cookie1);

    const initialSessionExpiry = session1InDb!.expiresAt.getTime();

    // 2. Login on a second device creates a second session
    const loginRes = await request(app.getHttpServer())
      .post('/api/auth/login')
      .set('User-Agent', 'E2E-Browser-2')
      .send({
        email: ownerEmail,
        password,
        organizationSlug: orgSlug,
      })
      .expect(201);

    const loginBody = loginRes.body as { accessToken: string };
    const cookie2 = extractRefreshCookieValue(loginRes.headers['set-cookie']);
    expect(cookie2).toBeDefined();
    expect(cookie2).not.toBe(cookie1);

    // 3. List sessions on device 2 -> sees both sessions with safe metadata only
    const sessionsRes = await request(app.getHttpServer())
      .get('/api/auth/sessions')
      .set('Authorization', `Bearer ${loginBody.accessToken}`)
      .expect(200);

    const sessionsList = sessionsRes.body as Array<Record<string, unknown>>;
    expect(sessionsList).toHaveLength(2);
    expect(sessionsList.filter((s) => s.isCurrent === true)).toHaveLength(1);
    for (const s of sessionsList) {
      expect(s).not.toHaveProperty('tokenHash');
      expect(s).not.toHaveProperty('refreshTokens');
      expect(s).not.toHaveProperty('passwordHash');
    }

    // 4. Refresh on device 1 rotates token A -> token B without extending session expiry
    const refreshRes = await request(app.getHttpServer())
      .post('/api/auth/refresh')
      .set('Cookie', [`${REFRESH_COOKIE_NAME}=${cookie1!}`])
      .expect(200);

    const rotatedBody = refreshRes.body as { accessToken: string };
    const cookie1Rotated = extractRefreshCookieValue(
      refreshRes.headers['set-cookie'],
    );
    expect(cookie1Rotated).toBeDefined();
    expect(cookie1Rotated).not.toBe(cookie1);
    expect(rotatedBody).not.toHaveProperty('refreshToken');

    const oldTokenRow = await prisma.refreshToken.findUnique({
      where: { tokenHash: hashRefreshToken(cookie1!) },
    });
    expect(oldTokenRow?.consumedAt).not.toBeNull();
    expect(oldTokenRow?.replacedByTokenId).not.toBeNull();

    const sessionAfterRefresh = await prisma.authSession.findUnique({
      where: { id: session1InDb!.id },
    });
    expect(sessionAfterRefresh?.expiresAt.getTime()).toBe(initialSessionExpiry);

    // 5. Reuse detection: replaying old cookie1 revokes session 1 and invalidates its access token
    await request(app.getHttpServer())
      .post('/api/auth/refresh')
      .set('Cookie', [`${REFRESH_COOKIE_NAME}=${cookie1!}`])
      .expect(401);

    // Both rotated cookie1Rotated and access token from session 1 must now be rejected
    await request(app.getHttpServer())
      .post('/api/auth/refresh')
      .set('Cookie', [`${REFRESH_COOKIE_NAME}=${cookie1Rotated!}`])
      .expect(401);

    await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${rotatedBody.accessToken}`)
      .expect(401);

    // 6. Concurrent refresh race condition on device 2: cannot both succeed
    const [race1, race2] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/auth/refresh')
        .set('Cookie', [`${REFRESH_COOKIE_NAME}=${cookie2!}`]),
      request(app.getHttpServer())
        .post('/api/auth/refresh')
        .set('Cookie', [`${REFRESH_COOKIE_NAME}=${cookie2!}`]),
    ]);

    const statuses = [race1.status, race2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 401]);

    // Because the concurrent attempt collided, the session must be revoked!
    await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${loginBody.accessToken}`)
      .expect(401);

    // 7. Login again, verify logout revokes session + access token and is idempotent
    const login3Res = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: ownerEmail, password, organizationSlug: orgSlug })
      .expect(201);
    const access3 = (login3Res.body as { accessToken: string }).accessToken;
    const cookie3 = extractRefreshCookieValue(login3Res.headers['set-cookie']);

    await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${access3}`)
      .expect(200);

    const logoutRes = await request(app.getHttpServer())
      .post('/api/auth/logout')
      .set('Cookie', [`${REFRESH_COOKIE_NAME}=${cookie3!}`])
      .expect(200);
    expect(logoutRes.headers['set-cookie']?.[0]).toContain(
      `${REFRESH_COOKIE_NAME}=;`,
    );

    // Idempotent second call
    await request(app.getHttpServer())
      .post('/api/auth/logout')
      .set('Cookie', [`${REFRESH_COOKIE_NAME}=${cookie3!}`])
      .expect(200);

    // Access token from logged-out session is immediately rejected
    await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${access3}`)
      .expect(401);

    // 8. Logout-all revokes all sessions of owner without affecting another user in same org
    const agentEmail = `agent-${runSuffix}@e2e.supportiq.test`;
    const agentPasswordHash = await bcrypt.hash(password, 4);
    const agentUser = await prisma.user.create({
      data: {
        email: agentEmail,
        passwordHash: agentPasswordHash,
        firstName: 'Grace',
        lastName: 'Hopper',
        status: UserStatus.ACTIVE,
        memberships: {
          create: {
            organizationId: regBody.organization.id,
            role: OrganizationRole.AGENT,
          },
        },
      },
    });
    createdUserIds.push(agentUser.id);

    const ownerDevA = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: ownerEmail, password, organizationSlug: orgSlug })
      .expect(201);
    const ownerDevB = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: ownerEmail, password, organizationSlug: orgSlug })
      .expect(201);
    const agentLogin = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: agentEmail, password, organizationSlug: orgSlug })
      .expect(201);

    const ownerAccessA = (ownerDevA.body as { accessToken: string }).accessToken;
    const ownerAccessB = (ownerDevB.body as { accessToken: string }).accessToken;
    const agentAccess = (agentLogin.body as { accessToken: string }).accessToken;

    await request(app.getHttpServer())
      .post('/api/auth/logout-all')
      .set('Authorization', `Bearer ${ownerAccessA}`)
      .expect(200);

    await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${ownerAccessA}`)
      .expect(401);
    await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${ownerAccessB}`)
      .expect(401);

    // Other user in the same organization remains completely unaffected
    await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${agentAccess}`)
      .expect(200);

    // 9. Expired refresh token is rejected
    const expiredRaw = 'expired-test-token-' + runSuffix;
    const agentSession = await prisma.authSession.findFirst({
      where: { userId: agentUser.id, revokedAt: null },
    });
    await prisma.refreshToken.create({
      data: {
        sessionId: agentSession!.id,
        tokenHash: hashRefreshToken(expiredRaw),
        expiresAt: new Date(Date.now() - 10_000),
      },
    });

    await request(app.getHttpServer())
      .post('/api/auth/refresh')
      .set('Cookie', [`${REFRESH_COOKIE_NAME}=${expiredRaw}`])
      .expect(401);
  }, 30_000);
});
