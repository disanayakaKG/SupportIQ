import { IsIn } from 'class-validator';
import { OrganizationRole } from '../../../generated/prisma/enums';

export class UpdateAgentRoleDto {
  @IsIn([OrganizationRole.ADMIN, OrganizationRole.AGENT])
  role!: OrganizationRole;
}
