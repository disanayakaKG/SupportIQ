import { SetMetadata } from '@nestjs/common';

import type { OrganizationRoleName } from '../../modules/auth/interfaces/authenticated-request.interface';

export const ROLES_KEY = 'roles';

export const Roles = (...roles: OrganizationRoleName[]) =>
  SetMetadata(ROLES_KEY, roles);
