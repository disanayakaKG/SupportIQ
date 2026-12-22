import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class SemanticSearchDto {
  @IsString() @MaxLength(1000) query!: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(20) topK?: number;
}
