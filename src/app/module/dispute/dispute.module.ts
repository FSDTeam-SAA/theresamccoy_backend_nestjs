import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { EngagementModule } from '../engagement/engagement.module';
import {
  Engagement,
  EngagementSchema,
} from '../engagement/entities/engagement.entity';
import { DisputeController } from './dispute.controller';
import { Dispute, DisputeSchema } from './dispute.entity';
import { DisputeService } from './dispute.service';

@Module({
  imports: [
    EngagementModule,
    MongooseModule.forFeature([
      { name: Dispute.name, schema: DisputeSchema },
      { name: Engagement.name, schema: EngagementSchema },
    ]),
  ],
  controllers: [DisputeController],
  providers: [DisputeService],
})
export class DisputeModule {}
