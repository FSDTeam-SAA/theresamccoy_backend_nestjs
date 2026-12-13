import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CourseController } from './course.controller';
import { CourseService } from './course.service';
import {
  QuizAttempt,
  QuizAttemptSchema,
  Course,
  CourseSchema,
  CourseProgress,
  CourseProgressSchema,
  CourseEnrollment,
  CourseEnrollmentSchema,
  AssignmentSubmission,
  AssignmentSubmissionSchema,
  Lesson,
  LessonSchema,
  ModuleSchema,
  Quiz,
  QuizSchema,
} from './entities/course.entity';
import {
  Certificate,
  CertificateSchema,
} from '../certificate/entities/certificate.entity';
import { Payment, PaymentSchema } from '../payment/entities/payment.entity';
import { User, UserSchema } from '../user/entities/user.entity';
import { CoursePaymentService } from './course-payment.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: QuizAttempt.name, schema: QuizAttemptSchema },
      { name: Course.name, schema: CourseSchema },
      { name: Module.name, schema: ModuleSchema },
      { name: Lesson.name, schema: LessonSchema },
      { name: Quiz.name, schema: QuizSchema },
      { name: CourseProgress.name, schema: CourseProgressSchema },
      { name: CourseEnrollment.name, schema: CourseEnrollmentSchema },
      { name: Certificate.name, schema: CertificateSchema },
      { name: Payment.name, schema: PaymentSchema },
      { name: User.name, schema: UserSchema },
      {
        name: AssignmentSubmission.name,
        schema: AssignmentSubmissionSchema,
      },
      // { name: QuizOption.name, schema: QuizOptionSchema },
    ]),
  ],
  controllers: [CourseController],
  providers: [CourseService, CoursePaymentService],
  exports: [CourseService, CoursePaymentService],
})
export class CourseModule {}
