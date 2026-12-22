import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value;
const normalizeSlug = ({ value }: { value: unknown }): string | undefined => typeof value === 'string' ? value.trim().toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') : undefined;
export { normalizeSlug };

export class CreateArticleDto {
  @Transform(trim) @IsString() @MinLength(5) @MaxLength(200) title!: string;
  @IsOptional() @Transform(normalizeSlug) @IsString() @MinLength(1) @MaxLength(220) slug?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(500) summary?: string;
  @Transform(trim) @IsString() @MinLength(10) content!: string;
  @IsOptional() @IsUUID('all') categoryId?: string | null;
  @IsOptional() @IsArray() @ArrayUnique() @ArrayMaxSize(50) @IsUUID('all', { each: true }) tags?: string[];
}
