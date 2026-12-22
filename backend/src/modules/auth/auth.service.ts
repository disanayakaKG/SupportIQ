import {
  ConflictException,
  Injectable,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';

import { PrismaService } from '../../database/prisma.service';
import { SessionSocketRegistry } from '../../common/realtime/session-socket-registry.service';
import type { Prisma } from '../../generated/prisma/client';
import { MembershipStatus, OrganizationRole, UserStatus } from '../../generated/prisma/enums';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import {
  generateOpaqueRefreshToken,
  hashRefreshToken,
  parseDurationToMs,
} from './utils/token.utils';

export interface SessionMetadata {
  userAgent?: string;
  ipAddress?: string;
}

export interface AuthSessionResponse {
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: string;
  user: {
    id: string;
    email: string;
    firstName: string;
    lastName: string;
  };
  organization: {
    id: string;
    name: string;
    slug: string;
  };
  role: OrganizationRole;
}

export interface AuthSessionResult {
  response: AuthSessionResponse;
  refreshToken: string;
  sessionExpiresAt: Date;
}

export interface SessionSummary {
  id: string;
  createdAt: Date;
  lastUsedAt: Date;
  expiresAt: Date;
  userAgent: string | null;
  ipAddress: string | null;
  isCurrent: boolean;
  revoked: boolean;
  revokedAt: Date | null;
}

type RefreshOutcome =
  | { status: 'invalid' }
  | { status: 'reuse_detected' }
  | {
      status: 'rotated';
      sessionId: string;
      user: {
        id: string;
        email: string;
        firstName: string;
        lastName: string;
      };
      organization: {
        id: string;
        name: string;
        slug: string;
      };
      role: OrganizationRole;
      newRefreshToken: string;
      sessionExpiresAt: Date;
    };

@Injectable()
export class AuthService {
  private readonly accessTokenExpiresIn: string;
  private readonly refreshSessionTtlMs: number;
  private readonly isProduction: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    @Optional() private readonly socketRegistry?: SessionSocketRegistry,
  ) {
    this.accessTokenExpiresIn = this.configService.get<string>(
      'JWT_EXPIRES_IN',
      '15m',
    );
    parseDurationToMs(this.accessTokenExpiresIn, 'JWT_EXPIRES_IN');

    const refreshExpiresIn = this.configService.get<string>(
      'JWT_REFRESH_EXPIRES_IN',
      '7d',
    );
    this.refreshSessionTtlMs = parseDurationToMs(
      refreshExpiresIn,
      'JWT_REFRESH_EXPIRES_IN',
    );

    this.isProduction =
      this.configService.get<string>('NODE_ENV') === 'production';
  }

  isProductionEnv(): boolean {
    return this.isProduction;
  }

  async register(
    dto: RegisterDto,
    metadata?: SessionMetadata,
  ): Promise<AuthSessionResult> {
    const email = dto.email.trim().toLowerCase();
    const slug = dto.organizationSlug.trim().toLowerCase();

    const existingUser = await this.prisma.user.findUnique({
      where: { email },
    });

    if (existingUser) {
      throw new ConflictException('Email already registered');
    }

    const existingOrganization = await this.prisma.organization.findUnique({
      where: { slug },
    });

    if (existingOrganization) {
      throw new ConflictException('Organization slug already exists');
    }

    const passwordHash = await bcrypt.hash(dto.password, 12);
    const now = new Date();
    const sessionExpiresAt = new Date(now.getTime() + this.refreshSessionTtlMs);
    const rawRefreshToken = generateOpaqueRefreshToken();
    const tokenHash = hashRefreshToken(rawRefreshToken);

    const result = await this.prisma.$transaction(async (tx) => {
      const organization = await tx.organization.create({
        data: {
          name: dto.organizationName.trim(),
          slug,
        },
        select: {
          id: true,
          name: true,
          slug: true,
        },
      });

      const user = await tx.user.create({
        data: {
          email,
          passwordHash,
          firstName: dto.firstName.trim(),
          lastName: dto.lastName.trim(),
        },
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
        },
      });

      await tx.organizationMember.create({
        data: {
          organizationId: organization.id,
          userId: user.id,
          role: OrganizationRole.OWNER,
        },
      });

      const session = await tx.authSession.create({
        data: {
          userId: user.id,
          organizationId: organization.id,
          expiresAt: sessionExpiresAt,
          lastUsedAt: now,
          userAgent: metadata?.userAgent,
          ipAddress: metadata?.ipAddress,
        },
        select: {
          id: true,
        },
      });

      await tx.refreshToken.create({
        data: {
          sessionId: session.id,
          tokenHash,
          expiresAt: sessionExpiresAt,
        },
      });

      return { user, organization, sessionId: session.id };
    });

    const response = await this.createSessionResponse(
      result.user,
      result.organization,
      OrganizationRole.OWNER,
      result.sessionId,
    );

    return {
      response,
      refreshToken: rawRefreshToken,
      sessionExpiresAt,
    };
  }

  async login(
    dto: LoginDto,
    metadata?: SessionMetadata,
  ): Promise<AuthSessionResult> {
    const email = dto.email.trim().toLowerCase();
    const slug = dto.organizationSlug.trim().toLowerCase();

    const user = await this.prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        email: true,
        passwordHash: true,
        firstName: true,
        lastName: true,
        status: true,
        memberships: {
          where: { status: MembershipStatus.ACTIVE },
          select: {
            role: true,
            organization: {
              select: {
                id: true,
                name: true,
                slug: true,
              },
            },
          },
        },
      },
    });

    if (!user || user.status !== UserStatus.ACTIVE) {
      throw new UnauthorizedException(
        'Invalid email, password, or organization',
      );
    }

    const passwordValid = await bcrypt.compare(dto.password, user.passwordHash);

    if (!passwordValid) {
      throw new UnauthorizedException(
        'Invalid email, password, or organization',
      );
    }

    const membership = user.memberships.find(
      (item) => item.organization.slug === slug,
    );

    if (!membership) {
      throw new UnauthorizedException(
        'Invalid email, password, or organization',
      );
    }

    const now = new Date();
    const sessionExpiresAt = new Date(now.getTime() + this.refreshSessionTtlMs);
    const rawRefreshToken = generateOpaqueRefreshToken();
    const tokenHash = hashRefreshToken(rawRefreshToken);

    const session = await this.prisma.$transaction(async (tx) => {
      const createdSession = await tx.authSession.create({
        data: {
          userId: user.id,
          organizationId: membership.organization.id,
          expiresAt: sessionExpiresAt,
          lastUsedAt: now,
          userAgent: metadata?.userAgent,
          ipAddress: metadata?.ipAddress,
        },
        select: {
          id: true,
        },
      });

      await tx.refreshToken.create({
        data: {
          sessionId: createdSession.id,
          tokenHash,
          expiresAt: sessionExpiresAt,
        },
      });

      return createdSession;
    });

    const response = await this.createSessionResponse(
      {
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
      },
      membership.organization,
      membership.role,
      session.id,
    );

    return {
      response,
      refreshToken: rawRefreshToken,
      sessionExpiresAt,
    };
  }

  /**
   * Atomically rotates a refresh token within its session and revokes the
   * entire session tree if a previously consumed token is reused.
   */
  async refresh(rawRefreshToken: string | undefined): Promise<AuthSessionResult> {
    if (
      !rawRefreshToken ||
      typeof rawRefreshToken !== 'string' ||
      rawRefreshToken.trim() === ''
    ) {
      throw new UnauthorizedException('Refresh token is missing');
    }

    const tokenHash = hashRefreshToken(rawRefreshToken);
    const now = new Date();

    const revokedSessionIds = new Set<string>();
    const outcome: RefreshOutcome = await this.prisma.$transaction(
      async (tx) => {
        const existingToken = await tx.refreshToken.findUnique({
          where: { tokenHash },
          select: {
            id: true,
            sessionId: true,
            expiresAt: true,
            consumedAt: true,
            revokedAt: true,
            session: {
              select: {
                id: true,
                userId: true,
                organizationId: true,
                expiresAt: true,
                revokedAt: true,
                organization: {
                  select: {
                    id: true,
                    name: true,
                    slug: true,
                  },
                },
                user: {
                  select: {
                    id: true,
                    email: true,
                    firstName: true,
                    lastName: true,
                    status: true,
                    memberships: {
                      select: {
                        organizationId: true,
                        role: true,
                        status: true,
                      },
                    },
                  },
                },
              },
            },
          },
        });

        if (!existingToken || !existingToken.session) {
          return { status: 'invalid' };
        }

        const session = existingToken.session;

        // Reuse of an already-consumed token compromises the session -> revoke all.
        if (existingToken.consumedAt !== null) {
          await this.revokeSessionTree(tx, session.id, now);
          revokedSessionIds.add(session.id);
          return { status: 'reuse_detected' };
        }

        if (
          existingToken.revokedAt !== null ||
          existingToken.expiresAt <= now ||
          session.revokedAt !== null ||
          session.expiresAt <= now
        ) {
          if (session.revokedAt !== null) revokedSessionIds.add(session.id);
          return { status: 'invalid' };
        }

        const user = session.user;
        if (!user || user.status !== UserStatus.ACTIVE) {
          return { status: 'invalid' };
        }

        const membership = user.memberships.find(
          (item) => item.organizationId === session.organizationId && item.status === MembershipStatus.ACTIVE,
        );

        if (!membership) {
          return { status: 'invalid' };
        }

        // Conditional update prevents concurrent requests from rotating the same token twice.
        const claimed = await tx.refreshToken.updateMany({
          where: {
            id: existingToken.id,
            consumedAt: null,
            revokedAt: null,
            expiresAt: { gt: now },
          },
          data: {
            consumedAt: now,
          },
        });

        if (claimed.count === 0) {
          await this.revokeSessionTree(tx, session.id, now);
          revokedSessionIds.add(session.id);
          return { status: 'reuse_detected' };
        }

        const sessionUpdated = await tx.authSession.updateMany({
          where: {
            id: session.id,
            revokedAt: null,
            expiresAt: { gt: now },
          },
          data: {
            lastUsedAt: now,
          },
        });

        if (sessionUpdated.count === 0) {
          await tx.refreshToken.updateMany({
            where: { sessionId: session.id, revokedAt: null },
            data: { revokedAt: now },
          });
          revokedSessionIds.add(session.id);
          return { status: 'invalid' };
        }

        const newRefreshToken = generateOpaqueRefreshToken();
        const newTokenHash = hashRefreshToken(newRefreshToken);

        // Enforce absolute session expiry: new token never outlives the session.
        const replacement = await tx.refreshToken.create({
          data: {
            sessionId: session.id,
            tokenHash: newTokenHash,
            expiresAt: session.expiresAt,
          },
          select: {
            id: true,
          },
        });

        await tx.refreshToken.update({
          where: { id: existingToken.id },
          data: { replacedByTokenId: replacement.id },
        });

        return {
          status: 'rotated',
          sessionId: session.id,
          user: {
            id: user.id,
            email: user.email,
            firstName: user.firstName,
            lastName: user.lastName,
          },
          organization: session.organization,
          role: membership.role,
          newRefreshToken,
          sessionExpiresAt: session.expiresAt,
        };
      },
    );

    revokedSessionIds.forEach((sessionId) => this.socketRegistry?.disconnectSession(sessionId));

    if (outcome.status === 'reuse_detected') {
      throw new UnauthorizedException(
        'Refresh token reuse detected. Session has been revoked.',
      );
    }

    if (outcome.status === 'invalid') {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    const response = await this.createSessionResponse(
      outcome.user,
      outcome.organization,
      outcome.role,
      outcome.sessionId,
    );

    return {
      response,
      refreshToken: outcome.newRefreshToken,
      sessionExpiresAt: outcome.sessionExpiresAt,
    };
  }

  /**
   * Idempotently revokes the session associated with the presented refresh token.
   */
  async logout(rawRefreshToken: string | undefined): Promise<{ message: string }> {
    if (
      rawRefreshToken &&
      typeof rawRefreshToken === 'string' &&
      rawRefreshToken.trim() !== ''
    ) {
      const tokenHash = hashRefreshToken(rawRefreshToken);
      const now = new Date();

      const revokedSessionIds = await this.prisma.$transaction(async (tx) => {
        const tokenRecord = await tx.refreshToken.findUnique({
          where: { tokenHash },
          select: { sessionId: true },
        });

        if (!tokenRecord) return [];
        await this.revokeSessionTree(tx, tokenRecord.sessionId, now);
        return [tokenRecord.sessionId];
      });
      revokedSessionIds.forEach((sessionId) => this.socketRegistry?.disconnectSession(sessionId));
    }

    return { message: 'Logged out successfully' };
  }

  /**
   * Revokes all active sessions and refresh tokens belonging to the authenticated user.
   */
  async logoutAll(userId: string): Promise<{ message: string }> {
    const now = new Date();

    const revokedSessionIds = await this.prisma.$transaction(async (tx) => {
      const activeSessions = await tx.authSession.findMany({ where: { userId, revokedAt: null }, select: { id: true } });
      await tx.authSession.updateMany({
        where: {
          userId,
          revokedAt: null,
        },
        data: {
          revokedAt: now,
        },
      });

      await tx.refreshToken.updateMany({
        where: {
          session: {
            userId,
          },
          revokedAt: null,
        },
        data: {
          revokedAt: now,
        },
      });
      return activeSessions.map(({ id }) => id);
    });

    revokedSessionIds.forEach((sessionId) => this.socketRegistry?.disconnectSession(sessionId));
    this.socketRegistry?.disconnectUserSessions(userId);

    return { message: 'Logged out from all devices successfully' };
  }

  /**
   * Lists safe metadata for sessions belonging strictly to the authenticated user and tenant.
   */
  async listSessions(
    userId: string,
    organizationId: string,
    currentSessionId: string,
  ): Promise<SessionSummary[]> {
    const sessions = await this.prisma.authSession.findMany({
      where: {
        userId,
        organizationId,
      },
      orderBy: {
        createdAt: 'desc',
      },
      select: {
        id: true,
        createdAt: true,
        lastUsedAt: true,
        expiresAt: true,
        userAgent: true,
        ipAddress: true,
        revokedAt: true,
      },
    });

    return sessions.map((session) => ({
      id: session.id,
      createdAt: session.createdAt,
      lastUsedAt: session.lastUsedAt,
      expiresAt: session.expiresAt,
      userAgent: session.userAgent,
      ipAddress: session.ipAddress,
      isCurrent: session.id === currentSessionId,
      revoked: session.revokedAt !== null,
      revokedAt: session.revokedAt,
    }));
  }

  private async revokeSessionTree(
    tx: Prisma.TransactionClient,
    sessionId: string,
    now: Date,
  ): Promise<void> {
    await tx.authSession.updateMany({
      where: {
        id: sessionId,
        revokedAt: null,
      },
      data: {
        revokedAt: now,
      },
    });

    await tx.refreshToken.updateMany({
      where: {
        sessionId,
        revokedAt: null,
      },
      data: {
        revokedAt: now,
      },
    });
  }

  private async createSessionResponse(
    user: {
      id: string;
      email: string;
      firstName: string;
      lastName: string;
    },
    organization: {
      id: string;
      name: string;
      slug: string;
    },
    role: OrganizationRole,
    sessionId: string,
  ): Promise<AuthSessionResponse> {
    const accessToken = await this.jwtService.signAsync({
      sub: user.id,
      email: user.email,
      organizationId: organization.id,
      role,
      sid: sessionId,
    });

    return {
      accessToken,
      tokenType: 'Bearer',
      expiresIn: this.accessTokenExpiresIn,
      user: {
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
      },
      organization,
      role,
    };
  }
}
