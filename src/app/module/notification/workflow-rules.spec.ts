import { Types } from 'mongoose';
import { ReminderScheduler } from './reminder.scheduler';

const now = new Date('2026-12-13T12:00:00Z');
const DAY = 86_400_000;
const bookkeeperId = new Types.ObjectId();
const businessId = new Types.ObjectId();

function build(
  opts: {
    engagements?: Record<string, unknown>[];
    reviewed?: Set<string>;
    claimed?: boolean;
    settings?: Record<string, number>;
  } = {},
) {
  const values: Record<string, number> = {
    reminderSignatureHours: 48,
    reminderPaymentHours: 48,
    reminderReviewDue: 1,
    ...opts.settings,
  };
  const queries: Record<string, unknown>[] = [];
  const engagements = {
    find: jest.fn((filter: Record<string, unknown>) => {
      queries.push(filter);
      const chain = {
        select: () => chain,
        sort: () => chain,
        limit: () => chain,
        lean: () => Promise.resolve(opts.engagements ?? []),
      };
      return chain;
    }),
    findOneAndUpdate: jest.fn(() =>
      Promise.resolve(opts.claimed === false ? null : { _id: 1 }),
    ),
  };
  const reviews = {
    exists: jest.fn((f: { reviewerId: Types.ObjectId; cycle: string }) =>
      Promise.resolve(
        opts.reviewed?.has(`${String(f.reviewerId)}:${f.cycle}`)
          ? { _id: 1 }
          : null,
      ),
    ),
  };
  const notifications = { notify: jest.fn(() => Promise.resolve([])) };
  const settings = {
    get: jest.fn((k: string) => Promise.resolve(values[k] ?? 0)),
  };
  const scheduler = new ReminderScheduler(
    notifications as never,
    {} as never,
    engagements as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    reviews as never,
    settings as never,
  );
  return { scheduler, engagements, notifications, queries, reviews };
}

const eng = (daysSincePaid: number, status = 'active') => ({
  _id: new Types.ObjectId(),
  businessId,
  bookkeeperId,
  projectTitle: 'Close',
  status,
  paidAt: new Date(now.getTime() - daysSincePaid * DAY),
  remindersSent: [] as string[],
});

describe('review-due reminders', () => {
  it('reminds both parties once a 30-day review opens', async () => {
    const { scheduler, notifications } = build({ engagements: [eng(31)] });

    const sent = await scheduler.reviewReminders(now);

    expect(sent).toBe(2);
    const targets = notifications.notify.mock.calls.map(
      (c) => (c as unknown as [Types.ObjectId[]])[0][0],
    );
    expect(targets).toEqual(expect.arrayContaining([bookkeeperId, businessId]));
    expect(notifications.notify).toHaveBeenCalledWith(
      [bookkeeperId],
      expect.objectContaining({
        type: 'review.due',
        title: 'Your 30-day review is ready',
        link: '/dashboard/reviews',
      }),
      { email: true },
    );
  });

  it('says nothing before the review opens', async () => {
    const { scheduler, notifications } = build({ engagements: [eng(10)] });
    expect(await scheduler.reviewReminders(now)).toBe(0);
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('opens the 90-day review later and the final review only when completed', async () => {
    const ninety = build({ engagements: [eng(95)] });
    expect(await ninety.scheduler.reviewReminders(now)).toBe(4); // 30-day + 90-day, both parties
    const finished = build({ engagements: [eng(5, 'completed')] });
    expect(await finished.scheduler.reviewReminders(now)).toBe(2); // final only
  });

  it('does not nag someone who already reviewed', async () => {
    const { scheduler, notifications } = build({
      engagements: [eng(31)],
      reviewed: new Set([`${String(bookkeeperId)}:30_day`]),
    });
    expect(await scheduler.reviewReminders(now)).toBe(1);
    expect(notifications.notify).toHaveBeenCalledWith(
      [businessId],
      expect.anything(),
      expect.anything(),
    );
  });

  it('skips reminders another run already claimed', async () => {
    const { scheduler, notifications } = build({
      engagements: [eng(31)],
      claimed: false,
    });
    expect(await scheduler.reviewReminders(now)).toBe(0);
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('is off when the setting is 0', async () => {
    const { scheduler, engagements } = build({
      engagements: [eng(31)],
      settings: { reminderReviewDue: 0 },
    });
    expect(await scheduler.reviewReminders(now)).toBe(0);
    expect(engagements.find).not.toHaveBeenCalled();
  });
});

describe('configurable contract reminders', () => {
  it('uses the configured wait before reminding about an unsigned contract', async () => {
    const { scheduler, queries } = build({
      settings: { reminderSignatureHours: 24 },
    });
    await (
      scheduler as unknown as { signatureReminders(n: Date): Promise<number> }
    ).signatureReminders(now);
    const cutoff = (queries[0].updatedAt as { $lte: Date }).$lte;
    expect(now.getTime() - cutoff.getTime()).toBe(24 * 3_600_000);
  });

  it('turns the signature and payment reminders off at 0', async () => {
    const { scheduler, engagements } = build({
      settings: { reminderSignatureHours: 0, reminderPaymentHours: 0 },
    });
    const s = scheduler as unknown as {
      signatureReminders(n: Date): Promise<number>;
      paymentReminders(n: Date): Promise<number>;
    };
    expect(await s.signatureReminders(now)).toBe(0);
    expect(await s.paymentReminders(now)).toBe(0);
    expect(engagements.find).not.toHaveBeenCalled();
  });
});
