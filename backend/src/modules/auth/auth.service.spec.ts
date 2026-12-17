import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';

import { PrismaService } from '../../database/prisma.service';
import { AuthService } from './auth.service';

describe('AuthService', () => {
  let service: AuthService;
  let prismaService: {
    user: { findUnique: jest.Mock };
    organization: { findUnique: jest.Mock };
    $transaction: jest.Mock;
  };
  let jwtService: { signAsync: jest.Mock };

  beforeEach(async () => {
    prismaService = {
      user: { findUnique: jest.fn() },
      organization: { findUnique: jest.fn() },
      $transaction: jest.fn(),
    };

    jwtService = {
      signAsync: jest.fn().mockResolvedValue('signed-jwt-token'),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: PrismaService, useValue: prismaService },
        { provide: JwtService, useValue: jwtService },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should register an organization, owner user, and return a session without passwordHash', async () => {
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
        };
        return callback(tx);
      },
    );

    const result = await service.register({
      organizationName: 'Acme Support',
      organizationSlug: 'acme-support',
      firstName: 'Ada',
      lastName: 'Lovelace',
      email: 'Owner@Acme.Test',
      password: 'Password123!',
    });

    expect(result.accessToken).toBe('signed-jwt-token');
    expect(result.role).toBe('OWNER');
    expect(result.user).toEqual(createdUser);
    expect(result.user).not.toHaveProperty('passwordHash');
    expect(jwtService.signAsync).toHaveBeenCalledWith({
      sub: 'user-1',
      email: 'owner@acme.test',
      organizationId: 'org-1',
      role: 'OWNER',
    });
  });

  it('should login an active user with valid credentials and organization membership', async () => {
    const passwordHash = await bcrypt.hash('Password123!', 4);

    prismaService.user.findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'admin@acme.test',
      passwordHash,
      firstName: 'Grace',
      lastName: 'Hopper',
      status: 'ACTIVE',
      memberships: [
        {
          role: 'ADMIN',
          organization: {
            id: 'org-1',
            name: 'Acme Support',
            slug: 'acme-support',
          },
        },
      ],
    });

    const result = await service.login({
      email: 'admin@acme.test',
      password: 'Password123!',
      organizationSlug: 'acme-support',
    });

    expect(result.accessToken).toBe('signed-jwt-token');
    expect(result.role).toBe('ADMIN');
    expect(result.user).not.toHaveProperty('passwordHash');
  });

  it('should reject login for inactive users', async () => {
    prismaService.user.findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'suspended@acme.test',
      passwordHash: 'hash',
      status: 'SUSPENDED',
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

  it('should reject login when organization membership does not match', async () => {
    const passwordHash = await bcrypt.hash('Password123!', 4);

    prismaService.user.findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'agent@acme.test',
      passwordHash,
      firstName: 'Alan',
      lastName: 'Turing',
      status: 'ACTIVE',
      memberships: [
        {
          role: 'AGENT',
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
});
