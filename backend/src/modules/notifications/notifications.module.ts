import { Global, Module } from '@nestjs/common';
import { TicketsModule } from '../tickets/tickets.module';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';

@Global()
@Module({ imports: [TicketsModule], controllers: [NotificationsController], providers: [NotificationsService], exports: [NotificationsService] })
export class NotificationsModule {}
