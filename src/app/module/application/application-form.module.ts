import { Module } from '@nestjs/common';

import { MongooseModule } from '@nestjs/mongoose';

import {
  ApplicationForm,
  ApplicationFormSchema,
} from './entities/application-form.entity';

import {
  ApplicationSubmission,
  ApplicationSubmissionSchema,
} from './entities/application-submission.entity';
import {
  Bookkeeper,
  BookkeeperSchema,
} from '../bookkeeper/entities/bookkeeper.entity';

import { ApplicationFormService } from './application-form.service';

import { ApplicationSubmissionService } from './application-submission.service';

import { AdminApplicationFormController } from './admin-application-form.controller';

import { ApplicationController } from './application.controller';
import { AdminApplicationSubmissionController } from './admin-application-submission.controller';
import { AssessmentScheduler } from './assessment.scheduler';

@Module({
  imports: [
    MongooseModule.forFeature([
      {
        name: ApplicationForm.name,
        schema: ApplicationFormSchema,
      },

      {
        name: ApplicationSubmission.name,
        schema: ApplicationSubmissionSchema,
      },
      {
        name: Bookkeeper.name,
        schema: BookkeeperSchema,
      },
    ]),
  ],

  controllers: [
    AdminApplicationFormController,
    AdminApplicationSubmissionController,
    ApplicationController,
  ],

  providers: [
    ApplicationFormService,
    ApplicationSubmissionService,
    AssessmentScheduler,
  ],

  exports: [ApplicationFormService, ApplicationSubmissionService],
})
export class ApplicationFormModule {}
