import { Global, Module } from '@nestjs/common';
import { SessionSocketRegistry } from './session-socket-registry.service';

@Global()
@Module({ providers: [SessionSocketRegistry], exports: [SessionSocketRegistry] })
export class SessionSocketRegistryModule {}
