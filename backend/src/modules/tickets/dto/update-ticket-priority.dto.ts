import { IsEnum } from 'class-validator';
import { TicketPriority } from '../../../generated/prisma/enums';
export class UpdateTicketPriorityDto {
  @IsEnum(TicketPriority)
  priority!: TicketPriority;
}
