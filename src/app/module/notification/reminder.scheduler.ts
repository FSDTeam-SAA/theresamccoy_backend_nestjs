import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import config from '../../config';
import {
  Bookkeeper,
  BookkeeperDocument,
} from '../bookkeeper/entities/bookkeeper.entity';
import {
  Businesswoner,
  BusinesswonerDocument,
} from '../businesswoner/entities/businesswoner.entity';
import { Engagement } from '../engagement/entities/engagement.entity';
import { MeetingSchedule } from '../meeting-schedule/entities/meeting-schedule.entity';
import { Certificate } from '../certificate/entities/certificate.entity';
import { MentoringSession } from '../mentoring/entities/mentoring-session.entity';
import { reminderWindow } from '../mentoring/mentoring-rules';
import { REMINDER_DAYS_BEFORE } from '../certificate/certificate-validity';
import { NotificationService } from './notification.service';
import { LINKS } from './workflow.listener';

const HOUR = 60 * 60 * 1000;
/** Pending contract/payment steps get a nudge after this long. */
export const STALE_AFTER_MS = 48 * HOUR;

/** `YYYY-MM-DD` of a UTC day offset from `now`. */
const utcDay = (now: Date, offsetDays = 0) =>
  new Date(now.getTime() + offsetDays * 24 * HOUR).toISOString().slice(0, 10);

/**
 * Scheduled workflow reminders (proposal: "triggers, reminders").
 *
 * Each reminder is *claimed* atomically (`remindersSent: { $ne: key }` →
 * `$addToSet`) before notifying, so it is sent once even with several API
 * instances running the same cron.
 *
 * Meeting time is free text without a timezone (e.g. "12:00 PM"), so meeting
 * reminders are day-level: the day before and the morning of (UTC dates).
 */
@Injectable()
export class ReminderScheduler {
  private readonly logger = new Logger(ReminderScheduler.name);

  constructor(
    private readonly notifications: NotificationService,
    @InjectModel(MeetingSchedule.name)
    private readonly meetings: Model<MeetingSchedule>,
    @InjectModel(Engagement.name)
    private readonly engagements: Model<Engagement>,
    @InjectModel(Bookkeeper.name)
    private readonly bookkeepers: Model<BookkeeperDocument>,
    @InjectModel(Businesswoner.name)
    private readonly businesses: Model<BusinesswonerDocument>,
    @InjectModel(Certificate.name)
    private readonly certificates: Model<Certificate>,
    @InjectModel(MentoringSession.name)
    private readonly mentoring: Model<MentoringSession>,
  ) {}

  @Cron(CronExpression.EVERY_HOUR, { name: 'workflow-reminders' })
  async hourly() {
    if (config.env === 'test') return; // tests call run() with a fixed clock
    await this.run(new Date());
  }

  /** Runs every reminder rule once; returns how many reminders were sent. */
  async run(now: Date) {
    const counts = await Promise.all([
      this.meetingReminders(now),
      this.signatureReminders(now),
      this.paymentReminders(now),
      this.certificateReminders(now),
      this.mentoringReminders(now),
    ]);
    const sent = counts.reduce((a, b) => a + b, 0);
    if (sent) this.logger.log(`Sent ${sent} workflow reminder(s)`);
    return sent;
  }

  private async claim(
    model: Model<any>,
    id: Types.ObjectId,
    key: string,
    extra: Record<string, unknown> = {},
  ) {
    return model.findOneAndUpdate(
      { _id: id, remindersSent: { $ne: key }, ...extra },
      { $addToSet: { remindersSent: key } },
      { new: true },
    );
  }

  /** One reminder to each learner whose booked mentoring session starts within 24 hours. */
  async mentoringReminders(now: Date) {
    const { from, to } = reminderWindow(now);
    const due = await this.mentoring
      .find({
        status: 'booked',
        startsAt: { $gt: from, $lte: to },
        remindersSent: { $ne: 'soon' },
      })
      .limit(200)
      .lean();
    let sent = 0;
    for (const session of due) {
      if (
        !(await this.claim(this.mentoring, session._id, 'soon', {
          status: 'booked',
        }))
      )
        continue;
      await this.notifications.notify(
        [session.bookedBy],
        {
          type: 'mentoring.reminder',
          title: 'Reminder: your mentoring session is coming up',
          body: `With ${session.mentorName} on ${session.startsAt.toUTCString()}.`,
          link: LINKS.bookkeeper.mentoring,
          data: { sessionId: String(session._id) },
        },
        { email: true },
      );
      sent++;
    }
    return sent;
  }

  /** One reminder 30 days before a certificate expires, and one when it has. */
  async certificateReminders(now: Date) {
    const soon = new Date(now.getTime() + REMINDER_DAYS_BEFORE * 86_400_000);
    const rules = [
      {
        key: 'expiring',
        due: { $gt: now, $lte: soon },
        title: (course: string) => `Your ${course} certificate expires soon`,
        body: 'Complete the course again to renew it and keep your credential current.',
      },
      {
        key: 'expired',
        due: { $lte: now },
        title: (course: string) => `Your ${course} certificate has expired`,
        body: 'Complete the course again to renew it.',
      },
    ] as const;
    let sent = 0;
    for (const rule of rules) {
      const due = await this.certificates
        .find({ expiresAt: rule.due, remindersSent: { $ne: rule.key } })
        .populate('bookkeeperId', 'userId')
        .populate('courseId', 'name')
        .limit(200)
        .lean();
      for (const certificate of due) {
        if (!(await this.claim(this.certificates, certificate._id, rule.key)))
          continue;
        const userId = (
          certificate.bookkeeperId as unknown as { userId?: unknown }
        )?.userId;
        const course =
          (certificate.courseId as unknown as { name?: string })?.name ??
          'course';
        await this.notifications.notify(
          [userId as string],
          {
            type: 'certificate.expiring',
            title: rule.title(course),
            body: rule.body,
            link: LINKS.bookkeeper.certificates,
            data: { certificateId: String(certificate._id), kind: rule.key },
          },
          { email: true },
        );
        sent++;
      }
    }
    return sent;
  }

  private async meetingReminders(now: Date) {
    let sent = 0;
    const rules = [
      {
        key: 'day_before',
        day: utcDay(now, 1),
        title: 'Reminder: your interview is tomorrow',
      },
      {
        key: 'same_day',
        day: utcDay(now),
        title: 'Reminder: your interview is today',
      },
    ];
    for (const rule of rules) {
      // `date` may be stored as YYYY-MM-DD or a full ISO string.
      const due = await this.meetings
        .find({
          status: 'scheduled',
          date: { $regex: `^${rule.day}` },
          remindersSent: { $ne: rule.key },
        })
        .select('_id bookkeeperId businessId time')
        .lean();
      for (const meeting of due) {
        if (
          !(await this.claim(this.meetings, meeting._id, rule.key, {
            status: 'scheduled',
          }))
        )
          continue;
        const [bookkeeper, business] = await Promise.all([
          this.bookkeepers
            .findById(meeting.bookkeeperId)
            .select('userId')
            .lean(),
          this.businesses.findById(meeting.businessId).select('userId').lean(),
        ]);
        const input = (link: string) => ({
          type: 'meeting.reminder',
          title: rule.title,
          body: `Scheduled time: ${meeting.time}`,
          link,
          data: { meetingId: String(meeting._id) },
        });
        await Promise.all([
          this.notifications.notify(
            [bookkeeper?.userId],
            input(LINKS.bookkeeper.meetings),
            {
              email: true,
            },
          ),
          this.notifications.notify(
            [business?.userId],
            input(LINKS.business.meetings),
            {
              email: true,
            },
          ),
        ]);
        sent++;
      }
    }
    return sent;
  }

  /** Nudges whoever must sign next when a contract has waited ≥ 48 h. */
  private async signatureReminders(now: Date) {
    let sent = 0;
    const cutoff = new Date(now.getTime() - STALE_AFTER_MS);
    const pending = await this.engagements
      .find({
        status: { $in: ['contacted', 'bookkeeper_signed'] },
        updatedAt: { $lte: cutoff },
      })
      .select('_id status businessId bookkeeperId projectTitle remindersSent')
      .lean();
    for (const eng of pending) {
      const key = `sign:${eng.status}`;
      if (eng.remindersSent?.includes(key)) continue;
      if (
        !(await this.claim(this.engagements, eng._id, key, {
          status: eng.status,
        }))
      )
        continue;
      const bookkeeperTurn = eng.status === 'contacted';
      await this.notifications.notify(
        [bookkeeperTurn ? eng.bookkeeperId : eng.businessId],
        {
          type: 'engagement.sign_reminder',
          title: 'Reminder: a contract is waiting for your signature',
          body: eng.projectTitle,
          link: bookkeeperTurn
            ? LINKS.bookkeeper.contracts
            : LINKS.business.engagement(String(eng._id)),
          data: { engagementId: String(eng._id) },
        },
        { email: true },
      );
      sent++;
    }
    return sent;
  }

  /** Nudges the business when the platform fee is unpaid ≥ 48 h after signing. */
  private async paymentReminders(now: Date) {
    let sent = 0;
    const cutoff = new Date(now.getTime() - STALE_AFTER_MS);
    const unpaid = await this.engagements
      .find({
        status: 'awaiting_payment',
        businessSignedAt: { $lte: cutoff },
        remindersSent: { $ne: 'payment' },
      })
      .select('_id businessId projectTitle')
      .lean();
    for (const eng of unpaid) {
      if (
        !(await this.claim(this.engagements, eng._id, 'payment', {
          status: 'awaiting_payment',
        }))
      )
        continue;
      await this.notifications.notify(
        [eng.businessId],
        {
          type: 'engagement.payment_reminder',
          title: 'Reminder: pay the platform fee to start your engagement',
          body: eng.projectTitle,
          link: LINKS.business.engagement(String(eng._id)),
          data: { engagementId: String(eng._id) },
        },
        { email: true },
      );
      sent++;
    }
    return sent;
  }
}
