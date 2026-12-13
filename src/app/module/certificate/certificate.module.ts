import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  Bookkeeper,
  BookkeeperSchema,
} from '../bookkeeper/entities/bookkeeper.entity';
import {
  Course,
  CourseProgress,
  CourseProgressSchema,
  CourseEnrollment,
  CourseEnrollmentSchema,
  CourseSchema,
  QuizAttempt,
  QuizAttemptSchema,
} from '../course/entities/course.entity';
import { TrackModule } from '../track/track.module';
import { CertificateController } from './certificate.controller';
import { CertificateService } from './certificate.service';
import { Certificate, CertificateSchema } from './entities/certificate.entity';

@Module({
  imports: [
    TrackModule,
    MongooseModule.forFeature([
      { name: Certificate.name, schema: CertificateSchema },
      { name: Bookkeeper.name, schema: BookkeeperSchema },
      { name: Course.name, schema: CourseSchema },
      { name: CourseProgress.name, schema: CourseProgressSchema },
      { name: CourseEnrollment.name, schema: CourseEnrollmentSchema },
      { name: QuizAttempt.name, schema: QuizAttemptSchema },
    ]),
  ],
  controllers: [CertificateController],
  providers: [CertificateService],
})
export class CertificateModule {}
