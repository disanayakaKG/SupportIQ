import { ExecutionContext, UnauthorizedException } from '@nestjs/common';

import { JwtAuthGuard } from './jwt-auth.guard';

describe('JwtAuthGuard', () => {
  let guard: JwtAuthGuard;

  beforeEach(() => {
    guard = new JwtAuthGuard();
  });

  it('should be defined', () => {
    expect(guard).toBeDefined();
  });

  it('should return the authenticated user when handleRequest succeeds', () => {
    const context = {} as ExecutionContext;
    const authenticatedUser = {
      id: 'user-123',
      email: 'owner@supportiq.test',
      organizationId: 'org-123',
      role: 'OWNER' as const,
    };

    const result = guard.handleRequest(
      null,
      authenticatedUser,
      undefined,
      context,
    );

    expect(result).toEqual(authenticatedUser);
  });

  it('should throw UnauthorizedException when user is missing', () => {
    const context = {} as ExecutionContext;

    expect(() =>
      guard.handleRequest(null, false, new Error('No auth token'), context),
    ).toThrow(UnauthorizedException);
  });

  it('should rethrow error when Passport passes an error', () => {
    const context = {} as ExecutionContext;
    const customError = new UnauthorizedException('Token expired');

    expect(() =>
      guard.handleRequest(customError, null, undefined, context),
    ).toThrow(customError);
  });
});
