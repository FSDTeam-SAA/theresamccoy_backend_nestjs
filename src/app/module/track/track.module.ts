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
import { Course, CourseSchema } from '../course/entities/course.entity';
import { User, UserSchema } from '../user/entities/user.entity';
import {
  Track,
  TrackCompletion,
  TrackCompletionSchema,
  TrackSchema,
} from './entities/track.entity';
import { TrackController } from './track.controller';
import { TrackService } from './track.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Track.name, schema: TrackSchema },
      { name: TrackCompletion.name, schema: TrackCompletionSchema },
      { name: Course.name, schema: CourseSchema },
      { name: Certificate.name, schema: CertificateSchema },
      { name: Bookkeeper.name, schema: BookkeeperSchema },
      { name: ApplicationSubmission.name, schema: ApplicationSubmissionSchema },
      { name: ApplicationForm.name, schema: ApplicationFormSchema },
      { name: User.name, schema: UserSchema },
    ]),
  ],
  controllers: [TrackController],
  providers: [TrackService],
  exports: [TrackService],
})
export class TrackModule {}
