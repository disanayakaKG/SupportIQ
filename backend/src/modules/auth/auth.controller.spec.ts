import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import request from 'supertest';
import { App } from 'supertest/types';

import { PrismaModule } from '../../database/prisma.module';
import { PrismaService } from '../../database/prisma.service';
import { OrganizationRole, UserStatus } from '../../generated/prisma/enums';
import { AuthController } from './auth.controller';
import { AuthModule } from './auth.module';
import { AuthService } from './auth.service';
import type { AuthenticatedRequest } from './interfaces/authenticated-request.interface';

const TEST_JWT_SECRET = 'test-only-jwt-secret-key-do-not-use-in-prod';

describe('AuthController', () => {
  let controller: AuthController;
  let authService: {
    register: jest.Mock;
    login: jest.Mock;
  };

  beforeEach(async () => {
    authService = {
      register: jest.fn(),
      login: jest.fn(),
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

describe('AuthController JWT & RBAC HTTP Pipeline', () => {
  let app: INestApplication<App>;
  let jwtService: JwtService;
  let prismaService: {
    user: { findUnique: jest.Mock };
    organization: { findUnique: jest.Mock };
    organizationMember: { findUnique: jest.Mock };
    $transaction: jest.Mock;
  };

  beforeEach(async () => {
    prismaService = {
      user: { findUnique: jest.fn() },
      organization: { findUnique: jest.fn() },
      organizationMember: { findUnique: jest.fn() },
      $transaction: jest.fn(),
    };

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [() => ({ JWT_SECRET: TEST_JWT_SECRET })],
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
      },
      { expiresIn: -10 },
    );

    await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${expiredToken}`)
      .expect(401);
  });

  it('GET /api/auth/me returns 401 when organization membership is missing', async () => {
    prismaService.organizationMember.findUnique.mockResolvedValue(null);

    const token = await signToken({
      sub: 'user-1',
      email: 'owner@supportiq.test',
      organizationId: 'org-missing',
      role: 'OWNER',
    });

    await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(401);
  });

  it('GET /api/auth/me returns 401 when user is inactive (SUSPENDED)', async () => {
    prismaService.organizationMember.findUnique.mockResolvedValue({
      organizationId: 'org-1',
      role: OrganizationRole.OWNER,
      user: {
        id: 'user-1',
        email: 'suspended@supportiq.test',
        status: UserStatus.SUSPENDED,
      },
    });

    const token = await signToken({
      sub: 'user-1',
      email: 'suspended@supportiq.test',
      organizationId: 'org-1',
      role: 'OWNER',
    });

    await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(401);
  });

  it('GET /api/auth/me returns 200 with DB-verified user info and no passwordHash', async () => {
    prismaService.organizationMember.findUnique.mockResolvedValue({
      organizationId: 'org-1',
      role: OrganizationRole.ADMIN,
      user: {
        id: 'user-2',
        email: 'admin@supportiq.test',
        status: UserStatus.ACTIVE,
      },
    });

    const token = await signToken({
      sub: 'user-2',
      email: 'admin@supportiq.test',
      organizationId: 'org-1',
      role: 'AGENT',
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
    prismaService.organizationMember.findUnique.mockResolvedValue({
      organizationId: 'org-1',
      role: OrganizationRole.OWNER,
      user: {
        id: 'user-1',
        email: 'owner@supportiq.test',
        status: UserStatus.ACTIVE,
      },
    });

    const token = await signToken({
      sub: 'user-1',
      email: 'owner@supportiq.test',
      organizationId: 'org-1',
      role: 'OWNER',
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
    prismaService.organizationMember.findUnique.mockResolvedValue({
      organizationId: 'org-1',
      role: OrganizationRole.ADMIN,
      user: {
        id: 'user-2',
        email: 'admin@supportiq.test',
        status: UserStatus.ACTIVE,
      },
    });

    const token = await signToken({
      sub: 'user-2',
      email: 'admin@supportiq.test',
      organizationId: 'org-1',
      role: 'ADMIN',
    });

    await request(app.getHttpServer())
      .get('/api/auth/admin-check')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
  });

  it('GET /api/auth/admin-check denies AGENT (403), even if token claims OWNER', async () => {
    prismaService.organizationMember.findUnique.mockResolvedValue({
      organizationId: 'org-1',
      role: OrganizationRole.AGENT,
      user: {
        id: 'user-3',
        email: 'agent@supportiq.test',
        status: UserStatus.ACTIVE,
      },
    });

    // Forged/stale token claims OWNER, but DB says AGENT -> must get 403.
    const token = await signToken({
      sub: 'user-3',
      email: 'agent@supportiq.test',
      organizationId: 'org-1',
      role: 'OWNER',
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

  it('POST /api/auth/register returns 201 and issues an access token without passwordHash', async () => {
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

    expect(response.body).toMatchObject({
      tokenType: 'Bearer',
      role: 'OWNER',
      user: {
        id: 'user-new',
        email: 'founder@neworg.test',
      },
      organization: {
        id: 'org-new',
        slug: 'new-org',
      },
    });
    expect(typeof (response.body as { accessToken: string }).accessToken).toBe(
      'string',
    );
    expect((response.body as { user: Record<string, unknown> }).user).not.toHaveProperty(
      'passwordHash',
    );
  });

  it('POST /api/auth/login token works seamlessly with GET /api/auth/me and GET /api/auth/admin-check', async () => {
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
          organization: {
            id: 'org-1',
            name: 'SupportIQ Demo',
            slug: 'supportiq-demo',
          },
        },
      ],
    });

    prismaService.organizationMember.findUnique.mockResolvedValue({
      organizationId: 'org-1',
      role: OrganizationRole.OWNER,
      user: {
        id: 'user-owner',
        email: 'owner@supportiq.test',
        status: UserStatus.ACTIVE,
      },
    });

    const loginResponse = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({
        email: 'owner@supportiq.test',
        password: 'StrongPass123!',
        organizationSlug: 'supportiq-demo',
      })
      .expect(201);

    const accessToken = (loginResponse.body as { accessToken: string })
      .accessToken;
    expect(typeof accessToken).toBe('string');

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
});
