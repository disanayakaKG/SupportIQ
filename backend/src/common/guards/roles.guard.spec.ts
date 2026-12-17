import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { Roles } from '../decorators/roles.decorator';
import { RolesGuard } from './roles.guard';
import type { OrganizationRoleName } from '../../modules/auth/interfaces/authenticated-request.interface';

describe('RolesGuard', () => {
  let guard: RolesGuard;
  let reflector: Reflector;

  const createMockContext = (
    user?: { role?: OrganizationRoleName },
    handler?: (...args: any[]) => unknown,
    controllerClass?: Function,
  ): ExecutionContext => {
    const defaultHandler = () => undefined;
    class DefaultController {}

    return {
      getHandler: () => handler ?? defaultHandler,
      getClass: () => controllerClass ?? DefaultController,
      switchToHttp: () => ({
        getRequest: () => (user !== undefined ? { user } : {}),
      }),
    } as unknown as ExecutionContext;
  };

  beforeEach(() => {
    reflector = new Reflector();
    guard = new RolesGuard(reflector);
  });

  it('should be defined', () => {
    expect(guard).toBeDefined();
  });

  it('should allow access when route has no @Roles metadata', () => {
    class PublicTestController {
      handle(this: void) {}
    }
    const instance = new PublicTestController();
    const context = createMockContext(
      { role: 'AGENT' },
      instance.handle,
      PublicTestController,
    );

    expect(guard.canActivate(context)).toBe(true);
  });

  it('should allow access when @Roles metadata is empty', () => {
    class EmptyRolesController {
      @Roles()
      handle(this: void) {}
    }
    const instance = new EmptyRolesController();
    const context = createMockContext(
      undefined,
      instance.handle,
      EmptyRolesController,
    );

    expect(guard.canActivate(context)).toBe(true);
  });

  it('should allow OWNER when route requires OWNER or ADMIN', () => {
    class AdminTestController {
      @Roles('OWNER', 'ADMIN')
      handle(this: void) {}
    }
    const instance = new AdminTestController();
    const context = createMockContext(
      { role: 'OWNER' },
      instance.handle,
      AdminTestController,
    );

    expect(guard.canActivate(context)).toBe(true);
  });

  it('should allow ADMIN when route requires OWNER or ADMIN', () => {
    class AdminTestController {
      @Roles('OWNER', 'ADMIN')
      handle(this: void) {}
    }
    const instance = new AdminTestController();
    const context = createMockContext(
      { role: 'ADMIN' },
      instance.handle,
      AdminTestController,
    );

    expect(guard.canActivate(context)).toBe(true);
  });

  it('should return false for AGENT when route requires OWNER or ADMIN', () => {
    class AdminTestController {
      @Roles('OWNER', 'ADMIN')
      handle(this: void) {}
    }
    const instance = new AdminTestController();
    const context = createMockContext(
      { role: 'AGENT' },
      instance.handle,
      AdminTestController,
    );

    expect(guard.canActivate(context)).toBe(false);
  });

  it('should return false when request has no authenticated user or role', () => {
    class AdminTestController {
      @Roles('OWNER', 'ADMIN')
      handle(this: void) {}
    }
    const instance = new AdminTestController();

    expect(
      guard.canActivate(
        createMockContext(undefined, instance.handle, AdminTestController),
      ),
    ).toBe(false);

    expect(
      guard.canActivate(
        createMockContext({}, instance.handle, AdminTestController),
      ),
    ).toBe(false);
  });

  it('should respect handler-level @Roles override over controller-level @Roles', () => {
    @Roles('OWNER')
    class OverrideTestController {
      @Roles('AGENT')
      agentRoute(this: void) {}
    }
    const instance = new OverrideTestController();

    expect(
      guard.canActivate(
        createMockContext(
          { role: 'AGENT' },
          instance.agentRoute,
          OverrideTestController,
        ),
      ),
    ).toBe(true);

    expect(
      guard.canActivate(
        createMockContext(
          { role: 'OWNER' },
          instance.agentRoute,
          OverrideTestController,
        ),
      ),
    ).toBe(false);
  });
});
