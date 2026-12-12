import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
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
  Certificate,
  CertificateSchema,
} from '../certificate/entities/certificate.entity';
import {
  Course,
  CourseEnrollment,
  CourseEnrollmentSchema,
  CourseProgress,
  CourseProgressSchema,
  CourseSchema,
  QuizAttempt,
  QuizAttemptSchema,
} from '../course/entities/course.entity';
import {
  Engagement,
  EngagementSchema,
} from '../engagement/entities/engagement.entity';
import { Payment, PaymentSchema } from '../payment/entities/payment.entity';
import { Request, RequestSchema } from '../request/entities/request.entity';
import { User, UserSchema } from '../user/entities/user.entity';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsService } from './analytics.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: User.name, schema: UserSchema },
      { name: Bookkeeper.name, schema: BookkeeperSchema },
      { name: ApplicationSubmission.name, schema: ApplicationSubmissionSchema },
      { name: ApplicationForm.name, schema: ApplicationFormSchema },
      { name: Request.name, schema: RequestSchema },
      { name: Engagement.name, schema: EngagementSchema },
      { name: Payment.name, schema: PaymentSchema },
      { name: Course.name, schema: CourseSchema },
      { name: CourseEnrollment.name, schema: CourseEnrollmentSchema },
      { name: CourseProgress.name, schema: CourseProgressSchema },
      { name: QuizAttempt.name, schema: QuizAttemptSchema },
      { name: Certificate.name, schema: CertificateSchema },
    ]),
  ],
  controllers: [AnalyticsController],
  providers: [AnalyticsService],
})
export class AnalyticsModule {}
