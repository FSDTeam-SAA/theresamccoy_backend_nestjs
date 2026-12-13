import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  Bookkeeper,
  BookkeeperSchema,
} from '../bookkeeper/entities/bookkeeper.entity';
import {
  Businesswoner,
  BusinesswonerSchema,
} from '../businesswoner/entities/businesswoner.entity';
import {
  Engagement,
  EngagementSchema,
} from '../engagement/entities/engagement.entity';
import {
  MeetingSchedule,
  MeetingScheduleSchema,
} from '../meeting-schedule/entities/meeting-schedule.entity';
import { NotificationController } from './notification.controller';
import { Notification, NotificationSchema } from './notification.entity';
import { NotificationService } from './notification.service';
import { ReminderScheduler } from './reminder.scheduler';
import { WorkflowListener } from './workflow.listener';

import {
  Certificate,
  CertificateSchema,
} from '../certificate/entities/certificate.entity';

import {
  MentoringSession,
  MentoringSessionSchema,
} from '../mentoring/entities/mentoring-session.entity';

import { Review, ReviewSchema } from '../review/entities/review.entity';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Notification.name, schema: NotificationSchema },
      { name: Bookkeeper.name, schema: BookkeeperSchema },
      { name: Businesswoner.name, schema: BusinesswonerSchema },
      { name: Engagement.name, schema: EngagementSchema },
      { name: MeetingSchedule.name, schema: MeetingScheduleSchema },
      { name: Certificate.name, schema: CertificateSchema },
      { name: MentoringSession.name, schema: MentoringSessionSchema },
      { name: Review.name, schema: ReviewSchema },
    ]),
  ],
  controllers: [NotificationController],
  providers: [NotificationService, WorkflowListener, ReminderScheduler],
  exports: [NotificationService],
})
export class NotificationModule {}
