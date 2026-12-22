import { Type, Transform } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
export class QueryDocumentsDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 10;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() : value) @IsString() @MaxLength(255) search?: string;
  @IsOptional() @IsUUID('all') articleId?: string;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.toLowerCase() : value) @IsIn(['pdf', 'docx', 'txt', 'md']) fileType?: 'pdf' | 'docx' | 'txt' | 'md';
  @IsOptional() @IsIn(['asc', 'desc']) sortOrder: 'asc' | 'desc' = 'desc';
}
