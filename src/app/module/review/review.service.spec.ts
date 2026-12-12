import { ConflictException } from '@nestjs/common';
import { Types } from 'mongoose';
import { cycleOpen, ReviewService } from './review.service';

const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(Date.now() - days * DAY);

describe('cycleOpen', () => {
  it('opens the final review only after completion', () => {
    expect(cycleOpen('final', { status: 'active' }).open).toBe(false);
    expect(cycleOpen('final', { status: 'completed' }).open).toBe(true);
  });

  it('opens 30- and 90-day reviews by days since payment', () => {
    const e = { status: 'active', paidAt: ago(45) };
    expect(cycleOpen('30_day', e).open).toBe(true);
    const early = cycleOpen('90_day', e);
    expect(early.open).toBe(false);
    expect(early.reason).toMatch(/90-day review opens 90 days/);
    expect(
      cycleOpen('90_day', { status: 'completed', paidAt: ago(100) }).open,
    ).toBe(true);
  });

  it('keeps check-ins closed before the project starts or without a payment date', () => {
    expect(
      cycleOpen('30_day', { status: 'awaiting_payment', paidAt: ago(99) }).open,
    ).toBe(false);
    expect(cycleOpen('30_day', { status: 'active' }).open).toBe(false);
  });
});

describe('ReviewService', () => {
  const businessId = new Types.ObjectId();
  const bookkeeperId = new Types.ObjectId();
  const build = (
    engagement: object,
    existing: { engagementId: Types.ObjectId; cycle: string }[] = [],
  ) => {
    const created: Record<string, unknown>[] = [];
    const reviews = {
      create: jest.fn((doc: Record<string, unknown>) => {
        created.push(doc);
        return Promise.resolve({ _id: new Types.ObjectId(), ...doc });
      }),
      find: () => ({
        select: () => ({ lean: () => Promise.resolve(existing) }),
      }),
    };
    const engagements = {
      findById: () => Promise.resolve(engagement),
      find: () => ({
        select: () => ({ lean: () => Promise.resolve([engagement]) }),
      }),
    };
    const events = { emit: jest.fn() };
    return {
      svc: new ReviewService(
        reviews as never,
        engagements as never,
        events as never,
      ),
      created,
      events,
    };
  };
  const eng = {
    _id: new Types.ObjectId(),
    businessId,
    bookkeeperId,
    status: 'active',
    paidAt: ago(40),
    projectTitle: 'P',
  };
  const bk = { id: String(bookkeeperId), role: 'bookkeeper' } as never;

  it('stores cycle and per-dimension ratings', async () => {
    const { svc, created } = build(eng);
    await svc.create(
      {
        engagementId: String(eng._id),
        rating: 4,
        comment: 'ok',
        cycle: '30_day',
        ratings: { communication: 5 },
      },
      bk,
    );
    expect(created[0]).toMatchObject({
      cycle: '30_day',
      ratings: { communication: 5 },
      reviewerId: String(bookkeeperId),
    });
  });

  it('refuses a review whose window has not opened', async () => {
    const { svc } = build(eng);
    await expect(
      svc.create(
        {
          engagementId: String(eng._id),
          rating: 4,
          comment: 'x',
          cycle: '90_day',
        },
        bk,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('lists only unsubmitted open check-ins as due', async () => {
    const { svc } = build(eng, [{ engagementId: eng._id, cycle: '30_day' }]);
    expect(await svc.due(bk)).toEqual([]);
    const fresh = build(eng);
    expect((await fresh.svc.due(bk)).map((d) => d.cycle)).toEqual(['30_day']);
  });
});
