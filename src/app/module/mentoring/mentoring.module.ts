import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  MentoringSession,
  MentoringSessionSchema,
} from './entities/mentoring-session.entity';
import { MentoringController } from './mentoring.controller';
import { MentoringService } from './mentoring.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: MentoringSession.name, schema: MentoringSessionSchema },
    ]),
  ],
  controllers: [MentoringController],
  providers: [MentoringService],
  exports: [MentoringService],
})
export class MentoringModule {}
