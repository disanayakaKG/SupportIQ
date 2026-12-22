import { Global, Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { SlaController } from './sla.controller';
import { SlaScheduler, SlaService } from './sla.service';

@Global()
@Module({ imports: [NotificationsModule], controllers: [SlaController], providers: [SlaService, SlaScheduler], exports: [SlaService] })
export class SlaModule {}
