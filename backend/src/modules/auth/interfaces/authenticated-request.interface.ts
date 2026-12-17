import type { Request } from 'express';

export type OrganizationRoleName = 'OWNER' | 'ADMIN' | 'AGENT';

export interface AuthenticatedUser {
  id: string;
  email: string;
  organizationId: string;
  role: OrganizationRoleName;
  sessionId: string;
}

export interface AuthenticatedRequest extends Request {
  user: AuthenticatedUser;
}
