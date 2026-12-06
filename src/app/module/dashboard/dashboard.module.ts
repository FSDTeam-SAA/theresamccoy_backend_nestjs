import { CourseModule } from '../course/course.module';
import { ApplicationFormModule } from '../application/application-form.module';
import { SupportModule } from '../support/support.module';
import { EngagementModule } from '../engagement/engagement.module';
import { Module } from '@nestjs/common';
import { DashboardService } from './dashboard.service';
import { DashboardController } from './dashboard.controller';
import { MongooseModule } from '@nestjs/mongoose';
import { User, UserSchema } from '../user/entities/user.entity';
import { Payment, PaymentSchema } from '../payment/entities/payment.entity';
import {
  ApplicationForm,
  ApplicationFormSchema,
} from '../application/entities/application-form.entity';
import {
  ApplicationSubmission,
  ApplicationSubmissionSchema,
} from '../application/entities/application-submission.entity';
import {
  Bookkeeper,
  BookkeeperSchema,
} from '../bookkeeper/entities/bookkeeper.entity';
import {
  Businesswoner,
  BusinesswonerSchema,
} from '../businesswoner/entities/businesswoner.entity';
import {
  Course,
  CourseSchema,
  CourseEnrollment,
  CourseEnrollmentSchema,
  CourseProgress,
  CourseProgressSchema,
} from '../course/entities/course.entity';
import {
  Engagement,
  EngagementMessage,
  EngagementMessageSchema,
  EngagementSchema,
} from '../engagement/entities/engagement.entity';
import {
  MeetingSchedule,
  MeetingScheduleSchema,
} from '../meeting-schedule/entities/meeting-schedule.entity';
import { Review, ReviewSchema } from '../review/entities/review.entity';
import { Request, RequestSchema } from '../request/entities/request.entity';

@Module({
  imports: [
    CourseModule,
    ApplicationFormModule,
    SupportModule,
    EngagementModule,
    MongooseModule.forFeature([
      { name: User.name, schema: UserSchema },
      { name: Payment.name, schema: PaymentSchema },
      { name: ApplicationForm.name, schema: ApplicationFormSchema },
      { name: ApplicationSubmission.name, schema: ApplicationSubmissionSchema },
      { name: Bookkeeper.name, schema: BookkeeperSchema },
      { name: Businesswoner.name, schema: BusinesswonerSchema },
      { name: Course.name, schema: CourseSchema },
      { name: CourseEnrollment.name, schema: CourseEnrollmentSchema },
      { name: CourseProgress.name, schema: CourseProgressSchema },
      { name: Engagement.name, schema: EngagementSchema },
      { name: EngagementMessage.name, schema: EngagementMessageSchema },
      { name: MeetingSchedule.name, schema: MeetingScheduleSchema },
      { name: Review.name, schema: ReviewSchema },
      { name: Request.name, schema: RequestSchema },
    ]),
  ],
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
