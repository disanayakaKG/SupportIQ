import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';

import { PrismaService } from '../../database/prisma.service';
import { MembershipStatus, UserStatus } from '../../generated/prisma/enums';
import type {
  AuthenticatedUser,
  OrganizationRoleName,
} from './interfaces/authenticated-request.interface';

export interface JwtPayload {
  sub?: string;
  email?: string;
  organizationId?: string;
  role?: string;
  sid?: string;
  iat?: number;
  exp?: number;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(
    configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: configService.getOrThrow<string>('JWT_SECRET'),
    });
  }

  /**
   * Validates the decoded JWT payload against the active session, user status,
   * and current database-backed organization membership/role.
   */
  async validate(payload: JwtPayload): Promise<AuthenticatedUser> {
    if (
      !payload ||
      typeof payload.sub !== 'string' ||
      payload.sub.trim() === '' ||
      typeof payload.organizationId !== 'string' ||
      payload.organizationId.trim() === '' ||
      typeof payload.sid !== 'string' ||
      payload.sid.trim() === ''
    ) {
      throw new UnauthorizedException('Invalid authentication token');
    }

    let session: {
      id: string;
      userId: string;
      organizationId: string;
      expiresAt: Date;
      revokedAt: Date | null;
      user: {
        id: string;
        email: string;
        status: string;
        memberships: Array<{
          organizationId: string;
          role: OrganizationRoleName;
            status: string;
        }>;
      } | null;
    } | null;

    const now = new Date();

    try {
      session = await this.prisma.authSession.findUnique({
        where: { id: payload.sid },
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
                  organizationId: payload.organizationId,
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
    } catch (error) {
      // Invalid UUID syntax in PostgreSQL raises Prisma P2023; reject as 401.
      if ((error as { code?: string })?.code === 'P2023') {
        throw new UnauthorizedException('Invalid authentication token');
      }
      throw error;
    }

    if (
      !session ||
      session.revokedAt !== null ||
      session.expiresAt <= now ||
      session.userId !== payload.sub ||
      session.organizationId !== payload.organizationId
    ) {
      throw new UnauthorizedException('Session is invalid or revoked');
    }

    if (!session.user || session.user.status !== UserStatus.ACTIVE) {
      throw new UnauthorizedException('User is not authorized or inactive');
    }

    const membership = session.user.memberships[0];
    if (!membership || membership.status !== MembershipStatus.ACTIVE) {
      throw new UnauthorizedException('User is not authorized or inactive');
    }

    return {
      id: session.user.id,
      email: session.user.email,
      organizationId: session.organizationId,
      role: membership.role,
      sessionId: session.id,
    };
  }
}
