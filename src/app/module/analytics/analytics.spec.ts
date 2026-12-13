import { BadRequestException } from '@nestjs/common';
import { AnalyticsService, feeRow } from './analytics.service';
import { toCsv } from './csv';

describe('toCsv', () => {
  it('writes a header and quotes cells that need it', () => {
    expect(toCsv([{ a: 'x,y', b: 'say "hi"', c: 3 }])).toBe(
      'a,b,c\r\n"x,y","say ""hi""",3\r\n',
    );
  });

  it('neutralises spreadsheet formulas', () => {
    const csv = toCsv([
      {
        name: '=HYPERLINK("http://evil")',
        n: '-5+5',
        ok: 'fine',
        at: '@SUM(A1)',
      },
    ]);
    expect(csv).toContain(`"'=HYPERLINK(""http://evil"")"`);
    expect(csv).toContain("'-5+5");
    expect(csv).toContain("'@SUM(A1)");
    expect(csv).toContain(',fine,');
  });

  it('handles empty values, dates and a fixed column order', () => {
    const csv = toCsv(
      [{ b: null, a: new Date('2026-01-02T03:04:05.000Z') }],
      ['a', 'b'],
    );
    expect(csv).toBe('a,b\r\n2026-01-02T03:04:05.000Z,\r\n');
  });
});

describe('AnalyticsService', () => {
  const countModel = (n: number, distinct = n) => ({
    countDocuments: jest.fn().mockResolvedValue(n),
    distinct: jest.fn().mockResolvedValue(Array.from({ length: distinct })),
  });

  it('builds the funnel with conversion percentages', async () => {
    const svc = new AnalyticsService(
      countModel(200) as never, // users
      {
        countDocuments: jest
          .fn()
          .mockResolvedValueOnce(100)
          .mockResolvedValueOnce(40),
      } as never, // bookkeepers: applied, approved
      countModel(0, 80) as never, // submissions distinct = assessed
      {} as never,
      countModel(0, 30) as never, // requests distinct = matched
      {
        distinct: jest
          .fn()
          .mockResolvedValueOnce(Array(10))
          .mockResolvedValueOnce(Array(5)),
      } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const rows = await svc.funnel();
    expect(rows.map((r) => r.count)).toEqual([200, 100, 80, 40, 30, 10, 5]);
    expect(rows[1]).toMatchObject({
      stage: 'Application submitted',
      percentOfRegistered: 50,
      percentOfPreviousStage: 50,
    });
    expect(rows[0].percentOfPreviousStage).toBeNull();
  });

  it('rejects unknown reports and silly years', async () => {
    const svc = new AnalyticsService(
      ...(Array(12).fill({}) as [
        never,
        never,
        never,
        never,
        never,
        never,
        never,
        never,
        never,
        never,
        never,
        never,
      ]),
    );
    expect(() => svc.run('secrets')).toThrow(BadRequestException);
    await expect(svc.revenue(1999)).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('commission ledger', () => {
  const engagement = {
    _id: 'e1',
    projectTitle: 'Month-end close',
    status: 'active',
    paymentStatus: 'paid',
    projectValueCents: 250000,
    platformFeeCents: 25000,
    businessSignedAt: new Date('2026-12-01T00:00:00Z'),
    paidAt: new Date('2026-12-02T00:00:00Z'),
    businessId: { firstName: 'Sarah', lastName: 'Lee' },
    bookkeeperId: { firstName: 'Sam', lastName: 'Ng' },
  };

  it('turns an engagement into a ledger row with the fee percentage', () => {
    expect(feeRow(engagement)).toEqual({
      engagementId: 'e1',
      project: 'Month-end close',
      business: 'Sarah Lee',
      bookkeeper: 'Sam Ng',
      status: 'active',
      paymentStatus: 'paid',
      projectValue: 2500,
      platformFee: 250,
      feePercent: 10,
      signedAt: '2026-12-01T00:00:00.000Z',
      paidAt: '2026-12-02T00:00:00.000Z',
      refundedFee: 0,
    });
  });

  it('shows a refunded fee, and copes with missing parties and dates', () => {
    const row = feeRow({
      ...engagement,
      paymentStatus: 'refunded',
      businessId: undefined,
      paidAt: undefined,
      businessSignedAt: undefined,
      projectValueCents: 0,
      platformFeeCents: 0,
    });
    expect(row).toMatchObject({
      business: '',
      paidAt: null,
      signedAt: null,
      feePercent: null,
      refundedFee: 0,
    });
    expect(
      feeRow({ ...engagement, paymentStatus: 'refunded' }).refundedFee,
    ).toBe(250);
  });

  it('rejects bad filters before touching the database', async () => {
    const model = { find: jest.fn() };
    const svc = new AnalyticsService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      model as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    await expect(svc.fees({ from: 'yesterday-ish' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      svc.fees({ paymentStatus: 'free' as never }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(model.find).not.toHaveBeenCalled();
  });

  it('applies the date range and status filter, newest first, capped at 1,000', async () => {
    const chain = {
      populate: () => chain,
      sort: jest.fn(() => chain),
      limit: jest.fn(() => chain),
      lean: () => Promise.resolve([engagement]),
    };
    const model = { find: jest.fn(() => chain) };
    const svc = new AnalyticsService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      model as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const rows = await svc.fees({
      from: '2026-12-01',
      to: '2027-01-01',
      paymentStatus: 'paid',
    });

    expect(rows).toHaveLength(1);
    expect(model.find).toHaveBeenCalledWith({
      businessSignedAt: {
        $gte: new Date('2026-12-01'),
        $lt: new Date('2027-01-01'),
      },
      paymentStatus: 'paid',
    });
    expect(chain.sort).toHaveBeenCalledWith({ createdAt: -1 });
    expect(chain.limit).toHaveBeenCalledWith(1000);
  });
});
