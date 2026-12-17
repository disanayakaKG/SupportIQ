import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';

import { PrismaService } from '../../database/prisma.service';
import { UserStatus } from '../../generated/prisma/enums';
import type { AuthenticatedUser } from './interfaces/authenticated-request.interface';

export interface JwtPayload {
  sub?: string;
  email?: string;
  organizationId?: string;
  role?: string;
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
   * Validates the decoded JWT payload against the database to confirm the
   * user's active status and current organization membership/role.
   */
  async validate(payload: JwtPayload): Promise<AuthenticatedUser> {
    if (
      !payload ||
      typeof payload.sub !== 'string' ||
      payload.sub.trim() === '' ||
      typeof payload.organizationId !== 'string' ||
      payload.organizationId.trim() === ''
    ) {
      throw new UnauthorizedException('Invalid authentication token');
    }

    let membership: {
      organizationId: string;
      role: AuthenticatedUser['role'];
      user: {
        id: string;
        email: string;
        status: string;
      } | null;
    } | null;

    try {
      membership = await this.prisma.organizationMember.findUnique({
        where: {
          organizationId_userId: {
            organizationId: payload.organizationId,
            userId: payload.sub,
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
    } catch (error) {
      // Invalid UUID syntax in PostgreSQL raises Prisma P2023; reject as 401.
      if ((error as { code?: string })?.code === 'P2023') {
        throw new UnauthorizedException('Invalid authentication token');
      }
      throw error;
    }

    if (
      !membership ||
      !membership.user ||
      membership.user.status !== UserStatus.ACTIVE
    ) {
      throw new UnauthorizedException('User is not authorized or inactive');
    }

    return {
      id: membership.user.id,
      email: membership.user.email,
      organizationId: membership.organizationId,
      role: membership.role,
    };
  }
}
