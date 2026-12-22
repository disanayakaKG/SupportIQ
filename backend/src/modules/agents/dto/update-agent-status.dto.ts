import { IsEnum } from 'class-validator';
import { MembershipStatus } from '../../../generated/prisma/enums';

export class UpdateAgentStatusDto {
  @IsEnum(MembershipStatus)
  status!: MembershipStatus;
}
