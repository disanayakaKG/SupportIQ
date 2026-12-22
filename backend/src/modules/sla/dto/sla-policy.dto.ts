import { Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsInt, IsOptional, IsString, Max, Min, MinLength, MaxLength } from 'class-validator';
import { TicketPriority } from '../../../generated/prisma/enums';

export class CreateSlaPolicyDto {
  @IsString() @MinLength(1) @MaxLength(120) name!: string;
  @IsEnum(TicketPriority) priority!: TicketPriority;
  @Type(() => Number) @IsInt() @Min(1) firstResponseMinutes!: number;
  @Type(() => Number) @IsInt() @Min(1) resolutionMinutes!: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) warningThresholdPercent?: number;
}
export class UpdateSlaPolicyDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(120) name?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) firstResponseMinutes?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) resolutionMinutes?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) warningThresholdPercent?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}
