import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { normalizeSlug } from './create-article.dto';

const trim = ({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value;
export class UpdateArticleDto {
  @IsOptional() @Transform(trim) @IsString() @MinLength(5) @MaxLength(200) title?: string;
  @IsOptional() @Transform(normalizeSlug) @IsString() @MinLength(1) @MaxLength(220) slug?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(500) summary?: string | null;
  @IsOptional() @Transform(trim) @IsString() @MinLength(10) content?: string;
  @IsOptional() @IsUUID('all') categoryId?: string | null;
  @IsOptional() @IsArray() @ArrayUnique() @ArrayMaxSize(50) @IsUUID('all', { each: true }) tags?: string[];
}
