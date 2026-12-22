import { Transform } from 'class-transformer';
import { IsEnum, IsNotEmpty, IsString, IsUUID, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { TicketChannel, TicketPriority } from '../../../generated/prisma/enums';

const trim = ({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value;

export class CreateTicketDto {
  @IsUUID()
  customerId!: string;

  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MinLength(5)
  @MaxLength(200)
  subject!: string;

  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MinLength(10)
  description!: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsEnum(TicketPriority)
  priority: TicketPriority = TicketPriority.MEDIUM;

  @ValidateIf((_object, value) => value !== undefined)
  @IsEnum(TicketChannel)
  channel: TicketChannel = TicketChannel.WEB;
}
