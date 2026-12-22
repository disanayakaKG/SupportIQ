import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';

import { PrismaService } from '../../database/prisma.service';
import { SessionSocketRegistry } from '../../common/realtime/session-socket-registry.service';
import { OrganizationRole, UserStatus } from '../../generated/prisma/enums';
import { AuthService } from './auth.service';
import { hashRefreshToken } from './utils/token.utils';

describe('AuthService', () => {
  let service: AuthService;
  let prismaService: {
    user: { findUnique: jest.Mock };
    organization: { findUnique: jest.Mock };
    authSession: { findMany: jest.Mock };
    $transaction: jest.Mock;
  };
  let jwtService: { signAsync: jest.Mock };
  let configService: { get: jest.Mock };
  let socketRegistry: { disconnectSession: jest.Mock; disconnectUserSessions: jest.Mock };

  beforeEach(async () => {
    prismaService = {
      user: { findUnique: jest.fn() },
      organization: { findUnique: jest.fn() },
      authSession: { findMany: jest.fn() },
      $transaction: jest.fn(),
    };

    jwtService = {
      signAsync: jest.fn().mockResolvedValue('signed-jwt-token'),
    };

    configService = {
      get: jest.fn((key: string, defaultValue?: string) => {
        const values: Record<string, string> = {
          JWT_EXPIRES_IN: '15m',
          JWT_REFRESH_EXPIRES_IN: '7d',
          NODE_ENV: 'test',
        };
        return values[key] ?? defaultValue;
      }),
    };
    socketRegistry = { disconnectSession: jest.fn(), disconnectUserSessions: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: PrismaService, useValue: prismaService },
        { provide: JwtService, useValue: jwtService },
        { provide: ConfigService, useValue: configService },
        { provide: SessionSocketRegistry, useValue: socketRegistry },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('register creates organization, user, OWNER membership, AuthSession, and hashed RefreshToken', async () => {
    prismaService.user.findUnique.mockResolvedValue(null);
    prismaService.organization.findUnique.mockResolvedValue(null);

    const createdOrganization = {
      id: 'org-1',
      name: 'Acme Support',
      slug: 'acme-support',
    };
    const createdUser = {
      id: 'user-1',
      email: 'owner@acme.test',
      firstName: 'Ada',
      lastName: 'Lovelace',
    };

    const createSessionMock = jest.fn().mockResolvedValue({ id: 'session-1' });
    const createRefreshTokenMock = jest.fn().mockResolvedValue({ id: 'rt-1' });

    prismaService.$transaction.mockImplementation(
      async (callback: (tx: any) => Promise<any>) => {
        const tx = {
          organization: {
            create: jest.fn().mockResolvedValue(createdOrganization),
          },
          user: {
            create: jest.fn().mockResolvedValue(createdUser),
          },
          organizationMember: {
            create: jest.fn().mockResolvedValue({}),
          },
          authSession: {
            create: createSessionMock,
          },
          refreshToken: {
            create: createRefreshTokenMock,
          },
        };
        return callback(tx);
      },
    );

    const result = await service.register(
      {
        organizationName: 'Acme Support',
        organizationSlug: 'acme-support',
        firstName: 'Ada',
        lastName: 'Lovelace',
        email: 'Owner@Acme.Test',
        password: 'Password123!',
      },
      { userAgent: 'JestAgent/1.0', ipAddress: '127.0.0.1' },
    );

    expect(result.response.accessToken).toBe('signed-jwt-token');
    expect(result.response.role).toBe('OWNER');
    expect(result.response.user).toEqual(createdUser);
    expect(result.response).not.toHaveProperty('refreshToken');
    expect(result.response.user).not.toHaveProperty('passwordHash');
    expect(result.refreshToken).toBeTruthy();

    expect(createSessionMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: 'user-1',
          organizationId: 'org-1',
          userAgent: 'JestAgent/1.0',
          ipAddress: '127.0.0.1',
        }),
      }),
    );

    const savedTokenCall = createRefreshTokenMock.mock.calls[0][0] as {
      data: { tokenHash: string; sessionId: string };
    };
    expect(savedTokenCall.data.sessionId).toBe('session-1');
    expect(savedTokenCall.data.tokenHash).toBe(
      hashRefreshToken(result.refreshToken),
    );
    expect(savedTokenCall.data.tokenHash).not.toBe(result.refreshToken);

    expect(jwtService.signAsync).toHaveBeenCalledWith({
      sub: 'user-1',
      email: 'owner@acme.test',
      organizationId: 'org-1',
      role: 'OWNER',
      sid: 'session-1',
    });
  });

  it('login creates an AuthSession, stores SHA-256 tokenHash, and includes sid in JWT', async () => {
    const passwordHash = await bcrypt.hash('Password123!', 4);

    prismaService.user.findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'admin@acme.test',
      passwordHash,
      firstName: 'Grace',
      lastName: 'Hopper',
      status: UserStatus.ACTIVE,
      memberships: [
        {
          role: OrganizationRole.ADMIN,
          organization: {
            id: 'org-1',
            name: 'Acme Support',
            slug: 'acme-support',
          },
        },
      ],
    });

    const createSessionMock = jest.fn().mockResolvedValue({ id: 'session-2' });
    const createRefreshTokenMock = jest.fn().mockResolvedValue({ id: 'rt-2' });

    prismaService.$transaction.mockImplementation(
      async (callback: (tx: any) => Promise<any>) => {
        const tx = {
          authSession: { create: createSessionMock },
          refreshToken: { create: createRefreshTokenMock },
        };
        return callback(tx);
      },
    );

    const result = await service.login({
      email: 'admin@acme.test',
      password: 'Password123!',
      organizationSlug: 'acme-support',
    });

    expect(result.response.accessToken).toBe('signed-jwt-token');
    expect(result.response.role).toBe('ADMIN');
    expect(result.response).not.toHaveProperty('refreshToken');
    expect(result.response.user).not.toHaveProperty('passwordHash');

    const savedTokenCall = createRefreshTokenMock.mock.calls[0][0] as {
      data: { tokenHash: string };
    };
    expect(savedTokenCall.data.tokenHash).toBe(
      hashRefreshToken(result.refreshToken),
    );
    expect(jwtService.signAsync).toHaveBeenCalledWith({
      sub: 'user-1',
      email: 'admin@acme.test',
      organizationId: 'org-1',
      role: 'ADMIN',
      sid: 'session-2',
    });
  });

  it('login rejects inactive users', async () => {
    prismaService.user.findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'suspended@acme.test',
      passwordHash: 'hash',
      status: UserStatus.SUSPENDED,
      memberships: [],
    });

    await expect(
      service.login({
        email: 'suspended@acme.test',
        password: 'Password123!',
        organizationSlug: 'acme-support',
      }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('login rejects missing organization membership', async () => {
    const passwordHash = await bcrypt.hash('Password123!', 4);

    prismaService.user.findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'agent@acme.test',
      passwordHash,
      firstName: 'Alan',
      lastName: 'Turing',
      status: UserStatus.ACTIVE,
      memberships: [
        {
          role: OrganizationRole.AGENT,
          organization: {
            id: 'org-1',
            name: 'Acme Support',
            slug: 'acme-support',
          },
        },
      ],
    });

    await expect(
      service.login({
        email: 'agent@acme.test',
        password: 'Password123!',
        organizationSlug: 'wrong-org',
      }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('refresh rotates token atomically and preserves absolute session expiry', async () => {
    const sessionExpiresAt = new Date(Date.now() + 86_400_000);
    const updateManyToken = jest.fn().mockResolvedValue({ count: 1 });
    const updateManySession = jest.fn().mockResolvedValue({ count: 1 });
    const createToken = jest.fn().mockResolvedValue({ id: 'rt-new' });
    const updateOldToken = jest.fn().mockResolvedValue({ id: 'rt-old' });

    prismaService.$transaction.mockImplementation(
      async (callback: (tx: any) => Promise<any>) => {
        const tx = {
          refreshToken: {
            findUnique: jest.fn().mockResolvedValue({
              id: 'rt-old',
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
                  name: 'Acme',
                  slug: 'acme',
                },
                user: {
                  id: 'user-1',
                  email: 'owner@acme.test',
                  firstName: 'Ada',
                  lastName: 'Lovelace',
                  status: UserStatus.ACTIVE,
                  memberships: [
                    { organizationId: 'org-1', role: OrganizationRole.OWNER, status: 'ACTIVE' },
                  ],
                },
              },
            }),
            updateMany: updateManyToken,
            create: createToken,
            update: updateOldToken,
          },
          authSession: {
            updateMany: updateManySession,
          },
        };
        return callback(tx);
      },
    );

    const result = await service.refresh('raw-refresh-token-value');

    expect(result.sessionExpiresAt).toEqual(sessionExpiresAt);
    expect(result.refreshToken).not.toBe('raw-refresh-token-value');
    expect(result.response.accessToken).toBe('signed-jwt-token');
    expect(createToken).toHaveBeenCalledWith({
      data: {
        sessionId: 'session-1',
        tokenHash: hashRefreshToken(result.refreshToken),
        expiresAt: sessionExpiresAt,
      },
      select: { id: true },
    });
    expect(updateOldToken).toHaveBeenCalledWith({
      where: { id: 'rt-old' },
      data: { replacedByTokenId: 'rt-new' },
    });
  });

  it('refresh revokes the entire session tree when a consumed token is reused', async () => {
    const revokeSessionMock = jest.fn().mockResolvedValue({ count: 1 });
    const revokeTokensMock = jest.fn().mockResolvedValue({ count: 2 });

    prismaService.$transaction.mockImplementation(
      async (callback: (tx: any) => Promise<any>) => {
        const tx = {
          refreshToken: {
            findUnique: jest.fn().mockResolvedValue({
              id: 'rt-old',
              sessionId: 'session-compromised',
              expiresAt: new Date(Date.now() + 60_000),
              consumedAt: new Date(Date.now() - 5_000),
              revokedAt: null,
              session: {
                id: 'session-compromised',
                userId: 'user-1',
                organizationId: 'org-1',
                expiresAt: new Date(Date.now() + 60_000),
                revokedAt: null,
                organization: { id: 'org-1', name: 'Acme', slug: 'acme' },
                user: {
                  id: 'user-1',
                  email: 'owner@acme.test',
                  firstName: 'Ada',
                  lastName: 'Lovelace',
                  status: UserStatus.ACTIVE,
                  memberships: [
                    { organizationId: 'org-1', role: OrganizationRole.OWNER, status: 'ACTIVE' },
                  ],
                },
              },
            }),
            updateMany: revokeTokensMock,
          },
          authSession: {
            updateMany: revokeSessionMock,
          },
        };
        return callback(tx);
      },
    );

    await expect(service.refresh('reused-token')).rejects.toThrow(
      UnauthorizedException,
    );

    expect(revokeSessionMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'session-compromised', revokedAt: null },
      }),
    );
    expect(revokeTokensMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { sessionId: 'session-compromised', revokedAt: null },
      }),
    );
  });

  it('refresh treats zero-row conditional update (concurrent race) as reuse and revokes session', async () => {
    const revokeSessionMock = jest.fn().mockResolvedValue({ count: 1 });
    const updateManyToken = jest
      .fn()
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 2 });

    prismaService.$transaction.mockImplementation(
      async (callback: (tx: any) => Promise<any>) => {
        const tx = {
          refreshToken: {
            findUnique: jest.fn().mockResolvedValue({
              id: 'rt-race',
              sessionId: 'session-race',
              expiresAt: new Date(Date.now() + 60_000),
              consumedAt: null,
              revokedAt: null,
              session: {
                id: 'session-race',
                userId: 'user-1',
                organizationId: 'org-1',
                expiresAt: new Date(Date.now() + 60_000),
                revokedAt: null,
                organization: { id: 'org-1', name: 'Acme', slug: 'acme' },
                user: {
                  id: 'user-1',
                  email: 'owner@acme.test',
                  firstName: 'Ada',
                  lastName: 'Lovelace',
                  status: UserStatus.ACTIVE,
                  memberships: [
                    { organizationId: 'org-1', role: OrganizationRole.OWNER, status: 'ACTIVE' },
                  ],
                },
              },
            }),
            updateMany: updateManyToken,
          },
          authSession: {
            updateMany: revokeSessionMock,
          },
        };
        return callback(tx);
      },
    );

    await expect(service.refresh('race-token')).rejects.toThrow(
      UnauthorizedException,
    );
    expect(revokeSessionMock).toHaveBeenCalledTimes(1);
    expect(updateManyToken).toHaveBeenCalledTimes(2);
  });

  it('logout revokes the token session and stays idempotent when missing', async () => {
    const revokeSessionMock = jest.fn().mockResolvedValue({ count: 1 });
    const revokeTokensMock = jest.fn().mockResolvedValue({ count: 1 });

    prismaService.$transaction.mockImplementation(
      async (callback: (tx: any) => Promise<any>) => {
        const tx = {
          refreshToken: {
            findUnique: jest
              .fn()
              .mockResolvedValue({ sessionId: 'session-logout' }),
            updateMany: revokeTokensMock,
          },
          authSession: {
            updateMany: revokeSessionMock,
          },
        };
        return callback(tx);
      },
    );

    await expect(service.logout('some-token')).resolves.toEqual({
      message: 'Logged out successfully',
    });
    expect(revokeSessionMock).toHaveBeenCalledTimes(1);
    expect(revokeTokensMock).toHaveBeenCalledTimes(1);

    await expect(service.logout(undefined)).resolves.toEqual({
      message: 'Logged out successfully',
    });
  });

  it('logoutAll revokes all sessions and refresh tokens only for the target user', async () => {
    const updateSessionsMock = jest.fn().mockResolvedValue({ count: 3 });
    const updateTokensMock = jest.fn().mockResolvedValue({ count: 3 });

    prismaService.$transaction.mockImplementation(
      async (callback: (tx: any) => Promise<any>) => {
        const tx = {
          authSession: {
            findMany: jest.fn().mockResolvedValue([{ id: 'session-1' }, { id: 'session-2' }, { id: 'session-3' }]),
            updateMany: updateSessionsMock,
          },
          refreshToken: { updateMany: updateTokensMock },
        };
        return callback(tx);
      },
    );

    await expect(service.logoutAll('user-1')).resolves.toEqual({
      message: 'Logged out from all devices successfully',
    });

    expect(updateSessionsMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'user-1', revokedAt: null },
      }),
    );
    expect(updateTokensMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { session: { userId: 'user-1' }, revokedAt: null },
      }),
    );
    expect(socketRegistry.disconnectSession.mock.calls).toEqual([['session-1'], ['session-2'], ['session-3']]);
    expect(socketRegistry.disconnectUserSessions).toHaveBeenCalledWith('user-1');
  });

  it('listSessions returns only safe metadata scoped to user and organization', async () => {
    const now = new Date();
    const expires = new Date(now.getTime() + 60_000);
    prismaService.authSession.findMany.mockResolvedValue([
      {
        id: 'session-current',
        createdAt: now,
        lastUsedAt: now,
        expiresAt: expires,
        userAgent: 'Mozilla/5.0',
        ipAddress: '127.0.0.1',
        revokedAt: null,
      },
      {
        id: 'session-old',
        createdAt: now,
        lastUsedAt: now,
        expiresAt: expires,
        userAgent: 'PostmanRuntime',
        ipAddress: '127.0.0.1',
        revokedAt: now,
      },
    ]);

    const sessions = await service.listSessions(
      'user-1',
      'org-1',
      'session-current',
    );

    expect(prismaService.authSession.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'user-1', organizationId: 'org-1' },
      }),
    );
    expect(sessions).toEqual([
      {
        id: 'session-current',
        createdAt: now,
        lastUsedAt: now,
        expiresAt: expires,
        userAgent: 'Mozilla/5.0',
        ipAddress: '127.0.0.1',
        isCurrent: true,
        revoked: false,
        revokedAt: null,
      },
      {
        id: 'session-old',
        createdAt: now,
        lastUsedAt: now,
        expiresAt: expires,
        userAgent: 'PostmanRuntime',
        ipAddress: '127.0.0.1',
        isCurrent: false,
        revoked: true,
        revokedAt: now,
      },
    ]);
  });
});
