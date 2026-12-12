import { BadRequestException } from '@nestjs/common';
import { AnalyticsService } from './analytics.service';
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
