import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';

import { PrismaService } from '../../database/prisma.service';
import { OrganizationRole, UserStatus } from '../../generated/prisma/enums';
import { JwtPayload, JwtStrategy } from './jwt.strategy';

describe('JwtStrategy', () => {
  let strategy: JwtStrategy;
  let prismaService: {
    organizationMember: {
      findUnique: jest.Mock;
    };
  };

  beforeEach(async () => {
    prismaService = {
      organizationMember: {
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

  it('should validate an active user and load the current role from the database', async () => {
    prismaService.organizationMember.findUnique.mockResolvedValue({
      organizationId: 'org-123',
      role: OrganizationRole.ADMIN,
      user: {
        id: 'user-123',
        email: 'agent@supportiq.test',
        status: UserStatus.ACTIVE,
      },
    });

    // Token claims OWNER, but DB has ADMIN; strategy must trust DB only.
    const payload: JwtPayload = {
      sub: 'user-123',
      email: 'stale@supportiq.test',
      organizationId: 'org-123',
      role: 'OWNER',
    };

    const result = await strategy.validate(payload);

    expect(prismaService.organizationMember.findUnique).toHaveBeenCalledWith({
      where: {
        organizationId_userId: {
          organizationId: 'org-123',
          userId: 'user-123',
        },
      },
      select: {
        organizationId: true,
        role: true,
        user: {
          select: {
            id: true,
            email: true,
            status: true,
          },
        },
      },
    });

    expect(result).toEqual({
      id: 'user-123',
      email: 'agent@supportiq.test',
      organizationId: 'org-123',
      role: OrganizationRole.ADMIN,
    });
  });

  it('should throw UnauthorizedException when sub or organizationId is missing', async () => {
    await expect(
      strategy.validate({ organizationId: 'org-123' }),
    ).rejects.toThrow(UnauthorizedException);

    await expect(strategy.validate({ sub: 'user-123' })).rejects.toThrow(
      UnauthorizedException,
    );

    await expect(
      strategy.validate({ sub: '   ', organizationId: 'org-123' }),
    ).rejects.toThrow(UnauthorizedException);

    expect(prismaService.organizationMember.findUnique).not.toHaveBeenCalled();
  });

  it('should throw UnauthorizedException when organization membership is missing', async () => {
    prismaService.organizationMember.findUnique.mockResolvedValue(null);

    await expect(
      strategy.validate({
        sub: 'user-123',
        organizationId: 'other-org-456',
      }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('should throw UnauthorizedException for suspended users', async () => {
    prismaService.organizationMember.findUnique.mockResolvedValue({
      organizationId: 'org-123',
      role: OrganizationRole.AGENT,
      user: {
        id: 'user-123',
        email: 'suspended@supportiq.test',
        status: UserStatus.SUSPENDED,
      },
    });

    await expect(
      strategy.validate({
        sub: 'user-123',
        organizationId: 'org-123',
      }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('should throw UnauthorizedException for invited users', async () => {
    prismaService.organizationMember.findUnique.mockResolvedValue({
      organizationId: 'org-123',
      role: OrganizationRole.AGENT,
      user: {
        id: 'user-123',
        email: 'invited@supportiq.test',
        status: UserStatus.INVITED,
      },
    });

    await expect(
      strategy.validate({
        sub: 'user-123',
        organizationId: 'org-123',
      }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('should throw UnauthorizedException when Prisma reports P2023 invalid UUID', async () => {
    prismaService.organizationMember.findUnique.mockRejectedValue({
      code: 'P2023',
    });

    await expect(
      strategy.validate({
        sub: 'invalid-uuid',
        organizationId: 'org-123',
      }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('should rethrow unexpected database errors', async () => {
    prismaService.organizationMember.findUnique.mockRejectedValue(
      new Error('Database connection lost'),
    );

    await expect(
      strategy.validate({
        sub: 'user-123',
        organizationId: 'org-123',
      }),
    ).rejects.toThrow('Database connection lost');
  });
});
