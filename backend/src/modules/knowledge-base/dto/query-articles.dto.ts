import { Transform, Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { ArticleStatus } from '../../../generated/prisma/enums';

export class QueryArticlesDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 10;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() : value) @IsString() @MaxLength(200) search?: string;
  @IsOptional() @IsEnum(ArticleStatus) status?: ArticleStatus;
  @IsOptional() @IsUUID('all') categoryId?: string;
  @IsOptional() @IsUUID('all') tagId?: string;
  @IsOptional() @IsEnum(['title', 'createdAt', 'updatedAt', 'publishedAt']) sortBy?: 'title' | 'createdAt' | 'updatedAt' | 'publishedAt';
  @IsOptional() @IsEnum(['asc', 'desc']) sortOrder: 'asc' | 'desc' = 'desc';
}
