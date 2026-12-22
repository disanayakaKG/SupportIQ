import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { TicketsController } from './tickets.controller';
import { TicketMessagesService } from './ticket-messages.service';
import { TicketsService } from './tickets.service';
import { TicketGateway } from './ticket.gateway';

@Module({
  imports: [AuthModule],
  controllers: [TicketsController],
  providers: [TicketsService, TicketMessagesService, TicketGateway],
  exports: [TicketsService, TicketGateway],
})
export class TicketsModule {}
