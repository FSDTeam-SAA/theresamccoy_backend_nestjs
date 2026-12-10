import { Global, Module } from '@nestjs/common';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { DomainEvents } from './domain-events';

/** Global so every feature module can inject `DomainEvents` without imports. */
@Global()
@Module({
  imports: [
    EventEmitterModule.forRoot({ wildcard: false, ignoreErrors: true }),
  ],
  providers: [DomainEvents],
  exports: [DomainEvents],
})
export class EventsModule {}
