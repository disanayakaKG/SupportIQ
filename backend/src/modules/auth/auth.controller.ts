import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';

import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthService, SessionMetadata } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import type { AuthenticatedRequest } from './interfaces/authenticated-request.interface';
import { JwtAuthGuard } from './jwt-auth.guard';
import {
  buildRefreshCookieOptions,
  REFRESH_COOKIE_NAME,
} from './utils/token.utils';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  async register(
    @Body() dto: RegisterDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.register(
      dto,
      this.extractSessionMetadata(req),
    );
    this.setRefreshCookie(res, result.refreshToken, result.sessionExpiresAt);
    return result.response;
  }

  @Post('login')
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.login(
      dto,
      this.extractSessionMetadata(req),
    );
    this.setRefreshCookie(res, result.refreshToken, result.sessionExpiresAt);
    return result.response;
  }

  @HttpCode(HttpStatus.OK)
  @Post('refresh')
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const rawRefreshToken = this.extractRefreshCookie(req);
    const result = await this.authService.refresh(rawRefreshToken);
    this.setRefreshCookie(res, result.refreshToken, result.sessionExpiresAt);
    return result.response;
  }

  @HttpCode(HttpStatus.OK)
  @Post('logout')
  async logout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const rawRefreshToken = this.extractRefreshCookie(req);
    const result = await this.authService.logout(rawRefreshToken);
    this.clearRefreshCookie(res);
    return result;
  }

  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @Post('logout-all')
  async logoutAll(
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.logoutAll(req.user.id);
    this.clearRefreshCookie(res);
    return result;
  }

  @UseGuards(JwtAuthGuard)
  @Get('sessions')
  listSessions(@Req() req: AuthenticatedRequest) {
    return this.authService.listSessions(
      req.user.id,
      req.user.organizationId,
      req.user.sessionId,
    );
  }

  @UseGuards(JwtAuthGuard)
  @Get('me')
  getMe(@Req() req: AuthenticatedRequest) {
    return {
      id: req.user.id,
      email: req.user.email,
      organizationId: req.user.organizationId,
      role: req.user.role,
    };
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('OWNER', 'ADMIN')
  @Get('admin-check')
  adminCheck(@Req() req: AuthenticatedRequest) {
    return {
      message: 'Admin access granted',
      user: {
        id: req.user.id,
        email: req.user.email,
        organizationId: req.user.organizationId,
        role: req.user.role,
      },
    };
  }

  private extractRefreshCookie(req: Request): string | undefined {
    const rawCookie: unknown = req.cookies?.[REFRESH_COOKIE_NAME];
    return typeof rawCookie === 'string' ? rawCookie : undefined;
  }

  private extractSessionMetadata(req: Request): SessionMetadata {
    const rawUserAgent = req.headers?.['user-agent'];
    const userAgent =
      typeof rawUserAgent === 'string' && rawUserAgent.trim() !== ''
        ? rawUserAgent.trim().slice(0, 512)
        : undefined;

    const rawIp = req.ip || req.socket?.remoteAddress;
    const ipAddress =
      typeof rawIp === 'string' && rawIp.trim() !== ''
        ? rawIp.trim().slice(0, 64)
        : undefined;

    return { userAgent, ipAddress };
  }

  private setRefreshCookie(
    res: Response,
    refreshToken: string,
    expiresAt: Date,
  ): void {
    res.cookie(
      REFRESH_COOKIE_NAME,
      refreshToken,
      buildRefreshCookieOptions(this.authService.isProductionEnv(), expiresAt),
    );
  }

  private clearRefreshCookie(res: Response): void {
    res.clearCookie(
      REFRESH_COOKIE_NAME,
      buildRefreshCookieOptions(this.authService.isProductionEnv()),
    );
  }
}
