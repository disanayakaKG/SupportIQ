import { PartialType } from '@nestjs/mapped-types';
import { Transform } from 'class-transformer';
import { IsEnum, IsNotEmpty, IsString, MaxLength, MinLength } from 'class-validator';
import { TicketChannel } from '../../../generated/prisma/enums';

class TicketUpdateFieldsDto {
  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @IsNotEmpty()
  @MinLength(5)
  @MaxLength(200)
  subject!: string;

  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @IsNotEmpty()
  @MinLength(10)
  description!: string;

  @IsEnum(TicketChannel)
  channel!: TicketChannel;
}

export class UpdateTicketDto extends PartialType(TicketUpdateFieldsDto, { skipNullProperties: false }) {}
