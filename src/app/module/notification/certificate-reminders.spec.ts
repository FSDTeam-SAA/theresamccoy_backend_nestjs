import { Types } from 'mongoose';
import { ReminderScheduler } from './reminder.scheduler';

/** Settings stub returning the defaults, overridable per test. */
const settingsFake = (over: Record<string, number> = {}) => ({
  get: jest.fn((key: string) =>
    Promise.resolve(
      {
        reminderCertificateDays: 30,
        reminderMentoringHours: 24,
        reminderSignatureHours: 48,
        reminderPaymentHours: 48,
        reminderReviewDue: 1,
        ...over,
      }[key] ?? 0,
    ),
  ),
});

const now = new Date('2026-12-13T00:00:00Z');
const userId = new Types.ObjectId();

function build(
  certs: Record<string, unknown>[],
  claims: Record<string, boolean> = {},
) {
  const queries: Record<string, unknown>[] = [];
  const certificates = {
    find: jest.fn((filter: Record<string, unknown>) => {
      queries.push(filter);
      const rows = certs.filter(
        (c) =>
          (c.rule as string) === (filter.remindersSent as { $ne: string }).$ne,
      );
      const chain = {
        populate: () => chain,
        limit: () => chain,
        lean: () => Promise.resolve(rows),
      };
      return chain;
    }),
    findOneAndUpdate: jest.fn((filter: { _id: Types.ObjectId }) =>
      Promise.resolve(
        claims[String(filter._id)] === false ? null : { _id: filter._id },
      ),
    ),
  };
  const notifications = { notify: jest.fn(() => Promise.resolve([])) };
  const scheduler = new ReminderScheduler(
    notifications as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    certificates as never,
    {} as never,
    {} as never,
    settingsFake() as never,
  );
  return { scheduler, certificates, notifications, queries };
}

const cert = (rule: string) => ({
  _id: new Types.ObjectId(),
  rule,
  bookkeeperId: { userId },
  courseId: { name: 'Payroll' },
});

describe('certificate expiry reminders', () => {
  it('asks for certificates expiring within 30 days, and for expired ones', async () => {
    const { scheduler, queries } = build([]);

    await scheduler.certificateReminders(now);

    const expiring = queries[0].expiresAt as { $gt: Date; $lte: Date };
    expect(expiring.$gt).toEqual(now);
    expect(expiring.$lte.getTime() - now.getTime()).toBe(30 * 86_400_000);
    expect(queries[0].remindersSent).toEqual({ $ne: 'expiring' });
    expect(queries[1].expiresAt).toEqual({ $lte: now });
    expect(queries[1].remindersSent).toEqual({ $ne: 'expired' });
  });

  it('notifies the holder once, with a link to their certificates', async () => {
    const soon = cert('expiring');
    const { scheduler, notifications } = build([soon]);

    const sent = await scheduler.certificateReminders(now);

    expect(sent).toBe(1);
    expect(notifications.notify).toHaveBeenCalledWith(
      [userId],
      expect.objectContaining({
        type: 'certificate.expiring',
        title: 'Your Payroll certificate expires soon',
        link: '/dashboard/certificates',
      }),
      { email: true },
    );
  });

  it('says the certificate has expired for expired ones', async () => {
    const { scheduler, notifications } = build([cert('expired')]);
    await scheduler.certificateReminders(now);
    expect(notifications.notify).toHaveBeenCalledWith(
      [userId],
      expect.objectContaining({
        title: 'Your Payroll certificate has expired',
      }),
      expect.anything(),
    );
  });

  it('skips a reminder another run already claimed', async () => {
    const taken = cert('expiring');
    const { scheduler, notifications } = build([taken], {
      [String(taken._id)]: false,
    });

    const sent = await scheduler.certificateReminders(now);

    expect(sent).toBe(0);
    expect(notifications.notify).not.toHaveBeenCalled();
  });
});

describe('mentoring reminders', () => {
  function buildMentoring(rows: Record<string, unknown>[], claimed = true) {
    const mentoring = {
      find: jest.fn(() => ({
        limit: () => ({ lean: () => Promise.resolve(rows) }),
      })),
      findOneAndUpdate: jest.fn(() =>
        Promise.resolve(claimed ? { _id: 1 } : null),
      ),
    };
    const notifications = { notify: jest.fn(() => Promise.resolve([])) };
    const scheduler = new ReminderScheduler(
      notifications as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      mentoring as never,
      {} as never,
      settingsFake() as never,
    );
    return { scheduler, mentoring, notifications };
  }

  const session = {
    _id: new Types.ObjectId(),
    bookedBy: userId,
    mentorName: 'Dana',
    startsAt: new Date('2026-12-13T10:00:00Z'),
  };

  it('looks for booked sessions in the next 24 hours that were not reminded', async () => {
    const { scheduler, mentoring } = buildMentoring([]);
    await scheduler.mentoringReminders(now);
    expect(mentoring.find).toHaveBeenCalledWith({
      status: 'booked',
      startsAt: { $gt: now, $lte: new Date(now.getTime() + 86_400_000) },
      remindersSent: { $ne: 'soon' },
    });
  });

  it('reminds the learner once', async () => {
    const { scheduler, notifications } = buildMentoring([session]);
    expect(await scheduler.mentoringReminders(now)).toBe(1);
    expect(notifications.notify).toHaveBeenCalledWith(
      [userId],
      expect.objectContaining({
        type: 'mentoring.reminder',
        link: '/dashboard/mentoring',
      }),
      { email: true },
    );
  });

  it('skips a reminder another run claimed', async () => {
    const { scheduler, notifications } = buildMentoring([session], false);
    expect(await scheduler.mentoringReminders(now)).toBe(0);
    expect(notifications.notify).not.toHaveBeenCalled();
  });
});
