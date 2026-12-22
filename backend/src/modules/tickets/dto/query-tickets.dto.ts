import { Transform, Type } from 'class-transformer';
import { IsEnum, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { TicketChannel, TicketPriority, TicketStatus } from '../../../generated/prisma/enums';

export const TICKET_SORT_FIELDS = ['createdAt', 'updatedAt', 'subject', 'status', 'priority'] as const;
export type TicketSortField = (typeof TICKET_SORT_FIELDS)[number];
export type SortOrder = 'asc' | 'desc';

export class QueryTicketsDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  page = 1;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100)
  limit = 10;

  @IsOptional() @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value) @IsString() @MaxLength(200)
  search?: string;

  @IsOptional() @IsEnum(TicketStatus)
  status?: TicketStatus;

  @IsOptional() @IsEnum(TicketPriority)
  priority?: TicketPriority;

  @IsOptional() @IsEnum(TicketChannel)
  channel?: TicketChannel;

  @IsOptional() @IsUUID()
  customerId?: string;

  @IsOptional() @IsUUID()
  assignedToUserId?: string;

  @IsOptional() @IsIn(TICKET_SORT_FIELDS)
  sortBy: TicketSortField = 'createdAt';

  @IsOptional() @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim().toLowerCase() : value) @IsIn(['asc', 'desc'])
  sortOrder: SortOrder = 'desc';
}
