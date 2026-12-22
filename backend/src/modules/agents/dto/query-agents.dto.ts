import { Transform, Type } from 'class-transformer';
import { IsEnum, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { MembershipStatus, OrganizationRole } from '../../../generated/prisma/enums';

export const AGENT_SORT_FIELDS = ['joinedAt', 'email', 'firstName', 'lastName', 'role', 'status'] as const;
export type AgentSortField = (typeof AGENT_SORT_FIELDS)[number];

export class QueryAgentsDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  page = 1;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100)
  limit = 20;

  @IsOptional() @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value) @IsString() @MaxLength(200)
  search?: string;

  @IsOptional() @IsEnum(OrganizationRole)
  role?: OrganizationRole;

  @IsOptional() @IsEnum(MembershipStatus)
  status?: MembershipStatus;

  @IsOptional() @IsIn(AGENT_SORT_FIELDS)
  sortBy: AgentSortField = 'joinedAt';

  @IsOptional() @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim().toLowerCase() : value) @IsIn(['asc', 'desc'])
  sortOrder: 'asc' | 'desc' = 'asc';
}
