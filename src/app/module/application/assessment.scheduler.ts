import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import config from '../../config';
import { ApplicationSubmissionService } from './application-submission.service';

/** Submits timed assessment attempts whose time limit has run out. */
@Injectable()
export class AssessmentScheduler {
  private readonly logger = new Logger(AssessmentScheduler.name);

  constructor(private readonly submissions: ApplicationSubmissionService) {}

  @Cron(CronExpression.EVERY_5_MINUTES, { name: 'assessment-auto-submit' })
  async run() {
    if (config.env === 'test') return;
    const submitted = await this.submissions.autoSubmitExpired();
    if (submitted)
      this.logger.log(`Auto-submitted ${submitted} timed-out assessment(s)`);
  }
}
