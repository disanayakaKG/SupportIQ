import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';

import { PrismaService } from '../../database/prisma.service';
import { MembershipStatus, OrganizationRole, UserStatus } from '../../generated/prisma/enums';
import { JwtPayload, JwtStrategy } from './jwt.strategy';

describe('JwtStrategy', () => {
  let strategy: JwtStrategy;
  let prismaService: {
    authSession: {
      findUnique: jest.Mock;
    };
  };

  beforeEach(async () => {
    prismaService = {
      authSession: {
        findUnique: jest.fn(),
      },
    };

    const configService = {
      getOrThrow: jest.fn().mockReturnValue('test-jwt-secret-value'),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        JwtStrategy,
        { provide: ConfigService, useValue: configService },
        { provide: PrismaService, useValue: prismaService },
      ],
    }).compile();

    strategy = module.get<JwtStrategy>(JwtStrategy);
  });

  it('should be defined', () => {
    expect(strategy).toBeDefined();
  });

  it('should validate an active session and load current role from the database', async () => {
    prismaService.authSession.findUnique.mockResolvedValue({
      id: 'session-123',
      userId: 'user-123',
      organizationId: 'org-123',
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: null,
      user: {
        id: 'user-123',
        email: 'agent@supportiq.test',
        status: UserStatus.ACTIVE,
        memberships: [
          {
            organizationId: 'org-123',
            role: OrganizationRole.ADMIN,
            status: MembershipStatus.ACTIVE,
          },
        ],
      },
    });

    // Token claims OWNER, but DB membership has ADMIN; strategy must trust DB only.
    const payload: JwtPayload = {
      sub: 'user-123',
      email: 'stale@supportiq.test',
      organizationId: 'org-123',
      role: 'OWNER',
      sid: 'session-123',
    };

    const result = await strategy.validate(payload);

    expect(prismaService.authSession.findUnique).toHaveBeenCalledWith({
      where: { id: 'session-123' },
      select: {
        id: true,
        userId: true,
        organizationId: true,
        expiresAt: true,
        revokedAt: true,
        user: {
          select: {
            id: true,
            email: true,
            status: true,
            memberships: {
              where: {
                organizationId: 'org-123',
                status: MembershipStatus.ACTIVE,
              },
              select: {
                organizationId: true,
                role: true,
                status: true,
              },
            },
          },
        },
      },
    });

    expect(result).toEqual({
      id: 'user-123',
      email: 'agent@supportiq.test',
      organizationId: 'org-123',
      role: OrganizationRole.ADMIN,
      sessionId: 'session-123',
    });
  });

  it('should throw UnauthorizedException when sub, organizationId, or sid is missing', async () => {
    await expect(
      strategy.validate({ organizationId: 'org-123', sid: 'session-1' }),
    ).rejects.toThrow(UnauthorizedException);

    await expect(
      strategy.validate({ sub: 'user-123', sid: 'session-1' }),
    ).rejects.toThrow(UnauthorizedException);

    await expect(
      strategy.validate({ sub: 'user-123', organizationId: 'org-123' }),
    ).rejects.toThrow(UnauthorizedException);

    await expect(
      strategy.validate({
        sub: 'user-123',
        organizationId: 'org-123',
        sid: '   ',
      }),
    ).rejects.toThrow(UnauthorizedException);

    expect(prismaService.authSession.findUnique).not.toHaveBeenCalled();
  });

  it('should reject revoked, expired, missing, or mismatched sessions', async () => {
    prismaService.authSession.findUnique.mockResolvedValueOnce(null);
    await expect(
      strategy.validate({
        sub: 'user-123',
        organizationId: 'org-123',
        sid: 'session-missing',
      }),
    ).rejects.toThrow(UnauthorizedException);

    prismaService.authSession.findUnique.mockResolvedValueOnce({
      id: 'session-123',
      userId: 'user-123',
      organizationId: 'org-123',
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: new Date(),
      user: {
        id: 'user-123',
        email: 'a@b.test',
        status: UserStatus.ACTIVE,
        memberships: [{ organizationId: 'org-123', role: OrganizationRole.OWNER, status: MembershipStatus.ACTIVE }],
      },
    });
    await expect(
      strategy.validate({
        sub: 'user-123',
        organizationId: 'org-123',
        sid: 'session-123',
      }),
    ).rejects.toThrow(UnauthorizedException);

    prismaService.authSession.findUnique.mockResolvedValueOnce({
      id: 'session-123',
      userId: 'user-123',
      organizationId: 'org-123',
      expiresAt: new Date(Date.now() - 1_000),
      revokedAt: null,
      user: {
        id: 'user-123',
        email: 'a@b.test',
        status: UserStatus.ACTIVE,
        memberships: [{ organizationId: 'org-123', role: OrganizationRole.OWNER, status: MembershipStatus.ACTIVE }],
      },
    });
    await expect(
      strategy.validate({
        sub: 'user-123',
        organizationId: 'org-123',
        sid: 'session-123',
      }),
    ).rejects.toThrow(UnauthorizedException);

    prismaService.authSession.findUnique.mockResolvedValueOnce({
      id: 'session-123',
      userId: 'other-user',
      organizationId: 'org-123',
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: null,
      user: {
        id: 'other-user',
        email: 'other@b.test',
        status: UserStatus.ACTIVE,
        memberships: [{ organizationId: 'org-123', role: OrganizationRole.OWNER, status: MembershipStatus.ACTIVE }],
      },
    });
    await expect(
      strategy.validate({
        sub: 'user-123',
        organizationId: 'org-123',
        sid: 'session-123',
      }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('should throw UnauthorizedException when organization membership is missing', async () => {
    prismaService.authSession.findUnique.mockResolvedValue({
      id: 'session-123',
      userId: 'user-123',
      organizationId: 'org-123',
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: null,
      user: {
        id: 'user-123',
        email: 'agent@supportiq.test',
        status: UserStatus.ACTIVE,
        memberships: [],
      },
    });

    await expect(
      strategy.validate({
        sub: 'user-123',
        organizationId: 'org-123',
        sid: 'session-123',
      }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('should throw UnauthorizedException for suspended and invited users', async () => {
    prismaService.authSession.findUnique.mockResolvedValueOnce({
      id: 'session-123',
      userId: 'user-123',
      organizationId: 'org-123',
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: null,
      user: {
        id: 'user-123',
        email: 'suspended@supportiq.test',
        status: UserStatus.SUSPENDED,
        memberships: [{ organizationId: 'org-123', role: OrganizationRole.AGENT, status: MembershipStatus.ACTIVE }],
      },
    });

    await expect(
      strategy.validate({
        sub: 'user-123',
        organizationId: 'org-123',
        sid: 'session-123',
      }),
    ).rejects.toThrow(UnauthorizedException);

    prismaService.authSession.findUnique.mockResolvedValueOnce({
      id: 'session-123',
      userId: 'user-123',
      organizationId: 'org-123',
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: null,
      user: {
        id: 'user-123',
        email: 'invited@supportiq.test',
        status: UserStatus.INVITED,
        memberships: [{ organizationId: 'org-123', role: OrganizationRole.AGENT, status: MembershipStatus.ACTIVE }],
      },
    });

    await expect(
      strategy.validate({
        sub: 'user-123',
        organizationId: 'org-123',
        sid: 'session-123',
      }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('should throw UnauthorizedException when Prisma reports P2023 invalid UUID', async () => {
    prismaService.authSession.findUnique.mockRejectedValue({
      code: 'P2023',
    });

    await expect(
      strategy.validate({
        sub: 'user-123',
        organizationId: 'org-123',
        sid: 'not-a-uuid',
      }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('should rethrow unexpected database errors', async () => {
    prismaService.authSession.findUnique.mockRejectedValue(
      new Error('Database connection lost'),
    );

    await expect(
      strategy.validate({
        sub: 'user-123',
        organizationId: 'org-123',
        sid: 'session-123',
      }),
    ).rejects.toThrow('Database connection lost');
  });
});
