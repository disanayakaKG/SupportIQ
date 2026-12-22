import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
export class RagAnswerDto {
  @IsString() @MaxLength(1000) question!: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(20) topK?: number;
}
