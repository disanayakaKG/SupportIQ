import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { NotificationType } from '../../../generated/prisma/enums';

export class QueryNotificationsDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 20;
  @IsOptional() @Transform(({ value }) => value === true || value === 'true' ? true : value === false || value === 'false' ? false : value) @IsBoolean() isRead?: boolean;
  @IsOptional() @IsEnum(NotificationType) type?: NotificationType;
  @IsOptional() @IsString() sortOrder?: 'asc' | 'desc';
}
