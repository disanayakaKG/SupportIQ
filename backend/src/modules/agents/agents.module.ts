import { Module } from '@nestjs/common';
import { SessionSocketRegistryModule } from '../../common/realtime/session-socket-registry.module';
import { AuthModule } from '../auth/auth.module';
import { TicketsModule } from '../tickets/tickets.module';
import { AgentsController } from './agents.controller';
import { AgentsService } from './agents.service';

@Module({
  imports: [AuthModule, TicketsModule, SessionSocketRegistryModule],
  controllers: [AgentsController],
  providers: [AgentsService],
  exports: [AgentsService],
})
export class AgentsModule {}
