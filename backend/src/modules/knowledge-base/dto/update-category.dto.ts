import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { normalizeSlug } from './create-article.dto';
export class UpdateCategoryDto {
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() : value) @IsString() @MinLength(2) @MaxLength(120) name?: string;
  @IsOptional() @Transform(normalizeSlug) @IsString() @MinLength(1) @MaxLength(140) slug?: string;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() : value) @IsString() @MaxLength(500) description?: string | null;
}
