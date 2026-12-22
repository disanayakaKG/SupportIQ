import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';

import { PrismaModule } from '../../database/prisma.module';
import { PrismaService } from '../../database/prisma.service';
import { OrganizationRole, UserStatus } from '../../generated/prisma/enums';
import { AuthController } from './auth.controller';
import { AuthModule } from './auth.module';
import { AuthService } from './auth.service';
import type { AuthenticatedRequest } from './interfaces/authenticated-request.interface';
import { REFRESH_COOKIE_NAME } from './utils/token.utils';

const TEST_JWT_SECRET = 'test-only-jwt-secret-key-do-not-use-in-prod';

describe('AuthController', () => {
  let controller: AuthController;
  let authService: {
    register: jest.Mock;
    login: jest.Mock;
    refresh: jest.Mock;
    logout: jest.Mock;
    logoutAll: jest.Mock;
    listSessions: jest.Mock;
    isProductionEnv: jest.Mock;
  };

  beforeEach(async () => {
    authService = {
      register: jest.fn(),
      login: jest.fn(),
      refresh: jest.fn(),
      logout: jest.fn(),
      logoutAll: jest.fn(),
      listSessions: jest.fn(),
      isProductionEnv: jest.fn().mockReturnValue(false),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [{ provide: AuthService, useValue: authService }],
    }).compile();

    controller = module.get<AuthController>(AuthController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('should return the authenticated user profile from getMe', () => {
    const req = {
      user: {
        id: 'user-1',
        email: 'owner@supportiq.test',
        organizationId: 'org-1',
        role: 'OWNER',
        sessionId: 'session-1',
      },
    } as AuthenticatedRequest;

    expect(controller.getMe(req)).toEqual({
      id: 'user-1',
      email: 'owner@supportiq.test',
      organizationId: 'org-1',
      role: 'OWNER',
    });
  });

  it('should return an admin confirmation from adminCheck', () => {
    const req = {
      user: {
        id: 'user-2',
        email: 'admin@supportiq.test',
        organizationId: 'org-1',
        role: 'ADMIN',
        sessionId: 'session-2',
      },
    } as AuthenticatedRequest;

    expect(controller.adminCheck(req)).toEqual({
      message: 'Admin access granted',
      user: {
        id: 'user-2',
        email: 'admin@supportiq.test',
        organizationId: 'org-1',
        role: 'ADMIN',
      },
    });
  });
});

describe('AuthController JWT, Sessions & RBAC HTTP Pipeline', () => {
  let app: INestApplication<App>;
  let jwtService: JwtService;
  let prismaService: {
    user: { findUnique: jest.Mock };
    organization: { findUnique: jest.Mock };
    authSession: {
      findUnique: jest.Mock;
      findMany: jest.Mock;
      updateMany: jest.Mock;
    };
    refreshToken: {
      findUnique: jest.Mock;
      updateMany: jest.Mock;
    };
    $transaction: jest.Mock;
  };

  beforeEach(async () => {
    prismaService = {
      user: { findUnique: jest.fn() },
      organization: { findUnique: jest.fn() },
      authSession: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        updateMany: jest.fn(),
      },
      refreshToken: {
        findUnique: jest.fn(),
        updateMany: jest.fn(),
      },
      $transaction: jest.fn(),
    };

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [
            () => ({
              NODE_ENV: 'test',
              JWT_SECRET: TEST_JWT_SECRET,
              JWT_EXPIRES_IN: '15m',
              JWT_REFRESH_EXPIRES_IN: '7d',
            }),
          ],
        }),
        PrismaModule,
        AuthModule,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaService)
      .compile();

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
    jwtService = moduleFixture.get<JwtService>(JwtService);
  });

  afterEach(async () => {
    if (app) {
      await app.close();
    }
  });

  const signToken = async (
    payload: Record<string, unknown>,
    options?: { secret?: string; expiresIn?: number | string },
  ) => {
    return jwtService.signAsync(payload, {
      secret: options?.secret ?? TEST_JWT_SECRET,
      expiresIn: (options?.expiresIn ?? '15m') as any,
    });
  };

  const mockActiveSession = (
    role: OrganizationRole,
    overrides?: Partial<{
      sessionId: string;
      userId: string;
      email: string;
      organizationId: string;
      status: UserStatus;
      revokedAt: Date | null;
      expiresAt: Date;
    }>,
  ) => {
    prismaService.authSession.findUnique.mockResolvedValue({
      id: overrides?.sessionId ?? 'session-1',
      userId: overrides?.userId ?? 'user-1',
      organizationId: overrides?.organizationId ?? 'org-1',
      expiresAt: overrides?.expiresAt ?? new Date(Date.now() + 60_000),
      revokedAt: overrides?.revokedAt ?? null,
      user: {
        id: overrides?.userId ?? 'user-1',
        email: overrides?.email ?? 'user@supportiq.test',
        status: overrides?.status ?? UserStatus.ACTIVE,
        memberships: [
          {
            organizationId: overrides?.organizationId ?? 'org-1',
            role,
            status: 'ACTIVE',
          },
        ],
      },
    });
  };

  it('GET /api/auth/me returns 401 when token is missing', async () => {
    await request(app.getHttpServer()).get('/api/auth/me').expect(401);
  });

  it('GET /api/auth/me returns 401 when token is malformed or signed with wrong secret', async () => {
    await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', 'Bearer not.a.valid.jwt')
      .expect(401);

    const wrongSecretToken = await signToken(
      {
        sub: 'user-1',
        email: 'owner@supportiq.test',
        organizationId: 'org-1',
        role: 'OWNER',
        sid: 'session-1',
      },
      { secret: 'wrong-secret' },
    );

    await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${wrongSecretToken}`)
      .expect(401);
  });

  it('GET /api/auth/me returns 401 when token is expired', async () => {
    const expiredToken = await signToken(
      {
        sub: 'user-1',
        email: 'owner@supportiq.test',
        organizationId: 'org-1',
        role: 'OWNER',
        sid: 'session-1',
      },
      { expiresIn: -10 },
    );

    await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${expiredToken}`)
      .expect(401);
  });

  it('GET /api/auth/me returns 401 when session is revoked or missing', async () => {
    prismaService.authSession.findUnique.mockResolvedValueOnce(null);

    const token = await signToken({
      sub: 'user-1',
      email: 'owner@supportiq.test',
      organizationId: 'org-1',
      role: 'OWNER',
      sid: 'session-missing',
    });

    await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(401);

    mockActiveSession(OrganizationRole.OWNER, { revokedAt: new Date() });

    await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(401);
  });

  it('GET /api/auth/me returns 401 when organization membership is missing', async () => {
    prismaService.authSession.findUnique.mockResolvedValue({
      id: 'session-1',
      userId: 'user-1',
      organizationId: 'org-missing',
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: null,
      user: {
        id: 'user-1',
        email: 'owner@supportiq.test',
        status: UserStatus.ACTIVE,
        memberships: [],
      },
    });

    const token = await signToken({
      sub: 'user-1',
      email: 'owner@supportiq.test',
      organizationId: 'org-missing',
      role: 'OWNER',
      sid: 'session-1',
    });

    await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(401);
  });

  it('GET /api/auth/me returns 401 when user is inactive (SUSPENDED)', async () => {
    mockActiveSession(OrganizationRole.OWNER, {
      email: 'suspended@supportiq.test',
      status: UserStatus.SUSPENDED,
    });

    const token = await signToken({
      sub: 'user-1',
      email: 'suspended@supportiq.test',
      organizationId: 'org-1',
      role: 'OWNER',
      sid: 'session-1',
    });

    await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(401);
  });

  it('GET /api/auth/me returns 200 with DB-verified user info and no passwordHash', async () => {
    mockActiveSession(OrganizationRole.ADMIN, {
      userId: 'user-2',
      email: 'admin@supportiq.test',
      sessionId: 'session-2',
    });

    const token = await signToken({
      sub: 'user-2',
      email: 'admin@supportiq.test',
      organizationId: 'org-1',
      role: 'AGENT',
      sid: 'session-2',
    });

    const response = await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(response.body).toEqual({
      id: 'user-2',
      email: 'admin@supportiq.test',
      organizationId: 'org-1',
      role: 'ADMIN',
    });
    expect(response.body).not.toHaveProperty('passwordHash');
  });

  it('GET /api/auth/admin-check allows OWNER (200)', async () => {
    mockActiveSession(OrganizationRole.OWNER, {
      email: 'owner@supportiq.test',
    });

    const token = await signToken({
      sub: 'user-1',
      email: 'owner@supportiq.test',
      organizationId: 'org-1',
      role: 'OWNER',
      sid: 'session-1',
    });

    const response = await request(app.getHttpServer())
      .get('/api/auth/admin-check')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(response.body).toMatchObject({
      message: 'Admin access granted',
      user: {
        id: 'user-1',
        email: 'owner@supportiq.test',
        organizationId: 'org-1',
        role: 'OWNER',
      },
    });
  });

  it('GET /api/auth/admin-check allows ADMIN (200)', async () => {
    mockActiveSession(OrganizationRole.ADMIN, {
      userId: 'user-2',
      email: 'admin@supportiq.test',
    });

    const token = await signToken({
      sub: 'user-2',
      email: 'admin@supportiq.test',
      organizationId: 'org-1',
      role: 'ADMIN',
      sid: 'session-1',
    });

    await request(app.getHttpServer())
      .get('/api/auth/admin-check')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
  });

  it('GET /api/auth/admin-check denies AGENT (403), even if token claims OWNER', async () => {
    mockActiveSession(OrganizationRole.AGENT, {
      userId: 'user-3',
      email: 'agent@supportiq.test',
    });

    const token = await signToken({
      sub: 'user-3',
      email: 'agent@supportiq.test',
      organizationId: 'org-1',
      role: 'OWNER',
      sid: 'session-1',
    });

    await request(app.getHttpServer())
      .get('/api/auth/admin-check')
      .set('Authorization', `Bearer ${token}`)
      .expect(403);
  });

  it('GET /api/auth/admin-check returns 401 when token is missing', async () => {
    await request(app.getHttpServer())
      .get('/api/auth/admin-check')
      .expect(401);
  });

  it('POST /api/auth/register sets HttpOnly refresh cookie and omits refresh token from JSON', async () => {
    prismaService.user.findUnique.mockResolvedValue(null);
    prismaService.organization.findUnique.mockResolvedValue(null);
    prismaService.$transaction.mockImplementation(
      async (callback: (tx: any) => Promise<any>) => {
        const tx = {
          organization: {
            create: jest.fn().mockResolvedValue({
              id: 'org-new',
              name: 'New Org',
              slug: 'new-org',
            }),
          },
          user: {
            create: jest.fn().mockResolvedValue({
              id: 'user-new',
              email: 'founder@neworg.test',
              firstName: 'Grace',
              lastName: 'Hopper',
            }),
          },
          organizationMember: {
            create: jest.fn().mockResolvedValue({}),
          },
          authSession: {
            create: jest.fn().mockResolvedValue({ id: 'session-new' }),
          },
          refreshToken: {
            create: jest.fn().mockResolvedValue({ id: 'rt-new' }),
          },
        };
        return callback(tx);
      },
    );

    const response = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({
        organizationName: 'New Org',
        organizationSlug: 'new-org',
        firstName: 'Grace',
        lastName: 'Hopper',
        email: 'founder@neworg.test',
        password: 'StrongPassword123!',
      })
      .expect(201);

    const setCookieHeader = response.headers['set-cookie'] as
      | string[]
      | undefined;
    expect(setCookieHeader).toBeDefined();
    expect(setCookieHeader?.[0]).toContain(`${REFRESH_COOKIE_NAME}=`);
    expect(setCookieHeader?.[0]).toContain('HttpOnly');
    expect(setCookieHeader?.[0]).toContain('SameSite=Strict');
    expect(setCookieHeader?.[0]).toContain('Path=/api/auth');

    expect(response.body).not.toHaveProperty('refreshToken');
    expect(
      (response.body as { user: Record<string, unknown> }).user,
    ).not.toHaveProperty('passwordHash');
  });

  it('POST /api/auth/login issues accessToken + HttpOnly cookie usable on /me and /admin-check', async () => {
    const passwordHash = await bcrypt.hash('StrongPass123!', 4);

    prismaService.user.findUnique.mockResolvedValue({
      id: 'user-owner',
      email: 'owner@supportiq.test',
      passwordHash,
      firstName: 'Ada',
      lastName: 'Lovelace',
      status: UserStatus.ACTIVE,
      memberships: [
        {
          role: OrganizationRole.OWNER,
          status: 'ACTIVE',
          organization: {
            id: 'org-1',
            name: 'SupportIQ Demo',
            slug: 'supportiq-demo',
          },
        },
      ],
    });

    prismaService.$transaction.mockImplementation(
      async (callback: (tx: any) => Promise<any>) => {
        const tx = {
          authSession: {
            create: jest.fn().mockResolvedValue({ id: 'session-login' }),
          },
          refreshToken: {
            create: jest.fn().mockResolvedValue({ id: 'rt-login' }),
          },
        };
        return callback(tx);
      },
    );

    mockActiveSession(OrganizationRole.OWNER, {
      sessionId: 'session-login',
      userId: 'user-owner',
      email: 'owner@supportiq.test',
    });

    const loginResponse = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({
        email: 'owner@supportiq.test',
        password: 'StrongPass123!',
        organizationSlug: 'supportiq-demo',
      })
      .expect(201);

    const setCookieHeader = loginResponse.headers['set-cookie'] as
      | string[]
      | undefined;
    expect(setCookieHeader?.[0]).toContain(`${REFRESH_COOKIE_NAME}=`);
    expect(setCookieHeader?.[0]).toContain('HttpOnly');
    expect(loginResponse.body).not.toHaveProperty('refreshToken');

    const accessToken = (loginResponse.body as { accessToken: string })
      .accessToken;

    const meResponse = await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    expect(meResponse.body).toEqual({
      id: 'user-owner',
      email: 'owner@supportiq.test',
      organizationId: 'org-1',
      role: 'OWNER',
    });

    await request(app.getHttpServer())
      .get('/api/auth/admin-check')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
  });

  it('POST /api/auth/refresh rejects missing cookie with 401 and rotates valid cookie', async () => {
    await request(app.getHttpServer()).post('/api/auth/refresh').expect(401);

    const sessionExpiresAt = new Date(Date.now() + 86_400_000);
    prismaService.$transaction.mockImplementation(
      async (callback: (tx: any) => Promise<any>) => {
        const tx = {
          refreshToken: {
            findUnique: jest.fn().mockResolvedValue({
              id: 'rt-1',
              sessionId: 'session-1',
              expiresAt: sessionExpiresAt,
              consumedAt: null,
              revokedAt: null,
              session: {
                id: 'session-1',
                userId: 'user-1',
                organizationId: 'org-1',
                expiresAt: sessionExpiresAt,
                revokedAt: null,
                organization: {
                  id: 'org-1',
                  name: 'SupportIQ',
                  slug: 'supportiq',
                },
                user: {
                  id: 'user-1',
                  email: 'owner@supportiq.test',
                  firstName: 'Ada',
                  lastName: 'Lovelace',
                  status: UserStatus.ACTIVE,
                  memberships: [
                    { organizationId: 'org-1', role: OrganizationRole.OWNER, status: 'ACTIVE' },
                  ],
                },
              },
            }),
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
            create: jest.fn().mockResolvedValue({ id: 'rt-2' }),
            update: jest.fn().mockResolvedValue({ id: 'rt-1' }),
          },
          authSession: {
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          },
        };
        return callback(tx);
      },
    );

    const refreshRes = await request(app.getHttpServer())
      .post('/api/auth/refresh')
      .set('Cookie', [`${REFRESH_COOKIE_NAME}=valid-opaque-token`])
      .expect(200);

    expect(refreshRes.body).toMatchObject({
      tokenType: 'Bearer',
      role: 'OWNER',
    });
    expect(refreshRes.body).not.toHaveProperty('refreshToken');
    const cookies = refreshRes.headers['set-cookie'] as string[] | undefined;
    expect(cookies?.[0]).toContain(`${REFRESH_COOKIE_NAME}=`);
    expect(cookies?.[0]).toContain('HttpOnly');
  });

  it('POST /api/auth/logout clears cookie and is idempotent', async () => {
    prismaService.$transaction.mockImplementation(
      async (callback: (tx: any) => Promise<any>) => {
        const tx = {
          refreshToken: {
            findUnique: jest.fn().mockResolvedValue(null),
            updateMany: jest.fn(),
          },
          authSession: {
            updateMany: jest.fn(),
          },
        };
        return callback(tx);
      },
    );

    const res = await request(app.getHttpServer())
      .post('/api/auth/logout')
      .expect(200);

    expect(res.body).toEqual({ message: 'Logged out successfully' });
    const cookies = res.headers['set-cookie'] as string[] | undefined;
    expect(cookies?.[0]).toContain(`${REFRESH_COOKIE_NAME}=;`);
    expect(cookies?.[0]).toContain('Path=/api/auth');
  });

  it('POST /api/auth/logout-all requires JwtAuthGuard and clears cookie', async () => {
    await request(app.getHttpServer()).post('/api/auth/logout-all').expect(401);

    mockActiveSession(OrganizationRole.OWNER);
    prismaService.$transaction.mockImplementation(
      async (callback: (tx: any) => Promise<any>) => {
        const tx = {
          authSession: { findMany: jest.fn().mockResolvedValue([{ id: 'session-1' }, { id: 'session-2' }]), updateMany: jest.fn().mockResolvedValue({ count: 2 }) },
          refreshToken: { updateMany: jest.fn().mockResolvedValue({ count: 2 }) },
        };
        return callback(tx);
      },
    );

    const token = await signToken({
      sub: 'user-1',
      email: 'user@supportiq.test',
      organizationId: 'org-1',
      role: 'OWNER',
      sid: 'session-1',
    });

    const res = await request(app.getHttpServer())
      .post('/api/auth/logout-all')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(res.body).toEqual({
      message: 'Logged out from all devices successfully',
    });
    const cookies = res.headers['set-cookie'] as string[] | undefined;
    expect(cookies?.[0]).toContain(`${REFRESH_COOKIE_NAME}=;`);
  });

  it('GET /api/auth/sessions requires JwtAuthGuard and returns safe session metadata', async () => {
    await request(app.getHttpServer()).get('/api/auth/sessions').expect(401);

    mockActiveSession(OrganizationRole.OWNER);
    const now = new Date();
    prismaService.authSession.findMany.mockResolvedValue([
      {
        id: 'session-1',
        createdAt: now,
        lastUsedAt: now,
        expiresAt: new Date(now.getTime() + 60_000),
        userAgent: 'TestBrowser/1.0',
        ipAddress: '127.0.0.1',
        revokedAt: null,
      },
    ]);

    const token = await signToken({
      sub: 'user-1',
      email: 'user@supportiq.test',
      organizationId: 'org-1',
      role: 'OWNER',
      sid: 'session-1',
    });

    const res = await request(app.getHttpServer())
      .get('/api/auth/sessions')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(Array.isArray(res.body)).toBe(true);
    expect((res.body as Array<Record<string, unknown>>)[0]).toMatchObject({
      id: 'session-1',
      userAgent: 'TestBrowser/1.0',
      ipAddress: '127.0.0.1',
      isCurrent: true,
      revoked: false,
    });
    expect((res.body as Array<Record<string, unknown>>)[0]).not.toHaveProperty(
      'tokenHash',
    );
  });
});
